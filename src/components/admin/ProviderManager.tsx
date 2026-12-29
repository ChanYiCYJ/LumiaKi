import { useState } from 'react';
import { ApiClientError, apiJson } from '@/lib/sse-client';

interface ProviderModelView {
  id: string;
  label: string;
  contextWindow: number;
  maxOutputTokens: number;
  defaultTemperature: number;
  capabilities: { streaming: boolean; tools: boolean; vision: boolean };
  enabled: boolean;
}

interface ProviderView {
  id: string;
  name: string;
  kind: string;
  baseUrl: string;
  secretName: string;
  enabled: boolean;
  builtin: boolean;
  hasApiKey: boolean;
  models: ProviderModelView[];
  unavailableReason?: string;
}

interface ModelForm {
  id: string;
  label: string;
  contextWindow: number;
  maxOutputTokens: number;
  defaultTemperature: number;
  supportsStreaming: boolean;
  supportsTools: boolean;
  supportsVision: boolean;
  enabled: boolean;
}

interface ProviderForm {
  id: string;
  name: string;
  kind: string;
  baseUrl: string;
  secretName: string;
  enabled: boolean;
  models: ModelForm[];
}

const KINDS = [
  { value: 'openai-compatible', label: 'OpenAI-compatible（自定义网关）' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'kimi', label: 'Kimi / Moonshot' },
  { value: 'qwen', label: 'Qwen / DashScope' },
  { value: 'glm', label: 'GLM / Zhipu' },
];

function blankModel(): ModelForm {
  return {
    id: '',
    label: '',
    contextWindow: 128_000,
    maxOutputTokens: 4_096,
    defaultTemperature: 0.7,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: false,
    enabled: true,
  };
}

function blankForm(): ProviderForm {
  return {
    id: 'custom-openai',
    name: 'Custom OpenAI-compatible',
    kind: 'openai-compatible',
    baseUrl: 'https://api.example.com/v1',
    secretName: 'CUSTOM_OPENAI_API_KEY',
    enabled: true,
    models: [blankModel()],
  };
}

function messageOf(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error) return error.message;
  return '操作失败';
}

function toForm(provider: ProviderView): ProviderForm {
  return {
    id: provider.id,
    name: provider.name,
    kind: provider.kind,
    baseUrl: provider.baseUrl,
    secretName: provider.secretName,
    enabled: provider.enabled,
    models: provider.models.map((model) => ({
      id: model.id,
      label: model.label,
      contextWindow: model.contextWindow,
      maxOutputTokens: model.maxOutputTokens,
      defaultTemperature: model.defaultTemperature,
      supportsStreaming: model.capabilities.streaming,
      supportsTools: model.capabilities.tools,
      supportsVision: model.capabilities.vision,
      enabled: model.enabled,
    })),
  };
}

function toPayload(form: ProviderForm) {
  return {
    id: form.id.trim(),
    name: form.name.trim(),
    kind: form.kind,
    baseUrl: form.baseUrl.trim(),
    secretName: form.secretName.trim(),
    enabled: form.enabled,
    models: form.models.map((model) => ({
      id: model.id.trim(),
      label: model.label.trim() || model.id.trim(),
      contextWindow: Number(model.contextWindow),
      maxOutputTokens: Number(model.maxOutputTokens),
      defaultTemperature: Number(model.defaultTemperature),
      capabilities: {
        streaming: model.supportsStreaming,
        tools: model.supportsTools,
        vision: model.supportsVision,
      },
      enabled: model.enabled,
    })),
  };
}

