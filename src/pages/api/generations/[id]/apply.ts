import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, requireAuth } from '@/server/http/api';
import { ForbiddenError, NotFoundError } from '@/server/http/errors';
import { GenerationRepository } from '@/server/db/generation-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { recordAudit } from '@/server/services/audit-helper';
import { generationServiceFor } from '@/server/services/generation-runtime';

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    if (auth.user.role === 'viewer') throw new ForbiddenError('只读账号不能应用生成草稿');
    const env = getEnv();
    const id = context.params.id;
    if (!id) throw new NotFoundError('生成草稿不存在');
    const repo = new GenerationRepository(env.DB);
    const existing = await repo.getById(id);
    if (!existing) throw new NotFoundError('生成草稿不存在');
    if (existing.createdBy !== auth.user.id && auth.user.role !== 'admin') {
      throw new ForbiddenError('无权应用其他用户的生成草稿');
    }
    const service = generationServiceFor(env);
    const result = await service.apply({ id, actorId: auth.user.id });
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'generation.apply',
      resourceType: result.targetType,
      resourceId: result.targetId,
      metadata: { generationId: id, version: result.generation.updatedAt },
    });
    return jsonResponse(result, context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'generations:apply', limit: 30, windowSeconds: 60 },
  },
);
