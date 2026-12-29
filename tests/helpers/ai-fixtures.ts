import type { ModelClientFactory, ClientStreamRequest } from '@/ai/providers/provider-interface';
import { ModelGateway } from '@/ai/providers/model-gateway';
import type { ProviderConfig, ModelConfig, ResolvedModel } from '@/ai/types/provider';
import { createBuiltinPlugins } from '@/ai/plugins/builtin';
import { PluginRegistry } from '@/ai/plugins/plugin-registry';
import { ToolRegistry } from '@/ai/tools/tool-registry';
import { ToolGuard, type ApprovalPort, type ApprovalCreateInput, type ApprovalVerifyInput } from '@/ai/tools/tool-guard';
import { ToolExecutor } from '@/ai/tools/tool-executor';
import { createDefaultPromptRegistry } from '@/ai/prompts/system-prompt';
import { createPageSchemaSpec } from '@/ai/generators/schema-generator';
import { AgentExecutor, type AgentExecutorDeps } from '@/ai/agent/agent-executor';
import type { RunPersistencePort, AgentRunStatus } from '@/ai/types/agent';
import type {
  ToolServices,
  ContentServicePort,
  PostDocumentRecord,
  PostSummary,
  DocumentCodecPort,
  PageServicePort,
  MediaServicePort,
  SiteConfigPort,
  PluginServicePort,
  TaxonomyServicePort,
  ContentInsightsPort,
  ArticleGenerationPort,
  PageGenerationPort,
  ContentImportPort,
  ProviderAdminPort,
} from '@/ai/types/tool';
import type { WebSearchPort } from '@/ai/types/search';
import type { ModelUsage } from '@/ai/types/provider';

export const TEST_MODEL: ModelConfig = {
  id: 'test-model',
  label: 'Test Model',
  contextWindow: 128_000,
  maxOutputTokens: 4_096,
  defaultTemperature: 0.2,
  capabilities: { streaming: true, tools: true, vision: false },
  enabled: true,
};

export const TEST_PROVIDER: ProviderConfig = {
  id: 'test-provider',
  name: 'Test Provider',
  kind: 'openai-compatible',
  baseUrl: 'https://provider.invalid/v1',
  secretName: 'TEST_API_KEY',
  enabled: true,
  builtin: false,
  models: [TEST_MODEL],
};

export function testGateway(clientFactory: ModelClientFactory, provider = TEST_PROVIDER): ModelGateway {
  return new ModelGateway({
    providers: [provider],
    secrets: { TEST_API_KEY: 'unit-test-secret' },
    defaultTimeoutMs: 5_000,
    clientFactory,
  });
}

export function testResolved(provider = TEST_PROVIDER, model = TEST_MODEL): ResolvedModel {
  return {
    provider: {
      id: provider.id,
      name: provider.name,
      kind: provider.kind,
      baseUrl: provider.baseUrl,
    },
    model,
    apiKey: 'unit-test-secret',
  };
}

/** Scripted client used only in tests to drive real pi-agent-core loops. */
export function scriptedClientFactory(
  handler: (request: ClientStreamRequest, callIndex: number) => AsyncIterable<any>,
): ModelClientFactory {
  let calls = 0;
  const client = {
    stream: (request: ClientStreamRequest) => {
      calls += 1;
      return handler(request, calls);
    },
  };
  return () => client;
}

export async function* textResponse(
  text: string,
  usage: ModelUsage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, totalTokens: 15 },
) {
  yield { type: 'text_delta', text } as const;
  yield { type: 'usage', usage } as const;
  yield { type: 'finish', finishReason: 'stop' } as const;
  yield { type: 'done' } as const;
}

export async function* toolCallResponse(
  name: string,
  args: unknown,
  options: { id?: string; leaderText?: string; usage?: ModelUsage } = {},
) {
  const id = options.id ?? 'call_1';
  const rawArgs = JSON.stringify(args);
  if (options.leaderText) yield { type: 'text_delta', text: options.leaderText } as const;
  yield {
    type: 'tool_call_delta',
    index: 0,
    id,
    name,
    argumentsDelta: rawArgs.slice(0, Math.max(1, Math.floor(rawArgs.length / 2))),
  } as const;
  yield {
    type: 'tool_call_delta',
    index: 0,
    argumentsDelta: rawArgs.slice(Math.max(1, Math.floor(rawArgs.length / 2))),
  } as const;
  yield {
    type: 'usage',
    usage: options.usage ?? { inputTokens: 12, outputTokens: 6, cacheReadTokens: 0, totalTokens: 18 },
  } as const;
  yield { type: 'finish', finishReason: 'tool_calls' } as const;
  yield { type: 'done' } as const;
}

