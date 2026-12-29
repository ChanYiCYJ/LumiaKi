import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { jsonResponse, parseJsonBody, requireAuth, withApi } from '@/server/http/api';
import { AuditRepository } from '@/server/db/audit-repository';
import { UserRepository } from '@/server/db/user-repository';
import { AccountService } from '@/server/services/account-service';

const updateProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    avatarUrl: z.string().trim().max(500).nullable().optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((item) => item !== undefined), {
    message: '至少提供一个要更新的字段',
  });

export const PATCH: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const input = await parseJsonBody(context.request, updateProfileSchema);
    const env = getEnv();
    const service = new AccountService(
      new UserRepository(env.DB),
      new AuditRepository(env.DB),
    );
    const account = await service.updateProfile({
      userId: auth.user.id,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
      actorId: auth.user.id,
      requestId: context.locals.requestId,
    });
    return jsonResponse(
      {
        user: {
          id: account.id,
          email: account.email,
          name: account.name,
          role: account.role,
          avatarUrl: account.avatarUrl,
          permissions: account.permissions,
          githubLogin: account.githubLogin,
          githubBoundAt: account.githubBoundAt,
        },
      },
      context,
    );
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'accounts:profile', limit: 60, windowSeconds: 60 },
  },
);
