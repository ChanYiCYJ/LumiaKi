import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { jsonResponse, requireAuth, withApi } from '@/server/http/api';
import { createGitHubAuthService } from '@/server/services/github-auth-service';

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const user = await createGitHubAuthService(getEnv(), context.request.url).unbind({
      userId: auth.user.id,
      actorId: auth.user.id,
      requestId: context.locals.requestId,
    });
    return jsonResponse({ user }, context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'auth:github:unbind', limit: 30, windowSeconds: 60 },
  },
);
