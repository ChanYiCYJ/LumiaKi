import { z } from 'zod';

const socialLinkSchema = z
  .object({
    label: z.string().trim().min(1).max(40),
    url: z
      .string()
      .trim()
      .max(500)
      .url()
      .refine((value) => /^https?:\/\//i.test(value), {
        message: '链接必须以 http:// 或 https:// 开头',
      }),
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

export const siteSettingsUpdateSchema = z
  .object({
    siteName: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(500).optional(),
    authorName: z.string().trim().max(80).optional(),
    defaultTheme: z.enum(['light', 'dark', 'system']).optional(),
    language: z.string().trim().min(2).max(20).optional(),
    timezone: z.string().trim().min(1).max(64).optional(),
    socialLinks: z.array(socialLinkSchema).max(12).optional(),
    gitalk: gitalkSettingsSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: '至少提供一个要更新的字段' });
