import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import type { RichImageInfo } from '@haklex/rich-compose';
import { DEFAULT_LOCALE, type Locale } from '@/i18n/config';
import { safePageHref } from '@/lib/page-schema';
import AudioPlayer from './AudioPlayer';
import { ImageLightbox, type LightboxState } from './ImageLightbox';
import MediaImage, { type MediaAspect } from './MediaImage';
import MediaVideo from './MediaVideo';

export interface MediaGalleryItem {
  type?: 'image' | 'video' | 'audio';
  src: string;
  posterUrl?: string;
  title?: string;
  caption?: string;
  alt?: string;
  href?: string;
  width?: number;
  height?: number;
}

interface MediaGalleryProps {
  items: MediaGalleryItem[];
  layout?: 'grid' | 'masonry' | 'strip';
  columns?: number;
  aspect?: MediaAspect;
  locale?: Locale;
  className?: string;
}

function isSafeMediaSrc(value: string | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  return (
    (trimmed.startsWith('/') && !trimmed.startsWith('//')) ||
    /^https?:\/\//i.test(trimmed)
  );
}

function itemImageInfo(item: MediaGalleryItem): RichImageInfo {
  const caption = [item.title, item.caption].filter((value) => Boolean(value)).join(' — ');
  return {
    src: item.src,
    alt: item.alt || item.title || '',
    ...(caption ? { caption } : {}),
    ...(item.width && item.width > 0 ? { width: item.width } : {}),
    ...(item.height && item.height > 0 ? { height: item.height } : {}),
  };
}

/**
 * Unified public gallery for images, video and audio. Images open a shared
 * lightbox with keyboard navigation; video uses native controls without
 * autoplay; audio uses the shared AudioPlayer.
 */
export default function MediaGallery({
  items,
  layout = 'grid',
  columns = 3,
  aspect = 'landscape',
  locale = DEFAULT_LOCALE,
  className,
}: MediaGalleryProps) {
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const visible = items.filter((item) => isSafeMediaSrc(item.src));
  const images = visible
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => (item.type ?? 'image') === 'image');
  const imageIndexOf = new Map<number, number>();
  images.forEach(({ index }, imageIndex) => imageIndexOf.set(index, imageIndex));

  const openImage = useCallback(
    (imageIndex: number) => {
      setLightbox({ images: images.map(({ item }) => itemImageInfo(item)), index: imageIndex });
    },
    [images],
  );
  const changeImage = useCallback((index: number) => {
    setLightbox((current) => (current ? { ...current, index } : current));
  }, []);
  const closeLightbox = useCallback(() => setLightbox(null), []);

  if (visible.length === 0) return null;
  const cols = Math.min(4, Math.max(2, columns));

  return (
    <>
      <div
        className={`lumia-media-gallery${className ? ` ${className}` : ''}`}
        data-aspect={aspect}
        data-columns={cols}
        data-layout={layout}
        style={{ ['--gallery-cols' as string]: String(cols) }}
      >
        {visible.map((item, index) => {
          const kind = item.type ?? 'image';
          const caption = [item.title, item.caption].filter((value) => Boolean(value));
          const href = item.href ? safePageHref(item.href) : '#';
          const external = /^https?:\/\//i.test(href);

          if (kind === 'audio') {
            return (
              <figure className="lumia-media-gallery__item lumia-media-gallery__item--audio" key={`${item.src}-${index}`}>
                <AudioPlayer
                  caption={item.caption}
                  poster={item.posterUrl}
                  src={item.src}
                  title={item.title || item.alt || undefined}
                />
              </figure>
            );
          }

          const imageIndex = imageIndexOf.get(index);
          return (
            <figure
              className={`lumia-media-gallery__item lumia-media-gallery__item--${kind}`}
              key={`${item.src}-${index}`}
            >
              {kind === 'video' ? (
                <MediaVideo
                  aspect={aspect === 'auto' || aspect === 'portrait' || aspect === 'square' ? aspect : 'video'}
                  poster={item.posterUrl}
                  src={item.src}
                />
              ) : (
                <button
                  aria-label={`放大查看${item.title ? `：${item.title}` : '图片'}`}
                  className="lumia-media-gallery__zoom"
                  onClick={() => imageIndex !== undefined && openImage(imageIndex)}
                  type="button"
                >
                  <MediaImage
                    alt={item.alt || item.title || ''}
                    aspect={aspect}
                    height={item.height}
                    src={item.src}
                    width={item.width}
                  />
                </button>
              )}
              {caption.length > 0 && (
                <figcaption className="lumia-media-gallery__caption">
                  {caption.map((text, captionIndex) =>
                    captionIndex === 0 && item.href ? (
                      <a
                        href={href}
                        key={captionIndex}
                        {...(external ? { rel: 'noopener noreferrer', target: '_blank' as const } : {})}
                      >
                        {text}
                      </a>
                    ) : (
                      <span key={captionIndex}>{text}</span>
                    ),
                  )}
                </figcaption>
              )}
            </figure>
          );
        })}
      </div>
      {lightbox &&
        typeof document !== 'undefined' &&
        createPortal(
          <ImageLightbox locale={locale} onChange={changeImage} onClose={closeLightbox} state={lightbox} />,
          document.body,
        )}
    </>
  );
}
