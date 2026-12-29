import '@haklex/rich-compose/style.css';
import '@haklex/rich-editor-ui/style.css';
import '@haklex/rich-ext-ai-agent/style.css';
import '@haklex/rich-agent-chat/style.css';
import '@haklex/rich-plugin-block-handle/style.css';
import '@haklex/rich-plugin-floating-toolbar/style.css';
import '@haklex/rich-plugin-image-editor/style.css';
import '@haklex/rich-plugin-link-edit/style.css';
import '@haklex/rich-plugin-mention/style.css';
import '@haklex/rich-plugin-slash-menu/style.css';
import '@haklex/rich-plugin-table/style.css';
import '@haklex/rich-plugin-toolbar/style.css';
import 'katex/dist/katex.min.css';
import type { SerializedEditorState } from 'lexical';

export const EDITOR_MODEL_PROVIDER_TYPE = 'openai-compatible' as const;
export const EDITOR_LANGUAGE = 'zh-CN';
export const EDITOR_CONTENT_VARIANT = 'article' as const;

/**
 * Minimal empty Lexical document. Used only when a draft has no saved state yet;
 * once saved, the server's Lexical JSON is the source of truth.
 */
export function createEmptyEditorState(): SerializedEditorState {
  return {
    root: {
      type: 'root',
      format: '',
      indent: 0,
      version: 1,
      direction: 'ltr',
      children: [
        {
          type: 'paragraph',
          format: '',
          indent: 0,
          version: 1,
          direction: 'ltr',
          textFormat: 0,
          textStyle: '',
          children: [
            {
              type: 'text',
              text: '',
              format: 0,
              detail: 0,
              mode: 'normal',
              style: '',
              version: 1,
            },
          ],
        },
      ],
    },
  } as unknown as SerializedEditorState;
}

export function isSerializedEditorState(value: unknown): value is SerializedEditorState {
  if (!value || typeof value !== 'object') return false;
  const root = (value as { root?: unknown }).root;
  if (!root || typeof root !== 'object') return false;
  const candidate = root as { type?: unknown; children?: unknown };
  return candidate.type === 'root' && Array.isArray(candidate.children);
}
