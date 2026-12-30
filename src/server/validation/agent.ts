import { z } from 'zod';
import { ForbiddenError } from '../http/errors';
import { postMetadataInputSchema, postPublishedAtInputSchema } from './content';
import { siteSettingsUpdateSchema } from './settings';

const markdownSchema = z.string().min(1).max(1_000_000);
const litexmlSchema = z.string().trim().min(1).max(200_000);

export const agentPostCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    slug: z.string().trim().max(80).optional(),
    locale: z.enum(['zh-CN', 'en', 'ja']).optional(),
    markdown: markdownSchema.optional(),
    litexml: litexmlSchema.optional(),
    lexicalState: z.unknown().optional(),
    metadata: postMetadataInputSchema.optional(),
  })
  .strict();

export const agentPostUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    slug: z.string().trim().max(80).optional(),
    markdown: markdownSchema.optional(),
    litexml: litexmlSchema.optional(),
    lexicalState: z.unknown().optional(),
    metadata: postMetadataInputSchema.optional(),
    publishedAt: postPublishedAtInputSchema.optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((item) => item !== undefined), {
    message: '至少提供一个要更新的字段',
  });

export const agentPostBatchSchema = z
  .object({
    action: z.enum(['publish', 'delete']),
    ids: z.array(z.string().trim().min(1).max(100)).min(1).max(50),
  })
  .strict();

export const agentMediaUpdateSchema = z
  .object({
    filename: z.string().trim().min(1).max(200).optional(),
    altText: z.string().trim().max(500).nullable().optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    category: z.string().trim().max(40).optional(),
    tags: z.array(z.string().trim().max(24)).max(12).optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((item) => item !== undefined), {
    message: '至少提供一个要更新的字段',
  });

export const agentListPostsQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.enum(['draft', 'published']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const agentListMediaQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  kind: z.enum(['image', 'video', 'audio', 'document']).optional(),
  category: z.string().trim().max(60).optional(),
  tag: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
});

export const agentListPagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export const agentRevisionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const agentOverviewQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
});

export const agentProviderToggleSchema = z
  .object({
    enabled: z.boolean(),
  })
  .strict();

/**
 * Agent API 永远不能通过站点设置接口写入 Gitalk clientSecret；空字符串
 * 只允许从 patch 中剥离，避免误清空后台保存的密钥。
 */
export function sanitizeAgentSettingsPatch(
  input: z.output<typeof siteSettingsUpdateSchema>,
): Record<string, unknown> {
  if (input.gitalk?.clientSecret && input.gitalk.clientSecret.trim()) {
    throw new ForbiddenError('Agent API 不允许写入 Gitalk clientSecret，请在后台设置页更新密钥');
  }
  const patch: Record<string, unknown> = { ...input };
  if (input.gitalk) {
    const { clientSecret: _secret, ...gitalk } = input.gitalk;
    if (Object.keys(gitalk).length > 0) patch.gitalk = gitalk;
    else delete patch.gitalk;
  }
  return patch;
}
