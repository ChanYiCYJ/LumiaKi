import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { AdminIcon } from '@/components/admin/AdminIcon';
import AdminModal from '@/components/admin/AdminModal';
import {
  MEDIA_KIND_LABELS,
  acceptForKinds,
  formatMediaDate,
  formatMediaSize,
  mediaFormattedDimensions,
  mediaFormatLabel,
  normalizeMediaCategory,
  type MediaAsset,
} from '@/lib/media';
import {
  clientMediaKind,
  deleteMediaAsset,
  prepareClientMedia,
  replaceMediaAsset,
  updateMediaDetails,
  type MediaMetadataPatch,
} from '@/lib/media-client';
import { ApiClientError } from '@/lib/sse-client';
import { MediaDetailPreview, kindLabel } from './MediaPreview';

export interface CategoryOption {
  value: string;
  label: string;
}

interface MediaDetailPanelProps {
  asset: MediaAsset;
  csrfToken: string;
  canWrite: boolean;
  categoryOptions: CategoryOption[];
  compact?: boolean;
  detailError?: string | null;
  onUpdated: (asset: MediaAsset, options?: { replaced?: boolean }) => void;
  onDeleted: (id: string) => void;
  onNotify?: (message: string, tone?: 'success' | 'error') => void;
  onCloseMobile?: () => void;
}

interface DeleteDialogState {
  asset: MediaAsset;
  force: boolean;
  busy: boolean;
  error: string | null;
}

/**
 * Right-hand detail column: preview, immutable facts, metadata editing,
 * replace-in-place and deletion.
 */
