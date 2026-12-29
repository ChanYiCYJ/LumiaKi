import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ApiClientError, apiJson, readApiError } from '@/lib/sse-client';
import AdminModal from './AdminModal';
import { AdminIcon } from './AdminIcon';

export interface MediaManagerItem {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  url: string;
  altText: string | null;
  createdAt: string;
}

interface MediaManagerProps {
  initialMedia: MediaManagerItem[];
  csrfToken: string;
  canWrite: boolean;
}

const ACCEPTED_TYPES = 'image/png,image/jpeg,image/webp,image/gif,image/avif,application/pdf';
const dateFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Hong_Kong',
});

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : dateFormatter.format(date);
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function kindLabel(mimeType: string): string {
  if (mimeType.startsWith('image/')) return 'Image';
  if (mimeType === 'application/pdf') return 'PDF';
  return mimeType || 'File';
}

function isImage(item: MediaManagerItem): boolean {
  return item.mimeType.startsWith('image/');
}

/**
 * Minimal media library: search through the existing /api/media endpoint,
 * filter on the client by type, upload through the existing multipart route,
 * and open a detail dialog for preview/URL. No dashboard widgets are added.
 */
export default function MediaManager({ initialMedia, csrfToken, canWrite }: MediaManagerProps) {
  const [media, setMedia] = useState(initialMedia);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'all' | 'images' | 'documents'>('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [detail, setDetail] = useState<MediaManagerItem | null>(null);
  const [copied, setCopied] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [altText, setAltText] = useState('');
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const firstSearchRun = useRef(true);
  const requestIdRef = useRef(0);
  const uploadFormId = useId();
  const uploadFileId = useId();
  const uploadAltId = useId();

  async function fetchMedia(search: string): Promise<void> {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: '50' });
      if (search.trim()) params.set('q', search.trim());
      const result = await apiJson<{ media: MediaManagerItem[] }>(`/api/media?${params.toString()}`);
      if (requestId !== requestIdRef.current) return;
      setMedia(result.media);
      setError(null);
    } catch (caught) {
      if (requestId !== requestIdRef.current) return;
      setError(caught instanceof ApiClientError ? caught.message : '加载媒体失败');
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    if (firstSearchRun.current) {
      firstSearchRun.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchMedia(query);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [query]);

  const visible = useMemo(() => {
    return media.filter((item) => {
      if (kind === 'images') return item.mimeType.startsWith('image/');
      if (kind === 'documents') return item.mimeType === 'application/pdf';
      return true;
    });
  }, [kind, media]);

  function clearFilters(): void {
    setKind('all');
    if (query) setQuery('');
  }

  function openUpload(): void {
    if (!canWrite) return;
    setUploadOpen(true);
    setUploadFile(null);
    setAltText('');
    setUploadError(null);
    setFlash(null);
  }

  function closeUpload(): void {
    if (uploadBusy) return;
    setUploadOpen(false);
    setUploadError(null);
  }

  async function submitUpload(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!uploadFile) {
      setUploadError('请选择一个文件');
      return;
    }
    setUploadBusy(true);
    setUploadError(null);
    try {
      const form = new FormData();
      form.append('file', uploadFile);
      if (altText.trim()) form.append('altText', altText.trim());
      const response = await fetch('/api/media', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-CSRF-Token': csrfToken },
        body: form,
      });
      if (!response.ok) throw await readApiError(response);
      const result = (await response.json()) as { media: MediaManagerItem };
      setMedia((current) => [result.media, ...current.filter((item) => item.id !== result.media.id)]);
      setKind('all');
      setQuery('');
      setFlash(`已上传「${result.media.filename}」`);
      setUploadOpen(false);
      setUploadFile(null);
      setAltText('');
    } catch (caught) {
      setUploadError(caught instanceof ApiClientError ? caught.message : '上传失败，请稍后重试。');
    } finally {
      setUploadBusy(false);
    }
  }

  function openDetail(item: MediaManagerItem): void {
    setDetail(item);
    setCopied(false);
  }

  function closeDetail(): void {
    setDetail(null);
    setCopied(false);
  }

  async function copyUrl(item: MediaManagerItem): Promise<void> {
    try {
      await navigator.clipboard.writeText(item.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
      setError('无法写入剪贴板，请手动选择 URL 复制。');
    }
  }

  const filtered = Boolean(query.trim() || kind !== 'all');

  return (
    <>
      {flash && (
        <p aria-live="polite" className="admin-form-success admin-posts-flash" role="status">
          {flash}
        </p>
      )}
      {error && (
        <p className="admin-form-error admin-posts-flash" role="alert">
          {error}
        </p>
      )}

      <div className="admin-toolbar">
        <div className="admin-search">
          <span aria-hidden="true" className="admin-search-icon">
            <AdminIcon name="search" size={15} />
          </span>
          <input
            aria-label="搜索媒体"
            className="admin-input"
            maxLength={200}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索文件名或 alt…"
            type="search"
            value={query}
          />
        </div>
        <select
          aria-label="按类型筛选"
          className="admin-input admin-select"
          onChange={(event) => setKind(event.target.value as 'all' | 'images' | 'documents')}
          value={kind}
        >
          <option value="all">全部类型</option>
          <option value="images">图片</option>
          <option value="documents">PDF</option>
        </select>
        <span className="admin-toolbar-spacer" />
        <span aria-live="polite" className="admin-toolbar-meta">
          {loading ? '搜索中…' : `${visible.length} 个文件`}
        </span>
        {canWrite && (
          <button className="admin-btn admin-btn--primary" onClick={openUpload} type="button">
            <AdminIcon name="upload" size={14} />
            Upload
          </button>
        )}
      </div>

      {loading && visible.length === 0 ? (
        <div aria-hidden="true" aria-label="正在加载媒体" className="admin-media-grid" role="status">
          {Array.from({ length: 8 }).map((_, index) => (
            <div className="admin-media-skeleton" key={index}>
              <div className="admin-skeleton admin-media-skeleton-thumb" />
              <div className="admin-skeleton admin-media-skeleton-line" />
              <div className="admin-skeleton admin-media-skeleton-line admin-media-skeleton-line--short" />
            </div>
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="admin-page-empty">
          <div className="admin-empty">
            <span aria-hidden="true" className="admin-empty-icon">
              <AdminIcon name={filtered ? 'search' : 'image'} size={16} />
            </span>
            <div>
              <p className="admin-empty-title">{filtered ? '没有匹配的媒体' : '还没有媒体'}</p>
              <p className="admin-empty-description">
                {filtered
                  ? '尝试其他关键词或类型。'
                  : canWrite
                    ? '上传 PNG、JPEG、WebP、GIF、AVIF 图片或 PDF，最大 10 MB。'
                    : '当前没有可查看的媒体。'}
              </p>
            </div>
          </div>
          {filtered ? (
            <button className="admin-btn admin-btn--sm" onClick={clearFilters} type="button">
              清除筛选
            </button>
          ) : (
            canWrite && (
              <button className="admin-btn admin-btn--sm admin-btn--primary" onClick={openUpload} type="button">
                <AdminIcon name="upload" size={14} />
                Upload
              </button>
            )
          )}
        </div>
      ) : (
        <ul aria-busy={loading} className="admin-media-grid">
          {visible.map((item) => (
            <li key={item.id}>
              <button
                aria-label={`查看 ${item.filename} 的详情`}
                className="admin-media-card"
                onClick={() => openDetail(item)}
                type="button"
              >
                {isImage(item) ? (
                  <img
                    alt={item.altText || item.filename}
                    className="admin-media-thumb"
                    decoding="async"
                    loading="lazy"
                    src={item.url}
                  />
                ) : (
                  <span aria-hidden="true" className="admin-media-thumb admin-media-thumb--file">
                    <AdminIcon name="file-text" size={30} />
                    <span>PDF</span>
                  </span>
                )}
                <span className="admin-media-info">
                  <span className="admin-media-name">{item.filename}</span>
                  <span className="admin-media-meta">
                    {kindLabel(item.mimeType)} · {formatBytes(item.size)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {filtered && visible.length > 0 && (
        <div className="admin-media-filter-note">
          <button className="admin-btn admin-btn--sm admin-btn--ghost" onClick={clearFilters} type="button">
            清除当前筛选
          </button>
        </div>
      )}

      <AdminModal
        description="PNG、JPEG、WebP、GIF、AVIF 图片或 PDF，单个文件最大 10 MB。"
        footer={
          <>
            <button className="admin-btn" disabled={uploadBusy} onClick={closeUpload} type="button">
              取消
            </button>
            <button
              className="admin-btn admin-btn--primary"
              disabled={uploadBusy || !uploadFile}
              form={uploadFormId}
              type="submit"
            >
              {uploadBusy ? '正在上传…' : '上传文件'}
            </button>
          </>
        }
        onClose={closeUpload}
        open={uploadOpen}
        size="sm"
        title="上传媒体"
      >
        <form className="admin-form-grid" id={uploadFormId} onSubmit={(event) => void submitUpload(event)}>
          <div className="admin-field">
            <label className="admin-field-label" htmlFor={uploadFileId}>
              文件
            </label>
            <input
              accept={ACCEPTED_TYPES}
              className="admin-input admin-file"
              id={uploadFileId}
              onChange={(event) => setUploadFile(event.target.files?.[0] ?? null)}
              required
              type="file"
            />
            <p className="admin-field-hint">
              {uploadFile
                ? `${uploadFile.name} · ${formatBytes(uploadFile.size)}`
                : 'SVG 不受支持。PDF 会作为一个文件条目显示。'}
            </p>
          </div>
          <div className="admin-field">
            <label className="admin-field-label" htmlFor={uploadAltId}>
              替代文本（可选）
            </label>
            <input
              className="admin-input"
              id={uploadAltId}
              maxLength={500}
              onChange={(event) => setAltText(event.target.value)}
              placeholder="描述图片内容，供无障碍与搜索使用"
              type="text"
              value={altText}
            />
          </div>
          {uploadError && (
            <p className="admin-form-error" role="alert">
              {uploadError}
            </p>
          )}
        </form>
      </AdminModal>

      <AdminModal
        description={detail ? `${kindLabel(detail.mimeType)} · ${formatBytes(detail.size)}` : undefined}
        footer={
          <>
            <button className="admin-btn" onClick={closeDetail} type="button">
              关闭
            </button>
            {detail && (
              <a
                className="admin-btn admin-btn--primary"
                href={detail.url}
                rel="noreferrer"
                target="_blank"
              >
                打开原文件
                <AdminIcon name="arrow-up-right" size={13} />
              </a>
            )}
          </>
        }
        onClose={closeDetail}
        open={detail !== null}
        size="lg"
        title={detail?.filename ?? '媒体详情'}
      >
        {detail && (
          <div className="admin-media-detail">
            <div className="admin-media-detail-preview">
              {isImage(detail) ? (
                <img alt={detail.altText || detail.filename} src={detail.url} />
              ) : (
                <span className="admin-media-detail-file">
                  <AdminIcon name="file-text" size={32} />
                  <span>PDF</span>
                </span>
              )}
            </div>
            <dl className="admin-media-detail-list">
              <dt>类型</dt>
              <dd>{detail.mimeType}</dd>
              <dt>大小</dt>
              <dd>{formatBytes(detail.size)}</dd>
              <dt>上传时间</dt>
              <dd>{formatDate(detail.createdAt)}</dd>
              <dt>替代文本</dt>
              <dd>{detail.altText?.trim() || '—'}</dd>
              <dt>URL</dt>
              <dd>
                <span className="admin-media-url">
                  <code>{detail.url}</code>
                  <button
                    className="admin-btn admin-btn--sm"
                    onClick={() => void copyUrl(detail)}
                    type="button"
                  >
                    <AdminIcon name={copied ? 'check' : 'copy'} size={13} />
                    {copied ? '已复制' : '复制 URL'}
                  </button>
                </span>
              </dd>
            </dl>
          </div>
        )}
      </AdminModal>
    </>
  );
}
