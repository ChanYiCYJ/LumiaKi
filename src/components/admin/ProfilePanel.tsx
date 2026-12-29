import { useEffect, useId, useState } from 'react';
import { ApiClientError, apiJson } from '@/lib/sse-client';
import {
  ACCOUNT_PERMISSION_LABELS,
  USER_ROLE_DEFS,
  isAccountPermission,
  roleLabel,
} from '@/config/account-permissions';
import AvatarField, { accountInitials } from './AvatarField';
import GitHubMark from './GitHubMark';

export interface ProfileUser {
  id: string;
  email: string;
  name: string;
  role: string;
  avatarUrl: string | null;
  permissions: string[];
  githubLogin: string | null;
  githubBoundAt: string | null;
}

interface ProfilePanelProps {
  initialUser: ProfileUser;
  csrfToken: string;
  githubOAuthAvailable?: boolean;
  githubCallbackUrl?: string;
}

function formatBoundTime(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { hour12: false });
}

export default function ProfilePanel({
  initialUser,
  csrfToken,
  githubOAuthAvailable = false,
  githubCallbackUrl = '/api/auth/github/callback',
}: ProfilePanelProps) {
  const [user, setUser] = useState(initialUser);
  const [name, setName] = useState(initialUser.name);
  const [avatarUrl, setAvatarUrl] = useState(initialUser.avatarUrl ?? '');
  const [busy, setBusy] = useState(false);
  const [githubBusy, setGithubBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [failedPreviewUrl, setFailedPreviewUrl] = useState<string | null>(null);
  const nameId = useId();
  const githubTitleId = useId();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const status = params.get('github');
    if (!status) return;
    if (status === 'bound') {
      setError(null);
      setFlash('GitHub 账号绑定成功。');
    } else if (status === 'unavailable') {
      setError('站点尚未配置 GitHub 登录，请联系管理员设置 GitHub OAuth 应用。');
    } else if (status === 'error') {
      const reason = params.get('github_reason');
      const messages: Record<string, string> = {
        denied: '已取消 GitHub 授权。',
        taken: '该 GitHub 账号已绑定到其他 Lumiaki 账号，请先解除原账号的绑定。',
        replace_required: '当前账号已绑定其他 GitHub 账号，请先解除绑定后再绑定新的账号。',
        oauth_failed: 'GitHub 授权失败，请稍后重试。',
      };
      setFlash(null);
      setError(messages[reason ?? ''] ?? 'GitHub 绑定失败，请稍后重试。');
    }
    params.delete('github');
    params.delete('github_reason');
    const query = params.toString();
    window.history.replaceState(
      {},
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
    );
  }, []);

  const canUpload = user.role !== 'viewer';
  const previewUrl = avatarUrl.trim();
  const showPreviewImage = previewUrl.length > 0 && failedPreviewUrl !== previewUrl;
  const roleDescription = USER_ROLE_DEFS.find((definition) => definition.role === user.role)?.description;
  const permissionLabels =
    user.role === 'admin'
      ? ['全部权限（隐式）']
      : user.permissions.map((permission) =>
          isAccountPermission(permission) ? ACCOUNT_PERMISSION_LABELS[permission] : permission,
        );

  async function save(): Promise<void> {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('请填写显示名称');
      return;
    }
    setBusy(true);
    setError(null);
    setFlash(null);
    try {
      const result = await apiJson<{ user: ProfileUser }>('/api/auth/profile', {
        method: 'PATCH',
        csrfToken,
        body: JSON.stringify({
          name: trimmedName,
          avatarUrl: previewUrl || null,
        }),
      });
      setUser(result.user);
      setName(result.user.name);
      setAvatarUrl(result.user.avatarUrl ?? '');
      setFlash('个人资料已更新。');
      window.dispatchEvent(
        new CustomEvent('lumia:account-updated', {
          detail: {
            id: result.user.id,
            name: result.user.name,
            role: result.user.role,
            avatarUrl: result.user.avatarUrl,
          },
        }),
      );
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : '保存个人资料失败，请稍后重试。');
    } finally {
      setBusy(false);
    }
  }

  async function unbindGithub(): Promise<void> {
    setGithubBusy(true);
    setError(null);
    setFlash(null);
    try {
      const result = await apiJson<{ user: ProfileUser }>('/api/auth/github/unbind', {
        method: 'POST',
        csrfToken,
      });
      setUser((current) => ({
        ...current,
        githubLogin: result.user.githubLogin,
        githubBoundAt: result.user.githubBoundAt,
      }));
      setFlash('已解除 GitHub 绑定。');
    } catch (caught) {
      setError(
        caught instanceof ApiClientError ? caught.message : '解除 GitHub 绑定失败，请稍后重试。',
      );
    } finally {
      setGithubBusy(false);
    }
  }

  return (
    <div className="admin-profile">
      {error ? (
        <p className="admin-form-error" role="alert">
          {error}
        </p>
      ) : null}
      {flash ? (
        <p aria-live="polite" className="admin-form-success" role="status">
          {flash}
        </p>
      ) : null}

      <section aria-label="账号信息" className="admin-profile-summary">
        <div className="admin-profile-identity">
          <span aria-hidden="true" className="admin-avatar-preview admin-avatar-preview--lg">
            {showPreviewImage ? (
              <img
                alt=""
                onError={() => setFailedPreviewUrl(previewUrl)}
                referrerPolicy="no-referrer"
                src={previewUrl}
              />
            ) : (
              accountInitials(name || user.name, user.email)
            )}
          </span>
          <div className="admin-profile-identity-copy">
            <p className="admin-profile-name">{user.name}</p>
            <p className="admin-profile-email">{user.email}</p>
            <div className="admin-profile-badges">
              <span className="admin-badge admin-badge--accent">{roleLabel(user.role)}</span>
              {permissionLabels.map((label) => (
                <span className="admin-badge" key={label}>
                  {label}
                </span>
              ))}
            </div>
          </div>
        </div>
        {roleDescription ? (
          <p className="admin-field-hint admin-profile-role-hint">{roleDescription}</p>
        ) : null}
      </section>

      <form
        className="admin-profile-section admin-profile-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="admin-field">
          <label className="admin-field-label" htmlFor={nameId}>
            显示名称
          </label>
          <input
            autoComplete="off"
            className="admin-input"
            data-autofocus
            id={nameId}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
            required
            type="text"
            value={name}
          />
          <p className="admin-field-hint">显示在后台侧栏与账号列表中。</p>
        </div>
        <div className="admin-field">
          <span className="admin-field-label">头像</span>
          <AvatarField
            avatarUrl={avatarUrl}
            canUpload={canUpload}
            csrfToken={csrfToken}
            disabled={busy}
            email={user.email}
            name={name}
            onChange={setAvatarUrl}
          />
        </div>
        <div className="admin-profile-actions">
          <button
            className="admin-btn admin-btn--primary"
            disabled={busy || !name.trim()}
            type="submit"
          >
            {busy ? '正在保存…' : '保存资料'}
          </button>
        </div>
      </form>

      <section aria-labelledby={githubTitleId} className="admin-profile-section admin-profile-github">
        <div className="admin-profile-github-head">
          <div className="admin-profile-github-copy">
            <h2 className="admin-profile-github-title" id={githubTitleId}>
              GitHub 登录
            </h2>
            <p className="admin-field-hint">
              绑定后可用 GitHub 登录当前账号，不会自动创建新账号。
            </p>
          </div>
          {user.githubLogin ? (
            <span className="admin-badge admin-badge--success">已绑定</span>
          ) : (
            <span className="admin-badge">未绑定</span>
          )}
        </div>
        {user.githubLogin ? (
          <div className="admin-profile-github-row">
            <div className="admin-profile-github-account">
              <GitHubMark size={15} />
              <span>
                已绑定{' '}
                <a
                  href={`https://github.com/${encodeURIComponent(user.githubLogin)}`}
                 rel="noopener noreferrer"
                  target="_blank"
                >
                  @{user.githubLogin}
                </a>
              </span>
              {user.githubBoundAt ? (
                <span className="admin-profile-github-time">
                  绑定于 {formatBoundTime(user.githubBoundAt)}
                </span>
              ) : null}
            </div>
            <button
              className="admin-btn admin-btn--sm"
              disabled={githubBusy}
              onClick={() => void unbindGithub()}
              type="button"
            >
              {githubBusy ? '正在解绑…' : '解除绑定'}
            </button>
          </div>
        ) : (
          <div className="admin-profile-github-row">
            {githubOAuthAvailable ? (
              <a
                className="admin-btn admin-btn--sm"
                href={`/api/auth/github/bind?next=${encodeURIComponent('/admin/account')}`}
              >
                <GitHubMark size={14} />
                一键绑定 GitHub
              </a>
            ) : user.role === 'admin' ? (
              <div className="admin-profile-github-setup">
                <p className="admin-field-hint">
                  站点还差一次性的 GitHub OAuth App 配置，完成后这里就会出现“一键绑定 GitHub”。
                </p>
                <ol>
                  <li>
                    <a
                      href="https://github.com/settings/applications/new"
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      打开 GitHub → New OAuth App
                    </a>
                    ，Homepage URL 填本站地址。
                  </li>
                  <li>
                    Authorization callback URL 填{' '}
                    <code>{githubCallbackUrl || '/api/auth/github/callback'}</code>。
                  </li>
                  <li>
                    把 Client ID / Client Secret 配为 Worker Secret{' '}
                    <code>GITHUB_OAUTH_CLIENT_ID</code> 与{' '}
                    <code>GITHUB_OAUTH_CLIENT_SECRET</code>，重新部署后刷新本页。
                  </li>
                </ol>
                <p className="admin-field-hint">
                  请使用独立的 OAuth App，不要复用 Gitalk 的 OAuth App；Gitalk 的 Client
                  Secret 会下发到浏览器。
                </p>
              </div>
            ) : (
              <p className="admin-field-hint">
                站点尚未配置 GitHub 登录，请联系管理员启用后再绑定。
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
