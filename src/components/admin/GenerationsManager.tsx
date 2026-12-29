import { useCallback, useEffect, useState } from 'react';
import { ApiClientError, apiJson } from '@/lib/sse-client';

interface GenerationView {
  id: string;
  kind: 'article' | 'page' | 'site-config' | 'document-edit';
  title: string;
  status: 'draft' | 'pending_approval' | 'applied' | 'discarded' | 'failed';
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown>;
  markdown: string | null;
  litexml: string | null;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

const KIND_LABELS: Record<GenerationView['kind'], string> = {
  article: '文章',
  page: '页面',
  'site-config': '站点配置',
  'document-edit': '文档编辑',
};

const STATUS_LABELS: Record<GenerationView['status'], string> = {
  draft: '草稿',
  pending_approval: '待审批',
  applied: '已应用',
  discarded: '已丢弃',
  failed: '失败',
};

function messageOf(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error) return error.message;
  return '操作失败';
}

export default function GenerationsManager({
  initialGenerations,
  csrfToken,
}: {
  initialGenerations: GenerationView[];
  csrfToken: string;
}) {
  const [generations, setGenerations] = useState(initialGenerations);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const data = await apiJson<{ generations: GenerationView[] }>('/api/generations');
      setGenerations(data.generations);
    } catch {
      // manual refresh is available through the button
    }
  }, []);

  useEffect(() => {
    const listener = () => void refresh();
    window.addEventListener('lumia:generations:refresh', listener);
    return () => window.removeEventListener('lumia:generations:refresh', listener);
  }, [refresh]);

  async function apply(generation: GenerationView) {
    setBusyId(generation.id);
    setError(null);
    setNotice(null);
    try {
      const result = await apiJson<{ targetType: string; targetId: string }>(
        `/api/generations/${encodeURIComponent(generation.id)}/apply`,
        { method: 'POST', csrfToken },
      );
      setNotice(`已应用生成草稿。正在打开新的${result.targetType === 'post' ? '文章' : '页面'}草稿…`);
      window.location.assign(
        result.targetType === 'post'
          ? `/admin/posts/${encodeURIComponent(result.targetId)}/edit`
          : `/admin/studio?page=${encodeURIComponent(result.targetId)}`,
      );
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusyId(null);
    }
  }

  async function discard(generation: GenerationView) {
    setBusyId(generation.id);
    setError(null);
    setNotice(null);
    try {
      await apiJson(`/api/generations/${encodeURIComponent(generation.id)}/discard`, {
        method: 'POST',
        csrfToken,
      });
      await refresh();
      setNotice('已丢弃生成草稿，不会创建任何文章或页面。');
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-900">生成草稿</h2>
          <p className="mt-1 text-xs leading-5 text-zinc-500">
            生成结果会先保存在这里，不会自动发布。应用文章草稿只会创建一个新的文章草稿。
          </p>
        </div>
        <button className="admin-button px-3 py-1.5 text-xs" onClick={() => void refresh()} type="button">刷新列表</button>
      </div>
      {error && <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">{error}</div>}
      {notice && <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">{notice}</div>}
      {generations.length === 0 ? (
        <p className="admin-inline-empty">
          还没有生成草稿。使用上方的文章生成器，或者在 AI 对话里让 Agent 写一篇文章。
        </p>
      ) : (
        <div className="admin-generation-list">
          {generations.map((generation) => {
            const actionable = generation.status === 'draft';
            return (
              <article className="admin-generation-item" key={generation.id}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-zinc-900">{generation.title}</h3>
                      <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-500">{KIND_LABELS[generation.kind]}</span>
                    </div>
                    <p className="mt-1.5 text-xs text-zinc-500">
                      创建于 {new Date(generation.createdAt).toLocaleString('zh-CN')}
                      {typeof generation.metadata.topic === 'string' ? ` · 主题：${generation.metadata.topic}` : ''}
                    </p>
                    {generation.markdown && (
                      <p className="mt-2 line-clamp-2 max-w-3xl text-xs leading-5 text-zinc-400">{generation.markdown.replace(/[#*_`>-]/g, '').slice(0, 240)}</p>
                    )}
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                      generation.status === 'applied'
                        ? 'bg-emerald-50 text-emerald-700'
                        : generation.status === 'discarded'
                          ? 'bg-zinc-100 text-zinc-500'
                          : 'bg-indigo-50 text-indigo-700'
                    }`}
                  >
                    {STATUS_LABELS[generation.status]}
                  </span>
                </div>
                <div className="mt-4 flex flex-wrap justify-end gap-2">
                  {generation.status === 'applied' && generation.targetId && (
                    <a
                      className="admin-button px-3 py-1.5 text-xs"
                      href={
                        generation.targetType === 'page'
                          ? `/admin/studio?page=${encodeURIComponent(generation.targetId)}`
                          : `/admin/posts/${encodeURIComponent(generation.targetId)}/edit`
                      }
                    >
                      打开已创建的草稿
                    </a>
                  )}
                  {actionable && (
                    <>
                      <button
                        className="admin-button admin-button-danger px-3 py-1.5 text-xs"
                        disabled={busyId === generation.id}
                        onClick={() => void discard(generation)}
                        type="button"
                      >
                        丢弃
                      </button>
                      <button
                        className="admin-button admin-button-primary px-3 py-1.5 text-xs"
                        disabled={busyId === generation.id}
                        onClick={() => void apply(generation)}
                        type="button"
                      >
                        {busyId === generation.id ? '处理中…' : '应用到新文章草稿'}
                      </button>
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
