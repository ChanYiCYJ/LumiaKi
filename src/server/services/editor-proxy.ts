import { z } from 'zod';
import type { ModelToolDefinition } from '@/ai/types/provider';
import type { GatewayStreamEvent, ModelUsage, ResolvedModel } from '@/ai/types/provider';
import type { ModelGateway } from '@/ai/providers/model-gateway';
import { AiCoreError } from '@/ai/providers/provider-interface';
import { BadRequestError } from '../http/errors';
import type { ChatCompletionMessage } from '@/ai/types/provider';

export const editorProxyBodySchema = z.object({
  model: z.string().trim().min(1).max(300),
  messages: z.array(z.unknown()).min(1).max(240),
  tools: z
    .array(
      z.object({
        name: z.string().min(1).max(100),
        description: z.string().max(4_000).optional().default(''),
        parameters: z.record(z.string(), z.unknown()),
      }),
    )
    .max(80)
    .optional(),
});

export function encodeEditorModelRef(providerId: string, modelId: string): string {
  return `${providerId}::${modelId}`;
}

export function decodeEditorModelRef(value: string): { providerId?: string; modelId: string } {
  const index = value.indexOf('::');
  if (index > 0) {
    const providerId = value.slice(0, index).trim();
    const modelId = value.slice(index + 2).trim();
    if (!providerId || !modelId) throw new BadRequestError('model 引用格式不合法');
    return { providerId, modelId };
  }
  const modelId = value.trim();
  if (!modelId) throw new BadRequestError('model 不能为空');
  return { modelId };
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestError(`${label} 必须是对象`);
  }
  return value as Record<string, unknown>;
}

/**
 * Converts Haklex's rich-agent-core ChatMessage shapes into the gateway's
 * OpenAI-compatible message shape. This is the only place the editor protocol
 * crosses into the server model gateway.
 */
export function editorMessagesToGateway(rawMessages: unknown[]): ChatCompletionMessage[] {
  const out: ChatCompletionMessage[] = [];
  let totalChars = 0;
  for (let index = 0; index < rawMessages.length; index += 1) {
    const message = asRecord(rawMessages[index], `messages[${index}]`);
    const role = message.role;
    if (role === 'system' || role === 'user') {
      if (typeof message.content !== 'string') {
        throw new BadRequestError(`messages[${index}].content 必须是字符串`);
      }
      totalChars += message.content.length;
      out.push({ role, content: message.content });
    } else if (role === 'assistant') {
      if (typeof message.content !== 'string') {
        throw new BadRequestError(`messages[${index}].content 必须是字符串`);
      }
      totalChars += message.content.length;
      out.push({ role: 'assistant', content: message.content });
    } else if (role === 'assistant_tool_call') {
      if (!Array.isArray(message.toolCalls)) {
        throw new BadRequestError(`messages[${index}].toolCalls 必须是数组`);
      }
      const toolCalls = message.toolCalls.map((raw, callIndex) => {
        const call = asRecord(raw, `messages[${index}].toolCalls[${callIndex}]`);
        if (
          typeof call.id !== 'string' ||
          typeof call.name !== 'string' ||
          typeof call.arguments !== 'string'
        ) {
          throw new BadRequestError(`messages[${index}].toolCalls[${callIndex}] 格式不合法`);
        }
        totalChars += call.arguments.length;
        return { id: call.id, name: call.name, arguments: call.arguments };
      });
      out.push({ role: 'assistant', content: null, toolCalls });
    } else if (role === 'tool_result') {
      if (typeof message.toolCallId !== 'string' || typeof message.content !== 'string') {
        throw new BadRequestError(`messages[${index}] tool_result 格式不合法`);
      }
      totalChars += message.content.length;
      out.push({
        role: 'tool',
        toolCallId: message.toolCallId,
        content: message.content,
      });
    } else {
      throw new BadRequestError(`messages[${index}].role 不受支持: ${String(role)}`);
    }
    if (totalChars > 1_500_000) {
      throw new BadRequestError('编辑器上下文过大（超过 1.5M 字符）');
    }
  }
  return out;
}

function chunkPayload(
  model: string,
  id: string,
  delta: Record<string, unknown>,
  finishReason: string | null = null,
) {
  return {
    id,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1_000),
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
}

function usageChunk(model: string, id: string, usage: ModelUsage) {
  return {
    id,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1_000),
    model,
    choices: [],
    usage: {
      prompt_tokens: usage.inputTokens,
      completion_tokens: usage.outputTokens,
      total_tokens: usage.totalTokens,
      ...(usage.cacheReadTokens ? { prompt_tokens_details: { cached_tokens: usage.cacheReadTokens } } : {}),
    },
  };
}

/**
 * Proxies one model turn for Haklex's browser-side agent loop, using OpenAI
 * SSE framing. The browser never receives provider API keys or base URLs.
 *
 * The model turn is a real Gateway call. The first event is read before the
 * HTTP response starts so provider/config errors become proper JSON errors;
 * errors after streaming starts are reported as a visible assistant notice.
 */
