import {
  ArrowUp,
  Check,
  FileText,
  History,
  LoaderCircle,
  Paperclip,
  Plus,
  ShieldAlert,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type SubmitEvent,
  type KeyboardEvent,
  type ClipboardEvent,
  type ReactNode,
} from 'react';
import type { AgentEvent } from '@/ai/types/events';
import { ApiClientError, apiJson, consumeSse } from '@/lib/sse-client';
import { uploadMediaAsset } from '@/lib/media-client';
import type { MediaAsset } from '@/lib/media';
import MediaPickerModal from '@/components/media/MediaPickerModal';
import {
  isAllowedAiAttachment,
  MARKDOWN_ATTACHMENT_FILE,
} from '@/lib/ai-attachments';
import AiUtilityPanels from './ai/AiUtilityPanels';
import ConversationSidebar from './ConversationSidebar';
import { AI_EVENTS } from './ai/ai-events';
import MarkdownMessage from './ai/MarkdownMessage';
import {
  formatBytes,
  toolDisplayName,
  toolRunningLabel,
} from './ai/ai-format';

type Permission = 'read' | 'write';

interface ChatAttachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  url: string;
  altText: string | null;
}

interface ToolTrace {
  toolCallId: string;
  toolName: string;
  status: 'running' | 'ok' | 'error';
  message?: string;
  errorMessage?: string;
  durationMs?: number;
}

interface ChatMessageView {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  attachments: ChatAttachment[];
  runId?: string;
  trace?: ToolTrace[];
}

interface ConversationView {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

interface AvailableModelView {
  providerId: string;
  providerName: string;
  modelId: string;
  label: string;
  available: boolean;
  unavailableReason?: string;
}

interface ApprovalView {
  id: string;
  runId: string;
  conversationId: string | null;
  toolName: string;
  args: unknown;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  createdAt: string;
  expiresAt: string;
}

interface ConversationRunView {
  id: string;
  status: string;
  toolCalls: Array<{
    id: string;
    toolName: string;
    risk: string;
    status: 'running' | 'succeeded' | 'failed' | 'blocked';
    errorMessage: string | null;
    durationMs: number | null;
    startedAt: string;
    finishedAt: string | null;
  }>;
}

interface ConversationDetailView {
  conversation: ConversationView;
  messages: Array<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
    attachments?: ChatAttachment[];
    runId?: string | null;
  }>;
  runs: ConversationRunView[];
}

interface AiChatProps {
  csrfToken: string;
  initialConversationId?: string;
  canWrite: boolean;
  isAdmin?: boolean;
  embedded?: boolean;
  embeddedToolbarActions?: ReactNode;
  hideToolbar?: boolean;
  /** Bind this chat to one Studio page. The server enforces the same scope. */
  scopePageId?: string;
  hideUtilities?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  onToolResult?: (result: { toolName: string; isError: boolean }) => void;
}

const MAX_ATTACHMENTS = 6;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
function baseMime(mimeType: string): string {
  return mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
}

function isAllowedUpload(file: File): boolean {
  return isAllowedAiAttachment(file.name, file.type);
}

function isMarkdownAttachment(attachment: Pick<ChatAttachment, 'filename' | 'mimeType'>): boolean {
  const type = baseMime(attachment.mimeType);
  return (
    type === 'text/markdown' ||
    type === 'text/x-markdown' ||
    MARKDOWN_ATTACHMENT_FILE.test(attachment.filename)
  );
}

function messageOf(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error) return error.message;
  return '请求失败，请稍后重试';
}

function asEvent(value: unknown): AgentEvent | null {
  if (!value || typeof value !== 'object' || !('type' in value)) return null;
  return value as AgentEvent;
}

function toolResultText(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || !('text' in value)) return undefined;
  const text = (value as { text?: unknown }).text;
  return typeof text === 'string' ? text.slice(0, 500) : undefined;
}

function traceFromRun(run: ConversationRunView): ToolTrace[] {
  return run.toolCalls.map((tool) => ({
    toolCallId: tool.id,
    toolName: tool.toolName,
    status:
      tool.status === 'succeeded' ? 'ok' : tool.status === 'failed' || tool.status === 'blocked' ? 'error' : 'running',
    ...(tool.errorMessage ? { errorMessage: tool.errorMessage } : {}),
    ...(tool.durationMs !== null ? { durationMs: tool.durationMs } : {}),
  }));
}

