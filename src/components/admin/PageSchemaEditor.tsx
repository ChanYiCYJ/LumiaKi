import { useState } from 'react';
import { ApiClientError, apiJson } from '@/lib/sse-client';

interface PageEditorData {
  id: string;
  title: string;
  slug: string;
  status: 'draft' | 'published';
  schema: unknown;
  version: number;
  updatedAt: string;
  hasUnpublishedChanges: boolean;
}

function messageOf(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error) return error.message;
  return '操作失败';
}

export default function PageSchemaEditor({
  initialPage,
  csrfToken,
  canPublish,
}: {
  initialPage: PageEditorData;
  csrfToken: string;
  canPublish: boolean;
}) {
  const [title, setTitle] = useState(initialPage.title);
  const [schemaText, setSchemaText] = useState(JSON.stringify(initialPage.schema, null, 2));
  const [status, setStatus] = useState(initialPage.status);
  const [version, setVersion] = useState(initialPage.version);
  const [hasUnpublishedChanges, setHasUnpublishedChanges] = useState(initialPage.hasUnpublishedChanges);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function parseSchema(): unknown {
    try {
      return JSON.parse(schemaText);
    } catch {
      throw new Error('Schema 不是合法的 JSON，请先修正格式。');
    }
  }

  async function saveDraft(): Promise<number> {
    const schema = parseSchema();
    const result = await apiJson<{ page: PageEditorData }>(`/api/pages/${encodeURIComponent(initialPage.id)}`, {
      method: 'PUT',
      csrfToken,
      body: JSON.stringify({ title: title.trim(), schema }),
    });
    setStatus(result.page.status);
    setVersion(result.page.version);
    setHasUnpublishedChanges(Boolean(result.page.hasUnpublishedChanges));
    setSchemaText(JSON.stringify(result.page.schema, null, 2));
    setTitle(result.page.title);
    return result.page.version;
  }

  async function handleSave() {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      if (!title.trim()) throw new Error('页面标题不能为空');
      const nextVersion = await saveDraft();
      setNotice(
        status === 'published'
          ? `已保存草稿修订 v${nextVersion}。已发布内容保持不变。`
          : `已保存为版本 v${nextVersion}。`,
      );
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  async function handlePublish() {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      if (!title.trim()) throw new Error('页面标题不能为空');
      await saveDraft();
      const result = await apiJson<{ page: PageEditorData }>(
        `/api/pages/${encodeURIComponent(initialPage.id)}/publish`,
        { method: 'POST', csrfToken },
      );
      setStatus(result.page.status);
      setVersion(result.page.version);
      setHasUnpublishedChanges(Boolean(result.page.hasUnpublishedChanges));
      setNotice(`页面已发布（版本 v${result.page.version}）。`);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  function formatSchema() {
    try {
      const schema = parseSchema();
      setSchemaText(JSON.stringify(schema, null, 2));
      setError(null);
    } catch (caught) {
      setError(messageOf(caught));
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <section className="rounded-2xl border border-zinc-200/80 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className={`rounded-full px-2.5 py-1 font-medium ${status === 'published' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                {status === 'published' ? '已发布' : '草稿'}
              </span>
              <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-zinc-500">版本 v{version}</span>
              {status === 'published' && hasUnpublishedChanges && <span className="rounded-full bg-indigo-50 px-2.5 py-1 font-medium text-indigo-700">有未发布修改</span>}
            </div>
            <a className="admin-button px-3 py-1.5 text-xs" href={`/preview/pages/${initialPage.id}`} target="_blank" rel="noreferrer">
              打开预览 ↗
            </a>
          </div>
          <label className="mt-5 block space-y-1.5">
            <span className="admin-label">页面标题</span>
            <input className="admin-input max-w-xl" maxLength={160} onChange={(event) => setTitle(event.target.value)} value={title} />
          </label>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <span className="admin-label">页面 Schema（JSON）</span>
            <button className="admin-button px-3 py-1.5 text-xs" onClick={formatSchema} type="button">格式化 JSON</button>
          </div>
          <textarea
            aria-label="页面 Schema JSON"
            className="admin-input mt-2 min-h-[440px] resize-y font-mono text-xs leading-5"
            onChange={(event) => setSchemaText(event.target.value)}
            spellCheck={false}
            value={schemaText}
          />
          {notice && <p className="mt-3 text-xs text-emerald-700" role="status">{notice}</p>}
          {error && <p className="mt-3 text-xs leading-5 text-red-700" role="alert">{error}</p>}
          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <a className="admin-button px-3 py-1.5 text-xs" href="/admin/pages">返回列表</a>
            <button className="admin-button px-4 py-2 text-xs" disabled={busy} onClick={() => void handleSave()} type="button">
              {busy ? '处理中…' : '保存草稿'}
            </button>
            {canPublish && (
              <button className="admin-button admin-button-primary px-4 py-2 text-xs" disabled={busy} onClick={() => void handlePublish()} type="button">
                发布页面
              </button>
            )}
          </div>
        </section>
        <aside className="space-y-4">
          <section className="rounded-2xl border border-zinc-200/80 bg-white p-5">
            <h2 className="text-sm font-semibold text-zinc-900">Schema 规则</h2>
            <ul className="mt-3 space-y-2.5 text-xs leading-5 text-zinc-500">
              <li><code className="font-mono text-zinc-700">version</code> 必须为 1。</li>
              <li><code className="font-mono text-zinc-700">sections</code> 支持 hero、richText、featureGrid、cta。</li>
              <li>richText 的 <code className="font-mono text-zinc-700">litexml</code> 必须是以 <code>&lt;doc&gt;</code> 包裹的 Haklex LiteXML。</li>
              <li>链接与图片 URL 只允许站内路径、锚点或 http(s)。</li>
              <li>保存只会生成草稿修订；发布是单独操作，且只允许管理员。</li>
            </ul>
          </section>
          <section className="rounded-2xl border border-indigo-100 bg-indigo-50/70 p-5 text-xs leading-6 text-indigo-900">
            <strong>AI 生成页面</strong>
            <p className="mt-1">在页面列表中使用生成器可以自动填写 Schema；生成结果同样会先成为草稿，可在此处继续精修。</p>
            <a className="mt-3 inline-block font-medium underline" href="/admin/pages">前往页面列表</a>
          </section>
        </aside>
      </div>
    </div>
  );
}
