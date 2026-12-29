import { useId, useState } from 'react';
import MediaField from '@/components/media/MediaField';
import { ApiClientError, apiJson } from '@/lib/sse-client';
import {
  BACKGROUND_TINT_PRESETS,
  DEFAULT_BACKGROUND_TINT,
  FOCUS_ICON_OPTIONS,
} from '@/config/site';
import type {
  AdminLocaleKey,
  AdminLocaleSettings,
  AdminSiteSettings,
} from '@/server/services/site-settings-service';
import { LOCALE_META } from '@/i18n/config';
import { LOCALIZED_SITE_DEFAULTS } from '@/i18n/site-defaults';
import { AdminIcon } from './AdminIcon';
import AiProvidersPanel from './ai/AiProvidersPanel';

type SettingsSection = 'general' | 'locales' | 'navigation' | 'writing' | 'gitalk' | 'ai';
type SiteNameSource = 'database' | 'environment' | 'default';

interface SettingsPanelProps {
  initialSettings: AdminSiteSettings;
  initialSiteNameSource: SiteNameSource;
  initialSection?: SettingsSection;
  csrfToken: string;
  canEdit: boolean;
}

const sections: Array<{ id: SettingsSection; label: string }> = [
  { id: 'general', label: '基本' },
  { id: 'locales', label: '多语言' },
  { id: 'navigation', label: '导航与社交' },
  { id: 'writing', label: '写作与格式' },
  { id: 'gitalk', label: '评论' },
  { id: 'ai', label: 'AI' },
];

