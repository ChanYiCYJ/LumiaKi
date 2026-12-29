/**
 * Helpers for server-side navigations/redirects (OAuth flows, login `next`).
 */

export function sanitizeNextPath(raw: string | null | undefined, fallback = '/admin'): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return fallback;
  }
  if (/[\r\n\t]/.test(value)) return fallback;
  if (value === '/login' || value.startsWith('/login/') || value.startsWith('/login?')) {
    return fallback;
  }
  if (value.startsWith('/api/')) return fallback;
  return value;
}

export function appendQueryParams(path: string, updates: Record<string, string>): string {
  const hashIndex = path.indexOf('#');
  const hash = hashIndex >= 0 ? path.slice(hashIndex) : '';
  const withoutHash = hashIndex >= 0 ? path.slice(0, hashIndex) : path;
  const queryIndex = withoutHash.indexOf('?');
  const pathname = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
  const params = new URLSearchParams(queryIndex >= 0 ? withoutHash.slice(queryIndex + 1) : '');
  for (const [key, value] of Object.entries(updates)) {
    if (value) params.set(key, value);
  }
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ''}${hash}`;
}

export function redirectResponse(location: string, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set('Location', location);
  headers.set('Cache-Control', 'no-store');
  return new Response(null, { status: init.status ?? 302, headers });
}
