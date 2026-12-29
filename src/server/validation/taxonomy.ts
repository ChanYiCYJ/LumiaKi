import { z } from 'zod';

const nameSchema = z.string().trim().min(1).max(80);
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
  })
  .strict();

export const categoryUpdateSchema = z
  .object({
    name: nameSchema.optional(),
    slug: slugSchema.optional(),
    description: z.string().trim().max(300).nullable().optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.name !== undefined || value.slug !== undefined || value.description !== undefined,
    { message: '至少提供一个要更新的字段' },
  );

export const tagCreateSchema = z
  .object({
    name: nameSchema,
    slug: slugSchema.optional(),
  })
  .strict();

export const tagUpdateSchema = z
  .object({
    name: nameSchema.optional(),
    slug: slugSchema.optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.slug !== undefined, {
    message: '至少提供一个要更新的字段',
  });
