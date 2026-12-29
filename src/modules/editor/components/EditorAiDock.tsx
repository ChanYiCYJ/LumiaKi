import type {
  AgentStore,
  ChatBubble,
  ReviewBatch,
  ToolCallGroupItem,
} from '@haklex/rich-agent-core';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  LoaderCircle,
  Plus,
  RefreshCw,
  ShieldAlert,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import MarkdownMessage from '@/components/admin/ai/MarkdownMessage';
import { toolDisplayName, toolRunningLabel } from '@/components/admin/ai/ai-format';
import {
  buildArticleStarterPrompts,
  countPendingReviewBatches,
  describeReviewEntry,
  describeSelection,
  formatArticleStatusLabel,
  reviewEntryStatusLabel,
  summarizeReviewBatch,
  type ArticleAiContext,
  type ArticleStarterPrompt,
} from '../ai/article-ai-context';
import type { EditorAvailableModel, EditorSelectedModel } from '../types';
import '@/styles/admin-ai.css';
import '@/styles/editor-ai.css';

interface EditorAiDockProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  store: AgentStore;
  models: EditorAvailableModel[];
  selectedModel: EditorSelectedModel | null;
  onSelectModel: (model: EditorSelectedModel) => void;
  context: ArticleAiContext;
  isRunning: boolean;
  providerReady: boolean;
  railOpen: boolean;
  onSend: (message: string) => void;
  onAbort: () => void;
  onRetry: () => void;
  onAcceptBatch: (batchId: string) => void;
  onRejectBatch: (batchId: string) => void;
  onStartStarter: (starter: ArticleStarterPrompt) => void;
  onNewConversation: () => void;
}

const STARTER_HINTS: Record<string, string> = {
  'draft-body': '起草完整正文',
  outline: '只回复大纲',
  opening: '暂存到正文开头',
  continue: '续写并暂存到文末',
  'improve-opening': '优化引入段落',
  tighten: '精简冗余表达',
  'polish-selection': '让选中文字更清晰',
  'expand-selection': '补充细节或例子',
  'shorten-selection': '删除冗余表达',
  'title-directions': '只在回复中建议',
};

const DOC_EDIT_TOOLS = new Set(['insert_node', 'replace_node', 'delete_node']);

function liveStatusLabel(status: string): string {
  switch (status) {
    case 'thinking':
      return '正在分析当前文章…';
    case 'calling_tool':
      return '正在准备正文修改…';
    case 'writing':
      return '正在整理回复…';
    case 'running':
      return '正在连接模型…';
    default:
      return '正在处理…';
  }
}

function toolItemState(item: ToolCallGroupItem): string {
  if (item.status === 'pending') return '准备中';
  if (item.status === 'running') return toolRunningLabel(item.toolName);
  if (item.status === 'completed') {
    return DOC_EDIT_TOOLS.has(item.toolName) ? '已暂存到 Diff Review' : '已完成';
  }
  return '执行失败';
}

function ToolCallGroup({ items }: { items: ToolCallGroupItem[] }) {
  if (items.length === 0) return null;
  return (
    <div aria-label="文档工具调用" className="editor-ai-tool-group" role="group">
      {items.map((item) => (
        <div
          className={`editor-ai-tool-row is-${item.status}`}
          key={item.id}
          title={item.description || undefined}
        >
          <span aria-hidden="true" className="editor-ai-tool-icon">
            {item.status === 'completed' ? (
              <Check size={13} />
            ) : item.status === 'error' ? (
              <XCircle size={13} />
            ) : (
              <LoaderCircle className="ai-spin" size={13} />
            )}
          </span>
          <span className="editor-ai-tool-copy">
            <span className="editor-ai-tool-name">{toolDisplayName(item.toolName)}</span>
            <span className="editor-ai-tool-state">{toolItemState(item)}</span>
            {item.error && (
              <span className="editor-ai-tool-error" title={item.error}>
                {item.error}
              </span>
            )}
          </span>
        </div>
      ))}
    </div>
  );
}

