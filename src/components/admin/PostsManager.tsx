import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiClientError, apiJson } from '@/lib/sse-client';
import AdminModal from './AdminModal';
import { AdminIcon } from './AdminIcon';

export interface PostsManagerItem {
  id: string;
  title: string;
  slug: string;
  status: 'draft' | 'published';
  category: { id: string; name: string; slug: string } | null;
  updatedAt: string;
}

interface PostsManagerProps {
  posts: PostsManagerItem[];
  csrfToken: string;
  canWrite: boolean;
  canManage: boolean;
}

interface BatchResult {
  action: 'delete' | 'publish';
  deleted?: number;
  succeeded?: string[];
  failed?: Array<{ id: string; message: string }>;
}

const FLASH_KEY = 'lumia-admin-posts-flash';
const dateFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  timeZone: 'Asia/Hong_Kong',
});

function writeFlash(message: string): void {
  try {
    window.sessionStorage.setItem(FLASH_KEY, message);
  } catch {
    // The reload still happens; one-shot feedback is optional.
  }
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : dateFormatter.format(date);
}

/**
 * Row actions and batch operations for the admin posts table. Every mutation
 * still goes through the authenticated, CSRF-protected API: delete/publish are
 * admin-only just like the existing single-post publish endpoint.
 */
export default function PostsManager({ posts, csrfToken, canWrite, canManage }: PostsManagerProps) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pendingAction, setPendingAction] = useState<'delete' | 'publish' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectAllRef = useRef<HTMLInputElement | null>(null);
  const pageIds = useMemo(() => posts.map((post) => post.id), [posts]);

  useEffect(() => {
    setSelected((current) => {
      const allowed = new Set(pageIds);
      const next = new Set([...current].filter((id) => allowed.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [pageIds]);

  const allSelected = pageIds.length > 0 && selected.size === pageIds.length;
  const someSelected = selected.size > 0 && !allSelected;

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someSelected;
  }, [someSelected]);

  function toggleOne(id: string): void {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll(): void {
    setSelected(allSelected ? new Set() : new Set(pageIds));
  }

  function closeConfirm(): void {
    if (busy) return;
    setPendingAction(null);
    setError(null);
  }

  async function runBatch(): Promise<void> {
    if (!pendingAction || selected.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      const result = await apiJson<BatchResult>('/api/admin/posts/batch', {
        method: 'POST',
        csrfToken,
        body: JSON.stringify({ action: pendingAction, ids: [...selected] }),
      });
      if (pendingAction === 'delete') {
        writeFlash(`已删除 ${result.deleted ?? 0} 篇文章。`);
        window.location.reload();
        return;
      }
      const succeeded = result.succeeded?.length ?? 0;
      const failed = result.failed ?? [];
      if (failed.length > 0) {
        const details = failed
          .slice(0, 3)
          .map((item) => item.message)
          .join('；');
        if (succeeded > 0) {
          writeFlash(`已发布 ${succeeded} 篇，${failed.length} 篇未发布：${details}`);
          window.location.reload();
          return;
        }
        setError(`发布失败：${details}`);
        setBusy(false);
        setPendingAction(null);
        return;
      }
      writeFlash(`已发布 ${succeeded} 篇文章。`);
      window.location.reload();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : '批量操作失败，请稍后重试。');
      setBusy(false);
      setPendingAction(null);
    }
  }

  const dialogTitle =
    pendingAction === 'delete'
      ? `删除 ${selected.size} 篇文章？`
      : `发布 ${selected.size} 篇文章？`;
  const dialogDescription =
    pendingAction === 'delete'
      ? '文章及其所有修订版本会被永久删除，此操作无法撤销。'
      : '发布后文章会立即对公开站点可见，公开内容会切换到当前草稿版本。';

  return (
    <>
      {canManage && selected.size > 0 && (
        <div aria-live="polite" className="admin-batch-bar">
          <span className="admin-batch-count">已选择 {selected.size} 篇</span>
          <span className="admin-batch-separator" />
          <button
            className="admin-btn admin-btn--sm"
            disabled={busy}
            onClick={() => setPendingAction('publish')}
            type="button"
          >
            发布
          </button>
          <button
            className="admin-btn admin-btn--sm admin-btn--danger"
            disabled={busy}
            onClick={() => setPendingAction('delete')}
            type="button"
          >
            删除
          </button>
          <button
            className="admin-btn admin-btn--sm admin-btn--ghost"
            disabled={busy}
            onClick={() => setSelected(new Set())}
            type="button"
          >
            取消选择
          </button>
        </div>
      )}

      {error && (
        <p className="admin-form-error admin-posts-flash" role="alert">
          {error}
        </p>
      )}

      <div className="admin-table-scroll">
        <table className="admin-table admin-posts-table">
          <caption className="sr-only">文章列表</caption>
          <thead>
            <tr>
              {canManage && (
                <th className="admin-col-check" scope="col">
                  <input
                    aria-label="选择本页全部文章"
                    checked={allSelected}
                    className="admin-checkbox"
                    onChange={toggleAll}
                    ref={selectAllRef}
                    type="checkbox"
                  />
                </th>
              )}
              <th scope="col">标题</th>
              <th className="admin-col-narrow" scope="col">
                状态
              </th>
              <th className="admin-col-category" scope="col">
                分类
              </th>
              <th className="admin-col-updated" scope="col">
                更新时间
              </th>
              <th className="admin-col-actions" scope="col">
                <span className="sr-only">操作</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {posts.map((post) => {
              const editHref = `/admin/posts/${encodeURIComponent(post.id)}/edit`;
              const previewHref = `/preview/posts/${encodeURIComponent(post.id)}`;
              return (
                <tr key={post.id}>
                  {canManage && (
                    <td className="admin-col-check">
                      <input
                        aria-label={`选择文章：${post.title}`}
                        checked={selected.has(post.id)}
                        className="admin-checkbox"
                        onChange={() => toggleOne(post.id)}
                        type="checkbox"
                      />
                    </td>
                  )}
                  <td>
                    {canWrite ? (
                      <a className="admin-post-link" href={editHref} title={post.title}>
                        {post.title || '未命名文章'}
                      </a>
                    ) : (
                      <span className="admin-post-link" aria-disabled="true" title={post.title}>
                        {post.title || '未命名文章'}
                      </span>
                    )}
                    <span className="admin-slug">/{post.slug}</span>
                  </td>
                  <td className="admin-col-narrow">
                    <span
                      className={`admin-badge ${
                        post.status === 'published' ? 'admin-badge--success' : 'admin-badge--warning'
                      }`}
                    >
                      <span aria-hidden="true" className="admin-badge-dot" />
                      {post.status === 'published' ? '已发布' : '草稿'}
                    </span>
                  </td>
                  <td className="admin-col-category">{post.category?.name ?? '—'}</td>
                  <td className="admin-col-updated">
                    <time dateTime={post.updatedAt}>{formatDate(post.updatedAt)}</time>
                  </td>
                  <td className="admin-col-actions">
                    <div className="admin-row-actions">
                      <a
                        aria-label={`预览：${post.title}`}
                        className="admin-row-action"
                        href={previewHref}
                        rel="noreferrer"
                        target="_blank"
                        title="预览"
                      >
                        <AdminIcon name="eye" size={15} />
                      </a>
                      {canWrite && (
                        <a
                          aria-label={`编辑：${post.title}`}
                          className="admin-row-action"
                          href={editHref}
                          title="编辑"
                        >
                          <AdminIcon name="pencil" size={15} />
                        </a>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <AdminModal
        description={dialogDescription}
        footer={
          <>
            <button className="admin-btn" disabled={busy} onClick={closeConfirm} type="button">
              取消
            </button>
            <button
              className={
                pendingAction === 'delete'
                  ? 'admin-btn admin-btn--danger-solid'
                  : 'admin-btn admin-btn--primary'
              }
              disabled={busy}
              onClick={() => void runBatch()}
              type="button"
            >
              {busy ? '正在处理…' : pendingAction === 'delete' ? '确认删除' : '确认发布'}
            </button>
          </>
        }
        onClose={closeConfirm}
        open={pendingAction !== null}
        size="sm"
        title={dialogTitle}
        tone={pendingAction === 'delete' ? 'danger' : 'default'}
      >
        {error && (
          <p className="admin-form-error" role="alert">
            {error}
          </p>
        )}
      </AdminModal>
    </>
  );
}
