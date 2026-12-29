import type { APIRoute } from 'astro';

import { getEnv } from '@/server/env';
import { getDb } from '@/server/db';
import { listPublishedTranslationRows } from '@/server/blog/repository';
import { PageRepository } from '@/server/db/page-repository';
import { getPublicSiteConfig } from '@/server/services/public-site-config';
import {
  DEFAULT_LOCALE,
  LOCALES,
  LOCALE_META,
  localizePath,
  type Locale,
} from '@/i18n/config';

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

interface LocalizedEntry {
  locale: Locale;
  path: string;
  lastmod: string | null;
}

function renderUrl(entry: LocalizedEntry, entries: LocalizedEntry[], origin: string): string {
  const alternates = new Map<Locale, string>();
  for (const item of entries) alternates.set(item.locale, `${origin}${item.path}`);
  const xDefault = alternates.get(DEFAULT_LOCALE) ?? alternates.values().next().value;
  const links = LOCALES.filter((locale) => alternates.has(locale))
    .map(
      (locale) =>
        `    <xhtml:link rel="alternate" hreflang="${LOCALE_META[locale].htmlLang}" href="${escapeXml(alternates.get(locale) ?? '')}" />`,
    )
    .join('\n');
  const xDefaultLink = xDefault
    ? `\n    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(xDefault)}" />`
    : '';
  const lastmod = entry.lastmod ? `\n    <lastmod>${escapeXml(entry.lastmod)}</lastmod>` : '';
  return `<url>\n    <loc>${escapeXml(`${origin}${entry.path}`)}</loc>${lastmod}\n${links}${xDefaultLink}\n  </url>`;
}

function groupEntries(
  rows: Array<{ translation_group_id: string; locale: Locale; slug: string; updated_at: string }>,
  toPath: (slug: string) => string,
  forceDefaultLocale = false,
): LocalizedEntry[][] {
  const groups = new Map<string, LocalizedEntry[]>();
  for (const row of rows) {
    const list = groups.get(row.translation_group_id) ?? [];
    const locale = forceDefaultLocale ? DEFAULT_LOCALE : row.locale;
    list.push({
      locale,
      path: localizePath(toPath(row.slug), locale),
      lastmod: row.updated_at,
    });
    groups.set(row.translation_group_id, list);
  }
  return [...groups.values()];
}

export const GET: APIRoute = async ({ url }) => {
  try {
    const origin = url.origin;
    const multilingualEnabled = (await getPublicSiteConfig(getEnv(), DEFAULT_LOCALE))
      .multilingualEnabled;
    // With multilingual output disabled only the default-locale site exists;
    // each translation group is represented by its original row.
    const locales: readonly Locale[] = multilingualEnabled ? LOCALES : [DEFAULT_LOCALE];
    const staticRoutes = ['/', '/articles', '/categories', '/tags', '/archives', '/about'];
    const urls: string[] = [];
    for (const route of staticRoutes) {
      const entries = locales.map<LocalizedEntry>((locale) => ({
        locale,
        path: localizePath(route, locale),
        lastmod: null,
      }));
      for (const entry of entries) urls.push(renderUrl(entry, entries, origin));
    }

    const now = new Date().toISOString();
    const originalOnly = <T extends { is_original: boolean }>(rows: T[]): T[] =>
      multilingualEnabled ? rows : rows.filter((row) => row.is_original);
    const postRows = originalOnly(await listPublishedTranslationRows(getDb(), now));
    for (const entries of groupEntries(
      postRows,
      (slug) => `/posts/${slug}`,
      !multilingualEnabled,
    )) {
      for (const entry of entries) urls.push(renderUrl(entry, entries, origin));
    }

    const pageRows = originalOnly(
      await new PageRepository(getEnv().DB).listPublishedTranslationRows(),
    );
    for (const entries of groupEntries(
      pageRows,
      (slug) => `/pages/${slug}`,
      !multilingualEnabled,
    )) {
      for (const entry of entries) urls.push(renderUrl(entry, entries, origin));
    }

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.join('\n')}
</urlset>`;
    return new Response(xml, {
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=300, stale-while-revalidate=600',
      },
    });
  } catch (error) {
    console.error('[sitemap.xml]', error);
    return new Response('Sitemap is temporarily unavailable.', { status: 503 });
  }
};
