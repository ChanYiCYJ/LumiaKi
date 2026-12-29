/**
 * 账号角色定义基础边界，附加权限只在此基础上追加能力，不能突破角色上限。
 */
export const USER_ROLE_DEFS = [
  {
    role: 'admin',
    label: '管理员',
    description: '拥有全部后台、账号管理与站点配置权限，可管理所有账号的 Agent 令牌。',
  },
  {
    role: 'editor',
    label: '编辑',
    description: '可创建与编辑内容、上传媒体、管理分类标签，不能发布/删除内容或修改站点设置。',
  },
  {
    role: 'viewer',
    label: '只读',
    description: '只能查看已发布内容，不能执行写入操作。',
  },
] as const;

export type AccountRole = (typeof USER_ROLE_DEFS)[number]['role'];

export const USER_ROLE_NAMES = USER_ROLE_DEFS.map(
  (definition) => definition.role,
) as unknown as readonly [AccountRole, ...AccountRole[]];

export const USER_ROLE_LABELS: Record<AccountRole, string> = Object.fromEntries(
  USER_ROLE_DEFS.map((definition) => [definition.role, definition.label]),
) as Record<AccountRole, string>;

export function isAccountRole(value: string): value is AccountRole {
  return (USER_ROLE_NAMES as readonly string[]).includes(value);
}

export function roleLabel(role: string): string {
  return isAccountRole(role) ? USER_ROLE_LABELS[role] : role;
}

export const ACCOUNT_PERMISSION_DEFS = [
  {
    permission: 'agent:configure',
    label: '参与配置 Agent',
    description:
      '可访问 Skill 配置页并签发、撤销本账号的 Agent API 令牌；令牌作用域仍受账号角色上限约束。',
  },
] as const;

export type AccountPermission = (typeof ACCOUNT_PERMISSION_DEFS)[number]['permission'];

export const ACCOUNT_PERMISSION_NAMES = ACCOUNT_PERMISSION_DEFS.map(
  (definition) => definition.permission,
) as unknown as readonly [AccountPermission, ...AccountPermission[]];

export const ACCOUNT_PERMISSION_LABELS: Record<AccountPermission, string> = Object.fromEntries(
  ACCOUNT_PERMISSION_DEFS.map((definition) => [definition.permission, definition.label]),
) as Record<AccountPermission, string>;

export function isAccountPermission(value: string): value is AccountPermission {
  return (ACCOUNT_PERMISSION_NAMES as readonly string[]).includes(value);
}

export function normalizeAccountPermissions(value: unknown): AccountPermission[] {
  if (!Array.isArray(value)) return [];
  const selected = new Set<string>();
  for (const item of value) {
    if (typeof item === 'string' && isAccountPermission(item)) selected.add(item);
  }
  return ACCOUNT_PERMISSION_NAMES.filter((permission) => selected.has(permission));
}

export function hasAccountPermission(
  user: { role: string; permissions?: readonly string[] | null },
  permission: AccountPermission,
): boolean {
  if (user.role === 'admin') return true;
  return Array.isArray(user.permissions) && user.permissions.includes(permission);
}
