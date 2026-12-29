import { apiJson } from '@/lib/sse-client';
import type { LexicalState } from '../types';

export interface PostRevision {
  id: string;
  postId: string;
  version: number;
  title: string;
  lexicalState: LexicalState;
  litexml: string;
  markdown: string;
  metadata: Record<string, unknown>;
  status: 'draft' | 'published' | 'superseded';
  createdBy: string | null;
  createdAt: string;
}

export async function fetchPostRevisions(postId: string): Promise<PostRevision[]> {
  const result = await apiJson<{ revisions: PostRevision[] }>(
    `/api/posts/${encodeURIComponent(postId)}/revisions`,
  );
  return result.revisions;
}

export { savePostDraft } from './editor-document-service';