export async function streamEditorCompletion(input: {
  gateway: ModelGateway;
  resolved: ResolvedModel;
  messages: ChatCompletionMessage[];
  tools?: ModelToolDefinition[];
  signal: AbortSignal;
  requestId: string;
}): Promise<Response> {
  const id = `chatcmpl-${crypto.randomUUID()}`;
  const iteration = input.gateway.streamResolved(input.resolved, {
    messages: input.messages,
    ...(input.tools ? { tools: input.tools } : {}),
    temperature: input.resolved.model.defaultTemperature,
    maxOutputTokens: input.resolved.model.maxOutputTokens,
    signal: input.signal,
  });
  const iterator = iteration[Symbol.asyncIterator]();
  let first: IteratorResult<GatewayStreamEvent>;
  try {
    first = await iterator.next();
  } catch (error) {
    if (error instanceof AiCoreError) throw error;
    throw new AiCoreError('PROVIDER_ERROR', '模型请求失败', {
      status: 502,
      retryable: true,
      cause: error,
    });
  }

  const encoder = new TextEncoder();
  const response = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let finishSent = false;
      let hasToolCalls = false;
      let usage: ModelUsage | undefined;
      const write = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          closed = true;
        }
      };
      const writeChunk = (payload: unknown) => write(`data: ${JSON.stringify(payload)}\n\n`);
      const close = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // canceled
        }
      };
      const onAbort = () => {
        void iterator.return?.();
        close();
      };
      input.signal.addEventListener('abort', onAbort, { once: true });
      if (input.signal.aborted) {
        onAbort();
        return;
      }

      writeChunk(chunkPayload(input.resolved.model.id, id, { role: 'assistant', content: '' }));

      const handleEvent = (event: GatewayStreamEvent) => {
        if (event.type === 'text_delta') {
          writeChunk(chunkPayload(input.resolved.model.id, id, { content: event.text }));
        } else if (event.type === 'thinking_delta') {
          writeChunk(
            chunkPayload(input.resolved.model.id, id, { reasoning_content: event.text }),
          );
        } else if (event.type === 'tool_call_delta') {
          hasToolCalls = true;
          const toolCall: Record<string, unknown> = {
            index: event.index,
            type: 'function',
            function: {
              ...(event.name ? { name: event.name } : {}),
              arguments: event.argumentsDelta,
            },
          };
          if (event.id) toolCall.id = event.id;
          writeChunk(
            chunkPayload(input.resolved.model.id, id, { tool_calls: [toolCall] }),
          );
        } else if (event.type === 'usage') {
          usage = event.usage;
        } else if (event.type === 'finish') {
          if (event.finishReason) {
            finishSent = true;
            writeChunk(
              chunkPayload(input.resolved.model.id, id, {}, event.finishReason),
            );
          }
        } else if (event.type === 'done') {
          if (!finishSent) {
            writeChunk(
              chunkPayload(
                input.resolved.model.id,
                id,
                {},
                hasToolCalls ? 'tool_calls' : 'stop',
              ),
            );
          }
          if (usage) writeChunk(usageChunk(input.resolved.model.id, id, usage));
          write('data: [DONE]\n\n');
          input.signal.removeEventListener('abort', onAbort);
          void iterator.return?.();
          close();
        }
      };

      try {
        if (!first.done) handleEvent(first.value);
        while (!closed) {
          const next = await iterator.next();
          if (next.done) {
            if (!finishSent) {
              writeChunk(
                chunkPayload(
                  input.resolved.model.id,
                  id,
                  {},
                  hasToolCalls ? 'tool_calls' : 'stop',
                ),
              );
            }
            if (usage) writeChunk(usageChunk(input.resolved.model.id, id, usage));
            write('data: [DONE]\n\n');
            close();
            break;
          }
          handleEvent(next.value);
        }
      } catch (error) {
        // Once the SSE response has started we cannot change its status. Surface
        // a transparent assistant notice instead of silently ending with a
        // fabricated successful completion.
        if (!input.signal.aborted) {
          const message = error instanceof Error ? error.message : String(error);
          console.error('[editor-proxy] stream failed', {
            requestId: input.requestId,
            message: message.slice(0, 500),
          });
          if (!finishSent) {
            writeChunk(
              chunkPayload(input.resolved.model.id, id, {
                content: `\n\n[Lumiaki AI stream error: ${message.slice(0, 400)}]`,
              }),
            );
            writeChunk(
              chunkPayload(input.resolved.model.id, id, {}, 'stop'),
            );
          }
          write('data: [DONE]\n\n');
        }
        close();
      } finally {
        input.signal.removeEventListener('abort', onAbort);
      }
    },
    cancel() {
      void iterator.return?.();
    },
  });

  return new Response(response, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Request-Id': input.requestId,
    },
  });
}
