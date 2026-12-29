import { ToolbarPlugin } from '@haklex/rich-plugin-toolbar';
import {
  TooltipContent,
  TooltipRoot,
  TooltipTrigger,
} from '@haklex/rich-editor-ui';
import { useEditorAi } from './EditorAiContext';
import { EditorMediaButton } from './EditorMediaButton';

interface EditorToolbarProps {
  csrfToken: string;
  canWrite?: boolean;
}

/**
 * Haklex owns the formatting controls; Lumiaki adds the unified media-library
 * entry and embeds the admin AI entry at the end of the same bar so article
 * media and AI stay part of the editor chrome.
 */
export function EditorToolbar({ csrfToken, canWrite = true }: EditorToolbarProps) {
  const ai = useEditorAi();
  const triggerLabel = ai.aiPanelOpen ? '收起 Pilot' : '打开 Pilot';

  return (
    <div className="editor-formatbar">
      <ToolbarPlugin />
      <div className="editor-formatbar-media">
        <EditorMediaButton canWrite={canWrite} csrfToken={csrfToken} />
      </div>
      <div className="editor-formatbar-ai">
        <TooltipRoot>
          <TooltipTrigger
            data-tooltip="Pilot"
            render={
              <button
                aria-controls="editor-ai-dock-card"
                aria-expanded={ai.aiPanelOpen}
                aria-label={triggerLabel}
                className={`editor-ai-inline-trigger${ai.aiPanelOpen ? ' is-active' : ''}${
                  ai.providerAvailable ? '' : ' is-unconfigured'
                }`}
                onClick={ai.toggleAiPanel}
                onMouseDown={(event) => event.preventDefault()}
                title={triggerLabel}
                type="button"
              />
            }
          >
            <span className="editor-ai-inline-label">Pilot</span>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {ai.providerAvailable
              ? ai.aiPanelOpen
                ? '收起当前文章的 Pilot'
                : '打开 Pilot，基于当前文章提问或修改'
              : '查看 Pilot 状态并配置模型 Provider'}
          </TooltipContent>
        </TooltipRoot>
      </div>
    </div>
  );
}
