import type { ZodType } from 'zod';
import type { AgentPermission } from './agent';

export const TOOL_PERMISSIONS = [
  'content:read',
  'content:write',
  'page:read',
  'page:write',
  'media:read',
  'media:write',
  'site:read',
  'site:write',
  'plugins:read',
  'plugins:manage',
  'approvals:decide',
] as const;

export type ToolPermission = (typeof TOOL_PERMISSIONS)[number];
export type ToolRisk = 'read' | 'draft_write' | 'high_risk';

export type ToolActor = {
  id: string;
  email: string;
  role: 'admin' | 'editor' | 'viewer';
};

export type ToolViewDescriptor = {
  type: 'post-list' | 'post-draft' | 'page-draft' | 'json' | 'media-list' | 'plugin-list';
  title: string;
};

export interface ToolExecutionResult<TData = unknown> {
  ok: boolean;
  content: string;
  data?: TData;
  error?: { code: string; message: string; details?: unknown };
  draft?: boolean;
  draftId?: string;
  published?: boolean;
  deleted?: boolean;
  approvalRequired?: boolean;
  approvalId?: string;
}

export interface ToolProgressUpdate {
  message: string;
  data?: unknown;
}

export interface ToolContext {
  actor: ToolActor;
  requestId: string;
  runId: string;
  conversationId?: string;
  toolCallId?: string;
  permission: AgentPermission;
  approvalId?: string;
  signal?: AbortSignal;
  onProgress?: (update: ToolProgressUpdate) => void;
  services: ToolServices;
}

export interface ToolDefinition<TInput = unknown, TData = unknown> {
  name: string;
  label: string;
  description: string;
  pluginId: string;
  inputSchema: ZodType<TInput>;
  /**
   * Zod 4 can derive JSON Schema at runtime. Some schemas are built lazily so
   * tests can inspect a tool without constructing service dependencies.
   */
  jsonSchema?: Record<string, unknown>;
  risk: ToolRisk;
  permissions: readonly ToolPermission[];
  ui?: ToolViewDescriptor;
  execute(input: TInput, ctx: ToolContext): Promise<ToolExecutionResult<TData>>;
}

/* -------------------------------------------------------------------------- */
/* Service ports. The AI Core only knows these contracts, never D1 or React.   */
/* -------------------------------------------------------------------------- */

export interface PostSummary {
  id: string;
  title: string;
  slug: string;
  status: 'draft' | 'published';
  excerpt: string | null;
  updatedAt: string;
  publishedAt: string | null;
}

export interface PostDocumentRecord {
  id: string;
  title: string;
  slug: string;
  status: 'draft' | 'published';
  lexicalState: unknown;
  litexml: string | null;
  markdown: string | null;
  metadata: Record<string, unknown>;
  version: number;
  updatedAt: string;
}

export interface LexicalDocument {
  lexicalState: unknown;
  litexml: string;
  markdown: string;
}

/**
 * Implemented by the editor/document module using Haklex's LiteXML and
 * rich-headless codecs. The AI Core asks for conversions through this port and
 * never imports a Lexical editor bundle itself.
 */
export interface DocumentCodecPort {
  litexmlToLexical(litexml: string): Promise<unknown>;
  lexicalToLitexml(lexicalState: unknown): Promise<string>;
  lexicalToMarkdown(lexicalState: unknown): Promise<string>;
  validateLitexml(litexml: string): Promise<void>;
}

export interface ContentServicePort {
  searchPosts(input: {
    query?: string;
    status?: 'draft' | 'published';
    limit: number;
  }): Promise<PostSummary[]>;
  getPost(id: string): Promise<PostDocumentRecord | null>;
  createPostDraft(input: {
    title: string;
    document: LexicalDocument;
    metadata: Record<string, unknown>;
    actorId: string;
  }): Promise<PostDocumentRecord>;
  updatePostDraft(input: {
    id: string;
    title?: string;
    document?: LexicalDocument;
    metadata?: Record<string, unknown>;
    actorId: string;
  }): Promise<PostDocumentRecord | null>;
  /** Publish the current revision. Always called behind a high-risk approval. */
  publishPost(id: string): Promise<PostDocumentRecord | null>;
  /** Delete a post and its revisions. Always called behind a high-risk approval. */
  deletePost(id: string): Promise<boolean>;
}

export interface PageSchemaSection {
  type: 'hero' | 'richText' | 'featureGrid' | 'cta';
  [key: string]: unknown;
}

export interface PageSchemaDocument {
  version: 1;
  title: string;
  description?: string;
  sections: PageSchemaSection[];
}

