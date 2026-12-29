import { z } from 'zod';

/** Only in-site paths and explicit http(s) URLs are valid page links/images. */
export function isSafePageUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#')) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const url = new URL(trimmed);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

const safeUrlString = z
  .string()
  .trim()
  .min(1)
  .max(2_000)
  .refine((value) => isSafePageUrl(value), { message: 'URL 只允许站内路径、http(s) 地址或锚点' });

/**
 * Schema-driven generative UI for pages. Only these known section types can
 * be persisted/rendered; raw HTML from a model is never accepted.
 */
export const heroSectionSchema = z
  .object({
    type: z.literal('hero'),
    heading: z.string().trim().min(1).max(160),
    subheading: z.string().trim().max(600).optional(),
    eyebrow: z.string().trim().max(80).optional(),
    imageUrl: safeUrlString.optional(),
    primaryCta: z
      .object({
        label: z.string().trim().min(1).max(60),
        href: safeUrlString,
      })
      .strict()
      .optional(),
  })
  .strict();

export const richTextSectionSchema = z
  .object({
    type: z.literal('richText'),
    title: z.string().trim().max(160).optional(),
    /** Haklex LiteXML. Validated by the document codec before persistence. */
    litexml: z.string().trim().min(1).max(100_000),
  })
  .strict();

export const featureGridSectionSchema = z
  .object({
    type: z.literal('featureGrid'),
    title: z.string().trim().max(160).optional(),
    features: z
      .array(
        z
          .object({
            title: z.string().trim().min(1).max(100),
            description: z.string().trim().min(1).max(600),
            icon: z.string().trim().max(40).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(12),
  })
  .strict();

export const ctaSectionSchema = z
  .object({
    type: z.literal('cta'),
    heading: z.string().trim().min(1).max(160),
    description: z.string().trim().max(600).optional(),
    buttonLabel: z.string().trim().min(1).max(60),
    buttonHref: safeUrlString,
  })
  .strict();

export const pageSectionSchema = z.discriminatedUnion('type', [
  heroSectionSchema,
  richTextSectionSchema,
  featureGridSectionSchema,
  ctaSectionSchema,
]);

export const pageSchemaDocumentSchema = z
  .object({
    version: z.literal(1),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().max(600).optional(),
    sections: z.array(pageSectionSchema).min(1).max(20),
  })
  .strict();

export const PAGE_SECTION_CATALOG = [
  { type: 'hero', description: 'Large opening heading, optional image and primary call to action.' },
  { type: 'richText', description: 'Haklex LiteXML article body with optional heading.' },
  { type: 'featureGrid', description: 'A grid of 1-12 short feature cards.' },
  { type: 'cta', description: 'Closing call-to-action with one button.' },
] as const;

export const PAGE_SCHEMA_EXAMPLE = {
  version: 1 as const,
  title: 'About Lumia',
  description: 'A personal blog about building with AI.',
  sections: [
    { type: 'hero' as const, heading: 'Hi, I am Lumia', subheading: 'Notes on AI-native publishing.' },
    {
      type: 'richText' as const,
      title: 'What you will find here',
      litexml: '<doc><p>Essays about AI agents, writing and the web.</p></doc>',
    },
    {
      type: 'cta' as const,
      heading: 'Read the latest posts',
      buttonLabel: 'Browse posts',
      buttonHref: '/posts',
    },
  ],
};

export function createPageSchemaSpec() {
  const schema = z.toJSONSchema(pageSchemaDocumentSchema, {
    io: 'input',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  delete schema.$schema;
  return {
    schema,
    sections: PAGE_SECTION_CATALOG.map((section) => ({ ...section })),
    example: structuredClone(PAGE_SCHEMA_EXAMPLE),
  };
}

export type PageSchemaDocument = z.output<typeof pageSchemaDocumentSchema>;
