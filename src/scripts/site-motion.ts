/**
 * Client choreography for the Lumiaki motion system.
 *
 * One booted controller survives ClientRouter navigations. Per-document work
 * (header indicator, mobile menu, article progress, reveal observers) is set up
 * in `initPage()` and torn down before the next swap, so event listeners never
 * stack up and rapid navigation cannot leave orphaned observers behind.
 */
import { animate } from 'motion/mini';
import { MOTION } from '@/config/motion';

type Cleanup = () => void;
type AnimationControl = { stop(): void; finished: Promise<unknown> };

interface MotionPreparationEvent extends Event {
  loader: () => Promise<void>;
  newDocument: Document;
  signal: AbortSignal;
  to: URL;
  from: URL;
}

interface MotionSwapEvent extends Event {
  newDocument: Document;
}

interface WindowWithMotion extends Window {
  __lumiaMotionBooted?: boolean;
}

const PRESS_SELECTOR = [
  'button:not([disabled]):not(.search-scrim):not(.lightbox-scrim):not(.lightbox-nav)',
  '.admin-button:not([disabled])',
  '.search-page-submit',
  '.site-brand',
].join(',');

let booted = false;
let cleanups: Cleanup[] = [];
let currentPageRoot: HTMLElement | null = null;
let revealObserver: IntersectionObserver | null = null;
let revealQueue: HTMLElement[] = [];
let revealFrame = 0;
let revealUnsupported = false;
const activeAnimations = new Set<AnimationControl>();

let pressed:
  | {
      element: HTMLElement;
      down: Animation;
    }
  | null = null;

let scrollFrame = 0;
let hydrationRefreshTimer = 0;

/**
 * Islands rendered by Astro (`ssr` attribute) own their DOM until React
 * hydrates them. Writing motion data-attributes before that causes React
 * hydration mismatches, so reveal setup skips these elements until the
 * island's `astro:hydrate` event has fired and React has committed.
 */
const hydratedIslands = new WeakSet<Element>();
const watchedIslands = new WeakSet<Element>();

function isAwaitingIslandHydration(element: HTMLElement): boolean {
  const island = element.closest('astro-island');
  if (!island || !island.hasAttribute('ssr')) return false;
  return !hydratedIslands.has(island);
}

function markIslandHydrated(island: Element): void {
  hydratedIslands.add(island);
  refreshAfterHydration();
}

/**
 * `astro:hydrate` is dispatched on the island element itself (it does not
 * bubble), so listen directly on every pending island. `MutationObserver`
 * isn't reliable here because Astro removes `ssr` right before dispatching.
 */
function watchPendingIslands(): void {
  document.querySelectorAll<HTMLElement>('astro-island[ssr]').forEach((island) => {
    if (watchedIslands.has(island)) return;
    watchedIslands.add(island);
    island.addEventListener('astro:hydrate', () => markIslandHydrated(island), { once: true });
    island.addEventListener('astro:hydration-error', () => markIslandHydrated(island), { once: true });
  });
}

function refreshAfterHydration(): void {
  window.clearTimeout(hydrationRefreshTimer);
  // `astro:hydrate` fires after renderer hydration returns; React 19 may
  // still be committing its hydration pass. Let that settle first.
  hydrationRefreshTimer = window.setTimeout(() => {
    if (!currentPageRoot) return;
    watchPendingIslands();
    refreshRevealItems();
  }, 250);
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function pageRoot(): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>('[data-page-transition]') ??
    document.querySelector<HTMLElement>('main')
  );
}

function afterMotionFrame(callback: () => void): () => void {
  const frame = window.requestAnimationFrame(callback);
  return () => window.cancelAnimationFrame(frame);
}

