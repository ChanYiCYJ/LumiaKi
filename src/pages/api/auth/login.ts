import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, assertSameOrigin, clientIp } from '@/server/http/api';
import { AuthService } from '@/server/services/auth-service';
import { AuditRepository } from '@/server/db/audit-repository';
import { SessionRepository } from '@/server/db/session-repository';
import { UserRepository } from '@/server/db/user-repository';
import { createSessionCookie, isHttpsRequest } from '@/server/http/cookies';

const schema = z.object({
  email: z.string().trim().min(3).max(254),
  password: z.string().min(1).max(200),
});

export const POST: APIRoute = withApi(
  async (context) => {
    assertSameOrigin(context);
    const env = getEnv();
    const input = await parseJsonBody(context.request, schema);
    const auth = new AuthService({
      users: new UserRepository(env.DB),
      sessions: new SessionRepository(env.DB),
      audit: new AuditRepository(env.DB),
      adminBootstrapToken: env.ADMIN_BOOTSTRAP_TOKEN,
    });
    const result = await auth.login({
      email: input.email,
      password: input.password,
      userAgent: context.request.headers.get('user-agent') ?? undefined,
      ip: clientIp(context),
      requestId: context.locals.requestId,
    });
    const cookie = createSessionCookie(result.token, {
      secure: isHttpsRequest(context.request),
    });
    return jsonResponse(
      {
        user: result.user,
        csrfToken: result.csrfToken,
        expiresAt: result.expiresAt,
      },
      context,
      { headers: { 'Set-Cookie': cookie } },
    );
  },
  {
    auth: 'public',
    csrf: false,
    rateLimit: { scope: 'auth:login', limit: 20, windowSeconds: 300 },
  },
);
