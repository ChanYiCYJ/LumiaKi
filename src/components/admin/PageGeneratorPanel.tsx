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

const SECTION_OPTIONS = [
  { value: 'hero', label: 'Hero 首屏' },
  { value: 'richText', label: '富文本' },
  { value: 'callout', label: '提示块' },
  { value: 'steps', label: '步骤列表' },
  { value: 'faq', label: '常见问题' },
  { value: 'chart', label: '数据图表' },
  { value: 'bookList', label: '书籍列表' },
  { value: 'friendLinks', label: '友情链接' },
  { value: 'cardList', label: '卡片列表' },
  { value: 'mediaGallery', label: '媒体图集' },
  { value: 'mediaShowcase', label: '媒体展示' },
  { value: 'featureGrid', label: '功能网格' },
  { value: 'cta', label: '行动号召' },
] as const;

type SectionType = (typeof SECTION_OPTIONS)[number]['value'];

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
 * Streaming page generation via /api/ai/generate/page. The server validates the
 * returned JSON against the page schema, checks LiteXML sections and saves a
 * DRAFT page; this component only navigates to the new draft on completion.
 */
export default function PageGeneratorPanel({
  models,
  csrfToken,
  onCreated,
}: {
  models: AvailableModel[];
  csrfToken: string;
  /** When provided, the host page owns navigation (Studio opens the draft). */
  onCreated?: (pageId: string) => void;
}) {
  const available = models.filter((model) => model.available);
  const [title, setTitle] = useState('');
  const [brief, setBrief] = useState('');
  const [sections, setSections] = useState<SectionType[]>(['hero', 'richText', 'cta']);
  const [modelKey, setModelKey] = useState(
    available[0] ? `${available[0].providerId}::${available[0].modelId}` : '',
  );
  const [running, setRunning] = useState(false);
  const [preview, setPreview] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const draftIdRef = useRef<string | null>(null);

  function toggleSection(section: SectionType) {
    setSections((current) =>
      current.includes(section) ? current.filter((item) => item !== section) : [...current, section],
    );
  }

  async function stop() {
    abortRef.current?.abort();
    setRunning(false);
    setStatus('已停止生成。');
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!title.trim() || !brief.trim() || sections.length === 0) return;
    const selected = available.find((model) => `${model.providerId}::${model.modelId}` === modelKey);
    if (!selected) {
      setError('请先配置一个可用模型。');
      return;
    }
    setRunning(true);
    setPreview('');
    setStatus('正在生成页面 Schema…');
    setError(null);
    draftIdRef.current = null;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const response = await fetch('/api/ai/generate/page', {
        method: 'POST',
        credentials: 'same-origin',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({
          title: title.trim(),
          brief: brief.trim(),
          sections,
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
              setStatus('模型正在生成 JSON Schema…');
            }
            if (!event.payload.streaming && event.payload.draftId) {
              draftIdRef.current = event.payload.draftId;
              setStatus('Schema 已保存为页面草稿，正在打开编辑器…');
            }
          } else if (event.type === 'agent_complete') {
            setRunning(false);
            if (draftIdRef.current) {
              if (onCreated) onCreated(draftIdRef.current);
              else window.location.assign(`/admin/studio?page=${encodeURIComponent(draftIdRef.current)}`);
            }
          } else if (event.type === 'agent_error') {
            setError(`${event.payload.message}${event.payload.code ? `（${event.payload.code}）` : ''}`);
            setRunning(false);
          } else if (event.type === 'agent_aborted') {
            setStatus('已停止生成。');
            setRunning(false);
          }
        },
        controller.signal,
      );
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
          <h2 className="text-sm font-semibold text-zinc-900">AI 生成页面草稿</h2>
          <p className="mt-1 text-xs leading-5 text-zinc-500">通过服务端生成经过校验的页面 Schema，并直接保存为草稿页面。</p>
        </div>
        {available.length > 0 && (
          <select
            aria-label="生成模型"
            className="admin-input h-9 w-auto max-w-[270px] py-1.5 text-xs"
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
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1.5">
              <span className="admin-label">页面标题</span>
              <input className="admin-input" maxLength={160} onChange={(event) => setTitle(event.target.value)} placeholder="例如：关于 Lumia" required value={title} />
            </label>
            <div className="space-y-1.5">
              <span className="admin-label">包含的区块</span>
              <div className="flex flex-wrap gap-x-4 gap-y-2 pt-1.5 text-xs text-zinc-600">
                {SECTION_OPTIONS.map((section) => (
                  <label className="flex items-center gap-1.5" key={section.value}>
                    <input checked={sections.includes(section.value)} onChange={() => toggleSection(section.value)} type="checkbox" />
                    {section.label}
                  </label>
                ))}
              </div>
            </div>
            <label className="space-y-1.5 sm:col-span-2">
              <span className="admin-label">页面简介 / 生成要求</span>
              <textarea className="admin-input min-h-24 resize-y" maxLength={4000} onChange={(event) => setBrief(event.target.value)} placeholder="这个页面面向谁？希望传达什么？需要哪些重点？" required value={brief} />
            </label>
          </div>
          <div className="flex items-center justify-end gap-2">
            {running && <button className="admin-button admin-button-danger" onClick={() => void stop()} type="button">停止</button>}
            <button className="admin-button admin-button-primary" disabled={running || !title.trim() || !brief.trim() || sections.length === 0} type="submit">
              {running ? '正在生成…' : '流式生成页面草稿'}
            </button>
          </div>
        </form>
      )}
      {status && <p aria-live="polite" className="mt-3 text-xs text-zinc-500" role="status">{status}</p>}
      {error && <p aria-live="assertive" className="mt-2 text-xs text-red-700" role="alert">{error}</p>}
      {preview && <pre className="mt-3 max-h-56 overflow-auto rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-[11px] leading-5 text-zinc-700">{preview}</pre>}
    </section>
  );
}