function teardownPage(): void {
  for (const cleanup of cleanups.splice(0)) {
    try {
      cleanup();
    } catch {
      // A cleanup should never prevent the next page from initialising.
    }
  }
  revealObserver?.disconnect();
  revealObserver = null;
  if (revealFrame) window.cancelAnimationFrame(revealFrame);
  revealFrame = 0;
  revealQueue = [];
  window.clearTimeout(hydrationRefreshTimer);
  hydrationRefreshTimer = 0;
  for (const control of activeAnimations) {
    try {
      control.stop();
    } catch {
      // The old DOM may already be detached.
    }
  }
  activeAnimations.clear();
  if (pressed) {
    pressed.down.cancel();
    pressed = null;
  }
  currentPageRoot = null;
}

function initPage(): void {
  const root = pageRoot();
  if (!root || root === currentPageRoot) return;
  teardownPage();
  currentPageRoot = root;
  document.documentElement.classList.add('motion-js');
  document.body.classList.remove('is-leaving');

  setupRevealObserver();
  setupNavIndicator();
  setupMobileNav();
  setupArticleContent();
  refreshRevealItems();
  updateScrollUi();
  if (prefersReducedMotion()) revealImmediately();
}

/* ── Global listeners (installed once) ───────────────────────────────────── */

function prepareNavigation(event: Event): void {
  if (prefersReducedMotion()) return;
  const preparation = event as MotionPreparationEvent;
  const sameUrl =
    preparation.to.pathname === window.location.pathname &&
    preparation.to.search === window.location.search;
  if (sameUrl) return;

  const originalLoader = preparation.loader;
  preparation.loader = async function loadWithExitFade() {
    await originalLoader();
    if (preparation.defaultPrevented || preparation.signal?.aborted) return;
    if (!preparation.newDocument) return;

    const body = document.body;
    body.classList.add('is-leaving');
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        preparation.signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        body.classList.remove('is-leaving');
        finish();
      };
      const timer = window.setTimeout(finish, MOTION.duration.pageExit * 1000);
      preparation.signal?.addEventListener('abort', onAbort, { once: true });
    });
  };
}

function prepareSwap(event: Event): void {
  const swap = event as MotionSwapEvent;
  // The router replaces <html> attributes with those from the fetched
  // document. New documents are parsed without running the early inline
  // script, so restore the progressive-enhancement class and the user's theme
  // before the swap to avoid a one-frame flash or theme reset.
  const nextHtml = swap.newDocument.documentElement;
  nextHtml.classList.add('motion-js');
  const currentTheme = document.documentElement.dataset.theme;
  if (currentTheme === 'dark' || currentTheme === 'light') {
    nextHtml.dataset.theme = currentTheme;
    nextHtml.classList.toggle('dark', currentTheme === 'dark');
    nextHtml.style.colorScheme = currentTheme;
  }
  const currentThemeMode = document.documentElement.dataset.themeMode;
  if (
    currentThemeMode === 'light' ||
    currentThemeMode === 'dark' ||
    currentThemeMode === 'system'
  ) {
    nextHtml.dataset.themeMode = currentThemeMode;
  }
  const nextRoot =
    swap.newDocument.querySelector<HTMLElement>('[data-page-transition]') ??
    swap.newDocument.querySelector<HTMLElement>('main');
  if (nextRoot) nextRoot.setAttribute('data-motion-enter', '');
  teardownPage();
}

function afterSwap(): void {
  // The replacement body does not carry the leaving class, but clear it from
  // the live document in case a router fallback reuses the existing body.
  document.body?.classList.remove('is-leaving');
  document.documentElement.classList.add('motion-js');
}

function scheduleScrollUpdate(): void {
  if (scrollFrame) return;
  scrollFrame = window.requestAnimationFrame(() => {
    scrollFrame = 0;
    updateScrollUi();
  });
}

let headerWidthTimer = 0;

/**
 * 收起/展开头部胶囊时用 FLIP 过渡宽度：先把当前宽度写成内联值，再过渡到目标状态的
 * 自然宽度，动画结束后把宽度交还给 CSS 的 fit-content。
 */
