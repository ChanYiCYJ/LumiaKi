import type { APIRoute } from 'astro';
import { withApi, jsonResponse } from '@/server/http/api';

export const GET: APIRoute = withApi(
  async (context, auth) => {
    return jsonResponse(
      {
        authenticated: Boolean(auth),
        user: auth?.user ?? null,
        csrfToken: auth?.csrfToken ?? null,
      },
      context,
    );
  },
  { auth: 'optional', csrf: false },
);
