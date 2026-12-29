import type { SerializedEditorState } from 'lexical';
import { useResolvedTheme } from '@/lib/use-resolved-theme';
import { BlogHaklexRenderer } from '../adapters/haklex-renderer-adapter';
import { isSerializedEditorState } from '../schema/editor-config';

interface EditorPreviewProps {
  value: unknown;
  theme?: 'light' | 'dark';
  initialTheme?: 'light' | 'dark';
  variant?: 'article' | 'note' | 'comment' | 'chat';
  lang?: string;
  className?: string;
}

/**
 * Read-only preview built on the public site's Haklex RichRenderer composition.
 * It accepts the serialized Lexical state persisted by the editor.
 */
export function EditorPreview({
  value,
  theme,
  initialTheme,
  variant = 'article',
  lang = 'zh-CN',
  className,
}: EditorPreviewProps) {
  const resolvedTheme = useResolvedTheme(initialTheme);
  const previewTheme = theme ?? resolvedTheme;
  if (!isSerializedEditorState(value)) {
    return (
      <div className="rounded-2xl border border-dashed border-zinc-300 bg-zinc-50 px-6 py-14 text-center text-sm text-zinc-500">
        当前文档还没有可预览的 Lexical 内容。
      </div>
    );
  }
  return (
    <BlogHaklexRenderer
      className={className}
      lang={lang}
      theme={previewTheme}
      value={value as SerializedEditorState}
      variant={variant}
    />
  );
}
