import type { PostRecord, PostRepository } from '../db/post-repository';
import type { PageRepository } from '../db/page-repository';
import type {
  DocumentCodecPort,
  PageRecord,
  PageSchemaDocument,
  PageSchemaSection,
} from '@/ai/types/tool';
import { isSafePageUrl } from '@/ai/generators/schema-generator';
import { BadRequestError, NotFoundError } from '../http/errors';
import { PageService } from './page-service';

const PAGE_TITLE_MAX = 160;
const PAGE_DESCRIPTION_MAX = 600;

function truncate(value: string, max: number): string {
  return Array.from(value).slice(0, max).join('').trim();
}

/**
 * Maps a saved article revision into a Studio-editable page schema. The article
 * title/excerpt/cover become a hero, and the article body is preserved as one
 * richText module. The source article is never modified by this conversion.
 */
export function buildPageSchemaFromPost(
  post: Pick<PostRecord, 'title' | 'litexml' | 'metadata'>,
): PageSchemaDocument {
  const title = truncate(post.title, PAGE_TITLE_MAX);
  if (!title) throw new BadRequestError('文章标题为空，无法转换为页面');
  const metadata = post.metadata ?? {};
  const excerpt =
    typeof metadata.excerpt === 'string'
      ? truncate(metadata.excerpt, PAGE_DESCRIPTION_MAX)
      : '';
  const coverImage =
    typeof metadata.coverImage === 'string' ? metadata.coverImage.trim() : '';
  const litexml = post.litexml.trim() || '<doc><p></p></doc>';
  const hero: PageSchemaSection = {
    type: 'hero',
    heading: title,
    ...(excerpt ? { subheading: excerpt } : {}),
    ...(coverImage && isSafePageUrl(coverImage) ? { imageUrl: coverImage } : {}),
  };

  return {
    version: 1,
    title,
    ...(excerpt ? { description: excerpt } : {}),
    sections: [
      hero,
      {
        type: 'richText',
        litexml,
        width: 'standard',
        spacing: 'normal',
      },
    ],
  };
}

export class PostPageConversionService {
  constructor(
    private readonly posts: PostRepository,
    private readonly pages: PageRepository,
    private readonly documents: DocumentCodecPort,
  ) {}

  async convert(postId: string, actorId: string): Promise<PageRecord> {
    const post = await this.posts.getCurrentById(postId);
    if (!post) throw new NotFoundError('文章不存在');
    const schema = buildPageSchemaFromPost(post);
    const pageService = new PageService(this.pages, this.documents);
    return pageService.savePageDraft({
      title: schema.title,
      slug: post.slug,
      locale: post.locale,
      schema,
      actorId,
    });
  }
}