const editableKeys = [
  'siteName',
  'description',
  'homeBio',
  'tagline',
  'footerNote',
  'logoUrl',
  'faviconUrl',
  'authorAvatar',
  'homeHeroImage',
  'homeBackgroundImage',
  'shareImage',
  'authorName',
  'multilingualEnabled',
  'language',
  'timezone',
  'defaultTheme',
  'backgroundTint',
  'socialLinks',
  'navigation',
  'focus',
  'localeSettings',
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
  if (!/^#[0-9a-f]{6}$/i.test(value.backgroundTint.trim())) {
    return '背景渐变色必须是 6 位十六进制颜色，例如 #2563eb。';
  }
  if (!value.timezone.trim()) return '请输入时区。';
  for (const [key, label] of [
    ['logoUrl', 'Logo 地址'],
    ['faviconUrl', '网站图标地址'],
    ['authorAvatar', '作者头像'],
    ['homeHeroImage', '首页主视觉'],
    ['homeBackgroundImage', '首页背景图'],
    ['shareImage', '默认分享图'],
  ] as const) {
    const url = value[key].trim();
    if (url && !url.startsWith('/') && !/^https?:\/\//i.test(url)) {
      return `${label}只允许站内路径或 http(s) 地址。`;
    }
  }
  for (const [index, link] of value.socialLinks.entries()) {
    if (!link.label.trim() || !link.url.trim()) {
      return `第 ${index + 1} 条社交链接需要同时填写标签和 URL。`;
    }
    if (
      !link.url.trim().startsWith('/') &&
      !link.url.trim().startsWith('#') &&
      !/^https?:\/\//i.test(link.url.trim()) &&
      !/^mailto:/i.test(link.url.trim())
    ) {
      return `第 ${index + 1} 条社交链接的 URL 需要以 /、#、http(s):// 或 mailto: 开头。`;
    }
  }
  for (const [index, item] of value.navigation.entries()) {
    if (!item.label.trim() || !item.href.trim()) {
      return `第 ${index + 1} 个导航项需要同时填写标签和链接。`;
    }
    if (
      !item.href.startsWith('/') &&
      !item.href.startsWith('#') &&
      !/^https?:\/\//i.test(item.href) &&
      !/^mailto:/i.test(item.href)
    ) {
      return `第 ${index + 1} 个导航项的链接需要以 /、#、http(s):// 或 mailto: 开头。`;
    }
  }
  for (const [index, item] of value.focus.entries()) {
    if (!item.label.trim()) {
      return `第 ${index + 1} 个写作主题需要填写文字。`;
    }
    const logo = item.iconUrl?.trim();
    if (logo && !logo.startsWith('/') && !/^https?:\/\//i.test(logo)) {
      return `第 ${index + 1} 个写作主题的 Logo 地址只允许站内路径或 http(s) 地址。`;
    }
  }
  for (const locale of ['en', 'ja'] as const) {
    const copy = value.localeSettings[locale];
    const prefix = LOCALE_META[locale].label;
    for (const [index, item] of copy.navigation.entries()) {
      if (!item.label.trim() || !item.href.trim()) {
        return `${prefix} 第 ${index + 1} 个导航项需要同时填写标签和链接。`;
      }
      if (
        !item.href.startsWith('/') &&
        !item.href.startsWith('#') &&
        !/^https?:\/\//i.test(item.href) &&
        !/^mailto:/i.test(item.href)
      ) {
        return `${prefix} 第 ${index + 1} 个导航项的链接需要以 /、#、http(s):// 或 mailto: 开头。`;
      }
    }
    for (const [index, item] of copy.focus.entries()) {
      if (!item.label.trim()) {
        return `${prefix} 第 ${index + 1} 个写作主题需要填写文字。`;
      }
      const logo = item.iconUrl?.trim();
      if (logo && !logo.startsWith('/') && !/^https?:\/\//i.test(logo)) {
        return `${prefix} 第 ${index + 1} 个写作主题的 Logo 地址只允许站内路径或 http(s) 地址。`;
      }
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
 * Six concise settings sections backed only by real site_settings keys.
 * Groups use hairlines rather than cards; embedded provider management uses
 * the same form scale as the rest of Settings.
 */
export default function SettingsPanel({
  initialSettings,
  initialSiteNameSource,
  csrfToken,
  canEdit,
  initialSection = 'general',
}: SettingsPanelProps) {
  const [active, setActive] = useState<SettingsSection>(initialSection);
  const [saved, setSaved] = useState(initialSettings);
  const [draft, setDraft] = useState(initialSettings);
  const [siteNameSource, setSiteNameSource] = useState<SiteNameSource>(initialSiteNameSource);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [localeTab, setLocaleTab] = useState<AdminLocaleKey>('en');
  const uid = useId();
  const tabListId = `${uid}-tablist`;

  const dirtyKeys = editableKeys.filter(
    (key) => JSON.stringify(draft[key]) !== JSON.stringify(saved[key]),
  );
  const dirty = dirtyKeys.length > 0;
  const formError = canEdit ? validationMessage(draft) : null;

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

  function updateNavigation(index: number, field: 'label' | 'href', value: string): void {
    setDraft((current) => ({
      ...current,
      navigation: current.navigation.map((item, itemIndex) =>
        itemIndex === index ? { ...item, [field]: value } : item,
      ),
    }));
    setSaveError(null);
    setFlash(null);
  }

  function addNavigation(): void {
    setDraft((current) => ({
      ...current,
      navigation: [...current.navigation, { label: '', href: '' }],
    }));
    setSaveError(null);
    setFlash(null);
  }

  function removeNavigation(index: number): void {
    setDraft((current) => ({
      ...current,
      navigation: current.navigation.filter((_, itemIndex) => itemIndex !== index),
    }));
    setSaveError(null);
    setFlash(null);
  }

  function updateFocus(index: number, patch: Partial<AdminSiteSettings['focus'][number]>): void {
    setDraft((current) => ({
      ...current,
      focus: current.focus.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item,
      ),
    }));
    setSaveError(null);
    setFlash(null);
  }

  function addFocus(): void {
    setDraft((current) => ({
      ...current,
      focus: [...current.focus, { label: '新主题' }],
    }));
    setSaveError(null);
    setFlash(null);
  }

  function removeFocus(index: number): void {
    setDraft((current) => ({
      ...current,
      focus: current.focus.filter((_, itemIndex) => itemIndex !== index),
    }));
    setSaveError(null);
    setFlash(null);
  }

  function updateLocaleCopy(
    locale: AdminLocaleKey,
    updater: (current: AdminLocaleSettings) => AdminLocaleSettings,
  ): void {
    setDraft((current) => ({
      ...current,
      localeSettings: {
        ...current.localeSettings,
        [locale]: updater(current.localeSettings[locale]),
      },
    }));
    setSaveError(null);
    setFlash(null);
  }

  function updateLocaleText(
    locale: AdminLocaleKey,
    field: 'siteName' | 'description' | 'homeBio' | 'tagline' | 'footerNote',
    value: string,
  ): void {
    updateLocaleCopy(locale, (copy) => ({ ...copy, [field]: value }));
  }

  function updateLocaleNavigation(
    locale: AdminLocaleKey,
    index: number,
    field: 'label' | 'href',
    value: string,
  ): void {
    updateLocaleCopy(locale, (copy) => ({
      ...copy,
      navigation: copy.navigation.map((item, itemIndex) =>
        itemIndex === index ? { ...item, [field]: value } : item,
      ),
    }));
  }

  function addLocaleNavigation(locale: AdminLocaleKey): void {
    updateLocaleCopy(locale, (copy) => ({
      ...copy,
      navigation: [...copy.navigation, { label: '', href: '' }],
    }));
  }

  function removeLocaleNavigation(locale: AdminLocaleKey, index: number): void {
    updateLocaleCopy(locale, (copy) => ({
      ...copy,
      navigation: copy.navigation.filter((_, itemIndex) => itemIndex !== index),
    }));
  }

  function updateLocaleFocus(
    locale: AdminLocaleKey,
    index: number,
    patch: Partial<AdminLocaleSettings['focus'][number]>,
  ): void {
    updateLocaleCopy(locale, (copy) => ({
      ...copy,
      focus: copy.focus.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item,
      ),
    }));
  }

  function addLocaleFocus(locale: AdminLocaleKey): void {
    updateLocaleCopy(locale, (copy) => ({
      ...copy,
      focus: [...copy.focus, { label: 'New topic' }],
    }));
  }

  function removeLocaleFocus(locale: AdminLocaleKey, index: number): void {
    updateLocaleCopy(locale, (copy) => ({
      ...copy,
      focus: copy.focus.filter((_, itemIndex) => itemIndex !== index),
    }));
  }

  function useDefaultLocaleNavigation(locale: AdminLocaleKey): void {
    updateLocaleCopy(locale, (copy) => ({
      ...copy,
      navigation: LOCALIZED_SITE_DEFAULTS[locale].navigation.map((item) => ({ ...item })),
    }));
  }

  function useDefaultLocaleFocus(locale: AdminLocaleKey): void {
    updateLocaleCopy(locale, (copy) => ({
      ...copy,
      focus: LOCALIZED_SITE_DEFAULTS[locale].focus.map((label) => ({ label })),
    }));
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

  const localeDefaults = LOCALIZED_SITE_DEFAULTS[localeTab];
  const localeCopy = draft.localeSettings[localeTab];
  const errorText = formError ?? saveError;
  const gitalkDraftComplete = Boolean(
    draft.gitalk.clientID.trim() &&
      draft.gitalk.repo.trim() &&
      draft.gitalk.owner.trim() &&
      (draft.gitalk.hasClientSecret || draft.gitalk.clientSecret.trim()),
  );
  const saveState = busy ? 'saving' : dirty ? 'dirty' : flash ? 'saved' : 'idle';
  const saveNote = busy
    ? '正在保存…'
    : dirty
      ? `有 ${dirtyKeys.length} 项未保存`
      : flash ?? '所有更改已保存';

  return (
    <div className="admin-settings-layout">
      <nav aria-label="设置分区" className="admin-settings-nav">
        <div
          aria-label="设置分区"
          aria-orientation="vertical"
          className="admin-settings-tabs"
          id={tabListId}
          role="tablist"
        >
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
        {active === 'general' && (
          <section
            aria-labelledby="settings-tab-general"
            className="admin-settings-section"
            id="settings-panel-general"
            role="tabpanel"
          >
            <div className="admin-settings-head">
              <h2 className="admin-settings-title">基本</h2>
            </div>
            <div className="admin-settings-stack">
              <div className="admin-settings-group">
                <h3 className="admin-settings-group-title">站点信息</h3>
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
                        当前使用{sourceLabels[siteNameSource]}；保存后写入 D1。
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
                  </label>
                  <label className="admin-field">
                    <span className="admin-field-label">首页简介</span>
                    <textarea
                      className="admin-input"
                      disabled={!canEdit}
                      maxLength={1_000}
                      onChange={(event) => update('homeBio', event.target.value)}
                      placeholder="首页 Hero 下方的介绍文字"
                      rows={3}
                      value={draft.homeBio}
                    />
                  </label>
                  <div className="admin-form-row">
                    <label className="admin-field">
                      <span className="admin-field-label">首页标签语</span>
                      <input
                        className="admin-input"
                        disabled={!canEdit}
                        maxLength={200}
                        onChange={(event) => update('tagline', event.target.value)}
                        placeholder="Personal Blog & Knowledge Space"
                        type="text"
                        value={draft.tagline}
                      />
                    </label>
                    <label className="admin-field">
                      <span className="admin-field-label">页脚文案</span>
                      <input
                        className="admin-input"
                        disabled={!canEdit}
                        maxLength={500}
                        onChange={(event) => update('footerNote', event.target.value)}
                        placeholder="写作、代码与长期主义。"
                        type="text"
                        value={draft.footerNote}
                      />
                    </label>
                  </div>
                  <div className="admin-form-row">
                    <div className="admin-field">
                      <span className="admin-field-label">Logo 与图标</span>
                      <MediaField
                        accept={['image']}
                        ariaLabel="Logo 与网站图标"
                        canWrite={canEdit}
                        csrfToken={csrfToken}
                        disabled={!canEdit}
                        onChange={(value) => update('logoUrl', value)}
                        placeholder="留空使用默认标记"
                        pickerTitle="选择 Logo"
                        value={draft.logoUrl}
                      />
                    </div>
                    <div className="admin-field">
                      <span className="admin-field-label">作者头像</span>
                      <MediaField
                        accept={['image']}
                        ariaLabel="作者头像"
                        canWrite={canEdit}
                        csrfToken={csrfToken}
                        disabled={!canEdit}
                        onChange={(value) => update('authorAvatar', value)}
                        placeholder="留空使用 Logo"
                        pickerTitle="选择作者头像"
                        value={draft.authorAvatar}
                      />
                    </div>
                  </div>
                  <div className="admin-form-row">
                    <div className="admin-field">
                      <span className="admin-field-label">首页主视觉</span>
                      <MediaField
                        accept={['image']}
                        ariaLabel="首页主视觉"
                        canWrite={canEdit}
                        csrfToken={csrfToken}
                        disabled={!canEdit}
                        onChange={(value) => update('homeHeroImage', value)}
                        placeholder="留空则纯文字排版"
                        pickerTitle="选择首页主视觉"
                        value={draft.homeHeroImage}
                      />
                    </div>
                    <div className="admin-field">
                      <span className="admin-field-label">首页背景图</span>
                      <MediaField
                        accept={['image']}
                        ariaLabel="首页背景图"
                        canWrite={canEdit}
                        csrfToken={csrfToken}
                        disabled={!canEdit}
                        onChange={(value) => update('homeBackgroundImage', value)}
                        placeholder="留空使用纯色背景"
                        pickerTitle="选择首页背景图"
                        value={draft.homeBackgroundImage}
                      />
                    </div>
                  </div>
                  <div className="admin-form-row">
                    <div className="admin-field">
                      <span className="admin-field-label">默认分享图</span>
                      <MediaField
                        accept={['image']}
                        ariaLabel="默认分享图"
                        canWrite={canEdit}
                        csrfToken={csrfToken}
                        disabled={!canEdit}
                        onChange={(value) => update('shareImage', value)}
                        placeholder="留空回退到 Logo"
                        pickerTitle="选择默认分享图"
                        value={draft.shareImage}
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="admin-settings-group">
                <div className="admin-settings-group-head">
                  <h3 className="admin-settings-group-title">写作主题</h3>
                </div>
                <div className="admin-settings-form">
                  {draft.focus.length === 0 ? (
                    <p className="admin-field-hint">还没有写作主题。</p>
                  ) : (
                    <>
                      <div aria-hidden="true" className="admin-focus-head">
                        <span>主题文字</span>
                        <span>内置图标</span>
                        <span>Logo 图片地址（可选）</span>
                        <span />
                      </div>
                      <div className="admin-social-list">
                        {draft.focus.map((item, index) => (
                          <div className="admin-focus-row" key={index}>
                            <input
                              aria-label={`第 ${index + 1} 个写作主题文字`}
                              className="admin-input"
                              disabled={!canEdit}
                              maxLength={40}
                              onChange={(event) => updateFocus(index, { label: event.target.value })}
                              placeholder="AI Engineering"
                              type="text"
                              value={item.label}
                            />
                            <select
                              aria-label={`第 ${index + 1} 个写作主题图标`}
                              className="admin-input"
                              disabled={!canEdit}
                              onChange={(event) =>
                                updateFocus(index, {
                                  icon: (event.target.value || undefined) as AdminSiteSettings['focus'][number]['icon'],
                                })
                              }
                              value={item.icon ?? ''}
                            >
                              <option value="">无内置图标</option>
                              {FOCUS_ICON_OPTIONS.map((option) => (
                                <option key={option.id} value={option.id}>
                                  {option.label}
                                </option>
                              ))}
                            </select>
                            <MediaField
                              accept={['image']}
                              ariaLabel={`第 ${index + 1} 个写作主题 Logo 地址`}
                              canWrite={canEdit}
                              csrfToken={csrfToken}
                              disabled={!canEdit}
                              onChange={(value) =>
                                updateFocus(index, { iconUrl: value || undefined })
                              }
                              pickerTitle="选择主题 Logo"
                              placeholder="Logo 图片地址（可选）"
                              value={item.iconUrl ?? ''}
                              variant="compact"
                            />
                            <button
                              aria-label={`移除第 ${index + 1} 个写作主题`}
                              className="admin-icon-btn"
                              disabled={!canEdit}
                              onClick={() => removeFocus(index)}
                              title="移除"
                              type="button"
                            >
                              <AdminIcon name="trash" size={15} />
                            </button>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                  <div>
                    <button
                      className="admin-btn admin-btn--sm"
                      disabled={!canEdit || draft.focus.length >= 12}
                      onClick={addFocus}
                      type="button"
                    >
                      <AdminIcon name="plus" size={14} />
                      添加主题
                    </button>
                  </div>
                </div>
              </div>

              <div className="admin-settings-group">
                <div className="admin-settings-group-head">
                  <h3 className="admin-settings-group-title">外观</h3>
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
                  </div>
                  <div className="admin-field">
                    <label className="admin-field-label" htmlFor={`${uid}-background-tint`}>
                      背景渐变色
                    </label>
                    <div className="admin-bg-tint-control">
                      <input
                        aria-label="选择背景渐变色"
                        className="admin-bg-tint-picker"
                        disabled={!canEdit}
                        onChange={(event) => update('backgroundTint', event.target.value)}
                        type="color"
                        value={
                          /^#[0-9a-f]{6}$/i.test(draft.backgroundTint.trim())
                            ? draft.backgroundTint.trim()
                            : DEFAULT_BACKGROUND_TINT
                        }
                      />
                      <input
                        className="admin-input admin-bg-tint-hex"
                        disabled={!canEdit}
                        id={`${uid}-background-tint`}
                        maxLength={7}
                        onChange={(event) => update('backgroundTint', event.target.value)}
                        placeholder={DEFAULT_BACKGROUND_TINT}
                        spellCheck={false}
                        value={draft.backgroundTint}
                      />
                      <button
                        className="admin-btn admin-btn--sm"
                        disabled={!canEdit || draft.backgroundTint === DEFAULT_BACKGROUND_TINT}
                        onClick={() => update('backgroundTint', DEFAULT_BACKGROUND_TINT)}
                        type="button"
                      >
                        恢复默认
                      </button>
                    </div>
                    <div
                      aria-label="背景渐变色预设"
                      className="admin-bg-tint-presets"
                      role="group"
                    >
                      {BACKGROUND_TINT_PRESETS.map((preset) => (
                        <button
                          aria-pressed={draft.backgroundTint.trim().toLowerCase() === preset.value}
                          className="admin-bg-tint-swatch"
                          disabled={!canEdit}
                          key={preset.value}
                          onClick={() => update('backgroundTint', preset.value)}
                          title={`${preset.label} ${preset.value}`}
                          type="button"
                        >
                          <span
                            aria-hidden="true"
                            className="admin-bg-tint-swatch-dot"
                            style={{ backgroundColor: preset.value }}
                          />
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {active === 'locales' && (
          <section
            aria-labelledby="settings-tab-locales"
            className="admin-settings-section"
            id="settings-panel-locales"
            role="tabpanel"
          >
            <div className="admin-settings-head">
              <h2 className="admin-settings-title">多语言</h2>
              <p className="admin-settings-description">
                默认原文语言为简体中文；多语言开启时站点同时提供 English、日本語。留空字段沿用内置译文。
              </p>
            </div>
            <div className="admin-settings-stack">
              <div className="admin-settings-group">
                <div className="admin-settings-group-head">
                  <h3 className="admin-settings-group-title">多语言输出</h3>
                  <p className="admin-settings-group-description">
                    关闭后公开站只保留简体中文：/en、/ja 跳回默认路径，语言切换与 hreflang 隐藏；已保存的译文不会被删除，重新开启即可恢复。关闭期间不能创建译文，文章发布也不会自动翻译。
                  </p>
                </div>
                <label className="admin-checkbox-label">
                  <input
                    checked={draft.multilingualEnabled}
                    className="admin-checkbox"
                    disabled={!canEdit}
                    onChange={(event) => update('multilingualEnabled', event.target.checked)}
                    type="checkbox"
                  />
                  启用多语言（English / 日本語）
                </label>
              </div>

              {draft.multilingualEnabled && (
                <>
              <div className="admin-settings-group">
                <div className="admin-settings-group-head">
                  <h3 className="admin-settings-group-title">编辑语言</h3>
                  <p className="admin-settings-group-description">
                    切换要维护的语言，未保存的修改不会丢失。
                  </p>
                </div>
                <div aria-label="设置语言" className="admin-segmented" role="radiogroup">
                  {(['en', 'ja'] as const).map((locale) => (
                    <button
                      aria-checked={localeTab === locale}
                      className="admin-segmented-item"
                      disabled={!canEdit}
                      key={locale}
                      onClick={() => setLocaleTab(locale)}
                      role="radio"
                      type="button"
                    >
                      {LOCALE_META[locale].label}
                    </button>
                  ))}
                </div>
                <p className="admin-field-hint">
                  简体中文在「基本」与「导航与社交」维护；缺少译文时回退原文。
                </p>
              </div>

              <div className="admin-settings-group">
                <div className="admin-settings-group-head">
                  <h3 className="admin-settings-group-title">{LOCALE_META[localeTab].label} 文案</h3>
                  <p className="admin-settings-group-description">
                    用于该语言的页面标题、简介、页脚与 SEO/RSS。
                  </p>
                </div>
                <div className="admin-settings-form">
                  <label className="admin-field">
                    <span className="admin-field-label">站点名称</span>
                    <input
                      className="admin-input"
                      disabled={!canEdit}
                      maxLength={80}
                      onChange={(event) => updateLocaleText(localeTab, 'siteName', event.target.value)}
                      placeholder={`沿用默认（${draft.siteName || 'Lumiaki'}）`}
                      type="text"
                      value={localeCopy.siteName}
                    />
                  </label>
                  <label className="admin-field">
                    <span className="admin-field-label">站点描述</span>
                    <textarea
                      className="admin-input"
                      disabled={!canEdit}
                      maxLength={500}
                      onChange={(event) => updateLocaleText(localeTab, 'description', event.target.value)}
                      placeholder={localeDefaults.description}
                      rows={2}
                      value={localeCopy.description}
                    />
                  </label>
                  <label className="admin-field">
                    <span className="admin-field-label">首页简介</span>
                    <textarea
                      className="admin-input"
                      disabled={!canEdit}
                      maxLength={1_000}
                      onChange={(event) => updateLocaleText(localeTab, 'homeBio', event.target.value)}
                      placeholder={localeDefaults.bio}
                      rows={3}
                      value={localeCopy.homeBio}
                    />
                  </label>
                  <div className="admin-form-row">
                    <label className="admin-field">
                      <span className="admin-field-label">首页标签语</span>
                      <input
                        className="admin-input"
                        disabled={!canEdit}
                        maxLength={200}
                        onChange={(event) => updateLocaleText(localeTab, 'tagline', event.target.value)}
                        placeholder={localeDefaults.tagline}
                        type="text"
                        value={localeCopy.tagline}
                      />
                    </label>
                    <label className="admin-field">
                      <span className="admin-field-label">页脚文案</span>
                      <input
                        className="admin-input"
                        disabled={!canEdit}
                        maxLength={500}
                        onChange={(event) => updateLocaleText(localeTab, 'footerNote', event.target.value)}
                        placeholder={localeDefaults.footerNote}
                        type="text"
                        value={localeCopy.footerNote}
                      />
                    </label>
                  </div>
                </div>
              </div>

              <div className="admin-settings-group">
                <div className="admin-settings-group-head">
                  <h3 className="admin-settings-group-title">{LOCALE_META[localeTab].label} 导航菜单</h3>
                  <p className="admin-settings-group-description">
                    内置默认：{localeDefaults.navigation.map((item) => item.label).join(' / ')}。
                  </p>
                </div>
                <div className="admin-settings-form">
                  {localeCopy.navigation.length === 0 ? (
                    <>
                      <p className="admin-field-hint">当前沿用内置导航，链接自动加语言前缀。</p>
                      <div>
                        <button
                          className="admin-btn admin-btn--sm"
                          disabled={!canEdit}
                          onClick={() => useDefaultLocaleNavigation(localeTab)}
                          type="button"
                        >
                          自定义导航
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div aria-hidden="true" className="admin-social-head">
                        <span>名称</span>
                        <span>链接</span>
                        <span />
                      </div>
                      <div className="admin-social-list">
                        {localeCopy.navigation.map((item, index) => (
                          <div className="admin-social-row" key={index}>
                            <input
                              aria-label={`${LOCALE_META[localeTab].label} 第 ${index + 1} 个导航项标签`}
                              className="admin-input admin-social-label"
                              disabled={!canEdit}
                              maxLength={40}
                              onChange={(event) =>
                                updateLocaleNavigation(localeTab, index, 'label', event.target.value)
                              }
                              placeholder="Home"
                              type="text"
                              value={item.label}
                            />
                            <input
                              aria-label={`${LOCALE_META[localeTab].label} 第 ${index + 1} 个导航项链接`}
                              className="admin-input admin-social-url"
                              disabled={!canEdit}
                              maxLength={500}
                              onChange={(event) =>
                                updateLocaleNavigation(localeTab, index, 'href', event.target.value)
                              }
                              placeholder="/about"
                              spellCheck={false}
                              type="text"
                              value={item.href}
                            />
                            <button
                              aria-label={`移除 ${LOCALE_META[localeTab].label} 第 ${index + 1} 个导航项`}
                              className="admin-icon-btn admin-social-remove"
                              disabled={!canEdit}
                              onClick={() => removeLocaleNavigation(localeTab, index)}
                              title="移除"
                              type="button"
                            >
                              <AdminIcon name="trash" size={15} />
                            </button>
                          </div>
                        ))}
                      </div>
                      <div className="admin-form-row">
                        <button
                          className="admin-btn admin-btn--sm"
                          disabled={!canEdit || localeCopy.navigation.length >= 20}
                          onClick={() => addLocaleNavigation(localeTab)}
                          type="button"
                        >
                          <AdminIcon name="plus" size={14} />
                          添加导航项
                        </button>
                        <button
                          className="admin-btn admin-btn--sm admin-btn--ghost"
                          disabled={!canEdit}
                          onClick={() =>
                            updateLocaleCopy(localeTab, (copy) => ({ ...copy, navigation: [] }))
                          }
                          type="button"
                        >
                          恢复内置导航
                        </button>
                      </div>
                    </>
                  )}
                  <p className="admin-field-hint">支持 / 路径、# 锚点、http(s):// 或 mailto:。</p>
                </div>
              </div>

              <div className="admin-settings-group">
                <div className="admin-settings-group-head">
                  <h3 className="admin-settings-group-title">{LOCALE_META[localeTab].label} 写作主题</h3>
                  <p className="admin-settings-group-description">
                    内置默认：{localeDefaults.focus.join(' / ')}。
                  </p>
                </div>
                <div className="admin-settings-form">
                  {localeCopy.focus.length === 0 ? (
                    <>
                      <p className="admin-field-hint">当前沿用内置主题。</p>
                      <div>
                        <button
                          className="admin-btn admin-btn--sm"
                          disabled={!canEdit}
                          onClick={() => useDefaultLocaleFocus(localeTab)}
                          type="button"
                        >
                          自定义主题
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div aria-hidden="true" className="admin-social-head">
                        <span>主题文字</span>
                        <span>Logo 图片地址（可选）</span>
                        <span />
                      </div>
                      <div className="admin-social-list">
                        {localeCopy.focus.map((item, index) => (
                          <div className="admin-social-row" key={index}>
                            <input
                              aria-label={`${LOCALE_META[localeTab].label} 第 ${index + 1} 个写作主题文字`}
                              className="admin-input admin-social-label"
                              disabled={!canEdit}
                              maxLength={40}
                              onChange={(event) =>
                                updateLocaleFocus(localeTab, index, { label: event.target.value })
                              }
                              placeholder="AI Engineering"
                              type="text"
                              value={item.label}
                            />
                            <MediaField
                              accept={['image']}
                              ariaLabel={`${LOCALE_META[localeTab].label} 第 ${index + 1} 个写作主题 Logo 地址`}
                              canWrite={canEdit}
                              csrfToken={csrfToken}
                              disabled={!canEdit}
                              onChange={(value) =>
                                updateLocaleFocus(localeTab, index, {
                                  iconUrl: value || undefined,
                                })
                              }
                              pickerTitle="选择主题 Logo"
                              placeholder="Logo 图片地址（可选）"
                              value={item.iconUrl ?? ''}
                              variant="compact"
                            />
                            <button
                              aria-label={`移除 ${LOCALE_META[localeTab].label} 第 ${index + 1} 个写作主题`}
                              className="admin-icon-btn admin-social-remove"
                              disabled={!canEdit}
                              onClick={() => removeLocaleFocus(localeTab, index)}
                              title="移除"
                              type="button"
                            >
                              <AdminIcon name="trash" size={15} />
                            </button>
                          </div>
                        ))}
                      </div>
                      <div className="admin-form-row">
                        <button
                          className="admin-btn admin-btn--sm"
                          disabled={!canEdit || localeCopy.focus.length >= 12}
                          onClick={() => addLocaleFocus(localeTab)}
                          type="button"
                        >
                          <AdminIcon name="plus" size={14} />
                          添加主题
                        </button>
                        <button
                          className="admin-btn admin-btn--sm admin-btn--ghost"
                          disabled={!canEdit}
                          onClick={() => updateLocaleCopy(localeTab, (copy) => ({ ...copy, focus: [] }))}
                          type="button"
                        >
                          恢复内置主题
                        </button>
                      </div>
                    </>
                  )}
                  <p className="admin-field-hint">Logo 优先于图标。</p>
                </div>
              </div>
                </>
              )}
            </div>
          </section>
        )}

        {active === 'navigation' && (
          <section
            aria-labelledby="settings-tab-navigation"
            className="admin-settings-section"
            id="settings-panel-navigation"
            role="tabpanel"
          >
            <div className="admin-settings-head">
              <h2 className="admin-settings-title">导航与社交</h2>
            </div>
            <div className="admin-settings-stack">
              <div className="admin-settings-group">
                <div className="admin-settings-group-head">
                  <h3 className="admin-settings-group-title">顶部导航</h3>
                  <p className="admin-settings-group-description">公开前台顶部导航与移动端菜单，最多 20 项。</p>
                </div>
                <div className="admin-settings-form">
                  {draft.navigation.length === 0 ? (
                    <p className="admin-field-hint">还没有导航项。</p>
                  ) : (
                    <>
                      <div aria-hidden="true" className="admin-social-head">
                        <span>名称</span>
                        <span>链接</span>
                        <span />
                      </div>
                      <div className="admin-social-list">
                        {draft.navigation.map((item, index) => (
                          <div className="admin-social-row" key={index}>
                            <input
                              aria-label={`第 ${index + 1} 个导航项标签`}
                              className="admin-input admin-social-label"
                              disabled={!canEdit}
                              maxLength={40}
                              onChange={(event) => updateNavigation(index, 'label', event.target.value)}
                              placeholder="Home"
                              type="text"
                              value={item.label}
                            />
                            <input
                              aria-label={`第 ${index + 1} 个导航项链接`}
                              className="admin-input admin-social-url"
                              disabled={!canEdit}
                              maxLength={500}
                              onChange={(event) => updateNavigation(index, 'href', event.target.value)}
                              placeholder="/about"
                              spellCheck={false}
                              type="text"
                              value={item.href}
                            />
                            <button
                              aria-label={`移除第 ${index + 1} 个导航项`}
                              className="admin-icon-btn admin-social-remove"
                              disabled={!canEdit}
                              onClick={() => removeNavigation(index)}
                              title="移除"
                              type="button"
                            >
                              <AdminIcon name="trash" size={15} />
                            </button>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                  <div>
                    <button
                      className="admin-btn admin-btn--sm"
                      disabled={!canEdit || draft.navigation.length >= 20}
                      onClick={addNavigation}
                      type="button"
                    >
                      <AdminIcon name="plus" size={14} />
                      添加导航项
                    </button>
                  </div>
                  <p className="admin-field-hint">支持 / 路径、# 锚点、http(s):// 或 mailto:。</p>
                </div>
              </div>

              <div className="admin-settings-group">
                <div className="admin-settings-group-head">
                  <h3 className="admin-settings-group-title">社交链接</h3>
                  <p className="admin-settings-group-description">用于站点身份与页脚展示，最多 24 条。</p>
                </div>
                <div className="admin-settings-form">
                  {draft.socialLinks.length === 0 ? (
                    <p className="admin-field-hint">还没有社交链接。</p>
                  ) : (
                    <>
                      <div aria-hidden="true" className="admin-social-head">
                        <span>名称</span>
                        <span>链接</span>
                        <span />
                      </div>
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
                    </>
                  )}
                  <div>
                    <button
                      className="admin-btn admin-btn--sm"
                      disabled={!canEdit || draft.socialLinks.length >= 24}
                      onClick={addSocial}
                      type="button"
                    >
                      <AdminIcon name="plus" size={14} />
                      添加链接
                    </button>
                  </div>
                  <p className="admin-field-hint">支持 / 路径、# 锚点、http(s):// 或 mailto:。</p>
                </div>
              </div>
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
              <h2 className="admin-settings-title">写作与格式</h2>
              <p className="admin-settings-description">
                作者署名与时区；内容语言在「多语言」维护。
              </p>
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
              <h2 className="admin-settings-title">评论</h2>
              <p className="admin-settings-description">文章详情页的 GitHub Issues 评论区。</p>
            </div>
            <div className="admin-settings-stack">
              <div className="admin-settings-group">
                <div className="admin-settings-group-head">
                  <h3 className="admin-settings-group-title">启用与仓库</h3>
                  <p className="admin-settings-group-description">
                    需公开且启用 Issues 的 GitHub 仓库与专用 OAuth App，回调 URL 填本站根地址。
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
                      <p className="admin-field-hint">
                        Gitalk 的 Client Secret 会下发到浏览器，请只使用专用 OAuth App；不要填写
                        GitHub PAT，也不要复用 GitHub 登录用的 OAuth App。
                      </p>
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
                    <p className="admin-field-hint">只有这些用户可以自动初始化评论 Issue。</p>
                  </label>
                </div>
              </div>

              <div className="admin-settings-group">
                <div className="admin-settings-group-head">
                  <h3 className="admin-settings-group-title">展示与代理</h3>
                </div>
                <div className="admin-settings-form">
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
                      留空使用默认代理；可填自定义 https 代理。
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
                </div>
              </div>

              <p className="admin-form-note">
                {draft.gitalk.enabled
                  ? gitalkDraftComplete
                    ? '保存后文章页显示评论区。'
                    : '启用前请补全 Client ID、Secret 与仓库信息。'
                  : '未启用，文章页不显示评论区。'}
              </p>
            </div>
          </section>
        )}

        {active === 'ai' && (
          <section
            aria-labelledby="settings-tab-ai"
            className="admin-settings-section"
            id="settings-panel-ai"
            role="tabpanel"
          >
            <div className="admin-settings-head">
              <h2 className="admin-settings-title">AI</h2>
            </div>
            <div className="admin-settings-stack">
              <div className="admin-settings-group">
                <div className="admin-settings-group-head">
                  <h3 className="admin-settings-group-title">模型 Provider</h3>
                  <p className="admin-settings-group-description">
                    API Key 可在模型列表中点击“配置 Key”加密保存，也可配置在 Worker Secrets 或本地 .dev.vars；此处仅保存变量名。
                  </p>
                </div>
                <AiProvidersPanel csrfToken={csrfToken} isAdmin={canEdit} />
              </div>
              <div className="admin-settings-group">
                <div className="admin-settings-group-head">
                  <h3 className="admin-settings-group-title">扩展入口</h3>
                </div>
                <div className="admin-settings-links">
                  <a className="admin-link-row" href="/admin/skill">
                    <span>
                      <span className="admin-link-row-title">Skill 令牌</span>
                      <span className="admin-link-row-meta">给外部 Agent 的访问凭据与作用域</span>
                    </span>
                    <AdminIcon name="arrow-up-right" size={14} />
                  </a>
                  <a className="admin-link-row" href="/admin?panel=plugins">
                    <span>
                      <span className="admin-link-row-title">插件与工具</span>
                      <span className="admin-link-row-meta">启用或停用 Agent 可调用的能力</span>
                    </span>
                    <AdminIcon name="arrow-up-right" size={14} />
                  </a>
                </div>
              </div>
            </div>
          </section>
        )}

        {canEdit && active !== 'ai' && (
          <div className="admin-settings-actions">
            {errorText && (
              <p className="admin-form-error admin-settings-validation" role="alert">
                {errorText}
              </p>
            )}
            <div className="admin-settings-actions-row">
              <span aria-live="polite" className="admin-settings-save-note" data-state={saveState}>
                <span aria-hidden="true" className="admin-save-dot" />
                {saveNote}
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
          </div>
        )}

        {!canEdit && (
          <p className="admin-form-note admin-settings-readonly">
            只有管理员可以修改站点设置。
          </p>
        )}
      </div>
    </div>
  );
}
