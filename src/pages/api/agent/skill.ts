import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { withAgentApi } from '@/server/http/agent-api';
import { getSkillArtifact, skillManifest } from '@/lib/skill-artifact';

/**
 * Agent-facing hot-update manifest. Agents poll this cheap endpoint (or read
 * the `skill` block from /api/agent/me) and only re-download SKILL.md when
 * `version` changes.
 */
export const GET: APIRoute = withAgentApi(
  { scope: null, rateLimit: { scope: 'agent:skill', limit: 120, windowSeconds: 60 } },
  async ({ context }) => {
    const artifact = await getSkillArtifact();
    const origin = new URL(context.request.url).origin;
    return jsonResponse({ skill: skillManifest(artifact, origin) }, context);
  },
);
