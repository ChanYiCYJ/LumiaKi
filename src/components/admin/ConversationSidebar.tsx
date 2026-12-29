import { MoreHorizontal, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError, apiJson } from '@/lib/sse-client';
import AdminModal from './AdminModal';
import { AI_EVENTS } from './ai/ai-events';

interface ConversationView {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

function messageOf(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error) return error.message;
  return '操作失败，请稍后重试';
}

function activeConversationFromUrl(): string | null {
  return new URL(window.location.href).searchParams.get('conversation');
}

function closeMobileSidebar(): void {
  if (!window.matchMedia('(max-width: 1023px)').matches) return;
  document
    .querySelector<HTMLButtonElement>('#admin-sidebar [data-sidebar-close]')
    ?.click();
}

/**
 * Conversation history list shared by the full-page AI workspace, the global
 * dock card and the admin sidebar. It emits window events consumed by AiChat.
 */
export default function ConversationSidebar({
  csrfToken,
  onNavigate,
  onClose,
}: {
  csrfToken: string;
  onNavigate?: () => void;
  onClose?: () => void;
}) {
  const [conversations, setConversations] = useState<ConversationView[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchQueryRef = useRef('');
  const [booted, setBooted] = useState(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const renameBusyRef = useRef(false);
  const [deleteTarget, setDeleteTarget] = useState<ConversationView | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (query = searchQueryRef.current) => {
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      const suffix = params.size > 0 ? `?${params.toString()}` : '';
      const data = await apiJson<{ conversations: ConversationView[] }>(
        `/api/conversations${suffix}`,
      );
      setConversations(data.conversations);
    } catch {
      // Sidebar refresh is non-fatal; explicit actions report their own errors.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setActiveId(activeConversationFromUrl());
    void refresh().finally(() => {
      if (!cancelled) setBooted(true);
    });

    const onConversationsChanged = () => {
      void refresh();
    };
    const onActiveChanged = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string | null }>).detail?.id ?? null;
      setActiveId(id);
      void refresh();
    };
    const onDeleted = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (id) setConversations((current) => current.filter((item) => item.id !== id));
    };
    const onStreaming = (event: Event) => {
      setStreaming(Boolean((event as CustomEvent<{ streaming?: boolean }>).detail?.streaming));
    };
    const onPopState = () => setActiveId(activeConversationFromUrl());

    window.addEventListener(AI_EVENTS.conversationsChanged, onConversationsChanged);
    window.addEventListener(AI_EVENTS.conversationChanged, onActiveChanged);
    window.addEventListener(AI_EVENTS.conversationDeleted, onDeleted);
    window.addEventListener(AI_EVENTS.streaming, onStreaming);
    window.addEventListener('popstate', onPopState);
    return () => {
      cancelled = true;
      window.removeEventListener(AI_EVENTS.conversationsChanged, onConversationsChanged);
      window.removeEventListener(AI_EVENTS.conversationChanged, onActiveChanged);
      window.removeEventListener(AI_EVENTS.conversationDeleted, onDeleted);
      window.removeEventListener(AI_EVENTS.streaming, onStreaming);
      window.removeEventListener('popstate', onPopState);
    };
  }, [refresh]);

  useEffect(() => {
    searchQueryRef.current = searchQuery;
    if (!booted) return;
    const timer = window.setTimeout(() => {
      void refresh(searchQuery);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [booted, refresh, searchQuery]);

  useEffect(() => {
    if (!searchOpen) return;
    const timer = window.setTimeout(() => searchInputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [searchOpen]);

  useEffect(() => {
    if (!menuId) return;
    function close(event: PointerEvent) {
      if (event.target instanceof Element && event.target.closest('[data-cs-menu]')) return;
      setMenuId(null);
    }
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menuId]);

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return;
      if (menuId) setMenuId(null);
      if (renamingId) setRenamingId(null);
      if (searchOpen) {
        setSearchOpen(false);
        setSearchQuery('');
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [menuId, renamingId, searchOpen]);

  const startNew = useCallback(() => {
    if (streaming) return;
    setMenuId(null);
    setSearchQuery('');
    setSearchOpen(false);
    setActiveId(null);
    window.dispatchEvent(new CustomEvent(AI_EVENTS.newConversation));
    onNavigate?.();
    closeMobileSidebar();
  }, [onNavigate, streaming]);

  const selectConversation = useCallback(
    (id: string) => {
      if (streaming) return;
      setMenuId(null);
      if (searchQueryRef.current) setSearchQuery('');
      setSearchOpen(false);
      setActiveId(id);
      window.dispatchEvent(
        new CustomEvent(AI_EVENTS.selectConversation, { detail: { id } }),
      );
      onNavigate?.();
      closeMobileSidebar();
    },
    [onNavigate, streaming],
  );

  const beginRename = useCallback((conversation: ConversationView) => {
    if (streaming) return;
    setMenuId(null);
    setRenamingId(conversation.id);
    setRenameDraft(conversation.title);
  }, [streaming]);

  const commitRename = useCallback(
    async (id: string, rawTitle: string) => {
      if (renameBusyRef.current) return;
      const title = rawTitle.trim();
      if (!title) {
        setRenamingId(null);
        return;
      }
      renameBusyRef.current = true;
      setRenamingId(null);
      setError(null);
      try {
        const data = await apiJson<{ conversation: ConversationView }>(
          `/api/conversations/${encodeURIComponent(id)}`,
          {
            method: 'PATCH',
            csrfToken,
            body: JSON.stringify({ title }),
          },
        );
        const updated = data.conversation;
        setConversations((current) =>
          current
            .map((conversation) =>
              conversation.id === id ? { ...conversation, ...updated } : conversation,
            )
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
        );
        window.dispatchEvent(new CustomEvent(AI_EVENTS.conversationChanged, { detail: { id: activeId } }));
      } catch (caught) {
        setError(messageOf(caught));
      } finally {
        renameBusyRef.current = false;
      }
    },
    [activeId, csrfToken],
  );

  const requestDelete = useCallback((conversation: ConversationView) => {
    if (streaming) return;
    setMenuId(null);
    setDeleteTarget(conversation);
  }, [streaming]);

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget || deleteBusy) return;
    setDeleteBusy(true);
    setError(null);
    try {
      await apiJson(`/api/conversations/${encodeURIComponent(deleteTarget.id)}`, {
        method: 'DELETE',
        csrfToken,
      });
      setConversations((current) => current.filter((item) => item.id !== deleteTarget.id));
      if (deleteTarget.id === activeId) {
        setActiveId(null);
        window.dispatchEvent(
          new CustomEvent(AI_EVENTS.conversationDeleted, {
            detail: { id: deleteTarget.id },
          }),
        );
      }
      setDeleteTarget(null);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setDeleteBusy(false);
    }
  }, [activeId, csrfToken, deleteBusy, deleteTarget]);

  return (
    <div className="admin-conversation-history">
      <div className="admin-conversation-history-head">
        <div className="admin-conversation-history-label">
          <span>对话</span>
          <span className="admin-conversation-history-count">{conversations.length}</span>
        </div>
        <div className="admin-conversation-history-actions">
          <button
            aria-expanded={searchOpen}
            aria-label="搜索对话"
            className="admin-conversation-add admin-conversation-search-toggle"
            onClick={() => {
              if (searchOpen) {
                setSearchOpen(false);
                setSearchQuery('');
              } else {
                setSearchOpen(true);
              }
            }}
            title="搜索对话"
            type="button"
          >
            <Search aria-hidden="true" size={14} />
          </button>
          <button
            aria-label="新建对话"
            className="admin-conversation-add"
            disabled={streaming}
            onClick={startNew}
            title="新建对话"
            type="button"
          >
            <Plus aria-hidden="true" size={15} />
          </button>
          {onClose && (
            <button
              aria-label="收起对话历史"
              className="admin-conversation-add admin-conversation-close"
              onClick={onClose}
              title="收起对话历史"
              type="button"
            >
              <X aria-hidden="true" size={14} />
            </button>
          )}
        </div>
      </div>
      {searchOpen && (
        <div className="admin-conversation-search-row">
          <label className="ai-history-search">
            <Search aria-hidden="true" size={13} />
            <input
              aria-label="搜索对话历史"
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="搜索对话"
              ref={searchInputRef}
              type="search"
              value={searchQuery}
            />
            {searchQuery && (
              <button
                aria-label="清空搜索"
                className="ai-history-search-clear"
                onClick={() => setSearchQuery('')}
                type="button"
              >
                <X aria-hidden="true" size={12} />
              </button>
            )}
          </label>
          <button
            aria-label="收起搜索"
            className="admin-conversation-search-close"
            onClick={() => {
              setSearchOpen(false);
              setSearchQuery('');
            }}
            title="收起搜索"
            type="button"
          >
            <X aria-hidden="true" size={12} />
          </button>
        </div>
      )}
      {error && (
        <p className="admin-conversation-error" role="alert">
          {error}
        </p>
      )}
      <div className="ai-history-scroll">
        {conversations.length === 0 ? (
          <div className="ai-history-empty">
            <p>{searchQuery ? '没有匹配的对话' : '还没有对话'}</p>
            {searchQuery && (
              <button onClick={() => setSearchQuery('')} type="button">
                清空搜索
              </button>
            )}
          </div>
        ) : (
          <ul className="ai-history-list">
            {conversations.map((conversation) => {
              const active = conversation.id === activeId;
              const editing = renamingId === conversation.id;
              const menuOpen = menuId === conversation.id;
              return (
                <li
                  className={`ai-history-item${active ? ' is-active' : ''}${
                    menuOpen ? ' is-menu-open' : ''
                  }`}
                  key={conversation.id}
                >
                  {editing ? (
                    <input
                      aria-label="重命名对话"
                      autoFocus
                      className="ai-history-rename"
                      onBlur={(event) => void commitRename(conversation.id, event.target.value)}
                      onChange={(event) => setRenameDraft(event.target.value)}
                      onFocus={(event) => event.currentTarget.select()}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          void commitRename(conversation.id, event.currentTarget.value);
                        }
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          setRenamingId(null);
                        }
                      }}
                      value={renameDraft}
                    />
                  ) : (
                    <button
                      className="ai-history-main"
                      disabled={streaming}
                      onClick={() => selectConversation(conversation.id)}
                      title={conversation.title}
                      type="button"
                    >
                      <span className="ai-history-title">{conversation.title}</span>
                    </button>
                  )}
                  {!editing && (
                    <div className="ai-history-menu-wrap" data-cs-menu>
                      <button
                        aria-expanded={menuOpen}
                        aria-haspopup="menu"
                        aria-label={`对话操作：${conversation.title}`}
                        className="ai-history-more"
                        disabled={streaming}
                        onClick={() => setMenuId(menuOpen ? null : conversation.id)}
                        type="button"
                      >
                        <MoreHorizontal aria-hidden="true" size={15} />
                      </button>
                      {menuOpen && (
                        <div className="ai-history-menu" role="menu">
                          <button
                            onClick={() => beginRename(conversation)}
                            role="menuitem"
                            type="button"
                          >
                            <Pencil aria-hidden="true" size={13} />
                            重命名
                          </button>
                          <button
                            className="is-danger"
                            onClick={() => requestDelete(conversation)}
                            role="menuitem"
                            type="button"
                          >
                            <Trash2 aria-hidden="true" size={13} />
                            删除
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <AdminModal
        description={
          deleteTarget
            ? `「${deleteTarget.title}」的消息和执行记录会一并删除，操作无法恢复。`
            : undefined
        }
        footer={
          <>
            <button
              className="admin-btn"
              disabled={deleteBusy}
              onClick={() => setDeleteTarget(null)}
              type="button"
            >
              取消
            </button>
            <button
              className="admin-btn admin-btn--danger"
              disabled={deleteBusy}
              onClick={() => void confirmDelete()}
              type="button"
            >
              {deleteBusy ? '正在删除…' : '删除对话'}
            </button>
          </>
        }
        onClose={() => {
          if (!deleteBusy) setDeleteTarget(null);
        }}
        open={Boolean(deleteTarget)}
        size="sm"
        title="删除这个对话？"
        tone="danger"
      >
        <p className="ai-delete-note">仅删除当前账号下的这段对话，不会影响博客文章或媒体文件。</p>
      </AdminModal>
    </div>
  );
}
