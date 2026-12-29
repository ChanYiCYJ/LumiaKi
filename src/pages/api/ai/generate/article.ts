import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { withApi, parseJsonBody, requireAuth } from '@/server/http/api';
import { buildAiStack } from '@/server/services/ai-stack';
import { AgentEventEmitter, AgentEventQueue } from '@/ai/runtime/agent-events';
import { createSseResponse } from '@/ai/streaming/stream-adapter';
import { normalizeAgentError } from '@/ai/agent/agent-response';
import { recordAudit } from '@/server/services/audit-helper';

const schema = z
  .object({
    topic: z.string().trim().min(2).max(300),
    instructions: z.string().trim().max(4_000).optional(),
    tone: z.string().trim().max(80).optional(),
    targetWords: z.number().int().min(150).max(8_000).optional(),
    providerId: z.string().trim().min(1).max(80).optional(),
    modelId: z.string().trim().min(1).max(160).optional(),
  })
  .strict();

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const env = getEnv();
    const input = await parseJsonBody(context.request, schema);
    const stack = await buildAiStack({
      env,
      user: auth.user,
      requestId: context.locals.requestId,
      selection: {
        ...(input.providerId ? { providerId: input.providerId } : {}),
        ...(input.modelId ? { modelId: input.modelId } : {}),
      },
    });

    const runId = crypto.randomUUID();
    const events = new AgentEventEmitter(runId);
    const queue = new AgentEventQueue();
    events.subscribe((event) => queue.push(event));
    const localAbort = new AbortController();
    const onRequestAbort = () => localAbort.abort(context.request.signal.reason);
    if (context.request.signal.aborted) localAbort.abort();
    else context.request.signal.addEventListener('abort', onRequestAbort, { once: true });

    await events.emit({
      type: 'agent_start',
      payload: {
        mode: 'auto',
        providerId: stack.resolved.provider.id,
        modelId: stack.resolved.model.id,
      },
    });

    const runPromise = (async () => {
      let lastPreviewAt = 0;
      try {
        const result = await stack.articleGenerator.generate({
          topic: input.topic,
          ...(input.instructions ? { instructions: input.instructions } : {}),
          ...(input.tone ? { tone: input.tone } : {}),
          ...(input.targetWords ? { targetWords: input.targetWords } : {}),
          signal: localAbort.signal,
          onPreview: (text) => {
            const now = Date.now();
            if (now - lastPreviewAt < 250 && text.length > 0) return;
            lastPreviewAt = now;
            void events.emit({
              type: 'generation_preview',
              payload: {
                kind: 'article',
                streaming: true,
                preview: text.slice(-16_000),
                title: input.topic,
              },
            });
          },
        });
        if (result.usage) {
          await events.emit({ type: 'usage_update', payload: { usage: result.usage } });
        }
        await events.emit({
          type: 'generation_preview',
          payload: {
            kind: 'article',
            streaming: false,
            draftId: result.draftId,
            title: result.title,
            litexml: result.document.litexml,
          },
        });
        await events.emit({
          type: 'agent_complete',
          payload: {
            status: 'completed',
            content: `Generated article draft "${result.title}" (generationId=${result.draftId}). Review it and apply it to a new post draft when ready.`,
            usage: result.usage ?? {
              inputTokens: 0,
              outputTokens: 0,
              cacheReadTokens: 0,
              totalTokens: 0,
            },
            turns: 1,
            toolCalls: 0,
            draftId: result.draftId,
          },
        });
        await recordAudit(stack.auditRepo, {
          requestId: context.locals.requestId,
          actorId: auth.user.id,
          action: 'ai.generate.article',
          resourceType: 'generation',
          resourceId: result.draftId,
          metadata: {
            topic: input.topic,
            title: result.title,
            providerId: stack.resolved.provider.id,
            modelId: stack.resolved.model.id,
          },
        });
      } catch (error) {
        const normalized = normalizeAgentError(error);
        if (localAbort.signal.aborted || normalized.aborted) {
          await events.emit({
            type: 'agent_aborted',
            payload: { reason: normalized.message || 'aborted' },
          });
        } else {
          await events.emit({
            type: 'agent_error',
            payload: {
              code: normalized.code,
              message: normalized.message,
              ...(normalized.retryable !== undefined ? { retryable: normalized.retryable } : {}),
            },
          });
        }
      } finally {
        context.request.signal.removeEventListener('abort', onRequestAbort);
        queue.close();
      }
    })();

    const cf = (context.locals as { cfContext?: { waitUntil(promise: Promise<unknown>): void } })
      .cfContext;
    cf?.waitUntil(runPromise);

    return createSseResponse(queue, {
      signal: context.request.signal,
      headers: { 'X-Request-Id': context.locals.requestId },
      onCancel: (reason) => localAbort.abort(reason),
      onError: (error) => {
        console.error('[ai-generate-article] SSE error', {
          runId,
          message: error instanceof Error ? error.message : String(error),
        });
      },
    });
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'ai:generate-article', limit: 10, windowSeconds: 60 },
  },
);
