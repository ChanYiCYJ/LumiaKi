import { useState } from 'react';
import type { FormEvent } from 'react';
import { ApiClientError, apiJson } from '@/lib/sse-client';
import {
  API_TOKEN_PRESETS,
  API_TOKEN_SCOPE_DEFS,
  API_TOKEN_SCOPE_NAMES,
  allowedApiTokenScopesForRole,
  isApiTokenScope,
  isApiTokenScopeAllowedForRole,
  type ApiTokenPreset,
  type ApiTokenScope,
} from '@/config/api-token-scopes';
import { roleLabel } from '@/config/account-permissions';
import { AdminIcon } from './AdminIcon';

export interface SkillAccountView {
  id: string;
  name: string;
  email: string;
  role: string;
  avatarUrl: string | null;
}

interface TokenView {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  ownerId: string | null;
  ownerName: string;
  ownerEmail: string;
  ownerRole: string | null;
}

interface IssuedState {
  id: string;
  name: string;
  token: string;
  ownerName: string;
  ownerRole: string | null;
}

interface SkillPanelProps {
  accounts: SkillAccountView[];
  currentUser: SkillAccountView;
  initialTokens: TokenView[];
  isAdmin: boolean;
  csrfToken: string;
  skillMarkdown: string;
}

type TokenAction = 'revoke' | 'delete';
type BusyState = { kind: 'create' } | { kind: TokenAction; id: string };

const EXPIRY_OPTIONS = [
  { value: '30', label: '30 天' },
  { value: '90', label: '90 天（推荐）' },
  { value: '180', label: '180 天' },
  { value: '365', label: '365 天' },
  { value: 'never', label: '永不过期' },
] as const;

const SCOPE_GROUPS: Array<{
  id: 'content' | 'site';
  label: string;
}> = [
  { id: 'content', label: '内容与媒体' },
  { id: 'site', label: '站点与 AI' },
];

const HIGH_RISK_SCOPES: readonly ApiTokenScope[] = [
  'posts:publish',
  'posts:delete',
  'pages:publish',
  'pages:delete',
  'media:delete',
  'taxonomy:delete',
  'site:write',
  'plugins:manage',
  'providers:manage',
];

const SCOPE_LABELS: Record<string, string> = Object.fromEntries(
  API_TOKEN_SCOPE_DEFS.map((definition) => [definition.scope, definition.label]),
);

function messageOf(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error) return error.message;
  return '操作失败';
}

function formatTime(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { hour12: false });
}

function isHighRiskScope(scope: ApiTokenScope): boolean {
  return HIGH_RISK_SCOPES.includes(scope);
}

function scopeLabel(scope: string): string {
  return isApiTokenScope(scope) ? (SCOPE_LABELS[scope] ?? scope) : scope;
}

function defaultScopesForRole(role: string): ApiTokenScope[] {
  const allowed = new Set(allowedApiTokenScopesForRole(role));
  const preset = API_TOKEN_PRESETS.find((item) => item.id === 'creator')?.scopes ?? [];
  const fromPreset = preset.filter((scope) => allowed.has(scope));
  if (fromPreset.length > 0) return fromPreset;
  return [...allowed];
}

function tokenTitle(token: TokenView, detail: string): string {
  const scopes =
    token.scopes.length === 0
      ? '无作用域'
      : `作用域：${token.scopes.map((scope) => `${scopeLabel(scope)} (${scope})`).join('、')}`;
  const owner = `${token.ownerName}${token.ownerEmail ? `（${token.ownerEmail}）` : ''}${
    token.ownerRole ? ` · ${roleLabel(token.ownerRole)}` : ''
  }`;
  return [
    `所属账号：${owner}`,
    `创建于 ${formatTime(token.createdAt)}`,
    `最近使用 ${formatTime(token.lastUsedAt)}`,
    detail,
    scopes,
  ].join('\n');
}

function isTokenUsable(token: TokenView): boolean {
  if (token.revokedAt) return false;
  return !(token.expiresAt && new Date(token.expiresAt).getTime() <= Date.now());
}

function tokenStatus(token: TokenView): {
  label: string;
  badgeClass: string;
  detail: string;
} {
  if (token.revokedAt) {
    return {
      label: '已撤销',
      badgeClass: 'admin-badge',
      detail: `撤销于 ${formatTime(token.revokedAt)}`,
    };
  }
  if (token.expiresAt && new Date(token.expiresAt).getTime() <= Date.now()) {
    return {
      label: '已过期',
      badgeClass: 'admin-badge admin-badge--warning',
      detail: `过期于 ${formatTime(token.expiresAt)}`,
    };
  }
  return {
    label: '可用',
    badgeClass: 'admin-badge admin-badge--success',
    detail: token.expiresAt ? `到期 ${formatTime(token.expiresAt)}` : '永不过期',
  };
}

