import type { SiteSettingsRepository } from '../db/site-settings-repository';
import type { SiteConfigPort } from '@/ai/types/tool';
import type { ApprovalService } from './approval-service';
import { sanitizeSitePatch } from '@/ai/context/site-context';
import { hashToolArgs } from '@/ai/tools/tool-guard';
import { ForbiddenError } from '../http/errors';
import { invalidatePublicSiteConfigCache } from './public-site-config';

export class SiteConfigService implements SiteConfigPort {
  constructor(
    private readonly settings: SiteSettingsRepository,
    private readonly approvals: ApprovalService,
    private readonly env: Pick<Cloudflare.Env, 'SITE_NAME' | 'SITE_URL'>,
  ) {}

  async getSiteConfig(): Promise<Record<string, unknown>> {
    const stored = await this.settings.getAll();
    return {
      ...stored,
      ...(this.env.SITE_URL ? { siteUrl: this.env.SITE_URL } : {}),
      ...(this.env.SITE_NAME && !stored.siteName ? { siteName: this.env.SITE_NAME } : {}),
    };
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
    let safePatch: Record<string, unknown>;
    try {
      safePatch = sanitizeSitePatch(input.patch);
    } catch (error) {
      throw new ForbiddenError((error as Error).message);
    }
    if (Object.keys(safePatch).length === 0) throw new ForbiddenError('站点配置变更不能为空');
    await this.settings.setMany(safePatch, input.actorId);
    invalidatePublicSiteConfigCache();
    return { config: await this.getSiteConfig() };
  }
}
