import { describe, expect, it } from 'vitest';
import { deriveBrand, navItems, site, socialLinks } from '@/config/site';
import {
  buildPublicSiteConfig,
  getPublicSiteConfig,
  invalidatePublicSiteConfigCache,
  normalizePublicFocus,
  normalizePublicNavigation,
  visibleSocialLinks,
} from '@/server/services/public-site-config';

describe('public site config from existing site_settings', () => {
  it('falls back to the env-derived static defaults', () => {
    const config = buildPublicSiteConfig({});
    expect(config.name).toBe(site.name);
    expect(config.shortName).toBe('Lumiaki');
    expect(config.brandSuffix).toBe('');
    expect(config.bio).toBe(site.bio);
    expect(config.description).toBe(site.description);
    expect(config.navigation).toEqual(navItems.map((item) => ({ label: item.label, href: item.href })));
    expect(config.socialLinks.length).toBe(socialLinks().length);
    expect(config.defaultTheme).toBe('system');
  });

  it('reads backgroundTint from site_settings with blue default and safe fallbacks', () => {
    expect(buildPublicSiteConfig({}).backgroundTint).toBe('#2563eb');
    expect(buildPublicSiteConfig({ backgroundTint: '#10B981' }).backgroundTint).toBe('#10b981');
    expect(buildPublicSiteConfig({ backgroundTint: '#6366F1' }).backgroundTint).toBe('#6366f1');
    expect(buildPublicSiteConfig({ backgroundTint: 'blue' }).backgroundTint).toBe('#2563eb');
    expect(buildPublicSiteConfig({ backgroundTint: 'url(javascript:alert(1))' }).backgroundTint).toBe(
      '#2563eb',
    );
  });

  it('reads defaultTheme from site_settings with safe fallbacks', () => {
    expect(buildPublicSiteConfig({ defaultTheme: 'dark' }).defaultTheme).toBe('dark');
    expect(buildPublicSiteConfig({ defaultTheme: 'light' }).defaultTheme).toBe('light');
    expect(buildPublicSiteConfig({ defaultTheme: 'system' }).defaultTheme).toBe('system');
    expect(buildPublicSiteConfig({ defaultTheme: 'sepia' }).defaultTheme).toBe('system');
  });

  it('maps D1 siteName through the existing brand split', () => {
    expect(deriveBrand('Acme Blog')).toEqual({ shortName: 'Acme', brandSuffix: 'Blog' });
    expect(deriveBrand('Lumia')).toEqual({ shortName: 'Lumia', brandSuffix: '' });
    expect(deriveBrand('Lumiaki')).toEqual({ shortName: 'Lumiaki', brandSuffix: '' });
    const config = buildPublicSiteConfig({
      siteName: 'Studio Notes Blog',
      homeBio: 'Studio bio',
      tagline: 'Studio tagline',
      footerNote: 'Studio footer',
      logoUrl: '/api/media/logo/content',
      faviconUrl: '/favicon.svg',
      description: 'Studio description',
      navigation: [{ label: 'Home', href: '/' }, { label: 'Work', href: '/pages/work' }],
      socialLinks: [
        { label: 'GitHub', url: 'https://github.com/example', icon: 'github', visible: true },
        { label: 'Hidden', url: 'https://hidden.example', visible: false },
        { label: 'RSS', href: '/rss.xml', icon: 'rss' },
      ],
    });
    expect(config).toMatchObject({
      name: 'Studio Notes Blog',
      shortName: 'Studio Notes',
      brandSuffix: 'Blog',
      bio: 'Studio bio',
      tagline: 'Studio tagline',
      footerNote: 'Studio footer',
      description: 'Studio description',
      logoUrl: '/api/media/logo/content',
      navigation: [{ label: 'Home', href: '/' }, { label: 'Work', href: '/pages/work' }],
    });
    expect(visibleSocialLinks(config).map((link) => link.label)).toEqual(['GitHub', 'RSS']);
    expect(config.socialLinks.find((link) => link.label === 'RSS')?.href).toBe('/rss.xml');
  });

  it('exposes profile and home media settings with logo fallbacks', () => {
    const empty = buildPublicSiteConfig({});
    expect(empty.authorAvatar).toBe(site.logoUrl);
    expect(empty.homeHeroImage).toBe('');
    expect(empty.homeBackgroundImage).toBe('');
    expect(empty.shareImage).toBe('');
    const logoOnly = buildPublicSiteConfig({ logoUrl: '/api/media/logo/content' });
    expect(logoOnly.faviconUrl).toBe('/api/media/logo/content');
    expect(logoOnly.authorAvatar).toBe('/api/media/logo/content');
    const config = buildPublicSiteConfig({
      authorAvatar: '/api/media/avatar/content',
      homeHeroImage: '/api/media/hero/content',
      homeBackgroundImage: '/api/media/bg/content',
      shareImage: '/api/media/share/content',
    });
    expect(config).toMatchObject({
      authorAvatar: '/api/media/avatar/content',
      homeHeroImage: '/api/media/hero/content',
      homeBackgroundImage: '/api/media/bg/content',
      shareImage: '/api/media/share/content',
    });
  });

  it('normalizes hidden default home blocks', () => {
    expect(buildPublicSiteConfig({}).homeHiddenModules).toEqual([]);
    expect(
      buildPublicSiteConfig({ homeHiddenModules: ['latest', 'unknown', 'latest', 'profile'] })
        .homeHiddenModules,
    ).toEqual(['profile', 'latest']);
  });

  it('normalizes default home block order and before/after slots without losing blocks', () => {
    const defaults = buildPublicSiteConfig({}).homeModuleLayout;
    expect(defaults).toEqual([
      { id: 'profile', position: 'before' },
      { id: 'featured', position: 'after' },
      { id: 'latest', position: 'after' },
      { id: 'taxonomy', position: 'after' },
    ]);

    const reordered = buildPublicSiteConfig({
      homeModuleLayout: [
        { id: 'latest', position: 'after' },
        { id: 'profile', position: 'after' },
        { id: 'latest', position: 'before' },
        { id: 'unknown', position: 'before' },
        { id: 'taxonomy', position: 'before' },
      ],
    }).homeModuleLayout;
    expect(reordered).toEqual([
      { id: 'latest', position: 'after' },
      { id: 'profile', position: 'after' },
      { id: 'taxonomy', position: 'before' },
      { id: 'featured', position: 'after' },
    ]);
    expect(reordered.map((item) => item.id).sort()).toEqual(
      ['featured', 'latest', 'profile', 'taxonomy'],
    );
  });

  it('respects an explicitly cleared social list and navigation list', () => {
    const config = buildPublicSiteConfig({ socialLinks: [], navigation: [] });
    expect(config.socialLinks).toEqual([]);
    expect(config.navigation).toEqual([]);
  });

  it('normalizes malformed navigation without throwing', () => {
    expect(normalizePublicNavigation('bad')).toEqual(
      navItems.map((item) => ({ label: item.label, href: item.href })),
    );
    expect(normalizePublicNavigation([{ label: '', href: '/' }, { label: 'Ok', href: '/ok' }])).toEqual([
      { label: 'Ok', href: '/ok' },
    ]);
  });

  it('reads focus items from site_settings with icon/logo support and defaults', () => {
    expect(buildPublicSiteConfig({}).focus).toEqual(site.focus);
    expect(buildPublicSiteConfig({}).focus.map((item) => item.label)).toEqual([
      'AI Engineering',
      'Web Development',
      'Knowledge Systems',
    ]);

    const config = buildPublicSiteConfig({
      focus: [
        { label: ' AI Systems ', icon: 'brain', iconUrl: '/api/media/logo/content' },
        { label: 'Web', icon: 'not-an-icon', iconUrl: 'javascript:alert(1)' },
        'Legacy text',
        { label: 'Remote', iconUrl: 'https://cdn.example.com/logo.png' },
        { label: '' },
        null,
      ],
    });
    expect(config.focus).toEqual([
      { label: 'AI Systems', icon: 'brain', iconUrl: '/api/media/logo/content' },
      { label: 'Web' },
      { label: 'Legacy text' },
      { label: 'Remote', iconUrl: 'https://cdn.example.com/logo.png' },
    ]);
    expect(buildPublicSiteConfig({ focus: [] }).focus).toEqual([]);
    expect(normalizePublicFocus('bad')).toEqual([]);
  });

  it('caches the public site config briefly and invalidates it after settings writes', async () => {
    let reads = 0;
    let storedName = 'Cached Blog';
    const db = {
      prepare: () => ({
        all: async () => {
          reads += 1;
          return {
            results: [{ key: 'siteName', value_json: JSON.stringify(storedName) }],
          };
        },
      }),
    } as unknown as D1Database;

    invalidatePublicSiteConfigCache();
    expect((await getPublicSiteConfig({ DB: db })).name).toBe('Cached Blog');
    expect((await getPublicSiteConfig({ DB: db })).name).toBe('Cached Blog');
    expect(reads).toBe(1);

    storedName = 'Updated Blog';
    invalidatePublicSiteConfigCache();
    expect((await getPublicSiteConfig({ DB: db })).name).toBe('Updated Blog');
    expect(reads).toBe(2);
  });
});
