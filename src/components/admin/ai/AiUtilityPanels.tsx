import { FileStack, Plug, Puzzle, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ApiClientError, apiJson } from '@/lib/sse-client';
import { AI_EVENTS } from './ai-events';
import { formatRelativeTime, toolDisplayName } from './ai-format';
import AiProvidersPanel from './AiProvidersPanel';

type PanelId = 'drafts' | 'approvals' | 'plugins' | 'providers';

const PANELS: Array<{
  id: PanelId;
  label: string;
  title: string;
  icon: typeof FileStack;
}> = [
  { id: 'drafts', label: '草稿', title: 'AI 草稿', icon: FileStack },
  { id: 'approvals', label: '审批', title: '操作审批', icon: ShieldCheck },
  { id: 'plugins', label: '插件', title: '插件', icon: Puzzle },
  { id: 'providers', label: '模型', title: '模型配置', icon: Plug },
];

// The Pilot toolbar intentionally exposes only model configuration. The other
// panels remain available through their existing ?panel= deep links.
const TOOLBAR_PANELS = PANELS.filter((item) => item.id === 'providers');

interface DraftView {
  id: string;
  kind: 'article' | 'page' | 'site-config' | 'document-edit';
  title: string;
  status: 'draft' | 'pending_approval' | 'applied' | 'discarded' | 'failed';
  targetType: string | null;
  targetId: string | null;
  createdAt: string;
}

interface ApprovalView {
  id: string;
  conversationId: string | null;
  toolName: string;
  args: unknown;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  expiresAt: string;
}

interface PluginView {
  id: string;
  name: string;
  version: string;
  description: string;
  builtin: boolean;
  enabled: boolean;
  permissions: string[];
  toolNames: string[];
}

const DRAFT_KIND: Record<DraftView['kind'], string> = {
  article: '文章',
  page: '页面',
  'site-config': '站点配置',
  'document-edit': '文档',
};

const DRAFT_STATUS: Record<DraftView['status'], string> = {
  draft: '草稿',
  pending_approval: '待确认',
  applied: '已应用',
  discarded: '已丢弃',
  failed: '失败',
};

function messageOf(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error) return error.message;
  return '操作失败，请稍后重试';
}

function PanelLoading() {
  return <p className="ai-panel-state">正在加载…</p>;
}

function PanelError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p className="ai-panel-state ai-panel-state--error" role="alert">
      {message}
    </p>
  );
}

