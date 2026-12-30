import type { PostRepository, PostRecord, PostRevisionRecord, PostStatus } from '../db/post-repository';
import type {
  ContentServicePort,
  LexicalDocument,
  PostDocumentRecord,
  PostSummary,
} from '@/ai/types/tool';
import type { Locale } from '@/i18n/config';
import { AppError } from '@/server/http/errors';

export function postToDocument(post: PostRecord): PostDocumentRecord {
  return {
    id: post.id,
    title: post.title,
    slug: post.slug,
    locale: post.locale,
    translationGroupId: post.translationGroupId,
    status: post.status,
    lexicalState: post.lexicalState,
    litexml: post.litexml,
    markdown: post.markdown,
    metadata: post.metadata,
    version: post.version,
    updatedAt: post.updatedAt,
  };
}

export function postToDetail(
  post: PostRecord,
  taxonomy: {
    category: { id: string; name: string; slug: string } | null;
    tags: Array<{ id: string; name: string; slug: string }>;
  },
) {
  return {
    ...postToDocument(post),
    hasUnpublishedChanges: post.hasUnpublishedChanges,
    revisionId: post.revisionId,
    currentRevisionId: post.currentRevisionId,
    publishedRevisionId: post.publishedRevisionId,
    publishedAt: post.publishedAt,
    taxonomy,
  };
}

export class ContentService implements ContentServicePort {
  constructor(private readonly posts: PostRepository) {}

  async searchPosts(input: { query?: string; status?: PostStatus; limit: number }): Promise<PostSummary[]> {
    return this.posts.search(input);
  }

  async getPost(id: string): Promise<PostDocumentRecord | null> {
    const post = await this.posts.getCurrentById(id);
    return post ? postToDocument(post) : null;
  }

  async createPostDraft(input: {
    title: string;
    locale?: Locale;
    document: LexicalDocument;
    metadata: Record<string, unknown>;
    actorId: string;
    slug?: string;
  }): Promise<PostDocumentRecord> {
    const { cleanMetadata, taxonomy } = splitMetadata(input.metadata);
    const post = await this.posts.createDraft({
      authorId: input.actorId || null,
      title: input.title,
      ...(input.slug ? { slug: input.slug } : {}),
      ...(input.locale ? { locale: input.locale } : {}),
      lexicalState: input.document.lexicalState,
      litexml: input.document.litexml,
      markdown: input.document.markdown,
      metadata: cleanMetadata,
    });
    if (taxonomy.category !== undefined || taxonomy.tags !== undefined) {
      await this.posts.setTaxonomy(post.id, taxonomy);
    }
    const fresh = await this.posts.getCurrentById(post.id);
    return postToDocument(fresh ?? post);
  }

  async updatePostDraft(input: {
    id: string;
    title?: string;
    document?: LexicalDocument;
    metadata?: Record<string, unknown>;
    actorId: string;
  }): Promise<PostDocumentRecord | null> {
    const existing = await this.posts.getCurrentById(input.id);
    if (!existing) return null;
    const split = input.metadata !== undefined ? splitMetadata(input.metadata) : undefined;
    const mergedMetadata = split ? { ...existing.metadata, ...split.cleanMetadata } : undefined;
    const post = await this.posts.createDraftRevision({
      postId: input.id,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.document
        ? {
            lexicalState: input.document.lexicalState,
            litexml: input.document.litexml,
            markdown: input.document.markdown,
          }
        : {}),
      ...(mergedMetadata !== undefined ? { metadata: mergedMetadata } : {}),
      actorId: input.actorId || null,
    });
    if (post && split && (split.taxonomy.category !== undefined || split.taxonomy.tags !== undefined)) {
      await this.posts.setTaxonomy(post.id, split.taxonomy);
    }
    return post ? postToDocument(post) : null;
  }

  async updatePostSlug(id: string, slug: string): Promise<PostDocumentRecord | null> {
    const post = await this.posts.updateSlug(id, slug);
    return post ? postToDocument(post) : null;
  }

  async updatePostPublishedAt(
    id: string,
    publishedAt: string | null,
  ): Promise<PostRecord | null> {
    const existing = await this.posts.getCurrentById(id);
    if (!existing) return null;
    if (existing.status === 'published' && publishedAt === null) {
      throw new AppError(
        400,
        'POST_PUBLISHED_AT_REQUIRED',
        '已发布文章必须保留发布时间；如需隐藏内容，请走下架/草稿流程。',
      );
    }
    return this.posts.setPublishedAt(id, publishedAt);
  }

  async publishPost(id: string): Promise<PostDocumentRecord | null> {
    const post = await this.posts.publish(id);
    return post ? postToDocument(post) : null;
  }

  async deletePost(id: string): Promise<boolean> {
    return (await this.posts.deletePosts([id])) > 0;
  }

  async listAll(input: { limit?: number; status?: PostStatus } = {}): Promise<PostSummary[]> {
    return this.posts.listAll(input);
  }

  async listPublished(limit = 50): Promise<PostSummary[]> {
    return this.posts.listPublished(limit);
  }

  async getPublicPostBySlug(slug: string, locale?: Locale): Promise<PostRecord | null> {
    return this.posts.getPublishedBySlug(slug, locale);
  }

  async createPostTranslation(
    sourceId: string,
    targetLocale: Locale,
    actorId: string | null,
  ): Promise<{ record: PostRecord; created: boolean } | null> {
    return this.posts.createTranslation(sourceId, targetLocale, actorId);
  }

  async listPostTranslations(translationGroupId: string) {
    return this.posts.listGroupTranslations(translationGroupId);
  }

  async getCurrentPost(id: string): Promise<PostRecord | null> {
    return this.posts.getCurrentById(id);
  }

  async getPublishedPost(id: string): Promise<PostRecord | null> {
    return this.posts.getPublishedById(id);
  }

  async publishPostRow(id: string): Promise<PostRecord | null> {
    return this.posts.publish(id);
  }

  async listRevisions(id: string): Promise<PostRevisionRecord[]> {
    return this.posts.listRevisions(id);
  }

  async getTaxonomy(id: string) {
    return this.posts.getTaxonomy(id);
  }
}

function splitMetadata(metadata: Record<string, unknown>): {
  cleanMetadata: Record<string, unknown>;
  taxonomy: { category?: string | null; tags?: string[] | null };
} {
  const cleanMetadata = { ...metadata };
  const taxonomy: { category?: string | null; tags?: string[] | null } = {};
  if ('category' in cleanMetadata) {
    const category = cleanMetadata.category;
    taxonomy.category =
      category === null || category === undefined
        ? null
        : typeof category === 'string'
          ? category
          : String(category);
    delete cleanMetadata.category;
  }
  if ('tags' in cleanMetadata) {
    const tags = cleanMetadata.tags;
    taxonomy.tags = Array.isArray(tags) ? tags.map((tag) => String(tag)) : null;
    delete cleanMetadata.tags;
  }
  return { cleanMetadata, taxonomy };
}
