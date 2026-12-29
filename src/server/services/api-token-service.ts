import type { ApiTokenRecord, ApiTokenRepository } from '../db/api-token-repository';
import type { UserRepository } from '../db/user-repository';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../http/errors';
import type { ApiTokenScope } from '@/config/api-token-scopes';
import {
  LEGACY_IMPORT_SCOPES,
  allowedApiTokenScopesForRole,
} from '@/config/api-token-scopes';
import { roleLabel } from '@/config/account-permissions';
import { publicUser, type PublicUser } from './auth-service';
import { bytesToHex, randomBytes, sha256Hex, timingSafeEqualString } from './crypto';

/** 令牌明文格式：`lumi_<prefix>_<secret>`，只有创建时返回一次。 */
export const API_TOKEN_PREFIX = 'lumi';

export type { ApiTokenScope };

const TOUCH_INTERVAL_MS = 60_000;

export interface IssuedApiToken {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiTokenScope[];
  expiresAt: string | null;
  createdAt: string;
  /** 明文令牌，仅出现在签发响应中。 */
  token: string;
}

export interface ParsedApiToken {
  prefix: string;
  secret: string;
}

export function parseApiToken(raw: string): ParsedApiToken | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith(`${API_TOKEN_PREFIX}_`)) return null;
  const rest = trimmed.slice(API_TOKEN_PREFIX.length + 1);
  // 旧版令牌 prefix 固定为 8 位 base64url，可能包含 `_`；优先按固定长度拆分，
  // 以便已签发的旧令牌（含 secret 中的 `-`/`_`）继续可用。
  if (rest.length > 9 && rest[8] === '_' && /^[A-Za-z0-9_-]{8}$/.test(rest.slice(0, 8))) {
    return { prefix: rest.slice(0, 8), secret: rest.slice(9) };
  }
  const separator = rest.indexOf('_');
  if (separator <= 0 || separator === rest.length - 1) return null;
  return { prefix: rest.slice(0, separator), secret: rest.slice(separator + 1) };
}

export function bearerFromRequest(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}

export class ApiTokenService {
  constructor(
    private readonly tokens: ApiTokenRepository,
    private readonly users: UserRepository,
  ) {}

  async issue(input: {
    name: string;
    scopes?: ApiTokenScope[];
    createdBy: string;
    expiresInDays?: number;
  }): Promise<IssuedApiToken> {
    const owner = await this.users.findById(input.createdBy);
    if (!owner) throw new NotFoundError('令牌所属账号不存在');
    // 十六进制避免 `_` 与令牌分隔符冲突，保证格式始终为 lumi_<prefix>_<secret>。
    const prefix = bytesToHex(randomBytes(6));
    const secret = bytesToHex(randomBytes(32));
    // 未显式传 scopes 时保持旧版导入最小权限集合，避免旧客户端意外获得写全站能力。
    const scopes = input.scopes?.length ? [...new Set(input.scopes)] : [...LEGACY_IMPORT_SCOPES];
    const allowed = allowedApiTokenScopesForRole(owner.role);
    const disallowed = scopes.filter((scope) => !allowed.includes(scope));
    if (disallowed.length > 0) {
      throw new ForbiddenError(
        `账号角色（${roleLabel(owner.role)}）不能授予作用域：${disallowed.join('、')}`,
      );
    }
    const expiresAt =
      input.expiresInDays && input.expiresInDays > 0
        ? new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1_000).toISOString()
        : null;
    const record = await this.tokens.create({
      name: input.name,
      prefix,
      tokenHash: await sha256Hex(secret),
      scopes,
      createdBy: input.createdBy,
      expiresAt,
    });
    return {
      id: record.id,
      name: record.name,
      prefix: record.prefix,
      scopes: record.scopes as ApiTokenScope[],
      expiresAt: record.expiresAt,
      createdAt: record.createdAt,
      token: `${API_TOKEN_PREFIX}_${prefix}_${secret}`,
    };
  }

  async authenticate(raw: string): Promise<{ token: ApiTokenRecord; user: PublicUser } | null> {
    const parsed = parseApiToken(raw);
    if (!parsed) return null;
    const record = await this.tokens.findSecretByPrefix(parsed.prefix);
    if (!record || record.revokedAt) return null;
    if (record.expiresAt && new Date(record.expiresAt).getTime() <= Date.now()) return null;
    const hash = await sha256Hex(parsed.secret);
    if (!timingSafeEqualString(hash, record.tokenHash)) return null;
    if (!record.createdBy) return null;
    const user = await this.users.findById(record.createdBy);
    if (!user) return null;
    const lastUsed = record.lastUsedAt ? new Date(record.lastUsedAt).getTime() : 0;
    if (Date.now() - lastUsed > TOUCH_INTERVAL_MS) {
      await this.tokens.touch(record.id);
    }
    const { tokenHash: _tokenHash, ...token } = record;
    return { token, user: publicUser(user) };
  }

  async list(ownerId?: string): Promise<ApiTokenRecord[]> {
    return ownerId ? this.tokens.listByCreator(ownerId) : this.tokens.list();
  }

  async findById(id: string): Promise<ApiTokenRecord | null> {
    return this.tokens.findById(id);
  }

  async revoke(id: string): Promise<boolean> {
    return this.tokens.revoke(id);
  }

  async deleteRevoked(id: string): Promise<boolean> {
    return this.tokens.deleteRevoked(id);
  }
}

export interface ApiTokenActor {
  user: PublicUser;
  tokenId: string;
  tokenName: string;
  tokenPrefix: string;
  tokenExpiresAt: string | null;
  scopes: ApiTokenScope[];
}

/**
 * 外部 Agent / Obsidian 的鉴权入口。只认 `Authorization: Bearer`，不读
 * cookie/会话，因此不需要 CSRF；作用域必须由调用方（Agent 路由）逐一校验。
 */
export async function requireApiToken(
  services: { tokens: ApiTokenRepository; users: UserRepository },
  request: Request,
  scope?: ApiTokenScope,
): Promise<ApiTokenActor> {
  const raw = bearerFromRequest(request);
  if (!raw) throw new UnauthorizedError('缺少 Authorization: Bearer API 令牌');
  const service = new ApiTokenService(services.tokens, services.users);
  const result = await service.authenticate(raw);
  if (!result) throw new UnauthorizedError('API 令牌无效、已撤销或已过期');
  const scopes = result.token.scopes as ApiTokenScope[];
  if (scope && !scopes.includes(scope)) {
    throw new ForbiddenError(`API 令牌缺少 ${scope} 权限`);
  }
  return {
    user: result.user,
    tokenId: result.token.id,
    tokenName: result.token.name,
    tokenPrefix: result.token.prefix,
    tokenExpiresAt: result.token.expiresAt,
    scopes,
  };
}
