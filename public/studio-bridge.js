/**
 * Lumiaki Studio canvas bridge.
 *
 * Loaded only by the real public pages when an authenticated admin opens them
 * with `?studio=1` inside the Studio iframe. It never stores data; clicks are
 * translated to messages for the parent, which owns the drafts and calls the
 * existing settings/pages APIs.
 */
(() => {
  const params = new URLSearchParams(window.location.search);
  if (params.get('studio') !== '1' || window.parent === window) return;

  const parentOrigin = window.location.origin;
  const style = document.createElement('style');
  style.dataset.studioBridge = 'true';
  style.textContent = `
    .studio-hover { outline: 1px solid color-mix(in oklab, currentColor 42%, #6366f1) !important; outline-offset: 3px !important; }
    .studio-selected { outline: 2px solid #4f46e5 !important; outline-offset: 4px !important; }
    [data-studio-field="siteName"], [data-studio-field="homeBio"], [data-studio-field="tagline"],
    [data-studio-field="footerNote"], [data-studio-field="socialLinks"], [data-studio-field="focus"],
    [data-studio-post], [data-studio-module], [data-studio-nav] a { cursor: pointer; }
    .studio-resize-handle {
      position: absolute;
      z-index: 2147483000;
      width: 12px;
      height: 22px;
      border: 1px solid #4f46e5;
      border-radius: 3px;
      background: #fff;
      cursor: ew-resize;
      touch-action: none;
    }
    .studio-resize-handle::after {
      content: '';
      position: absolute;
      inset: 5px 4px;
      border-right: 1px solid #4f46e5;
      border-left: 1px solid #4f46e5;
    }
    html.studio-resizing, html.studio-resizing * {
      cursor: ew-resize !important;
      user-select: none !important;
    }
  `;
  document.head.appendChild(style);

  let selectedElement = null;
  let hoveredElement = null;
  let editing = true;
  let resizeState = null;
  let suppressClick = false;

  const RESIZE_MIN = 50;
  const RESIZE_MAX = 100;

  // React hydrates `PageSchemaRenderer` islands from SSR markup. Writing inline
  // `max-width` onto those React-owned sections (even before or during the
  // async hydration pass) triggers a hydration mismatch. A bridge-owned
  // stylesheet targets the same sections without touching React's DOM.
  const layoutStyle = document.createElement('style');
  layoutStyle.dataset.studioLayout = 'true';
  document.head.appendChild(layoutStyle);
  const layoutWidths = new Map();

  const syncLayoutStyle = () => {
    layoutStyle.textContent = [...layoutWidths]
      .map(
        ([index, percent]) =>
          `[data-studio-module="${index}"][data-studio-resizable]{max-width:${percent}% !important;}`,
      )
      .join('\n');
  };

  const applyLayout = (modules) => {
    layoutWidths.clear();
    for (const module of modules) {
      if (!module || typeof module.index !== 'number') continue;
      if (typeof module.widthPercent === 'number') {
        const percent = Math.min(
          RESIZE_MAX,
          Math.max(RESIZE_MIN, Math.round(module.widthPercent)),
        );
        layoutWidths.set(module.index, percent);
      }
    }
    syncLayoutStyle();
    fitHandle();
  };

  const handle = document.createElement('div');
  handle.className = 'studio-resize-handle';
  handle.hidden = true;

  const canResize = (element) => element instanceof Element && element.hasAttribute('data-studio-resizable');

  const fitHandle = () => {
    const target = resizeState ? resizeState.element : selectedElement;
    if (!editing || !target || !canResize(target)) {
      handle.hidden = true;
      return;
    }
    if (!handle.isConnected && document.body) document.body.appendChild(handle);
    const rect = target.getBoundingClientRect();
    handle.hidden = false;
    handle.style.top = `${rect.top + window.scrollY + rect.height / 2 - 11}px`;
    handle.style.left = `${rect.right + window.scrollX - 7}px`;
  };

  const post = (message) => {
    window.parent.postMessage({ source: 'lumia-studio-frame', ...message }, parentOrigin);
  };

  const targetAt = (node) => {
    const start = node instanceof Element ? node : node?.parentElement;
    if (!start) return { type: 'blank', element: null };

    const social = start.closest('[data-studio-field="socialLinks"]');
    if (social) {
      return {
        type: 'social',
        element: social,
        index: Number(social.getAttribute('data-studio-social-index') ?? '0'),
      };
    }

    const field = start.closest('[data-studio-field]');
    if (field) {
      return { type: 'field', element: field, field: field.getAttribute('data-studio-field') };
    }

    const postCard = start.closest('[data-studio-post]');
    if (postCard) {
      return { type: 'post', element: postCard, postId: postCard.getAttribute('data-studio-post') };
    }

    const module = start.closest('[data-studio-module]');
    if (module) {
      return {
        type: 'module',
        element: module,
        index: Number(module.getAttribute('data-studio-module') ?? '0'),
      };
    }

    const nav = start.closest('[data-studio-nav]');
    if (nav) {
      const link = start.closest('[data-studio-nav-index]');
      return {
        type: 'navigation',
        element: nav,
        index: link ? Number(link.getAttribute('data-studio-nav-index')) : undefined,
      };
    }

    const footer = start.closest('[data-studio-footer]');
    if (footer) return { type: 'field', element: footer, field: 'footerNote' };

    return { type: 'blank', element: null };
  };

  const clearHover = () => {
    if (hoveredElement) hoveredElement.classList.remove('studio-hover');
    hoveredElement = null;
  };

  const clearSelected = () => {
    if (selectedElement) selectedElement.classList.remove('studio-selected');
    selectedElement = null;
    if (!resizeState) fitHandle();
  };

  const select = (target, options = {}) => {
    if (target.type === 'blank' || !target.element) {
      clearSelected();
      post({ type: 'studio:select', target: { kind: 'blank' }, ...options });
      return;
    }
    clearSelected();
    selectedElement = target.element;
    selectedElement.classList.add('studio-selected');
    fitHandle();
    const payload = {
      kind: target.type,
      ...(target.field ? { field: target.field } : {}),
      ...(Number.isFinite(target.index) ? { index: target.index } : {}),
      ...(target.postId ? { postId: target.postId } : {}),
    };
    post({ type: 'studio:select', target: payload, ...options });
  };

  handle.addEventListener('pointerdown', (event) => {
    const target = selectedElement;
    if (!editing || !canResize(target)) return;
    event.preventDefault();
    event.stopPropagation();
    const column = target.parentElement ?? target;
    const columnWidth = column.getBoundingClientRect().width || 1;
    const startPercent = (target.getBoundingClientRect().width / columnWidth) * 100;
    resizeState = {
      element: target,
      index: Number(target.getAttribute('data-studio-module') ?? '0'),
      startX: event.clientX,
      startPercent,
      columnWidth,
      percent: Math.round(startPercent),
    };
    suppressClick = true;
    handle.setPointerCapture?.(event.pointerId);
    document.documentElement.classList.add('studio-resizing');
  });

  window.addEventListener('pointermove', (event) => {
    if (!resizeState) return;
    const delta = ((event.clientX - resizeState.startX) / resizeState.columnWidth) * 100;
    const next = Math.min(RESIZE_MAX, Math.max(RESIZE_MIN, Math.round(resizeState.startPercent + delta)));
    resizeState.percent = next;
    layoutWidths.set(resizeState.index, next);
    syncLayoutStyle();
    fitHandle();
  });

  const finishResize = () => {
    if (!resizeState) return;
    const { index, percent } = resizeState;
    resizeState = null;
    document.documentElement.classList.remove('studio-resizing');
    post({ type: 'studio:resize-module', index, widthPercent: percent });
    fitHandle();
    window.setTimeout(() => {
      suppressClick = false;
    }, 220);
  };

  window.addEventListener('pointerup', finishResize);
  window.addEventListener('pointercancel', finishResize);
  window.addEventListener('scroll', fitHandle, true);
  window.addEventListener('resize', fitHandle);

  document.addEventListener(
    'pointerover',
    (event) => {
      if (!editing) return;
      const target = targetAt(event.target);
      if (target.element !== hoveredElement) {
        clearHover();
        if (target.element) {
          hoveredElement = target.element;
          hoveredElement.classList.add('studio-hover');
        }
      }
    },
    true,
  );

  document.addEventListener(
    'pointerout',
    (event) => {
      if (!event.relatedTarget) clearHover();
    },
    true,
  );

  document.addEventListener(
    'click',
    (event) => {
      if (!editing) return;
      const start = event.target instanceof Element ? event.target : null;
      if (suppressClick || start?.closest('.studio-resize-handle')) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const target = targetAt(event.target);
      if (target.type === 'blank') {
        if (!start?.closest('a, button, input, select, textarea, summary, details, label, form')) {
          select(target);
        }
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      select(target);
      if (target.type === 'post') post({ type: 'studio:open-post', postId: target.postId });
    },
    true,
  );

  document.addEventListener(
    'dblclick',
    (event) => {
      if (!editing) return;
      const target = targetAt(event.target);
      if (target.type === 'blank') return;
      event.preventDefault();
      event.stopPropagation();
      if (target.type === 'module') {
        select(target);
        post({ type: 'studio:open-module', index: target.index });
        return;
      }
      if (target.type === 'field') {
        select(target, { edit: true });
        return;
      }
      if (target.type === 'post') {
        post({ type: 'studio:open-post', postId: target.postId });
      }
    },
    true,
  );

  const applyPreview = (settings) => {
    if (!settings || typeof settings !== 'object') return;
    const displays = {
      name: settings.name,
      shortName: settings.shortName,
      brandSuffix: settings.brandSuffix,
      tagline: settings.tagline,
      bio: settings.bio,
      footerNote: settings.footerNote,
    };
    for (const [key, value] of Object.entries(displays)) {
      if (typeof value !== 'string') continue;
      document.querySelectorAll(`[data-studio-display="${key}"]`).forEach((element) => {
        element.textContent = value;
        if (key === 'brandSuffix') element.style.display = value ? '' : 'none';
      });
    }
    if (typeof settings.name === 'string') {
      document.querySelectorAll('[data-studio-field="siteName"]').forEach((element) => {
        element.setAttribute('aria-label', `${settings.name} 首页`);
      });
    }
    if (typeof settings.footerNote === 'string') {
      document.querySelectorAll('[data-studio-field="footerNote"]').forEach((element) => {
        element.textContent = settings.footerNote;
      });
    }
  };

  const applyTheme = (mode) => {
    const root = document.documentElement;
    const normalized = mode === 'light' || mode === 'dark' || mode === 'system' ? mode : null;
    if (!normalized) return;
    const resolved =
      normalized === 'system'
        ? window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
        : normalized;
    root.dataset.themeMode = normalized;
    root.dataset.theme = resolved;
    root.classList.toggle('dark', resolved === 'dark');
    root.style.colorScheme = resolved;
    document.querySelectorAll('[data-theme]').forEach((element) => {
      if (element !== root) element.setAttribute('data-theme', resolved);
    });
    window.dispatchEvent(new CustomEvent('lumia:themechange', { detail: resolved }));
  };

  window.addEventListener('message', (event) => {
    if (event.origin !== parentOrigin) return;
    const data = event.data;
    if (!data || data.source !== 'lumia-studio-parent') return;
    if (data.type === 'studio:set-theme') applyTheme(data.mode);
    if (data.type === 'studio:preview-settings') applyPreview(data.settings);
    if (data.type === 'studio:clear-selection') clearSelected();
    if (data.type === 'studio:apply-layout' && Array.isArray(data.modules)) {
      applyLayout(data.modules);
    }
    if (data.type === 'studio:scroll-to') {
      const x = Number.isFinite(Number(data.x)) ? Math.max(0, Number(data.x)) : 0;
      const y = Number.isFinite(Number(data.y)) ? Math.max(0, Number(data.y)) : 0;
      requestAnimationFrame(() => {
        window.scrollTo({ left: x, top: y, behavior: 'auto' });
      });
    }
    if (data.type === 'studio:set-mode') {
      editing = data.editing !== false;
      if (!editing) {
        clearHover();
        clearSelected();
      }
      fitHandle();
    }
  });

  applyTheme(document.documentElement.dataset.themeMode || 'system');

  requestAnimationFrame(() => {
    post({ type: 'studio:ready', path: window.location.pathname });
  });
})();
