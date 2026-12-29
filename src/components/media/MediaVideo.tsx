import { useEffect, useState } from 'react';
import { VideoOff } from 'lucide-react';
import type { MediaAspect } from './MediaImage';

interface MediaVideoProps {
  src: string;
  poster?: string | null;
  title?: string;
  caption?: string;
  aspect?: Extract<MediaAspect, 'auto' | 'video' | 'landscape' | 'square' | 'portrait'>;
  className?: string;
  /** Keep controls visible (default) — never autoplay. */
  preload?: 'metadata' | 'none';
}

function isSafeSrc(value: string | null | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  return (
    (trimmed.startsWith('/') && !trimmed.startsWith('//')) ||
    /^https?:\/\//i.test(trimmed)
  );
}

/**
 * Unified public video surface: stable aspect ratio, optional poster, native
 * controls and no autoplay. Works with the Haklex media library URLs.
 */
export default function MediaVideo({
  src,
  poster,
  title,
  caption,
  aspect = 'video',
  className,
  preload = 'metadata',
}: MediaVideoProps) {
  const [failed, setFailed] = useState(false);
  const safeSrc = isSafeSrc(src) ? src.trim() : null;
  const safePoster = isSafeSrc(poster) ? poster.trim() : undefined;

  useEffect(() => {
    setFailed(false);
  }, [safeSrc]);

  return (
    <figure className={`lumia-media-video${className ? ` ${className}` : ''}`}>
      <div className="lumia-media-video__frame" data-aspect={aspect}>
        {!safeSrc || failed ? (
          <span className="lumia-media-video__fallback" role="img" aria-label={title || '视频不可用'}>
            <VideoOff aria-hidden size={22} strokeWidth={1.5} />
            <span>{title || '视频暂不可用'}</span>
          </span>
        ) : (
          <video
            aria-label={title}
            controls
            onError={() => setFailed(true)}
            playsInline
            poster={safePoster}
            preload={preload}
            src={safeSrc}
          />
        )}
      </div>
      {(title || caption) && (
        <figcaption className="lumia-media-video__caption">
          {title && <strong>{title}</strong>}
          {caption && <span>{caption}</span>}
        </figcaption>
      )}
    </figure>
  );
}
