import type { SerializedEditorState } from 'lexical';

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

export interface ArticleDetail extends PostSummary {
  content: SerializedEditorState;
  toc: TocEntry[];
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
}
