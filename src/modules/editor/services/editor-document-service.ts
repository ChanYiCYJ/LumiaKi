import { apiJson } from '@/lib/sse-client';
import type { Locale } from '@/i18n/config';
import type {
  EditorPageConversionResponse,
  EditorPostApiResponse,
  EditorPostData,
  LexicalState,
} from '../types';

export interface EditorSavePayload {
  title: string;
  lexicalState: LexicalState;
  metadata: Record<string, unknown>;
}

export async function savePostDraft(
  postId: string,
  payload: EditorSavePayload,
  csrfToken: string,
): Promise<EditorPostApiResponse['post']> {
  const result = await apiJson<EditorPostApiResponse>(`/api/posts/${encodeURIComponent(postId)}`, {
    method: 'PUT',
    csrfToken,
    body: JSON.stringify(payload),
  });
  return result.post;
}

export async function createPostDraft(
  input: { title: string; slug?: string; lexicalState?: LexicalState; locale?: Locale },
  csrfToken: string,
): Promise<EditorPostApiResponse['post']> {
  const result = await apiJson<EditorPostApiResponse>('/api/posts', {
    method: 'POST',
    csrfToken,
    body: JSON.stringify(input),
  });
  return result.post;
}

export async function publishPostDraft(
  postId: string,
  csrfToken: string,
): Promise<EditorPostApiResponse['post']> {
  const result = await apiJson<EditorPostApiResponse>(
    `/api/posts/${encodeURIComponent(postId)}/publish`,
    { method: 'POST', csrfToken },
  );
  return result.post;
}

export async function convertPostToPageDraft(
  postId: string,
  csrfToken: string,
): Promise<EditorPageConversionResponse> {
  return apiJson<EditorPageConversionResponse>(
    `/api/posts/${encodeURIComponent(postId)}/convert-to-page`,
    { method: 'POST', csrfToken },
  );
}

export async function fetchPostForEditor(postId: string): Promise<EditorPostData> {
  const result = await apiJson<EditorPostApiResponse>(`/api/posts/${encodeURIComponent(postId)}`);
  const post = result.post;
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
    publishedAt: post.publishedAt ?? null,
    hasUnpublishedChanges: Boolean(post.hasUnpublishedChanges),
    currentRevisionId: post.currentRevisionId ?? null,
    publishedRevisionId: post.publishedRevisionId ?? null,
    taxonomy: post.taxonomy ?? { category: null, tags: [] },
    ...(post.locale ? { locale: post.locale } : {}),
    ...(post.translationGroupId !== undefined ? { translationGroupId: post.translationGroupId } : {}),
  };
}
