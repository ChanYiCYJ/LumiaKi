import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, requireAuth } from '@/server/http/api';
import { GenerationRepository } from '@/server/db/generation-repository';

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const env = getEnv();
    const repo = new GenerationRepository(env.DB);
    const generations = await repo.listByUser({ userId: auth.user.id, limit: 50 });
    return jsonResponse({ generations }, context);
  },
  { auth: 'required', csrf: false },
);