export default function MediaDetailPanel({
  asset,
  csrfToken,
  canWrite,
  categoryOptions,
  compact = false,
  detailError = null,
  onUpdated,
  onDeleted,
  onNotify,
  onCloseMobile,
}: MediaDetailPanelProps) {
  const [filename, setFilename] = useState(asset.filename);
  const [altText, setAltText] = useState(asset.altText ?? '');
  const [description, setDescription] = useState(asset.description ?? '');
  const [category, setCategory] = useState(asset.category);
  const [customCategory, setCustomCategory] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [replaceProgress, setReplaceProgress] = useState<number | null>(null);
  const [replaceError, setReplaceError] = useState<string | null>(null);
  const [deleteDialog, setDeleteDialog] = useState<DeleteDialogState | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceControllerRef = useRef<AbortController | null>(null);
  const filenameId = useId();
  const altId = useId();
  const descriptionId = useId();
  const categoryId = useId();
  const customCategoryId = useId();

  useEffect(() => {
    setFilename(asset.filename);
    setAltText(asset.altText ?? '');
    setDescription(asset.description ?? '');
    setCategory(asset.category);
    setCustomCategory(false);
    setSaveError(null);
    setReplaceError(null);
    setReplaceProgress(null);
  }, [asset.id, asset.updatedAt]);

  useEffect(() => {
    setCopied(false);
    setReplaceError(null);
    setReplaceProgress(null);
    return () => {
      replaceControllerRef.current?.abort();
      replaceControllerRef.current = null;
    };
  }, [asset.id]);

  const normalizedCategory = normalizeMediaCategory(category);
  const nextFilename = filename.trim();
  const nextAlt = altText.trim() ? altText.trim() : null;
  const nextDescription = description.trim() ? description.trim() : null;
  const dirty =
    nextFilename !== asset.filename ||
    nextAlt !== (asset.altText ?? null) ||
    nextDescription !== (asset.description ?? null) ||
    normalizedCategory !== asset.category;

  const knownCategory = categoryOptions.some((option) => option.value === category);
  const showCustomCategory = customCategory || !knownCategory;
  const dimensions = mediaFormattedDimensions(asset.width, asset.height);

  async function handleCopy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(asset.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
      onNotify?.('已复制素材 URL', 'success');
    } catch {
      onNotify?.('无法写入剪贴板，请手动选择 URL 复制。', 'error');
    }
  }

  async function handleSave(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!canWrite || saving || !dirty) return;
    if (!nextFilename) {
      setSaveError('文件名不能为空');
      return;
    }
    const patch: MediaMetadataPatch = {};
    if (nextFilename !== asset.filename) patch.filename = nextFilename;
    if (nextAlt !== (asset.altText ?? null)) patch.altText = nextAlt;
    if (nextDescription !== (asset.description ?? null)) patch.description = nextDescription;
    if (normalizedCategory !== asset.category) patch.category = normalizedCategory;
    setSaving(true);
    setSaveError(null);
    setSaveSuccess(null);
    try {
      const result = await updateMediaDetails(asset.id, patch, csrfToken);
      setSaveSuccess('已保存');
      onUpdated(result.media);
      onNotify?.(`已更新「${result.media.filename}」`, 'success');
    } catch (caught) {
      setSaveError(caught instanceof ApiClientError ? caught.message : '保存失败，请稍后重试。');
    } finally {
      setSaving(false);
    }
  }

  function triggerReplace(): void {
    if (!canWrite || replacing) return;
    setReplaceError(null);
    replaceInputRef.current?.click();
  }

  async function handleReplaceFile(file: File): Promise<void> {
    if (!canWrite || replacing) return;
    if (clientMediaKind(file) !== asset.kind) {
      setReplaceError(`替换文件需与原素材类型一致（${MEDIA_KIND_LABELS[asset.kind]}）。`);
      if (replaceInputRef.current) replaceInputRef.current.value = '';
      return;
    }
    const controller = new AbortController();
    replaceControllerRef.current = controller;
    setReplacing(true);
    setReplaceProgress(null);
    setReplaceError(null);
    try {
      const prepared = await prepareClientMedia(file);
      const result = await replaceMediaAsset(asset.id, file, {
        csrfToken,
        thumbnail: prepared.thumbnail,
        width: prepared.width,
        height: prepared.height,
        onProgress: (progress) => setReplaceProgress(progress.percent),
        signal: controller.signal,
      });
      onUpdated(result.media, { replaced: true });
      onNotify?.(`已替换「${result.media.filename}」`, 'success');
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === 'AbortError') {
        setReplaceError('已取消替换');
      } else {
        setReplaceError(caught instanceof ApiClientError ? caught.message : '替换失败，请稍后重试。');
      }
    } finally {
      replaceControllerRef.current = null;
      setReplacing(false);
      setReplaceProgress(null);
      if (replaceInputRef.current) replaceInputRef.current.value = '';
    }
  }

  function openDeleteDialog(): void {
    if (!canWrite) return;
    setDeleteDialog({ asset, force: false, busy: false, error: null });
  }

  async function confirmDelete(): Promise<void> {
    if (!deleteDialog || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteDialog((current) =>
      current ? { ...current, busy: true, error: null } : current,
    );
    try {
      await deleteMediaAsset(deleteDialog.asset.id, csrfToken, deleteDialog.force);
      setDeleteDialog(null);
      onDeleted(deleteDialog.asset.id);
      onNotify?.(`已删除「${deleteDialog.asset.filename}」`, 'success');
    } catch (caught) {
      if (caught instanceof ApiClientError && caught.code === 'MEDIA_IN_USE') {
        setDeleteDialog((current) =>
          current
            ? {
                ...current,
                busy: false,
                force: true,
                error: '该媒体仍被内容使用，确认后可强制删除。',
              }
            : current,
        );
      } else {
        setDeleteDialog((current) =>
          current
            ? {
                ...current,
                busy: false,
                error: caught instanceof ApiClientError ? caught.message : '删除失败，请稍后重试。',
              }
            : current,
        );
      }
    } finally {
      setDeleteBusy(false);
      setDeleteDialog((current) => (current ? { ...current, busy: false } : current));
    }
  }

  const editForm = (
    <form className="media-detail-form" onSubmit={(event) => void handleSave(event)}>
      <div className="media-detail-field">
        <label className="admin-field-label" htmlFor={filenameId}>
          显示文件名
        </label>
        <input
          className="admin-input"
          id={filenameId}
          maxLength={200}
          onChange={(event) => {
            setFilename(event.target.value);
            setSaveSuccess(null);
          }}
          spellCheck={false}
          type="text"
          value={filename}
        />
      </div>
      <div className="media-detail-field">
        <label className="admin-field-label" htmlFor={altId}>
          替代文本（Alt）
        </label>
        <input
          className="admin-input"
          id={altId}
          maxLength={500}
          onChange={(event) => {
            setAltText(event.target.value);
            setSaveSuccess(null);
          }}
          placeholder="描述图片/视频内容，供无障碍与搜索使用"
          type="text"
          value={altText}
        />
      </div>
      <div className="media-detail-field">
        <label className="admin-field-label" htmlFor={descriptionId}>
          描述
        </label>
        <textarea
          className="admin-input media-detail-textarea"
          id={descriptionId}
          maxLength={2000}
          onChange={(event) => {
            setDescription(event.target.value);
            setSaveSuccess(null);
          }}
          placeholder="补充素材来源、使用说明或授权信息（可选）"
          rows={3}
          value={description}
        />
      </div>
      <div className="media-detail-field-row">
        <div className="media-detail-field">
          <label className="admin-field-label" htmlFor={categoryId}>
            分类
          </label>
          <select
            className="admin-input"
            id={categoryId}
            onChange={(event) => {
              const value = event.target.value;
              setSaveSuccess(null);
              if (value === '__custom__') {
                setCustomCategory(true);
              } else {
                setCustomCategory(false);
                setCategory(value);
              }
            }}
            value={showCustomCategory ? '__custom__' : category}
          >
            {categoryOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
            <option value="__custom__">自定义分类…</option>
          </select>
        </div>
        {showCustomCategory ? (
          <div className="media-detail-field">
            <label className="admin-field-label" htmlFor={customCategoryId}>
              自定义分类
            </label>
            <input
              className="admin-input"
              id={customCategoryId}
              maxLength={40}
              onChange={(event) => {
                setCategory(event.target.value);
                setSaveSuccess(null);
              }}
              placeholder="如 study-notes"
              value={category}
            />
          </div>
        ) : null}
      </div>
      {saveError ? (
        <p className="admin-form-error" role="alert">
          {saveError}
        </p>
      ) : null}
      {saveSuccess ? (
        <p aria-live="polite" className="admin-form-success" role="status">
          {saveSuccess}
        </p>
      ) : null}
      <div className="media-detail-form-actions">
        <button
          className="admin-btn admin-btn--primary admin-btn--sm"
          disabled={!dirty || saving || !nextFilename}
          type="submit"
        >
          <AdminIcon name="save" size={13} />
          {saving ? '保存中…' : '保存修改'}
        </button>
      </div>
    </form>
  );

  return (
    <div className="media-detail">
      <header className="media-detail__head">
        <div className="media-detail__head-copy">
          <h2 className="media-detail__title" title={asset.filename}>
            {asset.filename}
          </h2>
          <p className="media-detail__subtitle">
            {kindLabel(asset)} · {mediaFormatLabel(asset.mimeType, asset.filename)} ·{' '}
            {formatMediaSize(asset.size)}
            {dimensions ? ` · ${dimensions}` : ''}
          </p>
        </div>
        {onCloseMobile ? (
          <button
            aria-label="关闭详情"
            className="admin-icon-btn media-detail__close"
            onClick={onCloseMobile}
            type="button"
          >
            <AdminIcon name="x" size={16} />
          </button>
        ) : null}
      </header>

      <div className="media-detail__preview">
        <MediaDetailPreview asset={asset} />
      </div>

      {detailError ? (
        <p className="admin-form-error media-detail__error" role="alert">
          {detailError}
        </p>
      ) : null}

      {canWrite ? (
        <div className="media-detail__actions">
          <button
            className="admin-btn admin-btn--sm"
            disabled={replacing}
            onClick={triggerReplace}
            type="button"
          >
            <AdminIcon name="replace" size={13} />
            {replacing
              ? replaceProgress !== null && replaceProgress >= 100
                ? '正在处理…'
                : '正在替换…'
              : '替换文件'}
          </button>
          <button
            className="admin-btn admin-btn--danger admin-btn--sm"
            onClick={openDeleteDialog}
            type="button"
          >
            <AdminIcon name="trash" size={13} />
            删除
          </button>
          <input
            accept={acceptForKinds([asset.kind])}
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void handleReplaceFile(file);
            }}
            ref={replaceInputRef}
            tabIndex={-1}
            type="file"
          />
        </div>
      ) : null}

      {replacing && replaceProgress !== null ? (
        <div className="media-detail__replace-progress" role="status">
          <div className="media-progress">
            <span className="media-progress__bar" style={{ width: `${replaceProgress}%` }} />
          </div>
          <span>{replaceProgress}%</span>
        </div>
      ) : null}
      {replacing && replaceProgress === null ? (
        <p className="admin-field-hint" role="status">
          正在生成预览并替换…
        </p>
      ) : null}
      {replaceError ? (
        <p className="admin-form-error" role="alert">
          {replaceError}
        </p>
      ) : null}
      {canWrite ? (
        <p className="admin-field-hint media-detail__replace-hint">
          替换会保留素材 ID 与 URL，原文件从存储中移除。
        </p>
      ) : null}

      <section className="media-detail__section">
        <h3 className="media-detail__section-title">文件信息</h3>
        <dl className="media-detail__meta">
          <dt>类型</dt>
          <dd>
            {MEDIA_KIND_LABELS[asset.kind]} · {asset.mimeType}
          </dd>
          <dt>大小</dt>
          <dd>{formatMediaSize(asset.size)}</dd>
          {dimensions ? (
            <>
              <dt>尺寸</dt>
              <dd>{dimensions}</dd>
            </>
          ) : null}
          {asset.originalFilename && asset.originalFilename !== asset.filename ? (
            <>
              <dt>原始文件名</dt>
              <dd>{asset.originalFilename}</dd>
            </>
          ) : null}
          <dt>上传时间</dt>
          <dd>{formatMediaDate(asset.createdAt)}</dd>
          <dt>更新时间</dt>
          <dd>{formatMediaDate(asset.updatedAt)}</dd>
        </dl>
        <div className="media-detail__url">
          <code>{asset.url}</code>
          <div className="media-detail__url-actions">
            <button className="admin-btn admin-btn--sm" onClick={() => void handleCopy()} type="button">
              <AdminIcon name={copied ? 'check' : 'copy'} size={13} />
              {copied ? '已复制' : '复制 URL'}
            </button>
            <a
              className="admin-btn admin-btn--ghost admin-btn--sm"
              href={asset.url}
              rel="noreferrer"
              target="_blank"
            >
              打开原文件
              <AdminIcon name="arrow-up-right" size={12} />
            </a>
          </div>
        </div>
      </section>

      {canWrite ? (
        compact ? (
          <details className="media-detail__edit">
            <summary className="media-detail__edit-summary">编辑信息</summary>
            {editForm}
          </details>
        ) : (
          <section className="media-detail__section">
            <h3 className="media-detail__section-title">编辑信息</h3>
            {editForm}
          </section>
        )
      ) : null}

      <AdminModal
        description={
          deleteDialog && !deleteDialog.force
            ? '删除后文件将从媒体库与存储中移除，此操作不可撤销。'
            : undefined
        }
        footer={
          <>
            <button
              className="admin-btn"
              disabled={deleteBusy || deleteDialog?.busy}
              onClick={() => setDeleteDialog(null)}
              type="button"
            >
              取消
            </button>
            <button
              className={
                deleteDialog?.force
                  ? 'admin-btn admin-btn--danger-solid'
                  : 'admin-btn admin-btn--danger'
              }
              disabled={deleteBusy}
              onClick={() => void confirmDelete()}
              type="button"
            >
              {deleteBusy ? '正在删除…' : deleteDialog?.force ? '仍然删除' : '确认删除'}
            </button>
          </>
        }
        onClose={() => {
          if (!deleteBusy) setDeleteDialog(null);
        }}
        open={deleteDialog !== null}
        size="md"
        title={deleteDialog?.force ? '该媒体仍在使用' : '删除媒体'}
        tone="danger"
      >
        {deleteDialog ? (
          <div className="media-delete-dialog">
            <p className="media-delete-dialog__target">
              素材：<strong>{deleteDialog.asset.filename}</strong>
            </p>
            {deleteDialog.error ? (
              <p className="admin-form-error" role="alert">
                {deleteDialog.error}
              </p>
            ) : null}
          </div>
        ) : null}
      </AdminModal>
    </div>
  );
}
