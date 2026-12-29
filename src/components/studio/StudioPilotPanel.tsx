import { Plus } from 'lucide-react';
import AiChat from '@/components/admin/AiChat';
import { AI_EVENTS } from '@/components/admin/ai/ai-events';

/**
 * Studio-side Pilot tab. It is bound to the currently open page and the server
 * narrows tools to that page. The panel stays minimal: a compact title/new
 * conversation row, the chat stream and the composer.
 */
export default function StudioPilotPanel({
  csrfToken,
  pageId,
  pageTitle,
  onPageChanged,
}: {
  csrfToken: string;
  pageId: string;
  pageTitle: string;
  onPageChanged?: () => void;
}) {
  return (
    <div className="studio-pilot-panel">
      <div className="studio-pilot-context">
        <strong title={pageTitle}>{pageTitle}</strong>
        <button
          aria-label="新建对话"
          className="studio-pilot-new"
          onClick={() =>
            window.dispatchEvent(new CustomEvent(AI_EVENTS.newConversation))
          }
          title="新建对话"
          type="button"
        >
          <Plus aria-hidden="true" size={15} />
        </button>
      </div>
      <AiChat
        canWrite
        csrfToken={csrfToken}
        embedded
        emptyDescription=""
        emptyTitle=""
        hideToolbar
        hideUtilities
        isAdmin
        onToolResult={({ toolName, isError }) => {
          if (!isError && (toolName === 'update_current_page' || toolName === 'publish_current_page')) {
            onPageChanged?.();
          }
        }}
        scopePageId={pageId}
      />
    </div>
  );
}
