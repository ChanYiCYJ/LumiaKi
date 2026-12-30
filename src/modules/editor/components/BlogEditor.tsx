import {
  createAgentStore,
  createProvider,
  createProxyTransport,
} from '@haklex/rich-agent-core';
import type { AgentStore, CapturedSelection } from '@haklex/rich-agent-core';
import {
  AGENT_PIN_SELECTION_COMMAND,
  AgentDiffEditNode,
  AgentAskAIAction,
  AgentMessagesEngine,
  AgentPanelPlugin,
  AgentSelectionPinPlugin,
  DiffReviewOverlayPlugin,
  defaultAgentSystemMessage,
  projectAgentDiffNodesToFactualState,
  useAgentLoop,
} from '@haklex/rich-ext-ai-agent';
import { EditorSurfacePlugins } from '@haklex/rich-editor';
import { EmbedPlugin } from '@haklex/rich-ext-embed';
import { BlockHandlePlugin } from '@haklex/rich-plugin-block-handle';
import { FloatingToolbarPlugin } from '@haklex/rich-plugin-floating-toolbar';
import { ImageEditModalPlugin } from '@haklex/rich-plugin-image-editor';
import { FloatingLinkEditorPlugin } from '@haklex/rich-plugin-link-edit';
import { LiteXmlPastePlugin } from '@haklex/rich-plugin-litexml-paste';
import { MentionMenuPlugin } from '@haklex/rich-plugin-mention';
import {
  TableCellResizerPlugin,
  TableRowColumnHandlesPlugin,
} from '@haklex/rich-plugin-table';
import type { LexicalEditor, SerializedEditorState } from 'lexical';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ApiClientError } from '@/lib/sse-client';
import { prepareClientMedia, uploadMediaAsset } from '@/lib/media-client';
import { useResolvedTheme } from '@/lib/use-resolved-theme';
import AdminThemeToggle from '@/components/admin/AdminThemeToggle';
import { BlogHaklexEditor } from '../adapters/haklex-editor-adapter';
import {
  createEmptyEditorState,
  EDITOR_CONTENT_VARIANT,
  EDITOR_MODEL_PROVIDER_TYPE,
  isSerializedEditorState,
} from '../schema/editor-config';
import {
  encodeEditorModelRef,
} from '../services/editor-ai-service';
import {
  convertPostToPageDraft,
  publishPostDraft,
  savePostDraft,
} from '../services/editor-document-service';
import type {
  EditorAvailableModel,
  EditorMetadataForm,
  EditorPostData,
  EditorAiContextValue,
  EditorRailTab,
  EditorSelectedModel,
} from '../types';
import {
  buildArticleAiContext,
  buildArticleSystemPrompt,
  countPendingReviewBatches,
  type ArticleAiContext,
  type ArticleStarterPrompt,
} from '../ai/article-ai-context';
import { EditorAcceptanceSaver } from './EditorAcceptanceSaver';
import { EditorAiContext } from './EditorAiContext';
import { EditorAiDock } from './EditorAiDock';
import { EditorToolbar } from './EditorToolbar';
import { EditorSlashMenu } from './EditorSlashMenu';
import { EditorSettingsPanel } from './EditorSettingsPanel';
import { ToolbarAiRewriteButton } from './ToolbarAiRewriteButton';
import { AdminIcon } from '@/components/admin/AdminIcon';
import { DEFAULT_LOCALE, LOCALE_META } from '@/i18n/config';
import type { WebSearchAvailability } from '@/ai/types/search';

interface BlogEditorProps {
  post: EditorPostData;
  models: EditorAvailableModel[];
  csrfToken: string;
  canPublish: boolean;
  canWrite?: boolean;
  backHref?: string;
  backLabel?: string;
  searchAvailability?: WebSearchAvailability;
  /** True when the site-level Gitalk configuration is complete and enabled. */
  commentsAvailable?: boolean;
  /** False when multilingual output is disabled in admin Settings. */
  multilingualEnabled?: boolean;
  /** Conversion creates a Studio page draft, so only Studio-capable admins get it. */
  canConvertToPage?: boolean;
  /** Lets the Studio overlay open the new page without a full reload. */
  onConvertedToPage?: (pageId: string) => void | Promise<void>;
}

