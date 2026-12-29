import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ImageClickPayload, RichImageInfo } from '@haklex/rich-compose';
import { DEFAULT_LOCALE, type Locale } from '@/i18n/config';
import { getT } from '@/i18n';

export interface LightboxState {
  images: RichImageInfo[];
  index: number;
}

export function ImageLightbox({
  state,
  onChange,
  onClose,
  locale = DEFAULT_LOCALE,
}: {
  state: LightboxState;
  onChange: (index: number) => void;
  onClose: () => void;
  locale?: Locale;
}) {
  const t = getT(locale);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const image = state.images[state.index];
  const hasMultiple = state.images.length > 1;

  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      previousFocusRef.current?.focus();
    };
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowLeft' && hasMultiple) {
        event.preventDefault();
        onChange((state.index - 1 + state.images.length) % state.images.length);
      } else if (event.key === 'ArrowRight' && hasMultiple) {
        event.preventDefault();
        onChange((state.index + 1) % state.images.length);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasMultiple, onChange, onClose, state.images.length, state.index]);

  if (!image) return null;
  const caption = [image.caption, image.alt].filter((value) => Boolean(value)).join(' — ');

  return (
    <div className="lightbox-layer">
      <button aria-label={t('post.imageClose')} className="lightbox-scrim" onClick={onClose} type="button" />
      <figure
        aria-label={t('post.imagePreview')}
        aria-modal="true"
        className="lightbox-figure"
        role="dialog"
      >
        <button
          aria-label={t('post.imageClose')}
          className="lightbox-close"
          onClick={onClose}
          ref={closeButtonRef}
          type="button"
        >
          <X aria-hidden size={20} strokeWidth={1.7} />
        </button>

        <div className="lightbox-image-wrap">
          {hasMultiple && (
            <button
              aria-label={t('post.imagePrev')}
              className="lightbox-nav lightbox-nav-prev"
              onClick={() =>
                onChange((state.index - 1 + state.images.length) % state.images.length)
              }
              type="button"
            >
              <ChevronLeft aria-hidden size={24} strokeWidth={1.5} />
            </button>
          )}
          <img
            alt={image.alt || image.caption || t('post.imageAlt')}
            className="lightbox-image"
            height={image.height}
            src={image.src}
            width={image.width}
          />
          {hasMultiple && (
            <button
              aria-label={t('post.imageNext')}
              className="lightbox-nav lightbox-nav-next"
              onClick={() => onChange((state.index + 1) % state.images.length)}
              type="button"
            >
              <ChevronRight aria-hidden size={24} strokeWidth={1.5} />
            </button>
          )}
        </div>

        <figcaption className="lightbox-caption">
          {caption && <span>{caption}</span>}
          {hasMultiple && (
            <span className="lightbox-counter">
              {state.index + 1} / {state.images.length}
            </span>
          )}
        </figcaption>
      </figure>
    </div>
  );
}

/**
 * Listens to Haklex rich-content image clicks (`lumia:image-open`) and opens
 * the shared lightbox. Used on standalone pages and home modules where
 * ArticleRenderer is not mounted.
 */
export function MediaLightboxHost({ locale = DEFAULT_LOCALE }: { locale?: Locale }) {
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);

  useEffect(() => {
    function onImageOpen(event: Event) {
      const payload = (event as CustomEvent<ImageClickPayload>).detail;
      if (!payload?.images?.length) return;
      setLightbox({ images: payload.images, index: payload.index });
    }
    window.addEventListener('lumia:image-open', onImageOpen);
    return () => window.removeEventListener('lumia:image-open', onImageOpen);
  }, []);

  const changeImage = useCallback((index: number) => {
    setLightbox((current) => (current ? { ...current, index } : current));
  }, []);
  const closeLightbox = useCallback(() => setLightbox(null), []);

  if (!lightbox) return null;
  return createPortal(
    <ImageLightbox locale={locale} onChange={changeImage} onClose={closeLightbox} state={lightbox} />,
    document.body,
  );
}
