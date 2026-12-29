import { defineMiddleware } from 'astro/middleware';
import { getEnv } from '@/server/env';
import { getCookie, SESSION_COOKIE } from '@/server/http/cookies';
import { AuthService } from '@/server/services/auth-service';
import { AuditRepository } from '@/server/db/audit-repository';
import { SessionRepository } from '@/server/db/session-repository';
import { UserRepository } from '@/server/db/user-repository';
import { APP_VERSION } from '@/config/version';

/**
 * Request identity + authentication + security headers.
 *
 * API handlers opt into auth/CSRF via withApi(); page routes under /admin and
 * /preview are protected here with a redirect to the login page.
 */
export const onRequest = defineMiddleware(async (context, next) => {
  const requestId = crypto.randomUUID();
  context.locals.requestId = requestId;
  context.locals.auth = null;

  const token = getCookie(context.request.headers.get('cookie'), SESSION_COOKIE);
  if (token) {
    try {
      const env = getEnv();
      const auth = new AuthService({
        users: new UserRepository(env.DB),
        sessions: new SessionRepository(env.DB),
        audit: new AuditRepository(env.DB),
        adminBootstrapToken: env.ADMIN_BOOTSTRAP_TOKEN,
      });
      context.locals.auth = await auth.authenticate(token);
    } catch (error) {
      console.error('[middleware] session lookup failed', {
        requestId,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const pathname = context.url.pathname;
  if ((pathname === '/admin' || pathname.startsWith('/admin/') || pathname.startsWith('/preview/')) && !context.locals.auth) {
    const nextPath = `${pathname}${context.url.search}`;
    return context.redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  }
  if (pathname === '/login' && context.locals.auth) {
    return context.redirect('/admin');
  }

  const response = await next();
  response.headers.set('X-Request-Id', requestId);
  response.headers.set('X-Lumia-Version', APP_VERSION);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  return response;
});