type AgentLoop = ReturnType<typeof useAgentLoop>;

const EDITOR_RAIL_STORAGE_KEY = 'lumia-editor-rail';
const EDITOR_RAIL_TAB_STORAGE_KEY = 'lumia-editor-rail-tab';
const EDITOR_RAIL_TABS: ReadonlyArray<{ id: EditorRailTab; label: string }> = [
  { id: 'article', label: '文章' },
  { id: 'translation', label: '翻译' },
  { id: 'pilot', label: 'Pilot' },
];

function initialRailOpen(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const stored = window.localStorage.getItem(EDITOR_RAIL_STORAGE_KEY);
    if (stored === 'collapsed') return false;
    if (stored === 'expanded') return true;
  } catch {
    // Storage can be unavailable; fall back to the viewport default.
  }
  return !window.matchMedia('(max-width: 900px)').matches;
}

function initialRailTab(): EditorRailTab {
  if (typeof window === 'undefined') return 'article';
  try {
    const stored = window.sessionStorage.getItem(EDITOR_RAIL_TAB_STORAGE_KEY);
    if (stored === 'article' || stored === 'translation' || stored === 'pilot') {
      return stored;
    }
  } catch {
    // Session storage is optional; fall back to the article settings tab.
  }
  return 'article';
}

function rememberRailOpen(open: boolean): void {
  try {
    window.localStorage.setItem(EDITOR_RAIL_STORAGE_KEY, open ? 'expanded' : 'collapsed');
  } catch {
    // The toggle still works for this session without persistence.
  }
}

function initialMetadata(post: EditorPostData): EditorMetadataForm {
  const metadata = post.metadata ?? {};
  return {
    excerpt: typeof metadata.excerpt === 'string' ? metadata.excerpt : '',
    category: post.taxonomy?.category?.name ?? '',
    tagsText: (post.taxonomy?.tags ?? []).map((tag) => tag.name).join(', '),
    coverImage: typeof metadata.coverImage === 'string' ? metadata.coverImage : '',
    coverAlt: typeof metadata.coverAlt === 'string' ? metadata.coverAlt : '',
    featured: metadata.featured === true,
    // Legacy posts keep showing comments once Gitalk is configured.
    commentsEnabled: metadata.commentsEnabled !== false,
  };
}

function metadataPayload(metadata: EditorMetadataForm): Record<string, unknown> {
  const tags = [
    ...new Set(
      metadata.tagsText
        .split(/[,，\n]/)
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ].slice(0, 20);
  return {
    excerpt: metadata.excerpt.trim(),
    coverImage: metadata.coverImage.trim(),
    coverAlt: metadata.coverAlt.trim(),
    featured: metadata.featured,
    commentsEnabled: metadata.commentsEnabled,
    category: metadata.category.trim() || null,
    tags,
  };
}

function errorMessageOf(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error) return error.message;
  return '操作失败，请稍后重试';
}

function factualState(state: SerializedEditorState): SerializedEditorState {
  return projectAgentDiffNodesToFactualState(state);
}

class ArticleMessagesEngine extends AgentMessagesEngine {
  private readonly readContext: (selection: CapturedSelection | null) => ArticleAiContext;

  constructor(readContext: (selection: CapturedSelection | null) => ArticleAiContext) {
    super();
    this.readContext = readContext;
  }

  processWithEditor(
    params: Parameters<AgentMessagesEngine['processWithEditor']>[0],
  ): ReturnType<AgentMessagesEngine['processWithEditor']> {
    const context = this.readContext(params.selection ?? null);
    const engine = new AgentMessagesEngine({
      systemMessages: [
        defaultAgentSystemMessage,
        { role: 'system', content: buildArticleSystemPrompt(context) },
      ],
    });
    return engine.processWithEditor({
      ...params,
      title: params.title ?? context.title,
    });
  }
}

function AgentLoopBridge({
  provider,
  store,
  loopRef,
  messageEngine,
}: {
  provider: NonNullable<ReturnType<typeof createProvider>>;
  store: AgentStore;
  loopRef: { current: AgentLoop | null };
  messageEngine: AgentMessagesEngine;
}) {
  const loop = useAgentLoop({ provider, store, messageEngine });
  useLayoutEffect(() => {
    loopRef.current = loop;
    return () => {
      if (loopRef.current === loop) loopRef.current = null;
    };
  }, [loop, loopRef]);
  return null;
}