export interface PageRecord {
  id: string;
  title: string;
  slug: string;
  status: 'draft' | 'published';
  schema: PageSchemaDocument;
  version: number;
  updatedAt: string;
}

export interface PageServicePort {
  getPageSchemaSpec(): Promise<{
    schema: Record<string, unknown>;
    sections: Array<{ type: string; description: string }>;
    example: PageSchemaDocument;
  }>;
  getPage(id: string): Promise<PageRecord | null>;
  savePageDraft(input: {
    id?: string;
    title: string;
    schema: PageSchemaDocument;
    actorId: string;
  }): Promise<PageRecord>;
  getPagePreview(id: string): Promise<{ pageId: string; previewPath: string; schema: PageSchemaDocument } | null>;
  /** Publish the current page revision. Always called behind a high-risk approval. */
  publishPage(id: string): Promise<PageRecord | null>;
}

export interface MediaRecord {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  url: string;
  altText: string | null;
  createdAt: string;
}

export interface MediaServicePort {
  searchMedia(input: { query?: string; limit: number }): Promise<MediaRecord[]>;
  getMedia(id: string): Promise<MediaRecord | null>;
}

export interface SiteConfigPort {
  getSiteConfig(): Promise<Record<string, unknown>>;
  /**
   * Apply a configuration change. The tool guard must pass a verified human
   * approval before this method is called; the approval row is the draft.
   */
  applySiteConfig(input: {
    patch: Record<string, unknown>;
    actorId: string;
    approvalId: string;
    runId: string;
    conversationId?: string;
    reason?: string;
  }): Promise<{ config: Record<string, unknown> }>;
}

export interface PluginInfoRecord {
  id: string;
  name: string;
  version: string;
  description: string;
  builtin: boolean;
  enabled: boolean;
  permissions: string[];
  toolNames: string[];
}

export interface PluginServicePort {
  listPlugins(): Promise<PluginInfoRecord[]>;
  getPlugin(id: string): Promise<PluginInfoRecord | null>;
}

export interface TaxonomyCategory {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  postCount: number;
}

export interface TaxonomyTag {
  id: string;
  name: string;
  slug: string;
  postCount: number;
}

export interface TaxonomyServicePort {
  listCategories(): Promise<TaxonomyCategory[]>;
  listTags(): Promise<TaxonomyTag[]>;
  createCategory(input: {
    name: string;
    slug?: string;
    description?: string | null;
  }): Promise<TaxonomyCategory>;
  createTag(input: { name: string; slug?: string }): Promise<TaxonomyTag>;
}

export interface BlogOverview {
  generatedAt: string;
  windowDays: number;
  posts: {
    total: number;
    published: number;
    draft: number;
    publishedInWindow: number;
    recentPublished: PostSummary[];
  };
  taxonomy: { categories: number; tags: number };
  media: { total: number };
  comments: {
    available: false;
    reason: string;
  };
}

export interface ContentInsightsPort {
  getBlogOverview(input: { days: number }): Promise<BlogOverview>;
}

export interface GenerationDraftRecord {
  id: string;
  kind: 'article' | 'page' | 'site-config' | 'document-edit';
  title: string;
  status: 'draft' | 'applied' | 'discarded' | 'pending_approval';
  targetType?: string;
  targetId?: string;
  lexicalState?: unknown;
  litexml?: string;
  markdown?: string;
  schema?: unknown;
  metadata: Record<string, unknown>;
}

export interface ArticleGenerationPort {
  generate(input: {
    topic: string;
    instructions?: string;
    tone?: string;
    targetWords?: number;
    signal?: AbortSignal;
    onPreview?: (text: string) => void;
  }): Promise<{
    draftId: string;
    title: string;
    document: LexicalDocument;
    warnings?: string[];
    usage?: import('./provider').ModelUsage;
  }>;
}

export interface PageGenerationPort {
  generate(input: {
    title: string;
    brief: string;
    sections?: string[];
    signal?: AbortSignal;
    onPreview?: (text: string) => void;
  }): Promise<{
    draftId?: string;
    title: string;
    schema: PageSchemaDocument;
    usage?: import('./provider').ModelUsage;
  }>;
}

export interface ToolServices {
  documents: DocumentCodecPort;
  content: ContentServicePort;
  pages: PageServicePort;
  media: MediaServicePort;
  site: SiteConfigPort;
  plugins: PluginServicePort;
  taxonomy: TaxonomyServicePort;
  insights: ContentInsightsPort;
  articleGenerator: ArticleGenerationPort;
  pageGenerator: PageGenerationPort;
}

export type JsonSchema = Record<string, unknown>;