function ThinkingBlock({
  bubble,
}: {
  bubble: Extract<ChatBubble, { type: 'thinking' }>;
}) {
  const steps = useMemo(() => {
    if (bubble.steps && bubble.steps.length > 0) return bubble.steps;
    const source = bubble.rawText ?? bubble.content;
    return source
      .split(/\n{2,}/)
      .map((step) => step.trim())
      .filter(Boolean);
  }, [bubble.content, bubble.rawText, bubble.steps]);

  return (
    <details className="ai-trace editor-ai-thinking" open={Boolean(bubble.isStreaming)}>
      <summary>
        {bubble.isStreaming ? (
          <LoaderCircle aria-hidden="true" className="ai-spin" size={12} />
        ) : (
          <Check aria-hidden="true" size={12} />
        )}
        <span>{bubble.isStreaming ? '正在思考…' : '思考过程'}</span>
        {!bubble.isStreaming && steps.length > 0 && (
          <span className="ai-trace-ok">{steps.length} 个步骤</span>
        )}
      </summary>
      {steps.length > 0 && (
        <div className="editor-ai-thinking-body">
          {steps.map((step, index) => (
            <p key={`${index}-${step.slice(0, 12)}`}>{step}</p>
          ))}
        </div>
      )}
    </details>
  );
}