/**
 * Lumiaki's unified Haklex editor workspace.
 *
 * Persistence and AI changes flow through EditorDocumentService / editor AI
 * endpoints. The browser never gets provider secrets, and AI edits are always
 * staged as Haklex Diff Review nodes until the user accepts them.
 */
export default function BlogEditor({
  post,
  models,
  csrfToken,
  canPublish,
  canWrite = true,
  backHref = '/admin/posts',
  backLabel = '文章列表',
  searchAvailability,
  commentsAvailable = false,
  multilingualEnabled = true,
  canConvertToPage = false,
  onConvertedToPage,
}: BlogEditorProps) {
  const initialValue = useMemo<SerializedEditorState>(
    () => (isSerializedEditorState(post.lexicalState) ? post.lexicalState : createEmptyEditorState()),
    [post.lexicalState],
  );
  const editorTheme = useResolvedTheme();
  const [store] = useState<AgentStore>(() => createAgentStore());
  const [title, setTitle] = useState(post.title);
  const titleRef = useRef(post.title);
  const [metadata, setMetadata] = useState<EditorMetadataForm>(() => initialMetadata(post));
  const metadataRef = useRef(metadata);

  const [postStatus, setPostStatus] = useState(post.status);
  const [publishedAt, setPublishedAt] = useState<string | null>(post.publishedAt ?? null);
  const postLocale = post.locale ?? DEFAULT_LOCALE;
  const editorLanguage = LOCALE_META[postLocale].htmlLang;
  const [savedVersion, setSavedVersion] = useState(post.version);
  const [hasUnpublishedChanges, setHasUnpublishedChanges] = useState(post.hasUnpublishedChanges);
  const [manualBusy, setManualBusy] = useState(false);
  const [converting, setConverting] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [agentStatus, setAgentStatus] = useState(() => store.getState().status);
  const [dirty, setDirty] = useState(false);
  const [contextRevision, setContextRevision] = useState(0);
  const [railOpen, setRailOpen] = useState<boolean>(initialRailOpen);
  const [railTab, setRailTab] = useState<EditorRailTab>(() => {
    const initial = initialRailTab();
    return !multilingualEnabled && initial === 'translation' ? 'article' : initial;
  });
  const railTabs = multilingualEnabled
    ? EDITOR_RAIL_TABS
    : EDITOR_RAIL_TABS.filter((tab) => tab.id !== 'translation');
  const aiOpen = railOpen && railTab === 'pilot';

  const editorRef = useRef<LexicalEditor | null>(null);
  const railSettingsRef = useRef<HTMLDivElement | null>(null);
  const latestRawStateRef = useRef<SerializedEditorState>(initialValue);
  const lastSavedSignatureRef = useRef(JSON.stringify(factualState(initialValue)));
  const initialContentBaselineRef = useRef(false);
  const editRevisionRef = useRef(0);
  const saveChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const loopRef = useRef<AgentLoop | null>(null);
  const mountedRef = useRef(true);
  const aiOpenRef = useRef(false);
  const liveArticleUiRef = useRef({
    status: post.status,
    version: post.version,
    hasUnpublishedChanges: Boolean(post.hasUnpublishedChanges),
    dirty: false,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    aiOpenRef.current = aiOpen;
  }, [aiOpen]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(EDITOR_RAIL_TAB_STORAGE_KEY, railTab);
    } catch {
      // Session storage is optional; the active tab still works in this session.
    }
  }, [railTab]);

  const selectRailTab = useCallback((tab: EditorRailTab) => {
    setRailTab(tab);
    if (tab !== 'pilot') {
      railSettingsRef.current?.scrollTo({ top: 0 });
    }
  }, []);

  const openPilot = useCallback(() => {
    setRailOpen(true);
    rememberRailOpen(true);
    selectRailTab('pilot');
  }, [selectRailTab]);

  useEffect(() => {
    liveArticleUiRef.current = {
      status: postStatus,
      version: savedVersion,
      hasUnpublishedChanges,
      dirty,
    };
  }, [dirty, hasUnpublishedChanges, postStatus, savedVersion]);

  useEffect(() => {
    const unsubscribe = store.subscribe((state) => {
      setAgentStatus(state.status);
    });
    return unsubscribe;
  }, [store]);

  const availableModels = useMemo(() => models.filter((model) => model.available), [models]);

  const [selectedModel, setSelectedModel] = useState<EditorSelectedModel | null>(() => {
    const first = availableModels[0];
    return first
      ? {
          providerId: first.providerId,
          modelId: first.modelId,
          providerType: EDITOR_MODEL_PROVIDER_TYPE,
        }
      : null;
  });

  const provider = useMemo(() => {
    if (!selectedModel) return null;
    const transport = createProxyTransport({
      endpoint: '/api/editor/ai/agent',
      headers: { 'X-CSRF-Token': csrfToken },
    });
    return createProvider({
      model: encodeEditorModelRef({
        providerId: selectedModel.providerId,
        modelId: selectedModel.modelId,
      }),
      providerType: selectedModel.providerType,
      transport,
    });
  }, [csrfToken, selectedModel]);

  const isRunning = agentStatus !== 'idle' && agentStatus !== 'done';

  const readLiveArticleContext = useCallback(
    (selection: CapturedSelection | null): ArticleAiContext => {
      const ui = liveArticleUiRef.current;
      return buildArticleAiContext({
        title: titleRef.current,
        slug: post.slug,
        status: ui.status,
        version: ui.version,
        hasUnpublishedChanges: ui.hasUnpublishedChanges,
        dirty: ui.dirty,
        metadata: metadataRef.current,
        lexicalState: latestRawStateRef.current,
        selection,
      });
    },
    [post.slug],
  );

  const messageEngine = useMemo(
    () => new ArticleMessagesEngine(readLiveArticleContext),
    [readLiveArticleContext],
  );

  const articleContext = useMemo(
    () =>
      buildArticleAiContext({
        title,
        slug: post.slug,
        status: postStatus,
        version: savedVersion,
        hasUnpublishedChanges,
        dirty,
        metadata,
        lexicalState: latestRawStateRef.current,
        selection: null,
      }),
    // contextRevision keeps the context strip in sync while typing with the dock open.
    [aiOpen, contextRevision, dirty, hasUnpublishedChanges, metadata, post.slug, postStatus, savedVersion, title],
  );

  const persistDraft = useCallback(
    (rawState: SerializedEditorState): Promise<SerializedEditorState> => {
      const factual = factualState(rawState);
      const titleValue = titleRef.current.trim();
      if (!titleValue) {
        const error = new Error('文章标题不能为空');
        if (mountedRef.current) setSaveError(error.message);
        return Promise.reject(error);
      }
      const payloadMetadata = metadataPayload(metadataRef.current);
      const saveRevision = editRevisionRef.current;
      const task = saveChainRef.current
        .catch(() => undefined)
        .then(async () => {
          try {
            const saved = await savePostDraft(
              post.id,
              {
                title: titleValue,
                lexicalState: factual,
                metadata: payloadMetadata,
              },
              csrfToken,
            );
            if (mountedRef.current) {
              lastSavedSignatureRef.current = JSON.stringify(factual);
              if (editRevisionRef.current === saveRevision) setDirty(false);
              setSavedVersion(saved.version);
              setPostStatus(saved.status);
              if (saved.publishedAt !== undefined) setPublishedAt(saved.publishedAt ?? null);
              setHasUnpublishedChanges(Boolean(saved.hasUnpublishedChanges));
              setSaveError(null);
            }
            return factual;
          } catch (error) {
            if (mountedRef.current) setSaveError(errorMessageOf(error));
            throw error;
          }
        });
      saveChainRef.current = task.catch(() => undefined);
      return task;
    },
    [csrfToken, post.id],
  );

  const handleSave = useCallback(async () => {
    setManualBusy(true);
    setSaveError(null);
    try {
      await persistDraft(latestRawStateRef.current);
    } catch {
      // saveError is set by persistDraft
    } finally {
      if (mountedRef.current) setManualBusy(false);
    }
  }, [persistDraft]);

  const handlePublish = useCallback(async () => {
    setManualBusy(true);
    setSaveError(null);
    try {
      await persistDraft(latestRawStateRef.current);
      const published = await publishPostDraft(post.id, csrfToken);
      if (mountedRef.current) {
        setSavedVersion(published.version);
        setPostStatus(published.status);
        setPublishedAt(published.publishedAt ?? null);
        setHasUnpublishedChanges(false);
      }
    } catch (error) {
      if (mountedRef.current) setSaveError(errorMessageOf(error));
    } finally {
      if (mountedRef.current) setManualBusy(false);
    }
  }, [csrfToken, persistDraft, post.id]);

  const handleConvertToPage = useCallback(async () => {
    if (!canConvertToPage || converting) return;
    setConverting(true);
    setSaveError(null);
    try {
      // The conversion endpoint reads the saved revision, so persist first.
      await persistDraft(latestRawStateRef.current);
      const result = await convertPostToPageDraft(post.id, csrfToken);
      if (!mountedRef.current) return;
      if (onConvertedToPage) await onConvertedToPage(result.page.id);
      else window.location.assign(result.studioPath);
    } catch (error) {
      if (mountedRef.current) setSaveError(errorMessageOf(error));
    } finally {
      if (mountedRef.current) setConverting(false);
    }
  }, [canConvertToPage, converting, csrfToken, onConvertedToPage, persistDraft, post.id]);

  const handleEditorChange = useCallback((value: SerializedEditorState) => {
    latestRawStateRef.current = value;
    const signature = JSON.stringify(factualState(value));
    // Lexical normalizes the stored document during hydration and emits one or
    // two change events. Adopt that normalized state as the baseline instead of
    // presenting a brand-new document as having unsaved user edits.
    if (!initialContentBaselineRef.current) {
      initialContentBaselineRef.current = true;
      lastSavedSignatureRef.current = signature;
      return;
    }
    if (signature !== lastSavedSignatureRef.current) {
      editRevisionRef.current += 1;
      setDirty(true);
      if (aiOpenRef.current) setContextRevision((value) => value + 1);
    }
  }, []);

  const runAgent = useCallback(
    async (message: string) => {
      const loop = loopRef.current;
      if (!loop) {
        store.getState().setStatus('idle');
        store.getState().addBubble({
          type: 'error',
          message: 'AI 模型尚未配置，请先配置一个可用的 Provider。',
        });
        return;
      }
      try {
        await loop.run(message);
        // Haklex's browser executor currently hard-caps a single run at 20
        // model turns with no public option. A run that ends immediately after
        // a completed tool group hit that cap (a finished answer always ends
        // with an assistant bubble). Resume with the existing document and
        // message history, up to two extra segments, so long article edits do
        // not silently stop at turn 20. Writes still require Diff Review.
        for (let segment = 0; segment < 2; segment += 1) {
          const bubbles = store.getState().bubbles;
          const last = bubbles[bubbles.length - 1];
          if (last?.type !== 'tool_call_group') break;
          await loop.run(
            '请从上次中断处继续当前任务，利用已完成的工具结果推进；不要重复已经完成的步骤。信息足够时直接给出最终结论，或提交修改供审核。',
          );
        }
      } catch (error) {
        if ((error as Error)?.name !== 'AbortError') {
          store.getState().setStatus('idle');
          store.getState().addBubble({
            type: 'error',
            message: errorMessageOf(error),
          });
        }
      }
    },
    [store],
  );

  const handleSend = useCallback(
    async (message: string) => {
      const content = message.trim();
      if (!content || !provider) return;
      const snapshot = store.getState();
      if (snapshot.status !== 'idle' && snapshot.status !== 'done') return;
      const selection = snapshot.pinnedSelection ?? snapshot.liveSelection ?? null;
      openPilot();
      store.getState().addBubble({
        type: 'user',
        content,
        ...(selection ? { selection } : {}),
      });
      await runAgent(content);
    },
    [openPilot, provider, runAgent, store],
  );

  const runQuickPrompt = useCallback(
    async (prompt: string) => {
      if (!provider) return;
      await handleSend(prompt);
    },
    [handleSend, provider],
  );

  const handleStarterPrompt = useCallback(
    (starter: ArticleStarterPrompt) => {
      if (!provider) return;
      const status = store.getState().status;
      if (status !== 'idle' && status !== 'done') return;
      openPilot();
      if (starter.requiresSelection) {
        editorRef.current?.dispatchCommand(AGENT_PIN_SELECTION_COMMAND, undefined);
      }
      void handleSend(starter.prompt);
    },
    [handleSend, openPilot, provider, store],
  );

  const handleAbort = useCallback(() => {
    loopRef.current?.abort();
    store.getState().setStatus('idle');
  }, [store]);

  const handleRetry = useCallback(() => {
    const status = store.getState().status;
    if (status !== 'idle' && status !== 'done') return;
    const bubbles = store.getState().bubbles;
    const lastUser = [...bubbles].reverse().find((bubble) => bubble.type === 'user');
    if (!lastUser || lastUser.type !== 'user') return;
    openPilot();
    if (lastUser.selection) {
      store.getState().pinSelection(lastUser.selection);
    }
    void runAgent(lastUser.content);
  }, [openPilot, runAgent, store]);

  const handleNewConversation = useCallback(() => {
    const state = store.getState();
    if (state.status !== 'idle' && state.status !== 'done') return;
    if (countPendingReviewBatches(state.reviewState) > 0) return;
    store.setState({ bubbles: [], status: 'idle', pinnedSelection: null });
  }, [store]);

  const handleAcceptBatch = useCallback(
    (batchId: string) => {
      store.getState().acceptReviewBatch(batchId);
    },
    [store],
  );

  const handleRejectBatch = useCallback(
    (batchId: string) => {
      store.getState().rejectReviewBatch(batchId);
    },
    [store],
  );

  const handleSelectModel = useCallback(
    (model: EditorSelectedModel) => {
      if (isRunning) return;
      setSelectedModel(model);
    },
    [isRunning],
  );

  const handleAutoPersist = useCallback(
    async (rawState: SerializedEditorState) => {
      await persistDraft(rawState);
    },
    [persistDraft],
  );

  const aiContextValue = useMemo<EditorAiContextValue>(
    () => ({
      providerAvailable: Boolean(provider),
      isRunning,
      runQuickPrompt,
    }),
    [isRunning, provider, runQuickPrompt],
  );

  const uploadMedia = useCallback(
    async (file: File): Promise<{ src: string; altText?: string }> => {
      try {
        const prepared = await prepareClientMedia(file);
        const { media } = await uploadMediaAsset(file, {
          csrfToken,
          altText: file.name,
          ...(prepared.thumbnail ? { thumbnail: prepared.thumbnail } : {}),
          ...(prepared.width && prepared.height
            ? { width: prepared.width, height: prepared.height }
            : {}),
        });
        return { src: media.url, altText: media.altText ?? file.name };
      } catch (caught) {
        throw new Error(
          caught instanceof ApiClientError ? caught.message : '媒体上传失败，请稍后重试',
        );
      }
    },
    [csrfToken],
  );

  const updateMetadata = useCallback(
    <K extends keyof EditorMetadataForm>(key: K, value: EditorMetadataForm[K]) => {
      editRevisionRef.current += 1;
      setDirty(true);
      setMetadata((current) => {
        const next = { ...current, [key]: value };
        metadataRef.current = next;
        return next;
      });
    },
    [],
  );

  const toggleRail = useCallback(() => {
    setRailOpen((open) => {
      const next = !open;
      rememberRailOpen(next);
      return next;
    });
  }, []);

  const previewHref = `/preview/posts/${encodeURIComponent(post.id)}`;
  const toolbarActions: ReactNode = provider ? (
    <>
      <ToolbarAiRewriteButton />
      <AgentAskAIAction onPin={openPilot} />
    </>
  ) : undefined;
  const saveState: 'saved' | 'dirty' | 'saving' | 'error' = manualBusy || converting
    ? 'saving'
    : saveError
      ? 'error'
      : dirty
        ? 'dirty'
        : 'saved';
  const saveStateLabel = converting
    ? '转换中…'
    : manualBusy
      ? '保存中…'
      : saveError
        ? '保存失败'
        : dirty
          ? '未保存更改'
          : '已保存';

  return (
    <EditorAiContext.Provider value={aiContextValue}>
      <div className="editor-shell">
        <header className="editor-topbar">
          <a
            aria-label={`返回${backLabel}`}
            className="editor-back-link"
            href={backHref}
            title={`返回${backLabel}`}
          >
            <AdminIcon name="arrow-left" size={13} />
            <span>{backLabel}</span>
          </a>
          <span aria-hidden="true" className="editor-topbar-divider" />
          <div className="editor-topbar-title">
            <input
              aria-label="文章标题"
              className="editor-title-input"
              maxLength={200}
              onChange={(event) => {
                setTitle(event.target.value);
                titleRef.current = event.target.value;
                editRevisionRef.current += 1;
                setDirty(true);
              }}
              placeholder="文章标题"
              spellCheck={false}
              type="text"
              value={title}
            />
            <div className="editor-title-meta">
              <span className="editor-status" data-status={postStatus}>
                <span aria-hidden="true" className="editor-status-dot" />
                {postStatus === 'published' ? '已发布' : '草稿'}
              </span>
              <span className="editor-status editor-locale-badge" title="文章语言">
                {LOCALE_META[postLocale].label}
              </span>
              {postStatus === 'published' && hasUnpublishedChanges && (
                <span className="editor-status-note">有未发布修改</span>
              )}
              {saveError && (
                <span className="editor-save-error" role="alert" title={saveError}>
                  {saveError}
                </span>
              )}
            </div>
          </div>
          <span
            aria-live="polite"
            className="editor-save-state"
            data-state={saveState}
            role="status"
            title={saveError ?? saveStateLabel}
          >
            <span aria-hidden="true" className="editor-save-dot" />
            <span className="editor-save-label">{saveStateLabel}</span>
          </span>
          <div className="editor-topbar-actions">
            <AdminThemeToggle className="editor-theme-toggle" />
            <button
              aria-controls="editor-rail"
              aria-expanded={railOpen}
              aria-label={railOpen ? '收起侧边栏' : '展开侧边栏'}
              className="admin-icon-btn editor-rail-toggle"
              onClick={toggleRail}
              title={railOpen ? '收起侧边栏' : '展开侧边栏'}
              type="button"
            >
              <AdminIcon name={railOpen ? 'panel-right-close' : 'panel-right'} size={16} />
            </button>
            <span aria-hidden="true" className="editor-topbar-actions-divider" />
            <a
              aria-label="预览文章"
              className="editor-topbar-btn"
              href={previewHref}
              rel="noreferrer"
              target="_blank"
              title="预览文章"
            >
              <span className="editor-btn-label">预览</span>
            </a>
            <button
              aria-label="保存草稿"
              className={`editor-topbar-btn${dirty ? ' is-dirty' : ''}`}
              disabled={manualBusy || converting || !dirty}
              onClick={() => void handleSave()}
              title="保存草稿"
              type="button"
            >
              <span className="editor-btn-label">保存</span>
            </button>
            {canPublish && (
              <button
                className="editor-topbar-btn editor-topbar-btn--primary"
                disabled={manualBusy || converting}
                onClick={() => void handlePublish()}
                type="button"
              >
                发布
              </button>
            )}
          </div>
        </header>

        <div className={`editor-workspace${railOpen ? '' : ' is-rail-collapsed'}`}>
          <main aria-label="文章编辑区" className="editor-document">
            <div className="editor-document-inner">
              <div
                className="blog-editor-content editor-canvas"
                onInputCapture={() => {
                  editRevisionRef.current += 1;
                  setDirty(true);
                }}
              >
                <BlogHaklexEditor
                  className="rich-editor"
                  extraNodes={[AgentDiffEditNode]}
                  fileUpload={uploadMedia}
                  header={<EditorToolbar canWrite={canWrite} csrfToken={csrfToken} />}
                  imageUpload={uploadMedia}
                  initialValue={initialValue}
                  lang={editorLanguage}
                  onChange={handleEditorChange}
                  onEditorReady={(editor) => {
                    editorRef.current = editor;
                  }}
                  placeholder="开始写作，或输入 / 唤起插入命令…"
                  theme={editorTheme}
                  variant={EDITOR_CONTENT_VARIANT}
                  videoUpload={uploadMedia}
                >
                  <EditorSurfacePlugins>
                    <EditorSlashMenu canWrite={canWrite} csrfToken={csrfToken} />
                    <MentionMenuPlugin />
                    <BlockHandlePlugin />
                    <ImageEditModalPlugin />
                    <LiteXmlPastePlugin />
                    <FloatingToolbarPlugin actions={toolbarActions} />
                    <FloatingLinkEditorPlugin />
                    <EmbedPlugin />
                    <TableRowColumnHandlesPlugin />
                    <TableCellResizerPlugin />
                  </EditorSurfacePlugins>
                  {provider && (
                    <>
                      <AgentPanelPlugin
                        messageEngine={messageEngine}
                        provider={provider}
                        store={store}
                      />
                      <AgentSelectionPinPlugin store={store} />
                      <AgentLoopBridge
                        loopRef={loopRef}
                        messageEngine={messageEngine}
                        provider={provider}
                        store={store}
                      />
                    </>
                  )}
                  <DiffReviewOverlayPlugin store={store} />
                  <EditorAcceptanceSaver
                    lastSavedSignatureRef={lastSavedSignatureRef}
                    onPersist={handleAutoPersist}
                    store={store}
                  />
                </BlogHaklexEditor>
              </div>
            </div>
          </main>

          {railOpen && (
            <button
              aria-label="收起侧边栏"
              className="editor-rail-scrim"
              onClick={toggleRail}
              type="button"
            />
          )}

          <aside
            aria-label="文章侧边栏"
            className="editor-rail"
            hidden={!railOpen}
            id="editor-rail"
          >
            <div className="editor-rail-body">
              <div
                aria-label="文章侧边栏分组"
                className="editor-rail-tabs"
                role="tablist"
              >
                {railTabs.map((tab) => (
                  <button
                    aria-controls="editor-rail-panel"
                    aria-selected={railTab === tab.id}
                    className={`editor-rail-tab${railTab === tab.id ? ' is-active' : ''}`}
                    id={`editor-rail-tab-${tab.id}`}
                    key={tab.id}
                    onClick={() => selectRailTab(tab.id)}
                    role="tab"
                    type="button"
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <div
                aria-labelledby={`editor-rail-tab-${railTab}`}
                className="editor-rail-panel"
                id="editor-rail-panel"
                role="tabpanel"
              >
                <div className="editor-rail-settings" hidden={railTab === 'pilot'} ref={railSettingsRef}>
                  <EditorSettingsPanel
                    canWrite={canWrite}
                    commentsAvailable={commentsAvailable}
                    csrfToken={csrfToken}
                    dirty={dirty}
                    locale={postLocale}
                    metadata={metadata}
                    models={models}
                    onChange={updateMetadata}
                    onPublishedAtChange={setPublishedAt}
                    panel={railTab === 'translation' ? 'translation' : 'article'}
                    postId={post.id}
                    postStatus={postStatus}
                    publishedAt={publishedAt}
                    canEditPublishedAt={canPublish}
                    searchAvailability={searchAvailability}
                    translationGroupId={post.translationGroupId}
                    translations={post.translations ?? []}
                  />
                  <div className="editor-rail-foot">
                    <span>保存生成新版本，不会自动发布。</span>
                    {canConvertToPage && (
                      <button
                        className="editor-rail-foot-action"
                        disabled={manualBusy || converting}
                        onClick={() => void handleConvertToPage()}
                        title="将当前文章内容复制为 Studio 页面草稿，原文章不受影响"
                        type="button"
                      >
                        {converting ? '转换中…' : '转为页面'}
                      </button>
                    )}
                  </div>
                </div>
                <div className="editor-rail-pilot" hidden={railTab !== 'pilot'}>
                  <EditorAiDock
                    context={articleContext}
                    isRunning={isRunning}
                    models={models}
                    onAbort={handleAbort}
                    onAcceptBatch={handleAcceptBatch}
                    onNewConversation={handleNewConversation}
                    onRejectBatch={handleRejectBatch}
                    onRetry={handleRetry}
                    onSelectModel={handleSelectModel}
                    onSend={(message) => void handleSend(message)}
                    onStartStarter={handleStarterPrompt}
                    providerReady={Boolean(provider)}
                    selectedModel={selectedModel}
                    store={store}
                    visible={aiOpen}
                  />
                </div>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </EditorAiContext.Provider>
  );
}
