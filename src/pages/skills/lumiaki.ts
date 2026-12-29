import type { APIRoute } from 'astro';
import skillMarkdown from '@/skills/lumiaki/SKILL.md?raw';

const isDevServer = import.meta.env.DEV && import.meta.env.MODE === 'development';

export const GET: APIRoute = () =>
  new Response(skillMarkdown, {
    status: 200,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': 'attachment; filename="SKILL.md"',
      'Cache-Control': isDevServer ? 'no-store' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  });
