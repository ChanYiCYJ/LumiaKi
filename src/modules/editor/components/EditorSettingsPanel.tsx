import { useState } from 'react';
import MediaField from '@/components/media/MediaField';
import { ApiClientError, apiJson } from '@/lib/sse-client';
import { LOCALE_META, LOCALES, type Locale } from '@/i18n/config';
import type { WebSearchAvailability } from '@/ai/types/search';
import { splitArticleTags } from '../ai/article-ai-context';
import type { EditorAvailableModel, EditorMetadataForm, EditorPostTranslation } from '../types';

interface EditorSettingsPanelProps {
  metadata: EditorMetadataForm;
  onChange: <K extends keyof EditorMetadataForm>(key: K, value: EditorMetadataForm[K]) => void;
  postId?: string;
  csrfToken?: string;
  canWrite?: boolean;
  locale?: Locale;
  translations?: EditorPostTranslation[];
  models?: EditorAvailableModel[];
  searchAvailability?: WebSearchAvailability;
  dirty?: boolean;
}

function modelKey(model: Pick<EditorAvailableModel, 'providerId' | 'modelId'>): string {
  return `${model.providerId}::${model.modelId}`;
}

export function EditorSettingsPanel({
  metadata,
  onChange,
  postId,
  csrfToken,
  canWrite = true,
  locale = 'zh-CN',
  translations = [],
  models = [],
  searchAvailability,
  dirty = false,
}: EditorSettingsPanelProps) {
  const tags = splitArticleTags(metadata.tagsText);
  const coverUrl = metadata.coverImage.trim();
  const showCover = coverUrl.length > 0;
  const [translateBusy, setTranslateBusy] = useState<{
    locale: Locale;
    mode: 'manual' | 'ai';
  } | null>(null);
  const [translateError, setTranslateError] = useState<string | null>(null);
  const [selectedModelKey, setSelectedModelKey] = useState('');
  const [optimize, setOptimize] = useState(true);
  const [useSearch, setUseSearch] = useState(false);
  const [instructions, setInstructions] = useState('');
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

  async function createAiTranslation(target: Locale): Promise<void> {
    if (!postId || !csrfToken || translateBusy || dirty) return;
    if (!selectedModel) {
      setTranslateError('当前没有可用 AI 模型，请先在 AI 设置中配置 Provider 与密钥。');
      return;
    }
    setTranslateBusy({ locale: target, mode: 'ai' });
    setTranslateError(null);
    try {
      const result = await apiJson<{ post: { id: string }; created: boolean }>(
        `/api/posts/${encodeURIComponent(postId)}/translate`,
        {
          method: 'POST',
          csrfToken,
          body: JSON.stringify({
            locale: target,
            providerId: selectedModel.providerId,
            modelId: selectedModel.modelId,
            optimize,
            useSearch: searchAvailable && useSearch,
            ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
          }),
        },
      );
      window.location.assign(`/admin/posts/${encodeURIComponent(result.post.id)}/edit`);
    } catch (caught) {
      setTranslateError(
        caught instanceof ApiClientError ? caught.message : 'AI 翻译失败，请稍后重试。',
      );
      setTranslateBusy(null);
    }
  }

  return (
    <div className="editor-settings">
      {postId && csrfToken && (
        <section className="editor-settings-section">
          <div className="editor-settings-section-head">
            <h3 className="editor-settings-section-title">语言版本</h3>
            <span className="editor-settings-meta">{LOCALE_META[locale].label}</span>
          </div>
          {translations.length > 0 && (
            <ul className="editor-locale-list">
              {translations.map((entry) => (
                <li key={entry.id}>
                  <a
                    className={`editor-locale-link${entry.id === postId ? ' is-current' : ''}`}
                    href={`/admin/posts/${encodeURIComponent(entry.id)}/edit`}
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
                </li>
              ))}
            </ul>
          )}
          {missingLocales.length > 0 && (
            <ul className="editor-locale-list">
              {missingLocales.map((target) => {
                const aiBusy = translateBusy?.locale === target && translateBusy.mode === 'ai';
                const manualBusy = translateBusy?.locale === target && translateBusy.mode === 'manual';
                return (
                  <li className="editor-locale-missing" key={target}>
                    <span className="editor-locale-missing-label">
                      <span className="editor-locale-code">{LOCALE_META[target].shortLabel}</span>
                      {LOCALE_META[target].label}
                    </span>
                    {selectedModel ? (
                      <button
                        className="admin-btn admin-btn--sm editor-locale-create"
                        disabled={translateDisabled}
                        onClick={() => void createAiTranslation(target)}
                        title={
                          dirty
                            ? '请先保存草稿，再创建译文'
                            : `AI 自动识别语言并生成${LOCALE_META[target].label}草稿`
                        }
                        type="button"
                      >
                        {aiBusy ? '翻译中…' : 'AI 翻译'}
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
        </section>
      )}
      <section className="editor-settings-section">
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

      <section className="editor-settings-section">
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

      <section className="editor-settings-section">
        <div className="editor-settings-section-head">
          <h3 className="editor-settings-section-title">封面</h3>
          <span className="editor-settings-meta">{showCover ? '已设置' : '未设置'}</span>
        </div>
        <MediaField
          accept={['image']}
          canWrite={canWrite && Boolean(csrfToken)}
          csrfToken={csrfToken ?? ''}
          hint="从媒体库选择封面，或直接上传新图；所有引用共用同一份媒体资源。"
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

      <section className="editor-settings-section">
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
      </section>
    </div>
  );
}