export default function ProviderManager({
  initialProviders,
  csrfToken,
}: {
  initialProviders: ProviderView[];
  csrfToken: string;
}) {
  const [providers, setProviders] = useState<ProviderView[]>(initialProviders);
  const [form, setForm] = useState<ProviderForm>(blankForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function refresh() {
    const data = await apiJson<{ providers: ProviderView[] }>('/api/ai/providers');
    setProviders(data.providers);
  }

  function patchForm(patch: Partial<ProviderForm>) {
    setForm((current) => ({ ...current, ...patch }));
  }

  function patchModel(index: number, patch: Partial<ModelForm>) {
    setForm((current) => ({
      ...current,
      models: current.models.map((model, modelIndex) =>
        modelIndex === index ? { ...model, ...patch } : model,
      ),
    }));
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await apiJson<{ provider: ProviderView }>('/api/ai/providers', {
        method: 'POST',
        csrfToken,
        body: JSON.stringify(toPayload(form)),
      });
      await refresh();
      setEditingId(result.provider.id);
      setNotice(
        result.provider.hasApiKey
          ? `已保存 Provider「${result.provider.name}」。凭据已配置，可用于对话。`
          : `已保存 Provider「${result.provider.name}」。还需在 Worker Secrets 中配置 ${result.provider.secretName} 才能调用模型。`,
      );
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  async function toggleProvider(provider: ProviderView) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        ...toPayload(toForm(provider)),
        enabled: !provider.enabled,
      };
      await apiJson('/api/ai/providers', {
        method: 'POST',
        csrfToken,
        body: JSON.stringify(payload),
      });
      await refresh();
      setNotice(`Provider「${provider.name}」已${provider.enabled ? '停用' : '启用'}。`);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  function startEdit(provider: ProviderView) {
    setEditingId(provider.id);
    setForm(toForm(provider));
    setNotice(null);
    setError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
          {notice}
        </div>
      )}

      <div className="rounded-2xl border border-indigo-100 bg-indigo-50/70 px-4 py-3 text-xs leading-6 text-indigo-900">
        <strong>API Key 只存在于服务端。</strong>{' '}
        这里只保存 Provider 元数据和 <code>Secret 名称</code>。通过{' '}
        <code>wrangler secret put SECRET_NAME</code>（本地：<code>.dev.vars</code>）提供真实密钥；D1 和浏览器永远不会收到密钥值。
      </div>

      <section className="rounded-2xl border border-zinc-200/80 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900">{editingId ? `编辑 Provider：${editingId}` : '新增 / 更新 Provider'}</h2>
            <p className="mt-1 text-xs leading-5 text-zinc-500">
              Provider ID 对应一条配置记录；保存内置 Provider 的 ID 可以覆盖其 Base URL、Secret 名称或模型列表。
            </p>
          </div>
          {editingId && (
            <button
              className="admin-button px-3 py-1.5 text-xs"
              onClick={() => {
                setEditingId(null);
                setForm(blankForm());
                setNotice(null);
                setError(null);
              }}
              type="button"
            >
              新建配置
            </button>
          )}
        </div>

        <form className="mt-5 space-y-5" onSubmit={handleSubmit}>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <label className="space-y-1.5">
              <span className="admin-label">Provider ID</span>
              <input className="admin-input" disabled={Boolean(editingId)} maxLength={80} onChange={(event) => patchForm({ id: event.target.value })} placeholder="custom-openai" required value={form.id} />
            </label>
            <label className="space-y-1.5">
              <span className="admin-label">显示名称</span>
              <input className="admin-input" maxLength={120} onChange={(event) => patchForm({ name: event.target.value })} placeholder="My OpenAI-compatible endpoint" required value={form.name} />
            </label>
            <label className="space-y-1.5">
              <span className="admin-label">Provider 类型</span>
              <select className="admin-input" onChange={(event) => patchForm({ kind: event.target.value })} value={form.kind}>
                {KINDS.map((kind) => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
              </select>
            </label>
            <label className="space-y-1.5 md:col-span-2">
              <span className="admin-label">Base URL（OpenAI-compatible 根路径，通常以 /v1 结尾）</span>
              <input className="admin-input" maxLength={500} onChange={(event) => patchForm({ baseUrl: event.target.value })} placeholder="https://api.example.com/v1" required type="url" value={form.baseUrl} />
            </label>
            <label className="space-y-1.5">
              <span className="admin-label">Worker Secret 名称</span>
              <input className="admin-input font-mono text-xs" maxLength={80} onChange={(event) => patchForm({ secretName: event.target.value.toUpperCase() })} pattern="[A-Z][A-Z0-9_]*" placeholder="CUSTOM_OPENAI_API_KEY" required value={form.secretName} />
            </label>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-zinc-50/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div>
                <h3 className="text-xs font-semibold text-zinc-800">模型</h3>
                <p className="mt-0.5 text-[11px] text-zinc-500">模型 ID 由上游服务决定；请填写该 Provider 实际提供的模型。</p>
              </div>
              <button
                className="admin-button px-3 py-1.5 text-xs"
                disabled={form.models.length >= 50}
                onClick={() => patchForm({ models: [...form.models, blankModel()] })}
                type="button"
              >
                + 添加模型
              </button>
            </div>
            <div className="mt-3 space-y-3">
              {form.models.map((model, index) => (
                <div className="rounded-xl border border-zinc-200 bg-white p-3" key={`model-${index}`}>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
                    <label className="space-y-1 xl:col-span-2">
                      <span className="admin-label">Model ID</span>
                      <input className="admin-input py-2 font-mono text-xs" onChange={(event) => patchModel(index, { id: event.target.value })} placeholder="gpt-4.1-mini" required value={model.id} />
                    </label>
                    <label className="space-y-1">
                      <span className="admin-label">显示名</span>
                      <input className="admin-input py-2" onChange={(event) => patchModel(index, { label: event.target.value })} placeholder="自动使用 Model ID" value={model.label} />
                    </label>
                    <label className="space-y-1">
                      <span className="admin-label">Context Window</span>
                      <input className="admin-input py-2" min={1024} onChange={(event) => patchModel(index, { contextWindow: Number(event.target.value) })} required type="number" value={model.contextWindow} />
                    </label>
                    <label className="space-y-1">
                      <span className="admin-label">Max Output</span>
                      <input className="admin-input py-2" min={1} onChange={(event) => patchModel(index, { maxOutputTokens: Number(event.target.value) })} required type="number" value={model.maxOutputTokens} />
                    </label>
                    <label className="space-y-1">
                      <span className="admin-label">Temperature</span>
                      <input className="admin-input py-2" max={2} min={0} onChange={(event) => patchModel(index, { defaultTemperature: Number(event.target.value) })} required step={0.1} type="number" value={model.defaultTemperature} />
                    </label>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-zinc-600">
                    <label className="flex items-center gap-1.5"><input checked={model.supportsStreaming} onChange={(event) => patchModel(index, { supportsStreaming: event.target.checked })} type="checkbox" /> Streaming</label>
                    <label className="flex items-center gap-1.5"><input checked={model.supportsTools} onChange={(event) => patchModel(index, { supportsTools: event.target.checked })} type="checkbox" /> Tool calling</label>
                    <label className="flex items-center gap-1.5"><input checked={model.supportsVision} onChange={(event) => patchModel(index, { supportsVision: event.target.checked })} type="checkbox" /> Vision</label>
                    <label className="flex items-center gap-1.5"><input checked={model.enabled} onChange={(event) => patchModel(index, { enabled: event.target.checked })} type="checkbox" /> 启用</label>
                    <button
                      className="ml-auto text-xs font-medium text-red-600 disabled:cursor-not-allowed disabled:text-zinc-300"
                      disabled={form.models.length <= 1}
                      onClick={() => patchForm({ models: form.models.filter((_, modelIndex) => modelIndex !== index) })}
                      type="button"
                    >
                      移除模型
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-xs text-zinc-600">
              <input checked={form.enabled} onChange={(event) => patchForm({ enabled: event.target.checked })} type="checkbox" />
              启用此 Provider
            </label>
            <button className="admin-button admin-button-primary ml-auto" disabled={busy} type="submit">
              {busy ? '正在保存…' : editingId ? '保存 Provider 配置' : '添加 Provider'}
            </button>
          </div>
        </form>
      </section>

      <section className="space-y-3">
        <div className="flex items-end justify-between">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900">已配置的 Provider</h2>
            <p className="mt-1 text-xs text-zinc-500">只有已启用且 Worker Secret 存在对应密钥的模型才能调用。</p>
          </div>
        </div>
        {providers.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-zinc-300 bg-white px-5 py-10 text-center text-sm text-zinc-500">还没有 Provider。</p>
        ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            {providers.map((provider) => (
              <article className="rounded-2xl border border-zinc-200/80 bg-white p-4" key={provider.id}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-zinc-900">{provider.name}</h3>
                      <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500">{provider.id}</span>
                      {provider.builtin && <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-600">内置</span>}
                    </div>
                    <p className="mt-1 break-all font-mono text-[11px] text-zinc-400">{provider.baseUrl}</p>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${provider.unavailableReason ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>
                    {provider.unavailableReason ?? '可用'}
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-zinc-500">
                  <span className="rounded-lg bg-zinc-50 px-2 py-1 font-mono">Secret: {provider.secretName}</span>
                  <span className={`rounded-lg px-2 py-1 font-medium ${provider.hasApiKey ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                    {provider.hasApiKey ? 'Secret 已配置' : '缺少 Secret'}
                  </span>
                  <span className={`rounded-lg px-2 py-1 font-medium ${provider.enabled ? 'bg-indigo-50 text-indigo-700' : 'bg-zinc-100 text-zinc-500'}`}>
                    {provider.enabled ? '已启用' : '已停用'}
                  </span>
                </div>
                {!provider.hasApiKey && (
                  <p className="mt-3 rounded-lg bg-zinc-50 px-3 py-2 text-[11px] leading-5 text-zinc-500">
                    配置密钥：<code className="break-all">wrangler secret put {provider.secretName}</code>
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {provider.models.map((model) => (
                    <span key={model.id} className={`rounded-lg border px-2 py-1 font-mono text-[11px] ${model.enabled ? 'border-zinc-200 text-zinc-600' : 'border-dashed border-zinc-200 text-zinc-300 line-through'}`}>
                      {model.id}
                    </span>
                  ))}
                </div>
                <div className="mt-4 flex justify-end gap-2">
                  <button className="admin-button px-3 py-1.5 text-xs" disabled={busy} onClick={() => startEdit(provider)} type="button">编辑</button>
                  <button className="admin-button px-3 py-1.5 text-xs" disabled={busy} onClick={() => void toggleProvider(provider)} type="button">
                    {provider.enabled ? '停用' : '启用'}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
