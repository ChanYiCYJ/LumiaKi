import { env } from 'cloudflare:workers';

export function getEnv(): Cloudflare.Env {
  return env as unknown as Cloudflare.Env;
}
