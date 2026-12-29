import { z } from 'zod';
import type { ToolDefinition } from '../../types/tool';
import { defineTool, errorResult, okResult } from '../tool-interface';
import { safeJson } from './shared';

const SENSITIVE_KEY = /(secret|token|password|api.?key|credential)/i;

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY.test(key)) {
        out[key] = '[redacted]';
      } else {
        out[key] = redact(child);
      }
    }
    return out;
  }
  return value;
}

export const siteConfigPatchSchema = z
  .object({
    siteName: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(500).optional(),
    authorName: z.string().trim().max(80).optional(),
    defaultTheme: z.enum(['light', 'dark', 'system']).optional(),
    language: z.string().trim().min(2).max(20).optional(),
    timezone: z.string().trim().min(1).max(64).optional(),
    socialLinks: z
      .array(
        z
          .object({
            label: z.string().trim().min(1).max(40),
            url: z.string().trim().url().max(500),
          })
          .strict(),
      )
      .max(12)
      .optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: 'patch 不能为空' });

const getSiteConfig = defineTool({
  name: 'get_site_config',
  label: '读取站点配置',
  description: 'Read non-secret site configuration. Sensitive keys are redacted. Read-only.',
  pluginId: 'site',
  inputSchema: z.object({}).strict(),
  risk: 'read',
  permissions: ['site:read'],
  ui: { type: 'json', title: 'Site configuration' },
  execute: async (_input, ctx) => {
    const config = await ctx.services.site.getSiteConfig();
    const safe = redact(config) as Record<string, unknown>;
    return okResult(safeJson({ config: safe }), { config: safe });
  },
});

const updateSiteConfig = defineTool({
  name: 'update_site_config',
  label: '更新站点配置',
  description:
    'Update site configuration (site name, description, theme, language, social links …). HIGH RISK: the guard requires a verified human approval for this exact patch. Without approval it must not execute.',
  pluginId: 'site',
  inputSchema: z
    .object({
      patch: siteConfigPatchSchema,
      reason: z.string().trim().max(500).optional(),
    })
    .strict(),
  risk: 'high_risk',
  permissions: ['site:read', 'site:write'],
  ui: { type: 'json', title: 'Site configuration change' },
  execute: async (input, ctx) => {
    if (!ctx.approvalId) {
      return errorResult(
        'APPROVAL_REQUIRED',
        '更新站点配置需要用户明确确认，当前没有已批准的审批记录。',
      );
    }
    const applied = await ctx.services.site.applySiteConfig({
      patch: input.patch,
      actorId: ctx.actor.id,
      approvalId: ctx.approvalId,
      runId: ctx.runId,
      ...(ctx.conversationId ? { conversationId: ctx.conversationId } : {}),
      ...(input.reason ? { reason: input.reason } : {}),
    });
    const safe = redact(applied.config) as Record<string, unknown>;
    return okResult(`Site configuration updated after human approval.\n${safeJson({ config: safe })}`, {
      config: safe,
      approvalId: ctx.approvalId,
    });
  },
});

export function createSiteTools(): ToolDefinition[] {
  return [getSiteConfig, updateSiteConfig];
}
