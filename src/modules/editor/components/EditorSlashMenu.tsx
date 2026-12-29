import { SlashMenuItem, SlashMenuPlugin } from '@haklex/rich-plugin-slash-menu';
import type { LexicalEditor } from 'lexical';
import { useCallback, useMemo, useRef, useState } from 'react';
import { AdminIcon } from '@/components/admin/AdminIcon';
import MediaPickerModal from '@/components/media/MediaPickerModal';
import type { MediaAsset } from '@/lib/media';
import {
  captureCurrentSelection,
  insertMediaAssets,
  type CapturedEditorSelection,
} from '../services/editor-media-insert';
import {
  EDITOR_MEDIA_KINDS,
  EDITOR_MEDIA_PICKER_DESCRIPTION,
  EDITOR_MEDIA_PICKER_TITLE,
} from './EditorMediaButton';

interface EditorSlashMenuProps {
  csrfToken: string;
  canWrite: boolean;
}

/**
 * Haklex's slash menu plus a searchable "媒体库" item. Selecting it opens the
 * same global MediaPickerModal and inserts at the caret left after the slash
 * trigger is removed.
 */
export function EditorSlashMenu({ csrfToken, canWrite }: EditorSlashMenuProps) {
  const [open, setOpen] = useState(false);
  const selectionRef = useRef<CapturedEditorSelection | null>(null);
  const editorRef = useRef<LexicalEditor | null>(null);

  const extraItems = useMemo<SlashMenuItem[]>(
    () => [
      new SlashMenuItem('媒体库', {
        description: '插入图片、视频、音频、图集或文件',
        icon: <AdminIcon name="image" size={16} />,
        keywords: ['media', 'library', 'image', 'video', 'audio', 'gallery', '图片', '视频', '音频', '图集', '素材'],
        section: '插入',
        onSelect: (editor: LexicalEditor) => {
          editorRef.current = editor;
          editor.update(() => {
            selectionRef.current = captureCurrentSelection();
          });
          setOpen(true);
        },
      }),
    ],
    [],
  );

  const closePicker = useCallback(() => {
    setOpen(false);
    selectionRef.current = null;
  }, []);

  const handleConfirm = useCallback((assets: MediaAsset[]) => {
    setOpen(false);
    const captured = selectionRef.current;
    const editor = editorRef.current;
    selectionRef.current = null;
    if (!editor || assets.length === 0) return;
    insertMediaAssets(editor, assets, captured);
  }, []);

  return (
    <>
      <SlashMenuPlugin extraItems={extraItems} />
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
