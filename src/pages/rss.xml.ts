import type { APIRoute } from 'astro';

import { site } from '@/config/site';
import type { PostSummary } from '@/lib/content/types';
import { getFeedPosts } from '@/server/blog/service';

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function itemXml(post: PostSummary, origin: string): string {
  const link = `${origin}/posts/${post.slug}`;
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
  <author>${escapeXml(site.author)}</author>
  ${categories}
</item>`;
}

export const GET: APIRoute = async ({ url }) => {
  try {
    const posts = await getFeedPosts(50);
    const origin = url.origin;
    const items = posts.map((post) => itemXml(post, origin)).join('\n');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>${escapeXml(site.name)}</title>
  <link>${escapeXml(origin)}</link>
  <description>${escapeXml(site.description)}</description>
  <language>zh-cn</language>
  <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
  <atom:link href="${escapeXml(`${origin}/rss.xml`)}" rel="self" type="application/rss+xml" />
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
