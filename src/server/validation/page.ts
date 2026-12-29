import { z } from 'zod';
import {
  PAGE_TEMPLATE_IDS,
  createPageTemplateSchema,
  pageSchemaDocumentSchema,
  type PageSchemaDocument,
  type PageTemplateId,
} from '@/ai/generators/schema-generator';

export const pageSlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9][a-z0-9-]*$/, '页面路径只能包含小写字母、数字和连字符');

export const pageCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    slug: pageSlugSchema.optional(),
    locale: z.enum(['zh-CN', 'en', 'ja']).optional(),
    schema: pageSchemaDocumentSchema.optional(),
    template: z.enum(PAGE_TEMPLATE_IDS).optional(),
  })
  .strict()
  .refine((value) => !(value.schema && value.template), {
    message: 'schema 与 template 不能同时提供',
    path: ['template'],
  });

export const pageTranslationCreateSchema = z
  .object({
    locale: z.enum(['zh-CN', 'en', 'ja']),
  })
  .strict();

export const pageUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    slug: pageSlugSchema.optional(),
    schema: pageSchemaDocumentSchema.optional(),
  })
  .strict()
  .refine(
    (value) => value.title !== undefined || value.schema !== undefined || value.slug !== undefined,
    { message: '至少提供 title、slug 或 schema' },
  );

export function defaultPageSchema(title: string): PageSchemaDocument {
  return pageSchemaDocumentSchema.parse({
    version: 1,
    title,
    sections: [
      {
        type: 'richText',
        title,
        litexml: '<doc><p></p></doc>',
      },
    ],
  });
}

export function resolvePageCreateSchema(input: {
  title: string;
  locale?: 'zh-CN' | 'en' | 'ja';
  schema?: PageSchemaDocument;
  template?: PageTemplateId;
}): PageSchemaDocument {
  if (input.schema) return input.schema;
  if (input.template) {
    return createPageTemplateSchema(input.template, input.title, input.locale ?? 'zh-CN');
  }
  return defaultPageSchema(input.title);
}
