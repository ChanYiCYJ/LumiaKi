import type { APIRoute } from 'astro';
import { getSkillArtifact, ifNoneMatchMatches } from '@/lib/skill-artifact';

const isDevServer = import.meta.env.DEV && import.meta.env.MODE === 'development';

export const GET: APIRoute = async ({ request }) => {
  const artifact = await getSkillArtifact();
  const headers = {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': 'attachment; filename="SKILL.md"',
      // Always revalidate so an Agent gets the newest Skill after a deploy;
      // ETag makes the common unchanged case a cheap 304.
      'Cache-Control': isDevServer ? 'no-store' : 'no-cache, must-revalidate',
      ETag: artifact.etag,
      'X-Lumiaki-Skill-Version': artifact.version,
      'X-Content-Type-Options': 'nosniff',
  };
  if (ifNoneMatchMatches(request?.headers.get('if-none-match') ?? null, artifact.etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(artifact.markdown, {
    status: 200,
    headers,
  });
};
