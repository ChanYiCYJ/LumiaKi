import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_LOCALE, LOCALE_META, LOCALES, type Locale } from '@/i18n/config';
import { ApiClientError } from '@/lib/sse-client';
import { createPostDraft } from '@/modules/editor/services/editor-document-service';
import { AdminIcon } from './AdminIcon';

interface NewPostButtonProps {
  csrfToken: string;
  canWrite?: boolean;
  autoStart?: boolean;
  size?: 'md' | 'sm';
  defaultLocale?: Locale;
}

const DEFAULT_TITLE = '未命名文章';

/**
 * Creates an empty draft through the existing createPostDraft client and goes
 * straight to the editor, where the title is edited inline.
 */
export default function NewPostButton({
  csrfToken,
  canWrite = true,
  autoStart = false,
  size = 'md',
  defaultLocale = DEFAULT_LOCALE,
}: NewPostButtonProps) {
  const [locale, setLocale] = useState<Locale>(defaultLocale);
  const localeRef = useRef<Locale>(defaultLocale);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const startedRef = useRef(false);

  const startCreate = useCallback(async () => {
    if (!canWrite || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const post = await createPostDraft(
        { title: DEFAULT_TITLE, slug: 'untitled', locale: localeRef.current },
        csrfToken,
      );
      window.location.assign(`/admin/posts/${encodeURIComponent(post.id)}/edit`);
    } catch (caught) {
      busyRef.current = false;
      setBusy(false);
      setError(caught instanceof ApiClientError ? caught.message : '创建文章草稿失败');
    }
  }, [canWrite, csrfToken]);

  useEffect(() => {
    if (!autoStart || !canWrite) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('new') === '1') {
      url.searchParams.delete('new');
      window.history.replaceState(
        window.history.state,
        '',
        `${url.pathname}${url.search}${url.hash}`,
      );
    }
    if (startedRef.current) return;
    startedRef.current = true;
    void startCreate();
  }, [autoStart, canWrite, startCreate]);

  if (!canWrite) return null;

  return (
    <span className="admin-new-post">
      <select
        aria-label="新文章语言"
        className="admin-input admin-select admin-new-post-locale"
        disabled={busy}
        onChange={(event) => {
          const next = event.target.value as Locale;
          localeRef.current = next;
          setLocale(next);
        }}
        value={locale}
      >
        {LOCALES.map((item) => (
          <option key={item} value={item}>
            {LOCALE_META[item].label}
          </option>
        ))}
      </select>
      <button
        className={`admin-btn admin-btn--primary${size === 'sm' ? ' admin-btn--sm' : ''}`}
        disabled={busy}
        onClick={() => void startCreate()}
        type="button"
      >
        <AdminIcon name="plus" size={size === 'sm' ? 14 : 15} />
        {busy ? '正在创建…' : '新建文章'}
      </button>
      {error && (
        <span className="admin-new-post-error" role="alert" title={error}>
          {error}
        </span>
      )}
    </span>
  );
}