export default function AiChat({
  csrfToken,
  initialConversationId,
  canWrite,
  isAdmin = false,
  embedded = false,
  embeddedToolbarActions,
  hideToolbar = false,
  scopePageId,
  hideUtilities = false,
  emptyTitle = '有什么可以帮你？',
  emptyDescription = '用自然语言管理文章、页面、媒体与站点设置。',
  onToolResult,
}: AiChatProps) {
  const [conversationId, setConversationId] = useState<string | null>(initialConversationId ?? null);
  const conversationIdRef = useRef<string | null>(initialConversationId ?? null);
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [models, setModels] = useState<AvailableModelView[]>([]);
  const selectedModel = useMemo(() => models.find((model) => model.available), [models]);
  const [permission] = useState<Permission>(canWrite ? 'write' : 'read');
  const [input, setInput] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [mediaPickerOpen, setMediaPickerOpen] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [liveTools, setLiveTools] = useState<ToolTrace[]>([]);
  const liveToolsRef = useRef<ToolTrace[]>([]);
  const [liveApproval, setLiveApproval] = useState<ApprovalView | null>(null);
  const [pendingApprovals, setPendingApprovals] = useState<ApprovalView[]>([]);
  const [approvedApprovals, setApprovedApprovals] = useState<ApprovalView[]>([]);
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [threadLoading, setThreadLoading] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const runIdRef = useRef<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const stopRequestedRef = useRef(false);
  const streamingRef = useRef(false);
  const resetOnNextDeltaRef = useRef(false);
  const streamTextRef = useRef('');
  const sawTerminalRef = useRef(false);
  const loadSeqRef = useRef(0);
  const endRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const updateLiveTools = useCallback((updater: (current: ToolTrace[]) => ToolTrace[]) => {
    const next = updater(liveToolsRef.current);
    liveToolsRef.current = next;
    setLiveTools(next);
  }, []);

  const clearLiveTools = useCallback(() => {
    liveToolsRef.current = [];
    setLiveTools([]);
  }, []);

  const setConversationParam = useCallback((id: string | null) => {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('conversation', id);
    else url.searchParams.delete('conversation');
    window.history.replaceState(window.history.state, '', url);
  }, []);

  const refreshModels = useCallback(async () => {
    try {
      const data = await apiJson<{ models: AvailableModelView[] }>('/api/ai/models');
      setModels(data.models);
    } catch {
      // Model list refresh is non-fatal; the composer keeps its current selection.
    }
  }, []);

  const refreshApprovals = useCallback(async () => {
    try {
      const [pending, approved] = await Promise.all([
        apiJson<{ approvals: ApprovalView[] }>('/api/approvals?status=pending'),
        apiJson<{ approvals: ApprovalView[] }>('/api/approvals?status=approved'),
      ]);
      setPendingApprovals(pending.approvals);
      setApprovedApprovals(approved.approvals);
    } catch {
      // Approval panels will refresh again after the next run or action.
    }
  }, []);

  const loadConversation = useCallback(
    async (id: string, options: { updateUrl?: boolean } = {}) => {
      if (streamingRef.current) return;
      const seq = ++loadSeqRef.current;
      setThreadLoading(true);
      try {
        const data = await apiJson<ConversationDetailView>(
          `/api/conversations/${encodeURIComponent(id)}`,
        );
        if (seq !== loadSeqRef.current) return;
        const runs = new Map(data.runs.map((run) => [run.id, run]));
        conversationIdRef.current = id;
        setConversationId(id);
        setMessages(
          data.messages.flatMap((message) => {
            if (message.role !== 'user' && message.role !== 'assistant') return [];
            const attachments = Array.isArray(message.attachments) ? message.attachments : [];
            if (!message.content.trim() && attachments.length === 0) return [];
            const run = message.runId ? runs.get(message.runId) : undefined;
            const trace = run ? traceFromRun(run) : undefined;
            return [
              {
                id: message.id,
                role: message.role as 'user' | 'assistant',
                content: message.content,
                attachments,
                ...(message.runId ? { runId: message.runId } : {}),
                ...(trace && trace.length > 0 ? { trace } : {}),
              },
            ];
          }),
        );
        setStreamText('');
        streamTextRef.current = '';
        clearLiveTools();
        setLiveApproval(null);
        setError(null);
        setNotice(null);
        if (options.updateUrl !== false) setConversationParam(id);
        void refreshApprovals();
      } finally {
        if (seq === loadSeqRef.current) setThreadLoading(false);
      }
    },
    [clearLiveTools, refreshApprovals, setConversationParam],
  );

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      try {
        const modelsResult = await apiJson<{ models: AvailableModelView[] }>('/api/ai/models');
        if (cancelled) return;
        setModels(modelsResult.models);
        await refreshApprovals();
        if (initialConversationId) {
          try {
            await loadConversation(initialConversationId, { updateUrl: false });
          } catch (caught) {
            if (!cancelled) {
              conversationIdRef.current = null;
              setConversationId(null);
              setConversationParam(null);
              setError(messageOf(caught));
            }
          }
        }
      } catch (caught) {
        if (!cancelled) setError(messageOf(caught));
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }
    void boot();
    return () => {
      cancelled = true;
      abortControllerRef.current?.abort();
    };
    // Initial boot only; load helpers are stable callbacks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, streamText, liveTools, pendingApprovals, approvedApprovals, error, notice]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 184)}px`;
  }, [input]);

  const sendMessage = useCallback(
    async (options: { text?: string; approvalId?: string; conversationIdOverride?: string } = {}) => {
      const text = (options.text ?? input).trim();
      const attachments = options.text === undefined ? pendingAttachments : [];
      if (!text && attachments.length === 0) return;
      if (streamingRef.current) return;
      if (!selectedModel) {
        setError('请先配置一个可用的模型 Provider。');
        return;
      }

      let activeConversationId =
        options.conversationIdOverride ?? conversationIdRef.current ?? undefined;
      const localUserId = `local-user-${crypto.randomUUID()}`;
      setMessages((current) => [
        ...current,
        {
          id: localUserId,
          role: 'user',
          content: text,
          attachments,
        },
      ]);
      if (options.text === undefined) {
        setInput('');
        setPendingAttachments([]);
      }
      setError(null);
      setNotice(null);
      setLiveApproval(null);
      clearLiveTools();
      setStreamText('');
      streamTextRef.current = '';
      resetOnNextDeltaRef.current = false;
      setStreaming(true);
      streamingRef.current = true;
      setStopping(false);
      stopRequestedRef.current = false;
      sawTerminalRef.current = false;
      runIdRef.current = null;
      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const response = await fetch('/api/ai/chat', {
          method: 'POST',
          credentials: 'same-origin',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrfToken,
          },
          body: JSON.stringify({
            message: text,
            ...(attachments.length > 0
              ? { attachments: attachments.map((attachment) => ({ mediaId: attachment.id })) }
              : {}),
            ...(activeConversationId ? { conversationId: activeConversationId } : {}),
            ...(options.approvalId ? { approvalId: options.approvalId } : {}),
            ...(scopePageId ? { scopePageId } : {}),
          mode: scopePageId ? 'deep' : 'auto',
            permission,
            providerId: selectedModel.providerId,
            modelId: selectedModel.modelId,
          }),
        });

        await consumeSse<AgentEvent>(
          response,
          async ({ data }) => {
            const event = asEvent(data);
            if (!event) return;
            switch (event.type) {
              case 'agent_start': {
                runIdRef.current = event.runId;
                if (event.payload.conversationId) {
                  activeConversationId = event.payload.conversationId;
                  if (conversationIdRef.current !== activeConversationId) {
                    conversationIdRef.current = activeConversationId;
                    setConversationId(activeConversationId);
                    setConversationParam(activeConversationId);
                  }
                }
                if (stopRequestedRef.current) {
                  void apiJson('/api/ai/abort', {
                    method: 'POST',
                    csrfToken,
                    body: JSON.stringify({ runId: event.runId }),
                  }).catch(() => undefined);
                }
                break;
              }
              case 'assistant_delta': {
                if (resetOnNextDeltaRef.current) {
                  streamTextRef.current = event.payload.delta;
                  resetOnNextDeltaRef.current = false;
                } else {
                  streamTextRef.current += event.payload.delta;
                }
                setStreamText(streamTextRef.current);
                break;
              }
              case 'assistant_message': {
                streamTextRef.current = event.payload.content;
                setStreamText(event.payload.content);
                resetOnNextDeltaRef.current = true;
                break;
              }
              case 'usage_update':
              case 'generation_preview': {
                break;
              }
              case 'tool_start': {
                resetOnNextDeltaRef.current = true;
                updateLiveTools((current) => [
                  ...current.filter((item) => item.toolCallId !== event.payload.toolCallId),
                  {
                    toolCallId: event.payload.toolCallId,
                    toolName: event.payload.toolName,
                    status: 'running',
                  },
                ]);
                break;
              }
              case 'tool_progress': {
                updateLiveTools((current) =>
                  current.map((item) =>
                    item.toolCallId === event.payload.toolCallId
                      ? { ...item, message: event.payload.message }
                      : item,
                  ),
                );
                break;
              }
              case 'tool_result': {
                resetOnNextDeltaRef.current = true;
                const result = event.payload.result;
                const errorText = event.payload.isError ? toolResultText(result) : undefined;
                updateLiveTools((current) =>
                  current.map((item) =>
                    item.toolCallId === event.payload.toolCallId
                      ? {
                          ...item,
                          status: event.payload.isError ? 'error' : 'ok',
                          ...(event.payload.durationMs !== undefined
                            ? { durationMs: event.payload.durationMs }
                            : {}),
                          ...(errorText ? { errorMessage: errorText } : {}),
                        }
                      : item,
                  ),
                );
                onToolResult?.({
                  toolName: event.payload.toolName,
                  isError: event.payload.isError,
                });
                break;
              }
              case 'approval_required': {
                sawTerminalRef.current = false;
                setLiveApproval({
                  id: event.payload.approvalId ?? '',
                  runId: event.runId,
                  conversationId: activeConversationId ?? null,
                  toolName: event.payload.toolName,
                  args: event.payload.args,
                  reason: event.payload.reason,
                  status: 'pending',
                  createdAt: new Date(event.timestamp).toISOString(),
                  expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
                });
                break;
              }
              case 'agent_complete': {
                sawTerminalRef.current = true;
                const finalContent = event.payload.content;
                const trace = liveToolsRef.current.map((item) => ({ ...item }));
                if (finalContent.trim()) {
                  setMessages((current) => [
                    ...current,
                    {
                      id: `assistant-${event.runId}`,
                      role: 'assistant',
                      content: finalContent,
                      attachments: [],
                      runId: event.runId,
                      ...(trace.length > 0 ? { trace } : {}),
                    },
                  ]);
                }
                setStreamText('');
                streamTextRef.current = '';
                clearLiveTools();
                resetOnNextDeltaRef.current = false;
                break;
              }
              case 'agent_error': {
                sawTerminalRef.current = true;
                setError(
                  `${event.payload.message}${
                    event.payload.code ? `（${event.payload.code}）` : ''
                  }`,
                );
                setStreamText('');
                streamTextRef.current = '';
                break;
              }
              case 'agent_aborted': {
                sawTerminalRef.current = true;
                setNotice('已停止本次生成。');
                setStreamText('');
                streamTextRef.current = '';
                break;
              }
            }
          },
          controller.signal,
        );
        if (!sawTerminalRef.current && !controller.signal.aborted) {
          setError('流式连接已结束，但没有收到 Agent 完成事件。请重试或查看 Worker 日志。');
        }
      } catch (caught) {
        if ((caught as Error)?.name !== 'AbortError') {
          setError(messageOf(caught));
        }
      } finally {
        streamingRef.current = false;
        setStreaming(false);
        setStopping(false);
        setStreamText('');
        clearLiveTools();
        abortControllerRef.current = null;
        runIdRef.current = null;
        stopRequestedRef.current = false;
        window.dispatchEvent(new CustomEvent(AI_EVENTS.conversationsChanged));
        void refreshApprovals();
      }
    },
    [
      clearLiveTools,
      csrfToken,
      input,
      pendingAttachments,
      permission,
      refreshApprovals,
      selectedModel,
      setConversationParam,
      scopePageId,
      onToolResult,
      updateLiveTools,
    ],
  );

  const uploadFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      if (!canWrite) {
        setError('只读账号不能上传附件。');
        return;
      }
      if (streaming || uploading > 0) return;
      const accepted: File[] = [];
      for (const file of files) {
        if (!isAllowedUpload(file)) {
          setError(
            `不支持 ${file.name} 的类型。可附加 PNG、JPEG、WebP、GIF、AVIF 图片、PDF 或 Markdown（.md/.markdown）。`,
          );
          continue;
        }
        if (file.size > MAX_UPLOAD_BYTES) {
          setError(`${file.name} 超过 10MB 限制。`);
          continue;
        }
        accepted.push(file);
      }
      const room = Math.max(0, MAX_ATTACHMENTS - pendingAttachments.length);
      if (accepted.length > room) {
        setError(`每条消息最多附加 ${MAX_ATTACHMENTS} 个文件。`);
      }
      const queue = accepted.slice(0, room);
      if (queue.length === 0) return;
      setError(null);

      for (const file of queue) {
        setUploading((count) => count + 1);
        try {
          const { media } = await uploadMediaAsset(file, { csrfToken });
          setPendingAttachments((current) =>
            current.length >= MAX_ATTACHMENTS || current.some((item) => item.id === media.id)
              ? current
              : [...current, media],
          );
        } catch (caught) {
          setError(messageOf(caught));
        } finally {
          setUploading((count) => count - 1);
        }
      }
    },
    [canWrite, csrfToken, pendingAttachments.length, streaming, uploading],
  );

  const openMediaPicker = useCallback(() => {
    if (!canWrite || streaming || loading || uploading > 0) return;
    if (pendingAttachments.length >= MAX_ATTACHMENTS) {
      setError(`每条消息最多附加 ${MAX_ATTACHMENTS} 个文件。`);
      return;
    }
    setMediaPickerOpen(true);
  }, [canWrite, loading, pendingAttachments.length, streaming, uploading]);

  const handleMediaConfirm = useCallback(
    (assets: MediaAsset[]) => {
      setMediaPickerOpen(false);
      const accepted = assets.filter((asset) =>
        isAllowedAiAttachment(asset.filename, asset.mimeType),
      );
      if (accepted.length !== assets.length) {
        setError('聊天附件仅支持 PNG、JPEG、WebP、GIF、AVIF 图片、PDF 与 Markdown。');
      } else {
        setError(null);
      }
      const uniqueAccepted = accepted.filter(
        (asset) => !pendingAttachments.some((item) => item.id === asset.id),
      );
      const room = Math.max(0, MAX_ATTACHMENTS - pendingAttachments.length);
      if (uniqueAccepted.length > room) {
        setError(`每条消息最多附加 ${MAX_ATTACHMENTS} 个文件。`);
      }
      const queue = uniqueAccepted.slice(0, room);
      if (queue.length === 0) return;
      setPendingAttachments((current) => {
        const next = [...current];
        for (const asset of queue) {
          if (next.length >= MAX_ATTACHMENTS) break;
          if (next.some((item) => item.id === asset.id)) continue;
          next.push(asset);
        }
        return next;
      });
    },
    [pendingAttachments.length],
  );

  const handleSend = useCallback(
    async (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (uploading > 0) return;
      await sendMessage();
    },
    [sendMessage, uploading],
  );

  const handleStop = useCallback(async () => {
    stopRequestedRef.current = true;
    setStopping(true);
    const runId = runIdRef.current;
    if (runId) {
      try {
        await apiJson('/api/ai/abort', {
          method: 'POST',
          csrfToken,
          body: JSON.stringify({ runId }),
        });
      } catch (caught) {
        setError(messageOf(caught));
      }
    } else {
      abortControllerRef.current?.abort();
    }
  }, [csrfToken]);

  const resetConversationState = useCallback(() => {
    conversationIdRef.current = null;
    setConversationId(null);
    setMessages([]);
    setStreamText('');
    streamTextRef.current = '';
    clearLiveTools();
    setLiveApproval(null);
    setError(null);
    setNotice(null);
    setConversationParam(null);
  }, [clearLiveTools, setConversationParam]);

  const newConversation = useCallback(() => {
    if (streamingRef.current) return;
    resetConversationState();
    window.setTimeout(() => textareaRef.current?.focus(), 40);
  }, [resetConversationState]);

  const handleConversationDeleted = useCallback(
    (id: string) => {
      if (conversationIdRef.current === id) resetConversationState();
    },
    [resetConversationState],
  );

  useEffect(() => {
    const onSelect = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (!id || id === conversationIdRef.current) return;
      void loadConversation(id).catch((caught) => {
        if ((caught as Error)?.name !== 'AbortError') setError(messageOf(caught));
      });
    };
    const onNew = () => newConversation();
    const onDeleted = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (id) handleConversationDeleted(id);
    };
    const onApprovalsChanged = () => void refreshApprovals();
    const onModelsChanged = () => void refreshModels();

    window.addEventListener(AI_EVENTS.selectConversation, onSelect);
    window.addEventListener(AI_EVENTS.newConversation, onNew);
    window.addEventListener(AI_EVENTS.conversationDeleted, onDeleted);
    window.addEventListener(AI_EVENTS.approvalsChanged, onApprovalsChanged);
    window.addEventListener(AI_EVENTS.modelsChanged, onModelsChanged);
    return () => {
      window.removeEventListener(AI_EVENTS.selectConversation, onSelect);
      window.removeEventListener(AI_EVENTS.newConversation, onNew);
      window.removeEventListener(AI_EVENTS.conversationDeleted, onDeleted);
      window.removeEventListener(AI_EVENTS.approvalsChanged, onApprovalsChanged);
      window.removeEventListener(AI_EVENTS.modelsChanged, onModelsChanged);
    };
  }, [handleConversationDeleted, loadConversation, newConversation, refreshApprovals, refreshModels]);

  useEffect(() => {
    if (embedded) {
      setHistoryOpen(false);
      return;
    }
    setHistoryOpen(window.matchMedia('(min-width: 900px)').matches);
  }, [embedded]);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent(AI_EVENTS.conversationChanged, { detail: { id: conversationId } }),
    );
  }, [conversationId]);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent(AI_EVENTS.streaming, { detail: { streaming } }),
    );
  }, [streaming]);

  const decideApproval = useCallback(
    async (approval: ApprovalView, decision: 'approved' | 'rejected') => {
      if (streamingRef.current || approvalBusyId) return;
      setApprovalBusyId(approval.id);
      setError(null);
      try {
        await apiJson(`/api/approvals/${encodeURIComponent(approval.id)}`, {
          method: 'POST',
          csrfToken,
          body: JSON.stringify({ decision }),
        });
        setLiveApproval((current) => (current?.id === approval.id ? null : current));
        await refreshApprovals();
        if (decision === 'approved') {
          let targetConversationId = approval.conversationId ?? conversationIdRef.current ?? undefined;
          if (targetConversationId && targetConversationId !== conversationIdRef.current) {
            await loadConversation(targetConversationId);
          }
          if (!targetConversationId && !conversationIdRef.current) {
            setNotice('已批准。请回到创建该操作的对话中继续执行。');
            return;
          }
          await sendMessage({
            text: '我已批准该操作。请继续执行刚才被阻止的操作。',
            approvalId: approval.id,
            conversationIdOverride: targetConversationId,
          });
        } else {
          setNotice('已拒绝该操作，未对博客做任何更改。');
        }
      } catch (caught) {
        setError(messageOf(caught));
      } finally {
        setApprovalBusyId(null);
      }
    },
    [approvalBusyId, csrfToken, loadConversation, refreshApprovals, sendMessage],
  );

  const handleContinueApproved = useCallback(
    async (approval: ApprovalView) => {
      if (streamingRef.current) return;
      try {
        let targetConversationId = approval.conversationId ?? conversationIdRef.current ?? undefined;
        if (targetConversationId && targetConversationId !== conversationIdRef.current) {
          await loadConversation(targetConversationId);
        }
        await sendMessage({
          text: '我已批准该操作。请继续执行刚才被阻止的操作。',
          approvalId: approval.id,
          conversationIdOverride: targetConversationId,
        });
      } catch (caught) {
        setError(messageOf(caught));
      }
    },
    [loadConversation, sendMessage],
  );

  const handleComposerKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
      event.preventDefault();
      if (!streaming && input.trim() && selectedModel && uploading === 0) {
        void sendMessage();
      }
    },
    [input, sendMessage, selectedModel, streaming, uploading],
  );

  const handlePaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      if (streaming) return;
      const files = Array.from(event.clipboardData.files);
      if (files.length === 0) {
        for (const item of Array.from(event.clipboardData.items)) {
          if (item.kind !== 'file') continue;
          const file = item.getAsFile();
          if (file) files.push(file);
        }
      }
      if (files.length === 0) return;
      event.preventDefault();
      void uploadFiles(files);
    },
    [streaming, uploadFiles],
  );

  const handleDrop = useCallback(
    (event: DragEvent<HTMLFormElement>) => {
      event.preventDefault();
      setDragActive(false);
      if (streaming) return;
      const files = Array.from(event.dataTransfer.files);
      if (files.length > 0) void uploadFiles(files);
    },
    [streaming, uploadFiles],
  );

  const pendingForConversation = useMemo(
    () =>
      [...pendingApprovals, ...(liveApproval ? [liveApproval] : [])].filter(
        (approval, index, list) =>
          (!approval.conversationId || approval.conversationId === conversationId) &&
          list.findIndex((item) => item.id === approval.id) === index &&
          approval.id.length > 0,
      ),
    [conversationId, liveApproval, pendingApprovals],
  );
  const approvedForConversation = useMemo(
    () =>
      approvedApprovals.filter(
        (approval) =>
          approval.conversationId === conversationId &&
          !pendingForConversation.some((pending) => pending.id === approval.id),
      ),
    [approvedApprovals, conversationId, pendingForConversation],
  );

  const activeTool = useMemo(
    () => [...liveTools].reverse().find((tool) => tool.status === 'running'),
    [liveTools],
  );
  const liveStatus = liveApproval
    ? null
    : activeTool
      ? toolRunningLabel(activeTool.toolName)
      : streaming && !streamText
        ? liveTools.length > 0
          ? '正在整理结果'
          : '正在理解请求'
        : null;

  const canSend = Boolean(input.trim()) || pendingAttachments.length > 0;
  const feedback = (
    <>
      {notice && (
        <div aria-live="polite" className="ai-feedback" role="status">
          {notice}
        </div>
      )}
      {error && (
        <div aria-live="assertive" className="ai-feedback ai-feedback--error" role="alert">
          {error}
        </div>
      )}
    </>
  );

  return (
    <div
      className={`ai-workspace${embedded ? ' is-embedded' : ''}${!embedded && historyOpen ? ' has-history' : ''}`}
    >
      {!embedded && historyOpen && (
        <>
          <button
            aria-label="关闭对话历史"
            className="ai-history-scrim"
            onClick={() => setHistoryOpen(false)}
            type="button"
          />
          <aside className="ai-history-panel" id="ai-history-panel">
            <ConversationSidebar
              csrfToken={csrfToken}
              onClose={() => setHistoryOpen(false)}
              onNavigate={() => {
                if (window.matchMedia('(max-width: 899px)').matches) setHistoryOpen(false);
              }}
            />
          </aside>
        </>
      )}
      <main className="ai-main">
        {embedded ? (
          hideToolbar ? null : (
            <div className="ai-embedded-toolbar">
              {embeddedToolbarActions && (
                <div className="ai-embedded-actions">{embeddedToolbarActions}</div>
              )}
              {!hideUtilities && (
                <AiUtilityPanels canWrite={canWrite} csrfToken={csrfToken} isAdmin={isAdmin} />
              )}
            </div>
          )
        ) : (
          <header className="ai-workspace-head">
            <div className="ai-workspace-head-start">
              <button
                aria-controls="ai-history-panel"
                aria-expanded={historyOpen}
                aria-label={historyOpen ? '收起对话历史' : '展开对话历史'}
                className="ai-head-button"
                onClick={() => setHistoryOpen((value) => !value)}
                title={historyOpen ? '收起对话历史' : '展开对话历史'}
                type="button"
              >
                <History aria-hidden="true" size={15} />
                <span>对话历史</span>
              </button>
              <button
                aria-label="新建对话"
                className="ai-head-button"
                disabled={streaming}
                onClick={newConversation}
                title="新建对话"
                type="button"
              >
                <Plus aria-hidden="true" size={15} />
                <span>新对话</span>
              </button>
            </div>
            {!hideUtilities && (
              <AiUtilityPanels canWrite={canWrite} csrfToken={csrfToken} isAdmin={isAdmin} />
            )}
          </header>
        )}
        <div className="ai-thread admin-scroll-thin">
          <div className="ai-thread-inner">
            {loading || threadLoading ? (
              <div className="ai-thread-loading" role="status">
                <LoaderCircle aria-hidden="true" className="ai-spin" size={16} />
                正在加载…
              </div>
            ) : messages.length === 0 &&
              !streamText &&
              !streaming &&
              (emptyTitle || emptyDescription || notice || error) ? (
              <div className="ai-empty">
                <h2>{emptyTitle}</h2>
                <p>{emptyDescription}</p>
                {feedback}
              </div>
            ) : (
              <div className="ai-messages">
                {messages.map((message) => {
                  if (message.role === 'user') {
                    return (
                      <article className="ai-message ai-message--user" key={message.id}>
                        {message.content && (
                          <div className="ai-user-bubble">{message.content}</div>
                        )}
                        {message.attachments.length > 0 && (
                          <AttachmentList align="end" attachments={message.attachments} />
                        )}
                      </article>
                    );
                  }
                  return (
                    <article className="ai-message ai-message--assistant" key={message.id}>
                      <div className="ai-assistant-body">
                        {message.content && (
                          <MarkdownMessage content={message.content} />
                        )}
                        {message.attachments.length > 0 && (
                          <AttachmentList align="start" attachments={message.attachments} />
                        )}
                        {message.trace && message.trace.length > 0 && (
                          <ExecutionTrace trace={message.trace} />
                        )}
                      </div>
                    </article>
                  );
                })}

                {streaming && (
                  <article className="ai-message ai-message--assistant">
                    <div className="ai-assistant-body">
                      {liveStatus && (
                        <div className="ai-live-status" role="status">
                          <span aria-hidden="true" className="ai-live-dot" />
                          {liveStatus}
                        </div>
                      )}
                      {streamText && <MarkdownMessage content={streamText} />}
                      {!streamText && !liveStatus && !liveApproval && (
                        <div className="ai-live-status" role="status">
                          <span aria-hidden="true" className="ai-live-dot" />
                          正在处理请求
                        </div>
                      )}
                    </div>
                  </article>
                )}

                {pendingForConversation.map((approval) => (
                  <div className="ai-approval" key={approval.id}>
                    <div className="ai-approval-head">
                      <ShieldAlert aria-hidden="true" size={15} />
                      <span>需要确认</span>
                    </div>
                    <p className="ai-approval-title">{toolDisplayName(approval.toolName)}</p>
                    <p className="ai-approval-reason">{approval.reason}</p>
                    <details className="ai-approval-details">
                      <summary>查看操作详情</summary>
                      <pre>{JSON.stringify(approval.args, null, 2)}</pre>
                    </details>
                    <div className="ai-approval-actions">
                      <button
                        className="admin-btn admin-btn--primary ai-approval-button"
                        disabled={approvalBusyId === approval.id || streaming}
                        onClick={() => void decideApproval(approval, 'approved')}
                        type="button"
                      >
                        {approvalBusyId === approval.id ? '处理中…' : '批准并继续'}
                      </button>
                      <button
                        className="admin-btn ai-approval-button"
                        disabled={approvalBusyId === approval.id || streaming}
                        onClick={() => void decideApproval(approval, 'rejected')}
                        type="button"
                      >
                        拒绝
                      </button>
                    </div>
                  </div>
                ))}

                {!streaming && approvedForConversation.map((approval) => (
                  <div className="ai-approval ai-approval--approved" key={approval.id}>
                    <div className="ai-approval-head">
                      <Check aria-hidden="true" size={15} />
                      <span>已批准，等待执行</span>
                    </div>
                    <p className="ai-approval-title">{toolDisplayName(approval.toolName)}</p>
                    <div className="ai-approval-actions">
                      <button
                        className="admin-btn ai-approval-button"
                        disabled={streaming}
                        onClick={() => void handleContinueApproved(approval)}
                        type="button"
                      >
                        继续执行
                      </button>
                    </div>
                  </div>
                ))}

                {feedback}
                <div ref={endRef} />
              </div>
            )}
          </div>
        </div>

        <div className="ai-composer-dock">
          <div className="ai-composer-inner">
            {pendingAttachments.length > 0 && (
              <div className="ai-pending-attachments" aria-label="待发送附件">
                {pendingAttachments.map((attachment) => (
                  <span className="ai-pending-chip" key={attachment.id}>
                    {attachment.mimeType.startsWith('image/') ? (
                      <img alt="" aria-hidden="true" src={attachment.url} />
                    ) : (
                      <FileText aria-hidden="true" size={13} />
                    )}
                    <span className="ai-pending-name" title={attachment.filename}>
                      {attachment.filename}
                    </span>
                    <button
                      aria-label={`移除附件 ${attachment.filename}`}
                      disabled={streaming}
                      onClick={() =>
                        setPendingAttachments((current) =>
                          current.filter((item) => item.id !== attachment.id),
                        )
                      }
                      type="button"
                    >
                      <X aria-hidden="true" size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <form
              className={`ai-composer${dragActive ? ' is-dragging' : ''}`}
              onDragEnter={(event) => {
                event.preventDefault();
                if (!streaming) setDragActive(true);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setDragActive(false);
                }
              }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={handleDrop}
              onSubmit={handleSend}
            >
              <textarea
                aria-label="给 Lumiaki AI 发送消息"
                className="ai-composer-input"
                disabled={streaming || loading}
                enterKeyHint="send"
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={handleComposerKeyDown}
                onPaste={handlePaste}
                placeholder={
                  streaming
                    ? '正在回复…'
                    : selectedModel
                      ? '给 Lumiaki AI 发消息…'
                      : '请先配置模型，然后开始对话'
                }
                ref={textareaRef}
                rows={1}
                value={input}
              />
              <button
                aria-haspopup="dialog"
                aria-label="添加附件"
                className="ai-attach-button"
                disabled={!canWrite || streaming || loading || uploading > 0}
                onClick={openMediaPicker}
                title={canWrite ? '从媒体库选择或上传图片、PDF 或 Markdown' : '只读账号不能添加附件'}
                type="button"
              >
                {uploading > 0 ? (
                  <LoaderCircle aria-hidden="true" className="ai-spin" size={15} />
                ) : (
                  <Paperclip aria-hidden="true" size={16} />
                )}
              </button>
              {streaming ? (
                <button
                  aria-label="停止生成"
                  className="ai-send-button ai-send-button--stop"
                  disabled={stopping}
                  onClick={() => void handleStop()}
                  title="停止生成"
                  type="button"
                >
                  {stopping ? (
                    <LoaderCircle aria-hidden="true" className="ai-spin" size={16} />
                  ) : (
                    <Square aria-hidden="true" fill="currentColor" size={13} />
                  )}
                </button>
              ) : (
                <button
                  aria-label="发送消息"
                  className="ai-send-button"
                  disabled={!canSend || !selectedModel || loading || uploading > 0}
                  title="发送消息"
                  type="submit"
                >
                  {uploading > 0 ? (
                    <LoaderCircle aria-hidden="true" className="ai-spin" size={16} />
                  ) : (
                    <ArrowUp aria-hidden="true" size={17} strokeWidth={2.1} />
                  )}
                </button>
              )}
              {dragActive && (
                <div className="ai-drop-hint" aria-hidden="true">
                  松开即可添加图片、PDF 或 Markdown
                </div>
              )}
            </form>

            <div className="ai-composer-meta">
              <span className="ai-composer-hint">Enter 发送 · Shift + Enter 换行</span>
              <span className="ai-composer-model" title={selectedModel?.providerName}>
                {selectedModel ? (
                  selectedModel.label
                ) : (
                  <a href="/admin?panel=providers">未配置模型</a>
                )}
              </span>
            </div>
          </div>
        </div>
      </main>

      <MediaPickerModal
        accept={['image', 'document']}
        canWrite={canWrite}
        csrfToken={csrfToken}
        multiple
        onClose={() => setMediaPickerOpen(false)}
        onConfirm={handleMediaConfirm}
        open={mediaPickerOpen}
        title="选择聊天附件"
      />

    </div>
  );
}

function AttachmentList({
  attachments,
  align,
}: {
  attachments: ChatAttachment[];
  align: 'start' | 'end';
}) {
  return (
    <div className={`ai-attachment-list ai-attachment-list--${align}`}>
      {attachments.map((attachment) => {
        const image = attachment.mimeType.startsWith('image/');
        return (
          <a
            className={`ai-attachment${image ? ' ai-attachment--image' : ''}`}
            href={attachment.url}
            key={attachment.id}
            rel="noreferrer noopener"
            target="_blank"
            title={attachment.filename}
          >
            {image ? (
              <img
                alt={attachment.altText || attachment.filename}
                loading="lazy"
                src={attachment.url}
              />
            ) : (
              <>
                <span className="ai-attachment-file-icon">
                  <FileText aria-hidden="true" size={16} />
                </span>
                <span className="ai-attachment-file-copy">
                  <span className="ai-attachment-name">{attachment.filename}</span>
                  <span className="ai-attachment-size">
                    {isMarkdownAttachment(attachment) ? 'Markdown · ' : ''}
                    {formatBytes(attachment.size)}
                  </span>
                </span>
              </>
            )}
          </a>
        );
      })}
    </div>
  );
}

function ExecutionTrace({ trace }: { trace: ToolTrace[] }) {
  const okCount = trace.filter((item) => item.status === 'ok').length;
  const failed = trace.some((item) => item.status === 'error');
  return (
    <details className="ai-trace">
      <summary>
        <span className={`ai-trace-dot${failed ? ' is-error' : ''}`} aria-hidden="true" />
        {failed ? '执行完成（含失败）' : '已完成'} · {trace.length} 个步骤
        {okCount > 0 && <span className="ai-trace-ok">{okCount} 项成功</span>}
      </summary>
      <ul className="ai-trace-list">
        {trace.map((tool) => (
          <li className={`is-${tool.status}`} key={tool.toolCallId}>
            {tool.status === 'ok' ? (
              <Check aria-hidden="true" size={12} />
            ) : tool.status === 'error' ? (
              <XCircle aria-hidden="true" size={12} />
            ) : (
              <LoaderCircle aria-hidden="true" className="ai-spin" size={12} />
            )}
            <span>{toolDisplayName(tool.toolName)}</span>
            {tool.errorMessage && (
              <span className="ai-trace-error" title={tool.errorMessage}>
                {tool.errorMessage}
              </span>
            )}
            {typeof tool.durationMs === 'number' && (
              <span className="ai-trace-time">{Math.max(0, Math.round(tool.durationMs))}ms</span>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
