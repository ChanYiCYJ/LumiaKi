import { useEffect, useId, useState } from 'react';
import { ApiClientError } from '@/lib/sse-client';
import { createPostDraft } from '@/modules/editor/services/editor-document-service';
import AdminModal from './AdminModal';
import { AdminIcon } from './AdminIcon';

interface NewPostFormProps {
  csrfToken: string;
  canWrite?: boolean;
  autoOpen?: boolean;
}

/**
 * "New post" trigger + dialog. Draft creation still goes through the existing
 * createPostDraft client, so API and permission semantics are unchanged.
 */
export default function NewPostForm({ csrfToken, canWrite = true, autoOpen = false }: NewPostFormProps) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formId = useId();
  const titleId = useId();

  useEffect(() => {
    if (!autoOpen || !canWrite) return;
    setOpen(true);
    const url = new URL(window.location.href);
    if (url.searchParams.get('new') === '1') {
      url.searchParams.delete('new');
      window.history.replaceState(
        window.history.state,
        '',
        `${url.pathname}${url.search}${url.hash}`,
      );
    }
  }, [autoOpen, canWrite]);

  if (!canWrite) return null;

  function close() {
    if (busy) return;
    setOpen(false);
    setError(null);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      const post = await createPostDraft({ title: trimmed }, csrfToken);
      window.location.assign(`/admin/posts/${post.id}/edit`);
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : '创建文章草稿失败');
      setBusy(false);
    }
  }

  return (
    <>
      <button
        aria-haspopup="dialog"
        className="admin-btn admin-btn--primary"
        onClick={() => setOpen(true)}
        type="button"
      >
        <AdminIcon name="plus" size={15} />
        New post
      </button>

      <AdminModal
        description="先创建一个空白草稿，再进入编辑器写作或让 AI 帮你整理。"
        footer={
          <>
            <button className="admin-btn" disabled={busy} onClick={close} type="button">
              取消
            </button>
            <button
              className="admin-btn admin-btn--primary"
              disabled={busy || !title.trim()}
              form={formId}
              type="submit"
            >
              {busy ? '正在创建…' : '创建草稿'}
            </button>
          </>
        }
        onClose={close}
        open={open}
        size="sm"
        title="新建文章"
      >
        <form className="admin-form-grid" id={formId} onSubmit={handleSubmit}>
          <div className="admin-field">
            <label className="admin-field-label" htmlFor={titleId}>
              文章标题
            </label>
            <input
              autoComplete="off"
              className="admin-input"
              data-autofocus
              id={titleId}
              maxLength={200}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="例如：把 AI 写进你的博客工作流"
              required
              type="text"
              value={title}
            />
            <p className="admin-field-hint">标题可以随时修改。创建后会直接进入编辑工作区。</p>
          </div>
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
