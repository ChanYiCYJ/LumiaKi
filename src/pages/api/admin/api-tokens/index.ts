import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import {
  jsonResponse,
  parseJsonBody,
  requireAgentConfigure,
  withApi,
} from '@/server/http/api';
import { ForbiddenError, NotFoundError } from '@/server/http/errors';
import { ApiTokenRepository } from '@/server/db/api-token-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { UserRepository } from '@/server/db/user-repository';
import { ApiTokenService } from '@/server/services/api-token-service';
import { recordAudit } from '@/server/services/audit-helper';
import { API_TOKEN_SCOPE_NAMES } from '@/config/api-token-scopes';

const scopeSchema = z.enum(API_TOKEN_SCOPE_NAMES);

const createSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    scopes: z.array(scopeSchema).min(1).max(API_TOKEN_SCOPE_NAMES.length).optional(),
    expiresInDays: z.number().int().min(1).max(3650).optional(),
    ownerId: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

function serviceFor(env: Cloudflare.Env): ApiTokenService {
  return new ApiTokenService(new ApiTokenRepository(env.DB), new UserRepository(env.DB));
}

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAgentConfigure(rawAuth);
    const env = getEnv();
    const users = new UserRepository(env.DB);
    const service = serviceFor(env);
    const tokens = await service.list(auth.user.role === 'admin' ? undefined : auth.user.id);
    const accountMap = new Map<string, { id: string; name: string; email: string; role: string }>();
    if (auth.user.role === 'admin') {
      for (const user of await users.list()) {
        accountMap.set(user.id, {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
        });
      }
    } else {
      accountMap.set(auth.user.id, {
        id: auth.user.id,
        name: auth.user.name,
        email: auth.user.email,
        role: auth.user.role,
      });
    }
    return jsonResponse(
      {
        tokens: tokens.map((token) => {
          const owner = token.createdBy ? accountMap.get(token.createdBy) : undefined;
          return {
            id: token.id,
            name: token.name,
            prefix: token.prefix,
            scopes: token.scopes,
            lastUsedAt: token.lastUsedAt,
            expiresAt: token.expiresAt,
            revokedAt: token.revokedAt,
            createdAt: token.createdAt,
            ownerId: token.createdBy,
            ownerName: owner?.name ?? '已删除账号',
            ownerEmail: owner?.email ?? '',
            ownerRole: owner?.role ?? null,
          };
        }),
      },
      context,
    );
  },
  { auth: 'required', csrf: false },
);

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAgentConfigure(rawAuth);
    const env = getEnv();
    const input = await parseJsonBody(context.request, createSchema);
    const users = new UserRepository(env.DB);
    let ownerId = auth.user.id;
    if (input.ownerId && input.ownerId !== auth.user.id) {
      if (auth.user.role !== 'admin') {
        throw new ForbiddenError('子账号只能为本账号签发令牌');
      }
      const target = await users.findById(input.ownerId);
      if (!target) throw new NotFoundError('所选账号不存在');
      ownerId = target.id;
    }
    const owner = await users.findById(ownerId);
    if (!owner) throw new NotFoundError('所选账号不存在');
    const issued = await serviceFor(env).issue({
      name: input.name,
      createdBy: owner.id,
      ...(input.scopes ? { scopes: input.scopes } : {}),
      ...(input.expiresInDays ? { expiresInDays: input.expiresInDays } : {}),
    });
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'api_token.issue',
      resourceType: 'api_token',
      resourceId: issued.id,
      metadata: {
        name: issued.name,
        scopes: issued.scopes,
        ownerId: owner.id,
        ownerRole: owner.role,
      },
    });
    return jsonResponse(
      {
        token: {
          ...issued,
          ownerId: owner.id,
          ownerName: owner.name,
          ownerEmail: owner.email,
          ownerRole: owner.role,
        },
      },
      context,
      { status: 201 },
    );
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'api-tokens:issue', limit: 20, windowSeconds: 300 },
  },
);
