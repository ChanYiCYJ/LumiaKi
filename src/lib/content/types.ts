import type { SerializedEditorState } from 'lexical';
import type { Locale } from '@/i18n/config';

import type { TocEntry } from './lexical';

export interface CategoryRef {
  id: string;
  name: string;
  slug: string;
}

export interface TagRef {
  id: string;
  name: string;
  slug: string;
}

export interface PostSummary {
  id: string;
  slug: string;
  title: string;
  summary: string;
  coverImage: string | null;
  coverAlt: string | null;
  authorName: string;
  featured: boolean;
  readingMinutes: number;
  publishedAt: string;
  updatedAt: string;
  category: CategoryRef | null;
  tags: TagRef[];
}

export interface AiTranslationInfo {
  /** Locale of the article this version was translated from. */
  sourceLocale: Locale;
  sourcePostId?: string;
  /** Published revision of the original that this AI translation was generated from. */
  sourceRevisionId?: string;
  providerId?: string;
  modelId?: string;
  translatedAt?: string;
}

export interface ArticleDetail extends PostSummary {
  content: SerializedEditorState;
  toc: TocEntry[];
  /**
   * Whether the article footer shows the comment area. Defaults to true for
   * legacy posts; the site-level Gitalk configuration is still required.
   */
  commentsEnabled: boolean;
  /** Present when this version was created by an AI translation run. */
  aiTranslation: AiTranslationInfo | null;
}

export interface PostListResult {
  items: PostSummary[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface CategoryWithPosts extends CategoryRef {
  description: string;
  postCount: number;
  posts: PostSummary[];
}

export interface TagWithPosts extends TagRef {
  postCount: number;
  posts: PostSummary[];
}

export interface SearchResult extends PostSummary {
  excerpt: string;
  matchedIn: string[];
}

export interface SearchResults {
  query: string;
  terms: string[];
  total: number;
  items: SearchResult[];
}

export type PostSort = 'newest' | 'oldest';

export interface PublishedListQuery {
  page?: number;
  pageSize?: number;
  categorySlug?: string;
  tagSlug?: string;
  query?: string;
  sort?: PostSort;
  locale?: Locale;
}