function syncHeaderCollapse(header: HTMLElement, collapsed: boolean): void {
  if (header.hasAttribute('data-collapsed') === collapsed) return;
  const card = header.querySelector<HTMLElement>('.header-inner');
  if (!card || prefersReducedMotion()) {
    header.toggleAttribute('data-collapsed', collapsed);
    return;
  }

  window.clearTimeout(headerWidthTimer);
  card.classList.add('is-resizing');
  card.style.transition = 'none';
  card.style.width = '';
  const from = card.getBoundingClientRect().width;
  header.toggleAttribute('data-collapsed', collapsed);
  const to = card.getBoundingClientRect().width;
  card.style.width = `${from}px`;
  card.getBoundingClientRect();
  card.style.transition = '';
  card.style.width = `${to}px`;
  headerWidthTimer = window.setTimeout(() => {
    card.style.width = '';
    card.classList.remove('is-resizing');
  }, 340);
}

function updateScrollUi(): void {
  if (!document.body) return;
  const scrollY = window.scrollY || 0;

  const header = document.querySelector<HTMLElement>('[data-site-header]');
  if (header) {
    header.toggleAttribute('data-scrolled', scrollY > 12);
    syncHeaderCollapse(header, scrollY > 80);
  }

  updateTimelineNav();
  updateCategoryNav();

  const bar = document.getElementById('reading-progress-bar');
  const article = document.querySelector<HTMLElement>('[data-article-content]');
  const backToTop = document.getElementById('back-to-top');
  if (!bar || !article || !backToTop) return;

  const rect = article.getBoundingClientRect();
  const articleTop = scrollY + rect.top - 104;
  const usable = Math.max(1, article.offsetHeight - window.innerHeight + 220);
  const progress = Math.min(1, Math.max(0, (scrollY - articleTop) / usable));
  bar.style.transform = `scaleX(${progress})`;

  const showBackToTop = scrollY > 620;
  backToTop.classList.toggle('is-visible', showBackToTop);
  backToTop.setAttribute('aria-hidden', String(!showBackToTop));
  backToTop.tabIndex = showBackToTop ? 0 : -1;

  const headings = Array.from(article.querySelectorAll<HTMLElement>('h1[id], h2[id], h3[id], h4[id]'));
  let activeId = headings[0]?.id || '';
  for (const heading of headings) {
    if (heading.getBoundingClientRect().top <= 150) activeId = heading.id;
    else break;
  }
  document.querySelectorAll<HTMLAnchorElement>('[data-toc-link]').forEach((link) => {
    if (link.getAttribute('data-toc-link') === activeId) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
}

function updateTimelineNav(): void {
  const months = Array.from(document.querySelectorAll<HTMLElement>('[data-timeline-month]'));
  if (months.length === 0) return;

  let active = months[0]!;
  for (const month of months) {
    if (month.getBoundingClientRect().top <= 170) active = month;
    else break;
  }
  const atPageBottom =
    document.documentElement.scrollHeight > window.innerHeight + 4 &&
    window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
  if (atPageBottom) active = months[months.length - 1]!;
  const activeYearId = active.closest<HTMLElement>('.timeline-year')?.id ?? '';

  document.querySelectorAll<HTMLAnchorElement>('[data-timeline-link]').forEach((link) => {
    const target = link.getAttribute('data-timeline-link');
    if (target === active.id || (activeYearId && target === activeYearId)) {
      link.setAttribute('aria-current', 'location');
    } else {
      link.removeAttribute('aria-current');
    }
  });
}

function updateCategoryNav(): void {
  const sections = Array.from(document.querySelectorAll<HTMLElement>('[data-category-section]'));
  if (sections.length === 0) return;

  let active = sections[0]!;
  for (const section of sections) {
    if (section.getBoundingClientRect().top <= 170) active = section;
    else break;
  }
  const activeSlug = active.dataset.categorySection ?? '';

  document.querySelectorAll<HTMLAnchorElement>('[data-category-link]').forEach((link) => {
    if (link.getAttribute('data-category-link') === activeSlug) {
      link.setAttribute('aria-current', 'location');
    } else {
      link.removeAttribute('aria-current');
    }
  });
}

function handleDocumentClick(event: MouseEvent): void {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  const tocLink = target.closest<HTMLAnchorElement>('a[data-toc-link]');
  if (tocLink) {
    const id = tocLink.getAttribute('data-toc-link');
    const heading = id ? document.getElementById(id) : null;
    if (heading) {
      event.preventDefault();
      heading.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'start',
      });
      const href = tocLink.getAttribute('href');
      if (href) window.history.replaceState(window.history.state, '', href);
    }
    return;
  }

  const timelineLink = target.closest<HTMLAnchorElement>('a[data-timeline-link]');
  if (timelineLink) {
    const id = timelineLink.getAttribute('data-timeline-link');
    const section = id ? document.getElementById(id) : null;
    if (section) {
      event.preventDefault();
      section.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'start',
      });
      const href = timelineLink.getAttribute('href');
      if (href) window.history.replaceState(window.history.state, '', href);
    }
    return;
  }

  const categoryLink = target.closest<HTMLAnchorElement>('a[data-category-link]');
  if (categoryLink) {
    const slug = categoryLink.getAttribute('data-category-link');
    const section = slug ? document.getElementById(`category-${slug}`) : null;
    if (section) {
      event.preventDefault();
      section.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'start',
      });
      const href = categoryLink.getAttribute('href');
      if (href) window.history.replaceState(window.history.state, '', href);
    }
    return;
  }

  if (target.closest('#back-to-top')) {
    event.preventDefault();
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }
}

