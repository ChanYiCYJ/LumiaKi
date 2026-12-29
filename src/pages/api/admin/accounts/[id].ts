import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { jsonResponse, parseJsonBody, requireAdmin, withApi } from '@/server/http/api';
import { NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { UserRepository } from '@/server/db/user-repository';
import { AccountService } from '@/server/services/account-service';
import { ACCOUNT_PERMISSION_NAMES } from '@/config/account-permissions';

const permissionSchema = z.enum(ACCOUNT_PERMISSION_NAMES);

const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    avatarUrl: z.string().trim().max(500).nullable().optional(),
    role: z.enum(['admin', 'editor', 'viewer']).optional(),
    permissions: z
      .array(permissionSchema)
      .max(ACCOUNT_PERMISSION_NAMES.length)
      .optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((item) => item !== undefined), {
    message: '至少提供一个要更新的字段',
  });

export const PATCH: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAdmin(rawAuth);
    const id = context.params.id;
    if (!id) throw new NotFoundError('账号不存在');
    const input = await parseJsonBody(context.request, updateSchema);
    const env = getEnv();
    const service = new AccountService(
      new UserRepository(env.DB),
      new AuditRepository(env.DB),
    );
    const account = await service.updateAccount({
      id,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.role !== undefined ? { role: input.role } : {}),
      ...(input.permissions !== undefined ? { permissions: input.permissions } : {}),
      ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
      actorId: auth.user.id,
      requestId: context.locals.requestId,
    });
    return jsonResponse({ account }, context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'accounts:update', limit: 60, windowSeconds: 60 },
  },
);
