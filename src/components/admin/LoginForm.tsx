import { useState, type FormEvent } from 'react';
import { ApiClientError, apiJson } from '@/lib/sse-client';
import GitHubMark from './GitHubMark';

interface LoginFormProps {
  needsBootstrap: boolean;
  bootstrapAvailable: boolean;
  nextPath: string;
  githubOAuthAvailable?: boolean;
  initialError?: string | null;
}

interface LoginResponse {
  user: { id: string; name: string; email: string; role: string };
  csrfToken: string;
}

function messageOf(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error) return error.message;
  return '操作失败，请稍后重试';
}

export default function LoginForm({
  needsBootstrap,
  bootstrapAvailable,
  nextPath,
  githubOAuthAvailable = false,
  initialError = null,
}: LoginFormProps) {
  const [mode, setMode] = useState<'login' | 'bootstrap'>(needsBootstrap ? 'bootstrap' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [name, setName] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [notice, setNotice] = useState<string | null>(null);

  function switchMode(next: 'login' | 'bootstrap'): void {
    setError(null);
    setNotice(null);
    setMode(next);
  }

  async function login(nextEmail = email, nextPassword = password): Promise<void> {
    await apiJson<LoginResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: nextEmail, password: nextPassword }),
    });
    window.location.assign(nextPath || '/admin');
  }

  async function handleLogin(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  async function handleBootstrap(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError('两次输入的密码不一致');
      return;
    }
    setBusy(true);
    try {
      await apiJson('/api/auth/bootstrap', {
        method: 'POST',
        body: JSON.stringify({ token, email, password, ...(name.trim() ? { name: name.trim() } : {}) }),
      });
      setNotice('管理员已创建，正在登录…');
      await login(email, password);
    } catch (caught) {
      setNotice(null);
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-form">
      {mode === 'bootstrap' ? (
        <form aria-busy={busy} className="login-form-body" onSubmit={handleBootstrap}>
          <header className="login-form-head">
            <p className="login-kicker">首次启动</p>
            <h2 className="login-title">初始化管理员</h2>
            <p className="login-description">
              使用部署时设置的 <code className="login-code">ADMIN_BOOTSTRAP_TOKEN</code>{' '}
              创建第一位管理员，之后所有内容都在这个账号的工作台中管理。
            </p>
          </header>
          <FormFeedback error={error} notice={notice} />
          {!bootstrapAvailable && (
            <div className="login-alert login-alert--warning" role="status">
              <p>
                当前环境尚未配置 <code className="login-code">ADMIN_BOOTSTRAP_TOKEN</code>。请在{' '}
                <code className="login-code">.dev.vars</code> 或 Cloudflare Secrets 中添加后重新启动。
              </p>
            </div>
          )}
          <PasswordField
            autoComplete="off"
            id="bootstrap-token"
            label="初始化令牌"
            onChange={setToken}
            placeholder="ADMIN_BOOTSTRAP_TOKEN"
            value={token}
          />
          <div className="login-row">
            <Field htmlFor="bootstrap-email" label="邮箱">
              <input
                autoComplete="email"
                className="admin-input login-input"
                id="bootstrap-email"
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                required
                type="email"
                value={email}
              />
            </Field>
            <Field htmlFor="bootstrap-name" label="显示名称">
              <input
                autoComplete="name"
                className="admin-input login-input"
                id="bootstrap-name"
                onChange={(event) => setName(event.target.value)}
                placeholder="Lumia"
                type="text"
                value={name}
              />
            </Field>
          </div>
          <div className="login-row">
            <PasswordField
              autoComplete="new-password"
              id="bootstrap-password"
              label="密码（至少 10 位）"
              minLength={10}
              onChange={setPassword}
              placeholder="至少 10 位字符"
              value={password}
            />
            <PasswordField
              autoComplete="new-password"
              id="bootstrap-confirm"
              label="确认密码"
              minLength={10}
              onChange={setConfirm}
              placeholder="再次输入密码"
              value={confirm}
            />
          </div>
          <button
            className="admin-btn admin-btn--primary login-submit"
            disabled={busy || !bootstrapAvailable}
            type="submit"
          >
            {busy && <span aria-hidden="true" className="login-spinner" />}
            {busy ? '正在创建…' : '创建管理员并登录'}
          </button>
          <div className="login-switch-row">
            <button className="login-switch" onClick={() => switchMode('login')} type="button">
              已有账号？返回登录
            </button>
          </div>
        </form>
      ) : (
        <form aria-busy={busy} className="login-form-body" onSubmit={handleLogin}>
          <header className="login-form-head">
            <p className="login-kicker">管理后台</p>
            <h2 className="login-title">登录 Lumiaki</h2>
            <p className="login-description">使用管理员、编辑或只读账号进入工作台。</p>
          </header>
          <FormFeedback error={error} notice={notice} />
          <Field htmlFor="login-email" label="邮箱">
            <input
              autoCapitalize="none"
              autoComplete="username"
              className="admin-input login-input"
              id="login-email"
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              required
              spellCheck={false}
              type="email"
              value={email}
            />
          </Field>
          <PasswordField
            autoComplete="current-password"
            id="login-password"
            label="密码"
            onChange={setPassword}
            value={password}
          />
          <button className="admin-btn admin-btn--primary login-submit" disabled={busy} type="submit">
            {busy && <span aria-hidden="true" className="login-spinner" />}
            {busy ? '正在登录…' : '登录'}
          </button>
          {!needsBootstrap && githubOAuthAvailable && (
            <>
              <div className="login-divider" role="separator">
                <span>或</span>
              </div>
              <a
                className="admin-btn login-github-btn"
                href={`/api/auth/github/start?next=${encodeURIComponent(nextPath || '/admin')}`}
              >
                <GitHubMark size={16} />
                使用 GitHub 登录
              </a>
            </>
          )}
          {needsBootstrap && (
            <div className="login-switch-row">
              <button className="login-switch" onClick={() => switchMode('bootstrap')} type="button">
                首次启动？初始化管理员
              </button>
            </div>
          )}
        </form>
      )}
    </div>
  );
}

