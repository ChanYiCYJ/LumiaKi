import type { PostRepository, PostRecord, PostRevisionRecord, PostStatus } from '../db/post-repository';
import type {
  ContentServicePort,
  LexicalDocument,
  PostDocumentRecord,
  PostSummary,
} from '@/ai/types/tool';

export function postToDocument(post: PostRecord): PostDocumentRecord {
  return {
    id: post.id,
    title: post.title,
    slug: post.slug,
    status: post.status,
    lexicalState: post.lexicalState,
    litexml: post.litexml,
    markdown: post.markdown,
    metadata: post.metadata,
    version: post.version,
    updatedAt: post.updatedAt,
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

  async getPublicPostBySlug(slug: string): Promise<PostRecord | null> {
    return this.posts.getPublishedBySlug(slug);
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
