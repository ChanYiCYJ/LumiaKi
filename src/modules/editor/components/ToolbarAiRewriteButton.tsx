import {
  ActionButton,
  TooltipContent,
  TooltipRoot,
  TooltipTrigger,
} from '@haklex/rich-editor-ui';
import { AGENT_PIN_SELECTION_COMMAND } from '@haklex/rich-ext-ai-agent';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { Sparkles } from 'lucide-react';
import { useCallback } from 'react';
import { useEditorAi } from './EditorAiContext';

export const AI_REWRITE_PROMPT =
  'Rewrite the selected content to improve clarity, flow and precision while preserving its meaning and facts. Keep useful inline formatting and links. Stage the edit with the document tools for my review; do not claim it is applied until I accept it.';

/**
 * Selection-aware quick action. It pins the current selection into Haklex's
 * agent store and starts the real agent loop, so the model receives the exact
 * selection context and every edit arrives as a Diff Review batch.
 */
export function ToolbarAiRewriteButton() {
  const [editor] = useLexicalComposerContext();
  const ai = useEditorAi();

  const handleClick = useCallback(() => {
    if (!ai.providerAvailable || ai.isRunning) return;
    editor.dispatchCommand(AGENT_PIN_SELECTION_COMMAND, undefined);
    void ai.runQuickPrompt(AI_REWRITE_PROMPT).catch((error: unknown) => {
      console.error('[editor] AI rewrite quick action failed', error);
    });
  }, [ai, editor]);

  return (
    <TooltipRoot>
      <TooltipTrigger
        data-tooltip="AI Rewrite"
        render={
          <ActionButton
            disabled={!ai.providerAvailable || ai.isRunning}
            onMouseDown={(event) => event.preventDefault()}
            onClick={handleClick}
            size="md"
            type="button"
          />
        }
      >
        <Sparkles />
        AI Rewrite
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {ai.providerAvailable
          ? '用 AI 重写选区，并在 Diff Review 中审核'
          : '请先在模型 Provider 页面配置可用模型'}
      </TooltipContent>
    </TooltipRoot>
  );
}
