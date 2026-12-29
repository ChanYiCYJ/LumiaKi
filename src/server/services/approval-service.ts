import type { ApprovalRepository, ApprovalRecord } from '../db/approval-repository';
import type { AuditRepository } from '../db/audit-repository';
import type { ApprovalPort, ApprovalCreateInput, ApprovalVerifyInput } from '@/ai/tools/tool-guard';
import type { ApprovalStatus } from '../db/approval-repository';
import { ForbiddenError, NotFoundError } from '../http/errors';

export class ApprovalService implements ApprovalPort {
  constructor(
    private readonly repo: ApprovalRepository,
    private readonly audit?: AuditRepository,
  ) {}

  async createApproval(input: ApprovalCreateInput): Promise<{ id: string }> {
    const record = await this.repo.create({
      runId: input.runId,
      conversationId: input.conversationId ?? null,
      toolCallId: input.toolCallId,
      toolName: input.toolName,
      args: input.args,
      argsHash: input.argsHash,
      requestedBy: input.userId,
      reason: input.reason,
      ttlMinutes: 30,
    });
    try {
      await this.audit?.record({
        action: 'approval.request',
        actorId: input.userId,
        resourceType: 'approval',
        resourceId: record.id,
        metadata: { toolName: input.toolName, runId: input.runId },
      });
    } catch {
      // non-fatal
    }
    return { id: record.id };
  }

  async verifyApproval(input: ApprovalVerifyInput): Promise<boolean> {
    const record = await this.repo.findById(input.approvalId);
    if (!record || record.status !== 'approved' || record.usedAt) return false;
    if (new Date(record.expiresAt).getTime() <= Date.now()) return false;
    if (record.requestedBy !== input.userId) return false;
    if (record.toolName !== input.toolName) return false;
    if (record.argsHash !== input.argsHash) return false;
    if (record.conversationId) {
      if (!input.conversationId || record.conversationId !== input.conversationId) return false;
    } else if (record.runId !== input.runId) {
      return false;
    }
    return true;
  }

  async decide(input: {
    id: string;
    decision: 'approved' | 'rejected';
    userId: string;
    userRole: 'admin' | 'editor' | 'viewer';
  }): Promise<ApprovalRecord> {
    const existing = await this.repo.findById(input.id);
    if (!existing) throw new NotFoundError('审批不存在');
    if (existing.requestedBy !== input.userId && input.userRole !== 'admin') {
      throw new ForbiddenError('无权审批其他用户的操作');
    }
    if (existing.status !== 'pending') {
      throw new ForbiddenError(`审批当前状态为 ${existing.status}，不能再次处理`);
    }
    const updated = await this.repo.decide({
      id: input.id,
      decision: input.decision,
      decidedBy: input.userId,
    });
    if (!updated) throw new ForbiddenError('审批不存在、已过期或已被处理');
    try {
      await this.audit?.record({
        action: `approval.${input.decision}`,
        actorId: input.userId,
        resourceType: 'approval',
        resourceId: existing.id,
        metadata: { toolName: existing.toolName, requestedBy: existing.requestedBy },
      });
    } catch {
      // non-fatal
    }
    return updated;
  }

  async listPending(userId: string): Promise<ApprovalRecord[]> {
    return this.repo.list({ userId, status: 'pending' });
  }

  async listForUser(userId: string, status: ApprovalStatus): Promise<ApprovalRecord[]> {
    return this.repo.list({ userId, status });
  }

  async consumeApproval(approvalId: string): Promise<boolean> {
    return this.repo.markUsed(approvalId);
  }

  async getById(id: string): Promise<ApprovalRecord | null> {
    return this.repo.findById(id);
  }
}
