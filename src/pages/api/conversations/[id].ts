import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import {
  noContentResponse,
  jsonResponse,
  parseJsonBody,
  requireAuth,
  withApi,
} from '@/server/http/api';
import { NotFoundError } from '@/server/http/errors';
import { AgentRunRepository } from '@/server/db/agent-run-repository';
import { ApprovalRepository } from '@/server/db/approval-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { ConversationRepository } from '@/server/db/conversation-repository';
import { recordAudit } from '@/server/services/audit-helper';

const renameSchema = z
  .object({
    title: z.string().trim().min(1).max(80),
  })
  .strict();

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const env = getEnv();
    const id = context.params.id;
    if (!id) throw new NotFoundError('对话不存在');
    const repo = new ConversationRepository(env.DB);
    const conversation = await repo.getById(id);
    if (!conversation || conversation.userId !== auth.user.id) {
      throw new NotFoundError('对话不存在');
    }
    const messages = await repo.listMessages({ conversationId: id, limit: 100 });
    const runRepo = new AgentRunRepository(env.DB);
    const runs = await runRepo.list({
      conversationId: id,
      userId: auth.user.id,
      limit: 20,
    });
    const runViews = await Promise.all(
      runs.map(async (run) => ({
        id: run.id,
        status: run.status,
        mode: run.mode,
        providerId: run.providerId,
        modelId: run.modelId,
        approvalId: run.approvalId,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        toolCalls: (await runRepo.listToolCalls(run.id)).map((tool) => ({
          id: tool.toolCallId,
          toolName: tool.toolName,
          risk: tool.risk,
          status: tool.status,
          errorMessage: tool.errorMessage,
          durationMs: tool.durationMs,
          startedAt: tool.startedAt,
          finishedAt: tool.finishedAt,
        })),
      })),
    );
    return jsonResponse(
      {
        conversation,
        messages: messages.filter((message) => message.role === 'user' || message.role === 'assistant'),
        runs: runViews,
      },
      context,
    );
  },
  { auth: 'required', csrf: false },
);

export const PATCH: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const env = getEnv();
    const id = context.params.id;
    if (!id) throw new NotFoundError('对话不存在');
    const input = await parseJsonBody(context.request, renameSchema);
    const repo = new ConversationRepository(env.DB);
    const conversation = await repo.rename({
      id,
      userId: auth.user.id,
      title: input.title,
    });
    if (!conversation) throw new NotFoundError('对话不存在');
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'conversation.rename',
      resourceType: 'conversation',
      resourceId: conversation.id,
    });
    return jsonResponse({ conversation }, context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'conversations:write', limit: 60, windowSeconds: 60 },
  },
);

export const DELETE: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const env = getEnv();
    const id = context.params.id;
    if (!id) throw new NotFoundError('对话不存在');
    const deleted = await new ConversationRepository(env.DB).delete({
      id,
      userId: auth.user.id,
    });
    if (!deleted) throw new NotFoundError('对话不存在');
    await new ApprovalRepository(env.DB).expireForConversation({
      conversationId: id,
      requestedBy: auth.user.id,
    });
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'conversation.delete',
      resourceType: 'conversation',
      resourceId: id,
    });
    return noContentResponse(context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'conversations:write', limit: 60, windowSeconds: 60 },
  },
);
