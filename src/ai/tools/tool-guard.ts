import type { AgentRunStatus } from '../types/agent';
import type { ToolActor, ToolContext, ToolPermission } from '../types/tool';
import type { ToolRegistry } from './tool-registry';

export interface ApprovalCreateInput {
  runId: string;
  conversationId?: string;
  toolCallId: string;
  toolName: string;
  args: unknown;
  argsHash: string;
  userId: string;
  reason: string;
}

export interface ApprovalVerifyInput {
  approvalId: string;
  runId: string;
  conversationId?: string;
  toolCallId?: string;
  toolName: string;
  argsHash: string;
  userId: string;
}

/**
 * Application-layer approval service. The AI Core never touches D1 directly.
 */
export interface ApprovalPort {
  createApproval(input: ApprovalCreateInput): Promise<{ id: string }>;
  verifyApproval(input: ApprovalVerifyInput): Promise<boolean>;
  /** Mark an approved operation as executed so it cannot be replayed. */
  consumeApproval?(approvalId: string): Promise<boolean>;
}

export type GuardDecision =
  | { allowed: true }
  | {
      allowed: false;
      code:
        | 'TOOL_NOT_FOUND'
        | 'TOOL_DISABLED'
        | 'PERMISSION_DENIED'
        | 'READ_ONLY_RUN'
        | 'PLUGIN_BLOCKED'
        | 'APPROVAL_REQUIRED'
        | 'APPROVAL_INVALID';
      reason: string;
      approvalRequired?: boolean;
      approvalId?: string;
    };

const ADMIN_PERMISSIONS: readonly ToolPermission[] = [
  'content:read',
  'content:write',
  'page:read',
  'page:write',
  'media:read',
  'media:write',
  'site:read',
  'site:write',
  'plugins:read',
  'plugins:manage',
  'providers:manage',
  'admin:manage',
  'approvals:decide',
  'web:search',
];

export function permissionsForRole(role: ToolActor['role']): readonly ToolPermission[] {
  if (role === 'admin') return ADMIN_PERMISSIONS;
  if (role === 'editor') {
    return [
      'content:read',
      'content:write',
      'page:read',
      'page:write',
      'media:read',
      'media:write',
      'site:read',
      'plugins:read',
      'web:search',
    ];
  }
  return ['content:read', 'page:read', 'media:read', 'site:read', 'plugins:read'];
}

/**
 * Stable JSON hashing input for approval binding. Reordering object keys cannot
 * let a model reuse an approval for a different tool argument payload.
 */
export function stableStringify(value: unknown): string {
  const seen = new WeakSet<object>();
  const normalize = (input: unknown): unknown => {
    if (input === null || typeof input !== 'object') return input;
    if (seen.has(input as object)) return '[Circular]';
    seen.add(input as object);
    if (Array.isArray(input)) return input.map(normalize);
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(input as Record<string, unknown>).sort()) {
      out[key] = normalize((input as Record<string, unknown>)[key]);
    }
    return out;
  };
  return JSON.stringify(normalize(value ?? null));
}

