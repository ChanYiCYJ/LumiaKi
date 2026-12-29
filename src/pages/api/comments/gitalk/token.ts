import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { AppError, ServiceUnavailableError } from '@/server/http/errors';
import { jsonResponse, parseJsonBody, withApi } from '@/server/http/api';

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
    const clientID = typeof env.GITALK_CLIENT_ID === 'string' ? env.GITALK_CLIENT_ID.trim() : '';
    const clientSecret =
      typeof env.GITALK_CLIENT_SECRET === 'string' ? env.GITALK_CLIENT_SECRET.trim() : '';
    if (!clientID || !clientSecret) {
      throw new ServiceUnavailableError('Gitalk 评论未配置完整的 GitHub OAuth 应用');
    }

    const input = await parseJsonBody(context.request, schema);
    let upstream: Response;
    try {
      upstream = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'Lumia-Blog-Gitalk-Proxy',
        },
        body: new URLSearchParams({
          client_id: clientID,
          client_secret: clientSecret,
          code: input.code,
        }),
      });
    } catch {
      throw new AppError(502, 'GITALK_OAUTH_UNAVAILABLE', 'GitHub OAuth 服务暂时不可用，请稍后重试', {
        retryable: true,
      });
    }

    const raw = await upstream.text();
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new AppError(502, 'GITALK_OAUTH_INVALID_RESPONSE', 'GitHub OAuth 返回了无法识别的响应');
    }
    if (!data || typeof data !== 'object') {
      throw new AppError(502, 'GITALK_OAUTH_INVALID_RESPONSE', 'GitHub OAuth 返回了无法识别的响应');
    }
    if (!upstream.ok) {
      return new Response(JSON.stringify(data), {
        status: upstream.status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Request-Id': context.locals.requestId ?? '',
        },
      });
    }
    return jsonResponse(data, context);
  },
  {
    auth: 'public',
    csrf: false,
    rateLimit: { scope: 'comments:gitalk-token', limit: 30, windowSeconds: 300 },
  },
);