function ReviewBatchCard({
  batch,
  isRunning,
  onAccept,
  onReject,
}: {
  batch: ReviewBatch;
  isRunning: boolean;
  onAccept: (batchId: string) => void;
  onReject: (batchId: string) => void;
}) {
  const summary = summarizeReviewBatch(batch);
  const Icon =
    summary.tone === 'pending'
      ? ShieldAlert
      : summary.tone === 'success'
        ? Check
        : summary.tone === 'error'
          ? AlertTriangle
          : XCircle;

  return (
    <div
      aria-label={summary.heading}
      className={`editor-ai-review editor-ai-review--${summary.tone}`}
    >
      <div className="editor-ai-review-head">
        <Icon aria-hidden="true" size={14} />
        <span className="editor-ai-review-heading">{summary.heading}</span>
        <span className="editor-ai-review-count">
          {summary.pending
            ? `${summary.pendingCount}/${summary.entryCount} 待审核`
            : `${summary.entryCount} 项`}
        </span>
      </div>
      <p className="editor-ai-review-title">{summary.title}</p>
      <p className="editor-ai-review-detail">{summary.detail}</p>

      {batch.entries.length > 0 && (
        <ul className="editor-ai-review-entries">
          {batch.entries.map((entry) => (
            <li key={entry.id}>
              <span className="editor-ai-review-entry-op">{describeReviewEntry(entry)}</span>
              <span className={`editor-ai-review-entry-status is-${entry.status}`}>
                {reviewEntryStatusLabel(entry.status)}
              </span>
            </li>
          ))}
        </ul>
      )}

      {summary.pending && (
        <div className="editor-ai-review-actions">
          <button
            className="admin-btn admin-btn--primary ai-approval-button"
            disabled={isRunning}
            onClick={() => onAccept(batch.id)}
            type="button"
          >
            <Check aria-hidden="true" size={13} />
            接受并保存
          </button>
          <button
            className="admin-btn ai-approval-button"
            disabled={isRunning}
            onClick={() => onReject(batch.id)}
            type="button"
          >
            <X aria-hidden="true" size={13} />
            拒绝
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Article-scoped AI assistant card. It mirrors the global admin AI card and
 * drives the Haklex browser agent, so every body edit still goes through Diff
 * Review and the existing acceptance saver.
 */
export function EditorAiDock({
  open,
  onOpenChange,
  store,
  models,
  selectedModel,
  onSelectModel,
  context,
  isRunning,
  providerReady,
  railOpen,
  onSend,
  onAbort,
  onRetry,
  onAcceptBatch,
  onRejectBatch,
  onStartStarter,
  onNewConversation,
}: EditorAiDockProps) {
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const [input, setInput] = useState('');
  const composingRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);

  const availableModels = useMemo(() => models.filter((model) => model.available), [models]);
  const modelGroups = useMemo(() => {
    const groups = new Map<string, { id: string; name: string; models: EditorAvailableModel[] }>();
    for (const model of availableModels) {
      const existing = groups.get(model.providerId);
      if (existing) existing.models.push(model);
      else {
        groups.set(model.providerId, {
          id: model.providerId,
          name: model.providerName,
          models: [model],
        });
      }
    }
    return [...groups.values()];
  }, [availableModels]);

  const activeSelection = state.pinnedSelection ?? state.liveSelection;
  const selectionLabel = describeSelection(activeSelection);
  const starters = useMemo(
    () => buildArticleStarterPrompts({ hasBody: context.hasBody, selection: activeSelection }),
    [activeSelection, context.hasBody],
  );
  const pendingReviewCount = countPendingReviewBatches(state.reviewState);
  const newConversationDisabled = isRunning || pendingReviewCount > 0;
  const newConversationTitle = isRunning
    ? '正在生成，暂不能新建对话'
    : pendingReviewCount > 0
      ? '请先处理待审核的修改'
      : '新建对话';
  const unavailableReason =
    models.find((model) => !model.available)?.unavailableReason ??
    '请先配置一个可用的模型 Provider，并为其 Worker Secret 提供 API Key。';
  const statusLabel = formatArticleStatusLabel(context);
  const statusTone =
    context.status === 'draft'
      ? 'is-draft'
      : context.hasUnpublishedChanges
        ? 'is-warning'
        : 'is-published';
  const contextExtra = [
    context.category || '未分类',
    context.tags.length > 0 ? `${context.tags.length} 个标签` : null,
    context.hasBody ? `${context.charCount} 字` : '正文为空',
  ]
    .filter(Boolean)
    .join(' · ');

  const modelKey = selectedModel
    ? `${selectedModel.providerId}::${selectedModel.modelId}`
    : '';

  useEffect(() => {
    const element = textareaRef.current;
    if (!element || !open) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 132)}px`;
  }, [input, open]);

  useEffect(() => {
    if (!open) return;
    const element = threadRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [open, state.bubbles, state.status]);

  function submitInput() {
    const content = input.trim();
    if (!content || !providerReady || isRunning) return;
    setInput('');
    onSend(content);
  }

  function startNewConversation() {
    if (newConversationDisabled) return;
    setInput('');
    onNewConversation();
  }

  function handleModelChange(value: string) {
    const model = availableModels.find(
      (item) => `${item.providerId}::${item.modelId}` === value,
    );
    if (!model) return;
    onSelectModel({
      providerId: model.providerId,
      modelId: model.modelId,
      providerType: 'openai-compatible',
    });
  }

  return (
    <div
      className={`editor-ai-dock${railOpen ? ' is-rail-open' : ''}${open ? ' is-open' : ''}`}
    >
      {open && (
        <section
          aria-label="文章 Pilot"
          className="ai-dock-card editor-ai-card"
          id="editor-ai-dock-card"
        >
          <div className="ai-dock-body">
            <div className="ai-dock-chat">
              <div className="ai-workspace is-embedded editor-ai-workspace">
                <main className="ai-main">
                  <div className="ai-embedded-toolbar editor-ai-toolbar">
                    <div className="ai-embedded-actions">
                      <button
                        aria-label="新建对话"
                        className="ai-head-button"
                        disabled={newConversationDisabled}
                        onClick={startNewConversation}
                        title={newConversationTitle}
                        type="button"
                      >
                        <Plus aria-hidden="true" size={15} />
                      </button>
                    </div>
                    <div className="editor-ai-toolbar-right">
                      <span className="editor-ai-scope">当前文章</span>
                      <button
                        aria-label="收起 Pilot"
                        className="editor-ai-close"
                        onClick={() => onOpenChange(false)}
                        title="收起 Pilot"
                        type="button"
                      >
                        <X aria-hidden="true" size={15} />
                      </button>
                    </div>
                  </div>

                  <div aria-label="当前文章状态" className="editor-ai-context">
                    <div className="editor-ai-context-main">
                      <span className="editor-ai-context-title" title={context.title}>
                        {context.title}
                      </span>
                    </div>
                    <div className="editor-ai-context-meta">
                      <span className={`editor-ai-status-pill ${statusTone}`}>{statusLabel}</span>
                      {context.dirty && (
                        <span className="editor-ai-context-dirty">有未保存更改</span>
                      )}
                      <span className="editor-ai-context-extra">{contextExtra}</span>
                    </div>
                  </div>

                  <div className="ai-thread admin-scroll-thin" ref={threadRef}>
                    <div className="ai-thread-inner">
                      {state.bubbles.length === 0 ? (
                        providerReady ? (
                          <div className="ai-empty editor-ai-empty">
                            <h2>从当前文章开始</h2>
                            <p>
                              Pilot 已读取当前标题、正文与设置。正文修改会先进入 Diff Review，确认后才保存。
                            </p>
                            <div aria-label="文章 Pilot 快捷指令" className="editor-ai-starters">
                              {starters.map((starter) => (
                                <button
                                  className="editor-ai-starter"
                                  disabled={isRunning}
                                  key={starter.id}
                                  onClick={() => onStartStarter(starter)}
                                  onMouseDown={(event) => event.preventDefault()}
                                  type="button"
                                >
                                  <span className="editor-ai-starter-label">{starter.label}</span>
                                  <span className="editor-ai-starter-meta">
                                    {STARTER_HINTS[starter.id] ?? '针对当前文章'}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : (
                          <div className="ai-empty editor-ai-empty">
                            <h2>Pilot 尚未就绪</h2>
                            <p>{unavailableReason}</p>
                            <a
                              className="admin-btn admin-btn--sm editor-ai-config-link"
                              href="/admin?panel=providers"
                            >
                              配置模型 Provider
                            </a>
                          </div>
                        )
                      ) : (
                        <div className="ai-messages">
                          {state.bubbles.map((bubble, index) => {
                            switch (bubble.type) {
                              case 'user': {
                                const selectionNote = describeSelection(bubble.selection);
                                return (
                                  <article
                                    className="ai-message ai-message--user"
                                    key={`user-${index}`}
                                  >
                                    <div className="ai-user-bubble">{bubble.content}</div>
                                    {selectionNote && (
                                      <span className="editor-ai-user-selection">
                                        {selectionNote}
                                      </span>
                                    )}
                                  </article>
                                );
                              }
                              case 'assistant':
                                if (!bubble.content) return null;
                                return (
                                  <article
                                    className="ai-message ai-message--assistant"
                                    key={`assistant-${index}`}
                                  >
                                    <div className="ai-assistant-body">
                                      <MarkdownMessage content={bubble.content} />
                                    </div>
                                  </article>
                                );
                              case 'thinking':
                                return (
                                  <article
                                    className="ai-message ai-message--assistant"
                                    key={bubble.id ?? `thinking-${index}`}
                                  >
                                    <div className="ai-assistant-body">
                                      <ThinkingBlock bubble={bubble} />
                                    </div>
                                  </article>
                                );
                              case 'tool_call_group':
                                if (bubble.items.length === 0) return null;
                                return (
                                  <article
                                    className="ai-message ai-message--assistant"
                                    key={bubble.id}
                                  >
                                    <div className="ai-assistant-body">
                                      <ToolCallGroup items={bubble.items} />
                                    </div>
                                  </article>
                                );
                              case 'error':
                                return (
                                  <article
                                    className="ai-message ai-message--assistant editor-ai-message--error"
                                    key={`error-${index}`}
                                  >
                                    <div className="ai-assistant-body">
                                      <div
                                        className="ai-feedback ai-feedback--error"
                                        role="alert"
                                      >
                                        {bubble.message}
                                      </div>
                                      {!isRunning &&
                                        index === state.bubbles.length - 1 && (
                                          <button
                                            className="editor-ai-retry"
                                            onClick={onRetry}
                                            type="button"
                                          >
                                            <RefreshCw aria-hidden="true" size={12} />
                                            重新尝试
                                          </button>
                                        )}
                                    </div>
                                  </article>
                                );
                              case 'diff_review': {
                                const batch = state.reviewState?.batches.find(
                                  (item) => item.id === bubble.batchId,
                                );
                                if (!batch) return null;
                                return (
                                  <ReviewBatchCard
                                    batch={batch}
                                    isRunning={isRunning}
                                    key={bubble.batchId}
                                    onAccept={onAcceptBatch}
                                    onReject={onRejectBatch}
                                  />
                                );
                              }
                              case 'diff_summary':
                                return (
                                  <div
                                    className="editor-ai-review-summary"
                                    key={`diff-summary-${index}`}
                                  >
                                    <span>修改汇总</span>
                                    <span>已接受 {bubble.accepted}</span>
                                    <span>已拒绝 {bubble.rejected}</span>
                                    <span>待审核 {bubble.pending}</span>
                                  </div>
                                );
                              case 'tool_call':
                                return (
                                  <article
                                    className="ai-message ai-message--assistant"
                                    key={`tool-call-${index}`}
                                  >
                                    <div className="ai-assistant-body">
                                      <div className="editor-ai-tool-group">
                                        <div className="editor-ai-tool-row is-running">
                                          <span
                                            aria-hidden="true"
                                            className="editor-ai-tool-icon"
                                          >
                                            <LoaderCircle className="ai-spin" size={13} />
                                          </span>
                                          <span className="editor-ai-tool-copy">
                                            <span className="editor-ai-tool-name">
                                              {toolDisplayName(bubble.toolName)}
                                            </span>
                                            <span className="editor-ai-tool-state">
                                              {toolRunningLabel(bubble.toolName)}
                                            </span>
                                          </span>
                                        </div>
                                      </div>
                                    </div>
                                  </article>
                                );
                              case 'tool_result':
                                return (
                                  <article
                                    className="ai-message ai-message--assistant"
                                    key={`tool-result-${index}`}
                                  >
                                    <div className="ai-assistant-body">
                                      <div className="editor-ai-tool-group">
                                        <div
                                          className={`editor-ai-tool-row ${
                                            bubble.success ? 'is-completed' : 'is-error'
                                          }`}
                                        >
                                          <span
                                            aria-hidden="true"
                                            className="editor-ai-tool-icon"
                                          >
                                            {bubble.success ? (
                                              <Check size={13} />
                                            ) : (
                                              <XCircle size={13} />
                                            )}
                                          </span>
                                          <span className="editor-ai-tool-copy">
                                            <span className="editor-ai-tool-name">
                                              {toolDisplayName(bubble.toolName)}
                                            </span>
                                            <span className="editor-ai-tool-state">
                                              {bubble.summary || (bubble.success ? '已完成' : '执行失败')}
                                            </span>
                                          </span>
                                        </div>
                                      </div>
                                    </div>
                                  </article>
                                );
                              default:
                                return null;
                            }
                          })}

                          {isRunning && (
                            <div
                              className="ai-live-status editor-ai-live-status"
                              role="status"
                            >
                              <span aria-hidden="true" className="ai-live-dot" />
                              {liveStatusLabel(state.status)}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="ai-composer-dock">
                    <div className="ai-composer-inner">
                      {selectionLabel && (
                        <div
                          aria-label="当前选区"
                          className="ai-pending-attachments editor-ai-selection-row"
                        >
                          <span
                            className="ai-pending-chip editor-ai-selection-chip"
                            title={selectionLabel}
                          >
                            <span className="ai-pending-name">{selectionLabel}</span>
                            {state.pinnedSelection && (
                              <button
                                aria-label="取消固定选区"
                                disabled={isRunning}
                                onClick={() => store.getState().clearPinnedSelection()}
                                type="button"
                              >
                                <X aria-hidden="true" size={12} />
                              </button>
                            )}
                          </span>
                        </div>
                      )}

                      <form
                        className="ai-composer"
                        onSubmit={(event) => {
                          event.preventDefault();
                          submitInput();
                        }}
                      >
                        <span aria-hidden="true" className="ai-composer-slash">
                          /
                        </span>
                        <textarea
                          aria-label="给文章 Pilot 发送消息"
                          className="ai-composer-input"
                          disabled={isRunning}
                          enterKeyHint="send"
                          onChange={(event) => setInput(event.target.value)}
                          onCompositionEnd={() => {
                            composingRef.current = false;
                          }}
                          onCompositionStart={() => {
                            composingRef.current = true;
                          }}
                          onKeyDown={(event) => {
                            if (
                              event.key === 'Enter' &&
                              !event.shiftKey &&
                              !composingRef.current &&
                              !event.nativeEvent.isComposing
                            ) {
                              event.preventDefault();
                              submitInput();
                            }
                          }}
                          placeholder={
                            isRunning
                              ? '正在回复…'
                              : providerReady
                                ? '围绕当前文章提问或下达修改指令…'
                                : '请先配置模型，然后开始对话'
                          }
                          ref={textareaRef}
                          rows={1}
                          value={input}
                        />
                        {isRunning ? (
                          <button
                            aria-label="停止生成"
                            className="ai-send-button ai-send-button--stop"
                            onClick={onAbort}
                            title="停止生成"
                            type="button"
                          >
                            <Square aria-hidden="true" fill="currentColor" size={13} />
                          </button>
                        ) : (
                          <button
                            aria-label="发送消息"
                            className="ai-send-button"
                            disabled={!input.trim() || !providerReady}
                            title="发送消息"
                            type="submit"
                          >
                            <ArrowUp aria-hidden="true" size={17} strokeWidth={2.1} />
                          </button>
                        )}
                      </form>

                      <div className="ai-composer-meta">
                        <span className="ai-composer-hint">Enter 发送 · Shift + Enter 换行</span>
                        <span
                          className="ai-composer-model"
                          title={selectedModel ? selectedModel.modelId : undefined}
                        >
                          {selectedModel && modelGroups.length > 0 ? (
                            <select
                              aria-label="选择模型"
                              className="editor-ai-model-select"
                              disabled={isRunning}
                              onChange={(event) => handleModelChange(event.target.value)}
                              value={modelKey}
                            >
                              {modelGroups.map((group) => (
                                <optgroup key={group.id} label={group.name}>
                                  {group.models.map((model) => (
                                    <option
                                      key={`${model.providerId}::${model.modelId}`}
                                      value={`${model.providerId}::${model.modelId}`}
                                    >
                                      {model.label}
                                    </option>
                                  ))}
                                </optgroup>
                              ))}
                            </select>
                          ) : (
                            <a href="/admin?panel=providers">未配置模型</a>
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                </main>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
