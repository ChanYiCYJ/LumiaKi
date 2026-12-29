import { GenerationRepository } from '../db/generation-repository';
import { PageRepository } from '../db/page-repository';
import { PostRepository } from '../db/post-repository';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import { ContentService } from './content-service';
import { PageService } from './page-service';
import { GenerationService } from './generation-service';

export function generationServiceFor(env: Cloudflare.Env): GenerationService {
  const content = new ContentService(new PostRepository(env.DB));
  const pageService = new PageService(new PageRepository(env.DB), getDocumentCodec());
  return new GenerationService(new GenerationRepository(env.DB), content, pageService);
}
