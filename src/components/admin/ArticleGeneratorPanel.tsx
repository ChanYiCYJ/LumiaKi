import { useRef, useState } from 'react';
import type { AgentEvent } from '@/ai/types/events';
import { ApiClientError, consumeSse } from '@/lib/sse-client';

interface AvailableModel {
  providerId: string;
  providerName: string;
  modelId: string;
  label: string;
  available: boolean;
}

interface ArticleGeneratorPanelProps {
  models: AvailableModel[];
  csrfToken: string;
}

function messageOf(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error) return error.message;
  return '生成失败';
}

function asEvent(value: unknown): AgentEvent | null {
  if (!value || typeof value !== 'object' || !('type' in value)) return null;
  return value as AgentEvent;
}

/**
 * Real streaming article generation through /api/ai/generate/article. The
 * preview is the model's raw LiteXML stream; the final draft is saved server-side
 * in generations and is never published automatically.
 */
export default function ArticleGeneratorPanel({ models, csrfToken }: ArticleGeneratorPanelProps) {
  const available = models.filter((model) => model.available);
  const [topic, setTopic] = useState('');
  const [instructions, setInstructions] = useState('');
  const [tone, setTone] = useState('');
  const [targetWords, setTargetWords] = useState('');
  const [modelKey, setModelKey] = useState(
    available[0] ? `${available[0].providerId}::${available[0].modelId}` : '',
  );
  const [running, setRunning] = useState(false);
  const [preview, setPreview] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  async function stop() {
    abortRef.current?.abort();
    setRunning(false);
    setStatus('已停止生成。已完成并保存的草稿仍会出现在下方列表。');
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!topic.trim()) return;
    const selected = available.find((model) => `${model.providerId}::${model.modelId}` === modelKey);
    if (!selected) {
      setError('请先配置一个可用模型。');
      return;
    }
    setRunning(true);
    setPreview('');
    setStatus('正在连接模型并生成…');
    setDraftId(null);
    setError(null);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    let sawComplete = false;
    try {
      const response = await fetch('/api/ai/generate/article', {
        method: 'POST',
        credentials: 'same-origin',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({
          topic: topic.trim(),
          ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
          ...(tone.trim() ? { tone: tone.trim() } : {}),
          ...(targetWords.trim() ? { targetWords: Number(targetWords) } : {}),
          providerId: selected.providerId,
          modelId: selected.modelId,
        }),
      });
      await consumeSse<AgentEvent>(
        response,
        ({ data }) => {
          const event = asEvent(data);
          if (!event) return;
          if (event.type === 'generation_preview') {
            if (event.payload.streaming && typeof event.payload.preview === 'string') {
              setPreview(event.payload.preview);
              setStatus('模型正在生成 LiteXML…');
            }
            if (!event.payload.streaming && event.payload.draftId) {
              setDraftId(event.payload.draftId);
              if (typeof event.payload.title === 'string') setStatus(`已生成「${event.payload.title}」，正在保存草稿…`);
            }
          } else if (event.type === 'agent_complete') {
            sawComplete = true;
            setStatus(`已保存为生成草稿，可在下方列表中应用或丢弃。`);
            setRunning(false);
            window.dispatchEvent(new Event('lumia:generations:refresh'));
          } else if (event.type === 'agent_error') {
            sawComplete = true;
            setError(`${event.payload.message}${event.payload.code ? `（${event.payload.code}）` : ''}`);
            setRunning(false);
          } else if (event.type === 'agent_aborted') {
            sawComplete = true;
            setStatus('已停止生成。');
            setRunning(false);
          }
        },
        controller.signal,
      );
      if (!sawComplete && !controller.signal.aborted) {
        setError('生成流已结束，但没有收到完成事件。');
      }
    } catch (caught) {
      if ((caught as Error)?.name !== 'AbortError') setError(messageOf(caught));
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  }

  return (
    <section className="admin-create-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-900">AI 生成文章草稿</h2>
          <p className="mt-1 text-xs leading-5 text-zinc-500">
            通过服务端 Model Gateway 流式生成 LiteXML，最终保存为可审核的生成草稿；不会直接发布。
          </p>
        </div>
        {available.length > 0 && (
          <select
            aria-label="生成模型"
            className="admin-input h-9 w-auto max-w-[280px] py-1.5 text-xs"
            disabled={running}
            onChange={(event) => setModelKey(event.target.value)}
            value={modelKey}
          >
            {available.map((model) => {
              const value = `${model.providerId}::${model.modelId}`;
              return <option key={value} value={value}>{model.providerName} / {model.label}</option>;
            })}
          </select>
        )}
      </div>

      {available.length === 0 ? (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          尚未配置可用模型。<a className="font-medium underline" href="/admin?panel=providers">前往 Provider 配置</a>
        </div>
      ) : (
        <form className="mt-4 space-y-4" onSubmit={submit}>
          <div className="grid gap-4 md:grid-cols-2">
            <label className="space-y-1.5 md:col-span-2">
              <span className="admin-label">主题</span>
              <input className="admin-input" maxLength={300} onChange={(event) => setTopic(event.target.value)} placeholder="例如：如何为个人博客设计一个安全的 AI Agent 工作流" required value={topic} />
            </label>
            <label className="space-y-1.5 md:col-span-2">
              <span className="admin-label">补充要求（可选）</span>
              <textarea className="admin-input min-h-20 resize-y" maxLength={4000} onChange={(event) => setInstructions(event.target.value)} placeholder="读者是谁？希望覆盖哪些论点？不要写什么？" value={instructions} />
            </label>
            <label className="space-y-1.5">
              <span className="admin-label">语气（可选）</span>
              <input className="admin-input" maxLength={80} onChange={(event) => setTone(event.target.value)} placeholder="例如：克制、清晰、第一人称" value={tone} />
            </label>
            <label className="space-y-1.5">
              <span className="admin-label">目标字数（可选）</span>
              <input className="admin-input" max={8000} min={150} onChange={(event) => setTargetWords(event.target.value)} placeholder="1200" type="number" value={targetWords} />
            </label>
          </div>
          <div className="flex items-center justify-end gap-2">
            {running && <button className="admin-button admin-button-danger" onClick={() => void stop()} type="button">停止</button>}
            <button className="admin-button admin-button-primary" disabled={running || !topic.trim()} type="submit">
              {running ? '正在生成…' : '流式生成文章草稿'}
            </button>
          </div>
        </form>
      )}

      {status && <p aria-live="polite" className="mt-3 text-xs text-zinc-500" role="status">{status}</p>}
      {error && <p aria-live="assertive" className="mt-2 text-xs text-red-700" role="alert">{error}</p>}
      {draftId && (
        <p className="mt-2 text-xs text-indigo-600">
          草稿 ID：<code className="font-mono">{draftId}</code> · 已在下方列表生成，可点击「应用到新文章草稿」。
        </p>
      )}
      {preview && (
        <pre className="mt-3 max-h-64 overflow-auto rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-[11px] leading-5 text-zinc-700">{preview}</pre>
      )}
    </section>
  );
}
