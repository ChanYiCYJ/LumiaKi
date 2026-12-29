import type {
  ChatCompletionMessage,
  GatewayStreamEvent,
  ModelToolDefinition,
  ModelUsage,
} from '../types/provider';
import {
  AiAbortError,
  AiCoreError,
  ProviderHttpError,
  type ClientStreamRequest,
  type ModelClient,
} from './provider-interface';

const DEFAULT_TIMEOUT_MS = 120_000;

function combineSignal(signal: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Provider request timed out', 'TimeoutError'));
  }, Math.max(1_000, timeoutMs));
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    },
  };
}

function toOpenAIMessages(messages: ChatCompletionMessage[]): unknown[] {
  return messages.map((message) => {
    if (message.role === 'assistant') {
      const out: Record<string, unknown> = {
        role: 'assistant',
        content: message.content ?? '',
      };
      if (message.toolCalls?.length) {
        out.tool_calls = message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.arguments || '{}' },
        }));
      }
      return out;
    }
    if (message.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: message.toolCallId,
        content: message.content,
      };
    }
    return { role: message.role, content: message.content };
  });
}

function toOpenAITools(tools: ModelToolDefinition[] | undefined): unknown[] | undefined {
  if (!tools?.length) return undefined;
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

function parseUsage(raw: any): ModelUsage {
  const input = Number(raw?.prompt_tokens ?? raw?.input_tokens ?? 0) || 0;
  const output = Number(raw?.completion_tokens ?? raw?.output_tokens ?? 0) || 0;
  const cacheRead =
    Number(raw?.prompt_tokens_details?.cached_tokens ?? raw?.prompt_cache_hit_tokens ?? 0) || 0;
  const reasoning = Number(raw?.completion_tokens_details?.reasoning_tokens ?? 0) || 0;
  const total = Number(raw?.total_tokens ?? input + output) || input + output;
  return {
    inputTokens: input,
    outputTokens: output,
    cacheReadTokens: cacheRead,
    totalTokens: total,
    ...(reasoning > 0 ? { reasoningTokens: reasoning } : {}),
  };
}

function extractText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part) {
          return String((part as { text?: unknown }).text ?? '');
        }
        return '';
      })
      .join('');
  }
  return '';
}

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  return trimmed.endsWith('/chat/completions') ? trimmed : `${trimmed}/chat/completions`;
}

