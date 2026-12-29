import type { GitalkConfig, GitalkRuntimeEnv } from '@/config/gitalk';
import { resolveGitalkConfig } from '@/config/gitalk';
import type { Locale } from '@/i18n/config';
import { SiteSettingsRepository } from '@/server/db/site-settings-repository';

export interface PublicCommentsInput {
  /** Canonical public path of the content, used as the Gitalk issue id. */
  path: string;
  /** Content title; the site name is appended when provided. */
  title: string;
  /** Optional summary shown when Gitalk creates the GitHub issue. */
  description?: string;
  locale: Locale;
  siteName?: string;
  /** Site origin (no trailing slash), e.g. https://example.com. */
  siteUrl: string;
}

/** Same origin resolution as the article comments: SITE_URL wins, then the request origin. */
export function resolveCommentsSiteUrl(
  env: Pick<Cloudflare.Env, 'SITE_URL'>,
  fallbackOrigin: string,
): string {
  const configured = typeof env.SITE_URL === 'string' ? env.SITE_URL.trim() : '';
  return (configured || fallbackOrigin).replace(/\/+$/, '');
}

/**
 * Resolves the shared Gitalk configuration for any public comments surface
 * (article footer, standalone page section, homepage module). Article comments
 * additionally require the article-level `commentsEnabled` flag before calling
 * this helper; the site-level Gitalk enable flag is enforced here.
 */
export async function resolvePublicCommentsConfig(
  env: Pick<Cloudflare.Env, 'DB'> & GitalkRuntimeEnv,
  input: PublicCommentsInput,
): Promise<GitalkConfig | null> {
  const stored = await new SiteSettingsRepository(env.DB).get('gitalk');
  const title = input.siteName ? `${input.title} · ${input.siteName}` : input.title;
  return resolveGitalkConfig(
    env,
    {
      path: input.path,
      title,
      body: `${input.siteUrl}${input.path}\n\n${input.description ?? ''}`.trim(),
      language: input.locale,
    },
    stored,
  );
}
