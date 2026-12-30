import { useEffect, useState } from 'react';
import MediaField from '@/components/media/MediaField';
import { ApiClientError, apiJson } from '@/lib/sse-client';
import {
  countTranslationGroups,
  selectOtherLanguageDocs,
  translationGroupKey,
  type LocalizedDocSummary,
} from '@/lib/multilingual-docs';
import { DEFAULT_LOCALE, LOCALE_META, LOCALES, type Locale } from '@/i18n/config';
import type { WebSearchAvailability } from '@/ai/types/search';
import { splitArticleTags } from '../ai/article-ai-context';
import type {
  EditorAvailableModel,
  EditorMetadataForm,
  EditorPostTranslation,
  EditorSettingsTab,
} from '../types';

interface EditorSettingsPanelProps {
  panel: EditorSettingsTab;
  metadata: EditorMetadataForm;
  onChange: <K extends keyof EditorMetadataForm>(key: K, value: EditorMetadataForm[K]) => void;
  postId?: string;
  csrfToken?: string;
  canWrite?: boolean;
  /** Whether the site has a complete, enabled Gitalk configuration. */
  commentsAvailable?: boolean;
  locale?: Locale;
  translations?: EditorPostTranslation[];
  translationGroupId?: string | null;
  models?: EditorAvailableModel[];
  searchAvailability?: WebSearchAvailability;
  dirty?: boolean;
  publishedAt?: string | null;
  postStatus?: 'draft' | 'published';
  canEditPublishedAt?: boolean;
  onPublishedAtChange?: (publishedAt: string | null) => void;
}

interface TranslationJobView {
  id: string;
  targetLocale: Locale;
  targetPostId?: string | null;
  status: 'queued' | 'running' | 'completed' | 'failed';
  trigger: 'manual' | 'source_published' | 'retry';
  errorMessage?: string | null;
  createdAt: string;
}

function modelKey(model: Pick<EditorAvailableModel, 'providerId' | 'modelId'>): string {
  return `${model.providerId}::${model.modelId}`;
}

