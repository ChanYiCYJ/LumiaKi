import type { SerializedEditorState } from 'lexical';

export interface EditorAvailableModel {
  providerId: string;
  providerName: string;
  kind: string;
  modelId: string;
  label: string;
  contextWindow: number;
  maxOutputTokens: number;
  capabilities: {
    streaming: boolean;
    tools: boolean;
    vision: boolean;
  };
  available: boolean;
  unavailableReason?: string;
}

export interface EditorTaxonomyCategory {
  id: string;
  name: string;
  slug: string;
}

export interface EditorTaxonomyTag {
  id: string;
  name: string;
  slug: string;
}

export interface EditorPostData {
  id: string;
  title: string;
  slug: string;
  status: 'draft' | 'published';
  lexicalState: unknown;
  litexml: string;
  markdown: string;
  metadata: Record<string, unknown>;
  version: number;
  updatedAt: string;
  publishedAt: string | null;
  hasUnpublishedChanges: boolean;
  currentRevisionId: string | null;
  publishedRevisionId: string | null;
  taxonomy: {
    category: EditorTaxonomyCategory | null;
    tags: EditorTaxonomyTag[];
  };
}

export interface EditorMetadataForm {
  excerpt: string;
  category: string;
  tagsText: string;
  coverImage: string;
  coverAlt: string;
  featured: boolean;
}

export interface EditorPostApiResponse {
  post: {
    id: string;
    title: string;
    slug: string;
    status: 'draft' | 'published';
    version: number;
    updatedAt: string;
    lexicalState: unknown;
    litexml: string;
    markdown: string;
    metadata: Record<string, unknown>;
    publishedAt?: string | null;
    hasUnpublishedChanges?: boolean;
    currentRevisionId?: string | null;
    publishedRevisionId?: string | null;
    taxonomy?: {
      category: EditorTaxonomyCategory | null;
      tags: EditorTaxonomyTag[];
    };
  };
}

export type EditorAiContextValue = {
  providerAvailable: boolean;
  isRunning: boolean;
  runQuickPrompt: (prompt: string) => Promise<void>;
};

export type LexicalState = SerializedEditorState;
