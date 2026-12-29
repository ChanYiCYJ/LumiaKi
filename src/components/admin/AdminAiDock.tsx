import { History, Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import AiChat from './AiChat';
import ConversationSidebar from './ConversationSidebar';
import { AI_EVENTS } from './ai/ai-events';
import '@/styles/admin-ai.css';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PANEL_IDS = new Set(['drafts', 'approvals', 'plugins', 'providers']);

/**
 * Global admin AI entry: a bottom-right pill (collapsed by default) that opens
 * the chat card with its conversation history. Deep links use ?conversation=
 * and the utility panels use ?panel=.
 */
export default function AdminAiDock({
  canWrite,
  csrfToken,
  isAdmin,
}: {
  canWrite: boolean;
  csrfToken: string;
  isAdmin: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);

  useEffect(() => {
    const params = new URL(window.location.href).searchParams;
    const requestedConversation = params.get('conversation');
    if (requestedConversation && UUID_PATTERN.test(requestedConversation)) {
      setActiveConversationId(requestedConversation);
      setOpen(true);
    }
    const requestedPanel = params.get('panel');
    if (requestedPanel && PANEL_IDS.has(requestedPanel)) {
      setOpen(true);
    }
  }, []);

  useEffect(() => {
    const onConversationChanged = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string | null }>).detail?.id ?? null;
      setActiveConversationId(typeof id === 'string' && UUID_PATTERN.test(id) ? id : null);
    };
    const onStreaming = (event: Event) => {
      setStreaming(Boolean((event as CustomEvent<{ streaming?: boolean }>).detail?.streaming));
    };
    window.addEventListener(AI_EVENTS.conversationChanged, onConversationChanged);
    window.addEventListener(AI_EVENTS.streaming, onStreaming);
    return () => {
      window.removeEventListener(AI_EVENTS.conversationChanged, onConversationChanged);
      window.removeEventListener(AI_EVENTS.streaming, onStreaming);
    };
  }, []);

  function closeDock() {
    setOpen(false);
    setHistoryOpen(false);
    const url = new URL(window.location.href);
    let changed = false;
    for (const key of ['panel', 'conversation']) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    }
    if (changed) {
      window.history.replaceState(window.history.state, '', url);
    }
  }

  function startNewConversation() {
    if (streaming) return;
    setHistoryOpen(false);
    window.dispatchEvent(new CustomEvent(AI_EVENTS.newConversation));
  }

  if (!csrfToken) return null;

  const toolbarActions = (
    <>
      <button
        aria-label="新建对话"
        className="ai-head-button"
        disabled={streaming}
        onClick={startNewConversation}
        title="新建对话"
        type="button"
      >
        <Plus aria-hidden="true" size={15} />
      </button>
      <button
        aria-controls="ai-dock-history-panel"
        aria-expanded={historyOpen}
        aria-label={historyOpen ? '收起对话历史' : '对话历史'}
        className="ai-head-button"
        onClick={() => setHistoryOpen((value) => !value)}
        title={historyOpen ? '收起对话历史' : '对话历史'}
        type="button"
      >
        <History aria-hidden="true" size={15} />
      </button>
    </>
  );

  return (
    <div className="ai-dock">
      {open && (
        <section aria-label="Pilot" className="ai-dock-card" id="admin-ai-dock-card">
          <div className="ai-dock-body">
            <div className="ai-dock-chat" hidden={historyOpen}>
              <AiChat
                canWrite={canWrite}
                csrfToken={csrfToken}
                embedded
                embeddedToolbarActions={toolbarActions}
                initialConversationId={activeConversationId ?? undefined}
                isAdmin={isAdmin}
              />
            </div>
            {historyOpen && (
              <div className="ai-dock-history" id="ai-dock-history-panel">
                <ConversationSidebar
                  csrfToken={csrfToken}
                  onClose={() => setHistoryOpen(false)}
                  onNavigate={() => setHistoryOpen(false)}
                />
              </div>
            )}
          </div>
        </section>
      )}
      <button
        aria-controls="admin-ai-dock-card"
        aria-expanded={open}
        aria-label={open ? '收起 Pilot' : '打开 Pilot'}
        className="ai-dock-pill"
        onClick={() => (open ? closeDock() : setOpen(true))}
        title={open ? '收起 Pilot' : '打开 Pilot'}
        type="button"
      >
        {open ? (
          <X aria-hidden="true" size={16} />
        ) : (
          <span aria-hidden="true" className="ai-dock-pill-logo-frame">
            <img
              alt=""
              className="ai-dock-pill-logo"
              draggable={false}
              height={22}
              src="/images/pilot-logo.png"
              width={22}
            />
          </span>
        )}
        <span className="ai-dock-pill-label">Pilot</span>
      </button>
    </div>
  );
}
