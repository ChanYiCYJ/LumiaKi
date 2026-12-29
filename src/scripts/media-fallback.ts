/**
 * Public SSR image safety net: replaces broken `img[data-media-fallback]`
 * images with a neutral inline placeholder so public pages never show a
 * broken-image glyph. Client-rendered media uses <MediaImage> instead.
 */
const PLACEHOLDER = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="#f4f4f5"/><g fill="none" stroke="#a1a1aa" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="132" y="66" width="56" height="48" rx="6"/><circle cx="148" cy="82" r="4"/><path d="M136 108l16-16 12 12 10-8 14 14"/></g></svg>',
)}`;

declare global {
  interface Window {
    __lumiaMediaFallback?: boolean;
  }
}

function markBroken(img: HTMLImageElement): void {
  if (img.dataset.mediaBroken === 'true') return;
  img.dataset.mediaBroken = 'true';
  img.src = PLACEHOLDER;
}

function scan(): void {
  document.querySelectorAll<HTMLImageElement>('img[data-media-fallback]').forEach((img) => {
    if (img.complete && img.naturalWidth === 0) markBroken(img);
  });
}

export function initMediaFallback(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (!window.__lumiaMediaFallback) {
    window.__lumiaMediaFallback = true;
    document.addEventListener(
      'error',
      (event) => {
        const target = event.target;
        if (target instanceof HTMLImageElement && target.hasAttribute('data-media-fallback')) {
          markBroken(target);
        }
      },
      true,
    );
  }
  scan();
  document.addEventListener('astro:page-load', scan);
}

initMediaFallback();
