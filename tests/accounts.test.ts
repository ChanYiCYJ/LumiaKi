import { describe, expect, it } from 'vitest';
import { TestD1 } from './helpers/sqlite-d1';
import {
  ACCOUNT_PERMISSION_DEFS,
  ACCOUNT_PERMISSION_NAMES,
  hasAccountPermission,
  normalizeAccountPermissions,
  roleLabel,
} from '@/config/account-permissions';
import {
  API_TOKEN_SCOPE_NAMES,
  allowedApiTokenScopesForRole,
  isApiTokenScopeAllowedForRole,
} from '@/config/api-token-scopes';
import { ApiTokenRepository } from '@/server/db/api-token-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { SessionRepository } from '@/server/db/session-repository';
import { UserRepository } from '@/server/db/user-repository';
import { AccountService } from '@/server/services/account-service';
import { ApiTokenService } from '@/server/services/api-token-service';
import { AuthService } from '@/server/services/auth-service';

const PASSWORD = 'LumiaAccount!2026';

function asD1(db: TestD1): D1Database {
  return db as unknown as D1Database;
}

function setup(db: TestD1) {
  const d1 = asD1(db);
  const users = new UserRepository(d1);
  const audit = new AuditRepository(d1);
  const accounts = new AccountService(users, audit);
  return { d1, users, audit, accounts };
}

describe('account permission catalog', () => {
  it('exposes agent:configure as the only additional permission and resolves implicit admin permission', () => {
    expect(ACCOUNT_PERMISSION_DEFS.map((definition) => definition.permission)).toEqual([
      'agent:configure',
    ]);
    expect(ACCOUNT_PERMISSION_NAMES).toEqual(['agent:configure']);
    expect(normalizeAccountPermissions(['agent:configure', 'agent:configure', 'unknown'])).toEqual([
      'agent:configure',
    ]);
    expect(normalizeAccountPermissions(null)).toEqual([]);
    expect(hasAccountPermission({ role: 'admin', permissions: [] }, 'agent:configure')).toBe(true);
    expect(
      hasAccountPermission({ role: 'editor', permissions: ['agent:configure'] }, 'agent:configure'),
    ).toBe(true);
    expect(hasAccountPermission({ role: 'editor', permissions: [] }, 'agent:configure')).toBe(false);
    expect(hasAccountPermission({ role: 'viewer', permissions: [] }, 'agent:configure')).toBe(false);
  });
});

