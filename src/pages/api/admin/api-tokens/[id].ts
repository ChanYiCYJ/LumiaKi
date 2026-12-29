import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { ConflictError, ForbiddenError, NotFoundError } from '@/server/http/errors';
import { jsonResponse, requireAgentConfigure, withApi } from '@/server/http/api';
import { ApiTokenRepository } from '@/server/db/api-token-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { UserRepository } from '@/server/db/user-repository';
import { ApiTokenService } from '@/server/services/api-token-service';
import { recordAudit } from '@/server/services/audit-helper';

export const DELETE: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAgentConfigure(rawAuth);
    const env = getEnv();
    const id = context.params.id;
    if (!id) throw new NotFoundError('令牌不存在');
    const service = new ApiTokenService(new ApiTokenRepository(env.DB), new UserRepository(env.DB));
    const token = await service.findById(id);
    if (!token) throw new NotFoundError('令牌不存在');
    if (auth.user.role !== 'admin' && token.createdBy !== auth.user.id) {
      throw new ForbiddenError('只能管理本账号的令牌');
    }
    const permanentParam = context.url.searchParams.get('permanent');
    if (permanentParam === '1' || permanentParam === 'true') {
      if (!token.revokedAt) throw new ConflictError('请先撤销令牌，再删除');
      if (!(await service.deleteRevoked(id))) throw new NotFoundError('令牌不存在');
      await recordAudit(new AuditRepository(env.DB), {
        requestId: context.locals.requestId,
        actorId: auth.user.id,
        action: 'api_token.delete',
        resourceType: 'api_token',
        resourceId: id,
        metadata: { name: token.name, prefix: token.prefix, ownerId: token.createdBy },
      });
      return jsonResponse({ ok: true }, context);
    }
    const revoked = await service.revoke(id);
    if (!revoked) throw new NotFoundError('令牌不存在或已撤销');
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'api_token.revoke',
      resourceType: 'api_token',
      resourceId: id,
      metadata: { ownerId: token.createdBy },
    });
    return jsonResponse({ ok: true }, context);
  },
  { auth: 'required', csrf: true },
);
