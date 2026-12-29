import type { APIContext, APIRoute } from 'astro';
import type { ZodType } from 'zod';
import { getEnv } from '@/server/env';
import { ApiTokenRepository } from '@/server/db/api-token-repository';
import { UserRepository } from '@/server/db/user-repository';
import {
  requireApiToken,
  type ApiTokenActor,
} from '@/server/services/api-token-service';
import type { ApiTokenScope } from '@/config/api-token-scopes';
import { AppError, BadRequestError, ForbiddenError } from './errors';
import { clientIp, errorResponse } from './api';
import { enforceRateLimit } from './rate-limit';

export const AGENT_MAX_JSON_BYTES = 2 * 1024 * 1024;
export const AGENT_MAX_MULTIPART_BYTES = 11 * 1024 * 1024;

const PREAUTH_RATE_LIMIT = { scope: 'agent:preauth', limit: 600, windowSeconds: 60 };
const DEFAULT_TOKEN_RATE_LIMIT = { scope: 'agent:api', limit: 300, windowSeconds: 60 };

interface RateLimitRule {
  limit: number;
  windowSeconds: number;
  scope: string;
}

export interface AgentRouteOptions {
  /** 该路由要求的 scope；设为 null 表示只需任意有效令牌（如 /me）。 */
  scope: ApiTokenScope | null;
  /** 发布/删除/站点配置等管理操作额外要求令牌创建者是管理员。 */
  adminOnly?: boolean;
  /** 写操作禁止 viewer 角色令牌（即使令牌 scope 允许）。 */
  editorOnly?: boolean;
  rateLimit?: RateLimitRule;
}

export interface AgentHandlerArgs {
  context: APIContext;
  actor: ApiTokenActor;
  env: Cloudflare.Env;
}

/**
 * 外部 Agent API 统一入口：Bearer 令牌认证 + 可选 scope + 角色纵深校验 +
 * IP/令牌双层限流 + 统一错误响应。不读取 cookie，也不需要 CSRF。
 */
export function withAgentApi(
  options: AgentRouteOptions,
  handler: (args: AgentHandlerArgs) => Promise<Response> | Response,
): APIRoute {
  return async (context) => {
    try {
      const env = getEnv();
      await enforceRateLimit(env, {
        ...PREAUTH_RATE_LIMIT,
        identity: clientIp(context),
      });
      const actor = await requireApiToken(
        {
          tokens: new ApiTokenRepository(env.DB),
          users: new UserRepository(env.DB),
        },
        context.request,
        options.scope ?? undefined,
      );
      if (options.adminOnly && actor.user.role !== 'admin') {
        throw new ForbiddenError('该操作需要管理员账号签发的 API 令牌');
      }
      if (options.editorOnly && actor.user.role === 'viewer') {
        throw new ForbiddenError('只读账号令牌不能执行写操作');
      }
      const rate = await enforceRateLimit(env, {
        ...(options.rateLimit ?? DEFAULT_TOKEN_RATE_LIMIT),
        identity: `token:${actor.tokenId}`,
      });
      const response = await handler({ context, actor, env });
      response.headers.set('X-RateLimit-Limit', String(rate.limit));
      response.headers.set('X-RateLimit-Remaining', String(rate.remaining));
      response.headers.set('X-RateLimit-Reset', String(Math.ceil(rate.resetAt / 1_000)));
      return response;
    } catch (error) {
      return errorResponse(error, context);
    }
  };
}

export function requireAgentScope(actor: ApiTokenActor, scope: ApiTokenScope): void {
  if (!actor.scopes.includes(scope)) {
    throw new ForbiddenError(`API 令牌缺少 ${scope} 权限`);
  }
}

export function assertAgentAdmin(actor: ApiTokenActor): void {
  if (actor.user.role !== 'admin') {
    throw new ForbiddenError('该操作需要管理员账号签发的 API 令牌');
  }
}

export async function parseAgentJsonBody<T>(
  request: Request,
  schema: ZodType<T>,
  maxBytes = AGENT_MAX_JSON_BYTES,
): Promise<T> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new BadRequestError('Content-Type 必须是 application/json');
  }
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', '请求体超过大小限制');
  }
  const text = await request.text();
  // text.length 近似字符数；配合 schema 中 markdown 1MB / litexml 200KB 的上限，
  // 可以阻止未声明 Content-Length 的超大分块请求。
  if (text.length > maxBytes) {
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', '请求体超过大小限制');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BadRequestError('请求体不是合法 JSON');
  }
  return schema.parse(raw);
}

export async function parseAgentQuery<T>(url: URL, schema: ZodType<T>): Promise<T> {
  const raw: Record<string, string> = {};
  for (const [key, value] of url.searchParams.entries()) raw[key] = value;
  return schema.parse(raw);
}

export function assertMultipartSizeLimit(request: Request, maxBytes = AGENT_MAX_MULTIPART_BYTES): void {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', '上传请求超过大小限制');
  }
}

export async function readAgentFormData(request: Request): Promise<FormData> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    throw new BadRequestError('请求体必须是 multipart/form-data');
  }
  try {
    return await request.formData();
  } catch {
    throw new BadRequestError('请求体必须是合法的 multipart/form-data');
  }
}
