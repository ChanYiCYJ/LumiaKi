import type { SiteSettingsRepository } from '../db/site-settings-repository';
import type { SiteConfigPort } from '@/ai/types/tool';
import type { ApprovalService } from './approval-service';
import { hashToolArgs } from '@/ai/tools/tool-guard';
import { ForbiddenError } from '../http/errors';
import { AdminSiteSettingsService } from './site-settings-service';
import { siteSettingsUpdateSchema } from '../validation/settings';
import { sanitizeAgentSettingsPatch } from '../validation/agent';

export class SiteConfigService implements SiteConfigPort {
  constructor(
    private readonly settings: SiteSettingsRepository,
    private readonly approvals: ApprovalService,
    private readonly env: Cloudflare.Env,
  ) {}

  async getSiteConfig(): Promise<Record<string, unknown>> {
    const service = new AdminSiteSettingsService(this.settings, this.env);
    return (await service.get()).settings as unknown as Record<string, unknown>;
  }

  async applySiteConfig(input: {
    patch: Record<string, unknown>;
    actorId: string;
    approvalId: string;
    runId: string;
    conversationId?: string;
    reason?: string;
  }): Promise<{ config: Record<string, unknown> }> {
    // Defense in depth: ToolGuard already verified the approval, but the service
    // verifies again against the exact {patch, reason} payload it is about to
    // apply. This prevents reuse for a different payload or user.
    const argsForApproval = {
      patch: input.patch,
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
    };
    const argsHash = await hashToolArgs(argsForApproval);
    const verified = await this.approvals.verifyApproval({
      approvalId: input.approvalId,
      runId: input.runId,
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      toolName: 'update_site_config',
      argsHash,
      userId: input.actorId,
    });
    if (!verified) {
      throw new ForbiddenError('站点配置变更缺少有效的人类审批或参数不匹配');
    }
    const parsed = siteSettingsUpdateSchema.safeParse(input.patch);
    if (!parsed.success) {
      throw new ForbiddenError('站点配置变更参数不合法');
    }
    const safePatch = sanitizeAgentSettingsPatch(parsed.data);
    if (Object.keys(safePatch).length === 0) throw new ForbiddenError('站点配置变更不能为空');
    const service = new AdminSiteSettingsService(this.settings, this.env);
    const config = await service.save(safePatch, input.actorId);
    return { config: config as unknown as Record<string, unknown> };
  }
}