async function loadTokens(): Promise<TokenView[]> {
  const data = await apiJson<{ tokens: TokenView[] }>('/api/admin/api-tokens');
  return data.tokens;
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the user-facing error below.
  }
  return false;
}

export default function SkillPanel({
  accounts,
  currentUser,
  initialTokens,
  isAdmin,
  csrfToken,
  skillMarkdown,
}: SkillPanelProps) {
  const [tokens, setTokens] = useState(initialTokens);
  const [name, setName] = useState('');
  const [ownerId, setOwnerId] = useState(currentUser.id);
  const [expiry, setExpiry] = useState<string>('90');
  const [selectedScopes, setSelectedScopes] = useState<ApiTokenScope[]>(() =>
    defaultScopesForRole(currentUser.role),
  );
  const [issued, setIssued] = useState<IssuedState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<BusyState | null>(null);
  const [copiedSkill, setCopiedSkill] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{
    id: string;
    kind: TokenAction;
  } | null>(null);

  const selectedOwner =
    accounts.find((account) => account.id === ownerId) ?? currentUser;
  const allowedScopes = allowedApiTokenScopesForRole(selectedOwner.role);
  const allowedScopeSet = new Set<ApiTokenScope>(allowedScopes);
  const accountOptions = accounts.length > 0 ? accounts : [currentUser];
  const activePreset = API_TOKEN_PRESETS.find(
    (preset) =>
      preset.scopes.length === selectedScopes.length &&
      preset.scopes.every((scope) => selectedScopes.includes(scope)),
  );
  const selectedHighRisk = selectedScopes.filter(isHighRiskScope);
  const expiryLabel = EXPIRY_OPTIONS.find((option) => option.value === expiry)?.label ?? expiry;
  const previewLines = skillMarkdown.split('\n').length;
  const previewKb = (skillMarkdown.length / 1024).toFixed(1);
  const usableCount = tokens.filter(isTokenUsable).length;
  const sortedTokens = [...tokens].sort(
    (first, second) => Number(!isTokenUsable(first)) - Number(!isTokenUsable(second)),
  );

  function applyPreset(preset: ApiTokenPreset) {
    if (!preset.scopes.every((scope) => allowedScopeSet.has(scope))) return;
    setSelectedScopes([...preset.scopes]);
  }

  function changeOwner(nextOwnerId: string) {
    const nextOwner = accountOptions.find((account) => account.id === nextOwnerId) ?? currentUser;
    setOwnerId(nextOwner.id);
    const nextAllowed = new Set(allowedApiTokenScopesForRole(nextOwner.role));
    setSelectedScopes((current) => {
      const kept = current.filter((scope) => nextAllowed.has(scope));
      return kept.length > 0 ? kept : defaultScopesForRole(nextOwner.role);
    });
  }

  function toggleScope(scope: ApiTokenScope) {
    if (!allowedScopeSet.has(scope)) return;
    setSelectedScopes((current) => {
      const next = current.includes(scope)
        ? current.filter((item) => item !== scope)
        : [...current, scope];
      return API_TOKEN_SCOPE_NAMES.filter((item) => next.includes(item));
    });
  }

  async function copySkill() {
    setError(null);
    setNotice(null);
    const ok = await writeClipboard(skillMarkdown);
    if (!ok) {
      setError('浏览器拒绝了剪贴板访问，请改用下载 SKILL.md。');
      return;
    }
    setNotice('Skill 文档已复制到剪贴板。');
    setCopiedSkill(true);
    window.setTimeout(() => setCopiedSkill(false), 2000);
  }

  async function copyToken() {
    if (!issued) return;
    setError(null);
    const ok = await writeClipboard(issued.token);
    if (!ok) {
      setError('浏览器拒绝了剪贴板访问，请手动选中复制令牌明文。');
      return;
    }
    setNotice('令牌已复制到剪贴板。');
    setCopiedToken(true);
    window.setTimeout(() => setCopiedToken(false), 2000);
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    const targetOwner = selectedOwner;
    if (!trimmed) {
      setError('请填写令牌名称');
      return;
    }
    if (selectedScopes.length === 0) {
      setError('至少选择一个作用域');
      return;
    }
    if (selectedScopes.some((scope) => !isApiTokenScopeAllowedForRole(targetOwner.role, scope))) {
      setError('所选作用域超出所属账号角色可授予范围，请调整后重试。');
      return;
    }
    setBusy({ kind: 'create' });
    setError(null);
    setNotice(null);
    setIssued(null);
    setCopiedToken(false);
    try {
      const payload: {
        name: string;
        ownerId: string;
        scopes: ApiTokenScope[];
        expiresInDays?: number;
      } = {
        name: trimmed,
        ownerId: targetOwner.id,
        scopes: selectedScopes,
      };
      if (expiry !== 'never') payload.expiresInDays = Number(expiry);
      const result = await apiJson<{
        token: {
          id: string;
          name: string;
          token: string;
          ownerName?: string;
          ownerRole?: string | null;
        };
      }>('/api/admin/api-tokens', {
        method: 'POST',
        csrfToken,
        body: JSON.stringify(payload),
      });
      const resultOwnerName = result.token.ownerName ?? targetOwner.name;
      const resultOwnerRole = result.token.ownerRole ?? targetOwner.role;
      const forOther = targetOwner.id !== currentUser.id;
      setIssued({
        id: result.token.id,
        name: result.token.name,
        token: result.token.token,
        ownerName: resultOwnerName,
        ownerRole: resultOwnerRole,
      });
      setCreateOpen(false);
      setNotice(
        `令牌「${result.token.name}」${forOther ? `（所属：${resultOwnerName}）` : ''}已创建，请立即复制并妥善保存。`,
      );
      setName('');
      try {
        setTokens(await loadTokens());
      } catch {
        setNotice('令牌已创建，但列表刷新失败；请刷新页面查看最新列表（请先保存上方明文）。');
      }
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  }

  async function revoke(token: TokenView) {
    setConfirmAction(null);
    setBusy({ kind: 'revoke', id: token.id });
    setError(null);
    setNotice(null);
    try {
      await apiJson(`/api/admin/api-tokens/${encodeURIComponent(token.id)}`, {
        method: 'DELETE',
        csrfToken,
      });
      setTokens(await loadTokens());
      setNotice(`令牌「${token.name}」已撤销，使用它的 Agent 会立刻收到 401。`);
      if (issued?.id === token.id) {
        setIssued(null);
        setCopiedToken(false);
      }
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  }

  async function purge(token: TokenView) {
    setConfirmAction(null);
    setBusy({ kind: 'delete', id: token.id });
    setError(null);
    setNotice(null);
    try {
      await apiJson(`/api/admin/api-tokens/${encodeURIComponent(token.id)}?permanent=1`, {
        method: 'DELETE',
        csrfToken,
      });
      setTokens(await loadTokens());
      setNotice(`令牌「${token.name}」已删除。`);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="admin-skill-panel">
      {error ? (
        <p className="admin-form-error admin-skill-feedback" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p aria-live="polite" className="admin-form-success admin-skill-feedback" role="status">
          {notice}
        </p>
      ) : null}

      <section className="admin-skill-section" aria-labelledby="skill-doc-title">
        <div className="admin-skill-doc-head">
          <div className="admin-skill-doc-copy">
            <h2 className="admin-section-title" id="skill-doc-title">
              Lumiaki Skill
            </h2>
            <p className="admin-section-description">
              复制或下载 SKILL.md 交给外部 Agent · {previewLines} 行 · {previewKb} KB
            </p>
          </div>
          <div className="admin-skill-actions">
            <button
              className="admin-btn admin-btn--primary"
              onClick={() => void copySkill()}
              type="button"
            >
              <AdminIcon name={copiedSkill ? 'check' : 'copy'} size={14} />
              {copiedSkill ? '已复制' : '复制 Skill'}
            </button>
            <a className="admin-btn" download="SKILL.md" href="/skills/lumiaki">
              <AdminIcon name="download" size={14} />
              下载 SKILL.md
            </a>
          </div>
        </div>
        <ol aria-label="导入与使用引导" className="admin-skill-onboarding">
          <li>
            <span className="admin-skill-onboarding-step">01</span>
            <div>
              <strong>导入 Skill</strong>
              <p>复制或下载 SKILL.md，交给外部 Agent 加载。</p>
            </div>
          </li>
          <li>
            <span className="admin-skill-onboarding-step">02</span>
            <div>
              <strong>配置令牌</strong>
              <p>
                新建令牌，在环境中设置 <code>LUMIAKI_BASE_URL</code> 与{' '}
                <code>LUMIAKI_API_TOKEN</code>。
              </p>
            </div>
          </li>
          <li>
            <span className="admin-skill-onboarding-step">03</span>
            <div>
              <strong>开始引导</strong>
              <p>Agent 首次运行会先验证连接，再引导导入 Markdown 或按模板创建规范文章页。</p>
            </div>
          </li>
        </ol>
      </section>

      <section className="admin-skill-section" aria-labelledby="skill-token-create-title">
        <div className="admin-skill-create-head">
          <div className="admin-skill-doc-copy">
            <h2 className="admin-section-title" id="skill-token-create-title">
              创建 API 令牌
            </h2>
            <p className="admin-section-description">
              {isAdmin
                ? '可选择令牌所属账号；作用域不能超过该账号角色上限，明文仅显示一次。'
                : '为本账号签发 Agent 令牌；作用域受账号角色上限约束，明文仅显示一次。'}
            </p>
          </div>
          <button
            aria-controls="skill-token-create-form"
            aria-expanded={createOpen}
            className="admin-btn admin-btn--sm"
            onClick={() => setCreateOpen((value) => !value)}
            type="button"
          >
            <AdminIcon name={createOpen ? 'x' : 'plus'} size={14} />
            {createOpen ? '收起' : '新建令牌'}
          </button>
        </div>

        {issued ? (
          <div aria-live="polite" className="admin-token-reveal admin-skill-reveal" role="status">
            <div className="admin-token-reveal-head">
              <p className="admin-token-reveal-title">
                令牌「{issued.name}」已创建（所属：{issued.ownerName}
                {issued.ownerRole ? ` · ${roleLabel(issued.ownerRole)}` : ''}），明文仅显示一次
              </p>
              <div className="admin-skill-reveal-actions">
                <button
                  className="admin-btn admin-btn--sm"
                  onClick={() => void copyToken()}
                  type="button"
                >
                  <AdminIcon name={copiedToken ? 'check' : 'copy'} size={13} />
                  {copiedToken ? '已复制' : '复制令牌'}
                </button>
                <button
                  className="admin-btn admin-btn--ghost admin-btn--sm"
                  onClick={() => setIssued(null)}
                  type="button"
                >
                  关闭
                </button>
              </div>
            </div>
            <pre className="admin-token-value">{issued.token}</pre>
          </div>
        ) : null}

        {createOpen ? (
          <form
            className="admin-skill-token-form"
            id="skill-token-create-form"
            onSubmit={(event) => void create(event)}
          >
            <div className="admin-skill-form-row">
              <div className="admin-field">
                <label className="admin-field-label" htmlFor="skill-token-name">
                  令牌名称
                </label>
                <input
                  autoComplete="off"
                  className="admin-input"
                  id="skill-token-name"
                  maxLength={80}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="例如 Claude Code / Codex / CI"
                  value={name}
                />
              </div>
              <div className="admin-field admin-skill-expiry-field">
                <label className="admin-field-label" htmlFor="skill-token-expiry">
                  有效期
                </label>
                <select
                  className="admin-input"
                  id="skill-token-expiry"
                  onChange={(event) => setExpiry(event.target.value)}
                  value={expiry}
                >
                  {EXPIRY_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="admin-field admin-skill-owner-field">
              <label className="admin-field-label" htmlFor="skill-token-owner">
                所属账号
              </label>
              {isAdmin ? (
                <select
                  className="admin-input"
                  id="skill-token-owner"
                  onChange={(event) => changeOwner(event.target.value)}
                  value={selectedOwner.id}
                >
                  {accountOptions.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name}（{account.email}）· {roleLabel(account.role)}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="admin-input"
                  disabled
                  id="skill-token-owner"
                  readOnly
                  value={`${currentUser.name}（${currentUser.email}）· ${roleLabel(currentUser.role)}`}
                />
              )}
              <p className="admin-field-hint">
                {isAdmin
                  ? `当前账号角色为「${roleLabel(selectedOwner.role)}」，最多可授予 ${allowedScopes.length} / ${API_TOKEN_SCOPE_NAMES.length} 项作用域；Agent API 每次请求还会按所属账号实时角色二次校验。`
                  : `子账号只能为本账号签发令牌；角色「${roleLabel(selectedOwner.role)}」最多可授予 ${allowedScopes.length} / ${API_TOKEN_SCOPE_NAMES.length} 项作用域。`}
              </p>
            </div>

            <div className="admin-skill-presets" role="group" aria-label="权限预设">
              {API_TOKEN_PRESETS.map((preset) => {
                const active = activePreset?.id === preset.id;
                const presetAllowed = preset.scopes.every((scope) => allowedScopeSet.has(scope));
                return (
                  <button
                    aria-pressed={active}
                    className={`admin-skill-preset${active ? ' is-active' : ''}${
                      preset.id === 'full' ? ' is-danger' : ''
                    }`}
                    disabled={!presetAllowed || busy?.kind === 'create'}
                    key={preset.id}
                    onClick={() => applyPreset(preset)}
                    title={
                      presetAllowed
                        ? preset.description
                        : `所属账号角色（${roleLabel(selectedOwner.role)}）不能授予该预设中的部分作用域`
                    }
                    type="button"
                  >
                    <span className="admin-skill-preset-label">{preset.label}</span>
                    <span className="admin-skill-preset-count">
                      {presetAllowed
                        ? `${preset.scopes.length} 项`
                        : `需更高角色`}
                    </span>
                  </button>
                );
              })}
              <button
                className="admin-skill-preset admin-skill-preset--clear"
                disabled={selectedScopes.length === 0 || busy?.kind === 'create'}
                onClick={() => setSelectedScopes([])}
                type="button"
              >
                清空
              </button>
            </div>

            <div className="admin-skill-scope-groups">
              {SCOPE_GROUPS.map((group) => (
                <div className="admin-skill-scope-group" key={group.id}>
                  <div className="admin-skill-scope-legend">{group.label}</div>
                  <div className="admin-skill-scope-grid">
                    {API_TOKEN_SCOPE_DEFS.filter((definition) => definition.group === group.id).map(
                      (definition) => {
                        const locked = !allowedScopeSet.has(definition.scope);
                        const checked = !locked && selectedScopes.includes(definition.scope);
                        const highRisk = isHighRiskScope(definition.scope);
                        return (
                          <label
                            className={`admin-skill-scope${checked ? ' is-checked' : ''}${
                              highRisk ? ' is-high-risk' : ''
                            }${locked ? ' is-locked' : ''}`}
                            key={definition.scope}
                            title={
                              locked
                                ? `所属账号角色（${roleLabel(selectedOwner.role)}）不可授予此作用域`
                                : definition.description
                            }
                          >
                            <input
                              checked={checked}
                              className="admin-checkbox"
                              disabled={locked || busy?.kind === 'create'}
                              name="scopes"
                              onChange={() => toggleScope(definition.scope)}
                              type="checkbox"
                              value={definition.scope}
                            />
                            <span className="admin-skill-scope-top">
                              <span className="admin-skill-scope-name">{definition.label}</span>
                              {locked ? (
                                <span className="admin-skill-scope-flag admin-skill-scope-flag--locked">
                                  角色不可授予
                                </span>
                              ) : highRisk ? (
                                <span className="admin-skill-scope-flag">高权限</span>
                              ) : null}
                              <code className="admin-skill-scope-code">{definition.scope}</code>
                            </span>
                          </label>
                        );
                      },
                    )}
                  </div>
                </div>
              ))}
            </div>

            {selectedHighRisk.length > 0 ? (
              <p className="admin-skill-warning" role="note">
                <AdminIcon name="alert" size={15} />
                <span>已选 {selectedHighRisk.length} 个高权限作用域，请只授予可信 Agent。</span>
              </p>
            ) : null}

            <div className="admin-skill-form-foot">
              <p className="admin-field-hint">
                所属 {selectedOwner.name} · {selectedScopes.length} 项 · {expiryLabel} · 明文仅显示一次
              </p>
              <button
                className="admin-btn admin-btn--primary"
                disabled={busy?.kind === 'create' || selectedScopes.length === 0}
                type="submit"
              >
                <AdminIcon name="plus" size={14} />
                {busy?.kind === 'create' ? '正在创建…' : '创建令牌'}
              </button>
            </div>
          </form>
        ) : null}
      </section>

      <section className="admin-skill-section" aria-labelledby="skill-tokens-title">
        <div className="admin-section-head">
          <h2 className="admin-section-title" id="skill-tokens-title">
            已有令牌
          </h2>
          <span className="admin-toolbar-meta">
            {tokens.length === 0 ? '暂无令牌' : `可用 ${usableCount} / ${tokens.length}`}
          </span>
        </div>
        {tokens.length === 0 ? (
          <div className="admin-empty admin-token-empty">
            <span aria-hidden="true" className="admin-empty-icon">
              <AdminIcon name="shield-check" size={16} />
            </span>
            <div>
              <p className="admin-empty-title">还没有 API 令牌</p>
              <p className="admin-empty-description">
                {isAdmin
                  ? '展开上方「新建令牌」即可为外部 Agent 签发访问凭证。'
                  : '展开上方「新建令牌」即可为本账号的外部 Agent 签发访问凭证。'}
              </p>
            </div>
          </div>
        ) : (
          <ul className="admin-token-list">
            {sortedTokens.map((token) => {
              const status = tokenStatus(token);
              const isRevoked = Boolean(token.revokedAt);
              const highRiskCount = token.scopes.filter(
                (scope) => isApiTokenScope(scope) && isHighRiskScope(scope),
              ).length;
              const activeBusyKind =
                busy && busy.kind !== 'create' && busy.id === token.id ? busy.kind : null;
              const isConfirmingRevoke =
                confirmAction?.id === token.id && confirmAction.kind === 'revoke';
              const isConfirmingDelete =
                confirmAction?.id === token.id && confirmAction.kind === 'delete';
              return (
                <li
                  className={`admin-token-item${isRevoked ? ' is-revoked' : ''}`}
                  key={token.id}
                >
                  <div
                    className="admin-token-item-main"
                    title={tokenTitle(token, status.detail)}
                  >
                    <span className="admin-skill-token-name">{token.name}</span>
                    <span className={status.badgeClass}>
                      {status.label === '可用' ? (
                        <span aria-hidden="true" className="admin-badge-dot" />
                      ) : null}
                      {status.label}
                    </span>
                    <code className="admin-token-prefix" title="令牌前缀">
                      lumi_{token.prefix}_…
                    </code>
                    {isAdmin ? (
                      <span
                        className="admin-token-owner"
                        title={`所属账号：${token.ownerName}${token.ownerEmail ? `（${token.ownerEmail}）` : ''}${token.ownerRole ? ` · ${roleLabel(token.ownerRole)}` : ''}`}
                      >
                        <AdminIcon name="user-round" size={12} />
                        {token.ownerName}
                        {token.ownerRole ? ` · ${roleLabel(token.ownerRole)}` : ''}
                      </span>
                    ) : null}
                    {highRiskCount > 0 && !isRevoked ? (
                      <span className="admin-token-risk">含 {highRiskCount} 项高权限</span>
                    ) : null}
                  </div>
                  <div className="admin-token-item-actions">
                    {isRevoked ? (
                      <button
                        aria-label={`${isConfirmingDelete ? '确认删除' : '删除'}令牌：${token.name}`}
                        className={`admin-btn admin-btn--sm ${
                          isConfirmingDelete ? 'admin-btn--danger-solid' : 'admin-btn--danger'
                        }`}
                        disabled={activeBusyKind !== null}
                        onClick={() => {
                          if (isConfirmingDelete) {
                            void purge(token);
                          } else {
                            setConfirmAction({ id: token.id, kind: 'delete' });
                            setError(null);
                            setNotice(null);
                          }
                        }}
                        title={isConfirmingDelete ? '再次点击确认彻底删除，不可恢复' : '删除已撤销令牌'}
                        type="button"
                      >
                        {activeBusyKind === 'delete' ? '正在删除…' : isConfirmingDelete ? '确认删除' : '删除'}
                      </button>
                    ) : (
                      <button
                        aria-label={`${isConfirmingRevoke ? '确认撤销' : '撤销'}令牌：${token.name}`}
                        className={`admin-btn admin-btn--sm ${
                          isConfirmingRevoke ? 'admin-btn--danger-solid' : 'admin-btn--danger'
                        }`}
                        disabled={activeBusyKind !== null}
                        onClick={() => {
                          if (isConfirmingRevoke) {
                            void revoke(token);
                          } else {
                            setConfirmAction({ id: token.id, kind: 'revoke' });
                            setError(null);
                            setNotice(null);
                          }
                        }}
                        title={isConfirmingRevoke ? '再次点击确认撤销，立即生效' : '撤销令牌'}
                        type="button"
                      >
                        {activeBusyKind === 'revoke' ? '正在撤销…' : isConfirmingRevoke ? '确认撤销' : '撤销'}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