function handlePointerDown(event: PointerEvent): void {
  if (event.button !== 0 || prefersReducedMotion()) return;
  if (!(event.target instanceof Element)) return;
  const element = event.target.closest<HTMLElement>(PRESS_SELECTOR);
  if (!element || element.getAttribute('aria-disabled') === 'true') return;
  if (typeof element.animate !== 'function') return;
  if (pressed) {
    pressed.down.cancel();
    pressed = null;
  }
  const down = element.animate(
    [{ scale: '1' }, { scale: '0.97' }],
    {
      duration: 110,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      fill: 'forwards',
    },
  );
  pressed = { element, down };
}

function handlePointerRelease(): void {
  if (!pressed) return;
  const { element, down } = pressed;
  pressed = null;
  const up = element.animate(
    [{ scale: '0.97' }, { scale: '1' }],
    {
      duration: MOTION.duration.press * 1000,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      fill: 'forwards',
    },
  );
  up.finished
    .then(() => {
      up.cancel();
      down.cancel();
    })
    .catch(() => {
      // The element navigated or was removed before the release finished.
    });
}

function installGlobalListeners(): void {
  document.addEventListener('astro:page-load', initPage);
  document.addEventListener('astro:before-preparation', prepareNavigation);
  document.addEventListener('astro:before-swap', prepareSwap);
  document.addEventListener('astro:after-swap', afterSwap);
  document.addEventListener('click', handleDocumentClick);
  document.addEventListener('pointerdown', handlePointerDown, { passive: true });
  window.addEventListener('pointerup', handlePointerRelease, { passive: true });
  window.addEventListener('pointercancel', handlePointerRelease, { passive: true });
  window.addEventListener('scroll', scheduleScrollUpdate, { passive: true });
  window.addEventListener('resize', scheduleScrollUpdate, { passive: true });
}

/* ── Scroll reveal (Motion) ──────────────────────────────────────────────── */

function animKeyframes(distance: number): Record<string, number | number[]> {
  return { opacity: [0, 1], y: [distance, 0] };
}