export async function hashToolArgs(value: unknown): Promise<string> {
  const data = new TextEncoder().encode(stableStringify(value));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export interface ToolGuardOptions {
  registry: ToolRegistry;
  permissions?: (actor: ToolActor) => readonly ToolPermission[];
  approvals?: ApprovalPort;
  pluginGuard?: (ctx: ToolContext, toolName: string) => string | undefined;
  /** Optional allowlist of tool names; used by read-only/other policies. */
  allowedTools?: readonly string[];
}

export interface GuardCheckInput {
  toolName: string;
  args: unknown;
  ctx: ToolContext;
  /** Create a pending approval record when approval is missing. */
  requestApproval?: boolean;
}

/**
 * Central permission guard. Checks are repeated by both the pi runtime's
 * beforeToolCall hook and ToolExecutor (defense in depth).
 */
export class ToolGuard {
  private readonly registry: ToolRegistry;
  private readonly permissionsFor: (actor: ToolActor) => readonly ToolPermission[];
  private readonly approvals?: ApprovalPort;
  private readonly pluginGuard?: (ctx: ToolContext, toolName: string) => string | undefined;
  private readonly allowedTools?: ReadonlySet<string>;

  constructor(options: ToolGuardOptions) {
    this.registry = options.registry;
    this.permissionsFor = options.permissions ?? ((actor) => permissionsForRole(actor.role));
    this.approvals = options.approvals;
    this.pluginGuard = options.pluginGuard;
    this.allowedTools = options.allowedTools ? new Set(options.allowedTools) : undefined;
  }

  async check(input: GuardCheckInput): Promise<GuardDecision> {
    const tool = this.registry.get(input.toolName);
    if (!tool) {
      return {
        allowed: false,
        code: 'TOOL_NOT_FOUND',
        reason: `工具未注册或当前插件已禁用: ${input.toolName}`,
      };
    }
    if (this.allowedTools && !this.allowedTools.has(tool.name)) {
      return {
        allowed: false,
        code: 'TOOL_DISABLED',
        reason: `当前运行未启用工具: ${tool.name}`,
      };
    }
    const granted = new Set(this.permissionsFor(input.ctx.actor));
    for (const permission of tool.permissions) {
      if (!granted.has(permission)) {
        return {
          allowed: false,
          code: 'PERMISSION_DENIED',
          reason: `当前账号缺少权限 ${permission}，无法调用 ${tool.name}`,
        };
      }
    }
    if (input.ctx.permission === 'read' && tool.risk !== 'read') {
      return {
        allowed: false,
        code: 'READ_ONLY_RUN',
        reason: `当前为只读运行，禁止调用写入工具 ${tool.name}`,
      };
    }
    if (this.pluginGuard) {
      const pluginReason = this.pluginGuard(input.ctx, tool.name);
      if (pluginReason) {
        return {
          allowed: false,
          code: 'PLUGIN_BLOCKED',
          reason: pluginReason,
        };
      }
    }
    if (tool.risk !== 'high_risk') return { allowed: true };

    // High-risk operations require a human approval bound to this exact tool
    // call, arguments, run, and user. A model-provided boolean is never enough.
    const argsHash = await hashToolArgs(input.args);
    if (input.ctx.approvalId) {
      if (!this.approvals) {
        return {
          allowed: false,
          code: 'APPROVAL_INVALID',
          reason: '当前未配置审批服务，无法执行高风险操作。',
        };
      }
      const verified = await this.approvals.verifyApproval({
        approvalId: input.ctx.approvalId,
        runId: input.ctx.runId,
        ...(input.ctx.conversationId ? { conversationId: input.ctx.conversationId } : {}),
        ...(input.ctx.toolCallId ? { toolCallId: input.ctx.toolCallId } : {}),
        toolName: tool.name,
        argsHash,
        userId: input.ctx.actor.id,
      });
      if (!verified) {
        return {
          allowed: false,
          code: 'APPROVAL_INVALID',
          reason: '该操作的人类审批不存在、已失效、与当前参数不匹配或已被使用。',
        };
      }
      return { allowed: true };
    }

    const reason = `高风险操作 ${tool.name} 需要用户明确确认（run ${input.ctx.runId}）。`;
    if (!this.approvals || input.requestApproval === false) {
      return {
        allowed: false,
        code: 'APPROVAL_REQUIRED',
        reason,
        approvalRequired: true,
      };
    }
    const created = await this.approvals.createApproval({
      runId: input.ctx.runId,
      ...(input.ctx.conversationId ? { conversationId: input.ctx.conversationId } : {}),
      toolCallId: input.ctx.toolCallId ?? `run:${input.ctx.runId}`,
      toolName: tool.name,
      args: input.args,
      argsHash,
      userId: input.ctx.actor.id,
      reason,
    });
    return {
      allowed: false,
      code: 'APPROVAL_REQUIRED',
      reason,
      approvalRequired: true,
      approvalId: created.id,
    };
  }

  async consumeApproval(approvalId: string): Promise<boolean> {
    if (!this.approvals?.consumeApproval) return false;
    return this.approvals.consumeApproval(approvalId);
  }
}

export function guardDeniedStatus(decision: GuardDecision): AgentRunStatus | undefined {
  return decision.allowed ? undefined : decision.approvalRequired ? 'awaiting_approval' : undefined;
}
