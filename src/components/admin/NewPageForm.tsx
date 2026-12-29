import { useState } from 'react';
import { ApiClientError, apiJson } from '@/lib/sse-client';

export default function NewPageForm({ csrfToken }: { csrfToken: string }) {
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await apiJson<{ page: { id: string } }>('/api/pages', {
        method: 'POST',
        csrfToken,
        body: JSON.stringify({ title: title.trim() }),
      });
      window.location.assign(`/admin/pages/${result.page.id}`);
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : '创建页面草稿失败');
      setBusy(false);
    }
  }

  return (
    <form className="admin-create-panel" onSubmit={submit}>
      <h2 className="text-sm font-semibold text-zinc-900">新建页面草稿</h2>
      <p className="mt-1 text-xs leading-5 text-zinc-500">从空白 Schema 开始，稍后可手动编辑或使用 AI 重新生成。</p>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <input
          aria-label="页面标题"
          className="admin-input flex-1"
          maxLength={160}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="例如：关于"
          required
          value={title}
        />
        <button className="admin-button admin-button-primary shrink-0" disabled={busy || !title.trim()} type="submit">
          {busy ? '创建中…' : '创建页面'}
        </button>
      </div>
      {error && <p className="mt-2 text-xs text-red-600" role="alert">{error}</p>}
    </form>
  );
}
