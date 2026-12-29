import { useId, useState } from 'react';
import { ApiClientError, apiJson } from '@/lib/sse-client';
import {
  ACCOUNT_PERMISSION_DEFS,
  ACCOUNT_PERMISSION_LABELS,
  ACCOUNT_PERMISSION_NAMES,
  USER_ROLE_DEFS,
  USER_ROLE_LABELS,
  isAccountPermission,
  roleLabel,
  type AccountPermission,
} from '@/config/account-permissions';
import AdminModal from './AdminModal';
import AvatarField, { accountInitials } from './AvatarField';
import { AdminIcon } from './AdminIcon';
import GitHubMark from './GitHubMark';

export interface AccountPanelItem {
  id: string;
  email: string;
  name: string;
  role: string;
  permissions: string[];
  avatarUrl: string | null;
  githubLogin: string | null;
  githubBoundAt: string | null;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

interface AccountsPanelProps {
  initialAccounts: AccountPanelItem[];
  csrfToken: string;
  currentUserId: string;
}

type EditorState = { mode: 'create' } | { mode: 'edit'; account: AccountPanelItem } | null;

const ROLE_ORDER: Record<string, number> = { admin: 0, editor: 1, viewer: 2 };

function sortAccounts(items: AccountPanelItem[]): AccountPanelItem[] {
  return [...items].sort(
    (first, second) =>
      (ROLE_ORDER[first.role] ?? 9) - (ROLE_ORDER[second.role] ?? 9) ||
      first.createdAt.localeCompare(second.createdAt) ||
      first.email.localeCompare(second.email),
  );
}

function formatTime(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatFullTime(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { hour12: false });
}

function permissionLabel(permission: string): string {
  return isAccountPermission(permission) ? ACCOUNT_PERMISSION_LABELS[permission] : permission;
}

function roleDescription(role: string): string {
  return USER_ROLE_DEFS.find((definition) => definition.role === role)?.description ?? '';
}

function roleBadgeClass(role: string): string {
  if (role === 'admin') return 'admin-badge admin-badge--accent';
  if (role === 'editor') return 'admin-badge admin-badge--success';
  return 'admin-badge';
}

function permissionsOf(account: AccountPanelItem): AccountPermission[] {
  return ACCOUNT_PERMISSION_NAMES.filter((permission) => account.permissions.includes(permission));
}

function AccountRowAvatar({
  name,
  email,
  avatarUrl,
}: {
  name: string;
  email: string;
  avatarUrl: string | null;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(avatarUrl) && failedUrl !== avatarUrl;
  return (
    <span aria-hidden="true" className="admin-account-avatar">
      {showImage && avatarUrl ? (
        <img
          alt=""
          referrerPolicy="no-referrer"
          src={avatarUrl}
          onError={() => setFailedUrl(avatarUrl)}
        />
      ) : (
        accountInitials(name, email)
      )}
    </span>
  );
}

export default function AccountsPanel({
  initialAccounts,
  csrfToken,
  currentUserId,
}: AccountsPanelProps) {
  const [accounts, setAccounts] = useState(() => sortAccounts(initialAccounts));
  const [editor, setEditor] = useState<EditorState>(null);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<string>('editor');
  const [permissions, setPermissions] = useState<AccountPermission[]>([]);
  const [avatarUrl, setAvatarUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const formId = useId();
  const emailId = useId();
  const nameId = useId();
  const passwordId = useId();
  const roleId = useId();

  function openCreate(): void {
    setEditor({ mode: 'create' });
    setEmail('');
    setName('');
    setPassword('');
    setRole('editor');
    setPermissions([]);
    setAvatarUrl('');
    setError(null);
    setFlash(null);
  }

  function openEdit(account: AccountPanelItem): void {
    setEditor({ mode: 'edit', account });
    setEmail(account.email);
    setName(account.name);
    setPassword('');
    setRole(account.role);
    setPermissions(permissionsOf(account));
    setAvatarUrl(account.avatarUrl ?? '');
    setError(null);
    setFlash(null);
  }

  function closeEditor(): void {
    if (busy) return;
    setEditor(null);
    setError(null);
  }

  function changeRole(nextRole: string): void {
    setRole(nextRole);
    if (nextRole === 'admin') setPermissions([]);
  }

  function togglePermission(permission: AccountPermission, checked: boolean): void {
    setPermissions((current) => {
      const next = checked
        ? [...new Set([...current, permission])]
        : current.filter((item) => item !== permission);
      return ACCOUNT_PERMISSION_NAMES.filter((item) => next.includes(item));
    });
  }

  async function save(): Promise<void> {
    if (!editor) return;
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    const trimmedAvatar = avatarUrl.trim();
    if (!trimmedName) {
      setError('请填写显示名称');
      return;
    }
    if (editor.mode === 'create') {
      if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        setError('请填写合法的邮箱地址');
        return;
      }
      if (password.length < 10) {
        setError('初始密码至少需要 10 个字符');
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      const payloadPermissions = role === 'admin' ? [] : permissions;
      if (editor.mode === 'create') {
        const result = await apiJson<{ account: AccountPanelItem }>('/api/admin/accounts', {
          method: 'POST',
          csrfToken,
          body: JSON.stringify({
            email: trimmedEmail,
            name: trimmedName,
            password,
            role,
            permissions: payloadPermissions,
            avatarUrl: trimmedAvatar || null,
          }),
        });
        setAccounts((current) => sortAccounts([...current, result.account]));
        setFlash(`已创建账号「${result.account.name}」`);
      } else {
        const result = await apiJson<{ account: AccountPanelItem }>(
          `/api/admin/accounts/${encodeURIComponent(editor.account.id)}`,
          {
            method: 'PATCH',
            csrfToken,
            body: JSON.stringify({
              name: trimmedName,
              role,
              permissions: payloadPermissions,
              avatarUrl: trimmedAvatar || null,
            }),
          },
        );
        setAccounts((current) =>
          sortAccounts(
            current.map((item) => (item.id === result.account.id ? result.account : item)),
          ),
        );
        setFlash(`已更新账号「${result.account.name}」`);
        if (result.account.id === currentUserId) {
          window.dispatchEvent(
            new CustomEvent('lumia:account-updated', {
              detail: {
                id: result.account.id,
                name: result.account.name,
                role: result.account.role,
                avatarUrl: result.account.avatarUrl,
              },
            }),
          );
        }
      }
      setPassword('');
      setEditor(null);
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : '保存账号失败，请稍后重试。');
    } finally {
      setBusy(false);
    }
  }

  async function unbindAccountGithub(account: AccountPanelItem): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const result = await apiJson<{ account: AccountPanelItem }>(
        `/api/admin/accounts/${encodeURIComponent(account.id)}/github`,
        { method: 'DELETE', csrfToken },
      );
      setAccounts((current) =>
        sortAccounts(
          current.map((item) => (item.id === result.account.id ? result.account : item)),
        ),
      );
      setFlash(`已解除账号「${result.account.name}」的 GitHub 绑定`);
      setEditor(null);
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : '解除 GitHub 绑定失败，请稍后重试。');
    } finally {
      setBusy(false);
    }
  }

  const isAdminRole = role === 'admin';
  const roleHint = roleDescription(role);

  return (
    <>
      {flash && (
        <p aria-live="polite" className="admin-form-success admin-posts-flash" role="status">
          {flash}
        </p>
      )}

      <div className="admin-toolbar">
        <span className="admin-toolbar-meta">共 {accounts.length} 个账号</span>
        <span className="admin-toolbar-spacer" />
        <button className="admin-btn admin-btn--primary" onClick={openCreate} type="button">
          <AdminIcon name="user-plus" size={15} />
          新建账号
        </button>
      </div>

      {accounts.length === 0 ? (
        <div className="admin-page-empty">
          <div className="admin-empty">
            <span aria-hidden="true" className="admin-empty-icon">
              <AdminIcon name="users" size={16} />
            </span>
            <div>
              <p className="admin-empty-title">还没有账号</p>
              <p className="admin-empty-description">创建第一个子账号并分配角色与附加权限。</p>
            </div>
          </div>
          <button className="admin-btn admin-btn--sm admin-btn--primary" onClick={openCreate} type="button">
            <AdminIcon name="plus" size={14} />
            新建账号
          </button>
        </div>
      ) : (
        <div className="admin-table-scroll admin-accounts-scroll">
          <table className="admin-table admin-accounts-table">
            <caption className="sr-only">后台账号列表</caption>
            <thead>
              <tr>
                <th scope="col">账号</th>
                <th scope="col">角色</th>
                <th scope="col">附加权限</th>
                <th className="admin-col-narrow" scope="col">
                  最近登录
                </th>
                <th className="admin-col-actions" scope="col">
                  <span className="sr-only">操作</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((account) => (
                <tr key={account.id}>
                  <td className="admin-account-col-identity">
                    <div className="admin-account-cell">
                      <AccountRowAvatar
                        name={account.name}
                        email={account.email}
                        avatarUrl={account.avatarUrl}
                      />
                      <div className="admin-account-cell-copy">
                        <span className="admin-account-cell-name">
                          {account.name}
                          {account.id === currentUserId ? (
                            <span className="admin-account-self">当前</span>
                          ) : null}
                        </span>
                        <span className="admin-account-cell-email">{account.email}</span>
                        {account.githubLogin ? (
                          <span
                            className="admin-account-cell-github"
                            title={`已绑定 GitHub @${account.githubLogin}`}
                          >
                            <GitHubMark size={11} />@{account.githubLogin}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </td>
                  <td className="admin-account-col-role" data-label="角色">
                    <span className={roleBadgeClass(account.role)}>{roleLabel(account.role)}</span>
                  </td>
                  <td className="admin-account-col-permissions" data-label="附加权限">
                    {account.role === 'admin' ? (
                      <span className="admin-account-perm admin-account-perm--muted">
                        全部权限（隐式）
                      </span>
                    ) : account.permissions.length === 0 ? (
                      <span
                        aria-label="无附加权限"
                        className="admin-account-perm admin-account-perm--muted"
                      >
                        —
                      </span>
                    ) : (
                      <span className="admin-account-perm-list">
                        {account.permissions.map((permission) => (
                          <span className="admin-account-perm" key={permission}>
                            {permissionLabel(permission)}
                          </span>
                        ))}
                      </span>
                    )}
                  </td>
                  <td
                    className="admin-col-narrow admin-account-col-login"
                    data-label="最近登录"
                    title={`最近登录 ${formatFullTime(account.lastLoginAt)} · 创建于 ${formatFullTime(account.createdAt)}`}
                  >
                    {formatTime(account.lastLoginAt)}
                  </td>
                  <td className="admin-col-actions admin-account-col-actions" data-label="操作">
                    <div className="admin-row-actions">
                      <button
                        aria-label={`编辑账号：${account.name}`}
                        className="admin-row-action"
                        onClick={() => openEdit(account)}
                        title="编辑账号"
                        type="button"
                      >
                        <AdminIcon name="pencil" size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <AdminModal
        description={
          editor?.mode === 'edit'
            ? '修改显示名称、角色、附加权限与头像；邮箱作为登录标识不可更改。'
            : '创建子账号并分配角色与附加权限；子账号登录后可自行修改名称与头像。'
        }
        footer={
          <>
            <button className="admin-btn" disabled={busy} onClick={closeEditor} type="button">
              取消
            </button>
            <button
              className="admin-btn admin-btn--primary"
              disabled={busy || !name.trim()}
              form={formId}
              type="submit"
            >
              {busy ? '正在保存…' : editor?.mode === 'edit' ? '保存修改' : '创建账号'}
            </button>
          </>
        }
        onClose={closeEditor}
        open={editor !== null}
        size="md"
        title={editor?.mode === 'edit' ? '编辑账号' : '新建账号'}
      >
        <form
          className="admin-form-grid"
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="admin-field">
            <label className="admin-field-label" htmlFor={emailId}>
              邮箱
            </label>
            <input
              autoCapitalize="none"
              autoComplete="off"
              className="admin-input"
              data-autofocus={editor?.mode === 'create' ? true : undefined}
              disabled={editor?.mode === 'edit'}
              id={emailId}
              maxLength={254}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="name@example.com"
              required
              spellCheck={false}
              type="email"
              value={email}
            />
            {editor?.mode === 'edit' ? (
              <p className="admin-field-hint">邮箱是登录标识，暂不支持修改。</p>
            ) : null}
          </div>
          <div className="admin-field">
            <label className="admin-field-label" htmlFor={nameId}>
              显示名称
            </label>
            <input
              autoComplete="off"
              className="admin-input"
              data-autofocus={editor?.mode === 'edit' ? true : undefined}
              id={nameId}
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
              placeholder="例如：内容编辑小组"
              required
              type="text"
              value={name}
            />
          </div>
          {editor?.mode === 'create' ? (
            <div className="admin-field">
              <label className="admin-field-label" htmlFor={passwordId}>
                初始密码
              </label>
              <input
                autoComplete="new-password"
                className="admin-input"
                id={passwordId}
                maxLength={200}
                minLength={10}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="至少 10 个字符"
                required
                type="password"
                value={password}
              />
              <p className="admin-field-hint">至少 10 个字符。</p>
            </div>
          ) : null}
          <div className="admin-field">
            <label className="admin-field-label" htmlFor={roleId}>
              角色
            </label>
            <select
              className="admin-input"
              id={roleId}
              onChange={(event) => changeRole(event.target.value)}
              value={role}
            >
              {USER_ROLE_DEFS.map((definition) => (
                <option key={definition.role} value={definition.role}>
                  {USER_ROLE_LABELS[definition.role]}
                </option>
              ))}
            </select>
            {roleHint ? <p className="admin-field-hint">{roleHint}</p> : null}
          </div>
          <fieldset className="admin-account-permissions">
            <legend className="admin-field-label">附加权限</legend>
            {ACCOUNT_PERMISSION_DEFS.map((definition) => {
              const checked = isAdminRole || permissions.includes(definition.permission);
              return (
                <label
                  className={`admin-account-permission${isAdminRole ? ' is-locked' : ''}`}
                  key={definition.permission}
                >
                  <input
                    checked={checked}
                    className="admin-checkbox"
                    disabled={isAdminRole || busy}
                    onChange={(event) =>
                      togglePermission(definition.permission, event.target.checked)
                    }
                    type="checkbox"
                  />
                  <span className="admin-account-permission-copy">
                    <span className="admin-account-permission-label">
                      {definition.label}
                      <code className="admin-account-permission-code">
                        {definition.permission}
                      </code>
                    </span>
                    <span className="admin-field-hint">{definition.description}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>
          <div className="admin-field">
            <span className="admin-field-label">头像</span>
            <AvatarField
              avatarUrl={avatarUrl}
              canUpload
              csrfToken={csrfToken}
              disabled={busy}
              email={email}
              name={name}
              onChange={setAvatarUrl}
            />
          </div>
          {editor?.mode === 'edit' ? (
            <div className="admin-field">
              <span className="admin-field-label">GitHub 登录</span>
              {editor.account.githubLogin ? (
                <div className="admin-account-github-row">
                  <span className="admin-account-github-name">
                    <GitHubMark size={14} />@{editor.account.githubLogin}
                  </span>
                  <button
                    className="admin-btn admin-btn--sm"
                    disabled={busy}
                    onClick={() => void unbindAccountGithub(editor.account)}
                    type="button"
                  >
                    解除 GitHub 绑定
                  </button>
                </div>
              ) : (
                <p className="admin-field-hint">未绑定 GitHub。</p>
              )}
            </div>
          ) : null}
          {error && (
            <p className="admin-form-error" role="alert">
              {error}
            </p>
          )}
        </form>
      </AdminModal>
    </>
  );
}
