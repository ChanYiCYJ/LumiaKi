import { useState } from 'react';
import { apiJson } from '@/lib/sse-client';
import { AdminIcon } from './AdminIcon';

interface LogoutButtonProps {
  csrfToken: string;
  compact?: boolean;
  variant?: 'default' | 'icon';
  className?: string;
}

export default function LogoutButton({
  csrfToken,
  compact = false,
  variant = 'default',
  className = '',
}: LogoutButtonProps) {
  const [busy, setBusy] = useState(false);
  async function logout() {
    setBusy(true);
    try {
      await apiJson('/api/auth/logout', { method: 'POST', csrfToken });
      window.location.assign('/login');
    } catch {
      setBusy(false);
      window.alert('退出登录失败，请稍后重试。');
    }
  }
  const label = busy ? '正在退出…' : '退出登录';
  return (
    <button
      aria-label={variant === 'icon' ? '退出登录' : undefined}
      className={
        variant === 'icon'
          ? `admin-icon-btn ${className}`.trim()
          : compact
            ? `text-xs font-medium text-zinc-500 hover:text-zinc-900 ${className}`.trim()
            : `admin-button w-full justify-center ${className}`.trim()
      }
      disabled={busy}
      onClick={() => void logout()}
      title={variant === 'icon' ? '退出登录' : undefined}
      type="button"
    >
      {variant === 'icon' ? <AdminIcon name="logout" /> : label}
    </button>
  );
}
