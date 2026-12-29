import { describe, expect, it } from 'vitest';

import { site } from '@/config/site';
import { getT, getTFor } from '@/i18n';
import {
  DEFAULT_LOCALE,
  LOCALES,
  LOCALE_META,
  isLocale,
  isLocaleExcludedPath,
  localeSwitchLocales,
  localizePath,
  localizedVariants,
  matchLocalePath,
  parseLocale,
  switchLocalePath,
} from '@/i18n/config';
import { en, ja, zhCN } from '@/i18n/resources';
import { LOCALIZED_SITE_DEFAULTS } from '@/i18n/site-defaults';
import { SiteSettingsRepository } from '@/server/db/site-settings-repository';
import {
  buildPublicSiteConfig,
  fallbackPublicSiteConfig,
  getPublicSiteConfig,
  invalidatePublicSiteConfigCache,
} from '@/server/services/public-site-config';
import { AdminSiteSettingsService } from '@/server/services/site-settings-service';
import { siteSettingsUpdateSchema } from '@/server/validation/settings';
import {
  assertLocaleWriteAllowed,
  requireMultilingual,
  resolvePublicLocale,
} from '@/server/services/multilingual';
import { enqueueAutoPostTranslations } from '@/server/services/translation-job-service';
import { TestD1 } from './helpers/sqlite-d1';

function asD1(db: TestD1): D1Database {
  return db as unknown as D1Database;
}

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((match) => match[1]!).sort();
}

describe('locale routing configuration', () => {
  it('parses canonical tags and common aliases with safe fallbacks', () => {
    expect(LOCALES).toEqual(['zh-CN', 'en', 'ja']);
    expect(DEFAULT_LOCALE).toBe('zh-CN');
    expect(parseLocale('en')).toBe('en');
    expect(parseLocale('en-US')).toBe('en');
    expect(parseLocale('ja_JP')).toBe('ja');
    expect(parseLocale('zh')).toBe('zh-CN');
    expect(parseLocale('zh-TW')).toBe('zh-CN');
    expect(parseLocale('fr')).toBeNull();
    expect(parseLocale('')).toBeNull();
    expect(parseLocale(null)).toBeNull();
    expect(isLocale('ja')).toBe(true);
    expect(isLocale('zh-CN')).toBe(true);
    expect(isLocale('zh')).toBe(false);
  });

  it('matches only locale prefixes, not lookalike paths', () => {
    expect(matchLocalePath('/en')).toEqual({ locale: 'en', hasPrefix: true, canonicalPath: '/' });
    expect(matchLocalePath('/en/articles')).toEqual({
      locale: 'en',
      hasPrefix: true,
      canonicalPath: '/articles',
    });
    expect(matchLocalePath('/ja/')).toEqual({ locale: 'ja', hasPrefix: true, canonicalPath: '/' });
    expect(matchLocalePath('/english')).toEqual({
      locale: DEFAULT_LOCALE,
      hasPrefix: false,
      canonicalPath: '/english',
    });
    expect(matchLocalePath('/articles')).toEqual({
      locale: DEFAULT_LOCALE,
      hasPrefix: false,
      canonicalPath: '/articles',
    });
  });

  it('localizes paths without double-prefixing and preserves external URLs', () => {
    expect(localizePath('/', 'zh-CN')).toBe('/');
    expect(localizePath('/', 'en')).toBe('/en');
    expect(localizePath('/', 'ja')).toBe('/ja');
    expect(localizePath('/articles', 'en')).toBe('/en/articles');
    expect(localizePath('/en/articles', 'ja')).toBe('/ja/articles');
    expect(localizePath('/en/articles', 'zh-CN')).toBe('/articles');
    expect(localizePath('/ja', 'zh-CN')).toBe('/');
    expect(localizePath('https://example.com/x', 'en')).toBe('https://example.com/x');
    expect(localizePath('//cdn.example.com/x', 'en')).toBe('//cdn.example.com/x');
    expect(localizePath('#section', 'en')).toBe('#section');
    expect(localizePath('mailto:hi@example.com', 'en')).toBe('mailto:hi@example.com');
  });

  it('switches locale while keeping query strings and hashes', () => {
    expect(switchLocalePath('/articles?page=2#top', 'en')).toBe('/en/articles?page=2#top');
    expect(switchLocalePath('/en/articles?page=2#top', 'ja')).toBe('/ja/articles?page=2#top');
    expect(switchLocalePath('/ja/articles?page=2#top', 'zh-CN')).toBe('/articles?page=2#top');
    expect(localizedVariants('/about')).toEqual({
      'zh-CN': '/about',
      en: '/en/about',
      ja: '/ja/about',
    });
  });

  it('only offers locales that have an explicit target when detail links are provided', () => {
    expect(localeSwitchLocales(undefined)).toEqual(['zh-CN', 'en', 'ja']);
    expect(localeSwitchLocales({ 'zh-CN': '/posts/hello' })).toEqual(['zh-CN']);
    expect(
      localeSwitchLocales({ 'zh-CN': '/posts/hello', en: '/en/posts/hello', ja: '' }),
    ).toEqual(['zh-CN', 'en']);
    expect(localeSwitchLocales({})).toEqual([]);
  });

  it('excludes admin, API, auth, preview and asset paths from locale rewrites', () => {
    expect(isLocaleExcludedPath('/api/ai/chat')).toBe(true);
    expect(isLocaleExcludedPath('/admin/studio')).toBe(true);
    expect(isLocaleExcludedPath('/login')).toBe(true);
    expect(isLocaleExcludedPath('/preview/pages/p1')).toBe(true);
    expect(isLocaleExcludedPath('/skills/lumiaki')).toBe(true);
    expect(isLocaleExcludedPath('/_astro/app.js')).toBe(true);
    expect(isLocaleExcludedPath('/studio-bridge.js')).toBe(true);
    expect(isLocaleExcludedPath('/favicon.svg')).toBe(true);
    expect(isLocaleExcludedPath('/articles')).toBe(false);
    expect(isLocaleExcludedPath('/')).toBe(false);
  });
});