function revealElement(element: HTMLElement, delaySeconds: number): void {
  const distance =
    Number.parseFloat(window.getComputedStyle(element).getPropertyValue('--motion-rise')) ||
    (element.classList.contains('motion-card') ? MOTION.distance.card : MOTION.distance.intro);
  const control = animate(element, animKeyframes(distance), {
    duration: MOTION.duration.reveal,
    delay: delaySeconds,
    ease: MOTION.ease.standard,
  });
  activeAnimations.add(control);
  control.finished
    .then(() => {
      activeAnimations.delete(control);
      if (!element.isConnected) return;
      element.dataset.motionRevealed = 'true';
      element.style.removeProperty('opacity');
      element.style.removeProperty('transform');
      // Motion writes its final keyframe values to inline style just after
      // the finished promise settles. Clear them once more on the next frame
      // so hover transforms declared in CSS are not permanently overridden.
      window.requestAnimationFrame(() => {
        if (!element.isConnected) return;
        element.style.removeProperty('opacity');
        element.style.removeProperty('transform');
      });
    })
    .catch(() => {
      activeAnimations.delete(control);
    });
}

function flushRevealQueue(): void {
  revealFrame = 0;
  if (revealQueue.length === 0) return;
  if (prefersReducedMotion()) {
    revealImmediately();
    revealQueue = [];
    return;
  }

  const batch = revealQueue.splice(0);
  const groups = new Map<
    string,
    { items: HTMLElement[]; stagger: number }
  >();
  for (const item of batch) {
    if (!item.isConnected || item.dataset.motionRevealed === 'true') continue;
    const groupElement = item.closest<HTMLElement>('[data-motion-group]');
    const key = groupElement?.getAttribute('data-motion-group') ?? 'default';
    const staggerElement = item.closest<HTMLElement>('[data-motion-stagger]');
    const staggerMs = Number.parseFloat(staggerElement?.getAttribute('data-motion-stagger') ?? '');
    const stagger = Number.isFinite(staggerMs) ? staggerMs / 1000 : MOTION.stagger.item;
    const group = groups.get(key) ?? { items: [], stagger };
    group.items.push(item);
    groups.set(key, group);
  }

  for (const { items, stagger } of groups.values()) {
    items.sort((a, b) => {
      if (a === b) return 0;
      return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    });
    items.forEach((item, index) => {
      const delay = Math.min(index, MOTION.stagger.maxIndex) * stagger;
      revealElement(item, delay);
    });
  }
}

function handleRevealEntries(entries: IntersectionObserverEntry[]): void {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    const element = entry.target as HTMLElement;
    revealObserver?.unobserve(element);
    revealQueue.push(element);
  }
  if (revealQueue.length > 0 && !revealFrame) {
    revealFrame = window.requestAnimationFrame(flushRevealQueue);
  }
}

function setupRevealObserver(): void {
  if (!('IntersectionObserver' in window)) {
    revealUnsupported = true;
    return;
  }
  revealObserver = new IntersectionObserver(handleRevealEntries, {
    rootMargin: '0px 0px -8% 0px',
    threshold: 0.08,
  });
}

function refreshRevealItems(): void {
  watchPendingIslands();
  const items = Array.from(
    document.querySelectorAll<HTMLElement>(
      '[data-motion-reveal]:not([data-motion-revealed]):not([data-motion-observed])',
    ),
  ).filter((item) => !isAwaitingIslandHydration(item));
  if (items.length === 0) return;
  if (prefersReducedMotion() || revealUnsupported || !revealObserver) {
    items.forEach((item) => {
      item.dataset.motionObserved = 'true';
      item.dataset.motionRevealed = 'true';
    });
    return;
  }
  for (const item of items) {
    item.dataset.motionObserved = 'true';
    revealObserver.observe(item);
  }
}

function revealImmediately(): void {
  document
    .querySelectorAll<HTMLElement>('[data-motion-reveal]:not([data-motion-revealed])')
    .forEach((item) => {
      if (isAwaitingIslandHydration(item)) return;
      item.dataset.motionRevealed = 'true';
    });
}

/* ── Article body (React island): progressive per-block reveals ──────────── */