function FormFeedback({ error, notice }: { error: string | null; notice: string | null }) {
  if (!error && !notice) return null;
  return (
    <>
      {error && (
        <div className="login-alert login-alert--error" role="alert">
          <p>{error}</p>
        </div>
      )}
      {notice && (
        <div aria-live="polite" className="login-alert login-alert--success" role="status">
          <p>{notice}</p>
        </div>
      )}
    </>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: React.ReactNode;
}) {
  return (
    <div className="login-field">
      <label className="login-field-label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
    </div>
  );
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  placeholder,
  minLength,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  placeholder?: string;
  minLength?: number;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <Field htmlFor={id} label={label}>
      <div className="login-password">
        <input
          autoComplete={autoComplete}
          className="admin-input login-input login-password-input"
          id={id}
          minLength={minLength}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          required
          type={visible ? 'text' : 'password'}
          value={value}
        />
        <button
          aria-label={visible ? '隐藏密码' : '显示密码'}
          aria-pressed={visible}
          className="login-password-toggle"
          onClick={() => setVisible((current) => !current)}
          title={visible ? '隐藏密码' : '显示密码'}
          type="button"
        >
          {visible ? (
            <svg aria-hidden="true" fill="none" height="16" viewBox="0 0 16 16" width="16">
              <path
                d="M2 2l12 12M6.5 3.9A6.9 6.9 0 0 1 8 3.8c3.9 0 6.2 4.2 6.2 4.2a10.7 10.7 0 0 1-2.4 2.9M9.9 11.8A6.4 6.4 0 0 1 8 12.2C4.1 12.2 1.8 8 1.8 8a10.9 10.9 0 0 1 2.7-3.1"
                stroke="currentColor"
                strokeLinecap="round"
                strokeWidth="1.4"
              />
            </svg>
          ) : (
            <svg aria-hidden="true" fill="none" height="16" viewBox="0 0 16 16" width="16">
              <path
                d="M1.8 8s2.3-4.2 6.2-4.2S14.2 8 14.2 8s-2.3 4.2-6.2 4.2S1.8 8 1.8 8Z"
                stroke="currentColor"
                strokeLinejoin="round"
                strokeWidth="1.4"
              />
              <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.4" />
            </svg>
          )}
        </button>
      </div>
    </Field>
  );
}
