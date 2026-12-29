import type { APIRoute } from 'astro';

import { getArchivePosts } from '@/server/blog/service';

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export const GET: APIRoute = async ({ url }) => {
  try {
    const origin = url.origin;
    const routes = ['/', '/articles', '/categories', '/tags', '/archives', '/about'];
    const urls = routes.map((route) => `<url><loc>${escapeXml(`${origin}${route}`)}</loc></url>`);
    for (const post of await getArchivePosts()) {
      urls.push(
        `<url><loc>${escapeXml(`${origin}/posts/${post.slug}`)}</loc><lastmod>${escapeXml(post.updatedAt)}</lastmod></url>`,
      );
    }
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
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
