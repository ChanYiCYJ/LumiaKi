import {
  createAgentStore,
  createProvider,
  createProxyTransport,
} from '@haklex/rich-agent-core';
import type { AgentStore } from '@haklex/rich-agent-core';
import {
  AgentDiffEditNode,
  AgentAskAIAction,
  AgentPanelPlugin,
  AgentSelectionPinPlugin,
  DiffReviewOverlayPlugin,
  projectAgentDiffNodesToFactualState,
  useAgentLoop,
} from '@haklex/rich-ext-ai-agent';
import {
  ChatPanel,
  type ProviderGroup,
  type SelectedModel,
} from '@haklex/rich-agent-chat';
import { EditorSurfacePlugins } from '@haklex/rich-editor';
import { EmbedPlugin } from '@haklex/rich-ext-embed';
import { BlockHandlePlugin } from '@haklex/rich-plugin-block-handle';
import { FloatingToolbarPlugin } from '@haklex/rich-plugin-floating-toolbar';
import { ImageEditModalPlugin } from '@haklex/rich-plugin-image-editor';
import { FloatingLinkEditorPlugin } from '@haklex/rich-plugin-link-edit';
import { LiteXmlPastePlugin } from '@haklex/rich-plugin-litexml-paste';
import { MentionMenuPlugin } from '@haklex/rich-plugin-mention';
import { SlashMenuPlugin } from '@haklex/rich-plugin-slash-menu';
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
import { BlogHaklexEditor } from '../adapters/haklex-editor-adapter';
import {
  createEmptyEditorState,
  EDITOR_CONTENT_VARIANT,
  EDITOR_LANGUAGE,
  EDITOR_MODEL_PROVIDER_TYPE,
  isSerializedEditorState,
} from '../schema/editor-config';
import {
  encodeEditorModelRef,
} from '../services/editor-ai-service';
import {
  publishPostDraft,
  savePostDraft,
} from '../services/editor-document-service';
import type {
  EditorAvailableModel,
  EditorMetadataForm,
  EditorPostData,
  EditorAiContextValue,
} from '../types';
import { EditorAcceptanceSaver } from './EditorAcceptanceSaver';
import { EditorAiContext } from './EditorAiContext';
import { EditorSidebar } from './EditorSidebar';
import { EditorToolbar } from './EditorToolbar';
import { EditorSettingsPanel } from './EditorSettingsPanel';
import { ToolbarAiRewriteButton } from './ToolbarAiRewriteButton';
import { AdminIcon } from '@/components/admin/AdminIcon';

interface BlogEditorProps {
  post: EditorPostData;
  models: EditorAvailableModel[];
  csrfToken: string;
  canPublish: boolean;
}

type AgentLoop = ReturnType<typeof useAgentLoop>;

