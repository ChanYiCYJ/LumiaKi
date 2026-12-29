import {
  isGitalkConfigComplete,
  mergeGitalkSettings,
  type GitalkRuntimeEnv,
} from '@/config/gitalk';
import { SiteSettingsRepository } from '../db/site-settings-repository';
import type { Db } from '../db/repository';
import { AppError } from '../http/errors';

export interface GitalkOAuthCredentials {
  clientID: string;
  clientSecret: string;
}

export interface GitalkCodeExchangeResult {
  ok: boolean;
  status: number;
  data: Record<string, unknown>;
}

/**
 * Gitalk's same-origin token proxy must use the same effective configuration
 * as the widget: values saved in Settings take precedence, with GITALK_* env
 * values as fallback. Reading env-only here would break admin-configured
 * comments with a 503 when only D1 holds the OAuth app credentials.
 */
export async function resolveGitalkOAuthCredentials(
  db: Db,
  env: GitalkRuntimeEnv,
): Promise<GitalkOAuthCredentials | null> {
  const stored = await new SiteSettingsRepository(db).get('gitalk');
  const merged = mergeGitalkSettings(env, stored);
  if (!merged.enabled || !isGitalkConfigComplete(merged)) return null;
  return { clientID: merged.clientID, clientSecret: merged.clientSecret };
}

export async function exchangeGitalkOAuthCode(
  credentials: GitalkOAuthCredentials,
  code: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GitalkCodeExchangeResult> {
  let upstream: Response;
  try {
    upstream = await fetchImpl('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'Lumiaki-Gitalk-Proxy',
      },
      body: new URLSearchParams({
        client_id: credentials.clientID,
        client_secret: credentials.clientSecret,
        code,
      }),
    });
  } catch {
    throw new AppError(502, 'GITALK_OAUTH_UNAVAILABLE', 'GitHub OAuth 服务暂时不可用，请稍后重试', {
      retryable: true,
    });
  }

  const raw = await upstream.text();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new AppError(502, 'GITALK_OAUTH_INVALID_RESPONSE', 'GitHub OAuth 返回了无法识别的响应');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new AppError(502, 'GITALK_OAUTH_INVALID_RESPONSE', 'GitHub OAuth 返回了无法识别的响应');
  }
  return {
    ok: upstream.ok,
    status: upstream.status,
    data: data as Record<string, unknown>,
  };
}
