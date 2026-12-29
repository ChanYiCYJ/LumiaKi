import type { APIContext, APIRoute } from 'astro';
import type { ZodType } from 'zod';
import { env } from 'cloudflare:workers';
import type { AuthContext } from '@/server/services/auth-service';
import { hasAccountPermission } from '@/config/account-permissions';
import { UnauthorizedError, AppError, BadRequestError } from './errors';
import { enforceRateLimit } from './rate-limit';
import { getCookie, SESSION_COOKIE } from './cookies';
import { timingSafeEqualString } from '@/server/services/crypto';
import { AiCoreError } from '@/ai/providers/provider-interface';

export type ApiAuth = AuthContext | null;

export interface ApiRouteOptions {
  auth?: 'required' | 'optional' | 'public';
  csrf?: boolean;
  rateLimit?: {
    limit: number;
    windowSeconds: number;
    scope: string;
  };
}

export function jsonResponse(
  body: unknown,
  context: APIContext,
  init: ResponseInit = {},
): Response {
  const headers = new Headers(init.headers);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Request-Id', context.locals.requestId ?? '');
  return new Response(JSON.stringify(body), { ...init, headers });
}

export function noContentResponse(context: APIContext, headers?: HeadersInit): Response {
  const out = new Headers(headers);
  out.set('Cache-Control', 'no-store');
  out.set('X-Request-Id', context.locals.requestId ?? '');
  return new Response(null, { status: 204, headers: out });
}

export function errorResponse(error: unknown, context: APIContext): Response {
  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = '服务器内部错误';
  let details: unknown;
  let retryable = false;

  if (error instanceof AppError) {
    status = error.status;
    code = error.code;
    message = error.message;
    details = error.details;
    retryable = error.retryable;
  } else if (error instanceof AiCoreError) {
    status = error.status >= 400 && error.status < 600 ? error.status : 502;
    code = error.code;
    message = error.message;
    details = error.details;
    retryable = error.retryable;
  } else if (
    error &&
    typeof error === 'object' &&
    'issues' in error &&
    Array.isArray((error as { issues: unknown }).issues)
  ) {
    status = 400;
    code = 'VALIDATION_ERROR';
    message = '请求参数校验失败';
    details = (error as { issues: unknown }).issues;
  } else {
    console.error('[api] unhandled error', {
      requestId: context.locals.requestId,
      path: context.url?.pathname,
      message: error instanceof Error ? error.message : String(error),
      name: error instanceof Error ? error.name : undefined,
    });
  }
  const response = new Response(
    JSON.stringify({
      error: {
        code,
        message,
        ...(details !== undefined ? { details } : {}),
        ...(retryable ? { retryable: true } : {}),
      },
      requestId: context.locals.requestId ?? null,
    }),
    {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Request-Id': context.locals.requestId ?? '',
        ...(status === 429 ? { 'Retry-After': String(getRetryAfter(details)) } : {}),
      },
    },
  );
  return response;
}

function getRetryAfter(details: unknown): number {
  if (details && typeof details === 'object' && 'retryAfterSeconds' in details) {
    return Math.max(1, Number((details as { retryAfterSeconds?: number }).retryAfterSeconds ?? 60));
  }
  return 60;
}

export const DEFAULT_JSON_BODY_LIMIT_BYTES = 2 * 1024 * 1024;

async function readTextWithLimit(request: Request, maxBytes: number): Promise<string> {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', '请求体超过大小限制');
  }
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new AppError(413, 'PAYLOAD_TOO_LARGE', '请求体超过大小限制');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export async function parseJsonBody<T>(
  request: Request,
  schema: ZodType<T>,
  maxBytes = DEFAULT_JSON_BODY_LIMIT_BYTES,
): Promise<T> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new BadRequestError('Content-Type 必须是 application/json');
  }
  const text = await readTextWithLimit(request, maxBytes);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BadRequestError('请求体不是合法 JSON');
  }
  return schema.parse(raw);
}

export async function readOptionalJson(
  request: Request,
  maxBytes = DEFAULT_JSON_BODY_LIMIT_BYTES,
): Promise<unknown> {
  const text = await readTextWithLimit(request, maxBytes);
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new BadRequestError('请求体不是合法 JSON');
  }
}

export function assertSameOrigin(context: APIContext): void {
  const origin = context.request.headers.get('origin');
  if (!origin) return;
  try {
    const requestUrl = new URL(context.request.url);
    const originUrl = new URL(origin);
    if (originUrl.protocol !== requestUrl.protocol || originUrl.host !== requestUrl.host) {
      throw new AppError(403, 'CSRF_FAILED', '请求来源与站点不一致');
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(403, 'CSRF_FAILED', '请求来源不合法');
  }
}

export function assertCsrf(context: APIContext, auth: AuthContext): void {
  const method = context.request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
  assertSameOrigin(context);
  const token = context.request.headers.get('x-csrf-token');
  if (!token || !timingSafeEqualString(token, auth.csrfToken)) {
    throw new AppError(403, 'CSRF_FAILED', 'CSRF token 缺失或不匹配');
  }
}

export function clientIp(context: APIContext): string {
  return (
    context.request.headers.get('cf-connecting-ip') ??
    context.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    'unknown'
  );
}

export function withApi(
  handler: (context: APIContext, auth: AuthContext | null) => Promise<Response> | Response,
  options: ApiRouteOptions = {},
): APIRoute {
  const authMode = options.auth ?? 'required';
  return async (context) => {
    try {
      const auth = context.locals.auth ?? null;
      if (authMode === 'required' && !auth) throw new UnauthorizedError();
      if (auth && options.csrf !== false) assertCsrf(context, auth);

      if (options.rateLimit) {
        const identity = auth?.user.id ?? clientIp(context);
        await enforceRateLimit(env as unknown as Cloudflare.Env, {
          ...options.rateLimit,
          identity,
        });
      }
      return await handler(context, auth);
    } catch (error) {
      return errorResponse(error, context);
    }
  };
}

export function requireAuth(auth: AuthContext | null): AuthContext {
  if (!auth) throw new UnauthorizedError();
  return auth;
}

export function requireAdmin(auth: AuthContext | null): AuthContext {
  const present = requireAuth(auth);
  if (present.user.role !== 'admin') {
    throw new AppError(403, 'FORBIDDEN', '此操作需要管理员权限');
  }
  return present;
}

export function requireAgentConfigure(auth: AuthContext | null): AuthContext {
  const present = requireAuth(auth);
  if (!hasAccountPermission(present.user, 'agent:configure')) {
    throw new AppError(403, 'FORBIDDEN', '此操作需要「参与配置 Agent」权限');
  }
  return present;
}

export function getSessionTokenFromRequest(request: Request): string | null {
  return getCookie(request.headers.get('cookie'), SESSION_COOKIE);
}
