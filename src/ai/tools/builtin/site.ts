import { z } from 'zod';
import { FOCUS_ICON_OPTIONS, isSiteAssetUrl } from '@/config/site';
import { HOME_DEFAULT_MODULE_IDS } from '@/config/home-modules';
import type { ToolDefinition } from '../../types/tool';
import { defineTool, errorResult, okResult } from '../tool-interface';
import { safeJson } from './shared';

const SENSITIVE_KEY = /(secret|token|password|api.?key|credential)/i;

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY.test(key) && typeof child !== 'boolean') {
        out[key] = '[redacted]';
      } else {
        out[key] = redact(child);
      }
    }
    return out;
  }
  return value;
}

const assetUrl = z
  .string()
  .trim()
  .max(2_000)
  .refine(
    (value) =>
      !value ||
      (value.startsWith('/') && !value.startsWith('//')) ||
      /^https?:\/\//i.test(value),
    { message: '资源地址只允许站内路径或 http(s) 地址' },
  );
const safeLink = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(
    (value) =>
      (value.startsWith('/') && !value.startsWith('//')) ||
      value.startsWith('#') ||
      /^https?:\/\//i.test(value) ||
      /^mailto:/i.test(value),
    { message: '链接必须以 /、#、http(s):// 或 mailto: 开头' },
  );
const focusIcon = z.enum(
  FOCUS_ICON_OPTIONS.map((option) => option.id) as [string, ...string[]],
);
const socialLinkSchema = z
  .object({
    label: z.string().trim().min(1).max(40),
    url: safeLink,
    icon: z.string().trim().max(30).optional(),
    visible: z.boolean().optional(),
  })
  .strict();
const navigationItemSchema = z
  .object({
    label: z.string().trim().min(1).max(40),
    href: safeLink,
  })
  .strict();
const focusItemSchema = z
  .object({
    label: z.string().trim().min(1).max(40),
    icon: focusIcon.optional(),
    iconUrl: z
      .string()
      .trim()
      .max(2_000)
      .refine((value) => !value || isSiteAssetUrl(value), {
        message: 'Logo 地址只允许站内路径或 http(s) 地址',
      })
      .optional(),
  })
  .strict();
const localeCopySchema = z
  .object({
    siteName: z.string().trim().max(80).optional(),
    description: z.string().trim().max(500).optional(),
    homeBio: z.string().trim().max(1_000).optional(),
    tagline: z.string().trim().max(200).optional(),
    footerNote: z.string().trim().max(500).optional(),
    navigation: z.array(navigationItemSchema).max(20).optional(),
    focus: z.array(focusItemSchema).max(12).optional(),
  })
  .strict();

export const siteConfigPatchSchema = z
  .object({
    siteName: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(500).optional(),
    homeBio: z.string().trim().max(1_000).optional(),
    tagline: z.string().trim().max(200).optional(),
    footerNote: z.string().trim().max(500).optional(),
    logoUrl: assetUrl.optional(),
    faviconUrl: assetUrl.optional(),
    authorAvatar: assetUrl.optional(),
    homeHeroImage: assetUrl.optional(),
    homeBackgroundImage: assetUrl.optional(),
    shareImage: assetUrl.optional(),
    authorName: z.string().trim().max(80).optional(),
    defaultTheme: z.enum(['light', 'dark', 'system']).optional(),
    backgroundTint: z
      .string()
      .trim()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .optional(),
    language: z.string().trim().min(2).max(20).optional(),
    timezone: z.string().trim().min(1).max(64).optional(),
    homeHiddenModules: z.array(z.enum(HOME_DEFAULT_MODULE_IDS)).max(8).optional(),
    homeModuleLayout: z
      .array(
        z
          .object({
            id: z.enum(HOME_DEFAULT_MODULE_IDS),
            position: z.enum(['before', 'after']),
          })
          .strict(),
      )
      .max(8)
      .optional(),
    socialLinks: z.array(socialLinkSchema).max(24).optional(),
    navigation: z.array(navigationItemSchema).max(20).optional(),
    focus: z.array(focusItemSchema).max(12).optional(),
    localeSettings: z
      .object({
        en: localeCopySchema.optional(),
        ja: localeCopySchema.optional(),
      })
      .strict()
      .optional(),
    gitalk: z
      .object({
        enabled: z.boolean().optional(),
        clientID: z.string().trim().max(200).optional(),
        repo: z.string().trim().max(100).optional(),
        owner: z.string().trim().max(100).optional(),
        admin: z.string().trim().max(1_000).optional(),
        labels: z.string().trim().max(500).optional(),
        language: z.string().trim().max(20).optional(),
        proxy: z
          .string()
          .trim()
          .max(500)
          .refine((value) => !value || value.startsWith('/') || /^https?:\/\//i.test(value))
          .optional(),
        distractionFreeMode: z.boolean().optional(),
      })
      .strict()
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
    'Update public site configuration: branding, homepage copy, navigation, social links, writing focus, themes, homepage module layout, locale overrides and Gitalk display fields (never clientSecret). HIGH RISK: the guard requires a verified human approval for this exact patch.',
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
