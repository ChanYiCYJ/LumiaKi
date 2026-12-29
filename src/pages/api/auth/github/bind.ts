import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { requireAuth, withApi } from '@/server/http/api';
import { appendQueryParams, redirectResponse, sanitizeNextPath } from '@/server/http/redirect';
import {
  createGitHubAuthService,
  getGitHubOAuthConfig,
} from '@/server/services/github-auth-service';

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const env = getEnv();
    const next = sanitizeNextPath(context.url.searchParams.get('next'), '/admin/account');
    if (!getGitHubOAuthConfig(env, context.request.url)) {
      return redirectResponse(
        new URL(appendQueryParams(next, { github: 'unavailable' }), context.request.url).toString(),
      );
    }
    const service = createGitHubAuthService(env, context.request.url);
    const authorizeUrl = await service.buildAuthorizeUrl({
      mode: 'bind',
      userId: auth.user.id,
      next,
    });
    return redirectResponse(authorizeUrl);
  },
  {
    auth: 'required',
    csrf: false,
    rateLimit: { scope: 'auth:github:bind', limit: 20, windowSeconds: 300 },
  },
);
