import { useEffect, useId, useState } from 'react';
import { AdminIcon, type AdminIconName } from '@/components/admin/AdminIcon';
import { MEDIA_KIND_LABELS, mediaIdFromUrl, type MediaKind } from '@/lib/media';
import MediaPickerModal from './MediaPickerModal';

interface MediaFieldProps {
  value: string;
  onChange: (value: string) => void;
  csrfToken: string;
  canWrite: boolean;
  accept?: MediaKind[];
  disabled?: boolean;
  allowUrlInput?: boolean;
  variant?: 'default' | 'avatar' | 'compact';
  placeholder?: string;
  hint?: string;
  emptyLabel?: string;
  fallbackText?: string;
  pickerTitle?: string;
  ariaLabel?: string;
  /** Hide the remove button for required media fields (default true). */
  clearable?: boolean;
}

function kindFromUrl(url: string, accept?: MediaKind[]): MediaKind {
  const path = url.split(/[?#]/)[0]?.toLowerCase() ?? '';
  if (/\.(mp4|webm|m4v|ogv)$/.test(path)) return 'video';
  if (/\.(mp3|wav|ogg|oga|m4a|aac|flac)$/.test(path)) return 'audio';
  if (/\.(pdf|md|markdown)$/.test(path)) return 'document';
  if (/\.(png|jpe?g|webp|gif|avif|svg)$/.test(path)) return 'image';
  if (accept && accept.length === 1) return accept[0] ?? 'image';
  return 'image';
}

function iconForKind(kind: MediaKind): AdminIconName {
  if (kind === 'image') return 'image';
  if (kind === 'video') return 'video';
  if (kind === 'audio') return 'audio';
  return 'file-text';
}

/**
 * Reusable media form field: preview + library picker + optional URL input.
 * No bespoke upload logic lives here — uploading/choosing always goes through
 * the shared media picker and the unified media API.
 */
export default function MediaField({
  value,
  onChange,
  csrfToken,
  canWrite,
  accept,
  disabled = false,
  allowUrlInput = true,
  variant = 'default',
  placeholder,
  hint,
  emptyLabel = '尚未选择媒体',
  fallbackText = '?',
  pickerTitle,
  ariaLabel,
  clearable = true,
}: MediaFieldProps) {
  const [open, setOpen] = useState(false);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const inputId = useId();
  const preview = value.trim();
  const trimmedHint = hint?.trim();
  const kind = kindFromUrl(preview, accept);
  const showImage = preview.length > 0 && kind === 'image' && failedUrl !== preview;
  const initialId = preview ? mediaIdFromUrl(preview) : null;
  const pickerAccept: MediaKind[] = accept && accept.length > 0 ? accept : ['image'];

  useEffect(() => {
    setFailedUrl(null);
  }, [preview]);

  function handleConfirm(assets: { url: string }[]): void {
    const asset = assets[0];
    if (asset) {
      setFailedUrl(null);
      onChange(asset.url);
    }
    setOpen(false);
  }

  const picker = (
    <MediaPickerModal
      accept={pickerAccept}
      canWrite={canWrite}
      csrfToken={csrfToken}
      description={
        canWrite
          ? '从媒体库选择，或直接上传新图片；上传后会自动选中并填入当前字段。'
          : '浏览并选择媒体库中的已有素材。'
      }
      initialSelectedIds={initialId ? [initialId] : undefined}
      onClose={() => setOpen(false)}
      onConfirm={handleConfirm}
      open={open}
      title={
        pickerTitle ??
        `选择${pickerAccept.map((item) => MEDIA_KIND_LABELS[item]).join('/') || '媒体'}`
      }
    />
  );

  if (variant === 'avatar') {
    const busy = disabled;
    return (
      <div className="admin-avatar-field">
        <span aria-hidden="true" className="admin-avatar-preview">
          {showImage ? (
            <img alt="" onError={() => setFailedUrl(preview)} referrerPolicy="no-referrer" src={preview} />
          ) : (
            fallbackText
          )}
        </span>
        <div className="admin-avatar-controls">
          <div className="admin-avatar-actions">
            <button
              className="admin-btn admin-btn--sm"
              disabled={busy}
              onClick={() => setOpen(true)}
              type="button"
            >
              <AdminIcon name="image" size={13} />
              选择图片
            </button>
            {preview && clearable ? (
              <button
                className="admin-btn admin-btn--ghost admin-btn--sm"
                disabled={busy}
                onClick={() => {
                  setFailedUrl(null);
                  onChange('');
                }}
                type="button"
              >
                清除头像
              </button>
            ) : null}
          </div>
          <label className="admin-field-label" htmlFor={inputId}>
            头像地址（可选）
          </label>
          <input
            className="admin-input"
            disabled={busy}
            id={inputId}
            maxLength={500}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder ?? '留空使用姓名首字母，或 /api/media/… 地址'}
            spellCheck={false}
            type="text"
            value={value}
          />
          <p className="admin-field-hint">
            {trimmedHint ||
              (canWrite
                ? '可从媒体库选择或上传新图片（自动归入媒体库），也可填写站内路径 / http(s) 图片地址。'
                : '可填写站内路径或 http(s) 图片地址，或请管理员协助设置。')}
          </p>
        </div>
        {picker}
      </div>
    );
  }

  if (variant === 'compact') {
    return (
      <div className={`media-field media-field--compact${disabled ? ' is-disabled' : ''}`}>
        <span className="media-field__compact-preview">
          {showImage ? (
            <img
              alt=""
              onError={() => setFailedUrl(preview)}
              referrerPolicy="no-referrer"
              src={preview}
            />
          ) : (
            <AdminIcon name={iconForKind(kind)} size={14} />
          )}
        </span>
        <input
          aria-label={ariaLabel ?? '媒体地址'}
          className="admin-input"
          disabled={disabled}
          maxLength={2000}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder ?? '/api/media/… 或 https://…'}
          spellCheck={false}
          type="text"
          value={value}
        />
        <button
          aria-label={preview ? '从媒体库更换' : '从媒体库选择'}
          className="admin-btn admin-btn--sm media-field__compact-btn"
          disabled={disabled}
          onClick={() => setOpen(true)}
          title="从媒体库选择"
          type="button"
        >
          <AdminIcon name="image" size={13} />
        </button>
        {preview && clearable ? (
          <button
            aria-label="移除媒体"
            className="admin-icon-btn media-field__compact-clear"
            disabled={disabled}
            onClick={() => {
              setFailedUrl(null);
              onChange('');
            }}
            title="移除"
            type="button"
          >
            <AdminIcon name="x" size={13} />
          </button>
        ) : null}
        {picker}
      </div>
    );
  }

  return (
    <div className={`media-field${disabled ? ' is-disabled' : ''}`}>
      <span className="media-field__preview">
        {showImage ? (
          <img alt="" onError={() => setFailedUrl(preview)} src={preview} />
        ) : preview ? (
          <span className="media-field__fallback">
            <AdminIcon name={iconForKind(kind)} size={20} />
            <span>{kindFromUrl(preview, accept) === 'document' ? '文件' : MEDIA_KIND_LABELS[kind]}</span>
          </span>
        ) : (
          <span className="media-field__fallback media-field__fallback--empty">
            <AdminIcon name={iconForKind(pickerAccept[0] ?? 'image')} size={20} />
          </span>
        )}
      </span>
      <div className="media-field__body">
        <div className="media-field__actions">
          <button
            className="admin-btn admin-btn--sm"
            disabled={disabled}
            onClick={() => setOpen(true)}
            type="button"
          >
            <AdminIcon name="image" size={13} />
            从媒体库选择
          </button>
          {preview && clearable ? (
            <button
              className="admin-btn admin-btn--ghost admin-btn--sm"
              disabled={disabled}
              onClick={() => {
                setFailedUrl(null);
                onChange('');
              }}
              type="button"
            >
              移除
            </button>
          ) : null}
          {preview && failedUrl === preview ? (
            <span className="media-field__error">预览加载失败</span>
          ) : null}
        </div>
        {allowUrlInput ? (
          <input
            aria-label={ariaLabel ?? '媒体地址'}
            className="admin-input"
            disabled={disabled}
            maxLength={2000}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder ?? '/api/media/…/content 或 https://…'}
            spellCheck={false}
            type="text"
            value={value}
          />
        ) : null}
        <p className="admin-field-hint">
          {trimmedHint ||
            (preview
              ? '已选择媒体；可重新从媒体库选择或替换地址。'
              : canWrite
                ? `${emptyLabel}。可打开媒体库搜索、上传或复用已有素材。`
                : `${emptyLabel}。`)}
        </p>
      </div>
      {picker}
    </div>
  );
}
