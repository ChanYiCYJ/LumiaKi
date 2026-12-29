import AdminModal from '@/components/admin/AdminModal';
import type { MediaAsset, MediaKind } from '@/lib/media';
import MediaBrowser from './MediaBrowser';

interface MediaPickerModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (assets: MediaAsset[]) => void;
  csrfToken: string;
  canWrite: boolean;
  accept?: MediaKind[];
  multiple?: boolean;
  initialSelectedIds?: string[];
  title?: string;
  confirmLabel?: string;
}

/**
 * Global media picker dialog. Reuses the shared media grid, search, filters
 * and upload queue; detail/edit stays on the admin media center page.
 */
export default function MediaPickerModal({
  open,
  onClose,
  onConfirm,
  csrfToken,
  canWrite,
  accept,
  multiple = false,
  initialSelectedIds,
  title = '选择素材',
  confirmLabel,
}: MediaPickerModalProps) {
  return (
    <AdminModal
      bodyClassName="media-picker-modal-body"
      onClose={onClose}
      open={open}
      size="xl"
      title={title}
    >
      {open ? (
        <MediaBrowser
          accept={accept}
          canWrite={canWrite}
          confirmLabel={confirmLabel}
          csrfToken={csrfToken}
          initialSelectedIds={initialSelectedIds}
          mode="pick"
          multiple={multiple}
          onCancel={onClose}
          onConfirm={onConfirm}
        />
      ) : null}
    </AdminModal>
  );
}
