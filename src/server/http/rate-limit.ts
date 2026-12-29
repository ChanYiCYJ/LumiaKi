import { AppError } from './errors';

interface MemoryEntry {
  count: number;
  resetAt: number;
}

const memory = new Map<string, MemoryEntry>();

export interface RateLimitOptions {
  limit: number;
  windowSeconds: number;
  scope: string;
  identity: string;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

/**
 * Fixed-window limiter backed by KV. KV is eventually consistent, so this is a
 * best-effort abuse guard; critical one-time actions are additionally protected
 * by D1 uniqueness and human approval. A per-isolate map is used if KV is absent
 * in a local/test environment.
 */
export async function checkRateLimit(
  env: Cloudflare.Env,
  options: RateLimitOptions,
): Promise<RateLimitResult> {
  const now = Date.now();
  const windowMs = options.windowSeconds * 1_000;
  const windowStart = Math.floor(now / windowMs);
  const resetAt = (windowStart + 1) * windowMs;
  const key = `rl:${options.scope}:${options.identity}:${windowStart}`;
  let count = 0;

  if (env.KV) {
    const raw = await env.KV.get(key);
    count = Number(raw ?? 0) || 0;
    if (count >= options.limit) {
      return {
        allowed: false,
        limit: options.limit,
        remaining: 0,
        resetAt,
        retryAfterSeconds: Math.max(1, Math.ceil((resetAt - now) / 1_000)),
      };
    }
    await env.KV.put(key, String(count + 1), {
      expirationTtl: Math.max(options.windowSeconds + 5, 60),
    });
    count += 1;
  } else {
    for (const [entryKey, entry] of memory) {
      if (entry.resetAt <= now) memory.delete(entryKey);
    }
    const entry = memory.get(key) ?? { count: 0, resetAt };
    entry.count += 1;
    memory.set(key, entry);
    count = entry.count;
    if (count > options.limit) {
      return {
        allowed: false,
        limit: options.limit,
        remaining: 0,
        resetAt,
        retryAfterSeconds: Math.max(1, Math.ceil((resetAt - now) / 1_000)),
      };
    }
  }
  return {
    allowed: true,
    limit: options.limit,
    remaining: Math.max(0, options.limit - count),
    resetAt,
    retryAfterSeconds: 0,
  };
}

export async function enforceRateLimit(
  env: Cloudflare.Env,
  options: RateLimitOptions,
): Promise<RateLimitResult> {
  let result: RateLimitResult;
  try {
    result = await checkRateLimit(env, options);
  } catch (error) {
    // Never silently disable rate limiting on failure. For local resilience we
    // fall back to the in-memory limiter; for a missing/damaged KV this still
    // protects the isolate.
    console.error('[rate-limit] KV failure, falling back to memory', {
      scope: options.scope,
      message: (error as Error).message,
    });
    const fakeEnv = { KV: undefined } as unknown as Cloudflare.Env;
    result = await checkRateLimit(fakeEnv, options);
  }
  if (!result.allowed) {
    throw new AppError(
      429,
      'RATE_LIMITED',
      '请求过于频繁，请稍后再试',
      {
        details: {
          limit: result.limit,
          retryAfterSeconds: result.retryAfterSeconds,
          resetAt: new Date(result.resetAt).toISOString(),
        },
        retryable: true,
      },
    );
  }
  return result;
}
