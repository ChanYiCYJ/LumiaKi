import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { withApi, parseJsonBody, requireAuth } from '@/server/http/api';
import { ForbiddenError, NotFoundError } from '@/server/http/errors';
import { buildAiStack } from '@/server/services/ai-stack';
import { AgentEventEmitter, AgentEventQueue } from '@/ai/runtime/agent-events';
import { createSseResponse } from '@/ai/streaming/stream-adapter';
import { AgentRunRepository } from '@/server/db/agent-run-repository';
import type { MessageAttachment } from '@/server/db/conversation-repository';
import { recordAudit } from '@/server/services/audit-helper';
import {
  buildAttachmentContext,
  MAX_HISTORY_MARKDOWN_CHARS,
  MAX_HISTORY_MARKDOWN_CHARS_PER_FILE,
} from '@/server/services/attachment-context';
import type { AgentEvent } from '@/ai/types/events';
import { normalizeAgentError } from '@/ai/agent/agent-response';
import { STUDIO_PAGE_TOOL_NAMES } from '@/ai/tools/builtin/studio-page';
import { studioPilotSystemPrompt } from '@/ai/prompts/studio-pilot';

const schema = z
  .object({
    message: z.string().trim().max(60_000).default(''),
    attachments: z
      .array(
        z
          .object({
            mediaId: z.string().trim().min(1).max(80),
          })
          .strict(),
      )
      .max(6)
      .optional(),
    conversationId: z.string().uuid().optional(),
    mode: z.enum(['fast', 'auto', 'deep']).default('auto'),
    permission: z.enum(['read', 'write']).optional(),
    providerId: z.string().trim().min(1).max(80).optional(),
    modelId: z.string().trim().min(1).max(160).optional(),
    postId: z.string().trim().min(1).max(80).optional(),
    pageId: z.string().trim().min(1).max(80).optional(),
    scopePageId: z.string().uuid().optional(),
    approvalId: z.string().trim().min(1).max(80).optional(),
  })
  .strict()
  .refine((value) => value.message.length > 0 || (value.attachments?.length ?? 0) > 0, {
    message: '消息内容或附件至少需要一项',
  })
  .refine((value) => !value.approvalId || Boolean(value.conversationId), {
    message: '使用 approvalId 时必须提供原 conversationId',
  });

