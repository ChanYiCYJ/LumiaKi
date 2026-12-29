import type {
  BlogOverview,
  ContentInsightsPort,
} from '@/ai/types/tool';
import type { MediaRepository } from '../db/media-repository';
import type { PostRepository } from '../db/post-repository';
import type { TaxonomyRepository } from '../db/taxonomy-repository';

const DAY_MS = 24 * 60 * 60 * 1_000;

/**
 * Read-only aggregate queries for the conversational agent. This service never
 * mutates content and never invents metrics that the database cannot support.
 */
export class ContentInsightsService implements ContentInsightsPort {
  constructor(
    private readonly posts: PostRepository,
    private readonly taxonomy: TaxonomyRepository,
    private readonly media: MediaRepository,
  ) {}

  async getBlogOverview(input: { days: number }): Promise<BlogOverview> {
    const windowDays = Math.min(Math.max(Math.trunc(input.days), 1), 365);
    const since = new Date(Date.now() - windowDays * DAY_MS).toISOString();
    const [counts, publishedInWindow, categories, tags, mediaTotal, recentPublished] =
      await Promise.all([
        this.posts.countByStatus(),
        this.posts.countPublishedSince(since),
        this.taxonomy.listCategories(),
        this.taxonomy.listTags(),
        this.media.count(),
        this.posts.listPublished(5),
      ]);

    return {
      generatedAt: new Date().toISOString(),
      windowDays,
      posts: {
        total: counts.total,
        published: counts.published,
        draft: counts.draft,
        publishedInWindow,
        recentPublished,
      },
      taxonomy: {
        categories: categories.length,
        tags: tags.length,
      },
      media: { total: mediaTotal },
      comments: {
        available: false,
        reason: 'Lumia Blog 当前未启用评论存储，因此无法查询评论。',
      },
    };
  }
}