describe('i18next resource bundles', () => {
  it('keeps zh/en/ja keys and interpolation placeholders in parity', () => {
    const baseKeys = Object.keys(zhCN).sort();
    expect(Object.keys(en).sort()).toEqual(baseKeys);
    expect(Object.keys(ja).sort()).toEqual(baseKeys);
    for (const key of baseKeys) {
      const k = key as keyof typeof zhCN;
      // A few copy keys are intentionally empty in some locales (e.g. the
      // English article count prefix), so parity is checked by key/placeholder.
      expect(typeof en[k], `en:${k}`).toBe('string');
      expect(typeof ja[k], `ja:${k}`).toBe('string');
      expect(placeholders(en[k]), `placeholders en:${k}`).toEqual(placeholders(zhCN[k]));
      expect(placeholders(ja[k]), `placeholders ja:${k}`).toEqual(placeholders(zhCN[k]));
    }
    for (const locale of LOCALES) {
      expect(LOCALE_META[locale].label.length).toBeGreaterThan(0);
      expect(LOCALE_META[locale].intlLocale.length).toBeGreaterThan(0);
    }
  });

  it('interpolates per-locale copy without leaking instance state', () => {
    expect(getT('zh-CN')('common.homeAria', { name: 'Lumiaki' })).toBe('Lumiaki 首页');
    expect(getT('en')('common.homeAria', { name: 'Lumiaki' })).toBe('Lumiaki home');
    expect(getT('ja')('common.homeAria', { name: 'Lumiaki' })).toBe('Lumiaki ホーム');
    expect(getT('en')('post.readingTime', { minutes: 5 })).toBe('5 min read');
    expect(getT('zh-CN')('post.readingTime', { minutes: 5 })).toBe('5 分钟阅读');
    expect(getTFor('ja')('post.readingTime', { minutes: 5 })).toBe('5 分で読めます');
    expect(getTFor('not-a-locale')('post.readingTime', { minutes: 2 })).toBe('2 分钟阅读');
  });
});

