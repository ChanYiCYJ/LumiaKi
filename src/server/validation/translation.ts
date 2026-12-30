import { z } from 'zod';

/**
 * Shared request body for AI-assisted translation/optimization of posts and
 * pages. Provider/model selection is optional and resolved through ModelGateway.
 */
export const aiTranslationRequestSchema = z
  .object({
    locale: z.enum(['zh-CN', 'en', 'ja']),
    /** Existing target drafts are only overwritten when explicitly requested. */
    retranslate: z.boolean().default(false),
    providerId: z.string().trim().min(1).max(80).optional(),
    modelId: z.string().trim().min(1).max(160).optional(),
    optimize: z.boolean().default(true),
    useSearch: z.boolean().default(false),
    instructions: z.string().trim().max(2_000).optional(),
    searchQuery: z.string().trim().max(500).optional(),
  })
  .strict();

/** Attach an already existing independent document to a translation group. */
export const translationAttachSchema = z
  .object({
    targetId: z.string().trim().min(1).max(100),
  })
  .strict();
