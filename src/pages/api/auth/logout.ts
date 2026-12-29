import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, noContentResponse, getSessionTokenFromRequest } from '@/server/http/api';
import { AuthService } from '@/server/services/auth-service';
import { SessionRepository } from '@/server/db/session-repository';
import { UserRepository } from '@/server/db/user-repository';
import { clearSessionCookie, isHttpsRequest } from '@/server/http/cookies';

export const POST: APIRoute = withApi(async (context) => {
  const env = getEnv();
  const auth = new AuthService({
    users: new UserRepository(env.DB),
    sessions: new SessionRepository(env.DB),
    adminBootstrapToken: env.ADMIN_BOOTSTRAP_TOKEN,
  });
  await auth.logout(getSessionTokenFromRequest(context.request));
  return noContentResponse(context, {
    'Set-Cookie': clearSessionCookie({ secure: isHttpsRequest(context.request) }),
  });
});