describe('per-locale public site configuration', () => {
  const stored = {
    siteName: 'Acme Notes Blog',
    description: '中文站点描述',
    homeBio: '中文首页简介',
    tagline: '中文标语',
    footerNote: '中文页脚',
    navigation: [
      { label: '首页', href: '/' },
      { label: '关于', href: '/about' },
    ],
    focus: [{ label: 'AI 工程' }],
    socialLinks: [
      { label: 'RSS', href: '/rss.xml' },
      { label: 'GitHub', url: 'https://github.com/acme' },
    ],
  };

  it('inherits customized global navigation/focus and localizes their links for other locales', () => {
    const config = buildPublicSiteConfig(stored, 'en');
    expect(config.locale).toBe('en');
    expect(config.name).toBe('Acme Notes Blog');
    expect(config.shortName).toBe('Acme Notes');
    expect(config.brandSuffix).toBe('Blog');
    expect(config.description).toBe(LOCALIZED_SITE_DEFAULTS.en.description);
    expect(config.bio).toBe(LOCALIZED_SITE_DEFAULTS.en.bio);
    expect(config.tagline).toBe(LOCALIZED_SITE_DEFAULTS.en.tagline);
    expect(config.footerNote).toBe(LOCALIZED_SITE_DEFAULTS.en.footerNote);
    // Custom pages added to the default navigation must stay reachable on the
    // localized homepage instead of silently falling back to built-in links.
    expect(config.navigation).toEqual([
      { label: '首页', href: '/en' },
      { label: '关于', href: '/en/about' },
    ]);
    expect(config.focus).toEqual([{ label: 'AI 工程' }]);
    expect(config.socialLinks.find((link) => link.label === 'RSS')?.href).toBe('/en/rss.xml');
    expect(config.socialLinks.find((link) => link.label === 'GitHub')?.href).toBe(
      'https://github.com/acme',
    );

    // Built-in localized copy is only used when no global list exists.
    const builtIn = buildPublicSiteConfig({ siteName: 'Acme Notes Blog' }, 'en');
    expect(builtIn.navigation).toEqual(
      LOCALIZED_SITE_DEFAULTS.en.navigation.map((item) => ({
        label: item.label,
        href: localizePath(item.href, 'en'),
      })),
    );
    expect(builtIn.focus).toEqual(
      LOCALIZED_SITE_DEFAULTS.en.focus.map((label) => ({ label })),
    );
  });

  it('keeps the default locale on stored values and unprefixed paths', () => {
    const config = buildPublicSiteConfig(
      {
        ...stored,
        localeSettings: {
          en: { description: 'EN override', navigation: [{ label: 'Home', href: '/' }] },
        },
      },
      'zh-CN',
    );
    expect(config.description).toBe('中文站点描述');
    expect(config.bio).toBe('中文首页简介');
    expect(config.navigation).toEqual(stored.navigation);
    expect(config.focus).toEqual([{ label: 'AI 工程' }]);
    expect(config.socialLinks.find((link) => link.label === 'RSS')?.href).toBe('/rss.xml');
  });

  it('applies localeSettings overrides per locale and localizes their links', () => {
    const withOverrides = {
      ...stored,
      localeSettings: {
        en: {
          siteName: 'Acme English',
          description: 'English description',
          homeBio: 'English bio',
          tagline: 'English tagline',
          footerNote: 'English footer',
          navigation: [
            { label: 'Home', href: '/' },
            { label: 'Work', href: '/pages/work' },
          ],
          focus: [{ label: 'Systems', icon: 'brain' }],
        },
        ja: {
          siteName: 'アクメ',
          description: '',
          navigation: [],
          focus: [],
        },
      },
    };

    const enConfig = buildPublicSiteConfig(withOverrides, 'en');
    expect(enConfig.name).toBe('Acme English');
    expect(enConfig.shortName).toBe('Acme English');
    expect(enConfig.brandSuffix).toBe('');
    expect(enConfig.description).toBe('English description');
    expect(enConfig.bio).toBe('English bio');
    expect(enConfig.tagline).toBe('English tagline');
    expect(enConfig.footerNote).toBe('English footer');
    expect(enConfig.navigation).toEqual([
      { label: 'Home', href: '/en' },
      { label: 'Work', href: '/en/pages/work' },
    ]);
    expect(enConfig.focus).toEqual([{ label: 'Systems', icon: 'brain' }]);

    // Empty overrides inherit built-in defaults instead of clearing fields.
    const jaConfig = buildPublicSiteConfig(withOverrides, 'ja');
    expect(jaConfig.name).toBe('アクメ');
    expect(jaConfig.description).toBe(LOCALIZED_SITE_DEFAULTS.ja.description);
    expect(jaConfig.navigation).toEqual(
      LOCALIZED_SITE_DEFAULTS.ja.navigation.map((item) => ({
        label: item.label,
        href: localizePath(item.href, 'ja'),
      })),
    );
    expect(jaConfig.focus).toEqual(
      LOCALIZED_SITE_DEFAULTS.ja.focus.map((label) => ({ label })),
    );
  });

  it('exposes multilingualEnabled with a true default and false only when disabled', () => {
    expect(buildPublicSiteConfig({}).multilingualEnabled).toBe(true);
    expect(buildPublicSiteConfig({ multilingualEnabled: true }).multilingualEnabled).toBe(true);
    expect(buildPublicSiteConfig({ multilingualEnabled: false }).multilingualEnabled).toBe(false);
    expect(buildPublicSiteConfig({ multilingualEnabled: 'no' }).multilingualEnabled).toBe(true);
  });

  it('falls back to the env-derived static defaults for the default locale', () => {
    const config = fallbackPublicSiteConfig();
    expect(config.name).toBe(site.name);
    expect(config.description).toBe(site.description);
    expect(config.bio).toBe(site.bio);
    expect(config.navigation[0]).toEqual({ label: 'Home', href: '/' });
    expect(fallbackPublicSiteConfig('en').navigation[0]).toEqual({ label: 'Home', href: '/en' });
    expect(fallbackPublicSiteConfig('ja').navigation[0]).toEqual({ label: 'ホーム', href: '/ja' });
  });

  it('caches public site config per locale and invalidates all locales together', async () => {
    const db = new TestD1();
    const d1 = asD1(db);
    await new SiteSettingsRepository(d1).setMany(
      {
        siteName: 'Cached Site',
        localeSettings: {
          en: { description: 'Cached EN description' },
          ja: { description: 'キャッシュされた説明' },
        },
      },
      null,
    );

    invalidatePublicSiteConfigCache();
    expect((await getPublicSiteConfig({ DB: d1 })).description).toBe(site.description);
    expect((await getPublicSiteConfig({ DB: d1 }, 'en')).description).toBe(
      'Cached EN description',
    );
    expect((await getPublicSiteConfig({ DB: d1 }, 'ja')).description).toBe(
      'キャッシュされた説明',
    );

    await new SiteSettingsRepository(d1).setMany(
      {
        localeSettings: {
          en: { description: 'Updated EN description' },
          ja: { description: 'キャッシュされた説明' },
        },
      },
      null,
    );
    invalidatePublicSiteConfigCache();
    expect((await getPublicSiteConfig({ DB: d1 }, 'en')).description).toBe(
      'Updated EN description',
    );
    expect((await getPublicSiteConfig({ DB: d1 }, 'ja')).description).toBe(
      'キャッシュされた説明',
    );
  });
});

