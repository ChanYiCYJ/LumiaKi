import type { APIContext, APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { clientIp, withApi } from '@/server/http/api';
import { AppError } from '@/server/http/errors';
import { createSessionCookie, isHttpsRequest } from '@/server/http/cookies';
import { appendQueryParams, redirectResponse, sanitizeNextPath } from '@/server/http/redirect';
import {
  createGitHubAuthService,
  getGitHubOAuthConfig,
  verifyGitHubOAuthState,
  type GitHubOAuthStatePayload,
} from '@/server/services/github-auth-service';

function absoluteRedirect(context: APIContext, path: string, init: ResponseInit = {}): Response {
  return redirectResponse(new URL(path, context.request.url).toString(), init);
}

function loginErrorRedirect(context: APIContext, error: string, next?: string): Response {
  const params = new URLSearchParams({ error });
  if (next) params.set('next', next);
  return absoluteRedirect(context, `/login?${params.toString()}`);
}

function bindErrorReason(error: unknown): string {
  const code = error instanceof AppError ? error.code : '';
  if (code === 'GITHUB_ACCOUNT_TAKEN') return 'taken';
  if (code === 'GITHUB_ALREADY_BOUND_OTHER') return 'replace_required';
  return 'oauth_failed';
}

function bindFailureRedirect(
  context: APIContext,
  next: string,
  reason: string,
): Response {
  return absoluteRedirect(
    context,
    appendQueryParams(next, { github: 'error', github_reason: reason }),
  );
}

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    const env = getEnv();
    const config = getGitHubOAuthConfig(env, context.request.url);
    if (!config) return loginErrorRedirect(context, 'github_unavailable');

    const rawState = context.url.searchParams.get('state')?.trim() ?? '';
    const oauthError = context.url.searchParams.get('error');
    if (oauthError) {
      const denied = oauthError === 'access_denied';
      if (rawState) {
        try {
          const payload = await verifyGitHubOAuthState(config, rawState);
          if (payload.mode === 'bind' && rawAuth && rawAuth.user.id === payload.userId) {
            const safeNext = sanitizeNextPath(payload.next, '/admin/account');
            return bindFailureRedirect(context, safeNext, denied ? 'denied' : 'oauth_failed');
          }
        } catch {
          // Invalid/expired state falls through to the generic login error.
        }
      }
      return loginErrorRedirect(context, denied ? 'github_denied' : 'github_failed');
    }

    const code = context.url.searchParams.get('code')?.trim() ?? '';
    if (!code || !rawState) return loginErrorRedirect(context, 'github_invalid');

    let payload: GitHubOAuthStatePayload;
    try {
      payload = await verifyGitHubOAuthState(config, rawState);
    } catch {
      return loginErrorRedirect(context, 'github_invalid');
    }
    const fallbackNext = payload.mode === 'bind' ? '/admin/account' : '/admin';
    const safeNext = sanitizeNextPath(payload.next, fallbackNext);

    if (payload.mode === 'bind' && (!rawAuth || rawAuth.user.id !== payload.userId)) {
      return loginErrorRedirect(context, 'github_session_mismatch', safeNext);
    }

    const service = createGitHubAuthService(env, context.request.url);
    try {
      const result = await service.complete({
        code,
        state: rawState,
        currentUserId: rawAuth?.user.id ?? null,
        userAgent: context.request.headers.get('user-agent') ?? undefined,
        ip: clientIp(context),
        requestId: context.locals.requestId,
      });
      if (result.mode === 'login') {
        const cookie = createSessionCookie(result.login.token, {
          secure: isHttpsRequest(context.request),
        });
        return absoluteRedirect(context, result.next, { headers: { 'Set-Cookie': cookie } });
      }
      return absoluteRedirect(context, appendQueryParams(result.next, { github: 'bound' }));
    } catch (error) {
      if (payload.mode === 'bind') {
        if (error instanceof AppError && error.code === 'GITHUB_BIND_SESSION_MISMATCH') {
          return loginErrorRedirect(context, 'github_session_mismatch', safeNext);
        }
        return bindFailureRedirect(context, safeNext, bindErrorReason(error));
      }
      if (error instanceof AppError && error.code === 'GITHUB_ACCOUNT_NOT_BOUND') {
        return loginErrorRedirect(context, 'github_unbound', safeNext);
      }
      console.error('[auth/github/callback] login failed', {
        requestId: context.locals.requestId,
        code: error instanceof AppError ? error.code : undefined,
        message: error instanceof Error ? error.message : String(error),
      });
      return loginErrorRedirect(context, 'github_failed', safeNext);
    }
  },
  {
    auth: 'optional',
    csrf: false,
    rateLimit: { scope: 'auth:github:callback', limit: 30, windowSeconds: 300 },
  },
);
