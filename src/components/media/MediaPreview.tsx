import { useEffect, useState } from 'react';
import { AdminIcon, type AdminIconName } from '@/components/admin/AdminIcon';
import {
  MEDIA_KIND_LABELS,
  isMarkdownMime,
  isSvgMime,
  mediaFormatLabel,
  type MediaAsset,
  type MediaKind,
} from '@/lib/media';
import { mediaPreviewUrl } from '@/lib/media-client';

export function kindIcon(kind: MediaKind): AdminIconName {
  if (kind === 'image') return 'image';
  if (kind === 'video') return 'video';
  if (kind === 'audio') return 'audio';
  return 'file-text';
}

export function kindLabel(asset: Pick<MediaAsset, 'kind' | 'mimeType' | 'filename'>): string {
  if (asset.kind === 'document') {
    return isMarkdownMime(asset.mimeType) || /\.(md|markdown)$/i.test(asset.filename)
      ? 'Markdown'
      : mediaFormatLabel(asset.mimeType, asset.filename);
  }
  if (asset.kind === 'image' && isSvgMime(asset.mimeType)) return 'SVG';
  return MEDIA_KIND_LABELS[asset.kind];
}

interface MediaThumbProps {
  asset: MediaAsset;
  className?: string;
}

/**
 * Compact card/field preview. Images use their (possibly generated) thumbnail;
 * video uses the poster frame when available; audio/documents use a restrained
 * icon tile. Any failed preview falls back to the icon tile instead of showing
 * a broken image.
 */
export function MediaThumb({ asset, className }: MediaThumbProps) {
  const version = asset.updatedAt;
  const imageSrc = asset.kind === 'image' ? asset.url : asset.thumbnailUrl;
  const displaySrc = mediaPreviewUrl(imageSrc, version);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = failedSrc === displaySrc || !displaySrc;
  const format = mediaFormatLabel(asset.mimeType, asset.filename);

  useEffect(() => {
    setFailedSrc(null);
  }, [displaySrc]);

  const classes = ['media-thumb', `media-thumb--${asset.kind}`, className].filter(Boolean).join(' ');

  if (!failed && (asset.kind === 'image' || (asset.kind === 'video' && asset.thumbnailUrl))) {
    return (
      <span className={classes}>
        <img
          alt={asset.altText?.trim() || asset.filename}
          className="media-thumb__img"
          decoding="async"
          loading="lazy"
          onError={() => setFailedSrc(displaySrc)}
          src={displaySrc}
        />
        {asset.kind === 'video' ? (
          <span aria-hidden="true" className="media-thumb__play">
            <AdminIcon name="play" size={15} />
          </span>
        ) : null}
      </span>
    );
  }

  return (
    <span className={classes}>
      <span aria-hidden="true" className="media-thumb__fallback">
        <AdminIcon name={kindIcon(asset.kind)} size={asset.kind === 'image' ? 24 : 26} />
        <span className="media-thumb__format">{format}</span>
      </span>
      {asset.kind === 'video' ? (
        <span aria-hidden="true" className="media-thumb__play">
          <AdminIcon name="play" size={15} />
        </span>
      ) : null}
    </span>
  );
}

interface MediaDetailPreviewProps {
  asset: MediaAsset;
}

/** Larger preview used in the right-hand detail panel. */
export function MediaDetailPreview({ asset }: MediaDetailPreviewProps) {
  const version = asset.updatedAt;
  const [failed, setFailed] = useState(false);
  const format = mediaFormatLabel(asset.mimeType, asset.filename);

  useEffect(() => {
    setFailed(false);
  }, [asset.id, version, asset.url]);

  if (asset.kind === 'image') {
    const src = mediaPreviewUrl(asset.url, version);
    if (failed) {
      return (
        <div className="media-detail-preview__fallback" role="img" aria-label="图片无法加载">
          <AdminIcon name="image" size={22} />
          <span>图片无法加载，请检查文件是否仍可用。</span>
        </div>
      );
    }
    return (
      <img
        alt={asset.altText?.trim() || asset.filename}
        className="media-detail-preview__image"
        decoding="async"
        onError={() => setFailed(true)}
        src={src}
      />
    );
  }

  if (asset.kind === 'video') {
    if (failed) {
      return (
        <div className="media-detail-preview__fallback" role="img" aria-label="视频无法播放">
          <AdminIcon name="video" size={22} />
          <span>视频无法在此浏览器中播放，可打开原文件查看。</span>
        </div>
      );
    }
    return (
      <video
        className="media-detail-preview__video"
        controls
        key={`${asset.id}:${version}`}
        onError={() => setFailed(true)}
        playsInline
        poster={mediaPreviewUrl(asset.thumbnailUrl, version) || undefined}
        preload="metadata"
        src={mediaPreviewUrl(asset.url, version)}
      >
        当前浏览器无法播放该视频。
      </video>
    );
  }

  if (asset.kind === 'audio') {
    return (
      <div className="media-detail-audio">
        <span aria-hidden="true" className="media-detail-audio__cover">
          {asset.thumbnailUrl ? (
            <img
              alt=""
              onError={() => setFailed(true)}
              src={mediaPreviewUrl(asset.thumbnailUrl, version)}
            />
          ) : (
            <AdminIcon name="audio" size={22} />
          )}
        </span>
        <div className="media-detail-audio__body">
          <span className="media-detail-audio__name">{asset.filename}</span>
          <audio
            className="media-detail-audio__player"
            controls
            key={`${asset.id}:${version}`}
            preload="metadata"
            src={mediaPreviewUrl(asset.url, version)}
          >
            当前浏览器无法播放该音频。
          </audio>
        </div>
      </div>
    );
  }

  return (
    <div className="media-detail-preview__document">
      <span aria-hidden="true" className="media-detail-preview__doc-icon">
        <AdminIcon name="file-text" size={26} />
      </span>
      <span className="media-detail-preview__doc-copy">
        <span className="media-detail-preview__doc-format">
          {isMarkdownMime(asset.mimeType) || /\.(md|markdown)$/i.test(asset.filename)
            ? 'Markdown 文档'
            : `PDF · ${format}`}
        </span>
        <span className="media-detail-preview__doc-name">{asset.filename}</span>
      </span>
    </div>
  );
}
