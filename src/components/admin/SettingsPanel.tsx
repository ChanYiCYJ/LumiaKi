import { useId, useState } from 'react';
import { ApiClientError, apiJson } from '@/lib/sse-client';
import type { AdminSiteSettings } from '@/server/services/site-settings-service';
import { AdminIcon } from './AdminIcon';

type SettingsSection = 'general' | 'appearance' | 'seo' | 'social' | 'writing' | 'gitalk' | 'advanced';
type SiteNameSource = 'database' | 'environment' | 'default';

interface SettingsPanelProps {
  initialSettings: AdminSiteSettings;
  initialSiteNameSource: SiteNameSource;
  csrfToken: string;
  canEdit: boolean;
}

const sections: Array<{ id: SettingsSection; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'seo', label: 'SEO' },
  { id: 'social', label: 'Social' },
  { id: 'writing', label: 'Writing' },
  { id: 'gitalk', label: 'Gitalk' },
  { id: 'advanced', label: 'Advanced' },
];

const editableKeys = [
  'siteName',
  'description',
  'authorName',
  'language',
  'timezone',
  'defaultTheme',
  'socialLinks',
  'gitalk',
] as const;

const sourceLabels: Record<SiteNameSource, string> = {
  database: 'D1 site_settings',
  environment: '环境变量 SITE_NAME',
  default: '内置默认值',
};

const themes: Array<{ value: AdminSiteSettings['defaultTheme']; label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
];

function validationMessage(value: AdminSiteSettings): string | null {
  if (!value.siteName.trim()) return '请输入站点名称。';
  if (value.language.trim().length < 2) return '语言代码至少需要 2 个字符。';
  if (!value.timezone.trim()) return '请输入时区。';
  for (const [index, link] of value.socialLinks.entries()) {
    if (!link.label.trim() || !link.url.trim()) {
      return `第 ${index + 1} 条社交链接需要同时填写标签和 URL。`;
    }
    if (!/^https?:\/\//i.test(link.url.trim())) {
      return `第 ${index + 1} 条社交链接的 URL 需要以 http:// 或 https:// 开头。`;
    }
  }
  const gitalk = value.gitalk;
  if (gitalk.proxy.trim() && !gitalk.proxy.startsWith('/') && !/^https?:\/\//i.test(gitalk.proxy.trim())) {
    return 'Gitalk 代理地址需要以 / 或 http(s):// 开头。';
  }
  if (gitalk.enabled) {
    if (!gitalk.clientID.trim()) return '启用 Gitalk 前请填写 GitHub OAuth App Client ID。';
    if (!gitalk.hasClientSecret && !gitalk.clientSecret.trim()) {
      return '启用 Gitalk 前请填写 Client Secret，或先在环境变量中配置。';
    }
    if (!gitalk.owner.trim()) return '启用 Gitalk 前请填写 GitHub 仓库 Owner。';
    if (!gitalk.repo.trim()) return '启用 Gitalk 前请填写 GitHub 仓库名称。';
  }
  return null;
}

/**
 * Settings are split into editable groups requested for the admin redesign.
 * Only real site_settings keys are editable; SEO/Advanced show derived
 * information instead of inventing fields that nothing consumes.
 */
