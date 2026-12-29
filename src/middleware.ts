import { defineMiddleware } from 'astro/middleware';
import { getEnv } from '@/server/env';
import { getCookie, SESSION_COOKIE } from '@/server/http/cookies';
import { AuthService } from '@/server/services/auth-service';
import { AuditRepository } from '@/server/db/audit-repository';
import { SessionRepository } from '@/server/db/session-repository';
import { UserRepository } from '@/server/db/user-repository';
import { APP_VERSION } from '@/config/version';
import {
  getPublicSiteConfig,
  isMultilingualEnabled,
} from '@/server/services/public-site-config';
import { isLocaleExcludedPath, matchLocalePath } from '@/i18n/config';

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

  // Locale routing: `/en/...` and `/ja/...` are rewritten to the canonical
  // (unprefixed) route while `locals.locale` carries the requested locale.
  // Astro.rewrite() re-runs middleware, so an already-resolved locale wins.
  const originalPathname = context.url.pathname;
  const localeMatch = matchLocalePath(originalPathname);
  const locale = context.locals.locale ?? localeMatch.locale;
  context.locals.locale = locale;
  let routePathname = originalPathname;
  let rewriteTarget: string | undefined;
  if (localeMatch.hasPrefix && !isLocaleExcludedPath(localeMatch.canonicalPath)) {
    const multilingualEnabled = await isMultilingualEnabled(getEnv());
    if (!multilingualEnabled) {
      // Multilingual output is disabled: keep stored translations, but send
      // prefixed public URLs back to the single (default-locale) site.
      const target = `${localeMatch.canonicalPath}${context.url.search}`;
      return new Response(null, {
        status: 302,
        headers: { Location: target, 'Cache-Control': 'no-store' },
      });
    }
    routePathname = localeMatch.canonicalPath;
    rewriteTarget = `${localeMatch.canonicalPath}${context.url.search}`;
  }
  context.locals.canonicalPath = routePathname;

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

  const pathname = routePathname;
  if ((pathname === '/admin' || pathname.startsWith('/admin/') || pathname.startsWith('/preview/')) && !context.locals.auth) {
    const nextPath = `${originalPathname}${context.url.search}`;
    return context.redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  }
  if (pathname === '/login' && context.locals.auth) {
    return context.redirect('/admin');
  }

  const method = context.request.method.toUpperCase();
  if (
    (method === 'GET' || method === 'HEAD') &&
    !pathname.startsWith('/api/') &&
    !pathname.startsWith('/admin') &&
    pathname !== '/login'
  ) {
    try {
      context.locals.siteConfig = await getPublicSiteConfig(getEnv(), locale);
    } catch (error) {
      // Keep serving the env-derived fallback rather than taking the public
      // site down if a settings read fails.
      console.error('[middleware] site settings lookup failed', {
        requestId,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const response = rewriteTarget ? await next(rewriteTarget) : await next();
  response.headers.set('X-Request-Id', requestId);
  response.headers.set('X-Lumia-Version', APP_VERSION);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Lumiaki Studio embeds the real public pages on the same origin. Keep
  // clickjacking protection against other origins while allowing that canvas.
  response.headers.set('X-Frame-Options', 'SAMEORIGIN');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  // Keep route-specific policies (e.g. sandboxed media content) while still
  // applying the site-wide baseline directives to every response.
  const baseCsp = "frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'";
  const existingCsp = response.headers.get('Content-Security-Policy');
  response.headers.set(
    'Content-Security-Policy',
    existingCsp && !existingCsp.includes('frame-ancestors')
      ? `${existingCsp}; ${baseCsp}`
      : existingCsp || baseCsp,
  );
  if (context.url.protocol === 'https:') {
    response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  return response;
});
