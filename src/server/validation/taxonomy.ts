import { z } from 'zod';

const nameSchema = z.string().trim().min(1).max(80);

const translatedNameSchema = z.string().trim().min(1).max(80);
const translatedDescriptionSchema = z.string().trim().max(300).nullable();

export const categoryTranslationSchema = z
  .object({
    name: translatedNameSchema.optional(),
    description: translatedDescriptionSchema.optional(),
  })
  .strict();

export const tagTranslationSchema = z
  .object({
    name: translatedNameSchema.optional(),
  })
  .strict();

export const categoryTranslationsSchema = z
  .object({
    en: categoryTranslationSchema.nullable().optional(),
    ja: categoryTranslationSchema.nullable().optional(),
  })
  .strict();

export const tagTranslationsSchema = z
  .object({
    en: tagTranslationSchema.nullable().optional(),
    ja: tagTranslationSchema.nullable().optional(),
  })
  .strict();
const slugSchema = z
  .string()
  .trim()
  .max(80)
  .refine((value) => value === '' || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value), {
    message: 'Slug 只能包含小写字母、数字和连字符',
  });

export const categoryCreateSchema = z
  .object({
    name: nameSchema,
    slug: slugSchema.optional(),
    description: z.string().trim().max(300).nullable().optional(),
    translations: categoryTranslationsSchema.optional(),
  })
  .strict();

export const categoryUpdateSchema = z
  .object({
    name: nameSchema.optional(),
    slug: slugSchema.optional(),
    description: z.string().trim().max(300).nullable().optional(),
    translations: categoryTranslationsSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.name !== undefined ||
      value.slug !== undefined ||
      value.description !== undefined ||
      value.translations !== undefined,
    { message: '至少提供一个要更新的字段' },
  );

export const tagCreateSchema = z
  .object({
    name: nameSchema,
    slug: slugSchema.optional(),
    translations: tagTranslationsSchema.optional(),
  })
  .strict();

export const tagUpdateSchema = z
  .object({
    name: nameSchema.optional(),
    slug: slugSchema.optional(),
    translations: tagTranslationsSchema.optional(),
  })
  .strict()
  .refine(
    (value) => value.name !== undefined || value.slug !== undefined || value.translations !== undefined,
    { message: '至少提供一个要更新的字段' },
  );
