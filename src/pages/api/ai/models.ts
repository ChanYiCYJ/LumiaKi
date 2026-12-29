import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse } from '@/server/http/api';
import { ProviderRepository } from '@/server/db/provider-repository';
import { ProviderService } from '@/server/services/provider-service';

export const GET: APIRoute = withApi(
  async (context) => {
    const env = getEnv();
    const service = new ProviderService(env, new ProviderRepository(env.DB));
    const [models, providers] = await Promise.all([
      service.listModels(),
      service.listProviderInfos(),
    ]);
    return jsonResponse({ models, providers }, context);
  },
  { auth: 'required', csrf: false },
);