export function makePost(overrides: Partial<PostDocumentRecord> = {}): PostDocumentRecord {
  return {
    id: 'post-1',
    title: 'Hello Lumia',
    slug: 'hello-lumia',
    status: 'draft',
    lexicalState: { root: { type: 'root', children: [] } },
    litexml: '<doc><p>Hello Lumia</p></doc>',
    markdown: 'Hello Lumia',
    metadata: { excerpt: 'A test post' },
    version: 1,
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

export function createFakeContentService(initial: PostDocumentRecord[] = []): ContentServicePort & {
  posts: Map<string, PostDocumentRecord>;
  calls: string[];
} {
  const posts = new Map(initial.map((post) => [post.id, { ...post }]));
  const calls: string[] = [];
  let next = posts.size + 1;
  return {
    posts,
    calls,
    async searchPosts({ query, status, limit }): Promise<PostSummary[]> {
      calls.push('searchPosts');
      return [...posts.values()]
        .filter((post) => !status || post.status === status)
        .filter(
          (post) =>
            !query ||
            post.title.toLowerCase().includes(query.toLowerCase()) ||
            (post.markdown ?? '').toLowerCase().includes(query.toLowerCase()),
        )
        .slice(0, limit)
        .map((post) => ({
          id: post.id,
          title: post.title,
          slug: post.slug,
          status: post.status,
          excerpt: typeof post.metadata.excerpt === 'string' ? post.metadata.excerpt : null,
          updatedAt: post.updatedAt,
          publishedAt: null,
        }));
    },
    async getPost(id) {
      calls.push('getPost');
      const post = posts.get(id);
      return post ? { ...post } : null;
    },
    async createPostDraft({ title, document, metadata }): Promise<PostDocumentRecord> {
      calls.push('createPostDraft');
      const id = `post-${next++}`;
      const post: PostDocumentRecord = {
        id,
        title,
        slug: id,
        status: 'draft',
        lexicalState: document.lexicalState,
        litexml: document.litexml,
        markdown: document.markdown,
        metadata,
        version: 1,
        updatedAt: new Date().toISOString(),
      };
      posts.set(id, post);
      return { ...post };
    },
    async updatePostDraft({ id, title, document, metadata }) {
      calls.push('updatePostDraft');
      const existing = posts.get(id);
      if (!existing) return null;
      const updated: PostDocumentRecord = {
        ...existing,
        ...(title !== undefined ? { title } : {}),
        ...(document
          ? {
              lexicalState: document.lexicalState,
              litexml: document.litexml,
              markdown: document.markdown,
            }
          : {}),
        ...(metadata !== undefined ? { metadata } : {}),
        version: existing.version + 1,
        updatedAt: new Date().toISOString(),
      };
      posts.set(id, updated);
      return { ...updated };
    },
    async publishPost(id) {
      calls.push('publishPost');
      const existing = posts.get(id);
      if (!existing) return null;
      const published = { ...existing, status: 'published' as const };
      posts.set(id, published);
      return { ...published };
    },
    async deletePost(id) {
      calls.push('deletePost');
      return posts.delete(id);
    },
  };
}

export function createFakeServices(overrides: Partial<ToolServices> = {}): ToolServices & {
  content: ReturnType<typeof createFakeContentService>;
  siteApplyCalls: Array<{ patch: Record<string, unknown>; approvalId: string }>;
} {
  const content = createFakeContentService([makePost()]);
  const siteApplyCalls: Array<{ patch: Record<string, unknown>; approvalId: string }> = [];
  let siteConfig: Record<string, unknown> = {
    siteName: 'Lumiaki',
    description: 'A test blog',
  };

  const documents: DocumentCodecPort = {
    async litexmlToLexical() {
      return { root: { type: 'root', children: [] } };
    },
    async lexicalToLitexml() {
      return '<doc><p>Hello Lumia</p></doc>';
    },
    async lexicalToMarkdown() {
      return 'Hello Lumia';
    },
    async validateLitexml(xml) {
      if (!xml.includes('<doc')) throw new Error('Invalid LiteXML');
    },
  };
  const imports: ContentImportPort = {
    async importDocument(input) {
      const post = await content.createPostDraft({
        title: input.title ?? 'Imported draft',
        document: {
          lexicalState: { root: { type: 'root', children: [] } },
          litexml: '<doc><p>Imported</p></doc>',
          markdown: input.markdown,
        },
        metadata: {},
        actorId: input.actorId,
      });
      return { action: 'created', post, warnings: [] };
    },
  };
  const pages: PageServicePort = {
    async getPageSchemaSpec() {
      return createPageSchemaSpec();
    },
    async listPages() {
      return [];
    },
    async getPage() {
      return null;
    },
    async createPage() {
      throw new Error('not implemented in this fixture');
    },
    async savePageDraft() {
      throw new Error('not implemented in this fixture');
    },
    async setPageSlug() {
      return null;
    },
    async deletePage() {
      return false;
    },
    async getPagePreview() {
      return null;
    },
    async publishPage() {
      return null;
    },
  };
  const media: MediaServicePort = {
    async searchMedia() {
      return [];
    },
    async getMedia() {
      return null;
    },
    async updateMediaMetadata() {
      return null;
    },
    async deleteMediaChecked() {
      return false;
    },
  };
  const site: SiteConfigPort = {
    async getSiteConfig() {
      return { ...siteConfig };
    },
    async applySiteConfig({ patch, approvalId }) {
      siteApplyCalls.push({ patch, approvalId });
      siteConfig = { ...siteConfig, ...patch };
      return { config: { ...siteConfig } };
    },
  };
  const plugins: PluginServicePort = {
    async listPlugins() {
      return [];
    },
    async getPlugin() {
      return null;
    },
    async setEnabled() {
      return null;
    },
    async registerDeclarative() {
      throw new Error('not implemented in this fixture');
    },
  };
  const taxonomy: TaxonomyServicePort = {
    async listCategories() {
      return [];
    },
    async listTags() {
      return [];
    },
    async getCategoryById() {
      return null;
    },
    async getTagById() {
      return null;
    },
    async createCategory({ name, slug, description }) {
      return {
        id: `category-${name}`,
        name,
        slug: slug ?? name.toLowerCase().replace(/\s+/g, '-'),
        description: description ?? null,
        postCount: 0,
      };
    },
    async createTag({ name, slug }) {
      return {
        id: `tag-${name}`,
        name,
        slug: slug ?? name.toLowerCase().replace(/\s+/g, '-'),
        postCount: 0,
      };
    },
    async updateCategory() {
      return null;
    },
    async updateTag() {
      return null;
    },
    async deleteCategory() {
      return false;
    },
    async deleteTag() {
      return false;
    },
  };
  const providers: ProviderAdminPort = overrides.providers ?? {
    async listCatalog() {
      return { providers: [], models: [] };
    },
    async getProviderInfo() {
      return null;
    },
    async upsertProvider() {
      throw new Error('not implemented in this fixture');
    },
    async setEnabled() {
      return false;
    },
  };
  const insights: ContentInsightsPort = {
    async getBlogOverview({ days }) {
      return {
        generatedAt: new Date().toISOString(),
        windowDays: days,
        posts: { total: 1, published: 0, draft: 1, publishedInWindow: 0, recentPublished: [] },
        taxonomy: { categories: 0, tags: 0 },
        media: { total: 0 },
        comments: { available: false, reason: 'comments unavailable in fixture' },
      };
    },
  };
  const articleGenerator: ArticleGenerationPort = {
    async generate() {
      throw new Error('article generator not implemented in this fixture');
    },
  };
  const pageGenerator: PageGenerationPort = {
    async generate() {
      throw new Error('page generator not implemented in this fixture');
    },
  };
  const search: WebSearchPort = overrides.search ?? {
    getAvailability() {
      return { available: false, reason: 'not configured in fixture' };
    },
    async search() {
      throw new Error('web search not implemented in this fixture');
    },
  };
  return {
    ...overrides,
    documents,
    content,
    imports,
    pages,
    media,
    site,
    plugins,
    providers,
    taxonomy,
    insights,
    articleGenerator,
    pageGenerator,
    search,
    siteApplyCalls,
  };
}

export class FakeApprovalPort implements ApprovalPort {
  readonly records = new Map<
    string,
    ApprovalCreateInput & { id: string; status: 'pending' | 'approved' | 'rejected'; used?: boolean }
  >();
  private next = 0;

  async createApproval(input: ApprovalCreateInput) {
    const id = `approval-${++this.next}`;
    this.records.set(id, { ...input, id, status: 'pending' });
    return { id };
  }

  async verifyApproval(input: ApprovalVerifyInput): Promise<boolean> {
    const record = this.records.get(input.approvalId);
    if (!record || record.status !== 'approved' || record.used) return false;
    if (record.userId !== input.userId) return false;
    if (record.toolName !== input.toolName) return false;
    if (record.argsHash !== input.argsHash) return false;
    if (
      input.conversationId &&
      record.conversationId &&
      record.conversationId !== input.conversationId
    ) {
      return false;
    }
    return true;
  }

  async consumeApproval(approvalId: string): Promise<boolean> {
    const record = this.records.get(approvalId);
    if (!record || record.status !== 'approved' || record.used) return false;
    record.used = true;
    return true;
  }

  approve(id: string): void {
    const record = this.records.get(id);
    if (!record) throw new Error('approval not found');
    record.status = 'approved';
  }
}

export function createFakePersistence(): RunPersistencePort & {
  finishes: Array<{
    runId: string;
    status: AgentRunStatus;
    toolCalls: number;
    turns: number;
    approvalId?: string;
    errorMessage?: string;
  }>;
  toolStarts: number;
  toolEnds: number;
  abortRequested: Set<string>;
} {
  const finishes: any[] = [];
  const abortRequested = new Set<string>();
  const persistence = {
    finishes,
    toolStarts: 0,
    toolEnds: 0,
    abortRequested,
    async markRunning() {},
    async finishRun(input: any) {
      finishes.push(input);
    },
    async isAbortRequested(runId: string) {
      return abortRequested.has(runId);
    },
    async recordToolCall() {
      persistence.toolStarts += 1;
    },
    async finishToolCall() {
      persistence.toolEnds += 1;
    },
  };
  return persistence;
}

export async function createTestStack(
  options: {
    clientFactory: ModelClientFactory;
    services?: ReturnType<typeof createFakeServices>;
    approvals?: ApprovalPort;
    persistence?: ReturnType<typeof createFakePersistence>;
    extraDeps?: Partial<AgentExecutorDeps>;
  },
): Promise<{
  executor: AgentExecutor;
  toolRegistry: ToolRegistry;
  pluginRegistry: PluginRegistry;
  services: ReturnType<typeof createFakeServices>;
  approvals?: ApprovalPort;
  persistence: ReturnType<typeof createFakePersistence>;
}> {
  const toolRegistry = new ToolRegistry();
  const pluginRegistry = new PluginRegistry({ toolRegistry });
  for (const plugin of createBuiltinPlugins()) {
    await pluginRegistry.register(plugin, { enabled: true });
  }
  const guard = new ToolGuard({
    registry: toolRegistry,
    ...(options.approvals ? { approvals: options.approvals } : {}),
    pluginGuard: (ctx, toolName) => pluginRegistry.guard(ctx, toolName),
  });
  const toolExecutor = new ToolExecutor({ registry: toolRegistry, guard });
  const services = options.services ?? createFakeServices();
  const persistence = options.persistence ?? createFakePersistence();
  const gateway = testGateway(options.clientFactory);
  const executor = new AgentExecutor({
    gateway,
    prompts: createDefaultPromptRegistry(),
    toolRegistry,
    toolExecutor,
    toolGuard: guard,
    pluginRegistry,
    services,
    persistence,
    ...options.extraDeps,
  });
  return {
    executor,
    toolRegistry,
    pluginRegistry,
    services,
    ...(options.approvals ? { approvals: options.approvals } : {}),
    persistence,
  };
}
