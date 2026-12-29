import type { RichImageInfo } from '@haklex/rich-compose';
import type { ImageClickPayload } from '@haklex/rich-compose';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { SerializedEditorState } from 'lexical';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { RichArticleContent } from './RichArticleContent';
import { DEFAULT_LOCALE, type Locale } from '@/i18n/config';
import { getT } from '@/i18n';

type ColorScheme = 'light' | 'dark';

interface ArticleRendererProps {
  value: SerializedEditorState;
  theme?: ColorScheme;
  lang?: string;
  locale?: Locale;
}

interface LightboxState {
  images: RichImageInfo[];
  index: number;
}

function ImageLightbox({
  state,
  onChange,
  onClose,
  locale,
}: {
  state: LightboxState;
  onChange: (index: number) => void;
  onClose: () => void;
  locale: Locale;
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

export default function ArticleRenderer({
  value,
  theme = 'light',
  lang = 'zh-CN',
  locale = DEFAULT_LOCALE,
}: ArticleRendererProps) {
  const [currentTheme, setCurrentTheme] = useState<ColorScheme>(theme);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);

  useEffect(() => {
    const readTheme = (): ColorScheme =>
      document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    setCurrentTheme(readTheme());

    function onThemeChange(event: Event) {
      const next = (event as CustomEvent<string>).detail;
      setCurrentTheme(next === 'dark' ? 'dark' : 'light');
    }
    window.addEventListener('lumia:themechange', onThemeChange);
    return () => window.removeEventListener('lumia:themechange', onThemeChange);
  }, []);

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

  return (
    <>
      <RichArticleContent lang={lang} theme={currentTheme} value={value} />
      {lightbox &&
        createPortal(
          <ImageLightbox locale={locale} onChange={changeImage} onClose={closeLightbox} state={lightbox} />,
          document.body,
        )}
    </>
  );
}
