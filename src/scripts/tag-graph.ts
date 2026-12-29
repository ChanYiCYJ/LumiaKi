/**
 * Tags page semantic graph controller.
 *
 * The graph layout (positions, edge paths) is produced on the server by
 * src/lib/tags/graph.ts. This script only toggles focus classes, swaps the
 * selected detail panel, and keeps the ?tag= query in sync so there is no
 * per-frame simulation or extra network request when exploring the graph.
 */
interface WindowWithTagGraph extends Window {
  __lumiaTagGraphBooted?: boolean;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function mountTagGraph(): void {
  const graph = document.querySelector<HTMLElement>('[data-tag-graph]');
  if (!graph || graph.dataset.tagGraphReady === 'true') return;

  const scope = graph.closest<HTMLElement>('[data-tags-page]') ?? document;
  const nodes = Array.from(graph.querySelectorAll<HTMLAnchorElement>('[data-tag-node]'));
  const edges = Array.from(graph.querySelectorAll<SVGPathElement>('[data-tag-edge]'));
  const links = Array.from(scope.querySelectorAll<HTMLAnchorElement>('[data-tag-link]'));
  const panels = Array.from(scope.querySelectorAll<HTMLElement>('[data-tag-panel]'));
  if (nodes.length === 0 || panels.length === 0) return;

  const adjacency = new Map<string, Set<string>>();
  for (const node of nodes) {
    const slug = node.dataset.tagNode;
    if (slug) adjacency.set(slug, new Set());
  }
  const edgePairs: Array<{ element: SVGPathElement; source: string; target: string }> = [];
  for (const element of edges) {
    const source = element.dataset.edgeSource ?? '';
    const target = element.dataset.edgeTarget ?? '';
    if (!source || !target) continue;
    edgePairs.push({ element, source, target });
    adjacency.get(source)?.add(target);
    adjacency.get(target)?.add(source);
  }

  let selectedSlug = graph.dataset.selectedTag || nodes[0]?.dataset.tagNode || '';
  let previewSlug: string | null = null;

  const applyFocus = (slug: string | null): void => {
    const active = slug && adjacency.has(slug) ? slug : null;
    const neighbors = active ? (adjacency.get(active) ?? new Set<string>()) : null;
    graph.classList.toggle('is-focused', Boolean(active));
    for (const node of nodes) {
      const nodeSlug = node.dataset.tagNode ?? '';
      const isActive = Boolean(active && nodeSlug === active);
      const isNeighbor = Boolean(active && neighbors?.has(nodeSlug));
      node.classList.toggle('is-active', isActive);
      node.classList.toggle('is-neighbor', isNeighbor && !isActive);
      node.classList.toggle('is-dimmed', Boolean(active) && !isActive && !isNeighbor);
    }
    for (const { element, source, target } of edgePairs) {
      const isActive = Boolean(active && (source === active || target === active));
      element.classList.toggle('is-active', isActive);
      element.classList.toggle('is-dimmed', Boolean(active) && !isActive);
    }
  };

  const closeMobileIndex = (target: Element): void => {
    target.closest('details[open]')?.removeAttribute('open');
  };

  const revealPanel = (panel: HTMLElement): void => {
    window.requestAnimationFrame(() => {
      if (!panel.isConnected) return;
      const top = panel.getBoundingClientRect().top;
      const overflow = top - (window.innerHeight - 150);
      if (overflow <= 0) return;
      window.scrollBy({
        top: overflow,
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    });
  };

  const selectTag = (slug: string, source: Element): void => {
    if (!panels.some((panel) => panel.dataset.tagPanel === slug)) return;
    selectedSlug = slug;
    previewSlug = null;
    graph.dataset.selectedTag = slug;
    for (const node of nodes) {
      if (node.dataset.tagNode === slug) node.setAttribute('aria-current', 'true');
      else node.removeAttribute('aria-current');
    }
    for (const link of links) {
      if (link.dataset.tagLink === slug) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    for (const panel of panels) {
      panel.hidden = panel.dataset.tagPanel !== slug;
    }
    applyFocus(slug);
    closeMobileIndex(source);

    const url = new URL(window.location.href);
    url.searchParams.set('tag', slug);
    url.hash = '';
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);

    const panel = panels.find((item) => item.dataset.tagPanel === slug);
    if (panel && !panel.hidden) revealPanel(panel);
  };

  const showPreview = (slug: string): void => {
    previewSlug = slug;
    applyFocus(slug);
  };
  const clearPreview = (slug: string): void => {
    if (previewSlug !== slug) return;
    previewSlug = null;
    applyFocus(selectedSlug);
  };

  const targets = [...nodes, ...links];
  for (const target of targets) {
    const slug = target.dataset.tagNode ?? target.dataset.tagLink;
    if (!slug) continue;
    target.addEventListener('pointerenter', () => showPreview(slug));
    target.addEventListener('pointerleave', () => clearPreview(slug));
    target.addEventListener('focus', () => showPreview(slug));
    target.addEventListener('blur', () => clearPreview(slug));
    target.addEventListener('click', (event) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      event.preventDefault();
      selectTag(slug, target);
    });
  }

  applyFocus(selectedSlug);
  graph.dataset.tagGraphReady = 'true';
}

export function initTagGraph(): void {
  if (typeof window === 'undefined') return;
  const win = window as WindowWithTagGraph;
  if (!win.__lumiaTagGraphBooted) {
    win.__lumiaTagGraphBooted = true;
    document.addEventListener('astro:page-load', mountTagGraph);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountTagGraph, { once: true });
  } else {
    mountTagGraph();
  }
}
