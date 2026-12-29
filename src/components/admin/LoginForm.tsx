import { useState } from 'react';
import { ApiClientError, apiJson } from '@/lib/sse-client';

interface LoginFormProps {
  needsBootstrap: boolean;
  bootstrapAvailable: boolean;
  nextPath: string;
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

export default function LoginForm({ needsBootstrap, bootstrapAvailable, nextPath }: LoginFormProps) {
  const [mode, setMode] = useState<'login' | 'bootstrap'>(needsBootstrap ? 'bootstrap' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [name, setName] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function login(nextEmail = email, nextPassword = password) {
    const result = await apiJson<LoginResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: nextEmail, password: nextPassword }),
    });
    void result;
    window.location.assign(nextPath || '/admin');
  }

  async function handleLogin(event: React.FormEvent) {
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

  async function handleBootstrap(event: React.FormEvent) {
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
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full">
      {error && (
        <div
          aria-live="polite"
          className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          role="alert"
        >
          {error}
        </div>
      )}
      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700" role="status">
          {notice}
        </div>
      )}

      {mode === 'bootstrap' ? (
        <form className="space-y-4" onSubmit={handleBootstrap}>
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-zinc-950">初始化管理员</h2>
            <p className="mt-1 text-sm leading-6 text-zinc-500">
              这是 Lumia Blog 的首次启动。使用部署时设置的 <code className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs">ADMIN_BOOTSTRAP_TOKEN</code> 创建第一位管理员。
            </p>
          </div>
          {!bootstrapAvailable && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-800">
              当前环境尚未配置 <code>ADMIN_BOOTSTRAP_TOKEN</code>。请在 <code>.dev.vars</code> 或 Cloudflare Secrets 中添加后重新启动。
            </div>
          )}
          <Field label="初始化令牌" htmlFor="bootstrap-token">
            <input
              autoComplete="off"
              className="admin-input"
              id="bootstrap-token"
              onChange={(event) => setToken(event.target.value)}
              placeholder="ADMIN_BOOTSTRAP_TOKEN"
              required
              type="password"
              value={token}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="邮箱" htmlFor="bootstrap-email">
              <input
                autoComplete="email"
                className="admin-input"
                id="bootstrap-email"
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                required
                type="email"
                value={email}
              />
            </Field>
            <Field label="显示名称" htmlFor="bootstrap-name">
              <input
                autoComplete="name"
                className="admin-input"
                id="bootstrap-name"
                onChange={(event) => setName(event.target.value)}
                placeholder="Lumia"
                type="text"
                value={name}
              />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="密码（至少 10 位）" htmlFor="bootstrap-password">
              <input
                autoComplete="new-password"
                className="admin-input"
                id="bootstrap-password"
                minLength={10}
                onChange={(event) => setPassword(event.target.value)}
                required
                type="password"
                value={password}
              />
            </Field>
            <Field label="确认密码" htmlFor="bootstrap-confirm">
              <input
                autoComplete="new-password"
                className="admin-input"
                id="bootstrap-confirm"
                minLength={10}
                onChange={(event) => setConfirm(event.target.value)}
                required
                type="password"
                value={confirm}
              />
            </Field>
          </div>
          <button className="admin-button admin-button-primary w-full" disabled={busy || !bootstrapAvailable} type="submit">
            {busy ? '正在创建…' : '创建管理员并登录'}
          </button>
          {!needsBootstrap && (
            <button className="admin-button w-full" onClick={() => setMode('login')} type="button">
              已有账号？返回登录
            </button>
          )}
        </form>
      ) : (
        <form className="space-y-5" onSubmit={handleLogin}>
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-zinc-950">登录管理后台</h2>
            <p className="mt-1 text-sm leading-6 text-zinc-500">使用管理员或编辑账号进入 Lumia Blog 工作台。</p>
          </div>
          <Field label="邮箱" htmlFor="login-email">
            <input
              autoComplete="username"
              className="admin-input"
              id="login-email"
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              required
              type="email"
              value={email}
            />
          </Field>
          <Field label="密码" htmlFor="login-password">
            <input
              autoComplete="current-password"
              className="admin-input"
              id="login-password"
              onChange={(event) => setPassword(event.target.value)}
              required
              type="password"
              value={password}
            />
          </Field>
          <button className="admin-button admin-button-primary w-full" disabled={busy} type="submit">
            {busy ? '正在登录…' : '登录'}
          </button>
          {needsBootstrap && (
            <button className="text-sm font-medium text-indigo-600 hover:text-indigo-500" onClick={() => setMode('bootstrap')} type="button">
              首次启动？初始化管理员
            </button>
          )}
        </form>
      )}
    </div>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="block text-sm font-medium text-zinc-700" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
    </div>
  );
}
