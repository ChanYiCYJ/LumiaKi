import type { APIRoute } from 'astro';

import { APP_NAME, APP_VERSION, APP_VERSION_LABEL, RELEASE_URL, REPOSITORY_URL } from '@/config/version';
import { jsonResponse } from '@/server/http/api';

export const GET: APIRoute = (context) =>
  jsonResponse(
    {
      name: APP_NAME,
      version: APP_VERSION,
      tag: APP_VERSION_LABEL,
      releaseUrl: RELEASE_URL,
      repositoryUrl: REPOSITORY_URL,
    },
    context,
  );
