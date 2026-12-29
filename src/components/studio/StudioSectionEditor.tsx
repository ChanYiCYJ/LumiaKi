import { $convertFromMarkdownString } from '@lexical/markdown';
import { EditorSurfacePlugins } from '@haklex/rich-editor';
import { ALL_TRANSFORMERS } from '@haklex/rich-editor/plugins';
import { BlockHandlePlugin } from '@haklex/rich-plugin-block-handle';
import { FloatingToolbarPlugin } from '@haklex/rich-plugin-floating-toolbar';
import { ImageEditModalPlugin } from '@haklex/rich-plugin-image-editor';
import { FloatingLinkEditorPlugin } from '@haklex/rich-plugin-link-edit';
import { LiteXmlPastePlugin } from '@haklex/rich-plugin-litexml-paste';
import { MentionMenuPlugin } from '@haklex/rich-plugin-mention';
import { ToolbarPlugin } from '@haklex/rich-plugin-toolbar';
import {
  TableCellResizerPlugin,
  TableRowColumnHandlesPlugin,
} from '@haklex/rich-plugin-table';
import { $getRoot, type LexicalEditor, type SerializedEditorState } from 'lexical';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useResolvedTheme } from '@/lib/use-resolved-theme';
import { prepareClientMedia, uploadMediaAsset } from '@/lib/media-client';
import { BlogHaklexEditor } from '@/modules/editor/adapters/haklex-editor-adapter';
import {
  lexicalToLitexmlBrowser,
  litexmlToLexicalBrowser,
} from '@/modules/editor/adapters/browser-document-codec';
import { EditorMediaButton } from '@/modules/editor/components/EditorMediaButton';
import { EditorPreview } from '@/modules/editor/components/EditorPreview';
import { EditorSlashMenu } from '@/modules/editor/components/EditorSlashMenu';
import { EDITOR_CONTENT_VARIANT, EDITOR_LANGUAGE } from '@/modules/editor/schema/editor-config';

interface StudioSectionEditorProps {
  title: string;
  initialLitexml: string;
  csrfToken: string;
  onCancel: () => void;
  onSave: (litexml: string) => Promise<void>;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : '操作失败';
}

