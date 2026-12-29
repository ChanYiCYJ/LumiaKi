import { useState } from 'react';
import { ApiClientError, apiJson } from '@/lib/sse-client';

interface PluginView {
  id: string;
  name: string;
  version: string;
  description: string;
  builtin: boolean;
  enabled: boolean;
  permissions: string[];
  toolNames: string[];
}

const EXAMPLE_MANIFEST = {
  id: 'seo-pack',
  name: 'SEO Pack',
  version: '1.0.0',
  description: 'Adds a safe declarative alias of the built-in SEO/readability audit.',
  tools: [
    {
      name: 'seo_review',
      toolRef: 'seo_audit',
      label: 'SEO Review',
      description: 'Run the vetted SEO audit under a pack-specific tool name.',
    },
  ],
  permissions: ['content:read'],
  promptLines: 'When writing or reviewing search-focused content, use seo_review to inspect real post metrics.',
  enabledByDefault: true,
};

function messageOf(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error) return error.message;
  return '操作失败';
}

export default function PluginsManager({
  initialPlugins,
  csrfToken,
}: {
  initialPlugins: PluginView[];
  csrfToken: string;
}) {
  const [plugins, setPlugins] = useState(initialPlugins);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [manifestText, setManifestText] = useState('');
  const [registering, setRegistering] = useState(false);

  async function refresh() {
    const data = await apiJson<{ plugins: PluginView[] }>('/api/plugins');
    setPlugins(data.plugins);
  }

  async function toggle(plugin: PluginView) {
    setBusyId(plugin.id);
    setError(null);
    setNotice(null);
    try {
      const action = plugin.enabled ? 'disable' : 'enable';
      await apiJson(`/api/plugins/${encodeURIComponent(plugin.id)}/${action}`, {
        method: 'POST',
        csrfToken,
      });
      await refresh();
      setNotice(`插件「${plugin.name}」已${plugin.enabled ? '停用' : '启用'}。下一次 AI 运行会使用新的插件状态。`);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusyId(null);
    }
  }

  async function register(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(manifestText);
    } catch {
      setError('Manifest 不是合法的 JSON。');
      return;
    }
    setRegistering(true);
    try {
      const result = await apiJson<{ plugin: { id: string } }>('/api/plugins/declarative', {
        method: 'POST',
        csrfToken,
        body: JSON.stringify({ manifest: parsed }),
      });
      await refresh();
      setNotice(`声明式插件「${result.plugin.id}」已注册。它只能安全地复用内置工具，不会执行任意代码。`);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setRegistering(false);
    }
  }

  return (
    <div className="space-y-5">
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">{error}</div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">{notice}</div>
      )}

      <div className="rounded-2xl border border-indigo-100 bg-indigo-50/70 px-4 py-3 text-xs leading-6 text-indigo-900">
        <strong>插件是可审计的能力包。</strong>{' '}
        第一阶段只加载编译进 Worker 的可信插件，以及 D1 中的声明式 Manifest；系统不会使用 <code>eval</code>、<code>new Function</code> 或动态执行第三方 JavaScript。禁用插件会立即移除其工具。
      </div>

      <section className="grid gap-4 xl:grid-cols-2">
        {plugins.map((plugin) => (
          <article className="rounded-2xl border border-zinc-200/80 bg-white p-5" key={plugin.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-zinc-900">{plugin.name}</h2>
                  <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500">{plugin.id}</span>
                  <span className="rounded-full bg-zinc-50 px-2 py-0.5 text-[10px] text-zinc-400">v{plugin.version}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${plugin.builtin ? 'bg-indigo-50 text-indigo-600' : 'bg-violet-50 text-violet-600'}`}>
                    {plugin.builtin ? '内置可信' : '声明式'}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-5 text-zinc-500">{plugin.description}</p>
              </div>
              <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ${plugin.enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-zinc-100 text-zinc-500'}`}>
                {plugin.enabled ? '已启用' : '已停用'}
              </span>
            </div>
            <div className="mt-4">
              <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-400">Tools</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {plugin.toolNames.length === 0 ? (
                  <span className="text-xs text-zinc-400">没有注册工具</span>
                ) : (
                  plugin.toolNames.map((tool) => (
                    <span className="rounded-lg bg-zinc-50 px-2 py-1 font-mono text-[11px] text-zinc-600" key={tool}>{tool}</span>
                  ))
                )}
              </div>
            </div>
            <div className="mt-3">
              <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-400">Permissions</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {plugin.permissions.map((permission) => (
                  <span className="rounded-lg bg-indigo-50/60 px-2 py-1 font-mono text-[11px] text-indigo-700" key={permission}>{permission}</span>
                ))}
              </div>
            </div>
            <div className="mt-4 flex justify-end">
              <button
                className={plugin.enabled ? 'admin-button admin-button-danger px-3 py-1.5 text-xs' : 'admin-button admin-button-primary px-3 py-1.5 text-xs'}
                disabled={busyId === plugin.id}
                onClick={() => void toggle(plugin)}
                type="button"
              >
                {busyId === plugin.id ? '处理中…' : plugin.enabled ? '停用插件' : '启用插件'}
              </button>
            </div>
          </article>
        ))}
      </section>

      <details className="rounded-2xl border border-zinc-200/80 bg-white">
        <summary className="cursor-pointer list-none px-5 py-4">
          <span className="text-sm font-semibold text-zinc-900">注册声明式插件（无代码）</span>
          <span className="ml-2 text-xs text-zinc-400">Manifest → 校验 → D1</span>
        </summary>
        <form className="border-t border-zinc-100 p-5" onSubmit={register}>
          <p className="text-xs leading-6 text-zinc-500">
            声明式插件只能通过 <code>toolRef</code> 引用内置可信工具，并声明自己的权限与提示词；它不能携带可执行源码。
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className="admin-button px-3 py-1.5 text-xs"
              onClick={() => setManifestText(JSON.stringify(EXAMPLE_MANIFEST, null, 2))}
              type="button"
            >
              填入示例
            </button>
          </div>
          <textarea
            aria-label="声明式插件 Manifest"
            className="admin-input mt-3 min-h-64 resize-y font-mono text-xs leading-5"
            onChange={(event) => setManifestText(event.target.value)}
            placeholder={'{\n  "id": "my-pack",\n  "name": "My Pack",\n  "version": "1.0.0",\n  "description": "…",\n  "tools": [{ "name": "my_tool", "toolRef": "seo_audit" }],\n  "permissions": ["content:read"]\n}'}
            spellCheck={false}
            value={manifestText}
          />
          <div className="mt-3 flex justify-end">
            <button className="admin-button admin-button-primary" disabled={registering || !manifestText.trim()} type="submit">
              {registering ? '正在注册…' : '注册声明式插件'}
            </button>
          </div>
        </form>
      </details>
    </div>
  );
}
