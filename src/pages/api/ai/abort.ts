import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import {
  withApi,
  jsonResponse,
  parseJsonBody,
  requireAuth,
} from '@/server/http/api';
import { ForbiddenError, NotFoundError } from '@/server/http/errors';
import { AgentRunRepository } from '@/server/db/agent-run-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { globalAgentAbortRegistry } from '@/server/services/abort-registry';
import { recordAudit } from '@/server/services/audit-helper';

const schema = z.object({ runId: z.string().trim().min(1).max(80) }).strict();

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const env = getEnv();
    const input = await parseJsonBody(context.request, schema);
    const runs = new AgentRunRepository(env.DB);
    const run = await runs.getById(input.runId);
    if (!run) throw new NotFoundError('Agent 运行不存在');
    if (run.userId !== auth.user.id && auth.user.role !== 'admin') {
      throw new ForbiddenError('无权中止其他用户的运行');
    }

    const immediate = globalAgentAbortRegistry.abort(input.runId, 'user_aborted');
    let durable = false;
    if (run.status === 'queued' || run.status === 'running') {
      durable = await runs.requestAbort(input.runId);
    }
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'ai.abort',
      resourceType: 'agent_run',
      resourceId: input.runId,
      metadata: { immediate, durable, previousStatus: run.status },
    });
    return jsonResponse(
      {
        runId: input.runId,
        aborted: immediate || durable,
        status: immediate || durable ? 'abort_requested' : run.status,
      },
      context,
    );
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'ai:abort', limit: 60, windowSeconds: 60 },
  },
);
