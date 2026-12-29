import { describe, expect, it } from 'vitest';
import { gitalkIssueId, mergeGitalkSettings, resolveGitalkConfig } from '@/config/gitalk';

const completeEnv = {
  GITALK_CLIENT_ID: 'Iv1.example',
  GITALK_CLIENT_SECRET: 'client-secret-from-github-oauth-app',
  GITALK_REPO: 'lumia-comments',
  GITALK_OWNER: 'ChanYiCYJ',
};

describe('Gitalk comment configuration', () => {
  it('stays disabled until all OAuth and repository fields exist', () => {
    expect(
      resolveGitalkConfig(
        { GITALK_CLIENT_ID: 'id', GITALK_REPO: 'repo' },
        { path: '/posts/hello', title: 'Hello', body: 'Body' },
      ),
    ).toBeNull();
    expect(
      resolveGitalkConfig(completeEnv, { path: '/posts/hello', title: 'Hello', body: 'Body' }),
    ).not.toBeNull();
  });

  it('uses stable readable issue ids and ignores query parameters', () => {
    expect(gitalkIssueId('/posts/return-blog-to-reading')).toBe(
      'lumia-posts-return-blog-to-reading',
    );
    expect(gitalkIssueId('/posts/return-blog-to-reading')).toBe(
      gitalkIssueId('/posts/return-blog-to-reading?utm_source=test'),
    );
    expect(gitalkIssueId('/posts/return-blog-to-reading').length).toBeLessThanOrEqual(50);
  });

  it('hashes long paths into a deterministic id under the Gitalk limit', () => {
    const path = `/posts/${'very-long-article-slug-'.repeat(4)}`;
    const first = gitalkIssueId(path);
    expect(first.length).toBeLessThanOrEqual(50);
    expect(first).toBe(gitalkIssueId(path));
    expect(first).not.toBe(gitalkIssueId(`${path}-another`));
    expect(first.startsWith('lumia-')).toBe(true);
  });

  it('falls back to the owner as admin and the site-owned token proxy', () => {
    const config = resolveGitalkConfig(completeEnv, {
      path: '/posts/hello',
      title: 'Hello',
      body: 'Body',
      language: 'zh-CN',
    });
    expect(config).toMatchObject({
      admin: ['ChanYiCYJ'],
      labels: ['Gitalk'],
      proxy: '/api/comments/gitalk/token',
      language: 'zh-CN',
      distractionFreeMode: false,
      id: 'lumia-posts-hello',
    });
  });

  it('reads admin lists, custom labels, language and proxy from env', () => {
    const config = resolveGitalkConfig(
      {
        ...completeEnv,
        GITALK_ADMIN: 'ChanYiCYJ, co-maintainer',
        GITALK_LABELS: 'Lumia Comments, Gitalk',
        GITALK_LANGUAGE: 'en',
        GITALK_PROXY: 'https://comments.example.com/token',
        GITALK_DISTRACTION_FREE_MODE: 'true',
      },
      { path: '/posts/hello', title: 'Hello', body: 'Body' },
    );
    expect(config).toMatchObject({
      admin: ['ChanYiCYJ', 'co-maintainer'],
      labels: ['Lumia Comments', 'Gitalk'],
      language: 'en',
      proxy: 'https://comments.example.com/token',
      distractionFreeMode: true,
    });
  });

  it('lets saved settings override env values while falling back per field', () => {
    const merged = mergeGitalkSettings(completeEnv, {
      clientID: 'db-client',
      repo: 'db-repo',
      owner: 'db-owner',
      admin: 'db-owner, db-maintainer',
      proxy: '',
    });
    expect(merged).toMatchObject({
      clientID: 'db-client',
      // Empty/omitted stored fields continue to use the env fallback.
      clientSecret: completeEnv.GITALK_CLIENT_SECRET,
      repo: 'db-repo',
      owner: 'db-owner',
      admin: ['db-owner', 'db-maintainer'],
      proxy: '/api/comments/gitalk/token',
    });
  });

  it('honours saved credentials/disable state for the public article config', () => {
    const post = { path: '/posts/hello', title: 'Hello', body: 'Body' };
    const config = resolveGitalkConfig(
      {},
      post,
      {
        enabled: true,
        clientID: 'db-client',
        clientSecret: 'db-secret',
        repo: 'db-repo',
        owner: 'db-owner',
      },
    );
    expect(config).toMatchObject({
      clientID: 'db-client',
      clientSecret: 'db-secret',
      repo: 'db-repo',
      owner: 'db-owner',
      admin: ['db-owner'],
    });
    expect(resolveGitalkConfig({}, post, { enabled: false })).toBeNull();
  });
});