function initialMetadata(post: EditorPostData): EditorMetadataForm {
  const metadata = post.metadata ?? {};
  return {
    excerpt: typeof metadata.excerpt === 'string' ? metadata.excerpt : '',
    category: post.taxonomy?.category?.name ?? '',
    tagsText: (post.taxonomy?.tags ?? []).map((tag) => tag.name).join(', '),
    coverImage: typeof metadata.coverImage === 'string' ? metadata.coverImage : '',
    coverAlt: typeof metadata.coverAlt === 'string' ? metadata.coverAlt : '',
    featured: metadata.featured === true,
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

function AgentLoopBridge({
  provider,
  store,
  loopRef,
}: {
  provider: NonNullable<ReturnType<typeof createProvider>>;
  store: AgentStore;
  loopRef: { current: AgentLoop | null };
}) {
  const loop = useAgentLoop({ provider, store });
  useLayoutEffect(() => {
    loopRef.current = loop;
    return () => {
      if (loopRef.current === loop) loopRef.current = null;
    };
  }, [loop, loopRef]);
  return null;
}

function NoAiProviderNotice({ models }: { models: EditorAvailableModel[] }) {
  const unavailable = models.find((model) => !model.available);
  return (
    <div className="flex flex-1 flex-col items-start justify-center gap-3 px-5 py-8">
      <span className="admin-empty-icon" aria-hidden="true">
        <AdminIcon name="sparkles" size={16} />
      </span>
      <div>
        <p className="text-sm font-medium text-zinc-800">AI 助手尚未就绪</p>
        <p className="mt-1 text-xs leading-5 text-zinc-500">
          {unavailable?.unavailableReason ??
          '请先配置一个可用的模型 Provider，并为其 Worker Secret 提供 API Key。'}
        </p>
      </div>
      <a className="admin-btn admin-btn--sm" href="/admin/providers">
        配置模型 Provider
      </a>
    </div>
  );
}

/**
 * Lumia's unified Haklex editor workspace.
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
}: BlogEditorProps) {
  const initialValue = useMemo<SerializedEditorState>(
    () => (isSerializedEditorState(post.lexicalState) ? post.lexicalState : createEmptyEditorState()),
    [post.lexicalState],
  );
  const [store] = useState<AgentStore>(() => createAgentStore());
  const [title, setTitle] = useState(post.title);
  const titleRef = useRef(post.title);
  const [metadata, setMetadata] = useState<EditorMetadataForm>(() => initialMetadata(post));
  const metadataRef = useRef(metadata);

  const [postStatus, setPostStatus] = useState(post.status);
  const [savedVersion, setSavedVersion] = useState(post.version);
  const [hasUnpublishedChanges, setHasUnpublishedChanges] = useState(post.hasUnpublishedChanges);
  const [manualBusy, setManualBusy] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [agentStatus, setAgentStatus] = useState(() => store.getState().status);
  const [dirty, setDirty] = useState(false);
  const [rightTab, setRightTab] = useState<'settings' | 'assistant'>('settings');

  const editorRef = useRef<LexicalEditor | null>(null);
  const latestRawStateRef = useRef<SerializedEditorState>(initialValue);
  const lastSavedSignatureRef = useRef(JSON.stringify(factualState(initialValue)));
  const initialContentBaselineRef = useRef(false);
  const editRevisionRef = useRef(0);
  const saveChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const loopRef = useRef<AgentLoop | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const unsubscribe = store.subscribe((state) => {
      setAgentStatus(state.status);
    });
    return unsubscribe;
  }, [store]);

  const availableModels = useMemo(() => models.filter((model) => model.available), [models]);
  const providerGroups = useMemo<ProviderGroup[]>(() => {
    const groups = new Map<string, ProviderGroup>();
    for (const model of availableModels) {
      let group = groups.get(model.providerId);
      if (!group) {
        group = {
          id: model.providerId,
          name: model.providerName,
          providerType: EDITOR_MODEL_PROVIDER_TYPE,
          models: [],
        };
        groups.set(model.providerId, group);
      }
      group.models.push({ id: model.modelId, displayName: model.label });
    }
    return [...groups.values()];
  }, [availableModels]);

  const [selectedModel, setSelectedModel] = useState<SelectedModel | null>(() => {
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

  const persistDraft = useCallback(
    (rawState: SerializedEditorState, source: 'manual' | 'ai'): Promise<SerializedEditorState> => {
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
              setHasUnpublishedChanges(Boolean(saved.hasUnpublishedChanges));
              setSaveError(null);
              setSaveNotice(
                source === 'ai'
                  ? `AI 修改已接受，已保存为新版本 v${saved.version}（尚未发布）`
                  : `已保存为版本 v${saved.version}${
                      saved.status === 'published' && saved.hasUnpublishedChanges
                        ? '，已发布内容保持不变'
                        : ''
                    }`,
              );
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
    setSaveNotice(null);
    try {
      await persistDraft(latestRawStateRef.current, 'manual');
    } catch {
      // saveError is set by persistDraft
    } finally {
      if (mountedRef.current) setManualBusy(false);
    }
  }, [persistDraft]);

  const handlePublish = useCallback(async () => {
    setManualBusy(true);
    setSaveError(null);
    setSaveNotice(null);
    try {
      await persistDraft(latestRawStateRef.current, 'manual');
      const published = await publishPostDraft(post.id, csrfToken);
      if (mountedRef.current) {
        setSavedVersion(published.version);
        setPostStatus(published.status);
        setHasUnpublishedChanges(false);
        setSaveNotice(`已发布版本 v${published.version}`);
      }
    } catch (error) {
      if (mountedRef.current) setSaveError(errorMessageOf(error));
    } finally {
      if (mountedRef.current) setManualBusy(false);
    }
  }, [csrfToken, persistDraft, post.id]);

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
    }
  }, []);

  const handleSend = useCallback(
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

  const runQuickPrompt = useCallback(
    async (prompt: string) => {
      if (!provider) return;
      store.getState().addBubble({ type: 'user', content: prompt });
      await handleSend(prompt);
    },
    [handleSend, provider, store],
  );

  const handleAbort = useCallback(() => {
    loopRef.current?.abort();
    store.getState().setStatus('idle');
  }, [store]);

  const handleRetry = useCallback(() => {
    const bubbles = store.getState().bubbles;
    const lastUser = [...bubbles].reverse().find((bubble) => bubble.type === 'user');
    if (lastUser && lastUser.type === 'user') {
      void handleSend(lastUser.content);
    }
  }, [handleSend, store]);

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
    (model: SelectedModel) => {
      if (isRunning) return;
      setSelectedModel(model);
    },
    [isRunning],
  );

  const handleAutoPersist = useCallback(
    async (rawState: SerializedEditorState) => {
      await persistDraft(rawState, 'ai');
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
      const form = new FormData();
      form.append('file', file);
      form.append('altText', file.name);
      const response = await fetch('/api/media', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken },
        body: form,
      });
      if (!response.ok) {
        let message = `上传失败（HTTP ${response.status}）`;
        try {
          const body = (await response.json()) as { error?: { message?: string } };
          if (body.error?.message) message = body.error.message;
        } catch {
          // use generic message
        }
        throw new Error(message);
      }
      const body = (await response.json()) as { media: { url: string; altText?: string | null } };
      return { src: body.media.url, altText: body.media.altText ?? file.name };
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

  const previewHref = `/preview/posts/${encodeURIComponent(post.id)}`;
  const toolbarActions: ReactNode = provider ? (
    <>
      <ToolbarAiRewriteButton />
      <AgentAskAIAction />
    </>
  ) : undefined;
  const saveState: 'saved' | 'dirty' | 'saving' | 'error' = manualBusy
    ? 'saving'
    : saveError
      ? 'error'
      : dirty
        ? 'dirty'
        : 'saved';
  const saveStateLabel = manualBusy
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
          <a aria-label="返回文章列表" className="editor-back-link" href="/admin/posts">
            <AdminIcon name="arrow-left" size={15} />
            <span>Posts</span>
          </a>
          <span aria-hidden="true" className="editor-topbar-divider" />
          <span className="editor-topbar-context">Haklex editor</span>
          <span className="editor-topbar-spacer" />
          <span
            aria-live="polite"
            className="editor-save-state"
            data-state={saveState}
            role="status"
          >
            <span aria-hidden="true" className="editor-save-dot" />
            <span className="editor-save-label">{saveStateLabel}</span>
          </span>
          <div className="editor-topbar-actions">
            <a
              aria-label="预览文章"
              className="admin-btn admin-btn--ghost admin-btn--sm"
              href={previewHref}
              rel="noreferrer"
              target="_blank"
              title="预览文章"
            >
              <AdminIcon name="eye" size={14} />
              <span className="editor-btn-label">预览</span>
            </a>
            <button
              aria-label="保存草稿"
              className="admin-btn admin-btn--sm"
              disabled={manualBusy || !dirty}
              onClick={() => void handleSave()}
              title="保存草稿"
              type="button"
            >
              <AdminIcon name="save" size={14} />
              <span className="editor-btn-label">保存</span>
            </button>
            {canPublish && (
              <button
                className="admin-btn admin-btn--primary admin-btn--sm"
                disabled={manualBusy}
                onClick={() => void handlePublish()}
                type="button"
              >
                发布
              </button>
            )}
          </div>
        </header>

        <div className="editor-workspace">
          <div className="editor-document">
            <div className="editor-title-area">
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
                <span
                  className={`admin-badge ${
                    postStatus === 'published' ? 'admin-badge--success' : 'admin-badge--warning'
                  }`}
                >
                  <span aria-hidden="true" className="admin-badge-dot" />
                  {postStatus === 'published' ? '已发布' : '草稿'}
                </span>
                {postStatus === 'published' && hasUnpublishedChanges && (
                  <span className="admin-badge admin-badge--accent">有未发布修改</span>
                )}
                {manualBusy ? (
                  <span className="editor-save-notice" role="status">正在保存…</span>
                ) : saveError ? (
                  <span className="editor-save-error" role="alert">{saveError}</span>
                ) : !dirty ? (
                  saveNotice ? (
                    <span className="editor-save-notice" role="status">{saveNotice}</span>
                  ) : (
                    <span className="editor-meta-text">当前版本 v{savedVersion}</span>
                  )
                ) : (
                  <span className="editor-meta-text">更改尚未保存</span>
                )}
              </div>
            </div>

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
                header={<EditorToolbar />}
                imageUpload={uploadMedia}
                initialValue={initialValue}
                lang={EDITOR_LANGUAGE}
                onChange={handleEditorChange}
                onEditorReady={(editor) => {
                  editorRef.current = editor;
                }}
                placeholder="开始写作，或输入 / 唤起插入命令…"
                theme="light"
                variant={EDITOR_CONTENT_VARIANT}
              >
                <EditorSurfacePlugins>
                  <SlashMenuPlugin />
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
                    <AgentPanelPlugin provider={provider} store={store} />
                    <AgentSelectionPinPlugin store={store} />
                    <AgentLoopBridge loopRef={loopRef} provider={provider} store={store} />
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

          <aside aria-label="文章设置与 AI 助手" className="editor-rail">
            <div aria-label="编辑侧栏" className="editor-rail-tabs" role="tablist">
              <button
                aria-controls="editor-panel-settings"
                aria-selected={rightTab === 'settings'}
                className="editor-rail-tab"
                id="editor-tab-settings"
                onClick={() => setRightTab('settings')}
                role="tab"
                tabIndex={rightTab === 'settings' ? 0 : -1}
                type="button"
              >
                <AdminIcon name="file-text" size={14} />
                文章设置
              </button>
              <button
                aria-controls="editor-panel-assistant"
                aria-selected={rightTab === 'assistant'}
                className="editor-rail-tab"
                id="editor-tab-assistant"
                onClick={() => setRightTab('assistant')}
                role="tab"
                tabIndex={rightTab === 'assistant' ? 0 : -1}
                type="button"
              >
                <AdminIcon name="sparkles" size={14} />
                AI 助手
              </button>
            </div>
            <div className="editor-rail-body">
              <div
                aria-labelledby="editor-tab-settings"
                className="editor-rail-panel"
                hidden={rightTab !== 'settings'}
                id="editor-panel-settings"
                role="tabpanel"
              >
                <EditorSettingsPanel metadata={metadata} onChange={updateMetadata} />
                <p className="editor-settings-footer">
                  保存后会生成新版本；接受 AI Diff 也会自动保存，但不会自动发布。
                </p>
              </div>
              <div
                aria-labelledby="editor-tab-assistant"
                className="editor-rail-panel"
                hidden={rightTab !== 'assistant'}
                id="editor-panel-assistant"
                role="tabpanel"
              >
                <EditorSidebar
                  hasUnpublishedChanges={hasUnpublishedChanges}
                  status={postStatus}
                  version={savedVersion}
                >
                  {provider ? (
                    <ChatPanel
                      onAbort={handleAbort}
                      onAcceptBatch={handleAcceptBatch}
                      onRejectBatch={handleRejectBatch}
                      onRetry={handleRetry}
                      onSelectModel={handleSelectModel}
                      onSend={(message) => void handleSend(message)}
                      providerGroups={providerGroups}
                      selectedModel={selectedModel}
                      store={store}
                    />
                  ) : (
                    <NoAiProviderNotice models={models} />
                  )}
                </EditorSidebar>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </EditorAiContext.Provider>
  );
}
