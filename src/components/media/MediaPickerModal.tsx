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
  description?: string;
  confirmLabel?: string;
}

/**
 * Global media picker dialog. Reuses the same browser surface as the admin
 * media center, so search, filters, upload, preview and metadata editing are
 * identical everywhere the library is opened.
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
  title = '从媒体库选择素材',
  description = '搜索或按分类、类型筛选已有素材，也可以直接上传新文件；再次打开时始终显示最新媒体库。',
  confirmLabel,
}: MediaPickerModalProps) {
  return (
    <AdminModal
      bodyClassName="media-picker-modal-body"
      description={description}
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
