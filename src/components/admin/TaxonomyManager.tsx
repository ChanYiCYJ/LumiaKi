import { useEffect, useId, useState } from 'react';
import { ApiClientError, apiJson } from '@/lib/sse-client';
import AdminModal from './AdminModal';
import { AdminIcon } from './AdminIcon';

export interface TaxonomyManagerItem {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  postCount: number;
}

interface TaxonomyManagerProps {
  kind: 'categories' | 'tags';
  initialItems: TaxonomyManagerItem[];
  csrfToken: string;
  canEdit: boolean;
  canDelete: boolean;
  autoOpen?: boolean;
}

type EditorState = { mode: 'create' } | { mode: 'edit'; item: TaxonomyManagerItem } | null;

function sortItems(items: TaxonomyManagerItem[]): TaxonomyManagerItem[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { sensitivity: 'base' }));
}

/**
 * Shared CRUD list for categories and tags. Write calls go to the admin
 * taxonomy API; the local list updates only from the response record.
 */
export default function TaxonomyManager({
  kind,
  initialItems,
  csrfToken,
  canEdit,
  canDelete,
  autoOpen = false,
}: TaxonomyManagerProps) {
  const singular = kind === 'categories' ? '分类' : '标签';
  const [items, setItems] = useState(initialItems);
  const [editor, setEditor] = useState<EditorState>(null);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TaxonomyManagerItem | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const formId = useId();
  const nameId = useId();
  const slugId = useId();
  const descriptionId = useId();

  useEffect(() => {
    if (!autoOpen || !canEdit) return;
    setEditor({ mode: 'create' });
    setName('');
    setSlug('');
    setDescription('');
    setError(null);
    setFlash(null);
    const url = new URL(window.location.href);
    if (url.searchParams.get('new') === '1') {
      url.searchParams.delete('new');
      window.history.replaceState(
        window.history.state,
        '',
        `${url.pathname}${url.search}${url.hash}`,
      );
    }
  }, [autoOpen, canEdit]);

  function openCreate(): void {
    if (!canEdit) return;
    setEditor({ mode: 'create' });
    setName('');
    setSlug('');
    setDescription('');
    setError(null);
    setFlash(null);
  }

  function openEdit(item: TaxonomyManagerItem): void {
    if (!canEdit) return;
    setEditor({ mode: 'edit', item });
    setName(item.name);
    setSlug(item.slug);
    setDescription(item.description ?? '');
    setError(null);
    setFlash(null);
  }

  function closeEditor(): void {
    if (busy) return;
    setEditor(null);
    setError(null);
  }

  async function save(): Promise<void> {
    if (!editor) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('请输入名称');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const isCategory = kind === 'categories';
      const trimmedSlug = slug.trim();
      if (editor.mode === 'create') {
        const payload = isCategory
          ? {
              name: trimmedName,
              ...(trimmedSlug ? { slug: trimmedSlug } : {}),
              description: description.trim() || null,
            }
          : { name: trimmedName, ...(trimmedSlug ? { slug: trimmedSlug } : {}) };
        const result = await apiJson<{ category?: TaxonomyManagerItem; tag?: TaxonomyManagerItem }>(
          `/api/admin/${kind}`,
          {
            method: 'POST',
            csrfToken,
            body: JSON.stringify(payload),
          },
        );
        const created = isCategory ? result.category : result.tag;
        if (created) setItems((current) => sortItems([...current, created]));
        setFlash(`已创建${singular}「${trimmedName}」`);
      } else {
        const payload = isCategory
          ? {
              name: trimmedName,
              slug: trimmedSlug ? trimmedSlug : '',
              description: description.trim() || null,
            }
          : { name: trimmedName, slug: trimmedSlug ? trimmedSlug : '' };
        const result = await apiJson<{ category?: TaxonomyManagerItem; tag?: TaxonomyManagerItem }>(
          `/api/admin/${kind}/${encodeURIComponent(editor.item.id)}`,
          {
            method: 'PATCH',
            csrfToken,
            body: JSON.stringify(payload),
          },
        );
        const updated = isCategory ? result.category : result.tag;
        if (updated) {
          setItems((current) =>
            sortItems(current.map((item) => (item.id === updated.id ? updated : item))),
          );
        }
        setFlash(`已更新${singular}「${trimmedName}」`);
      }
      setEditor(null);
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : `保存${singular}失败`);
    } finally {
      setBusy(false);
    }
  }

  function openDelete(item: TaxonomyManagerItem): void {
    if (!canDelete) return;
    setDeleteTarget(item);
    setDeleteError(null);
  }

  function closeDelete(): void {
    if (deleteBusy) return;
    setDeleteTarget(null);
    setDeleteError(null);
  }

  async function confirmDelete(): Promise<void> {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await apiJson(`/api/admin/${kind}/${encodeURIComponent(deleteTarget.id)}`, {
        method: 'DELETE',
        csrfToken,
      });
      setItems((current) => current.filter((item) => item.id !== deleteTarget.id));
      setFlash(`已删除${singular}「${deleteTarget.name}」`);
      setDeleteTarget(null);
    } catch (caught) {
      setDeleteError(caught instanceof ApiClientError ? caught.message : `删除${singular}失败`);
    } finally {
      setDeleteBusy(false);
    }
  }

  const singularSlugHint =
    kind === 'categories' ? '例如：engineering 或 design' : '例如：typescript 或 writing';
  const title = editor?.mode === 'edit' ? `编辑${singular}` : `新建${singular}`;

  return (
    <>
      {flash && (
        <p aria-live="polite" className="admin-form-success admin-posts-flash" role="status">
          {flash}
        </p>
      )}

      <p className="admin-list-summary">共 {items.length} 个{singular}</p>

      {items.length === 0 ? (
        <div className="admin-page-empty">
          <div className="admin-empty">
            <span aria-hidden="true" className="admin-empty-icon">
              <AdminIcon name={kind === 'categories' ? 'folder' : 'hash'} size={16} />
            </span>
            <div>
              <p className="admin-empty-title">还没有{singular}</p>
              <p className="admin-empty-description">
                {canEdit
                  ? `创建第一个${singular}，然后就可以在编辑器里给文章使用它。`
                  : `当前没有可查看的${singular}。`}
              </p>
            </div>
          </div>
          {canEdit && (
            <button className="admin-btn admin-btn--sm admin-btn--primary" onClick={openCreate} type="button">
              <AdminIcon name="plus" size={14} />
              New {kind === 'categories' ? 'category' : 'tag'}
            </button>
          )}
        </div>
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table admin-taxonomy-table">
            <caption className="sr-only">{kind === 'categories' ? '分类列表' : '标签列表'}</caption>
            <thead>
              <tr>
                <th scope="col">名称</th>
                {kind === 'categories' && (
                  <th className="admin-col-description" scope="col">
                    描述
                  </th>
                )}
                <th className="admin-col-narrow" scope="col">
                  文章数
                </th>
                {(canEdit || canDelete) && (
                  <th className="admin-col-actions" scope="col">
                    <span className="sr-only">操作</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <span className="admin-taxonomy-name">{item.name}</span>
                    <span className="admin-slug">/{item.slug}</span>
                  </td>
                  {kind === 'categories' && (
                    <td className="admin-col-description">
                      {item.description?.trim() || <span aria-label="无描述">—</span>}
                    </td>
                  )}
                  <td className="admin-col-narrow">{item.postCount}</td>
                  {(canEdit || canDelete) && (
                    <td className="admin-col-actions">
                      <div className="admin-row-actions">
                        {canEdit && (
                          <button
                            aria-label={`编辑${singular}：${item.name}`}
                            className="admin-row-action"
                            onClick={() => openEdit(item)}
                            title="编辑"
                            type="button"
                          >
                            <AdminIcon name="pencil" size={15} />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            aria-label={`删除${singular}：${item.name}`}
                            className="admin-row-action admin-row-action--danger"
                            onClick={() => openDelete(item)}
                            title="删除"
                            type="button"
                          >
                            <AdminIcon name="trash" size={15} />
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <AdminModal
        description={`${singular}会用于文章的组织与浏览。`}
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
              {busy ? '正在保存…' : editor?.mode === 'edit' ? '保存修改' : `创建${singular}`}
            </button>
          </>
        }
        onClose={closeEditor}
        open={editor !== null}
        size="sm"
        title={title}
      >
        <form className="admin-form-grid" id={formId} onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <div className="admin-field">
            <label className="admin-field-label" htmlFor={nameId}>
              名称
            </label>
            <input
              className="admin-input"
              data-autofocus
              id={nameId}
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
              placeholder={kind === 'categories' ? '例如：设计' : '例如：Cloudflare'}
              required
              type="text"
              value={name}
            />
          </div>
          <div className="admin-field">
            <label className="admin-field-label" htmlFor={slugId}>
              Slug
            </label>
            <input
              autoCapitalize="none"
              autoComplete="off"
              className="admin-input"
              id={slugId}
              maxLength={80}
              onChange={(event) => setSlug(event.target.value)}
              placeholder={singularSlugHint}
              spellCheck={false}
              type="text"
              value={slug}
            />
            <p className="admin-field-hint">留空时会根据名称生成唯一的 URL slug。</p>
          </div>
          {kind === 'categories' && (
            <div className="admin-field">
              <label className="admin-field-label" htmlFor={descriptionId}>
                描述
              </label>
              <textarea
                className="admin-input"
                id={descriptionId}
                maxLength={300}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="这个分类主要收录什么内容？"
                value={description}
              />
            </div>
          )}
          {error && (
            <p className="admin-form-error" role="alert">
              {error}
            </p>
          )}
        </form>
      </AdminModal>

      <AdminModal
        description={
          deleteTarget
            ? kind === 'categories'
              ? deleteTarget.postCount > 0
                ? `关联的 ${deleteTarget.postCount} 篇文章会保留，但它们的分类会被清空。此操作无法撤销。`
                : '删除后无法撤销。'
              : deleteTarget.postCount > 0
                ? `关联的 ${deleteTarget.postCount} 篇文章会保留，只会移除这个标签。此操作无法撤销。`
                : '删除后无法撤销。'
            : undefined
        }
        footer={
          <>
            <button className="admin-btn" disabled={deleteBusy} onClick={closeDelete} type="button">
              取消
            </button>
            <button
              className="admin-btn admin-btn--danger-solid"
              disabled={deleteBusy}
              onClick={() => void confirmDelete()}
              type="button"
            >
              {deleteBusy ? '正在删除…' : '确认删除'}
            </button>
          </>
        }
        onClose={closeDelete}
        open={deleteTarget !== null}
        size="sm"
        title={deleteTarget ? `删除${singular}「${deleteTarget.name}」？` : `删除${singular}`}
        tone="danger"
      >
        {deleteError && (
          <p className="admin-form-error" role="alert">
            {deleteError}
          </p>
        )}
      </AdminModal>
    </>
  );
}