function toDateTimeLocalValue(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function isActiveJob(job: TranslationJobView | undefined): boolean {
  return job?.status === 'queued' || job?.status === 'running';
}

export function EditorSettingsPanel({
  panel,
  metadata,
  onChange,
  postId,
  csrfToken,
  canWrite = true,
  commentsAvailable = false,
  locale = 'zh-CN',
  translations = [],
  translationGroupId,
  models = [],
  searchAvailability,
  dirty = false,
  publishedAt = null,
  postStatus = 'draft',
  canEditPublishedAt = false,
  onPublishedAtChange,
}: EditorSettingsPanelProps) {
  const tags = splitArticleTags(metadata.tagsText);
  const coverUrl = metadata.coverImage.trim();
  const showCover = coverUrl.length > 0;
  const [translateBusy, setTranslateBusy] = useState<{
    locale: Locale;
    mode: 'manual' | 'ai' | 'retranslate';
  } | null>(null);
  const [translateError, setTranslateError] = useState<string | null>(null);
  const [selectedModelKey, setSelectedModelKey] = useState('');
  const [optimize, setOptimize] = useState(true);
  const [useSearch, setUseSearch] = useState(false);
  const [instructions, setInstructions] = useState('');
  const [translationJobs, setTranslationJobs] = useState<TranslationJobView[]>([]);
  const [allLocalePosts, setAllLocalePosts] = useState<LocalizedDocSummary[]>([]);
  const [attachBusyId, setAttachBusyId] = useState<string | null>(null);
  const [publishedAtInput, setPublishedAtInput] = useState(() => toDateTimeLocalValue(publishedAt));
  const [publishedAtBusy, setPublishedAtBusy] = useState(false);
  const [publishedAtError, setPublishedAtError] = useState<string | null>(null);
  const [publishedAtNotice, setPublishedAtNotice] = useState<string | null>(null);
  const savedPublishedAtInput = toDateTimeLocalValue(publishedAt);
  const publishedAtDirty = publishedAtInput !== savedPublishedAtInput;
  const availableModels = models.filter((model) => model.available);
  const selectedModel =
    availableModels.find((model) => modelKey(model) === selectedModelKey) ??
    availableModels[0] ??
    null;
  const searchAvailable = searchAvailability?.available === true;
  const translateDisabled = translateBusy !== null || dirty;
  const missingLocales = LOCALES.filter(
    (item) => item !== locale && !translations.some((entry) => entry.locale === item),
  );
  const latestJobByLocale = new Map<Locale, TranslationJobView>();
  for (const job of translationJobs) {
    if (!latestJobByLocale.has(job.targetLocale)) latestJobByLocale.set(job.targetLocale, job);
  }
  const visibleJobStates = LOCALES.map((target) => latestJobByLocale.get(target)).filter(
    (job): job is TranslationJobView =>
      Boolean(job) && (isActiveJob(job) || job?.status === 'failed'),
  );
  const otherLocalePosts = postId
    ? selectOtherLanguageDocs(allLocalePosts, {
        currentId: postId,
        currentLocale: locale,
        currentGroupId: translationGroupId ?? postId,
      })
    : [];
  const translationGroupSizes = countTranslationGroups(allLocalePosts);
  const occupiedLocales = new Set(translations.map((entry) => entry.locale));

  useEffect(() => {
    if (!postId) return;
    let cancelled = false;
    let timer: number | undefined;
    const load = async () => {
      try {
        const result = await apiJson<{ jobs: TranslationJobView[] }>(
          `/api/posts/${encodeURIComponent(postId)}/translate`,
        );
        if (cancelled) return;
        setTranslationJobs(result.jobs ?? []);
        if ((result.jobs ?? []).some((job) => isActiveJob(job))) {
          timer = window.setTimeout(() => void load(), 4000);
        }
      } catch {
        // Job status is supplementary; keep the editor usable if it fails.
      }
    };
    void load();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [postId]);

  useEffect(() => {
    if (!postId || panel !== 'translation') return;
    let cancelled = false;
    const load = async () => {
      try {
        const result = await apiJson<{ posts: LocalizedDocSummary[] }>('/api/posts?limit=200');
        if (cancelled) return;
        setAllLocalePosts(result.posts ?? []);
      } catch {
        if (!cancelled) setAllLocalePosts([]);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [locale, panel, postId, translationGroupId]);

  useEffect(() => {
    setPublishedAtInput(toDateTimeLocalValue(publishedAt));
  }, [publishedAt]);

  async function savePublishedAt(): Promise<void> {
    if (!postId || !csrfToken || !canEditPublishedAt || publishedAtBusy) return;
    const raw = publishedAtInput.trim();
    let nextPublishedAt: string | null = null;
    if (raw) {
      const parsed = new Date(raw);
      if (Number.isNaN(parsed.getTime())) {
        setPublishedAtError('请输入有效的发布时间。');
        return;
      }
      nextPublishedAt = parsed.toISOString();
    } else if (postStatus !== 'draft') {
      setPublishedAtError('已发布文章必须保留发布时间。');
      return;
    }
    setPublishedAtBusy(true);
    setPublishedAtError(null);
    setPublishedAtNotice(null);
    try {
      const result = await apiJson<{ post: { publishedAt?: string | null } }>(
        `/api/posts/${encodeURIComponent(postId)}`,
        {
          method: 'PUT',
          csrfToken,
          body: JSON.stringify({ publishedAt: nextPublishedAt }),
        },
      );
      const saved = result.post.publishedAt ?? null;
      setPublishedAtInput(toDateTimeLocalValue(saved));
      setPublishedAtNotice('发布时间已更新，不会生成新的内容版本。');
      onPublishedAtChange?.(saved);
    } catch (caught) {
      setPublishedAtError(
        caught instanceof ApiClientError ? caught.message : '保存发布时间失败，请稍后重试。',
      );
    } finally {
      setPublishedAtBusy(false);
    }
  }

  async function waitForPostTranslationJob(jobId: string): Promise<TranslationJobView> {
    if (!postId) throw new Error('缺少文章标识，无法查询翻译任务。');
    const deadline = Date.now() + 5 * 60_000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => window.setTimeout(resolve, 1200));
      let result: { jobs: TranslationJobView[] };
      try {
        result = await apiJson<{ jobs: TranslationJobView[] }>(
          `/api/posts/${encodeURIComponent(postId)}/translate`,
        );
      } catch (caught) {
        if (Date.now() < deadline) continue;
        throw caught;
      }
      const jobs = result.jobs ?? [];
      setTranslationJobs(jobs);
      const job = jobs.find((entry) => entry.id === jobId);
      if (!job) throw new Error('翻译任务未找到，请稍后在语言版本区重试。');
      if (job.status === 'completed') return job;
      if (job.status === 'failed') throw new Error(job.errorMessage || 'AI 翻译失败。');
    }
    throw new Error('翻译仍在后台进行，请稍后返回此页查看任务状态。');
  }

  async function attachTranslation(entry: LocalizedDocSummary): Promise<void> {
    if (!postId || !csrfToken || attachBusyId) return;
    if (dirty) {
      setTranslateError('请先保存草稿，再关联译文。');
      return;
    }
    setAttachBusyId(entry.id);
    setTranslateError(null);
    try {
      await apiJson(`/api/posts/${encodeURIComponent(postId)}/translation-attach`, {
        method: 'POST',
        csrfToken,
        body: JSON.stringify({ targetId: entry.id }),
      });
      window.location.reload();
    } catch (caught) {
      setTranslateError(
        caught instanceof ApiClientError ? caught.message : '关联译文失败，请稍后重试。',
      );
    } finally {
      setAttachBusyId(null);
    }
  }

  async function createTranslation(target: Locale): Promise<void> {
    if (!postId || !csrfToken || translateBusy || dirty) return;
    setTranslateBusy({ locale: target, mode: 'manual' });
    setTranslateError(null);
    try {
      const result = await apiJson<{ post: { id: string }; created: boolean }>(
        `/api/posts/${encodeURIComponent(postId)}/translations`,
        { method: 'POST', csrfToken, body: JSON.stringify({ locale: target }) },
      );
      window.location.assign(`/admin/posts/${encodeURIComponent(result.post.id)}/edit`);
    } catch (caught) {
      setTranslateError(caught instanceof ApiClientError ? caught.message : '创建译文失败，请稍后重试。');
      setTranslateBusy(null);
    }
  }

  async function requestAiTranslation(
    target: Locale,
    mode: 'ai' | 'retranslate',
  ): Promise<void> {
    if (!postId || !csrfToken || translateBusy || dirty) return;
    if (!selectedModel) {
      setTranslateError('当前没有可用 AI 模型，请先在 AI 设置中配置 Provider 与密钥。');
      return;
    }
    setTranslateBusy({ locale: target, mode });
    setTranslateError(null);
    try {
      const result = await apiJson<{ job: TranslationJobView }>(
        `/api/posts/${encodeURIComponent(postId)}/translate`,
        {
          method: 'POST',
          csrfToken,
          body: JSON.stringify({
            locale: target,
            ...(mode === 'retranslate' ? { retranslate: true } : {}),
            providerId: selectedModel.providerId,
            modelId: selectedModel.modelId,
            optimize,
            useSearch: searchAvailable && useSearch,
            ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
          }),
        },
      );
      setTranslationJobs((jobs) => [
        result.job,
        ...jobs.filter((job) => job.id !== result.job.id),
      ]);
      const finished = await waitForPostTranslationJob(result.job.id);
      if (!finished.targetPostId) throw new Error('翻译完成但未找到译文草稿。');
      window.location.assign(
        `/admin/posts/${encodeURIComponent(finished.targetPostId)}/edit`,
      );
    } catch (caught) {
      setTranslateError(caught instanceof Error ? caught.message : 'AI 翻译失败，请稍后重试。');
    } finally {
      setTranslateBusy(null);
    }
  }

  async function createAiTranslation(target: Locale): Promise<void> {
    await requestAiTranslation(target, 'ai');
  }

  async function retranslateTranslation(target: Locale): Promise<void> {
    await requestAiTranslation(target, 'retranslate');
  }

  return (
    <div className="editor-settings" data-panel={panel}>
      <section
        className="editor-settings-section"
        hidden={panel !== 'translation'}
      >
        {postId && csrfToken && (
          <>
          <div className="editor-settings-section-head">
            <h3 className="editor-settings-section-title">语言版本</h3>
            <span className="editor-settings-meta">
              {LOCALE_META[locale].label} · {translations.length}/{LOCALES.length}
            </span>
          </div>
          {visibleJobStates.length > 0 && (
            <ul aria-live="polite" className="editor-translation-jobs">
              {visibleJobStates.map((job) => (
                <li className={`editor-translation-job is-${job.status}`} key={job.id}>
                  <span className="editor-locale-code">
                    {LOCALE_META[job.targetLocale].shortLabel}
                  </span>
                  <span>
                    {job.status === 'failed'
                      ? `${LOCALE_META[job.targetLocale].label} 翻译失败${
                          job.errorMessage ? `：${job.errorMessage}` : ''
                        }`
                      : `${LOCALE_META[job.targetLocale].label} 正在后台翻译…`}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {translations.length > 0 && (
            <ul className="editor-locale-list">
              {translations.map((entry) => {
                const isOriginal = Boolean(translationGroupId) && entry.id === translationGroupId;
                const retranslating =
                  translateBusy?.locale === entry.locale && translateBusy.mode === 'retranslate';
                const jobActive = isActiveJob(latestJobByLocale.get(entry.locale));
                return (
                  <li className="editor-locale-row" key={entry.id}>
                    <a
                      className={`editor-locale-link${entry.id === postId ? ' is-current' : ''}`}
                      href={`/admin/posts/${encodeURIComponent(entry.id)}/edit`}
                      onClick={(event) => {
                        if (!dirty) return;
                        event.preventDefault();
                        setTranslateError('请先保存草稿，再切换语言版本。');
                      }}
                      title={entry.title}
                    >
                      <span className="editor-locale-code">{LOCALE_META[entry.locale].shortLabel}</span>
                      <span className="editor-locale-title">{entry.title || '未命名文章'}</span>
                      <span className="editor-locale-state">
                        {entry.id === postId
                          ? '当前'
                          : entry.status === 'published'
                            ? entry.hasUnpublishedChanges
                              ? '有修改'
                              : '已发布'
                            : '草稿'}
                      </span>
                    </a>
                    {!isOriginal && selectedModel && (
                      <button
                        className="admin-btn admin-btn--sm editor-locale-retranslate"
                        disabled={translateBusy !== null || dirty || jobActive}
                        onClick={() => void retranslateTranslation(entry.locale)}
                        title={
                          dirty
                            ? '请先保存草稿，再用原文重新生成译文'
                            : '以原文当前内容重新生成该语言草稿；只更新译文，不覆盖原文，不自动发布'
                        }
                        type="button"
                      >
                        {retranslating || jobActive ? '翻译中…' : '重新翻译'}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {missingLocales.length > 0 && (
            <ul className="editor-locale-list">
              {missingLocales.map((target) => {
                const aiBusy = translateBusy?.locale === target && translateBusy.mode === 'ai';
                const manualBusy = translateBusy?.locale === target && translateBusy.mode === 'manual';
                const jobActive = isActiveJob(latestJobByLocale.get(target));
                return (
                  <li className="editor-locale-missing" key={target}>
                    <span className="editor-locale-missing-label">
                      <span className="editor-locale-code">{LOCALE_META[target].shortLabel}</span>
                      {LOCALE_META[target].label}
                    </span>
                    {selectedModel ? (
                      <button
                        className="admin-btn admin-btn--sm editor-locale-create"
                        disabled={translateDisabled || jobActive}
                        onClick={() => void createAiTranslation(target)}
                        title={
                          dirty
                            ? '请先保存草稿，再创建译文'
                            : `AI 自动识别语言并生成${LOCALE_META[target].label}草稿`
                        }
                        type="button"
                      >
                        {aiBusy || jobActive ? '翻译中…' : 'AI 翻译'}
                      </button>
                    ) : (
                      <button
                        className="admin-btn admin-btn--sm"
                        disabled={translateDisabled}
                        onClick={() => void createTranslation(target)}
                        title={
                          dirty
                            ? '请先保存草稿，再创建译文'
                            : `复制当前已保存版本为${LOCALE_META[target].label}草稿`
                        }
                        type="button"
                      >
                        {manualBusy ? '复制中…' : '复制'}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {otherLocalePosts.length > 0 && (
            <div className="editor-locale-other">
              <div className="editor-locale-other-head">
                <span className="editor-settings-label">其他语言文章</span>
                <span className="editor-settings-meta">{otherLocalePosts.length}</span>
              </div>
              <p className="editor-locale-hint">
                可直接打开；独立文章可关联为当前翻译组的译文，关联只调整翻译组归属，不修改内容或发布状态。
              </p>
              <ul className="editor-locale-list">
                {otherLocalePosts.map((entry) => {
                  const entryLocale = entry.locale ?? DEFAULT_LOCALE;
                  const groupSize = translationGroupSizes.get(translationGroupKey(entry)) ?? 1;
                  const independent = groupSize === 1;
                  const localeOccupied = occupiedLocales.has(entryLocale);
                  const attachable = independent && !localeOccupied;
                  const attaching = attachBusyId === entry.id;
                  return (
                    <li className="editor-locale-row" key={entry.id}>
                      <a
                        className="editor-locale-link"
                        href={`/admin/posts/${encodeURIComponent(entry.id)}/edit`}
                        onClick={(event) => {
                          if (!dirty) return;
                          event.preventDefault();
                          setTranslateError('请先保存草稿，再切换到其他语言文章。');
                        }}
                        title={entry.title}
                      >
                        <span className="editor-locale-code">
                          {LOCALE_META[entryLocale].shortLabel}
                        </span>
                        <span className="editor-locale-title">{entry.title || '未命名文章'}</span>
                        <span className="editor-locale-state">
                          {entry.status === 'published' ? '已发布' : '草稿'}
                        </span>
                      </a>
                      <button
                        className="admin-btn admin-btn--sm editor-locale-retranslate"
                        disabled={!attachable || dirty || attachBusyId !== null}
                        onClick={() => void attachTranslation(entry)}
                        title={
                          dirty
                            ? '请先保存草稿，再关联译文。'
                            : localeOccupied
                              ? `当前翻译组已存在${LOCALE_META[entryLocale].label}版本。`
                              : !independent
                                ? '该文章已属于其他翻译组，不能直接关联。'
                                : '关联为当前翻译组的译文；不会修改内容或发布状态。'
                        }
                        type="button"
                      >
                        {attaching ? '关联中…' : '关联'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {missingLocales.length > 0 && selectedModel && (
            <details className="editor-translate-more">
              <summary>翻译设置</summary>
              <div className="editor-translate-fields">
                <label className="editor-settings-field">
                  <span className="editor-settings-label">AI 模型</span>
                  <select
                    aria-label="翻译模型"
                    className="admin-input"
                    disabled={translateBusy !== null}
                    onChange={(event) => setSelectedModelKey(event.target.value)}
                    value={modelKey(selectedModel)}
                  >
                    {availableModels.map((model) => (
                      <option key={modelKey(model)} value={modelKey(model)}>
                        {model.label} · {model.providerName}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="editor-translate-options">
                  <label className="editor-translate-check">
                    <input
                      checked={optimize}
                      disabled={translateBusy !== null}
                      onChange={(event) => setOptimize(event.target.checked)}
                      type="checkbox"
                    />
                    优化润色
                  </label>
                  {searchAvailable && (
                    <label
                      className="editor-translate-check"
                      title={`使用 ${searchAvailability?.providerName ?? 'DeepSeek'} 官方搜索辅助翻译，按成功请求计费`}
                    >
                      <input
                        checked={useSearch}
                        disabled={translateBusy !== null}
                        onChange={(event) => setUseSearch(event.target.checked)}
                        type="checkbox"
                      />
                      DeepSeek 搜索
                    </label>
                  )}
                </div>
                <input
                  aria-label="翻译要求"
                  className="admin-input"
                  disabled={translateBusy !== null}
                  maxLength={2000}
                  onChange={(event) => setInstructions(event.target.value)}
                  placeholder="翻译要求（可选）：术语、语气或格式偏好"
                  value={instructions}
                />
              </div>
            </details>
          )}
          {missingLocales.length > 0 && !selectedModel && (
            <p className="editor-locale-hint">
              当前没有可用 AI 模型，将复制当前版本作为草稿；在 AI 设置中配置 Provider 与密钥后即可自动检测语言并翻译。
            </p>
          )}
          {dirty && missingLocales.length > 0 && (
            <p className="editor-locale-hint">请先保存草稿，再创建译文。</p>
          )}
          {translateError && (
            <p className="editor-locale-error" role="alert">
              {translateError}
            </p>
          )}
          </>
        )}
      </section>
      <section className="editor-settings-section" hidden={panel !== 'article'}>
        <div className="editor-settings-section-head">
          <h3 className="editor-settings-section-title">摘要</h3>
          <span className="editor-settings-meta">{metadata.excerpt.length}/1000</span>
        </div>
        <textarea
          aria-label="摘要"
          className="admin-input editor-settings-textarea"
          maxLength={1000}
          onChange={(event) => onChange('excerpt', event.target.value)}
          placeholder="1–2 句话概括，显示在列表与分享卡片"
          value={metadata.excerpt}
        />
      </section>

      {canEditPublishedAt && (
        <section className="editor-settings-section" hidden={panel !== 'article'}>
          <div className="editor-settings-section-head">
            <h3 className="editor-settings-section-title">发布时间</h3>
            <span className="editor-settings-meta">
              {postStatus === 'published'
                ? '已发布'
                : publishedAt
                  ? '草稿 · 已预设'
                  : '草稿 · 发布时记录'}
            </span>
          </div>
          <div className="editor-settings-fields">
            <label className="editor-settings-field">
              <span className="editor-settings-label">公开时间（本机时区）</span>
              <input
                aria-label="文章发布时间"
                className="admin-input"
                disabled={publishedAtBusy}
                onChange={(event) => {
                  setPublishedAtInput(event.target.value);
                  setPublishedAtError(null);
                  setPublishedAtNotice(null);
                }}
                step={1}
                type="datetime-local"
                value={publishedAtInput}
              />
            </label>
            <div className="editor-publish-time-actions">
              <button
                className="admin-btn admin-btn--sm"
                disabled={
                  publishedAtBusy ||
                  !publishedAtDirty ||
                  (postStatus === 'published' && !publishedAtInput.trim())
                }
                onClick={() => void savePublishedAt()}
                title="只更新文章发布时间，不生成新的内容版本"
                type="button"
              >
                {publishedAtBusy ? '保存中…' : '保存时间'}
              </button>
              <span className="editor-settings-meta">
                {postStatus === 'published'
                  ? '立即影响公开排序与可见性'
                  : '草稿可留空；首次发布时使用当前时间'}
              </span>
            </div>
          </div>
          <p className="editor-locale-hint">
            按本机时区显示。未来时间会延后已发布文章的公开；过去的较早时间会调整归档与列表位置。修改时间不会生成新的内容版本。
          </p>
          {postStatus === 'published' && !publishedAtInput.trim() && (
            <p className="editor-locale-error" role="alert">
              已发布文章必须保留发布时间。
            </p>
          )}
          {publishedAtError && (
            <p className="editor-locale-error" role="alert">
              {publishedAtError}
            </p>
          )}
          {publishedAtNotice && (
            <p className="editor-locale-hint" role="status">
              {publishedAtNotice}
            </p>
          )}
        </section>
      )}

      <section className="editor-settings-section" hidden={panel !== 'article'}>
        <div className="editor-settings-section-head">
          <h3 className="editor-settings-section-title">归档</h3>
          <span className="editor-settings-meta">
            {tags.length > 0 ? `${tags.length}/20 标签` : '未添加标签'}
          </span>
        </div>
        <div className="editor-settings-fields">
          <label className="editor-settings-field">
            <span className="editor-settings-label">分类</span>
            <input
              className="admin-input"
              maxLength={80}
              onChange={(event) => onChange('category', event.target.value)}
              placeholder="例如：AI 笔记"
              value={metadata.category}
            />
          </label>
          <label className="editor-settings-field">
            <span className="editor-settings-label">标签</span>
            <input
              className="admin-input"
              onChange={(event) => onChange('tagsText', event.target.value)}
              placeholder="用逗号分隔，如 agent, writing"
              value={metadata.tagsText}
            />
          </label>
          {tags.length > 0 && (
            <div aria-label="已添加的标签" className="editor-settings-tags">
              {tags.map((tag) => (
                <span className="editor-settings-tag" key={tag}>
                  #{tag}
                </span>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="editor-settings-section" hidden={panel !== 'article'}>
        <div className="editor-settings-section-head">
          <h3 className="editor-settings-section-title">封面</h3>
          <span className="editor-settings-meta">{showCover ? '已设置' : '未设置'}</span>
        </div>
        <MediaField
          accept={['image']}
          canWrite={canWrite && Boolean(csrfToken)}
          csrfToken={csrfToken ?? ''}
          onChange={(value) => onChange('coverImage', value)}
          pickerTitle="选择文章封面"
          placeholder="/api/media/…/content 或 https://…"
          value={metadata.coverImage}
        />
        <div className="editor-settings-fields">
          <label className="editor-settings-field">
            <span className="editor-settings-label">替代文本</span>
            <input
              className="admin-input"
              maxLength={300}
              onChange={(event) => onChange('coverAlt', event.target.value)}
              placeholder="描述封面内容"
              value={metadata.coverAlt}
            />
          </label>
        </div>
      </section>

      <section className="editor-settings-section" hidden={panel !== 'article'}>
        <div className="editor-settings-section-head">
          <h3 className="editor-settings-section-title">展示</h3>
        </div>
        <label className="editor-feature-toggle">
          <span className="editor-feature-copy">
            <span className="editor-feature-title">设为精选文章</span>
          </span>
          <input
            checked={metadata.featured}
            className="editor-switch-input"
            onChange={(event) => onChange('featured', event.target.checked)}
            type="checkbox"
          />
          <span aria-hidden="true" className="editor-switch" />
        </label>
        <label
          className={`editor-feature-toggle${commentsAvailable && canWrite ? '' : ' is-disabled'}`}
          title={
            commentsAvailable
              ? '控制当前文章底部是否显示评论区'
              : '站点尚未配置并启用 Gitalk，请先到后台 Settings → 评论 完成配置'
          }
        >
          <span className="editor-feature-copy">
            <span className="editor-feature-title">启用评论区</span>
            <span className="editor-feature-hint">
              {commentsAvailable
                ? '在文章底部显示 Gitalk 讨论区；关闭后本文不加载评论组件。'
                : '站点尚未配置并启用 Gitalk，请先到 Settings → 评论 完成配置。'}
            </span>
          </span>
          <input
            checked={Boolean(metadata.commentsEnabled)}
            className="editor-switch-input"
            disabled={!commentsAvailable || !canWrite}
            onChange={(event) => onChange('commentsEnabled', event.target.checked)}
            type="checkbox"
          />
          <span aria-hidden="true" className="editor-switch" />
        </label>
      </section>
    </div>
  );
}