describe('locale settings validation and persistence', () => {
  it('accepts en/ja copy, navigation and focus overrides and rejects unknown locales', () => {
    const parsed = siteSettingsUpdateSchema.safeParse({
      localeSettings: {
        en: {
          siteName: ' EN Site ',
          description: 'EN description',
          navigation: [{ label: 'Home', href: '/' }],
          focus: [{ label: 'Systems', icon: 'cpu' }],
        },
        ja: { tagline: '日本語のタグライン' },
      },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.localeSettings?.en?.siteName).toBe('EN Site');
      expect(parsed.data.localeSettings?.ja?.tagline).toBe('日本語のタグライン');
    }
    expect(
      siteSettingsUpdateSchema.safeParse({ localeSettings: { fr: { description: 'FR' } } }).success,
    ).toBe(false);
    expect(
      siteSettingsUpdateSchema.safeParse({
        localeSettings: { en: { navigation: [{ label: 'Bad', href: 'javascript:alert(1)' }] } },
      }).success,
    ).toBe(false);
    const toggle = siteSettingsUpdateSchema.safeParse({ multilingualEnabled: false });
    expect(toggle.success).toBe(true);
    if (toggle.success) expect(toggle.data.multilingualEnabled).toBe(false);
    expect(siteSettingsUpdateSchema.safeParse({ multilingualEnabled: 'off' }).success).toBe(false);
  });

  it('merges partial localeSettings updates and normalizes stored values', async () => {
    const db = new TestD1();
    db.database
      .prepare(
        `INSERT INTO users (id, email, name, role, password_hash, password_salt, password_iterations, created_at, updated_at)
         VALUES ('user-1', 'admin@example.com', 'Admin', 'admin', 'x', 'x', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run();
    const service = new AdminSiteSettingsService(
      new SiteSettingsRepository(asD1(db)),
      {},
    );
    const initial = await service.get();
    expect(initial.settings.localeSettings).toEqual({
      en: {
        siteName: '',
        description: '',
        homeBio: '',
        tagline: '',
        footerNote: '',
        navigation: [],
        focus: [],
      },
      ja: {
        siteName: '',
        description: '',
        homeBio: '',
        tagline: '',
        footerNote: '',
        navigation: [],
        focus: [],
      },
    });

    const saved = await service.save(
      {
        localeSettings: {
          en: {
            description: 'EN description',
            navigation: [{ label: 'Home', href: '/' }],
            focus: [{ label: 'Systems', icon: 'brain' }],
          },
        },
      },
      'user-1',
    );
    expect(saved.localeSettings.en.description).toBe('EN description');
    expect(saved.localeSettings.en.navigation).toEqual([{ label: 'Home', href: '/' }]);
    expect(saved.localeSettings.en.focus).toEqual([{ label: 'Systems', icon: 'brain' }]);
    expect(saved.localeSettings.ja.description).toBe('');

    const merged = await service.save(
      {
        localeSettings: {
          en: { tagline: 'EN tagline' },
          ja: { siteName: ' 日本語サイト ' },
        },
      },
      'user-1',
    );
    expect(merged.localeSettings.en.description).toBe('EN description');
    expect(merged.localeSettings.en.tagline).toBe('EN tagline');
    expect(merged.localeSettings.en.navigation).toEqual([{ label: 'Home', href: '/' }]);
    expect(merged.localeSettings.ja.siteName).toBe('日本語サイト');

    const publicConfig = buildPublicSiteConfig(
      await new SiteSettingsRepository(asD1(db)).getAll(),
      'en',
    );
    expect(publicConfig.description).toBe('EN description');
    expect(publicConfig.tagline).toBe('EN tagline');
    expect(publicConfig.navigation).toEqual([{ label: 'Home', href: '/en' }]);
    expect(publicConfig.focus).toEqual([{ label: 'Systems', icon: 'brain' }]);

    // Turning multilingual off keeps stored copy but serves only the default
    // locale and rejects translation writes until re-enabled.
    const disabled = await service.save({ multilingualEnabled: false }, 'user-1');
    expect(disabled.multilingualEnabled).toBe(false);
    expect((await service.get()).settings.multilingualEnabled).toBe(false);
    const env = { DB: asD1(db) };
    expect((await getPublicSiteConfig(env)).multilingualEnabled).toBe(false);
    expect(await resolvePublicLocale(env, 'en')).toBe('zh-CN');
    expect(await resolvePublicLocale(env, null)).toBe('zh-CN');
    await expect(assertLocaleWriteAllowed(env, 'en')).rejects.toMatchObject({
      code: 'MULTILINGUAL_DISABLED',
    });
    await expect(assertLocaleWriteAllowed(env, 'zh-CN')).resolves.toBeUndefined();
    await expect(requireMultilingual(env)).rejects.toMatchObject({
      code: 'MULTILINGUAL_DISABLED',
    });
    expect(
      await enqueueAutoPostTranslations(env as unknown as Cloudflare.Env, 'missing', null),
    ).toEqual([]);

    const reenabled = await service.save({ multilingualEnabled: true }, 'user-1');
    expect(reenabled.multilingualEnabled).toBe(true);
    expect(await resolvePublicLocale(env, 'en')).toBe('en');
    await expect(requireMultilingual(env)).resolves.toBeUndefined();
    // Stored translations survived the disabled period.
    expect(reenabled.localeSettings.en.description).toBe('EN description');
  });
});