function prepareArticleBlocks(rich: HTMLElement): void {
  if (rich.dataset.motionPrepared === 'true') return;
  rich.dataset.motionPrepared = 'true';
  const blocks = Array.from(rich.children).filter(
    (child): child is HTMLElement => child instanceof HTMLElement,
  );
  const fold = window.innerHeight * 0.92;
  for (const block of blocks) {
    // Never hide what the reader can already see. Only lower sections get the
    // scroll-reveal markers, which keeps SSR content visible immediately and
    // avoids mutating React-owned DOM during hydration.
    if (block.getBoundingClientRect().top <= fold) continue;
    block.dataset.motionReveal = '';
    block.dataset.motionGroup = 'article-content';
    block.style.setProperty('--motion-rise', '8px');
    if (!block.hasAttribute('data-motion-stagger')) {
      block.setAttribute('data-motion-stagger', '45');
    }
  }
  updateScrollUi();
  refreshRevealItems();
}

function setupArticleContent(): void {
  const container = document.querySelector<HTMLElement>('[data-article-content]');
  if (!container) return;

  const prepareFromContainer = (): void => {
    const rich = container.querySelector<HTMLElement>('.rich-content');
    if (rich) prepareArticleBlocks(rich);
  };
  const island =
    container.querySelector<HTMLElement>('astro-island') ??
    container.closest<HTMLElement>('astro-island');

  if (island && island.hasAttribute('ssr')) {
    // React hydrates SSR children; adding data-* attributes before that causes
    // hydration mismatches. Wait for the island's public hydrate event.
    let timer = 0;
    const onHydrated = (): void => {
      window.clearTimeout(timer);
      // Astro fires `astro:hydrate` after the renderer's hydration call
      // returns; React 19 may still be committing its hydration pass. Let that
      // pass settle before adding motion attributes to SSR-owned content.
      timer = window.setTimeout(prepareFromContainer, 250);
    };
    island.addEventListener('astro:hydrate', onHydrated, { once: true });
    timer = window.setTimeout(() => {
      island.removeEventListener('astro:hydrate', onHydrated);
      prepareFromContainer();
    }, 3500);
    cleanups.push(() => {
      window.clearTimeout(timer);
      island.removeEventListener('astro:hydrate', onHydrated);
    });
    return;
  }

  if (container.querySelector('.rich-content')) {
    prepareFromContainer();
    return;
  }

  // Non-hydrated or client-only content: wait for its content to be inserted.
  const mutation = new MutationObserver(() => {
    if (!container.isConnected) {
      mutation.disconnect();
      return;
    }
    if (!container.querySelector('.rich-content')) return;
    mutation.disconnect();
    prepareFromContainer();
  });
  mutation.observe(container, { childList: true, subtree: true });
  cleanups.push(() => mutation.disconnect());
}

/* ── Header navigation indicator ─────────────────────────────────────────── */

function setupNavIndicator(): void {
  const nav = document.querySelector<HTMLElement>('.site-nav');
  const indicator = nav?.querySelector<HTMLElement>('[data-nav-indicator]');
  if (!nav || !indicator) return;

  const active = nav.querySelector<HTMLElement>('.site-nav-link[aria-current="page"]');

  const position = (link: HTMLElement | null): void => {
    if (!link) {
      indicator.style.opacity = '0';
      return;
    }
    const navRect = nav.getBoundingClientRect();
    const rect = link.getBoundingClientRect();
    indicator.style.width = `${rect.width}px`;
    indicator.style.setProperty('--indicator-x', `${rect.left - navRect.left}px`);
    indicator.style.opacity = '';
  };

  // First placement must not animate in from the left edge.
  indicator.style.transition = 'none';
  position(active);
  const releaseFirstPlacement = afterMotionFrame(() => {
    indicator.style.removeProperty('transition');
    if (active) nav.setAttribute('data-indicator-ready', '');
  });
  cleanups.push(releaseFirstPlacement);

  const linkFrom = (target: EventTarget | null): HTMLElement | null => {
    if (!(target instanceof Element)) return null;
    const link = target.closest<HTMLElement>('.site-nav-link');
    return link && nav.contains(link) ? link : null;
  };
  const onPointerOver = (event: Event): void => {
    if (event instanceof PointerEvent && event.pointerType === 'touch') return;
    const link = linkFrom(event.target);
    if (link) {
      position(link);
      nav.setAttribute('data-indicator-ready', '');
    }
  };
  const onPointerOut = (event: Event): void => {
    const related = (event as PointerEvent | FocusEvent).relatedTarget;
    if (related instanceof Node && nav.contains(related)) return;
    position(active);
    if (!active) nav.removeAttribute('data-indicator-ready');
  };
  const onResize = (): void => position(active);

  nav.addEventListener('pointerover', onPointerOver);
  nav.addEventListener('pointerout', onPointerOut);
  nav.addEventListener('focusin', onPointerOver);
  nav.addEventListener('focusout', onPointerOut);
  window.addEventListener('resize', onResize, { passive: true });

  cleanups.push(() => {
    nav.removeEventListener('pointerover', onPointerOver);
    nav.removeEventListener('pointerout', onPointerOut);
    nav.removeEventListener('focusin', onPointerOver);
    nav.removeEventListener('focusout', onPointerOut);
    window.removeEventListener('resize', onResize);
  });
}