function DraftsPanel({ csrfToken, canWrite }: { csrfToken: string; canWrite: boolean }) {
  const [items, setItems] = useState<DraftView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiJson<{ generations: DraftView[] }>('/api/generations');
      setItems(data.generations);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function apply(item: DraftView) {
    if (!canWrite || busyId) return;
    setBusyId(item.id);
    setError(null);
    try {
      const result = await apiJson<{ targetType: string; targetId: string }>(
        `/api/generations/${encodeURIComponent(item.id)}/apply`,
        { method: 'POST', csrfToken },
      );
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

  async function discard(item: DraftView) {
    if (!canWrite || busyId) return;
    setBusyId(item.id);
    setError(null);
    try {
      await apiJson(`/api/generations/${encodeURIComponent(item.id)}/discard`, {
        method: 'POST',
        csrfToken,
      });
      setItems((current) => current.filter((draft) => draft.id !== item.id));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="ai-panel-content">
      <div className="ai-panel-toolbar">
        <p>应用后写入文章或页面。</p>
        <button aria-label="刷新草稿" className="ai-panel-icon-button" onClick={() => void load()} type="button">
          <RefreshCw aria-hidden="true" size={14} />
        </button>
      </div>
      <PanelError message={error} />
      {loading ? (
        <PanelLoading />
      ) : items.length === 0 ? (
        <p className="ai-panel-state">暂无草稿</p>
      ) : (
        <ul className="ai-panel-list">
          {items.map((item) => (
            <li className="ai-panel-row" key={item.id}>
              <div className="ai-panel-row-main">
                <p className="ai-panel-row-title">{item.title}</p>
                <p className="ai-panel-row-meta">
                  {DRAFT_KIND[item.kind]} · {DRAFT_STATUS[item.status]} ·{' '}
                  {formatRelativeTime(item.createdAt)}
                </p>
              </div>
              <div className="ai-panel-row-actions">
                {item.status === 'draft' && canWrite && (
                  <>
                    <button
                      className="ai-panel-action"
                      disabled={busyId === item.id}
                      onClick={() => void discard(item)}
                      type="button"
                    >
                      丢弃
                    </button>
                    <button
                      className="ai-panel-action ai-panel-action--primary"
                      disabled={busyId === item.id}
                      onClick={() => void apply(item)}
                      type="button"
                    >
                      {busyId === item.id ? '处理中…' : '应用'}
                    </button>
                  </>
                )}
                {item.status === 'applied' && item.targetId && (
                  <a
                    className="ai-panel-action"
                    href={
                      item.targetType === 'page'
                        ? `/admin/studio?page=${encodeURIComponent(item.targetId)}`
                        : `/admin/posts/${encodeURIComponent(item.targetId)}/edit`
                    }
                  >
                    打开
                  </a>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ApprovalsPanel({ csrfToken }: { csrfToken: string }) {
  const [pending, setPending] = useState<ApprovalView[]>([]);
  const [approved, setApproved] = useState<ApprovalView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [nextPending, nextApproved] = await Promise.all([
        apiJson<{ approvals: ApprovalView[] }>('/api/approvals?status=pending'),
        apiJson<{ approvals: ApprovalView[] }>('/api/approvals?status=approved'),
      ]);
      setPending(nextPending.approvals);
      setApproved(nextApproved.approvals);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(approval: ApprovalView, decision: 'approved' | 'rejected') {
    if (busyId) return;
    setBusyId(approval.id);
    setError(null);
    try {
      await apiJson(`/api/approvals/${encodeURIComponent(approval.id)}`, {
        method: 'POST',
        csrfToken,
        body: JSON.stringify({ decision }),
      });
      await load();
      window.dispatchEvent(new CustomEvent(AI_EVENTS.approvalsChanged));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="ai-panel-content">
      <div className="ai-panel-toolbar">
        <p>批准后回到原对话继续执行。</p>
        <button aria-label="刷新审批" className="ai-panel-icon-button" onClick={() => void load()} type="button">
          <RefreshCw aria-hidden="true" size={14} />
        </button>
      </div>
      <PanelError message={error} />
      {loading ? (
        <PanelLoading />
      ) : (
        <>
          <h3 className="ai-panel-section-title">待确认 · {pending.length}</h3>
          {pending.length === 0 ? (
        <p className="ai-panel-state">暂无待确认操作</p>
          ) : (
            <ul className="ai-panel-list">
              {pending.map((approval) => (
                <li className="ai-panel-row ai-panel-row--stacked" key={approval.id}>
                  <div className="ai-panel-row-main">
                    <p className="ai-panel-row-title">
                      {toolDisplayName(approval.toolName)}{' '}
                      <code>{approval.toolName}</code>
                    </p>
                    <p className="ai-panel-row-meta">{approval.reason}</p>
                  </div>
                  <details className="ai-panel-details">
                    <summary>查看参数</summary>
                    <pre>{JSON.stringify(approval.args, null, 2)}</pre>
                  </details>
                  <div className="ai-panel-row-actions">
                    {approval.conversationId && (
                      <a
                        className="ai-panel-action"
                        href={`/admin?conversation=${encodeURIComponent(approval.conversationId)}`}
                      >
                        原对话
                      </a>
                    )}
                    <button
                      className="ai-panel-action"
                      disabled={busyId === approval.id}
                      onClick={() => void decide(approval, 'rejected')}
                      type="button"
                    >
                      拒绝
                    </button>
                    <button
                      className="ai-panel-action ai-panel-action--primary"
                      disabled={busyId === approval.id}
                      onClick={() => void decide(approval, 'approved')}
                      type="button"
                    >
                      {busyId === approval.id ? '处理中…' : '批准'}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <h3 className="ai-panel-section-title">已批准 · {approved.length}</h3>
          {approved.length === 0 ? (
        <p className="ai-panel-state">暂无已批准操作</p>
          ) : (
            <ul className="ai-panel-list">
              {approved.map((approval) => (
                <li className="ai-panel-row" key={approval.id}>
                  <div className="ai-panel-row-main">
                    <p className="ai-panel-row-title">{toolDisplayName(approval.toolName)}</p>
                    <p className="ai-panel-row-meta">
                      有效至 {new Date(approval.expiresAt).toLocaleTimeString('zh-CN')}
                    </p>
                  </div>
                  {approval.conversationId && (
                    <a
                      className="ai-panel-action ai-panel-action--primary"
                      href={`/admin?conversation=${encodeURIComponent(approval.conversationId)}`}
                    >
                      继续执行
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function PluginsPanel({
  csrfToken,
  isAdmin,
}: {
  csrfToken: string;
  isAdmin: boolean;
}) {
  const [items, setItems] = useState<PluginView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiJson<{ plugins: PluginView[] }>('/api/plugins');
      setItems(data.plugins);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggle(plugin: PluginView) {
    if (!isAdmin || busyId) return;
    setBusyId(plugin.id);
    setError(null);
    try {
      const action = plugin.enabled ? 'disable' : 'enable';
      await apiJson(`/api/plugins/${encodeURIComponent(plugin.id)}/${action}`, {
        method: 'POST',
        csrfToken,
      });
      setItems((current) =>
        current.map((item) =>
          item.id === plugin.id ? { ...item, enabled: !item.enabled } : item,
        ),
      );
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="ai-panel-content">
      <div className="ai-panel-toolbar">
        <p>启停在下次 AI 运行时生效。</p>
        <button aria-label="刷新插件" className="ai-panel-icon-button" onClick={() => void load()} type="button">
          <RefreshCw aria-hidden="true" size={14} />
        </button>
      </div>
      <PanelError message={error} />
      {loading ? (
        <PanelLoading />
      ) : items.length === 0 ? (
        <p className="ai-panel-state">暂无插件</p>
      ) : (
        <ul className="ai-panel-list">
          {items.map((plugin) => (
            <li className="ai-panel-row" key={plugin.id}>
              <div className="ai-panel-row-main">
                <p className="ai-panel-row-title">
                  {plugin.name}{' '}
                  <span className="ai-panel-pill">{plugin.enabled ? '已启用' : '已停用'}</span>
                </p>
                <p className="ai-panel-row-meta">
                  {plugin.description}
                </p>
                <p className="ai-panel-row-sub">
                  {plugin.toolNames.length} 个工具 · {plugin.permissions.length} 项权限 · v
                  {plugin.version}
                </p>
              </div>
              {isAdmin && (
                <button
                  className="ai-panel-action"
                  disabled={busyId === plugin.id}
                  onClick={() => void toggle(plugin)}
                  type="button"
                >
                  {busyId === plugin.id ? '处理中…' : plugin.enabled ? '停用' : '启用'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function AiUtilityPanels({
  csrfToken,
  canWrite,
  isAdmin,
}: {
  csrfToken: string;
  canWrite: boolean;
  isAdmin: boolean;
}) {
  const [panel, setPanel] = useState<PanelId | null>(null);
  const [mounted, setMounted] = useState(false);
  const [urlSynced, setUrlSynced] = useState(false);

  useEffect(() => {
    const requested = new URL(window.location.href).searchParams.get('panel');
    if (
      requested === 'drafts' ||
      requested === 'approvals' ||
      requested === 'plugins' ||
      requested === 'providers'
    ) {
      setPanel(requested);
    }
    setUrlSynced(true);
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!urlSynced) return;
    const url = new URL(window.location.href);
    if (panel) url.searchParams.set('panel', panel);
    else url.searchParams.delete('panel');
    window.history.replaceState(window.history.state, '', url);
  }, [panel, urlSynced]);

  useEffect(() => {
    if (!panel) return;
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') setPanel(null);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [panel]);

  const active = PANELS.find((item) => item.id === panel);
  const overlay =
    mounted && panel
      ? createPortal(
          <>
            <button
              aria-label="关闭管理面板"
              className="ai-panel-scrim"
              onClick={() => setPanel(null)}
              type="button"
            />
            <aside
              aria-label={`${active?.title ?? ''}面板`}
              aria-modal="true"
              className="ai-utility-panel"
              role="dialog"
            >
              <header className="ai-utility-panel-head">
                <h2>{active?.title}</h2>
                <button
                  aria-label="关闭面板"
                  className="ai-panel-icon-button"
                  onClick={() => setPanel(null)}
                  type="button"
                >
                  <X aria-hidden="true" size={16} />
                </button>
              </header>
              <div className="ai-utility-panel-body">
                {panel === 'drafts' && <DraftsPanel canWrite={canWrite} csrfToken={csrfToken} />}
                {panel === 'approvals' && <ApprovalsPanel csrfToken={csrfToken} />}
                {panel === 'plugins' && <PluginsPanel csrfToken={csrfToken} isAdmin={isAdmin} />}
                {panel === 'providers' && <AiProvidersPanel csrfToken={csrfToken} isAdmin={isAdmin} />}
              </div>
            </aside>
          </>,
          document.body,
        )
      : null;

  return (
    <div className="ai-utility-dock">
      <div aria-label="模型配置" className="ai-utility-buttons" role="toolbar">
        {TOOLBAR_PANELS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              aria-label={item.label}
              aria-pressed={panel === item.id}
              className={`ai-utility-button${panel === item.id ? ' is-active' : ''}`}
              key={item.id}
              onClick={() => setPanel(panel === item.id ? null : item.id)}
              title={item.title}
              type="button"
            >
              <Icon aria-hidden="true" size={14} />
              <span className="ai-utility-button-label">{item.label}</span>
            </button>
          );
        })}
      </div>
      {overlay}
    </div>
  );
}
