import {
  useEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
} from 'react';
import { AdminIcon } from '@/components/admin/AdminIcon';
import {
  MEDIA_CATEGORY_PRESETS,
  MEDIA_KINDS,
  MEDIA_KIND_LABELS,
  acceptForKinds,
  categoryLabel,
  formatMediaSize,
  isMediaKind,
  mediaFormatLabel,
  type MediaAsset,
  type MediaFacets,
  type MediaKind,
} from '@/lib/media';
import {
  clientMediaKind,
  fetchMediaDetail,
  listMedia,
  prepareClientMedia,
  uploadMediaAsset,
} from '@/lib/media-client';
import { ApiClientError } from '@/lib/sse-client';
import MediaDetailPanel, { type CategoryOption } from './MediaDetailPanel';
import { MediaThumb, kindIcon } from './MediaPreview';

const PAGE_SIZE = 60;
const MAX_BATCH_FILES = 20;

type KindFilter = MediaKind | 'all';

interface Filters {
  q: string;
  kind: KindFilter;
  category: string;
}

type UploadStatus =
  | 'queued'
  | 'preparing'
  | 'uploading'
  | 'processing'
  | 'done'
  | 'error'
  | 'canceled';

interface UploadTask {
  id: string;
  file: File;
  name: string;
  size: number;
  progress: number | null;
  status: UploadStatus;
  error?: string;
  deduplicated?: boolean;
}

interface Notice {
  message: string;
  tone: 'success' | 'error';
}

const EMPTY_FACETS: MediaFacets = {
  total: 0,
  counts: { image: 0, video: 0, audio: 0, document: 0 },
  categories: [],
  tags: [],
};

export interface MediaBrowserProps {
  mode: 'manage' | 'pick';
  csrfToken: string;
  canWrite: boolean;
  initialMedia?: MediaAsset[];
  initialTotal?: number;
  initialFacets?: MediaFacets;
  accept?: MediaKind[];
  multiple?: boolean;
  initialSelectedIds?: string[];
  confirmLabel?: string;
  onUploaded?: (asset: MediaAsset, deduplicated: boolean) => void;
  onSelectionChange?: (assets: MediaAsset[]) => void;
  onConfirm?: (assets: MediaAsset[]) => void;
  onCancel?: () => void;
  onAssetUpdated?: (asset: MediaAsset, options: { replaced: boolean }) => void;
  onAssetDeleted?: (id: string) => void;
}

function createClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `upload-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function listParams(filters: Filters, offset: number) {
  return {
    ...(filters.q.trim() ? { q: filters.q.trim() } : {}),
    ...(filters.kind !== 'all' ? { kind: filters.kind } : {}),
    ...(filters.category !== 'all' ? { category: filters.category } : {}),
    limit: PAGE_SIZE,
    offset,
  };
}

function mergeUnique(current: MediaAsset[], incoming: MediaAsset[]): MediaAsset[] {
  const seen = new Set(current.map((item) => item.id));
  const merged = [...current];
  for (const item of incoming) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

function isGifAsset(asset: MediaAsset): boolean {
  return asset.mimeType.split(';')[0]?.trim().toLowerCase() === 'image/gif';
}

/**
 * Shared media library surface used by the admin media center (mode="manage")
 * and the global media picker dialog (mode="pick"). Layout: top search/upload,
 * left kind/category filters, center thumbnail grid, right detail/edit.
 */
export default function MediaBrowser({
  mode,
  csrfToken,
  canWrite,
  initialMedia,
  initialTotal,
  initialFacets,
  accept,
  multiple = false,
  initialSelectedIds,
  confirmLabel,
  onUploaded,
  onSelectionChange,
  onConfirm,
  onCancel,
  onAssetUpdated,
  onAssetDeleted,
}: MediaBrowserProps) {
  const restrictKinds = Boolean(accept && accept.length > 0);
  const allowedKinds: MediaKind[] = restrictKinds
    ? MEDIA_KINDS.filter((kind) => accept?.includes(kind))
    : [...MEDIA_KINDS];
  const effectiveAllowedKinds = allowedKinds.length > 0 ? allowedKinds : [...MEDIA_KINDS];
  // A single-kind field opens on that kind; multi-kind pickers (e.g. the
  // editor media picker) start on “all” so every accepted type is visible.
  const defaultKindFilter: KindFilter =
    restrictKinds && effectiveAllowedKinds.length === 1
      ? (effectiveAllowedKinds[0] ?? 'all')
      : 'all';

  const hasInitialData = initialMedia !== undefined && initialFacets !== undefined;
  const [filters, setFiltersState] = useState<Filters>({
    q: '',
    kind: defaultKindFilter,
    category: 'all',
  });
  const filtersRef = useRef(filters);
  const [queryInput, setQueryInput] = useState('');
  const [media, setMedia] = useState<MediaAsset[]>(initialMedia ?? []);
  const mediaRef = useRef(media);
  const [total, setTotal] = useState(initialTotal ?? initialMedia?.length ?? 0);
  const [facets, setFacets] = useState<MediaFacets>(initialFacets ?? EMPTY_FACETS);
  const [loading, setLoading] = useState(!hasInitialData);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MediaAsset | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const [selected, setSelected] = useState<MediaAsset[]>(() => {
    if (mode !== 'pick' || !initialSelectedIds?.length) return [];
    const ids = new Set(initialSelectedIds);
    return (initialMedia ?? []).filter((item) => ids.has(item.id));
  });
  const selectedRef = useRef(selected);

  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const tasksRef = useRef<UploadTask[]>([]);
  const queueRef = useRef<Array<{ id: string; file: File }>>([]);
  const runningRef = useRef(false);
  const controllersRef = useRef(new Map<string, AbortController>());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const [dragging, setDragging] = useState(false);

  const listSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const noticeTimerRef = useRef<number | null>(null);

  function commitMedia(next: MediaAsset[]): void {
    mediaRef.current = next;
    setMedia(next);
  }

  function updateSelected(updater: (previous: MediaAsset[]) => MediaAsset[]): void {
    const next = updater(selectedRef.current);
    if (next === selectedRef.current) return;
    selectedRef.current = next;
    setSelected(next);
    onSelectionChange?.(next);
  }

  function showNotice(message: string, tone: 'success' | 'error' = 'success'): void {
    setNotice({ message, tone });
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    if (tone === 'success') {
      noticeTimerRef.current = window.setTimeout(() => setNotice(null), 4200);
    }
  }

  async function loadMedia(
    nextFilters: Filters,
    options: { append?: boolean; silent?: boolean } = {},
  ): Promise<void> {
    const seq = ++listSeqRef.current;
    if (options.append) {
      setLoadingMore(true);
    } else if (!options.silent) {
      setLoading(true);
      setListError(null);
    }
    try {
      const offset = options.append ? mediaRef.current.length : 0;
      const result = await listMedia(listParams(nextFilters, offset));
      if (seq !== listSeqRef.current) return;
      commitMedia(options.append ? mergeUnique(mediaRef.current, result.media) : result.media);
      setTotal(result.total);
      setFacets(result.facets);
      setListError(null);
    } catch (caught) {
      if (seq !== listSeqRef.current) return;
      const message = caught instanceof ApiClientError ? caught.message : '加载媒体失败，请稍后重试。';
      if (options.silent && mediaRef.current.length > 0) {
        showNotice(message, 'error');
      } else {
        setListError(message);
      }
    } finally {
      if (seq === listSeqRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }

  function selectActive(asset: MediaAsset | null): void {
    const seq = ++detailSeqRef.current;
    if (!asset) {
      setActiveId(null);
      setDetail(null);
      setDetailError(null);
      return;
    }
    setActiveId(asset.id);
    setDetail(asset);
    setDetailError(null);
    void fetchMediaDetail(asset.id)
      .then((result) => {
        if (seq !== detailSeqRef.current) return;
        setDetail(result.media);
        commitMedia(
          mediaRef.current.map((item) =>
            item.id === result.media.id
              ? { ...item, ...result.media, references: undefined }
              : item,
          ),
        );
        updateSelected((previous) =>
          previous.some((item) => item.id === result.media.id)
            ? previous.map((item) =>
                item.id === result.media.id ? { ...item, ...result.media, references: undefined } : item,
              )
            : previous,
        );
      })
      .catch((caught: unknown) => {
        if (seq !== detailSeqRef.current) return;
        if (caught instanceof ApiClientError && caught.status === 404) {
          setDetailError('该媒体已不存在，可能已被其他管理员删除。');
        } else {
          setDetailError('无法加载详情，请稍后重试。');
        }
      });
  }

  async function refreshAfterMutation(): Promise<void> {
    await loadMedia(filtersRef.current, { silent: true });
  }

  function handleAssetUpdated(updated: MediaAsset, options?: { replaced?: boolean }): void {
    setDetail((current) => (current && current.id === updated.id ? { ...current, ...updated } : updated));
    commitMedia(
      mediaRef.current.map((item) =>
        item.id === updated.id ? { ...item, ...updated, references: undefined } : item,
      ),
    );
    updateSelected((previous) =>
      previous.some((item) => item.id === updated.id)
        ? previous.map((item) => (item.id === updated.id ? { ...item, ...updated } : item))
        : previous,
    );
    onAssetUpdated?.(updated, { replaced: Boolean(options?.replaced) });
    void refreshAfterMutation();
  }

  function handleAssetDeleted(id: string): void {
    commitMedia(mediaRef.current.filter((item) => item.id !== id));
    setTotal((current) => Math.max(0, current - 1));
    updateSelected((previous) => previous.filter((item) => item.id !== id));
    if (activeId === id) {
      setActiveId(null);
      setDetail(null);
      setDetailError(null);
      setMobileDetailOpen(false);
    }
    onAssetDeleted?.(id);
    void refreshAfterMutation();
  }

  function applyFilters(next: Filters): void {
    filtersRef.current = next;
    setFiltersState(next);
    void loadMedia(next);
  }

  function clearFilters(): void {
    setQueryInput('');
    applyFilters({ q: '', kind: defaultKindFilter, category: 'all' });
  }

  function handleQueryChange(value: string): void {
    setQueryInput(value);
  }

  useEffect(() => {
    const trimmed = queryInput.trim();
    if (trimmed === filtersRef.current.q) return;
    const timer = window.setTimeout(() => {
      if (trimmed === filtersRef.current.q) return;
      applyFilters({ ...filtersRef.current, q: trimmed });
    }, 280);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryInput]);

  /* ── First mount: SSR data or initial fetch, initial selection/detail ─── */
  useEffect(() => {
    if (!hasInitialData) void loadMedia(filtersRef.current);
    const first = initialMedia?.[0];
    if (mode === 'manage' && first) selectActive(first);

    if (mode === 'pick' && initialSelectedIds && initialSelectedIds.length > 0) {
      for (const id of initialSelectedIds) {
        if (selectedRef.current.some((item) => item.id === id)) continue;
        void fetchMediaDetail(id)
          .then((result) => {
            const asset = result.media;
            if (!restrictKinds || effectiveAllowedKinds.includes(asset.kind)) {
              updateSelected((previous) => {
                if (previous.some((item) => item.id === asset.id)) return previous;
                if (multiple) return [...previous, asset];
                return [asset];
              });
            }
          })
          .catch(() => undefined);
      }
    }

    const controllers = controllersRef.current;
    return () => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Manage mode always keeps one active asset for the detail column. */
  useEffect(() => {
    if (mode !== 'manage' || activeId) return;
    const first = media[0];
    if (first) selectActive(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, media, activeId]);

  function handleCardClick(asset: MediaAsset): void {
    selectActive(asset);
    if (mode !== 'pick') return;
    updateSelected((previous) => {
      if (multiple) {
        const exists = previous.some((item) => item.id === asset.id);
        return exists ? previous.filter((item) => item.id !== asset.id) : [...previous, asset];
      }
      return [asset];
    });
  }

  function handleCardDoubleClick(asset: MediaAsset): void {
    if (mode !== 'pick' || multiple) return;
    updateSelected(() => [asset]);
    onConfirm?.([asset]);
  }

  /* ── Upload queue ─────────────────────────────────────────────────────── */

  function patchTask(id: string, patch: Partial<UploadTask>): void {
    const next = tasksRef.current.map((task) => (task.id === id ? { ...task, ...patch } : task));
    tasksRef.current = next;
    setUploadTasks(next);
  }

  function removeTask(id: string): void {
    const next = tasksRef.current.filter((task) => task.id !== id);
    tasksRef.current = next;
    setUploadTasks(next);
  }

  async function handleUploadedAsset(asset: MediaAsset, deduplicated: boolean): Promise<void> {
    const current = filtersRef.current;
    let nextKind = current.kind;
    if (nextKind !== 'all' && nextKind !== asset.kind) {
      nextKind =
        !restrictKinds || effectiveAllowedKinds.includes(asset.kind) ? asset.kind : defaultKindFilter;
    }
    const nextCategory =
      current.category !== 'all' && current.category !== asset.category ? 'all' : current.category;
    const nextFilters: Filters = { q: '', kind: nextKind, category: nextCategory };
    setQueryInput('');
    filtersRef.current = nextFilters;
    setFiltersState(nextFilters);
    await loadMedia(nextFilters);
    const assetFromList = mediaRef.current.find((item) => item.id === asset.id) ?? asset;
    selectActive(assetFromList);
    if (mode === 'pick') {
      updateSelected((previous) => {
        if (multiple) {
          return previous.some((item) => item.id === asset.id)
            ? previous.map((item) => (item.id === asset.id ? assetFromList : item))
            : [...previous, assetFromList];
        }
        return [assetFromList];
      });
    }
    showNotice(
      deduplicated
        ? `「${asset.filename}」已在媒体库中，已复用现有素材`
        : `已上传「${asset.filename}」`,
      'success',
    );
  }

  async function uploadOne(entry: { id: string; file: File }): Promise<void> {
    const controller = new AbortController();
    controllersRef.current.set(entry.id, controller);
    patchTask(entry.id, { status: 'preparing', progress: null, error: undefined });
    try {
      const prepared = await prepareClientMedia(entry.file);
      if (controller.signal.aborted) throw new DOMException('Upload aborted', 'AbortError');
      patchTask(entry.id, { status: 'uploading', progress: 0 });
      const categoryFilter = filtersRef.current.category;
      const result = await uploadMediaAsset(entry.file, {
        csrfToken,
        thumbnail: prepared.thumbnail,
        width: prepared.width,
        height: prepared.height,
        ...(categoryFilter !== 'all' ? { category: categoryFilter } : {}),
        onProgress: (progress) => {
          if (controller.signal.aborted) return;
          patchTask(entry.id, {
            status: progress.percent >= 100 ? 'processing' : 'uploading',
            progress: progress.percent,
          });
        },
        signal: controller.signal,
      });
      patchTask(entry.id, { status: 'done', progress: 100, deduplicated: result.deduplicated });
      onUploaded?.(result.media, result.deduplicated);
      await handleUploadedAsset(result.media, result.deduplicated);
      window.setTimeout(() => {
        if (tasksRef.current.some((task) => task.id === entry.id)) removeTask(entry.id);
      }, 1500);
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === 'AbortError') {
        patchTask(entry.id, { status: 'canceled' });
        window.setTimeout(() => {
          const task = tasksRef.current.find((item) => item.id === entry.id);
          if (task?.status === 'canceled') removeTask(entry.id);
        }, 900);
      } else {
        patchTask(entry.id, {
          status: 'error',
          error:
            caught instanceof ApiClientError || caught instanceof Error
              ? caught.message
              : '上传失败，请稍后重试。',
        });
      }
    } finally {
      controllersRef.current.delete(entry.id);
    }
  }

  async function runQueue(): Promise<void> {
    if (runningRef.current) return;
    runningRef.current = true;
    try {
      while (queueRef.current.length > 0) {
        const entry = queueRef.current.shift();
        if (!entry) continue;
        const task = tasksRef.current.find((item) => item.id === entry.id);
        if (!task || task.status !== 'queued') continue;
        await uploadOne(entry);
      }
    } finally {
      runningRef.current = false;
    }
  }

  function enqueueFiles(fileList: File[]): void {
    if (!canWrite || fileList.length === 0) return;
    let files = fileList;
    if (files.length > MAX_BATCH_FILES) {
      showNotice(`单次最多上传 ${MAX_BATCH_FILES} 个文件，已选取前 ${MAX_BATCH_FILES} 个`, 'error');
      files = files.slice(0, MAX_BATCH_FILES);
    }
    let queued = 0;
    for (const file of files) {
      if (file.size === 0) {
        showNotice(`「${file.name}」是空文件，已跳过`, 'error');
        continue;
      }
      if (restrictKinds) {
        const kind = clientMediaKind(file);
        if (!kind || !effectiveAllowedKinds.includes(kind)) {
          showNotice(
            `「${file.name}」类型不符，只能选择${effectiveAllowedKinds
              .map((item) => MEDIA_KIND_LABELS[item])
              .join('、')}素材`,
            'error',
          );
          continue;
        }
      }
      const id = createClientId();
      const task: UploadTask = {
        id,
        file,
        name: file.name,
        size: file.size,
        progress: null,
        status: 'queued',
      };
      tasksRef.current = [...tasksRef.current, task];
      setUploadTasks(tasksRef.current);
      queueRef.current.push({ id, file });
      queued += 1;
    }
    if (queued > 0) void runQueue();
  }

  function cancelTask(id: string): void {
    const task = tasksRef.current.find((item) => item.id === id);
    if (!task) return;
    if (task.status === 'queued') {
      queueRef.current = queueRef.current.filter((entry) => entry.id !== id);
      patchTask(id, { status: 'canceled' });
      window.setTimeout(() => removeTask(id), 700);
      return;
    }
    controllersRef.current.get(id)?.abort();
  }

  function retryTask(id: string): void {
    const task = tasksRef.current.find((item) => item.id === id);
    if (!task || task.status !== 'error') return;
    patchTask(id, { status: 'queued', error: undefined, progress: null });
    queueRef.current.push({ id, file: task.file });
    void runQueue();
  }

  function hasDraggedFiles(event: ReactDragEvent<HTMLDivElement>): boolean {
    return Array.from(event.dataTransfer.types).includes('Files');
  }

  function handleDragEnter(event: ReactDragEvent<HTMLDivElement>): void {
    if (!canWrite || !hasDraggedFiles(event)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragging(true);
  }

  function handleDragOver(event: ReactDragEvent<HTMLDivElement>): void {
    if (!canWrite || !hasDraggedFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  function handleDragLeave(): void {
    if (!canWrite) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragging(false);
  }

  function handleDrop(event: ReactDragEvent<HTMLDivElement>): void {
    if (!canWrite) return;
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragging(false);
    enqueueFiles(Array.from(event.dataTransfer.files));
  }

  /* ── Derived filter options ───────────────────────────────────────────── */

  const categoryOptions: CategoryOption[] = [];
  const seenCategories = new Set<string>();
  for (const preset of MEDIA_CATEGORY_PRESETS) {
    seenCategories.add(preset.value);
    categoryOptions.push(preset);
  }
  for (const category of facets.categories) {
    if (seenCategories.has(category.name)) continue;
    seenCategories.add(category.name);
    categoryOptions.push({ value: category.name, label: categoryLabel(category.name) });
  }
  if (detail && !seenCategories.has(detail.category)) {
    seenCategories.add(detail.category);
    categoryOptions.push({ value: detail.category, label: categoryLabel(detail.category) });
  }
  if (filters.category !== 'all' && !seenCategories.has(filters.category)) {
    seenCategories.add(filters.category);
    categoryOptions.push({
      value: filters.category,
      label: categoryLabel(filters.category),
    });
  }

  const categoryFilters: Array<{ name: string; label: string; count: number }> = facets.categories.map(
    (category) => ({
      name: category.name,
      label: categoryLabel(category.name),
      count: category.count,
    }),
  );
  if (
    filters.category !== 'all' &&
    !categoryFilters.some((category) => category.name === filters.category)
  ) {
    categoryFilters.push({
      name: filters.category,
      label: categoryLabel(filters.category),
      count: 0,
    });
  }

  const hasActiveFilters =
    Boolean(filters.q) || filters.kind !== defaultKindFilter || filters.category !== 'all';

  const activeAsset =
    (detail && detail.id === activeId ? detail : null) ??
    media.find((item) => item.id === activeId) ??
    detail;

  const selectedIds = new Set(selected.map((item) => item.id));
  const footerConfirmLabel =
    confirmLabel ??
    (multiple
      ? selected.length > 0
        ? `添加所选（${selected.length}）`
        : '添加所选'
      : selected.length > 0
        ? '使用此素材'
        : '选择素材');

  return (
    <div
      className={`media-browser media-browser--${mode}`}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <div className="media-browser__top">
        <div className="media-search">
          <span aria-hidden="true" className="media-search__icon">
            <AdminIcon name="search" size={15} />
          </span>
          <input
            aria-label="搜索媒体"
            className="admin-input"
            maxLength={200}
            onChange={(event) => handleQueryChange(event.target.value)}
            placeholder="搜索文件名或描述…"
            type="search"
            value={queryInput}
          />
        </div>
        <span aria-live="polite" className="media-browser__top-meta">
          {loading ? '加载中…' : `${total} 个素材`}
        </span>
        {hasActiveFilters ? (
          <button
            className="admin-btn admin-btn--ghost admin-btn--sm media-browser__clear"
            onClick={clearFilters}
            type="button"
          >
            清除筛选
          </button>
        ) : null}
        <span className="media-browser__top-spacer" />
        {canWrite ? (
          <>
            <input
              accept={acceptForKinds(effectiveAllowedKinds)}
              className="sr-only"
              multiple
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.currentTarget.value = '';
                enqueueFiles(files);
              }}
              ref={fileInputRef}
              tabIndex={-1}
              type="file"
            />
            <button
              className="admin-btn admin-btn--primary"
              onClick={() => fileInputRef.current?.click()}
              type="button"
            >
              <AdminIcon name="upload" size={15} />
              上传
            </button>
          </>
        ) : null}
      </div>

      <div className="media-browser__mobile-filters">
        {effectiveAllowedKinds.length > 1 ? (
          <select
            aria-label="按类型筛选"
            className="admin-input"
            onChange={(event) => {
              const value = event.target.value;
              const kind: KindFilter = value === 'all' || isMediaKind(value) ? value : 'all';
              applyFilters({ ...filtersRef.current, kind });
            }}
            value={filters.kind}
          >
            <option value="all">全部类型</option>
            {effectiveAllowedKinds.map((kind) => (
              <option key={kind} value={kind}>
                {MEDIA_KIND_LABELS[kind]}（{facets.counts[kind] ?? 0}）
              </option>
            ))}
          </select>
        ) : null}
        <select
          aria-label="按分类筛选"
          className="admin-input"
          onChange={(event) => {
            const value = event.target.value;
            applyFilters({ ...filtersRef.current, category: value || 'all' });
          }}
          value={filters.category}
        >
          <option value="all">全部分类</option>
          {categoryFilters.map((category) => (
            <option key={category.name} value={category.name}>
              {category.label}（{category.count}）
            </option>
          ))}
        </select>
      </div>

      <div className="media-browser__body">
        <aside aria-label="媒体筛选" className="media-browser__aside">
          {effectiveAllowedKinds.length > 1 ? (
            <div className="media-aside-section">
              <p className="media-aside-title">素材类型</p>
              <div className="media-aside-list">
                <button
                  aria-pressed={filters.kind === 'all'}
                  className={`media-aside-item${filters.kind === 'all' ? ' is-active' : ''}`}
                  onClick={() => applyFilters({ ...filtersRef.current, kind: 'all' })}
                  type="button"
                >
                  <span aria-hidden="true" className="media-aside-icon">
                    <AdminIcon name="files" size={15} />
                  </span>
                  <span className="media-aside-label">全部</span>
                  <span className="media-aside-count">{facets.total}</span>
                </button>
                {effectiveAllowedKinds.map((kind) => (
                  <button
                    aria-pressed={filters.kind === kind}
                    className={`media-aside-item${filters.kind === kind ? ' is-active' : ''}`}
                    key={kind}
                    onClick={() => applyFilters({ ...filtersRef.current, kind })}
                    type="button"
                  >
                    <span aria-hidden="true" className="media-aside-icon">
                      <AdminIcon name={kindIcon(kind)} size={15} />
                    </span>
                    <span className="media-aside-label">{MEDIA_KIND_LABELS[kind]}</span>
                    <span className="media-aside-count">{facets.counts[kind] ?? 0}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="media-aside-section">
            <p className="media-aside-title">分类</p>
            <div className="media-aside-list">
              <button
                aria-pressed={filters.category === 'all'}
                className={`media-aside-item${filters.category === 'all' ? ' is-active' : ''}`}
                onClick={() => applyFilters({ ...filtersRef.current, category: 'all' })}
                type="button"
              >
                <span className="media-aside-label">全部分类</span>
              </button>
              {categoryFilters.map((category) => (
                <button
                  aria-pressed={filters.category === category.name}
                  className={`media-aside-item${
                    filters.category === category.name ? ' is-active' : ''
                  }`}
                  key={category.name}
                  onClick={() =>
                    applyFilters({
                      ...filtersRef.current,
                      category: filtersRef.current.category === category.name ? 'all' : category.name,
                    })
                  }
                  title={category.label}
                  type="button"
                >
                  <span className="media-aside-label">{category.label}</span>
                  <span className="media-aside-count">{category.count}</span>
                </button>
              ))}
            </div>
          </div>
        </aside>

        <section aria-label="媒体列表" className="media-browser__main">
          {notice ? (
            <div
              className={`media-notice media-notice--${notice.tone}`}
              role={notice.tone === 'error' ? 'alert' : 'status'}
            >
              <AdminIcon name={notice.tone === 'error' ? 'alert' : 'check'} size={15} />
              <span className="media-notice__text">{notice.message}</span>
              <button
                aria-label="关闭提示"
                className="media-notice__close"
                onClick={() => setNotice(null)}
                type="button"
              >
                <AdminIcon name="x" size={13} />
              </button>
            </div>
          ) : null}

          {uploadTasks.length > 0 ? (
            <div aria-label="上传队列" className="media-uploads" role="region">
              {uploadTasks.map((task) => {
                const active =
                  task.status === 'preparing' ||
                  task.status === 'uploading' ||
                  task.status === 'processing';
                const statusLabel =
                  task.status === 'queued'
                    ? '等待上传'
                    : task.status === 'preparing'
                      ? '正在生成预览…'
                      : task.status === 'uploading'
                        ? `${task.progress ?? 0}%`
                        : task.status === 'processing'
                          ? '正在处理…'
                          : task.status === 'done'
                            ? task.deduplicated
                              ? '已存在，已复用'
                              : '上传完成'
                            : task.status === 'canceled'
                              ? '已取消'
                              : '上传失败';
                return (
                  <div
                    className={`media-upload${task.status === 'error' ? ' is-error' : ''}${
                      task.status === 'done' ? ' is-done' : ''
                    }`}
                    key={task.id}
                  >
                    <span aria-hidden="true" className="media-upload__icon">
                      <AdminIcon
                        name={
                          task.status === 'error'
                            ? 'alert'
                            : task.status === 'done'
                              ? 'check'
                              : 'upload'
                        }
                        size={15}
                      />
                    </span>
                    <div className="media-upload__body">
                      <div className="media-upload__head">
                        <span className="media-upload__name" title={task.name}>
                          {task.name}
                        </span>
                        <span className="media-upload__meta">
                          {formatMediaSize(task.size)} · {statusLabel}
                        </span>
                      </div>
                      {active || task.status === 'queued' ? (
                        <div
                          aria-label={`${task.name} 上传进度`}
                          aria-valuemax={100}
                          aria-valuemin={0}
                          aria-valuenow={task.progress ?? 0}
                          className="media-progress"
                          role="progressbar"
                        >
                          <span
                            className="media-progress__bar"
                            style={{ width: `${task.progress ?? 0}%` }}
                          />
                        </div>
                      ) : null}
                      {task.error ? (
                        <p className="media-upload__error" role="alert">
                          {task.error}
                        </p>
                      ) : null}
                    </div>
                    <div className="media-upload__actions">
                      {task.status === 'queued' || active ? (
                        <button
                          className="admin-btn admin-btn--ghost admin-btn--sm"
                          onClick={() => cancelTask(task.id)}
                          type="button"
                        >
                          取消
                        </button>
                      ) : null}
                      {task.status === 'error' ? (
                        <>
                          <button
                            className="admin-btn admin-btn--sm"
                            onClick={() => retryTask(task.id)}
                            type="button"
                          >
                            重试
                          </button>
                          <button
                            aria-label={`移除 ${task.name}`}
                            className="admin-icon-btn"
                            onClick={() => removeTask(task.id)}
                            type="button"
                          >
                            <AdminIcon name="x" size={13} />
                          </button>
                        </>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}

          {loading && media.length === 0 ? (
            <div
              aria-label="正在加载媒体"
              aria-live="polite"
              className="media-grid media-grid--skeleton"
              role="status"
            >
              {Array.from({ length: 8 }).map((_, index) => (
                <div className="media-card-skeleton" key={index}>
                  <div className="admin-skeleton media-card-skeleton__thumb" />
                  <div className="admin-skeleton media-card-skeleton__line" />
                  <div className="admin-skeleton media-card-skeleton__line media-card-skeleton__line--short" />
                </div>
              ))}
            </div>
          ) : listError && media.length === 0 ? (
            <div className="media-state" role="alert">
              <span aria-hidden="true" className="media-state__icon">
                <AdminIcon name="alert" size={20} />
              </span>
              <p className="media-state__title">加载媒体失败</p>
              <p className="media-state__desc">{listError}</p>
              <button
                className="admin-btn admin-btn--sm"
                onClick={() => void loadMedia(filtersRef.current)}
                type="button"
              >
                重试
              </button>
            </div>
          ) : media.length === 0 ? (
            <div className="media-state">
              <span aria-hidden="true" className="media-state__icon">
                <AdminIcon name={hasActiveFilters ? 'search' : kindIcon(defaultKindFilter === 'all' ? 'image' : defaultKindFilter)} size={20} />
              </span>
              <p className="media-state__title">
                {hasActiveFilters ? '没有匹配的素材' : '媒体库还是空的'}
              </p>
              <p className="media-state__desc">
                {hasActiveFilters
                  ? '试试其他关键词、类型或分类，或清除当前筛选。'
                  : canWrite
                    ? '上传图片、视频、音频、PDF 或 Markdown（支持拖放，也可一次选择多个文件）。'
                    : '当前账号为只读角色，暂无可用素材。'}
              </p>
              <div className="media-state__actions">
                {hasActiveFilters ? (
                  <button className="admin-btn admin-btn--sm" onClick={clearFilters} type="button">
                    清除筛选
                  </button>
                ) : null}
                {canWrite ? (
                  <button
                    className="admin-btn admin-btn--primary admin-btn--sm"
                    onClick={() => fileInputRef.current?.click()}
                    type="button"
                  >
                    <AdminIcon name="upload" size={13} />
                    上传文件
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="media-grid-scroll">
              <ul aria-busy={loading} className="media-grid" role="list">
                {media.map((asset) => {
                  const isActive = activeId === asset.id;
                  const isSelected = selectedIds.has(asset.id);
                  return (
                    <li key={asset.id}>
                      <button
                        aria-label={
                          mode === 'pick'
                            ? `${isSelected ? '取消选择' : '选择'} ${asset.filename}`
                            : `查看 ${asset.filename} 的详情`
                        }
                        aria-pressed={mode === 'pick' ? isSelected : undefined}
                        className={`media-card${isActive ? ' is-active' : ''}${
                          isSelected && mode === 'pick' ? ' is-selected' : ''
                        }`}
                        onClick={() => handleCardClick(asset)}
                        onDoubleClick={() => handleCardDoubleClick(asset)}
                        type="button"
                      >
                        <span className="media-card__thumb">
                          <MediaThumb asset={asset} />
                          {isGifAsset(asset) ? (
                            <span className="media-card__badge">GIF</span>
                          ) : null}
                          {mode === 'pick' ? (
                            <span
                              aria-hidden="true"
                              className={`media-card__check${isSelected ? ' is-checked' : ''}`}
                            >
                              {isSelected ? <AdminIcon name="check" size={12} /> : null}
                            </span>
                          ) : null}
                        </span>
                        <span className="media-card__info">
                          <span className="media-card__name" title={asset.filename}>
                            {asset.filename}
                          </span>
                          <span className="media-card__meta">
                            {mediaFormatLabel(asset.mimeType, asset.filename)} ·{' '}
                            {formatMediaSize(asset.size)}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {media.length < total ? (
                <div className="media-grid-more">
                  <button
                    className="admin-btn admin-btn--sm"
                    disabled={loadingMore || loading}
                    onClick={() => void loadMedia(filtersRef.current, { append: true })}
                    type="button"
                  >
                    {loadingMore ? '正在加载…' : `加载更多（剩余 ${total - media.length}）`}
                  </button>
                </div>
              ) : null}
              {listError ? (
                <p className="admin-form-error media-list-error" role="alert">
                  {listError}
                </p>
              ) : null}
            </div>
          )}
        </section>

        {mode === 'pick' && mobileDetailOpen ? (
          <button
            aria-label="关闭详情"
            className="media-browser__detail-scrim"
            onClick={() => setMobileDetailOpen(false)}
            type="button"
          />
        ) : null}
        <aside
          aria-label="素材详情"
          className={`media-browser__detail${
            mode === 'pick' && mobileDetailOpen ? ' is-mobile-open' : ''
          }`}
        >
          {activeAsset ? (
            <MediaDetailPanel
              asset={activeAsset}
              canWrite={canWrite}
              categoryOptions={categoryOptions}
              compact={mode === 'pick'}
              csrfToken={csrfToken}
              detailError={detailError}
              key={activeAsset.id}
              onCloseMobile={
                mode === 'pick' ? () => setMobileDetailOpen(false) : undefined
              }
              onDeleted={handleAssetDeleted}
              onNotify={showNotice}
              onUpdated={handleAssetUpdated}
            />
          ) : (
            <div className="media-detail-empty">
              <span aria-hidden="true" className="media-detail-empty__icon">
                <AdminIcon name="image" size={18} />
              </span>
              <p className="media-detail-empty__title">选择一项查看详情</p>
              <p className="media-detail-empty__desc">可预览素材、编辑信息或替换文件。</p>
            </div>
          )}
        </aside>
      </div>

      {dragging && canWrite ? (
        <div aria-hidden="true" className="media-drop-overlay">
          <span className="media-drop-overlay__card">
            <AdminIcon name="upload" size={22} />
            <strong>松开以上传到媒体库</strong>
            <span>支持图片、视频、音频、PDF 与 Markdown</span>
          </span>
        </div>
      ) : null}

      {mode === 'pick' ? (
        <footer className="media-browser__footer">
          <div className="media-browser__selection">
            <span className="media-browser__selection-count">
              {multiple
                ? `已选 ${selected.length} 项`
                : selected[0]
                  ? `已选：${selected[0].filename}`
                  : '尚未选择素材'}
            </span>
            {activeAsset ? (
              <button
                className="admin-btn admin-btn--ghost admin-btn--sm media-browser__detail-toggle"
                onClick={() => setMobileDetailOpen((open) => !open)}
                type="button"
              >
                <AdminIcon name="eye" size={13} />
                查看详情
              </button>
            ) : null}
          </div>
          <div className="media-browser__footer-actions">
            <button className="admin-btn" onClick={() => onCancel?.()} type="button">
              取消
            </button>
            <button
              className="admin-btn admin-btn--primary"
              disabled={selected.length === 0}
              onClick={() => onConfirm?.(selected)}
              type="button"
            >
              {footerConfirmLabel}
            </button>
          </div>
        </footer>
      ) : null}
    </div>
  );
}
