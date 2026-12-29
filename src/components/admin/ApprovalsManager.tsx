import { useState } from 'react';
import { ApiClientError, apiJson } from '@/lib/sse-client';

interface ApprovalView {
  id: string;
  runId: string;
  conversationId: string | null;
  toolCallId: string;
  toolName: string;
  args: unknown;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  createdAt: string;
  expiresAt: string;
}

function messageOf(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error) return error.message;
  return '操作失败';
}

export default function ApprovalsManager({
  initialPending,
  initialApproved,
  csrfToken,
}: {
  initialPending: ApprovalView[];
  initialApproved: ApprovalView[];
  csrfToken: string;
}) {
  const [pending, setPending] = useState(initialPending);
  const [approved, setApproved] = useState(initialApproved);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function refresh() {
    const [nextPending, nextApproved] = await Promise.all([
      apiJson<{ approvals: ApprovalView[] }>('/api/approvals?status=pending'),
      apiJson<{ approvals: ApprovalView[] }>('/api/approvals?status=approved'),
    ]);
    setPending(nextPending.approvals);
    setApproved(nextApproved.approvals);
  }

  async function decide(approval: ApprovalView, decision: 'approved' | 'rejected') {
    setBusyId(approval.id);
    setError(null);
    setNotice(null);
    try {
      await apiJson(`/api/approvals/${encodeURIComponent(approval.id)}`, {
        method: 'POST',
        csrfToken,
        body: JSON.stringify({ decision }),
      });
      await refresh();
      setNotice(
        decision === 'approved'
          ? `已批准 ${approval.toolName}。打开原对话并点击「继续执行」，Agent 才会真正运行该操作。`
          : `已拒绝 ${approval.toolName}。原文章/配置不会被修改。`,
      );
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">{error}</div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">{notice}</div>
      )}

      <div className="rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs leading-6 text-amber-900">
        <strong>人类确认是高风险操作的硬门槛。</strong>{' '}
        批准只针对当前这一条工具调用及其精确参数；服务端会校验用户、会话、工具名和参数哈希，执行成功后审批即失效，不能重放。
      </div>

      <section>
        <div className="flex items-end justify-between">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900">待确认</h2>
            <p className="mt-1 text-xs text-zinc-500">发布、删除、覆盖站点配置等操作会在这里等待你的决定。</p>
          </div>
          <span className="text-xs text-zinc-400">{pending.length} 条</span>
        </div>
        {pending.length === 0 ? (
          <p className="admin-inline-empty">目前没有待确认的操作。</p>
        ) : (
          <div className="mt-4 space-y-4">
            {pending.map((approval) => (
              <article className="rounded-2xl border border-amber-200 bg-white p-5" key={approval.id}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">High-risk tool</p>
                    <h3 className="mt-1 font-mono text-sm font-semibold text-zinc-950">{approval.toolName}</h3>
                    <p className="mt-1 text-xs leading-5 text-zinc-500">{approval.reason}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {approval.conversationId && (
                      <a className="admin-button px-3 py-1.5 text-xs" href={`/admin?conversation=${encodeURIComponent(approval.conversationId)}`}>打开原对话</a>
                    )}
                  </div>
                </div>
                <pre className="mt-3 max-h-52 overflow-auto rounded-xl bg-zinc-50 p-3 text-[11px] leading-5 text-zinc-700">{JSON.stringify(approval.args, null, 2)}</pre>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button className="admin-button admin-button-primary px-3 py-1.5 text-xs" disabled={busyId === approval.id} onClick={() => void decide(approval, 'approved')} type="button">
                    {busyId === approval.id ? '处理中…' : '批准'}
                  </button>
                  <button className="admin-button admin-button-danger px-3 py-1.5 text-xs" disabled={busyId === approval.id} onClick={() => void decide(approval, 'rejected')} type="button">
                    拒绝
                  </button>
                  <span className="ml-auto text-[11px] text-zinc-400">有效期至 {new Date(approval.expiresAt).toLocaleString('zh-CN')}</span>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section>
        <div className="flex items-end justify-between">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900">已批准，等待执行</h2>
            <p className="mt-1 text-xs text-zinc-500">批准本身不会修改数据；请在原对话中点击「继续执行」，由 Agent 重试被阻止的精确调用。</p>
          </div>
          <span className="text-xs text-zinc-400">{approved.length} 条</span>
        </div>
        {approved.length === 0 ? (
          <p className="admin-inline-empty">没有等待执行的已批准操作。</p>
        ) : (
          <div className="mt-4 space-y-3">
            {approved.map((approval) => (
              <article className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-white p-4" key={approval.id}>
                <div className="min-w-0">
                  <h3 className="font-mono text-sm font-semibold text-zinc-900">{approval.toolName}</h3>
                  <p className="mt-1 text-xs text-zinc-500">已批准 · 有效期至 {new Date(approval.expiresAt).toLocaleString('zh-CN')}</p>
                </div>
                {approval.conversationId ? (
                  <a className="admin-button admin-button-primary px-3 py-1.5 text-xs" href={`/admin?conversation=${encodeURIComponent(approval.conversationId)}`}>去原对话继续执行</a>
                ) : (
                  <span className="text-xs text-zinc-400">该操作没有关联对话</span>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
