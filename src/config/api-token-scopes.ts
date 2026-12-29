/**
 * API 令牌作用域是外部分享凭证的唯一授权边界；新增 Agent 路由时必须先在
 * 这里登记，再同时与令牌签发校验、Skill 页面展示和文档保持同步。
 */
export const API_TOKEN_SCOPE_DEFS = [
  {
    scope: 'content:read',
    group: 'content',
    label: '读取内容',
    description: '读取文章与修订、页面与修订、分类标签、媒体列表及内容概览',
  },
  {
    scope: 'posts:write',
    group: 'content',
    label: '写入文章草稿',
    description: '创建/更新文章草稿与 Markdown 导入（不发布、不覆盖已发布版本）',
  },
  {
    scope: 'posts:publish',
    group: 'content',
    label: '发布文章',
    description: '发布文章或批量发布（公开可见，需管理员令牌）',
  },
  {
    scope: 'posts:delete',
    group: 'content',
    label: '删除文章',
    description: '删除文章及其全部修订（不可恢复，需管理员令牌）',
  },
  {
    scope: 'pages:write',
    group: 'content',
    label: '写入页面草稿',
    description: '创建/更新页面草稿与修改页面 slug（不发布）',
  },
  {
    scope: 'pages:publish',
    group: 'content',
    label: '发布页面',
    description: '发布页面草稿（公开可见，需管理员令牌）',
  },
  {
    scope: 'pages:delete',
    group: 'content',
    label: '删除页面',
    description: '删除页面及其修订（不可恢复，需管理员令牌）',
  },
  {
    scope: 'assets:write',
    group: 'content',
    label: '上传媒体与修改说明',
    description: '上传 PNG/JPEG/WebP/GIF/AVIF 图片、PDF 或 Markdown，修改 alt 文本',
  },
  {
    scope: 'media:delete',
    group: 'content',
    label: '删除媒体',
    description: '从媒体库与 R2 删除文件（不可恢复，需管理员令牌）',
  },
  {
    scope: 'taxonomy:write',
    group: 'content',
    label: '管理分类与标签',
    description: '创建、更新分类与标签',
  },
  {
    scope: 'taxonomy:delete',
    group: 'content',
    label: '删除分类与标签',
    description: '删除分类或标签及其关联（需管理员令牌）',
  },
  {
    scope: 'site:read',
    group: 'site',
    label: '读取站点信息',
    description: '读取站点设置（密钥脱敏）、插件状态与 Provider 元数据',
  },
  {
    scope: 'site:write',
    group: 'site',
    label: '修改站点设置',
    description: '更新站点名称、导航、主题等非密钥设置（需管理员令牌）',
  },
  {
    scope: 'plugins:manage',
    group: 'site',
    label: '管理插件',
    description: '启停插件、注册声明式 Manifest（需管理员令牌）',
  },
  {
    scope: 'providers:manage',
    group: 'site',
    label: '管理 Provider',
    description: '新增/更新/启停模型 Provider，只能写 secretName 不能写密钥（需管理员令牌）',
  },
] as const;

export type ApiTokenScope = (typeof API_TOKEN_SCOPE_DEFS)[number]['scope'];
export type ApiTokenScopeGroup = (typeof API_TOKEN_SCOPE_DEFS)[number]['group'];

export const API_TOKEN_SCOPE_NAMES = API_TOKEN_SCOPE_DEFS.map(
  (definition) => definition.scope,
) as unknown as readonly [ApiTokenScope, ...ApiTokenScope[]];

export const LEGACY_IMPORT_SCOPES: ApiTokenScope[] = ['posts:write', 'assets:write'];

export interface ApiTokenPreset {
  id: 'creator' | 'obsidian' | 'full';
  label: string;
  description: string;
  scopes: ApiTokenScope[];
}

export const API_TOKEN_PRESETS: ApiTokenPreset[] = [
  {
    id: 'creator',
    label: '内容创作',
    description: '读取内容、写文章草稿、上传附件、管理分类标签；不能发布或删除。',
    scopes: ['content:read', 'posts:write', 'assets:write', 'taxonomy:write'],
  },
  {
    id: 'obsidian',
    label: 'Obsidian 导入',
    description: '仅旧版 /api/import/obsidian 兼容接口需要的两个作用域。',
    scopes: [...LEGACY_IMPORT_SCOPES],
  },
  {
    id: 'full',
    label: '完全控制',
    description: '全部作用域，可发布/删除内容、修改站点设置、管理插件与 Provider。请只交给可信 Agent。',
    scopes: [...API_TOKEN_SCOPE_NAMES],
  },
];

export const API_TOKEN_SCOPE_DESCRIPTIONS: Record<ApiTokenScope, string> = Object.fromEntries(
  API_TOKEN_SCOPE_DEFS.map((definition) => [definition.scope, definition.description]),
) as Record<ApiTokenScope, string>;

export function isApiTokenScope(value: string): value is ApiTokenScope {
  return (API_TOKEN_SCOPE_NAMES as readonly string[]).includes(value);
}

/**
 * 账号角色可授予的最大作用域集合，签发令牌时在服务端强制校验。
 * adminOnly 路由仍会按令牌所属账号的实时角色二次拦截。
 */
export const API_TOKEN_ROLE_SCOPES: Record<string, readonly ApiTokenScope[]> = {
  admin: API_TOKEN_SCOPE_NAMES,
  editor: [
    'content:read',
    'posts:write',
    'pages:write',
    'assets:write',
    'taxonomy:write',
    'site:read',
  ],
  viewer: ['content:read', 'site:read'],
};

export function allowedApiTokenScopesForRole(role: string): ApiTokenScope[] {
  return [...(API_TOKEN_ROLE_SCOPES[role] ?? [])];
}

export function isApiTokenScopeAllowedForRole(role: string, scope: ApiTokenScope): boolean {
  return (API_TOKEN_ROLE_SCOPES[role] ?? []).includes(scope);
}
