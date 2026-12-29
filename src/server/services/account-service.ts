import {
  isAccountPermission,
  isAccountRole,
  normalizeAccountPermissions,
  type AccountPermission,
} from '@/config/account-permissions';
import { isSiteAssetUrl } from '@/config/site';
import type { AuditRepository } from '../db/audit-repository';
import type { UserRecord, UserRepository, UserRole } from '../db/user-repository';
import { BadRequestError, ConflictError, NotFoundError } from '../http/errors';
import { publicUser, validateEmail, validatePassword, type PublicUser } from './auth-service';
import { PASSWORD_ITERATIONS, createPasswordSalt, derivePassword } from './crypto';
import { recordAudit } from './audit-helper';

export interface AccountSummary extends PublicUser {
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

export function accountSummary(user: UserRecord): AccountSummary {
  return {
    ...publicUser(user),
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    lastLoginAt: user.lastLoginAt,
  };
}

export function validateDisplayName(name: string): string {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed) throw new BadRequestError('显示名称不能为空');
  if (trimmed.length > 80) throw new BadRequestError('显示名称过长（最多 80 字符）');
  return trimmed;
}

export function validateAvatarUrl(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new BadRequestError('头像地址格式不合法');
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > 500) throw new BadRequestError('头像地址过长（最多 500 字符）');
  if (!isSiteAssetUrl(trimmed)) {
    throw new BadRequestError('头像地址只允许站内路径或 http(s) 地址');
  }
  return trimmed;
}

function validateRole(value: string): UserRole {
  if (!isAccountRole(value)) throw new BadRequestError('账号角色不合法');
  return value;
}

function validatePermissions(value: unknown): AccountPermission[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new BadRequestError('账号权限格式不合法');
  for (const item of value) {
    if (typeof item !== 'string' || !isAccountPermission(item)) {
      throw new BadRequestError('包含不支持的账号权限');
    }
  }
  return normalizeAccountPermissions(value);
}

const ROLE_ORDER: Record<UserRole, number> = { admin: 0, editor: 1, viewer: 2 };

export class AccountService {
  constructor(
    private readonly users: UserRepository,
    private readonly audit?: AuditRepository,
  ) {}

  async listAccounts(): Promise<AccountSummary[]> {
    const users = await this.users.list();
    return users
      .map(accountSummary)
      .sort(
        (first, second) =>
          ROLE_ORDER[first.role] - ROLE_ORDER[second.role] ||
          first.createdAt.localeCompare(second.createdAt) ||
          first.email.localeCompare(second.email),
      );
  }

  async getAccount(id: string): Promise<AccountSummary | null> {
    const user = await this.users.findById(id);
    return user ? accountSummary(user) : null;
  }

  async createAccount(input: {
    email: string;
    name: string;
    password: string;
    role: string;
    permissions?: unknown;
    avatarUrl?: unknown;
    actorId: string;
    requestId?: string;
  }): Promise<AccountSummary> {
    const email = validateEmail(input.email);
    validatePassword(input.password);
    const name = validateDisplayName(input.name);
    const role = validateRole(input.role);
    const requestedPermissions = validatePermissions(input.permissions);
    // 管理员隐式拥有全部权限；落库保留空集合，避免降级后遗留陈旧的权限勾选。
    const permissions = role === 'admin' ? [] : requestedPermissions;
    const avatarUrl = validateAvatarUrl(input.avatarUrl);
    if (await this.users.findByEmail(email)) throw new ConflictError('该邮箱已注册');
    const salt = createPasswordSalt();
    const user = await this.users.create({
      email,
      name,
      role,
      avatarUrl,
      permissions,
      passwordHash: await derivePassword(input.password, salt, PASSWORD_ITERATIONS),
      passwordSalt: salt,
      passwordIterations: PASSWORD_ITERATIONS,
    });
    if (this.audit) {
      await recordAudit(this.audit, {
        requestId: input.requestId,
        actorId: input.actorId,
        action: 'user.create',
        resourceType: 'user',
        resourceId: user.id,
        metadata: { email: user.email, role: user.role, permissions: user.permissions },
      });
    }
    return accountSummary(user);
  }

  async updateAccount(input: {
    id: string;
    name?: string;
    role?: string;
    permissions?: unknown;
    avatarUrl?: unknown;
    actorId: string;
    requestId?: string;
  }): Promise<AccountSummary> {
    const existing = await this.users.findById(input.id);
    if (!existing) throw new NotFoundError('账号不存在');
    const name = input.name !== undefined ? validateDisplayName(input.name) : existing.name;
    const role = input.role !== undefined ? validateRole(input.role) : existing.role;
    const requestedPermissions =
      input.permissions !== undefined
        ? validatePermissions(input.permissions)
        : existing.permissions;
    const permissions = role === 'admin' ? [] : requestedPermissions;
    const avatarUrl =
      input.avatarUrl !== undefined ? validateAvatarUrl(input.avatarUrl) : existing.avatarUrl;
    if (existing.role === 'admin' && role !== 'admin') {
      const adminCount = await this.users.countAdmins();
      if (adminCount <= 1) throw new ConflictError('至少需要保留一名管理员账号');
    }
    const updated = await this.users.updateAccount(existing.id, {
      name,
      role,
      avatarUrl,
      permissions,
    });
    if (!updated) throw new NotFoundError('账号不存在');
    if (this.audit) {
      await recordAudit(this.audit, {
        requestId: input.requestId,
        actorId: input.actorId,
        action: 'user.update',
        resourceType: 'user',
        resourceId: updated.id,
        metadata: {
          email: updated.email,
          role: updated.role,
          permissions: updated.permissions,
        },
      });
    }
    return accountSummary(updated);
  }

  async updateProfile(input: {
    userId: string;
    name?: string;
    avatarUrl?: unknown;
    actorId?: string;
    requestId?: string;
  }): Promise<AccountSummary> {
    const existing = await this.users.findById(input.userId);
    if (!existing) throw new NotFoundError('账号不存在');
    const name = input.name !== undefined ? validateDisplayName(input.name) : existing.name;
    const avatarUrl =
      input.avatarUrl !== undefined ? validateAvatarUrl(input.avatarUrl) : existing.avatarUrl;
    const updated = await this.users.updateAccount(existing.id, {
      name,
      role: existing.role,
      avatarUrl,
      permissions: existing.permissions,
    });
    if (!updated) throw new NotFoundError('账号不存在');
    if (this.audit) {
      await recordAudit(this.audit, {
        requestId: input.requestId,
        actorId: input.actorId ?? existing.id,
        action: 'user.profile.update',
        resourceType: 'user',
        resourceId: updated.id,
        metadata: { name: updated.name, avatarUrl: updated.avatarUrl },
      });
    }
    return accountSummary(updated);
  }
}
