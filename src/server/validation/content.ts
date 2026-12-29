import { z } from 'zod';

export const postMetadataInputSchema = z
  .object({
    excerpt: z.string().max(1_000).optional(),
    coverImage: z.string().max(2_000).optional(),
    coverAlt: z.string().max(300).optional(),
    featured: z.boolean().optional(),
    commentsEnabled: z.boolean().optional(),
    readingMinutes: z.number().int().min(1).max(1_000).optional(),
    category: z.string().trim().max(80).nullable().optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  })
  .strict();

export const postCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    slug: z.string().trim().max(80).optional(),
    locale: z.enum(['zh-CN', 'en', 'ja']).optional(),
    lexicalState: z.unknown().optional(),
    litexml: z.string().trim().min(1).max(200_000).optional(),
    metadata: postMetadataInputSchema.optional(),
  })
  .strict();

export const postTranslationCreateSchema = z
  .object({
    locale: z.enum(['zh-CN', 'en', 'ja']),
  })
  .strict();

export const postUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    slug: z.string().trim().max(80).optional(),
    lexicalState: z.unknown().optional(),
    litexml: z.string().trim().min(1).max(200_000).optional(),
    metadata: postMetadataInputSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.title !== undefined ||
      value.slug !== undefined ||
      value.metadata !== undefined ||
      value.lexicalState !== undefined ||
      value.litexml !== undefined,
    { message: '至少提供一个要更新的字段' },
  );