/* ── Mobile menu ─────────────────────────────────────────────────────────── */

function setupMobileNav(): void {
  const toggle = document.querySelector<HTMLButtonElement>('[data-nav-toggle]');
  const panel = document.querySelector<HTMLElement>('[data-mobile-nav]');
  if (!toggle || !panel) return;

  let open = false;
  let closeTimer = 0;
  let openFrame = 0;
  const finishClose = (): void => {
    window.clearTimeout(closeTimer);
    closeTimer = 0;
    if (!open) panel.hidden = true;
  };

  const setOpen = (next: boolean, immediate = false): void => {
    if (open === next && !immediate) return;
    open = next;
    window.clearTimeout(closeTimer);
    closeTimer = 0;
    toggle.setAttribute('aria-expanded', String(next));
    toggle.setAttribute('aria-label', next ? '关闭导航' : '打开导航');
    document.body.classList.toggle('nav-open', next);

    if (next) {
      panel.hidden = false;
      if (prefersReducedMotion()) {
        panel.classList.add('is-open');
        return;
      }
      // Remove `hidden` first, then flip the class on the next frame so the
      // browser can animate from the closed state.
      openFrame = window.requestAnimationFrame(() => {
        openFrame = 0;
        if (open) panel.classList.add('is-open');
      });
      return;
    }

    panel.classList.remove('is-open');
    if (immediate || prefersReducedMotion()) {
      panel.hidden = true;
      return;
    }
    closeTimer = window.setTimeout(finishClose, 340);
  };

  setOpen(false, true);
  const onToggleClick = (): void => setOpen(!open);
  toggle.addEventListener('click', onToggleClick);
  const onPanelClick = (event: MouseEvent): void => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest('[data-mobile-search]')) {
      setOpen(false);
      window.dispatchEvent(new CustomEvent('lumia:open-search'));
      return;
    }
    if (event.target.closest('a')) setOpen(false);
  };
  panel.addEventListener('click', onPanelClick);
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && open) setOpen(false);
  };
  document.addEventListener('keydown', onKeyDown);
  const onResize = (): void => {
    if (window.innerWidth > 900 && open) setOpen(false, true);
  };
  window.addEventListener('resize', onResize, { passive: true });

  cleanups.push(() => {
    window.clearTimeout(closeTimer);
    if (openFrame) window.cancelAnimationFrame(openFrame);
    open = false;
    toggle.removeEventListener('click', onToggleClick);
    panel.removeEventListener('click', onPanelClick);
    document.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('resize', onResize);
  });
}

/* ── Boot ────────────────────────────────────────────────────────────────── */

export function initSiteMotion(): void {
  if (typeof window === 'undefined') return;
  const win = window as WindowWithMotion;
  if (booted || win.__lumiaMotionBooted) {
    // Astro may run the module script again after navigation. The listeners
    // are intentionally global and installed once; only re-initialise the page.
    initPage();
    return;
  }
  booted = true;
  win.__lumiaMotionBooted = true;
  installGlobalListeners();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPage, { once: true });
  } else {
    initPage();
  }
}
