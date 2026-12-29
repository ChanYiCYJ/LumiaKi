import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { assertSameOrigin, jsonResponse, parseJsonBody, withApi } from '@/server/http/api';
import { AuthService } from '@/server/services/auth-service';
import { AuditRepository } from '@/server/db/audit-repository';
import { SessionRepository } from '@/server/db/session-repository';
import { UserRepository } from '@/server/db/user-repository';

const schema = z.object({
  token: z.string().min(1).max(500),
  email: z.string().trim().min(3).max(254),
  name: z.string().trim().max(80).optional(),
  password: z.string().min(10).max(200),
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
    const user = await auth.bootstrap({
      token: input.token,
      email: input.email,
      ...(input.name ? { name: input.name } : {}),
      password: input.password,
      requestId: context.locals.requestId,
    });
    return jsonResponse({ user }, context, { status: 201 });
  },
  {
    auth: 'public',
    csrf: false,
    rateLimit: { scope: 'auth:bootstrap', limit: 10, windowSeconds: 3600 },
  },
);
