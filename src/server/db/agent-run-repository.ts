import type { Db } from './repository';
import { isoNow, newId, parseJson, toJson } from './repository';
import type { AgentMode, AgentPermission, AgentRunStatus, AgentFinalizeReason } from '@/ai/types/agent';
import type { ModelUsage } from '@/ai/types/provider';

export interface AgentRunRecord {
  id: string;
  conversationId: string | null;
  userId: string;
  requestId: string;
  mode: AgentMode;
  permission: AgentPermission;
  providerId: string | null;
  modelId: string | null;
  status: AgentRunStatus;
  userMessage: string;
  finalContent: string | null;
  errorMessage: string | null;
  approvalId: string | null;
  abortRequested: boolean;
  turns: number;
  toolCalls: number;
  usage: Partial<ModelUsage>;
  finalizeReason: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface AgentToolCallRecord {
  id: string;
  runId: string;
  toolCallId: string;
  toolName: string;
  pluginId: string;
  risk: string;
  args: unknown;
  status: 'running' | 'succeeded' | 'failed' | 'blocked';
  result: unknown;
  errorMessage: string | null;
  durationMs: number | null;
  startedAt: string;
  finishedAt: string | null;
}

interface AgentRunRow {
  id: string;
  conversation_id: string | null;
  user_id: string;
  request_id: string;
  mode: AgentMode;
  permission: AgentPermission;
  provider_id: string | null;
  model_id: string | null;
  status: AgentRunStatus;
  user_message: string;
  final_content: string | null;
  error_message: string | null;
  approval_id: string | null;
  abort_requested: number;
  turns: number;
  tool_calls: number;
  usage_json: string;
  finalize_reason: string | null;
  started_at: string;
  finished_at: string | null;
}

interface ToolCallRow {
  id: string;
  run_id: string;
  tool_call_id: string;
  tool_name: string;
  plugin_id: string;
  risk: string;
  args_json: string;
  status: 'running' | 'succeeded' | 'failed' | 'blocked';
  result_json: string | null;
  error_message: string | null;
  duration_ms: number | null;
  started_at: string;
  finished_at: string | null;
}

function mapRun(row: AgentRunRow): AgentRunRecord {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    userId: row.user_id,
    requestId: row.request_id,
    mode: row.mode,
    permission: row.permission,
    providerId: row.provider_id,
    modelId: row.model_id,
    status: row.status,
    userMessage: row.user_message,
    finalContent: row.final_content,
    errorMessage: row.error_message,
    approvalId: row.approval_id,
    abortRequested: Number(row.abort_requested) === 1,
    turns: Number(row.turns),
    toolCalls: Number(row.tool_calls),
    usage: parseJson(row.usage_json, {}),
    finalizeReason: row.finalize_reason,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

function mapToolCall(row: ToolCallRow): AgentToolCallRecord {
  return {
    id: row.id,
    runId: row.run_id,
    toolCallId: row.tool_call_id,
    toolName: row.tool_name,
    pluginId: row.plugin_id,
    risk: row.risk,
    args: parseJson(row.args_json, null),
    status: row.status,
    result: parseJson(row.result_json, null),
    errorMessage: row.error_message,
    durationMs: row.duration_ms,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

export class AgentRunRepository {
  constructor(private readonly db: Db) {}

  async createQueued(input: {
    id: string;
    conversationId?: string | null;
    userId: string;
    requestId: string;
    mode: AgentMode;
    permission: AgentPermission;
    providerId?: string | null;
    modelId?: string | null;
    userMessage: string;
    startedAt?: string;
  }): Promise<AgentRunRecord> {
    const now = input.startedAt ?? isoNow();
    await this.db
      .prepare(
        `INSERT INTO agent_runs
          (id, conversation_id, user_id, request_id, mode, permission, provider_id, model_id, status,
           user_message, started_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`,
      )
      .bind(
        input.id,
        input.conversationId ?? null,
        input.userId,
        input.requestId,
        input.mode,
        input.permission,
        input.providerId ?? null,
        input.modelId ?? null,
        input.userMessage,
        now,
      )
      .run();
    const run = await this.getById(input.id);
    if (!run) throw new Error('Failed to create agent run');
    return run;
  }

  async markRunning(input: { runId: string; startedAt: number }): Promise<void> {
    await this.db
      .prepare("UPDATE agent_runs SET status = 'running', started_at = ? WHERE id = ? AND status = 'queued'")
      .bind(new Date(input.startedAt).toISOString(), input.runId)
      .run();
  }

  async finishRun(input: {
    runId: string;
    status: AgentRunStatus;
    finishedAt: number;
    usage: ModelUsage;
    turns: number;
    toolCalls: number;
    errorMessage?: string;
    finalizeReason?: AgentFinalizeReason | string;
    approvalId?: string;
  }): Promise<void> {
    await this.db
      .prepare(
        `UPDATE agent_runs SET status = ?, finished_at = ?, turns = ?, tool_calls = ?, usage_json = ?,
           error_message = ?, finalize_reason = ?, approval_id = COALESCE(?, approval_id)
         WHERE id = ?`,
      )
      .bind(
        input.status,
        new Date(input.finishedAt).toISOString(),
        input.turns,
        input.toolCalls,
        toJson(input.usage),
        input.errorMessage ?? null,
        input.finalizeReason ?? null,
        input.approvalId ?? null,
        input.runId,
      )
      .run();
  }

  async setFinalContent(runId: string, content: string): Promise<void> {
    await this.db
      .prepare('UPDATE agent_runs SET final_content = ? WHERE id = ?')
      .bind(content, runId)
      .run();
  }

  async requestAbort(runId: string): Promise<boolean> {
    const result = await this.db
      .prepare(
        "UPDATE agent_runs SET abort_requested = 1 WHERE id = ? AND status IN ('queued', 'running')",
      )
      .bind(runId)
      .run();
    return Number(result.meta?.changes ?? 0) > 0;
  }

  async isAbortRequested(runId: string): Promise<boolean> {
    const row = await this.db
      .prepare('SELECT abort_requested FROM agent_runs WHERE id = ?')
      .bind(runId)
      .first<{ abort_requested: number }>();
    return Number(row?.abort_requested ?? 0) === 1;
  }

  async getById(id: string): Promise<AgentRunRecord | null> {
    const row = await this.db
      .prepare('SELECT * FROM agent_runs WHERE id = ?')
      .bind(id)
      .first<AgentRunRow>();
    return row ? mapRun(row) : null;
  }

  async list(input: { userId?: string; conversationId?: string; limit?: number } = {}): Promise<AgentRunRecord[]> {
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
    let sql = 'SELECT * FROM agent_runs';
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (input.userId) {
      clauses.push('user_id = ?');
      params.push(input.userId);
    }
    if (input.conversationId) {
      clauses.push('conversation_id = ?');
      params.push(input.conversationId);
    }
    if (clauses.length) sql += ` WHERE ${clauses.join(' AND ')}`;
    sql += ' ORDER BY started_at DESC LIMIT ?';
    params.push(limit);
    const { results } = await this.db.prepare(sql).bind(...params).all<AgentRunRow>();
    return (results ?? []).map(mapRun);
  }

  async recordToolCall(input: {
    runId: string;
    toolCallId: string;
    toolName: string;
    pluginId: string;
    args: unknown;
    risk: string;
    status: 'running' | 'succeeded' | 'failed' | 'blocked';
    startedAt: number;
  }): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO agent_tool_calls
          (id, run_id, tool_call_id, tool_name, plugin_id, risk, args_json, status, started_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(run_id, tool_call_id) DO UPDATE SET
           tool_name = excluded.tool_name, plugin_id = excluded.plugin_id, risk = excluded.risk,
           args_json = excluded.args_json, status = excluded.status, started_at = excluded.started_at`,
      )
      .bind(
        newId(),
        input.runId,
        input.toolCallId,
        input.toolName,
        input.pluginId,
        input.risk,
        toJson(input.args),
        input.status,
        new Date(input.startedAt).toISOString(),
      )
      .run();
  }

  async finishToolCall(input: {
    runId: string;
    toolCallId: string;
    status: 'succeeded' | 'failed' | 'blocked';
    result?: unknown;
    errorMessage?: string;
    durationMs: number;
    finishedAt: number;
  }): Promise<void> {
    await this.db
      .prepare(
        `UPDATE agent_tool_calls SET status = ?, result_json = ?, error_message = ?, duration_ms = ?, finished_at = ?
         WHERE run_id = ? AND tool_call_id = ?`,
      )
      .bind(
        input.status,
        input.result !== undefined ? toJson(input.result) : null,
        input.errorMessage ?? null,
        input.durationMs,
        new Date(input.finishedAt).toISOString(),
        input.runId,
        input.toolCallId,
      )
      .run();
  }

  async listToolCalls(runId: string): Promise<AgentToolCallRecord[]> {
    const { results } = await this.db
      .prepare('SELECT * FROM agent_tool_calls WHERE run_id = ? ORDER BY started_at ASC, rowid ASC')
      .bind(runId)
      .all<ToolCallRow>();
    return (results ?? []).map(mapToolCall);
  }
}