const ZERO_USAGE = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  totalTokens: 0,
};

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const env = getEnv();
    const input = await parseJsonBody(context.request, schema);
    const permission = input.permission ?? (auth.user.role === 'viewer' ? 'read' : 'write');
    if (permission === 'write' && auth.user.role === 'viewer') {
      throw new ForbiddenError('只读账号不能请求写入模式');
    }
    const scopePageId = input.scopePageId;
    if (scopePageId && auth.user.role !== 'admin') {
      throw new ForbiddenError('Studio Pilot 仅管理员可用');
    }

    const stack = await buildAiStack({
      env,
      user: auth.user,
      requestId: context.locals.requestId,
      selection: {
        ...(input.providerId ? { providerId: input.providerId } : {}),
        ...(input.modelId ? { modelId: input.modelId } : {}),
      },
      ...(scopePageId ? { allowedTools: STUDIO_PAGE_TOOL_NAMES } : {}),
    });
    const scopedPage = scopePageId ? await stack.pages.getPage(scopePageId) : null;
    if (scopePageId && !scopedPage) {
      throw new NotFoundError('当前 Studio 页面不存在');
    }

    const attachments: MessageAttachment[] = [];
    for (const item of input.attachments ?? []) {
      const media = await stack.media.getMedia(item.mediaId);
      if (!media) throw new NotFoundError('附件不存在或已被移除');
      attachments.push({
        id: media.id,
        filename: media.filename,
        mimeType: media.mimeType,
        size: media.size,
        url: media.url,
        altText: media.altText,
      });
    }

    let conversationId = input.conversationId;
    if (conversationId) {
      const existing = await stack.conversationRepo.getById(conversationId);
      if (!existing || existing.userId !== auth.user.id) {
        throw new NotFoundError('对话不存在');
      }
      if ((existing.scopePageId ?? null) !== (scopePageId ?? null)) {
        throw new NotFoundError('对话不存在');
      }
    } else {
      const conversation = await stack.conversationRepo.create({
        userId: auth.user.id,
        title: input.message.slice(0, 60) || '附件对话',
        ...(scopePageId ? { scopePageId } : {}),
      });
      conversationId = conversation.id;
    }

    // Load prior history BEFORE saving the new user message, otherwise the
    // current message would appear twice (history + prompt).
    const prior = input.conversationId
      ? await stack.conversationRepo.listMessages({ conversationId, limit: 40 })
      : [];
    const historyContexts = new Map<string, string>();
    let historyMarkdownBudget = MAX_HISTORY_MARKDOWN_CHARS;
    // Newer attachments get the remaining Markdown budget first.
    for (const message of [...prior].reverse()) {
      if (message.attachments.length === 0) continue;
      const built = await buildAttachmentContext(message.attachments, stack.media, {
        includeMarkdownContent: historyMarkdownBudget > 0,
        maxMarkdownChars: historyMarkdownBudget,
        maxCharsPerFile: MAX_HISTORY_MARKDOWN_CHARS_PER_FILE,
      });
      historyMarkdownBudget = Math.max(
        0,
        historyMarkdownBudget - built.usedMarkdownChars,
      );
      historyContexts.set(message.id, built.text);
    }
    const history = prior
      .filter((message) => message.role === 'user' || message.role === 'assistant')
      .map((message) => {
        const context = historyContexts.get(message.id) ?? '';
        return {
          role: message.role as 'user' | 'assistant',
          content: context ? `${message.content}\n\n${context}` : message.content,
        };
      });

    const attachmentNote = (
      await buildAttachmentContext(attachments, stack.media, {
        includeMarkdownContent: true,
      })
    ).text;
    let runtimeMessage =
      [input.message, attachmentNote].filter(Boolean).join('\n\n') ||
      '请查看用户附加的媒体文件。';
    if (!input.message && attachmentNote) runtimeMessage = `请查看这些附件。\n\n${attachmentNote}`;
    if (input.approvalId) {
      const approval = await stack.approvals.getById(input.approvalId);
      if (!approval || approval.requestedBy !== auth.user.id) {
        throw new ForbiddenError('审批不存在或不属于当前用户');
      }
      if (approval.status !== 'approved') {
        throw new ForbiddenError('该操作尚未被批准、已被拒绝或已过期');
      }
      if (new Date(approval.expiresAt).getTime() <= Date.now()) {
        throw new ForbiddenError('该审批已过期，请重新发起请求并确认');
      }
      // The approval is bound to user + conversation + tool + exact args and is
      // re-verified by ToolGuard. This trusted note only helps the model retry
      // the operation the human approved; it does not itself authorize a tool.
      runtimeMessage += `\n\n[Trusted system note] A human explicitly approved a pending high-risk tool call. Tool: ${approval.toolName}. Exact arguments: ${JSON.stringify(approval.args)}. Retry that exact tool call now. The server will verify the approval against the tool name, conversation, argument hash, and user.`;
    }

    await stack.conversationRepo.addMessage({
      conversationId,
      role: 'user',
      content: input.message,
      attachments,
    });

    const runId = crypto.randomUUID();
    await stack.runRepo.createQueued({
      id: runId,
      conversationId,
      userId: auth.user.id,
      requestId: context.locals.requestId,
      mode: input.mode,
      permission,
      providerId: stack.resolved.provider.id,
      modelId: stack.resolved.model.id,
      userMessage: input.message,
    });

    const events = new AgentEventEmitter(runId);
    const queue = new AgentEventQueue();
    // Persist the final assistant message before the terminal SSE event is
    // released, so clients that fetch the conversation immediately see it.
    events.subscribe(async (event: AgentEvent) => {
      if (event.type !== 'agent_complete') return;
      try {
        await stack.runRepo.setFinalContent(runId, event.payload.content);
        await stack.conversationRepo.addMessage({
          conversationId: conversationId!,
          role: 'assistant',
          content: event.payload.content,
          providerId: stack.resolved.provider.id,
          modelId: stack.resolved.model.id,
          runId,
        });
      } catch (error) {
        console.error('[ai-chat] failed to persist assistant message', {
          runId,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    });
    events.subscribe((event) => queue.push(event));

    const runPromise = (async () => {
      try {
        await stack.executor.run({
          runId,
          conversationId,
          userMessage: runtimeMessage,
          mode: input.mode,
          permission,
          actor: { id: auth.user.id, email: auth.user.email, role: auth.user.role },
          requestId: context.locals.requestId,
          ...(input.postId ? { postId: input.postId } : {}),
          ...(scopePageId
            ? { pageId: scopePageId, scopePageId }
            : input.pageId
              ? { pageId: input.pageId }
              : {}),
          ...(scopePageId && scopedPage
            ? {
                extraSystemPrompt: studioPilotSystemPrompt({
                  pageId: scopedPage.id,
                  title: scopedPage.title,
                  slug: scopedPage.slug,
                }),
              }
            : {}),
          ...(input.approvalId ? { approvalId: input.approvalId } : {}),
          signal: context.request.signal,
          history,
          events,
        });
      } catch (error) {
        const normalized = normalizeAgentError(error);
        const message = normalized.message || 'AI 运行失败';
        await events.emit({
          type: 'agent_error',
          payload: { code: normalized.code, message, retryable: normalized.retryable },
        });
        try {
          const repo = new AgentRunRepository(env.DB);
          const run = await repo.getById(runId);
          if (run && (run.status === 'queued' || run.status === 'running')) {
            await repo.finishRun({
              runId,
              status: 'error',
              finishedAt: Date.now(),
              usage: ZERO_USAGE,
              turns: 0,
              toolCalls: 0,
              errorMessage: message,
            });
          }
        } catch (persistError) {
          console.error('[ai-chat] failed to mark run error', {
            runId,
            message: persistError instanceof Error ? persistError.message : String(persistError),
          });
        }
      } finally {
        queue.close();
      }
    })();

    await recordAudit(stack.auditRepo, {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'ai.chat.start',
      resourceType: 'agent_run',
      resourceId: runId,
      metadata: {
        conversationId,
        mode: input.mode,
        permission,
        providerId: stack.resolved.provider.id,
        modelId: stack.resolved.model.id,
      },
    });

    const cf = (context.locals as { cfContext?: { waitUntil(promise: Promise<unknown>): void } })
      .cfContext;
    cf?.waitUntil(runPromise);

    return createSseResponse(queue, {
      signal: context.request.signal,
      headers: { 'X-Request-Id': context.locals.requestId },
      onCancel: (reason) => {
        stack.executor.getAbortRegistry().abort(runId, reason);
        void stack.runRepo.requestAbort(runId).catch(() => undefined);
      },
      onError: (error) => {
        console.error('[ai-chat] SSE producer error', {
          runId,
          message: error instanceof Error ? error.message : String(error),
        });
      },
    });
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'ai:chat', limit: 30, windowSeconds: 60 },
  },
);
