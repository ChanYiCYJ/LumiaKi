import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, requireAuth } from '@/server/http/api';
import { ConversationRepository } from '@/server/db/conversation-repository';
import { BadRequestError } from '@/server/http/errors';

const querySchema = z.object({
  q: z.string().trim().max(100).optional(),
  scopePageId: z.string().uuid().optional(),
});

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const env = getEnv();
    const parsed = querySchema.safeParse({
      q: context.url.searchParams.get('q') ?? undefined,
      scopePageId: context.url.searchParams.get('scopePageId') ?? undefined,
    });
    if (!parsed.success) throw new BadRequestError('查询参数不合法', parsed.error.issues);
    const conversations = await new ConversationRepository(env.DB).listByUser(
      auth.user.id,
      100,
      parsed.data.q,
      parsed.data.scopePageId ?? null,
    );
    return jsonResponse({ conversations }, context);
  },
  { auth: 'required', csrf: false },
);