function finishReasonFrom(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * OpenAI-compatible /chat/completions client.
 *
 * Implemented directly on fetch so it works in Cloudflare Workers and never
 * imports vendor SDKs. It supports text, reasoning text, streaming tool calls,
 * usage, timeouts and cancellation.
 */
export class OpenAICompatibleClient implements ModelClient {
  async *stream(request: ClientStreamRequest): AsyncIterable<GatewayStreamEvent> {
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const combined = combineSignal(request.signal, timeoutMs);
    const endpoint = normalizeBaseUrl(request.baseUrl);
    const basePayload: Record<string, unknown> = {
      model: request.model,
      messages: toOpenAIMessages(request.messages),
      temperature: request.temperature,
      max_tokens: request.maxOutputTokens,
      stream: true,
    };
    const tools = toOpenAITools(request.tools);
    if (tools) {
      basePayload.tools = tools;
      basePayload.tool_choice = 'auto';
    }

    const fetchWith = async (withUsage: boolean): Promise<Response> => {
      const payload = withUsage
        ? { ...basePayload, stream_options: { include_usage: true } }
        : basePayload;
      return fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'text/event-stream',
          authorization: `Bearer ${request.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: combined.signal,
      });
    };

    try {
      let response: Response;
      try {
        response = await fetchWith(true);
        if (!response.ok) {
          const body = (await response.text().catch(() => '')).slice(0, 2_000);
          if (response.status === 400 && /stream_options|include_usage/i.test(body)) {
            // Some compatible gateways reject stream_options. Retry once
            // without it; usage will then be estimated by callers if needed.
            response = await fetchWith(false);
          } else {
            throw new ProviderHttpError(response.status, body);
          }
        }
      } catch (error) {
        if (combined.didTimeout()) {
          throw new AiCoreError('PROVIDER_TIMEOUT', `模型请求超时（${timeoutMs}ms）`, {
            status: 504,
            retryable: true,
            cause: error,
          });
        }
        if (request.signal?.aborted) throw new AiAbortError();
        if (error instanceof AiCoreError) throw error;
        throw new AiCoreError('PROVIDER_UNREACHABLE', '无法连接模型服务', {
          status: 502,
          retryable: true,
          cause: error,
        });
      }

      if (!response.ok) {
        const body = (await response.text().catch(() => '')).slice(0, 2_000);
        throw new ProviderHttpError(response.status, body);
      }

      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('application/json')) {
        yield* this.streamFromJson(await response.json());
        return;
      }

      if (!response.body) {
        throw new AiCoreError('PROVIDER_PROTOCOL_ERROR', '模型服务未返回响应体', { status: 502 });
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finished = false;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newlineIndex: number;
          while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, newlineIndex).replace(/\r$/, '');
            buffer = buffer.slice(newlineIndex + 1);
            const trimmed = line.trim();
            if (!trimmed || !trimmed.startsWith('data:')) continue;
            const data = trimmed.slice(5).trim();
            if (data === '[DONE]') {
              yield { type: 'done' };
              finished = true;
              return;
            }
            let parsed: any;
            try {
              parsed = JSON.parse(data);
            } catch {
              continue;
            }
            if (parsed?.error) {
              throw new AiCoreError(
                'PROVIDER_ERROR',
                `模型服务错误: ${String(parsed.error.message ?? parsed.error).slice(0, 600)}`,
                { status: 502, retryable: true },
              );
            }
            const choice = parsed?.choices?.[0];
            const delta = choice?.delta;
            if (delta) {
              const text = extractText(delta.content);
              if (text) yield { type: 'text_delta', text };
              const thinking = extractText(delta.reasoning_content ?? delta.reasoning);
              if (thinking) yield { type: 'thinking_delta', text: thinking };
              if (Array.isArray(delta.tool_calls)) {
                for (const call of delta.tool_calls) {
                  yield {
                    type: 'tool_call_delta',
                    index: Number(call?.index ?? 0),
                    ...(call?.id ? { id: String(call.id) } : {}),
                    ...(call?.function?.name ? { name: String(call.function.name) } : {}),
                    argumentsDelta:
                      typeof call?.function?.arguments === 'string' ? call.function.arguments : '',
                  };
                }
              }
            }
            if (parsed?.usage) yield { type: 'usage', usage: parseUsage(parsed.usage) };
            const reason = finishReasonFrom(choice?.finish_reason);
            if (reason) yield { type: 'finish', finishReason: reason };
          }
        }
        if (!finished) yield { type: 'done' };
      } catch (error) {
        if (combined.didTimeout()) {
          throw new AiCoreError('PROVIDER_TIMEOUT', `模型请求超时（${timeoutMs}ms）`, {
            status: 504,
            retryable: true,
            cause: error,
          });
        }
        if (request.signal?.aborted) throw new AiAbortError();
        if (error instanceof AiCoreError || error instanceof AiAbortError) throw error;
        throw new AiCoreError('PROVIDER_STREAM_ERROR', '读取模型流时发生错误', {
          status: 502,
          retryable: true,
          cause: error,
        });
      } finally {
        reader.releaseLock();
      }
    } finally {
      combined.cleanup();
    }
  }

  private async *streamFromJson(payload: any): AsyncIterable<GatewayStreamEvent> {
    if (payload?.error) {
      throw new AiCoreError(
        'PROVIDER_ERROR',
        `模型服务错误: ${String(payload.error.message ?? payload.error).slice(0, 600)}`,
        { status: 502, retryable: true },
      );
    }
    const choice = payload?.choices?.[0];
    const message = choice?.message;
    if (message) {
      const text = extractText(message.content);
      if (text) yield { type: 'text_delta', text };
      const thinking = extractText(message.reasoning_content ?? message.reasoning);
      if (thinking) yield { type: 'thinking_delta', text: thinking };
      if (Array.isArray(message.tool_calls)) {
        for (let index = 0; index < message.tool_calls.length; index += 1) {
          const call = message.tool_calls[index];
          yield {
            type: 'tool_call_delta',
            index,
            ...(call?.id ? { id: String(call.id) } : {}),
            ...(call?.function?.name ? { name: String(call.function.name) } : {}),
            argumentsDelta:
              typeof call?.function?.arguments === 'string'
                ? call.function.arguments
                : JSON.stringify(call?.function?.arguments ?? {}),
          };
        }
      }
    }
    if (payload?.usage) yield { type: 'usage', usage: parseUsage(payload.usage) };
    const reason = finishReasonFrom(choice?.finish_reason);
    if (reason) yield { type: 'finish', finishReason: reason };
    yield { type: 'done' };
  }
}
