/**
 * Hand-maintained binding types for local type-checking.
 *
 * `wrangler types` can regenerate this file in an environment where the
 * workerd runtime cache is writable. Keep this interface in sync with
 * wrangler.jsonc; provider secrets are intentionally optional because they
 * are provisioned with `wrangler secret put` / `.dev.vars`.
 */

import type { D1Database, KVNamespace, R2Bucket } from '@cloudflare/workers-types';

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      KV: KVNamespace;
      MEDIA: R2Bucket;
      ENVIRONMENT?: string;
      SITE_NAME?: string;
      SITE_URL?: string;
      ADMIN_BOOTSTRAP_TOKEN?: string;
      ADMIN_EMAIL?: string;
      ALLOW_INSECURE_PROVIDER_URLS?: string;
      OPENAI_API_KEY?: string;
      DEEPSEEK_API_KEY?: string;
      MOONSHOT_API_KEY?: string;
      DASHSCOPE_API_KEY?: string;
      ZHIPU_API_KEY?: string;
      CUSTOM_OPENAI_API_KEY?: string;
      // 32-byte base64/base64url or 64-char hex key used to encrypt optional
      // provider API keys saved from the admin UI (AES-256-GCM).
      CREDENTIALS_ENCRYPTION_KEY?: string;
      // Optional dedicated GitHub OAuth App for admin login binding.
      // Callback URL must be <SITE_URL>/api/auth/github/callback.
      GITHUB_OAUTH_CLIENT_ID?: string;
      GITHUB_OAUTH_CLIENT_SECRET?: string;
      // Optional Gitalk comments (GitHub OAuth App + public Issues repository).
      GITALK_CLIENT_ID?: string;
      GITALK_CLIENT_SECRET?: string;
      GITALK_REPO?: string;
      GITALK_OWNER?: string;
      GITALK_ADMIN?: string;
      GITALK_LABELS?: string;
      GITALK_LANGUAGE?: string;
      GITALK_PROXY?: string;
      GITALK_DISTRACTION_FREE_MODE?: string;
      // Provider secret names are configurable, so arbitrary secret bindings
      // must be readable through a string index as well.
      [key: string]: unknown;
    }
  }

  interface Env extends Cloudflare.Env {}
}
