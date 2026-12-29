import { ToolbarPlugin } from '@haklex/rich-plugin-toolbar';

/**
 * Haklex owns all formatting controls. Document actions (preview/save/publish)
 * now live in the editor top bar so the toolbar stays purely for formatting.
 */
export function EditorToolbar() {
  return (
    <div className="editor-formatbar">
      <ToolbarPlugin />
    </div>
  );
}
