import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { jsonResponse, parseJsonBody, requireAdmin, withApi } from '@/server/http/api';
import { AuditRepository } from '@/server/db/audit-repository';
import { UserRepository } from '@/server/db/user-repository';
import { AccountService } from '@/server/services/account-service';
import { ACCOUNT_PERMISSION_NAMES } from '@/config/account-permissions';

const permissionSchema = z.enum(ACCOUNT_PERMISSION_NAMES);

const createSchema = z
  .object({
    email: z.string().trim().min(3).max(254),
    name: z.string().trim().min(1).max(80),
    password: z.string().min(10).max(200),
    role: z.enum(['admin', 'editor', 'viewer']),
    permissions: z
      .array(permissionSchema)
      .max(ACCOUNT_PERMISSION_NAMES.length)
      .optional(),
    avatarUrl: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

function serviceFor(env: Cloudflare.Env): AccountService {
  return new AccountService(
    new UserRepository(env.DB),
    new AuditRepository(env.DB),
  );
}

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    requireAdmin(rawAuth);
    const accounts = await serviceFor(getEnv()).listAccounts();
    return jsonResponse({ accounts }, context);
  },
  { auth: 'required', csrf: false },
);

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAdmin(rawAuth);
    const input = await parseJsonBody(context.request, createSchema);
    const account = await serviceFor(getEnv()).createAccount({
      email: input.email,
      name: input.name,
      password: input.password,
      role: input.role,
      ...(input.permissions !== undefined ? { permissions: input.permissions } : {}),
      ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
      actorId: auth.user.id,
      requestId: context.locals.requestId,
    });
    return jsonResponse({ account }, context, { status: 201 });
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'accounts:create', limit: 20, windowSeconds: 300 },
  },
);
