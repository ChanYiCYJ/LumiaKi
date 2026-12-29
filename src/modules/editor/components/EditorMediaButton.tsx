import { useActiveEditor } from '@haklex/rich-editor';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AdminIcon } from '@/components/admin/AdminIcon';
import MediaPickerModal from '@/components/media/MediaPickerModal';
import type { MediaAsset, MediaKind } from '@/lib/media';
import {
  captureEditorSelection,
  insertMediaAssets,
  type CapturedEditorSelection,
} from '../services/editor-media-insert';

export const EDITOR_MEDIA_KINDS: MediaKind[] = ['image', 'video', 'audio', 'document'];

export const EDITOR_MEDIA_PICKER_TITLE = '插入媒体素材';
export const EDITOR_MEDIA_PICKER_DESCRIPTION =
  '搜索、筛选或上传素材。选择多张图片会作为图集插入；视频、音频、文档按选择顺序插入到光标位置。';

interface EditorMediaButtonProps {
  csrfToken: string;
  canWrite: boolean;
  compact?: boolean;
}

/**
 * Global media-library entry for Haklex editors. The button sits inside the
 * editor header (ActiveEditorScope) so it can capture the caret, open the
 * shared MediaPickerModal and insert the chosen assets as native Haklex nodes.
 */
export function EditorMediaButton({
  csrfToken,
  canWrite,
  compact = false,
}: EditorMediaButtonProps) {
  const editor = useActiveEditor();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const selectionRef = useRef<CapturedEditorSelection | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2400);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const openPicker = useCallback(() => {
    if (!editor) return;
    selectionRef.current = captureEditorSelection(editor);
    setOpen(true);
  }, [editor]);

  const closePicker = useCallback(() => {
    setOpen(false);
    selectionRef.current = null;
  }, []);

  const handleConfirm = useCallback(
    (assets: MediaAsset[]) => {
      setOpen(false);
      const captured = selectionRef.current;
      selectionRef.current = null;
      if (!editor || assets.length === 0) return;
      insertMediaAssets(editor, assets, captured);
      setNotice(`已插入 ${assets.length} 项素材`);
    },
    [editor],
  );

  return (
    <>
      <button
        aria-label="从媒体库插入素材"
        className={`editor-media-trigger${compact ? ' is-compact' : ''}`}
        disabled={!editor}
        onClick={openPicker}
        onMouseDown={(event) => event.preventDefault()}
        title="从媒体库插入图片、视频、音频、图集或文件"
        type="button"
      >
        <AdminIcon name="image" size={14} />
        <span className="editor-media-trigger-label">{compact ? '媒体' : '媒体库'}</span>
      </button>
      <span aria-live="polite" className="editor-media-notice" role="status">
        {notice ?? ''}
      </span>
      <MediaPickerModal
        accept={EDITOR_MEDIA_KINDS}
        canWrite={canWrite}
        confirmLabel="插入所选素材"
        csrfToken={csrfToken}
        description={EDITOR_MEDIA_PICKER_DESCRIPTION}
        multiple
        onClose={closePicker}
        onConfirm={handleConfirm}
        open={open}
        title={EDITOR_MEDIA_PICKER_TITLE}
      />
    </>
  );
}