describe('AccountService', () => {
  it('creates accounts with hashed passwords, avatars, permissions and audit records', async () => {
    const db = new TestD1();
    const { users, audit } = setup(db);
    const bootstrap = new AccountService(users);
    const admin = await bootstrap.createAccount({
      email: 'Admin@Example.com',
      name: '  主管理员  ',
      password: PASSWORD,
      role: 'admin',
      permissions: ['agent:configure'],
      avatarUrl: 'https://cdn.example.com/avatar.png',
      actorId: 'bootstrap',
    });
    const accounts = new AccountService(users, audit);
    expect(admin.email).toBe('admin@example.com');
    expect(admin.name).toBe('主管理员');
    expect(admin.role).toBe('admin');
    // 管理员隐式拥有全部权限，落库不保留陈旧勾选。
    expect(admin.permissions).toEqual([]);
    expect(admin.avatarUrl).toBe('https://cdn.example.com/avatar.png');
    expect(admin).not.toHaveProperty('passwordHash');
    expect(admin).not.toHaveProperty('passwordSalt');

    const stored = await users.findByEmail('ADMIN@example.com');
    expect(stored?.passwordHash).not.toContain(PASSWORD);
    expect(stored?.passwordSalt).toBeTruthy();

    const auth = new AuthService({
      users,
      sessions: new SessionRepository(asD1(db)),
      audit,
    });
    const login = await auth.login({ email: 'admin@example.com', password: PASSWORD });
    expect(login.user.name).toBe('主管理员');
    expect(login.user.avatarUrl).toBe('https://cdn.example.com/avatar.png');
    expect(login.user.permissions).toEqual([]);

    const editor = await accounts.createAccount({
      email: 'editor@example.com',
      name: '编辑小组',
      password: PASSWORD,
      role: 'editor',
      permissions: ['agent:configure'],
      avatarUrl: '/api/media/avatar/content',
      actorId: admin.id,
    });
    expect(editor.role).toBe('editor');
    expect(editor.permissions).toEqual(['agent:configure']);
    expect(editor.avatarUrl).toBe('/api/media/avatar/content');
    expect(hasAccountPermission(editor, 'agent:configure')).toBe(true);

    const viewer = await accounts.createAccount({
      email: 'viewer@example.com',
      name: '只读访客',
      password: PASSWORD,
      role: 'viewer',
      permissions: [],
      actorId: admin.id,
    });
    const listed = await accounts.listAccounts();
    expect(listed.map((account) => account.role)).toEqual(['admin', 'editor', 'viewer']);
    expect(listed.every((account) => !('passwordHash' in account))).toBe(true);

    await expect(
      accounts.createAccount({
        email: 'EDITOR@example.com',
        name: '重复邮箱',
        password: PASSWORD,
        role: 'editor',
        actorId: admin.id,
      }),
    ).rejects.toThrow(/已注册/);

    const logs = await audit.list({ limit: 20 });
    expect(logs.some((log) => log.action === 'user.create' && log.resourceId === editor.id)).toBe(
      true,
    );
    expect(logs.some((log) => log.resourceId === viewer.id)).toBe(true);
    expect(viewer.id).toBeTruthy();
  });

  it('rejects invalid roles, permissions, avatars and display names', async () => {
    const db = new TestD1();
    const { accounts } = setup(db);
    const base = {
      email: 'invalid@example.com',
      name: 'Valid Name',
      password: PASSWORD,
      role: 'editor',
      actorId: 'system',
    };
    await expect(accounts.createAccount({ ...base, role: 'owner' })).rejects.toThrow(/角色/);
    await expect(
      accounts.createAccount({ ...base, permissions: ['site:write'] }),
    ).rejects.toThrow(/权限/);
    await expect(
      accounts.createAccount({ ...base, permissions: 'agent:configure' }),
    ).rejects.toThrow(/权限/);
    await expect(
      accounts.createAccount({ ...base, avatarUrl: 'javascript:alert(1)' }),
    ).rejects.toThrow(/头像/);
    await expect(
      accounts.createAccount({ ...base, avatarUrl: '//evil.example/avatar.png' }),
    ).rejects.toThrow(/头像/);
    await expect(accounts.createAccount({ ...base, name: '   ' })).rejects.toThrow(/名称/);
    await expect(
      accounts.createAccount({ ...base, avatarUrl: `/${'a'.repeat(500)}` }),
    ).rejects.toThrow(/头像/);
    expect(await accounts.listAccounts()).toEqual([]);
  });

  it('updates accounts while protecting the last admin and normalizing admin permissions', async () => {
    const db = new TestD1();
    const { users, accounts } = setup(db);
    const admin = await new AccountService(users).createAccount({
      email: 'admin@example.com',
      name: 'Admin',
      password: PASSWORD,
      role: 'admin',
      actorId: 'bootstrap',
    });
    const editor = await accounts.createAccount({
      email: 'editor@example.com',
      name: 'Editor',
      password: PASSWORD,
      role: 'editor',
      permissions: ['agent:configure'],
      actorId: admin.id,
    });

    const renamed = await accounts.updateAccount({
      id: editor.id,
      name: '  新编辑名  ',
      avatarUrl: null,
      actorId: admin.id,
    });
    expect(renamed.name).toBe('新编辑名');
    expect(renamed.avatarUrl).toBeNull();
    expect(renamed.role).toBe('editor');
    expect(renamed.permissions).toEqual(['agent:configure']);

    const promoted = await accounts.updateAccount({
      id: editor.id,
      role: 'admin',
      permissions: ['agent:configure'],
      actorId: admin.id,
    });
    expect(promoted.role).toBe('admin');
    expect(promoted.permissions).toEqual([]);

    const demoted = await accounts.updateAccount({
      id: editor.id,
      role: 'editor',
      permissions: ['agent:configure'],
      actorId: admin.id,
    });
    expect(demoted.permissions).toEqual(['agent:configure']);

    await expect(
      accounts.updateAccount({ id: admin.id, role: 'editor', actorId: admin.id }),
    ).rejects.toThrow(/至少需要保留一名管理员/);

    await accounts.updateAccount({ id: editor.id, role: 'admin', actorId: admin.id });
    const demotedSelf = await accounts.updateAccount({
      id: admin.id,
      role: 'viewer',
      actorId: admin.id,
    });
    expect(demotedSelf.role).toBe('viewer');
    expect(demotedSelf.permissions).toEqual([]);

    await expect(
      accounts.updateAccount({ id: editor.id, role: 'editor', actorId: editor.id }),
    ).rejects.toThrow(/至少需要保留一名管理员/);
    await expect(
      accounts.updateAccount({ id: 'missing-account', name: 'X', actorId: editor.id }),
    ).rejects.toThrow(/不存在/);
  });

  it('lets users update only their own display name and avatar', async () => {
    const db = new TestD1();
    const { accounts, audit, users } = setup(db);
    const admin = await new AccountService(users).createAccount({
      email: 'admin@example.com',
      name: 'Admin',
      password: PASSWORD,
      role: 'admin',
      actorId: 'bootstrap',
    });
    const editor = await accounts.createAccount({
      email: 'editor@example.com',
      name: 'Editor',
      password: PASSWORD,
      role: 'editor',
      permissions: ['agent:configure'],
      avatarUrl: '/old.png',
      actorId: admin.id,
    });

    const updated = await accounts.updateProfile({
      userId: editor.id,
      name: '  改后的名字  ',
      avatarUrl: 'https://cdn.example.com/new.png',
      actorId: editor.id,
    });
    expect(updated.name).toBe('改后的名字');
    expect(updated.avatarUrl).toBe('https://cdn.example.com/new.png');
    expect(updated.role).toBe('editor');
    expect(updated.permissions).toEqual(['agent:configure']);
    expect(updated.email).toBe('editor@example.com');

    const cleared = await accounts.updateProfile({
      userId: editor.id,
      avatarUrl: '',
      actorId: editor.id,
    });
    expect(cleared.avatarUrl).toBeNull();
    expect(cleared.name).toBe('改后的名字');

    await expect(
      accounts.updateProfile({ userId: editor.id, name: ' ', actorId: editor.id }),
    ).rejects.toThrow(/名称/);
    await expect(
      accounts.updateProfile({ userId: editor.id, avatarUrl: 'data:image/svg+xml,<svg/>', actorId: editor.id }),
    ).rejects.toThrow(/头像/);
    await expect(
      accounts.updateProfile({ userId: 'missing-account', name: 'X', actorId: 'system' }),
    ).rejects.toThrow(/不存在/);

    const logs = await audit.list({ limit: 50 });
    expect(logs.some((log) => log.action === 'user.profile.update')).toBe(true);
    expect(
      logs.some(
        (log) =>
          log.action === 'user.profile.update' &&
          log.resourceId === editor.id &&
          log.actorId === editor.id,
      ),
    ).toBe(true);
  });
});

