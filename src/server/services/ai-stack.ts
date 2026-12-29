import { ArticleGenerator } from '@/ai/generators/article-generator';
import { PageGenerator } from '@/ai/generators/page-generator';
import { TranslationGenerator } from '@/ai/generators/translation-generator';
import { createDefaultPromptRegistry } from '@/ai/prompts/system-prompt';
import {
  ConversationContext,
  ContentContext,
} from '@/ai/context';
import type { AgentExecutor } from '@/ai/agent/agent-executor';
import { createAgentExecutor } from '@/ai/agent/agent-factory';
import {
  ToolExecutor,
} from '@/ai/tools/tool-executor';
import { ToolGuard } from '@/ai/tools/tool-guard';
import type { ModelSelection } from '@/ai/types/provider';
import type { ToolServices } from '@/ai/types/tool';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import {
  AgentRunRepository,
} from '../db/agent-run-repository';
import { ApprovalRepository } from '../db/approval-repository';
import { AuditRepository } from '../db/audit-repository';
import { ConversationRepository } from '../db/conversation-repository';
import { ContentImportRepository } from '../db/content-import-repository';
import { GenerationRepository } from '../db/generation-repository';
import { MediaRepository } from '../db/media-repository';
import { PageRepository } from '../db/page-repository';
import { PluginRepository } from '../db/plugin-repository';
import { PostRepository } from '../db/post-repository';
import { ProviderRepository } from '../db/provider-repository';
import { SiteSettingsRepository } from '../db/site-settings-repository';
import { TaxonomyRepository } from '../db/taxonomy-repository';
import {
  ApprovalService,
} from './approval-service';
import { ContentService } from './content-service';
import { ObsidianImportService } from './obsidian-import-service';
import { GenerationService } from './generation-service';
import { MediaService } from './media-service';
import { PageService } from './page-service';
import { PluginService, buildPluginRuntime } from './plugin-service';
import { ProviderService } from './provider-service';
import { globalAgentAbortRegistry } from './abort-registry';
import { RunPersistenceService } from './run-persistence';
import { SiteConfigService } from './site-config-service';
import { ContentInsightsService } from './content-insights-service';
import { TaxonomyService } from './taxonomy-service';
import type { PublicUser } from './auth-service';

export interface BuildAiStackOptions {
  env: Cloudflare.Env;
  user: PublicUser;
  requestId: string;
  selection?: ModelSelection;
  /**
   * Optional per-request tool allowlist. Studio page-scoped Pilot uses this to
   * make tools for other pages, posts or site settings unavailable to the model
   * and to the ToolGuard/Executor, not just to the prompt.
   */
  allowedTools?: readonly string[];
}

/**
 * Per-request dependency graph. Everything is constructed from the Cloudflare
 * bindings and service interfaces; no module-level mutable services exist
 * apart from the in-isolate abort registry.
 */
export async function buildAiStack(options: BuildAiStackOptions) {
  const { env, user, requestId } = options;
  const db = env.DB;
  const audit = new AuditRepository(db);
  const runRepo = new AgentRunRepository(db);
  const conversationRepo = new ConversationRepository(db);
  const providerRepo = new ProviderRepository(db);
  const pluginRepo = new PluginRepository(db);
  const approvalRepo = new ApprovalRepository(db);

  const providerService = new ProviderService(env, providerRepo);
  const gateway = await providerService.createGateway();
  const searchGateway = await providerService.createSearchGateway();
  // Resolve once early so /api/ai/models and the UI can show a clear error
  // before persisting a user message/run.
  const resolved = gateway.resolveModel(options.selection);
  const pluginRuntime = await buildPluginRuntime(pluginRepo);
  const pluginService = new PluginService(pluginRuntime.pluginRegistry, pluginRepo);
  const auditRepo = audit;
  const approvals = new ApprovalService(approvalRepo, auditRepo);
  const documents = getDocumentCodec();
  const content = new ContentService(new PostRepository(db));
  // Same pipeline as POST /api/import/obsidian, exposed to the agent as a tool.
  const imports = new ObsidianImportService(
    content,
    new ContentImportRepository(db),
    documents,
  );
  const pages = new PageService(new PageRepository(db), documents);
  const media = new MediaService(new MediaRepository(db), env);
  const taxonomy = new TaxonomyService(new TaxonomyRepository(db));
  const insights = new ContentInsightsService(
    new PostRepository(db),
    new TaxonomyRepository(db),
    new MediaRepository(db),
  );
  const site = new SiteConfigService(new SiteSettingsRepository(db), approvals, env);
  const generations = new GenerationService(new GenerationRepository(db), content, pages);

  const articleGenerator = new ArticleGenerator({
    gateway,
    codec: documents,
    selection: options.selection,
    drafts: {
      saveGenerationDraft: async (draft) => {
        const saved = await generations.createDraft({
          kind: draft.kind,
          title: draft.title,
          lexicalState: draft.lexicalState,
          litexml: draft.litexml,
          markdown: draft.markdown,
          metadata: draft.metadata,
          createdBy: user.id,
          providerId: resolved.provider.id,
          modelId: resolved.model.id,
        });
        return { id: saved.id };
      },
    },
  });
  const pageGenerator = new PageGenerator({ gateway, selection: options.selection });
  const translationGenerator = new TranslationGenerator({
    gateway,
    codec: documents,
    search: searchGateway,
    selection: options.selection,
  });

  const services: ToolServices = {
    documents,
    content,
    imports,
    pages,
    media,
    taxonomy,
    insights,
    site,
    plugins: pluginService,
    providers: providerService,
    articleGenerator,
    pageGenerator,
    search: searchGateway,
  };
  const { pluginRegistry } = pluginRuntime;
  const toolRegistry = options.allowedTools
    ? pluginRuntime.toolRegistry.filter(options.allowedTools)
    : pluginRuntime.toolRegistry;
  const toolGuard = new ToolGuard({
    registry: toolRegistry,
    approvals,
    pluginGuard: (ctx, toolName) => pluginRegistry.guard(ctx, toolName),
  });
  const toolExecutor = new ToolExecutor({ registry: toolRegistry, guard: toolGuard });
  const prompts = createDefaultPromptRegistry();
  const conversations = new ConversationContext(conversationRepo);
  const contentContext = new ContentContext(content, pages);
  const runPersistence = new RunPersistenceService(runRepo);
  const executor: AgentExecutor = createAgentExecutor({
    gateway,
    selection: options.selection,
    prompts,
    conversations,
    content: contentContext,
    site: async () => await site.getSiteConfig(),
    toolRegistry,
    toolExecutor,
    toolGuard,
    pluginRegistry,
    services,
    persistence: runPersistence,
    abortRegistry: globalAgentAbortRegistry,
  });

  return {
    env,
    user,
    requestId,
    selection: options.selection,
    resolved,
    gateway,
    searchGateway,
    providerService,
    pluginRuntime,
    pluginService,
    approvals,
    documents,
    content,
    pages,
    media,
    site,
    generations,
    articleGenerator,
    pageGenerator,
    translationGenerator,
    services,
    toolRegistry,
    pluginRegistry,
    toolGuard,
    toolExecutor,
    prompts,
    conversations,
    contentContext,
    runRepo,
    runPersistence,
    conversationRepo,
    auditRepo,
    executor,
  };
}

export type AiStack = Awaited<ReturnType<typeof buildAiStack>>;