export default function StudioSectionEditor({
  title,
  initialLitexml,
  csrfToken,
  onCancel,
  onSave,
}: StudioSectionEditorProps) {
  const [state, setState] = useState<SerializedEditorState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [markdown, setMarkdown] = useState('');
  const [markdownOpen, setMarkdownOpen] = useState(false);
  const editorRef = useRef<LexicalEditor | null>(null);
  const resolvedTheme = useResolvedTheme();

  useEffect(() => {
    try {
      const lexical = litexmlToLexicalBrowser(initialLitexml);
      setState(lexical as SerializedEditorState);
      setLoadError(null);
    } catch (caught) {
      setLoadError(messageOf(caught));
    }
  }, [initialLitexml]);

  const uploadMedia = useCallback(
    async (file: File): Promise<{ src: string; altText?: string }> => {
      try {
        const prepared = await prepareClientMedia(file);
        const { media } = await uploadMediaAsset(file, {
          csrfToken,
          altText: file.name,
          ...(prepared.thumbnail ? { thumbnail: prepared.thumbnail } : {}),
          ...(prepared.width && prepared.height
            ? { width: prepared.width, height: prepared.height }
            : {}),
        });
        return { src: media.url, altText: media.altText ?? file.name };
      } catch (caught) {
        throw new Error(
          caught instanceof Error ? caught.message : '媒体上传失败，请稍后重试',
        );
      }
    },
    [csrfToken],
  );

  const importMarkdown = () => {
    const editor = editorRef.current;
    const text = markdown.trim();
    if (!editor || !text) return;
    editor.update(() => {
      const root = $getRoot();
      root.clear();
      $convertFromMarkdownString(text, ALL_TRANSFORMERS);
    });
    setMarkdown('');
    setMarkdownOpen(false);
    setError(null);
  };

  const save = async () => {
    const editor = editorRef.current;
    const current = (editor?.getEditorState().toJSON() ?? state) as SerializedEditorState | null;
    if (!current) return;
    setBusy(true);
    setError(null);
    try {
      const litexml = lexicalToLitexmlBrowser(current);
      await onSave(litexml);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };

  const renderValue = useMemo(() => state, [state]);

  return (
    <div className="studio-overlay" role="dialog" aria-modal="true" aria-label={`编辑内容：${title}`}>
      <div className="studio-editor-modal">
        <header className="studio-editor-topbar">
          <div>
            <p className="studio-kicker">Haklex Editor</p>
            <h2>{title}</h2>
          </div>
          <div className="studio-editor-actions">
            <button
              className="studio-btn"
              disabled={!state}
              onClick={() => setPreview((value) => !value)}
              type="button"
            >
              {preview ? '返回编辑' : '预览'}
            </button>
            <button
              className="studio-btn"
              disabled={!state}
              onClick={() => setMarkdownOpen((value) => !value)}
              type="button"
            >
              Markdown 导入
            </button>
            <button className="studio-btn" disabled={busy} onClick={onCancel} type="button">
              取消
            </button>
            <button
              className="studio-btn studio-btn-primary"
              disabled={busy || !state}
              onClick={() => void save()}
              type="button"
            >
              {busy ? '保存中…' : '保存草稿'}
            </button>
          </div>
        </header>

        {markdownOpen && (
          <div className="studio-markdown-panel">
            <label htmlFor="studio-markdown-input">粘贴 Markdown，导入后转为可编辑内容。</label>
            <textarea
              id="studio-markdown-input"
              onChange={(event) => setMarkdown(event.target.value)}
              placeholder={'## 标题\n\n这是一个段落。\n\n- 列表项\n- 另一项\n\n```ts\nconst hello = "world";\n```'}
              rows={6}
              value={markdown}
            />
            <div>
              <button
                className="studio-btn studio-btn-primary"
                disabled={!markdown.trim() || !editorRef.current}
                onClick={importMarkdown}
                type="button"
              >
                导入到编辑器
              </button>
            </div>
          </div>
        )}

        {error && (
          <p className="studio-error" role="alert">
            {error}
          </p>
        )}
        {loadError && (
          <p className="studio-error" role="alert">
            内容加载失败：{loadError}
          </p>
        )}

        <div className="studio-editor-body">
          {state ? (
            preview ? (
              <div className="studio-editor-preview">
                <EditorPreview theme={resolvedTheme} value={renderValue} />
              </div>
            ) : (
              <div className={markdownOpen ? 'studio-editor-workspace wordmark-hidden' : 'studio-editor-workspace'}>
                <BlogHaklexEditor
                  className="rich-editor studio-rich-editor"
                  fileUpload={uploadMedia}
                  header={
                    <div className="editor-formatbar studio-editor-formatbar">
                      <ToolbarPlugin />
                      <div className="editor-formatbar-media">
                        <EditorMediaButton canWrite csrfToken={csrfToken} />
                      </div>
                    </div>
                  }
                  initialValue={state}
                  imageUpload={uploadMedia}
                  lang={EDITOR_LANGUAGE}
                  onChange={(value) => setState(value)}
                  onEditorReady={(editor) => {
                    editorRef.current = editor;
                  }}
                  placeholder="开始编写模块内容，或粘贴 Markdown…"
                  theme={resolvedTheme}
                  variant={EDITOR_CONTENT_VARIANT}
                  videoUpload={uploadMedia}
                >
                  <EditorSurfacePlugins>
                    <EditorSlashMenu canWrite csrfToken={csrfToken} />
                    <MentionMenuPlugin />
                    <BlockHandlePlugin />
                    <ImageEditModalPlugin />
                    <LiteXmlPastePlugin />
                    <FloatingToolbarPlugin />
                    <FloatingLinkEditorPlugin />
                    <TableRowColumnHandlesPlugin />
                    <TableCellResizerPlugin />
                  </EditorSurfacePlugins>
                </BlogHaklexEditor>
              </div>
            )
          ) : (
            <p className="studio-loading">正在加载 Haklex Editor…</p>
          )}
        </div>
      </div>
    </div>
  );
}