describe('API token role ceilings', () => {
  async function seedUsers(db: TestD1) {
    const { users, accounts } = setup(db);
    const admin = await new AccountService(users).createAccount({
      email: 'admin@example.com',
      name: 'Admin',
      password: PASSWORD,
      role: 'admin',
      actorId: 'bootstrap',
    });
    const editor = await accounts.createAccount({
      email: 'editor@example.com',
      name: 'Editor',
      password: PASSWORD,
      role: 'editor',
      permissions: ['agent:configure'],
      actorId: admin.id,
    });
    const viewer = await accounts.createAccount({
      email: 'viewer@example.com',
      name: 'Viewer',
      password: PASSWORD,
      role: 'viewer',
      permissions: [],
      actorId: admin.id,
    });
    return { users, admin, editor, viewer };
  }

  it('maps roles to their maximum grantable scopes', () => {
    expect(allowedApiTokenScopesForRole('admin')).toEqual([...API_TOKEN_SCOPE_NAMES]);
    expect(allowedApiTokenScopesForRole('editor')).toEqual([
      'content:read',
      'posts:write',
      'pages:write',
      'assets:write',
      'taxonomy:write',
      'site:read',
    ]);
    expect(allowedApiTokenScopesForRole('viewer')).toEqual(['content:read', 'site:read']);
    expect(allowedApiTokenScopesForRole('unknown')).toEqual([]);
    expect(isApiTokenScopeAllowedForRole('editor', 'posts:publish')).toBe(false);
    expect(isApiTokenScopeAllowedForRole('editor', 'posts:write')).toBe(true);
    expect(roleLabel('editor')).toBe('编辑');
  });

  it('rejects scopes beyond the owner role ceiling and scopes token lists per owner', async () => {
    const db = new TestD1();
    const { admin, editor, viewer } = await seedUsers(db);
    const d1 = asD1(db);
    const repo = new ApiTokenRepository(d1);
    const service = new ApiTokenService(repo, new UserRepository(d1));

    const editorToken = await service.issue({
      name: 'Editor Skill',
      createdBy: editor.id,
      scopes: ['content:read', 'posts:write', 'pages:write', 'assets:write', 'taxonomy:write', 'site:read'],
    });
    expect(editorToken.scopes).toHaveLength(6);

    await expect(
      service.issue({
        name: 'Editor publish',
        createdBy: editor.id,
        scopes: ['content:read', 'posts:publish'],
      }),
    ).rejects.toThrow(/编辑.*posts:publish/);
    await expect(
      service.issue({
        name: 'Editor settings',
        createdBy: editor.id,
        scopes: ['site:write'],
      }),
    ).rejects.toThrow(/编辑.*site:write/);

    await expect(
      service.issue({
        name: 'Viewer write',
        createdBy: viewer.id,
        scopes: ['posts:write'],
      }),
    ).rejects.toThrow(/只读.*posts:write/);
    await expect(
      service.issue({ name: 'Viewer default', createdBy: viewer.id }),
    ).rejects.toThrow(/只读.*posts:write/);

    const viewerToken = await service.issue({
      name: 'Viewer read',
      createdBy: viewer.id,
      scopes: ['content:read', 'site:read'],
    });
    expect(viewerToken.scopes).toEqual(['content:read', 'site:read']);

    const adminToken = await service.issue({
      name: 'Admin full',
      createdBy: admin.id,
      scopes: [...API_TOKEN_SCOPE_NAMES],
    });
    expect(adminToken.scopes).toEqual([...API_TOKEN_SCOPE_NAMES]);

    await expect(
      service.issue({ name: 'Ghost', createdBy: 'missing-user', scopes: ['content:read'] }),
    ).rejects.toThrow(/所属账号不存在/);

    expect((await service.list(editor.id)).map((token) => token.id)).toEqual([editorToken.id]);
    expect((await service.list(viewer.id)).map((token) => token.id)).toEqual([viewerToken.id]);
    expect((await service.list()).map((token) => token.id).sort()).toEqual(
      [editorToken.id, viewerToken.id, adminToken.id].sort(),
    );
  });

  it('uses the live owner role and permissions when authenticating tokens', async () => {
    const db = new TestD1();
    const { users, admin, editor } = await seedUsers(db);
    const d1 = asD1(db);
    const repo = new ApiTokenRepository(d1);
    const service = new ApiTokenService(repo, users);
    const token = await service.issue({
      name: 'Editor Skill',
      createdBy: editor.id,
      scopes: ['content:read', 'posts:write'],
    });

    const before = await service.authenticate(token.token);
    expect(before?.user.role).toBe('editor');
    expect(before?.user.permissions).toEqual(['agent:configure']);

    await users.updateAccount(editor.id, {
      name: editor.name,
      role: 'viewer',
      avatarUrl: editor.avatarUrl,
      permissions: [],
    });
    const after = await service.authenticate(token.token);
    expect(after?.user.role).toBe('viewer');
    expect(after?.user.permissions).toEqual([]);
    expect(after?.token.id).toBe(token.id);

    await users.updateAccount(editor.id, {
      name: editor.name,
      role: 'admin',
      avatarUrl: editor.avatarUrl,
      permissions: [],
    });
    expect((await service.authenticate(token.token))?.user.role).toBe('admin');
    expect(admin.id).toBeTruthy();
  });
});