export default function SettingsPanel({
  initialSettings,
  initialSiteNameSource,
  csrfToken,
  canEdit,
}: SettingsPanelProps) {
  const [active, setActive] = useState<SettingsSection>('general');
  const [saved, setSaved] = useState(initialSettings);
  const [draft, setDraft] = useState(initialSettings);
  const [siteNameSource, setSiteNameSource] = useState<SiteNameSource>(initialSiteNameSource);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const uid = useId();
  const tabListId = `${uid}-tablist`;

  const dirtyKeys = editableKeys.filter(
    (key) => JSON.stringify(draft[key]) !== JSON.stringify(saved[key]),
  );
  const dirty = dirtyKeys.length > 0;
  const formError = canEdit ? validationMessage(draft) : null;
  const isEditableSection =
    active === 'general' ||
    active === 'appearance' ||
    active === 'social' ||
    active === 'writing' ||
    active === 'gitalk';

  function update<K extends keyof AdminSiteSettings>(key: K, value: AdminSiteSettings[K]): void {
    setDraft((current) => ({ ...current, [key]: value }));
    setSaveError(null);
    setFlash(null);
  }

  function updateSocial(index: number, field: 'label' | 'url', value: string): void {
    setDraft((current) => ({
      ...current,
      socialLinks: current.socialLinks.map((link, itemIndex) =>
        itemIndex === index ? { ...link, [field]: value } : link,
      ),
    }));
    setSaveError(null);
    setFlash(null);
  }

  function updateGitalk<K extends keyof AdminSiteSettings['gitalk']>(
    key: K,
    value: AdminSiteSettings['gitalk'][K],
  ): void {
    setDraft((current) => ({ ...current, gitalk: { ...current.gitalk, [key]: value } }));
    setSaveError(null);
    setFlash(null);
  }

  function addSocial(): void {
    setDraft((current) => ({
      ...current,
      socialLinks: [...current.socialLinks, { label: '', url: '' }],
    }));
    setSaveError(null);
    setFlash(null);
  }

  function removeSocial(index: number): void {
    setDraft((current) => ({
      ...current,
      socialLinks: current.socialLinks.filter((_, itemIndex) => itemIndex !== index),
    }));
    setSaveError(null);
    setFlash(null);
  }

  async function save(): Promise<void> {
    const message = validationMessage(draft);
    if (message) {
      setSaveError(message);
      return;
    }
    const patch: Record<string, unknown> = {};
    for (const key of dirtyKeys) {
      if (key === 'gitalk') {
        // configured/hasClientSecret are server-derived status fields and are
        // intentionally not accepted by the update schema.
        const g = draft.gitalk;
        patch.gitalk = {
          enabled: g.enabled,
          clientID: g.clientID,
          clientSecret: g.clientSecret,
          repo: g.repo,
          owner: g.owner,
          admin: g.admin,
          labels: g.labels,
          language: g.language,
          proxy: g.proxy,
          distractionFreeMode: g.distractionFreeMode,
        };
      } else {
        patch[key] = draft[key];
      }
    }
    if (Object.keys(patch).length === 0) return;
    setBusy(true);
    setSaveError(null);
    setFlash(null);
    try {
      const result = await apiJson<{ settings: AdminSiteSettings }>('/api/admin/settings', {
        method: 'PUT',
        csrfToken,
        body: JSON.stringify(patch),
      });
      setSaved(result.settings);
      setDraft(result.settings);
      if ('siteName' in patch) setSiteNameSource('database');
      setFlash('设置已保存');
    } catch (caught) {
      setSaveError(caught instanceof ApiClientError ? caught.message : '保存设置失败，请稍后重试。');
    } finally {
      setBusy(false);
    }
  }

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number): void {
    let next = index;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      next = (index + 1) % sections.length;
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      next = (index - 1 + sections.length) % sections.length;
    } else if (event.key === 'Home') {
      next = 0;
    } else if (event.key === 'End') {
      next = sections.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const target = sections[next];
    if (!target) return;
    setActive(target.id);
    window.setTimeout(() => {
      document.getElementById(`settings-tab-${target.id}`)?.focus();
    }, 0);
  }

  const errorText = formError ?? saveError;
  const gitalkDraftComplete = Boolean(
    draft.gitalk.clientID.trim() &&
      draft.gitalk.repo.trim() &&
      draft.gitalk.owner.trim() &&
      (draft.gitalk.hasClientSecret || draft.gitalk.clientSecret.trim()),
  );

  return (
    <div className="admin-settings-layout">
      <nav aria-label="设置分组" className="admin-settings-nav">
        <p className="admin-nav-label admin-settings-nav-label">Settings</p>
        <div aria-label="设置分组" aria-orientation="vertical" className="admin-settings-tabs" id={tabListId} role="tablist">
          {sections.map((section, index) => (
            <button
              aria-controls={`settings-panel-${section.id}`}
              aria-selected={active === section.id}
              className="admin-settings-tab"
              id={`settings-tab-${section.id}`}
              key={section.id}
              onClick={() => setActive(section.id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              role="tab"
              tabIndex={active === section.id ? 0 : -1}
              type="button"
            >
              {section.label}
            </button>
          ))}
        </div>
      </nav>

      <div className="admin-settings-panel">
        {flash && (
          <p aria-live="polite" className="admin-form-success admin-settings-flash" role="status">
            {flash}
          </p>
        )}

        {active === 'general' && (
          <section
            aria-labelledby="settings-tab-general"
            className="admin-settings-section"
            id="settings-panel-general"
            role="tabpanel"
          >
            <div className="admin-settings-head">
              <h2 className="admin-settings-title">General</h2>
              <p className="admin-settings-description">站点名称与简介，用于站点身份与 AI 上下文。</p>
            </div>
            <div className="admin-settings-form">
              <label className="admin-field">
                <span className="admin-field-label">站点名称</span>
                <input
                  className="admin-input"
                  disabled={!canEdit}
                  maxLength={80}
                  onChange={(event) => update('siteName', event.target.value)}
                  required
                  type="text"
                  value={draft.siteName}
                />
                {siteNameSource !== 'database' && (
                  <p className="admin-field-hint">
                    当前使用{sourceLabels[siteNameSource]}；保存后会写入 D1。
                  </p>
                )}
              </label>
              <label className="admin-field">
                <span className="admin-field-label">站点描述</span>
                <textarea
                  className="admin-input"
                  disabled={!canEdit}
                  maxLength={500}
                  onChange={(event) => update('description', event.target.value)}
                  placeholder="一句简短的站点介绍"
                  value={draft.description}
                />
                <p className="admin-field-hint">也可以留空。</p>
              </label>
            </div>
          </section>
        )}

        {active === 'appearance' && (
          <section
            aria-labelledby="settings-tab-appearance"
            className="admin-settings-section"
            id="settings-panel-appearance"
            role="tabpanel"
          >
            <div className="admin-settings-head">
              <h2 className="admin-settings-title">Appearance</h2>
              <p className="admin-settings-description">站点默认主题偏好。</p>
            </div>
            <div className="admin-settings-form">
              <div className="admin-field">
                <span className="admin-field-label" id={`${uid}-theme-label`}>
                  默认主题
                </span>
                <div
                  aria-labelledby={`${uid}-theme-label`}
                  className="admin-segmented"
                  role="radiogroup"
                >
                  {themes.map((theme) => (
                    <button
                      aria-checked={draft.defaultTheme === theme.value}
                      className="admin-segmented-item"
                      disabled={!canEdit}
                      key={theme.value}
                      onClick={() => update('defaultTheme', theme.value)}
                      role="radio"
                      type="button"
                    >
                      {theme.label}
                    </button>
                  ))}
                </div>
                <p className="admin-field-hint">
                  可选择跟随系统、浅色或深色；读取站点配置的界面会使用这个偏好。
                </p>
              </div>
            </div>
          </section>
        )}

        {active === 'seo' && (
          <section
            aria-labelledby="settings-tab-seo"
            className="admin-settings-section"
            id="settings-panel-seo"
            role="tabpanel"
          >
            <div className="admin-settings-head">
              <h2 className="admin-settings-title">SEO</h2>
              <p className="admin-settings-description">
                站点级 SEO 目前由站点名称与描述构成，文章级信息来自编辑器。
              </p>
            </div>
            <div className="admin-settings-preview-wrap">
              <span className="admin-field-label">搜索外观预览</span>
              <div className="admin-settings-preview">
                <span className="admin-settings-preview-url">
                  {saved.siteUrl || '未配置站点 URL'}
                </span>
                <span className="admin-settings-preview-title">
                  {draft.siteName || '未命名站点'}
                </span>
                <span className="admin-settings-preview-description">
                  {draft.description || '还没有站点描述'}
                </span>
              </div>
            </div>
            <p className="admin-field-hint admin-settings-note">
              站点标题与描述在 General 中维护；文章标题、摘要和元数据在编辑器里维护。当前没有独立的 SEO 覆盖字段。
            </p>
          </section>
        )}

        {active === 'social' && (
          <section
            aria-labelledby="settings-tab-social"
            className="admin-settings-section"
            id="settings-panel-social"
            role="tabpanel"
          >
            <div className="admin-settings-head">
              <h2 className="admin-settings-title">Social</h2>
              <p className="admin-settings-description">
                站点身份中使用的社交链接，最多 12 条。
              </p>
            </div>
            <div className="admin-settings-form">
              {draft.socialLinks.length === 0 ? (
                <p className="admin-field-hint">还没有社交链接。</p>
              ) : (
                <div className="admin-social-list">
                  {draft.socialLinks.map((link, index) => (
                    <div className="admin-social-row" key={index}>
                      <input
                        aria-label={`第 ${index + 1} 条社交链接的标签`}
                        className="admin-input admin-social-label"
                        disabled={!canEdit}
                        maxLength={40}
                        onChange={(event) => updateSocial(index, 'label', event.target.value)}
                        placeholder="GitHub"
                        type="text"
                        value={link.label}
                      />
                      <input
                        aria-label={`第 ${index + 1} 条社交链接的 URL`}
                        className="admin-input admin-social-url"
                        disabled={!canEdit}
                        inputMode="url"
                        maxLength={500}
                        onChange={(event) => updateSocial(index, 'url', event.target.value)}
                        placeholder="https://github.com/…"
                        spellCheck={false}
                        type="url"
                        value={link.url}
                      />
                      <button
                        aria-label={`移除第 ${index + 1} 条社交链接`}
                        className="admin-icon-btn admin-social-remove"
                        disabled={!canEdit}
                        onClick={() => removeSocial(index)}
                        title="移除"
                        type="button"
                      >
                        <AdminIcon name="trash" size={15} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div>
                <button
                  className="admin-btn admin-btn--sm"
                  disabled={!canEdit || draft.socialLinks.length >= 12}
                  onClick={addSocial}
                  type="button"
                >
                  <AdminIcon name="plus" size={14} />
                  添加链接
                </button>
              </div>
              <p className="admin-field-hint">URL 需要以 http:// 或 https:// 开头。</p>
            </div>
          </section>
        )}

        {active === 'writing' && (
          <section
            aria-labelledby="settings-tab-writing"
            className="admin-settings-section"
            id="settings-panel-writing"
            role="tabpanel"
          >
            <div className="admin-settings-head">
              <h2 className="admin-settings-title">Writing</h2>
              <p className="admin-settings-description">作者身份、语言与时区，用于站点身份与写作上下文。</p>
            </div>
            <div className="admin-settings-form">
              <label className="admin-field">
                <span className="admin-field-label">作者名称</span>
                <input
                  className="admin-input"
                  disabled={!canEdit}
                  maxLength={80}
                  onChange={(event) => update('authorName', event.target.value)}
                  placeholder="例如：Lumia"
                  type="text"
                  value={draft.authorName}
                />
              </label>
              <div className="admin-form-row">
                <label className="admin-field">
                  <span className="admin-field-label">语言</span>
                  <input
                    autoCapitalize="none"
                    autoComplete="off"
                    className="admin-input"
                    disabled={!canEdit}
                    maxLength={20}
                    minLength={2}
                    onChange={(event) => update('language', event.target.value)}
                    placeholder="zh-CN"
                    spellCheck={false}
                    type="text"
                    value={draft.language}
                  />
                </label>
                <label className="admin-field">
                  <span className="admin-field-label">时区</span>
                  <input
                    autoCapitalize="none"
                    autoComplete="off"
                    className="admin-input"
                    disabled={!canEdit}
                    maxLength={64}
                    onChange={(event) => update('timezone', event.target.value)}
                    placeholder="Asia/Hong_Kong"
                    spellCheck={false}
                    type="text"
                    value={draft.timezone}
                  />
                </label>
              </div>
              <p className="admin-field-hint">使用 IANA 语言与时区名称，例如 zh-CN、Asia/Hong_Kong。</p>
            </div>
          </section>
        )}

        {active === 'gitalk' && (
          <section
            aria-labelledby="settings-tab-gitalk"
            className="admin-settings-section"
            id="settings-panel-gitalk"
            role="tabpanel"
          >
            <div className="admin-settings-head">
              <h2 className="admin-settings-title">Gitalk</h2>
              <p className="admin-settings-description">
                文章详情页底部的 GitHub Issues 评论区。未配置或未启用时，公开页面不会显示评论区。
              </p>
            </div>
            <div className="admin-settings-form">
              <label className="admin-checkbox-label">
                <input
                  checked={draft.gitalk.enabled}
                  className="admin-checkbox"
                  disabled={!canEdit}
                  onChange={(event) => updateGitalk('enabled', event.target.checked)}
                  type="checkbox"
                />
                启用 Gitalk 评论
              </label>
              <p className="admin-field-hint">
                需要一个公开且启用 Issues 的 GitHub 仓库，以及一个专用 GitHub OAuth App。
                回调 URL 填写本站点根地址（例如 https://你的域名/）。
              </p>

              <div className="admin-form-row">
                <label className="admin-field">
                  <span className="admin-field-label">Client ID</span>
                  <input
                    autoComplete="off"
                    className="admin-input"
                    disabled={!canEdit}
                    maxLength={200}
                    onChange={(event) => updateGitalk('clientID', event.target.value)}
                    placeholder="GitHub OAuth App Client ID"
                    spellCheck={false}
                    type="text"
                    value={draft.gitalk.clientID}
                  />
                </label>
                <label className="admin-field">
                  <span className="admin-field-label">Client Secret</span>
                  <input
                    autoComplete="new-password"
                    className="admin-input"
                    disabled={!canEdit}
                    maxLength={500}
                    onChange={(event) => updateGitalk('clientSecret', event.target.value)}
                    placeholder={
                      draft.gitalk.hasClientSecret
                        ? '已配置，留空保持不变'
                        : 'GitHub OAuth App Client Secret'
                    }
                    spellCheck={false}
                    type="password"
                    value={draft.gitalk.clientSecret}
                  />
                </label>
              </div>

              <div className="admin-form-row">
                <label className="admin-field">
                  <span className="admin-field-label">仓库 Owner</span>
                  <input
                    autoComplete="off"
                    className="admin-input"
                    disabled={!canEdit}
                    maxLength={100}
                    onChange={(event) => updateGitalk('owner', event.target.value)}
                    placeholder="例如 ChanYiCYJ"
                    spellCheck={false}
                    type="text"
                    value={draft.gitalk.owner}
                  />
                </label>
                <label className="admin-field">
                  <span className="admin-field-label">仓库名称</span>
                  <input
                    autoComplete="off"
                    className="admin-input"
                    disabled={!canEdit}
                    maxLength={100}
                    onChange={(event) => updateGitalk('repo', event.target.value)}
                    placeholder="例如 lumia-comments"
                    spellCheck={false}
                    type="text"
                    value={draft.gitalk.repo}
                  />
                </label>
              </div>

              <label className="admin-field">
                <span className="admin-field-label">管理员 GitHub 用户名</span>
                <input
                  autoComplete="off"
                  className="admin-input"
                  disabled={!canEdit}
                  maxLength={1_000}
                  onChange={(event) => updateGitalk('admin', event.target.value)}
                  placeholder="逗号分隔；留空时使用仓库 Owner"
                  spellCheck={false}
                  type="text"
                  value={draft.gitalk.admin}
                />
                <p className="admin-field-hint">
                  只有这些用户可以自动初始化评论 Issue。
                </p>
              </label>

              <div className="admin-form-row">
                <label className="admin-field">
                  <span className="admin-field-label">Issue 标签</span>
                  <input
                    autoComplete="off"
                    className="admin-input"
                    disabled={!canEdit}
                    maxLength={500}
                    onChange={(event) => updateGitalk('labels', event.target.value)}
                    placeholder="Gitalk"
                    spellCheck={false}
                    type="text"
                    value={draft.gitalk.labels}
                  />
                </label>
                <label className="admin-field">
                  <span className="admin-field-label">界面语言</span>
                  <input
                    autoComplete="off"
                    className="admin-input"
                    disabled={!canEdit}
                    maxLength={20}
                    onChange={(event) => updateGitalk('language', event.target.value)}
                    placeholder="zh-CN"
                    spellCheck={false}
                    type="text"
                    value={draft.gitalk.language}
                  />
                </label>
              </div>

              <label className="admin-field">
                <span className="admin-field-label">OAuth Token 代理</span>
                <input
                  autoComplete="off"
                  className="admin-input"
                  disabled={!canEdit}
                  maxLength={500}
                  onChange={(event) => updateGitalk('proxy', event.target.value)}
                  placeholder="/api/comments/gitalk/token"
                  spellCheck={false}
                  type="text"
                  value={draft.gitalk.proxy}
                />
                <p className="admin-field-hint">
                  留空时使用本站 /api/comments/gitalk/token；也可以填写自定义 https 代理。
                </p>
              </label>

              <label className="admin-checkbox-label">
                <input
                  checked={draft.gitalk.distractionFreeMode}
                  className="admin-checkbox"
                  disabled={!canEdit}
                  onChange={(event) => updateGitalk('distractionFreeMode', event.target.checked)}
                  type="checkbox"
                />
                启用 Gitalk 免打扰模式
              </label>

              <p className="admin-form-note">
                {draft.gitalk.enabled
                  ? gitalkDraftComplete
                    ? '保存后文章页将显示 Gitalk 评论区。'
                    : '启用前请补全 Client ID、Client Secret、仓库 Owner 与仓库名称。'
                  : '当前未启用；文章页不会显示评论区。'}
                {' '}未填写的字段会使用环境变量兜底；Client Secret 不会在后台回显，留空保存表示保持不变。
                Gitalk 设计上会把 OAuth 凭据下发到浏览器，请使用专用 OAuth App，不要填写 GitHub PAT。
              </p>
            </div>
          </section>
        )}

        {active === 'advanced' && (
          <section
            aria-labelledby="settings-tab-advanced"
            className="admin-settings-section"
            id="settings-panel-advanced"
            role="tabpanel"
          >
            <div className="admin-settings-head">
              <h2 className="admin-settings-title">Advanced</h2>
              <p className="admin-settings-description">部署级信息，只读。</p>
            </div>
            <dl className="admin-settings-facts">
              <dt>站点 URL</dt>
              <dd>{saved.siteUrl || '未配置'} <span className="admin-field-hint">来自 SITE_URL</span></dd>
              <dt>站点名称来源</dt>
              <dd>{sourceLabels[siteNameSource]}</dd>
              <dt>设置存储</dt>
              <dd>Cloudflare D1 · site_settings</dd>
              <dt>运行环境</dt>
              <dd>Cloudflare Workers · Astro SSR</dd>
              <dt>密钥</dt>
              <dd>AI Provider 密钥仅存 Worker Secrets 或本地 .dev.vars；Gitalk 的公开 OAuth 客户端配置在 Gitalk 分区单独管理。</dd>
            </dl>
          </section>
        )}

        {canEdit && (isEditableSection || dirty) && (
          <>
            {errorText && (
              <p className="admin-form-error admin-settings-validation" role="alert">
                {errorText}
              </p>
            )}
            <div className="admin-settings-actions">
              <span aria-live="polite" className="admin-settings-save-note">
                {busy ? '正在保存…' : dirty ? '有未保存的更改' : '所有更改已保存'}
              </span>
              <button
                className="admin-btn admin-btn--primary"
                disabled={busy || !dirty || Boolean(formError)}
                onClick={() => void save()}
                type="button"
              >
                {busy ? '正在保存…' : '保存更改'}
              </button>
            </div>
          </>
        )}

        {!canEdit && (
          <p className="admin-form-note admin-settings-readonly">
            只有管理员可以修改站点设置。你可以查看当前配置。
          </p>
        )}
      </div>
    </div>
  );
}
