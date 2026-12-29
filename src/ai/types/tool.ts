import type { ZodType } from 'zod';
import type { AgentPermission } from './agent';
import type {
  PageSchemaSpec,
  PageSectionType,
  PageTemplateId,
} from '../generators/schema-generator';
import type { Locale } from '@/i18n/config';
import type { HomeDefaultModuleId, HomeModuleOrderItem } from '@/config/home-modules';
import type { WebSearchPort } from './search';
import type { AvailableModelInfo, ProviderInfo } from './provider';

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
  'providers:manage',
  'admin:manage',
  'approvals:decide',
  'web:search',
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
  /** Studio page scope: only tools bound to this page may be executed. */
  scopePageId?: string;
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
  locale?: Locale;
  translationGroupId?: string | null;
}

export interface PostDocumentRecord {
  id: string;
  title: string;
  slug: string;
  locale?: Locale;
  translationGroupId?: string | null;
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
    locale?: Locale;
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

export interface MarkdownImportRequest {
  /** Stable source path used as the idempotency key. */
  path: string;
  markdown: string;
  vault?: string;
  assets?: Record<string, string>;
  title?: string;
  slug?: string;
  category?: string;
  tags?: string[];
  actorId: string;
}

export interface MarkdownImportOutcome {
  action: 'created' | 'skipped';
  reason?: 'unchanged' | 'already_imported';
  post?: PostDocumentRecord;
  warnings: { code: string; message: string }[];
}

/**
 * Markdown/Obsidian import pipeline. The implementation lives in the server
 * layer so the AI Core never touches D1 or the editor packages.
 */
export interface ContentImportPort {
  importDocument(input: MarkdownImportRequest): Promise<MarkdownImportOutcome>;
}

export interface PageSchemaSection {
  type: PageSectionType;
  [key: string]: unknown;
}

export interface PageSchemaDocument {
  version: 1;
  title: string;
  description?: string;
  sections: PageSchemaSection[];
  /** Optional per-page placement for the fixed homepage blocks. */
  homeOrder?: HomeModuleOrderItem[];
  /** Optional per-page hidden fixed homepage blocks. */
  homeHidden?: HomeDefaultModuleId[];
}

export interface PageRecord {
  id: string;
  title: string;
  slug: string;
  locale?: Locale;
  translationGroupId?: string | null;
  status: 'draft' | 'published';
  schema: PageSchemaDocument;
  version: number;
  updatedAt: string;
}

export interface PageListSummary {
  id: string;
  title: string;
  slug: string;
  status: 'draft' | 'published';
  locale?: Locale;
  updatedAt: string;
}

export interface PageServicePort {
  getPageSchemaSpec(): Promise<PageSchemaSpec>;
  listPages(limit?: number): Promise<PageListSummary[]>;
  getPage(id: string): Promise<PageRecord | null>;
  savePageDraft(input: {
    id?: string;
    title: string;
    slug?: string;
    locale?: Locale;
    schema: PageSchemaDocument;
    actorId: string;
  }): Promise<PageRecord>;
  createPage(input: {
    title: string;
    slug?: string;
    locale?: Locale;
    template?: PageTemplateId;
    schema?: PageSchemaDocument;
    actorId: string;
  }): Promise<PageRecord>;
  setPageSlug(id: string, slug: string): Promise<PageRecord | null>;
  deletePage(id: string): Promise<boolean>;
  getPagePreview(id: string): Promise<{ pageId: string; previewPath: string; schema: PageSchemaDocument } | null>;
  /** Publish the current page revision. Always called behind a high-risk approval. */
  publishPage(id: string): Promise<PageRecord | null>;
}

export type MediaRecordKind = 'image' | 'video' | 'audio' | 'document';

export interface MediaRecord {
  id: string;
  filename: string;
  originalFilename?: string;
  mimeType: string;
  kind?: MediaRecordKind;
  size: number;
  url: string;
  thumbnailUrl?: string | null;
  altText: string | null;
  description?: string | null;
  category?: string;
  tags?: string[];
  width?: number | null;
  height?: number | null;
  createdAt: string;
  updatedAt?: string;
}

export interface MediaServicePort {
  searchMedia(input: {
    query?: string;
    limit: number;
    kind?: MediaRecordKind;
  }): Promise<MediaRecord[]>;
  getMedia(id: string): Promise<MediaRecord | null>;
  updateMediaMetadata(
    id: string,
    input: {
      filename?: string;
      altText?: string | null;
      description?: string | null;
      category?: string;
      tags?: string[];
    },
  ): Promise<MediaRecord | null>;
  deleteMediaChecked(id: string, options?: { force?: boolean }): Promise<boolean>;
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
  setEnabled(id: string, enabled: boolean): Promise<PluginInfoRecord | null>;
  registerDeclarative(
    manifest: unknown,
    actorId: string,
  ): Promise<{ id: string; manifest: unknown }>;
}

export interface ProviderAdminPort {
  listCatalog(): Promise<{
    providers: ProviderInfo[];
    models: AvailableModelInfo[];
  }>;
  getProviderInfo(id: string): Promise<ProviderInfo | null>;
  upsertProvider(input: unknown): Promise<ProviderInfo>;
  setEnabled(id: string, enabled: boolean): Promise<boolean>;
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
  getCategoryById(id: string): Promise<TaxonomyCategory | null>;
  getTagById(id: string): Promise<TaxonomyTag | null>;
  createCategory(input: {
    name: string;
    slug?: string;
    description?: string | null;
  }): Promise<TaxonomyCategory>;
  createTag(input: { name: string; slug?: string }): Promise<TaxonomyTag>;
  updateCategory(
    id: string,
    input: { name?: string; slug?: string; description?: string | null },
  ): Promise<TaxonomyCategory | null>;
  updateTag(
    id: string,
    input: { name?: string; slug?: string },
  ): Promise<TaxonomyTag | null>;
  deleteCategory(id: string): Promise<boolean>;
  deleteTag(id: string): Promise<boolean>;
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
  /** Markdown/Obsidian import used by the agent's import tool. */
  imports: ContentImportPort;
  pages: PageServicePort;
  media: MediaServicePort;
  site: SiteConfigPort;
  plugins: PluginServicePort;
  providers: ProviderAdminPort;
  taxonomy: TaxonomyServicePort;
  insights: ContentInsightsPort;
  articleGenerator: ArticleGenerationPort;
  pageGenerator: PageGenerationPort;
  /** Optional DeepSeek-backed web search (read-only external reference data). */
  search: WebSearchPort;
}

export type JsonSchema = Record<string, unknown>;
