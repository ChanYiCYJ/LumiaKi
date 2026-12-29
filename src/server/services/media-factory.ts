import { MediaRepository } from '@/server/db/media-repository';
import { MediaReferenceService } from '@/server/services/media-reference-service';
import { MediaService } from '@/server/services/media-service';

/** Wires the media service with reference tracking for API routes. */
export function createMediaService(env: Cloudflare.Env): MediaService {
  return new MediaService(new MediaRepository(env.DB), env, new MediaReferenceService(env.DB));
}
