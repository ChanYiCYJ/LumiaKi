import { KeyRound, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type SubmitEvent } from 'react';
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
  credentialSource?: 'environment' | 'database' | 'none';
  storedCredentialStatus?: 'none' | 'active' | 'locked' | 'stale';
  unavailableReason?: string;
  models: ProviderModelView[];
}

interface KeyStorageStatus {
  available: boolean;
  reason?: 'missing' | 'invalid';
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
  { value: 'openai-compatible', label: 'OpenAI-compatible' },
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
  return '操作失败，请稍后重试';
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

function statusOf(provider: ProviderView): string {
  if (!provider.enabled) return '已停用';
  if (!provider.hasApiKey) return '缺少密钥';
  return '可用';
}

function credentialSourceLabel(provider: ProviderView): string {
  if (provider.credentialSource === 'database') return '后台加密保存';
  if (provider.credentialSource === 'environment') return 'Worker Secret';
  return '未配置';
}

function credentialWarning(provider: ProviderView): string {
  if (provider.storedCredentialStatus === 'stale') {
    return provider.credentialSource === 'environment'
      ? 'Base URL 或 Secret 名称已变更，旧的后台 Key 已停用；当前继续使用 Worker Secret'
      : 'Base URL 或 Secret 名称已变更，后台保存的 Key 已停用，请重新保存';
  }
  if (provider.storedCredentialStatus === 'locked') {
    return provider.credentialSource === 'environment'
      ? '后台保存的 Key 无法解密，当前继续使用 Worker Secret'
      : '后台保存的 Key 无法解密，请检查 CREDENTIALS_ENCRYPTION_KEY 或重新保存';
  }
  return '';
}

export default function AiProvidersPanel({
  csrfToken,
  isAdmin,
}: {
  csrfToken: string;
  isAdmin: boolean;
}) {
  const [providers, setProviders] = useState<ProviderView[]>([]);
  const [keyStorage, setKeyStorage] = useState<KeyStorageStatus>({
    available: false,
    reason: 'missing',
  });
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [keyTargetId, setKeyTargetId] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [form, setForm] = useState<ProviderForm>(blankForm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiJson<{
        providers: ProviderView[];
        keyStorage?: KeyStorageStatus;
      }>('/api/ai/providers');
      setProviders(data.providers);
      setKeyStorage(data.keyStorage ?? { available: false, reason: 'missing' });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const keyTarget = providers.find((provider) => provider.id === keyTargetId) ?? null;
  const keyStorageMessage =
    keyStorage.reason === 'invalid'
      ? 'CREDENTIALS_ENCRYPTION_KEY 格式无效'
      : '尚未配置 CREDENTIALS_ENCRYPTION_KEY';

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

  function startCreate() {
    setEditingId(null);
    setKeyTargetId(null);
    setApiKey('');
    setForm(blankForm());
    setNotice(null);
    setError(null);
    setFormOpen(true);
  }

  function startEdit(provider: ProviderView) {
    setEditingId(provider.id);
    setKeyTargetId(null);
    setApiKey('');
    setForm(toForm(provider));
    setNotice(null);
    setError(null);
    setFormOpen(true);
    window.setTimeout(() => {
      document.querySelector<HTMLElement>('.ai-utility-panel-body')?.scrollTo({ top: 0 });
    }, 0);
  }

  function closeForm() {
    setFormOpen(false);
    setEditingId(null);
    setForm(blankForm());
    setNotice(null);
    setError(null);
  }

  function openKeyEditor(provider: ProviderView) {
    if (!isAdmin) return;
    setFormOpen(false);
    setEditingId(null);
    setKeyTargetId(provider.id);
    setApiKey('');
    setError(null);
    setNotice(null);
  }

  function closeKeyEditor() {
    if (keyBusy) return;
    setKeyTargetId(null);
    setApiKey('');
  }

  async function handleKeySubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAdmin || keyBusy || !keyTarget) return;
    const trimmed = apiKey.trim();
    if (trimmed.length < 8 || trimmed.length > 512) {
      setError('API Key 长度需在 8 到 512 个字符之间。');
      return;
    }
    if (!keyStorage.available) {
      setError(`无法加密保存：${keyStorageMessage}。仍可通过 Worker Secret 配置。`);
      return;
    }
    setKeyBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiJson<{ provider: ProviderView }>(
        `/api/ai/providers/${encodeURIComponent(keyTarget.id)}/credential`,
        {
          method: 'PUT',
          csrfToken,
          body: JSON.stringify({ apiKey: trimmed }),
        },
      );
      setApiKey('');
      setKeyTargetId(null);
      await load();
      setNotice(`已加密保存 ${keyTarget.name} 的 API Key；页面不再回显该 Key。`);
      window.dispatchEvent(new CustomEvent('lumia:models-changed'));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setKeyBusy(false);
    }
  }

  async function removeKey(provider: ProviderView) {
    if (!isAdmin || keyBusy) return;
    if (
      !window.confirm(
        `移除后台保存的 ${provider.name} API Key？如仍配置同名 Worker Secret，将继续使用它。`,
      )
    ) {
      return;
    }
    setKeyBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiJson(`/api/ai/providers/${encodeURIComponent(provider.id)}/credential`, {
        method: 'DELETE',
        csrfToken,
      });
      setApiKey('');
      setKeyTargetId(null);
      await load();
      setNotice(
        `已移除 ${provider.name} 后台保存的 API Key；如配置了同名 Worker Secret 会继续使用。`,
      );
      window.dispatchEvent(new CustomEvent('lumia:models-changed'));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setKeyBusy(false);
    }
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAdmin || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await apiJson<{ provider: ProviderView }>('/api/ai/providers', {
        method: 'POST',
        csrfToken,
        body: JSON.stringify(toPayload(form)),
      });
      await load();
      setEditingId(result.provider.id);
      setForm(toForm(result.provider));
      setNotice(
        result.provider.hasApiKey
          ? '已保存，现在可用于对话。'
          : `已保存。可点击“配置 Key”在后台加密保存 API Key，或在 Worker Secrets 配置 ${result.provider.secretName}。`,
      );
      window.dispatchEvent(new CustomEvent('lumia:models-changed'));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  async function toggleProvider(provider: ProviderView) {
    if (!isAdmin || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiJson('/api/ai/providers', {
        method: 'POST',
        csrfToken,
        body: JSON.stringify({
          ...toPayload(toForm(provider)),
          enabled: !provider.enabled,
        }),
      });
      await load();
      window.dispatchEvent(new CustomEvent('lumia:models-changed'));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  const usableModels = providers
    .filter((provider) => provider.enabled && provider.hasApiKey)
    .reduce(
      (total, provider) => total + provider.models.filter((model) => model.enabled).length,
      0,
    );

  return (
    <div className="ai-panel-content">
      <div className="ai-panel-toolbar">
        <p className="ai-panel-summary">
          可用模型 {usableModels} · Provider {providers.length}
        </p>
        <div className="ai-panel-toolbar-actions">
          {isAdmin && !formOpen && (
            <button className="ai-panel-icon-button" onClick={startCreate} title="新增 Provider" type="button">
              <Plus aria-hidden="true" size={15} />
            </button>
          )}
          <button
            aria-label="刷新 Provider"
            className="ai-panel-icon-button"
            onClick={() => void load()}
            type="button"
          >
            <RefreshCw aria-hidden="true" size={14} />
          </button>
        </div>
      </div>
      {error && (
        <p className="ai-panel-state ai-panel-state--error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="ai-panel-state" role="status">
          {notice}
        </p>
      )}
      {!keyStorage.available && (
        <p className="ai-panel-state">
          后台加密保存 API Key 暂不可用：{keyStorageMessage}。仍可通过 Worker Secret 配置；在
          Worker Secret 中配置 32 字节主密钥并重新部署后刷新本页即可保存，主密钥格式见部署文档。
        </p>
      )}

      {formOpen ? (
        <form className="ai-provider-form" onSubmit={handleSubmit}>
          <div className="ai-provider-form-head">
            <h3>{editingId ? '编辑 Provider' : '新增 Provider'}</h3>
            <button className="ai-panel-action" onClick={closeForm} type="button">
              返回列表
            </button>
          </div>
          <div className="ai-provider-grid">
            <label>
              <span>Provider ID</span>
              <input
                disabled={Boolean(editingId)}
                maxLength={80}
                onChange={(event) => patchForm({ id: event.target.value })}
                placeholder="custom-openai"
                required
                value={form.id}
              />
            </label>
            <label>
              <span>显示名称</span>
              <input
                maxLength={120}
                onChange={(event) => patchForm({ name: event.target.value })}
                placeholder="My endpoint"
                required
                value={form.name}
              />
            </label>
            <label>
              <span>类型</span>
              <select
                onChange={(event) => patchForm({ kind: event.target.value })}
                value={form.kind}
              >
                {KINDS.map((kind) => (
                  <option key={kind.value} value={kind.value}>
                    {kind.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Worker Secret 名称</span>
              <input
                aria-describedby="ai-provider-secret-hint"
                autoCapitalize="characters"
                autoComplete="off"
                maxLength={80}
                onChange={(event) => {
                  const next = event.target.value.toUpperCase();
                  event.target.setCustomValidity(
                    next.length > 0 && !/^[A-Z][A-Z0-9_]*$/.test(next)
                      ? '这里填写 Worker Secret 的变量名，例如 DEEPSEEK_API_KEY；不要粘贴 API Key 本身。API Key 可在保存后点击“配置 Key”，或通过 wrangler secret put / .dev.vars 配置。'
                      : '',
                  );
                  patchForm({ secretName: next });
                }}
                onInvalid={(event) => {
                  const input = event.currentTarget;
                  input.setCustomValidity(
                    input.value.length === 0
                      ? '请填写 Worker Secret 的变量名，例如 DEEPSEEK_API_KEY。'
                      : '这里填写 Worker Secret 的变量名，例如 DEEPSEEK_API_KEY；不要粘贴 API Key 本身。API Key 可在保存后点击“配置 Key”，或通过 wrangler secret put / .dev.vars 配置。',
                  );
                }}
                pattern="[A-Z][A-Z0-9_]*"
                placeholder="CUSTOM_OPENAI_API_KEY"
                required
                spellCheck={false}
                title="这里填写变量名，不是 API Key"
                value={form.secretName}
              />
              <small className="ai-provider-hint" id="ai-provider-secret-hint">
                只填变量名，不填密钥；API Key 可在保存 Provider 后在列表中配置。
              </small>
            </label>
            <label className="ai-provider-wide">
              <span>Base URL</span>
              <input
                maxLength={500}
                onChange={(event) => patchForm({ baseUrl: event.target.value })}
                placeholder="https://api.example.com/v1"
                required
                type="url"
                value={form.baseUrl}
              />
            </label>
            <label className="ai-provider-check">
              <input
                checked={form.enabled}
                onChange={(event) => patchForm({ enabled: event.target.checked })}
                type="checkbox"
              />
              启用此 Provider
            </label>
          </div>

          <div className="ai-provider-models-head">
            <h4>模型</h4>
            <button
              className="ai-panel-action"
              disabled={form.models.length >= 50}
              onClick={() => patchForm({ models: [...form.models, blankModel()] })}
              type="button"
            >
              <Plus aria-hidden="true" size={12} />
              添加模型
            </button>
          </div>
          <div className="ai-provider-models">
            {form.models.map((model, index) => (
              <div className="ai-provider-model" key={index}>
                <div className="ai-provider-model-head">
                  <span>模型 {index + 1}</span>
                  <button
                    aria-label={`移除模型 ${index + 1}`}
                    className="ai-panel-icon-button"
                    disabled={form.models.length <= 1}
                    onClick={() =>
                      patchForm({
                        models: form.models.filter((_, modelIndex) => modelIndex !== index),
                      })
                    }
                    type="button"
                  >
                    <Trash2 aria-hidden="true" size={13} />
                  </button>
                </div>
                <div className="ai-provider-model-grid">
                  <label>
                    <span>模型 ID</span>
                    <input
                      aria-label={`模型 ${index + 1} ID`}
                      onChange={(event) => patchModel(index, { id: event.target.value })}
                      placeholder="model-id"
                      required
                      value={model.id}
                    />
                  </label>
                  <label>
                    <span>显示名称</span>
                    <input
                      aria-label={`模型 ${index + 1} 名称`}
                      onChange={(event) => patchModel(index, { label: event.target.value })}
                      placeholder="同模型 ID 可留空"
                      value={model.label}
                    />
                  </label>
                  <label>
                    <span>上下文</span>
                    <input
                      aria-label={`模型 ${index + 1} 上下文窗口`}
                      min={1024}
                      onChange={(event) =>
                        patchModel(index, { contextWindow: Number(event.target.value) })
                      }
                      required
                      type="number"
                      value={model.contextWindow}
                    />
                  </label>
                  <label>
                    <span>最大输出</span>
                    <input
                      aria-label={`模型 ${index + 1} 最大输出`}
                      min={1}
                      onChange={(event) =>
                        patchModel(index, { maxOutputTokens: Number(event.target.value) })
                      }
                      required
                      type="number"
                      value={model.maxOutputTokens}
                    />
                  </label>
                </div>
                <div className="ai-provider-model-flags">
                  <label>
                    <input
                      checked={model.supportsTools}
                      onChange={(event) => patchModel(index, { supportsTools: event.target.checked })}
                      type="checkbox"
                    />
                    工具
                  </label>
                  <label>
                    <input
                      checked={model.supportsVision}
                      onChange={(event) => patchModel(index, { supportsVision: event.target.checked })}
                      type="checkbox"
                    />
                    视觉
                  </label>
                  <label>
                    <input
                      checked={model.enabled}
                      onChange={(event) => patchModel(index, { enabled: event.target.checked })}
                      type="checkbox"
                    />
                    启用
                  </label>
                </div>
              </div>
            ))}
          </div>
          <div className="ai-provider-form-actions">
            <button className="ai-panel-action" onClick={closeForm} type="button">
              取消
            </button>
            <button
              className="ai-panel-action ai-panel-action--primary"
              disabled={busy}
              type="submit"
            >
              {busy ? '正在保存…' : '保存 Provider'}
            </button>
          </div>
        </form>
      ) : loading ? (
        <p className="ai-panel-state">正在加载…</p>
      ) : providers.length === 0 ? (
        <p className="ai-panel-state">还没有 Provider。</p>
      ) : (
        <ul className="ai-panel-list">
          {providers.map((provider) => (
            <li className="ai-panel-row ai-panel-row--stacked" key={provider.id}>
              <div className="ai-panel-row-head">
                <div className="ai-panel-row-main">
                  <p className="ai-panel-row-title">
                    {provider.name}{' '}
                    <span
                      className={`ai-panel-pill${
                        provider.enabled && provider.hasApiKey ? ' is-ok' : ''
                      }`}
                    >
                      {statusOf(provider)}
                    </span>
                  </p>
                  <p className="ai-panel-row-meta">
                    {provider.kind} · {provider.models.length} 个模型 · {provider.secretName}
                  </p>
                  <p className="ai-panel-row-sub ai-provider-credential-status">
                    API Key：{credentialSourceLabel(provider)}
                    {credentialWarning(provider) ? ` · ${credentialWarning(provider)}` : ''}
                  </p>
                </div>
                {isAdmin && (
                  <div className="ai-panel-row-actions">
                    <button
                      className="ai-panel-action"
                      disabled={busy || keyBusy}
                      onClick={() => openKeyEditor(provider)}
                      type="button"
                    >
                      <KeyRound aria-hidden="true" size={12} />
                      {provider.storedCredentialStatus && provider.storedCredentialStatus !== 'none'
                        ? '更新 Key'
                        : '配置 Key'}
                    </button>
                    <button
                      className="ai-panel-action"
                      disabled={busy}
                      onClick={() => startEdit(provider)}
                      type="button"
                    >
                      编辑
                    </button>
                    <button
                      className="ai-panel-action"
                      disabled={busy}
                      onClick={() => void toggleProvider(provider)}
                      type="button"
                    >
                      {provider.enabled ? '停用' : '启用'}
                    </button>
                  </div>
                )}
              </div>
              <p className="ai-panel-row-sub ai-provider-url" title={provider.baseUrl}>
                {provider.baseUrl}
              </p>
              {keyTarget?.id === provider.id && (
                <form className="ai-provider-key-form" onSubmit={handleKeySubmit}>
                  <div className="ai-provider-key-head">
                    <div>
                      <h4>
                        <ShieldCheck aria-hidden="true" size={13} />
                        {provider.name} 的 API Key
                      </h4>
                      <p className="ai-provider-hint">
                        对应 Secret 名称 {provider.secretName}。密钥只在服务端加密保存；页面和 API
                        都不会回显。
                      </p>
                    </div>
                  </div>
                  {!keyStorage.available && (
                    <p className="ai-panel-state ai-panel-state--error" role="alert">
                      {keyStorageMessage}。请先配置 32 字节的 CREDENTIALS_ENCRYPTION_KEY，或继续使用
                      Worker Secret 配置。
                    </p>
                  )}
                  <label>
                    <span>API Key</span>
                    <input
                      autoComplete="new-password"
                      disabled={!keyStorage.available || keyBusy}
                      maxLength={512}
                      onChange={(event) => setApiKey(event.target.value)}
                      placeholder="粘贴 API Key，保存后不会回显"
                      required
                      spellCheck={false}
                      type="password"
                      value={apiKey}
                    />
                  </label>
                  <p className="ai-provider-hint">
                    保存时会用 AES-256-GCM 加密，并绑定当前 Provider、Base URL 与 Secret
                    名称；修改地址或名称后旧 Key 自动停用，需要重新保存。请确保站点使用 HTTPS。
                  </p>
                  <div className="ai-provider-form-actions">
                    {provider.storedCredentialStatus &&
                      provider.storedCredentialStatus !== 'none' && (
                        <button
                          className="ai-panel-action"
                          disabled={keyBusy}
                          onClick={() => void removeKey(provider)}
                          type="button"
                        >
                          移除已保存 Key
                        </button>
                      )}
                    <button
                      className="ai-panel-action"
                      disabled={keyBusy}
                      onClick={closeKeyEditor}
                      type="button"
                    >
                      取消
                    </button>
                    <button
                      className="ai-panel-action ai-panel-action--primary"
                      disabled={
                        keyBusy || !keyStorage.available || apiKey.trim().length < 8
                      }
                      type="submit"
                    >
                      {keyBusy ? '正在保存…' : '保存 Key'}
                    </button>
                  </div>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
