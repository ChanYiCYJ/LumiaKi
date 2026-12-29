import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { ServiceUnavailableError } from '@/server/http/errors';
import { jsonResponse, parseJsonBody, withApi } from '@/server/http/api';
import {
  exchangeGitalkOAuthCode,
  resolveGitalkOAuthCredentials,
} from '@/server/services/gitalk-token-service';

const schema = z
  .object({
    code: z.string().trim().min(1).max(500),
    client_id: z.string().optional(),
    client_secret: z.string().optional(),
  });

/**
 * Same-origin OAuth token proxy for Gitalk.
 *
 * Gitalk normally relies on a third-party CORS proxy. This route exchanges the
 * GitHub authorization code with GitHub using the Worker's own Gitalk client
 * credentials, so the flow does not depend on a public demo proxy. The incoming
 * client_id/client_secret fields are accepted for Gitalk compatibility but are
 * ignored in favour of the server configuration.
 */
export const POST: APIRoute = withApi(
  async (context) => {
    const env = getEnv();
    const credentials = await resolveGitalkOAuthCredentials(env.DB, env);
    if (!credentials) {
      throw new ServiceUnavailableError('Gitalk 评论未配置完整的 GitHub OAuth 应用');
    }

    const input = await parseJsonBody(context.request, schema);
    const result = await exchangeGitalkOAuthCode(credentials, input.code);
    if (!result.ok) {
      return new Response(JSON.stringify(result.data), {
        status: result.status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Request-Id': context.locals.requestId ?? '',
        },
      });
    }
    return jsonResponse(result.data, context);
  },
  {
    auth: 'public',
    csrf: false,
    rateLimit: { scope: 'comments:gitalk-token', limit: 30, windowSeconds: 300 },
  },
);
