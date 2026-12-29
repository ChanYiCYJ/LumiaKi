import { ToolbarPlugin } from '@haklex/rich-plugin-toolbar';
import { EditorMediaButton } from './EditorMediaButton';

interface EditorToolbarProps {
  csrfToken: string;
  canWrite?: boolean;
}

/**
 * Haklex owns the formatting controls; Lumiaki adds the unified media-library
 * entry at the end of the same bar. Pilot lives in the sidebar TAB instead of
 * duplicating an entry in the formatting toolbar.
 */
export function EditorToolbar({ csrfToken, canWrite = true }: EditorToolbarProps) {
  return (
    <div className="editor-formatbar">
      <ToolbarPlugin />
      <div className="editor-formatbar-media">
        <EditorMediaButton canWrite={canWrite} csrfToken={csrfToken} />
      </div>
    </div>
  );
}
