import { handle } from '@astrojs/cloudflare/handler';
import { drainQueuedTranslationJobs } from './server/services/translation-job-service';

/**
 * Custom Worker entry: Astro still handles every HTTP request, while the cron
 * trigger drains durable translation jobs that outlived a request's waitUntil
 * window (large batch publishes, interrupted runs, or provider retries).
 */
export default {
  fetch: handle,
  async scheduled(_controller: unknown, env: Cloudflare.Env): Promise<void> {
    await drainQueuedTranslationJobs(env);
  },
};
