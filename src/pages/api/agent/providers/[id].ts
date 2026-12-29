import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentJsonBody, withAgentApi } from '@/server/http/agent-api';
import { BadRequestError, NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { ProviderRepository } from '@/server/db/provider-repository';
import { ProviderService } from '@/server/services/provider-service';
import { recordAudit } from '@/server/services/audit-helper';
import { agentProviderToggleSchema } from '@/server/validation/agent';

export const PATCH: APIRoute = withAgentApi(
  {
    scope: 'providers:manage',
    adminOnly: true,
    rateLimit: { scope: 'agent:providers-write', limit: 60, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('Provider 不存在');
    const input = await parseAgentJsonBody(context.request, agentProviderToggleSchema);
    const repo = new ProviderRepository(env.DB);
    const service = new ProviderService(env, repo);
    const info = await service.getProviderInfo(id);
    if (!info) throw new NotFoundError('Provider 不存在');
    const stored = await repo.getById(id);
    if (!stored) {
      throw new BadRequestError('内置 Provider 尚未保存自定义配置，请先通过 POST /api/agent/providers 保存后再切换启用状态');
    }
    const changed = await service.setEnabled(id, input.enabled);
    if (!changed) throw new NotFoundError('Provider 不存在');
    const provider = await service.getProviderInfo(id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'provider.set_enabled',
      resourceType: 'model_provider',
      resourceId: id,
      metadata: { enabled: input.enabled, tokenId: actor.tokenId },
    });
    return jsonResponse({ provider }, context);
  },
);
