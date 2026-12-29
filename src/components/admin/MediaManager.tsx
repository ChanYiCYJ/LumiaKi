import type { MediaAsset, MediaFacets } from '@/lib/media';
import MediaBrowser from '@/components/media/MediaBrowser';

interface MediaManagerProps {
  initialMedia: MediaAsset[];
  initialTotal: number;
  initialFacets: MediaFacets;
  csrfToken: string;
  canWrite: boolean;
}

/**
 * Admin media resource center. The heavy lifting lives in the shared
 * MediaBrowser so the picker dialog and this page always behave identically.
 */
export default function MediaManager({
  initialMedia,
  initialTotal,
  initialFacets,
  csrfToken,
  canWrite,
}: MediaManagerProps) {
  return (
    <MediaBrowser
      canWrite={canWrite}
      csrfToken={csrfToken}
      initialFacets={initialFacets}
      initialMedia={initialMedia}
      initialTotal={initialTotal}
      mode="manage"
    />
  );
}
