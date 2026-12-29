/// <reference types="astro/client" />

declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    KV: KVNamespace;
    MEDIA: R2Bucket;
    ENVIRONMENT?: string;
    SITE_NAME?: string;
    SITE_URL?: string;
  }
}

interface Env extends Cloudflare.Env {}
