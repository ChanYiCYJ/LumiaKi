import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { jsonResponse, requireAdmin, withApi } from '@/server/http/api';
import { NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { UserRepository } from '@/server/db/user-repository';
import { AccountService } from '@/server/services/account-service';
import { createGitHubAuthService } from '@/server/services/github-auth-service';

export const DELETE: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAdmin(rawAuth);
    const id = context.params.id;
    if (!id) throw new NotFoundError('账号不存在');
    const env = getEnv();
    await createGitHubAuthService(env, context.request.url).unbind({
      userId: id,
      actorId: auth.user.id,
      requestId: context.locals.requestId,
    });
    const account = await new AccountService(
      new UserRepository(env.DB),
      new AuditRepository(env.DB),
    ).getAccount(id);
    if (!account) throw new NotFoundError('账号不存在');
    return jsonResponse({ account }, context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'accounts:github-unbind', limit: 30, windowSeconds: 60 },
  },
);
