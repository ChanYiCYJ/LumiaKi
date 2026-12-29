import { z } from 'zod';
import { FOCUS_ICON_OPTIONS, isSiteAssetUrl, type FocusIconId } from '@/config/site';
import { HOME_DEFAULT_MODULE_IDS } from '@/config/home-modules';

const socialLinkSchema = z
  .object({
    label: z.string().trim().min(1).max(40),
    url: z
      .string()
      .trim()
      .max(500)
      .refine(
        (value) =>
          (value.startsWith('/') && !value.startsWith('//')) ||
          value.startsWith('#') ||
          /^https?:\/\//i.test(value) ||
          /^mailto:/i.test(value),
        { message: '链接必须以 /、#、http(s):// 或 mailto: 开头' },
      ),
    icon: z.string().trim().max(30).optional(),
    visible: z.boolean().optional(),
  })
  .strict();

const navigationItemSchema = z
  .object({
    label: z.string().trim().min(1).max(40),
    href: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .refine(
        (value) =>
          value.startsWith('/') ||
          value.startsWith('#') ||
          /^https?:\/\//i.test(value) ||
          /^mailto:/i.test(value),
        { message: '导航链接必须以 /、#、http(s):// 或 mailto: 开头' },
      ),
  })
  .strict();

const assetUrlSchema = z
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

const focusIconSchema = z.enum(
  FOCUS_ICON_OPTIONS.map((option) => option.id) as [FocusIconId, ...FocusIconId[]],
);

const focusItemSchema = z
  .object({
    label: z.string().trim().min(1).max(40),
    icon: focusIconSchema.optional(),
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

const gitalkSettingsSchema = z
  .object({
    enabled: z.boolean().optional(),
    clientID: z.string().trim().max(200).optional(),
    clientSecret: z.string().trim().max(500).optional(),
    repo: z.string().trim().max(100).optional(),
    owner: z.string().trim().max(100).optional(),
    admin: z.string().trim().max(1_000).optional(),
    labels: z.string().trim().max(500).optional(),
    language: z.string().trim().max(20).optional(),
    proxy: z
      .string()
      .trim()
      .max(500)
      .optional()
      .refine(
        (value) =>
          !value || value.startsWith('/') || /^https?:\/\//i.test(value),
        { message: 'Gitalk 代理地址需要以 / 或 http(s):// 开头' },
      ),
    distractionFreeMode: z.boolean().optional(),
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

const localeSettingsSchema = z
  .object({
    en: localeCopySchema.optional(),
    ja: localeCopySchema.optional(),
  })
  .strict();

export const siteSettingsUpdateSchema = z
  .object({
    siteName: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(500).optional(),
    homeBio: z.string().trim().max(1_000).optional(),
    tagline: z.string().trim().max(200).optional(),
    footerNote: z.string().trim().max(500).optional(),
    logoUrl: assetUrlSchema.optional(),
    faviconUrl: assetUrlSchema.optional(),
    authorAvatar: assetUrlSchema.optional(),
    homeHeroImage: assetUrlSchema.optional(),
    homeBackgroundImage: assetUrlSchema.optional(),
    shareImage: assetUrlSchema.optional(),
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
    authorName: z.string().trim().max(80).optional(),
    multilingualEnabled: z.boolean().optional(),
    defaultTheme: z.enum(['light', 'dark', 'system']).optional(),
    backgroundTint: z
      .string()
      .trim()
      .regex(/^#[0-9a-fA-F]{6}$/, { message: '背景渐变色必须是 6 位十六进制颜色，例如 #2563eb' })
      .transform((value) => value.toLowerCase())
      .optional(),
    language: z.string().trim().min(2).max(20).optional(),
    timezone: z.string().trim().min(1).max(64).optional(),
    socialLinks: z.array(socialLinkSchema).max(24).optional(),
    navigation: z.array(navigationItemSchema).max(20).optional(),
    focus: z.array(focusItemSchema).max(12).optional(),
    localeSettings: localeSettingsSchema.optional(),
    gitalk: gitalkSettingsSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: '至少提供一个要更新的字段' });
