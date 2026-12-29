import type { APIRoute } from 'astro';

import { getEnv } from '@/server/env';
import { fallbackPublicSiteConfig, getPublicSiteConfig } from '@/server/services/public-site-config';
import type { PostSummary } from '@/lib/content/types';
import { getFeedPosts } from '@/server/blog/service';
import { DEFAULT_LOCALE, localizePath, type Locale } from '@/i18n/config';

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function feedLanguage(locale: Locale): string {
  if (locale === 'en') return 'en';
  if (locale === 'ja') return 'ja';
  return 'zh-cn';
}

function itemXml(post: PostSummary, origin: string, author: string, locale: Locale): string {
  const link = `${origin}${localizePath(`/posts/${post.slug}`, locale)}`;
  const categories = [post.category?.name, ...post.tags.map((tag) => tag.name)]
    .filter((value): value is string => Boolean(value))
    .map((value) => `<category>${escapeXml(value)}</category>`)
    .join('');
  return `<item>
  <title>${escapeXml(post.title)}</title>
  <link>${escapeXml(link)}</link>
  <guid isPermaLink="true">${escapeXml(link)}</guid>
  <pubDate>${new Date(post.publishedAt).toUTCString()}</pubDate>
  <description>${escapeXml(post.summary)}</description>
  <author>${escapeXml(author)}</author>
  ${categories}
</item>`;
}

export const GET: APIRoute = async ({ url, locals }) => {
  try {
    const locale = (locals.locale as Locale | undefined) ?? DEFAULT_LOCALE;
    const site =
      locals.siteConfig ??
      (await getPublicSiteConfig(getEnv(), locale)) ??
      fallbackPublicSiteConfig(locale);
    const posts = await getFeedPosts(50, locale);
    const origin = url.origin;
    const items = posts.map((post) => itemXml(post, origin, site.author, locale)).join('\n');
    const homeLink = `${origin}${localizePath('/', locale)}`;
    const selfLink = `${origin}${localizePath('/rss.xml', locale)}`;
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>${escapeXml(site.name)}</title>
  <link>${escapeXml(homeLink)}</link>
  <description>${escapeXml(site.description)}</description>
  <language>${feedLanguage(locale)}</language>
  <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
  <atom:link href="${escapeXml(selfLink)}" rel="self" type="application/rss+xml" />
  ${items}
</channel>
</rss>`;
    return new Response(xml, {
      headers: {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': 'public, max-age=300, stale-while-revalidate=600',
      },
    });
  } catch (error) {
    console.error('[rss.xml]', error);
    return new Response('RSS feed is temporarily unavailable.', { status: 503 });
  }
};
