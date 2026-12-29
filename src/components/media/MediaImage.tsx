import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ImageOff } from 'lucide-react';

export type MediaAspect = 'auto' | 'square' | 'landscape' | 'portrait' | 'video';

interface MediaImageProps {
  /** Image URL; empty/invalid values render the neutral placeholder. */
  src?: string | null;
  alt?: string;
  /** Optional visible label for the load-failure placeholder. */
  fallbackLabel?: string;
  aspect?: MediaAspect;
  fit?: 'cover' | 'contain';
  loading?: 'eager' | 'lazy';
  fetchPriority?: 'high' | 'low' | 'auto';
  sizes?: string;
  width?: number;
  height?: number;
  className?: string;
  /** Optional overlay rendered above the image (for example a play badge). */
  children?: ReactNode;
}

function isDisplayable(src: string | null | undefined): src is string {
  if (!src) return false;
  const trimmed = src.trim();
  if (!trimmed) return false;
  return (
    (trimmed.startsWith('/') && !trimmed.startsWith('//')) ||
    /^https?:\/\//i.test(trimmed) ||
    /^data:image\//i.test(trimmed)
  );
}

/**
 * Shared public image surface: consistent aspect ratio + object-fit, lazy
 * loading, and a neutral placeholder if the asset fails to load. Prevents
 * broken-image glyphs and layout jumps across public media blocks.
 */
export default function MediaImage({
  src,
  alt = '',
  fallbackLabel,
  aspect = 'auto',
  fit = 'cover',
  loading = 'lazy',
  fetchPriority = 'auto',
  sizes,
  width,
  height,
  className,
  children,
}: MediaImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const resolved = isDisplayable(src) ? src.trim() : null;
  const failed = !resolved || failedSrc === resolved;

  useEffect(() => {
    if (failedSrc !== null && failedSrc !== resolved) setFailedSrc(null);
  }, [failedSrc, resolved]);

  useEffect(() => {
    if (!resolved) return;
    // SSR images can fail before React hydrates and attaches `onError`; the
    // browser has already recorded the failure in `complete`/`naturalWidth`.
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth === 0) {
      setFailedSrc(resolved);
    }
  }, [resolved]);

  return (
    <span
      className={`lumia-media-image${className ? ` ${className}` : ''}`}
      data-aspect={aspect}
      data-fit={fit}
      data-broken={failed ? 'true' : undefined}
      style={{ ['--media-fit' as string]: fit }}
    >
      {failed ? (
        <span
          aria-label={alt || fallbackLabel || '图片不可用'}
          className="lumia-media-image__fallback"
          role={alt ? 'img' : undefined}
        >
          <ImageOff aria-hidden size={20} strokeWidth={1.5} />
          {fallbackLabel ? <span>{fallbackLabel}</span> : null}
        </span>
      ) : (
        <img
          ref={imgRef}
          alt={alt}
          decoding="async"
          fetchPriority={fetchPriority}
          height={height && height > 0 ? height : undefined}
          loading={loading}
          onError={() => setFailedSrc(resolved)}
          sizes={sizes}
          src={resolved}
          width={width && width > 0 ? width : undefined}
        />
      )}
      {children}
    </span>
  );
}
