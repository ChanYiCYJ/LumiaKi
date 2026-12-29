import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi } from '@/server/http/api';
import { redirectResponse, sanitizeNextPath } from '@/server/http/redirect';
import {
  createGitHubAuthService,
  getGitHubOAuthConfig,
} from '@/server/services/github-auth-service';

function loginUnavailableUrl(requestUrl: string, next: string): string {
  const url = new URL('/login', requestUrl);
  url.searchParams.set('error', 'github_unavailable');
  if (next !== '/admin') url.searchParams.set('next', next);
  return url.toString();
}

export const GET: APIRoute = withApi(
  async (context) => {
    const env = getEnv();
    const next = sanitizeNextPath(context.url.searchParams.get('next'), '/admin');
    if (!getGitHubOAuthConfig(env, context.request.url)) {
      return redirectResponse(loginUnavailableUrl(context.request.url, next));
    }
    const service = createGitHubAuthService(env, context.request.url);
    const authorizeUrl = await service.buildAuthorizeUrl({ mode: 'login', next });
    return redirectResponse(authorizeUrl);
  },
  {
    auth: 'public',
    csrf: false,
    rateLimit: { scope: 'auth:github:start', limit: 20, windowSeconds: 300 },
  },
);
