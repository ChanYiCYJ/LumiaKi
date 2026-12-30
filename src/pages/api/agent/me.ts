import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { withAgentApi } from '@/server/http/agent-api';
import { API_TOKEN_SCOPE_DEFS } from '@/config/api-token-scopes';
import { getSkillArtifact, skillManifest } from '@/lib/skill-artifact';

export const GET: APIRoute = withAgentApi(
  { scope: null, rateLimit: { scope: 'agent:me', limit: 120, windowSeconds: 60 } },
  async ({ context, actor }) => {
    const skill = skillManifest(await getSkillArtifact(), new URL(context.request.url).origin);
    const granted = API_TOKEN_SCOPE_DEFS.filter((definition) =>
      actor.scopes.includes(definition.scope),
    ).map((definition) => ({
      scope: definition.scope,
      label: definition.label,
      description: definition.description,
    }));
    return jsonResponse(
      {
        user: {
          id: actor.user.id,
          name: actor.user.name,
          role: actor.user.role,
        },
        token: {
          id: actor.tokenId,
          name: actor.tokenName,
          prefix: actor.tokenPrefix,
          scopes: actor.scopes,
          expiresAt: actor.tokenExpiresAt,
        },
        baseUrl: `${new URL(context.request.url).origin}/api/agent`,
        scopes: granted,
        skill,
      },
      context,
    );
  },
);
