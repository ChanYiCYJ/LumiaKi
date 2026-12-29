import { useCallback, useEffect, useRef, useState } from 'react';
import { getT } from '@/i18n';
import { DEFAULT_LOCALE, type Locale } from '@/i18n/config';

interface GitalkOptions {
  clientID: string;
  clientSecret: string;
  repo: string;
  owner: string;
  admin: string[];
  id: string;
  title: string;
  body: string;
  language: string;
  labels: string[];
  proxy: string;
  distractionFreeMode: boolean;
}

interface GitalkInstance {
  render(container: HTMLElement | string): void;
}

type GitalkConstructor = new (options: GitalkOptions) => GitalkInstance;

interface GitalkModule {
  default?: GitalkConstructor;
  Gitalk?: GitalkConstructor;
}

type LoadState = 'loading' | 'ready' | 'error';

/**
 * Loads Gitalk lazily (and only once the comments area approaches the viewport)
 * so the 700KB+ legacy widget never blocks article content or first paint.
 *
 * Gitalk is a client-side GitHub Issues client: it redirects to GitHub OAuth,
 * exchanges the returned code through the site-owned /api/comments/gitalk/token
 * proxy, reads issue comments with the GitHub API, and posts as the signed-in
 * user. A missing/partial configuration is filtered server-side in
 * src/config/gitalk.ts before this component is rendered.
 */
export default function GitalkComments({
  config,
  locale = DEFAULT_LOCALE,
}: {
  config: GitalkOptions;
  locale?: Locale;
}) {
  const t = getT(locale);
  const rootRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<LoadState>('loading');
  const [attempt, setAttempt] = useState(0);
  const [inView, setInView] = useState(false);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  // Defer the heavy Gitalk bundle until the comment area approaches the
  // viewport even when the island itself hydrated early (Studio page
  // sections are rendered inside a client:load renderer). Returning from the
  // GitHub OAuth redirect carries `?code=` and must load immediately wherever
  // the comments sit on the page.
  useEffect(() => {
    if (inView) return;
    const root = rootRef.current;
    if (!root) return;
    const hasOAuthCode = new URLSearchParams(window.location.search).has('code');
    if (hasOAuthCode || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '240px 0px' },
    );
    observer.observe(root);
    return () => observer.disconnect();
  }, [inView]);

  useEffect(() => {
    if (!inView) return;
    let cancelled = false;
    const container = containerRef.current;
    if (!container) return;

    setStatus('loading');
    container.replaceChildren();

    void (async () => {
      try {
        // Load the legacy stylesheet and our neutral-theme bridge only when the
        // comment island mounts; article pages without Gitalk stay untouched.
        await import('gitalk/dist/gitalk.css');
        await import('@/styles/comments.css');
        const imported = (await import('gitalk/dist/gitalk.min.js')) as unknown as GitalkModule;
        const Gitalk = imported.default ?? imported.Gitalk;
        if (typeof Gitalk !== 'function') throw new Error('Gitalk constructor unavailable');
        if (cancelled || !container.isConnected) return;

        const instance = new Gitalk({ ...config });
        instance.render(container);
        if (!cancelled) setStatus('ready');
      } catch (error) {
        if (!cancelled) {
          console.error('[comments] failed to load Gitalk', error);
          setStatus('error');
        }
      }
    })();

    return () => {
      cancelled = true;
      // Gitalk owns its internal Preact root and has no destroy method. Clear
      // the container on navigation/retry so a stale issue/login DOM is never
      // left behind or duplicated.
      container.replaceChildren();
    };
  }, [attempt, config, inView]);

  return (
    <div className="comments-island" data-gitalk-status={status} ref={rootRef}>
      {status === 'loading' && (
        <div aria-live="polite" className="comments-loading" role="status">
          <span className="sr-only">{t('comment.loading')}</span>
          <span aria-hidden="true" className="comments-skeleton-bar" />
          <span aria-hidden="true" className="comments-skeleton-bar" />
          <span aria-hidden="true" className="comments-skeleton-bar" />
        </div>
      )}
      {status === 'error' && (
        <div className="comments-error" role="alert">
          <p>{t('comment.loadFailed')}</p>
          <button className="comments-retry" onClick={retry} type="button">
            {t('comment.retry')}
          </button>
        </div>
      )}
      <div ref={containerRef} />
    </div>
  );
}
