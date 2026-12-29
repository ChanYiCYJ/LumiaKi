import { z } from 'zod';
import type { ToolDefinition } from '../../types/tool';
import { defineTool, errorResult, okResult } from '../tool-interface';
import { safeJson } from './shared';

const listTaxonomy = defineTool({
  name: 'list_taxonomy',
  label: '列出分类与标签',
  description:
    'List all categories and tags with their ids, slugs and post counts. Read-only. Use before assigning taxonomy through update_post.',
  pluginId: 'taxonomy',
  inputSchema: z.object({}).strict(),
  risk: 'read',
  permissions: ['content:read'],
  ui: { type: 'json', title: 'Categories and tags' },
  execute: async (_input, ctx) => {
    const [categories, tags] = await Promise.all([
      ctx.services.taxonomy.listCategories(),
      ctx.services.taxonomy.listTags(),
    ]);
    const data = {
      categories,
      tags,
      count: { categories: categories.length, tags: tags.length },
    };
    return okResult(safeJson(data), data);
  },
});

const createCategory = defineTool({
  name: 'create_category',
  label: '创建分类',
  description:
    'Create a new blog category (or reuse an existing one if the name already exists). Writes real taxonomy data; returns the category id and slug.',
  pluginId: 'taxonomy',
  inputSchema: z
    .object({
      name: z.string().trim().min(1).max(80),
      slug: z
        .string()
        .trim()
        .min(1)
        .max(80)
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
        .optional(),
      description: z.string().trim().max(500).optional(),
    })
    .strict(),
  risk: 'draft_write',
  permissions: ['content:read', 'content:write'],
  ui: { type: 'json', title: 'Category' },
  execute: async (input, ctx) => {
    const existing = await ctx.services.taxonomy.listCategories();
    const duplicate = existing.find(
      (category) =>
        category.name.toLowerCase() === input.name.toLowerCase() ||
        (input.slug ? category.slug === input.slug : false),
    );
    if (duplicate) {
      return okResult(
        `Category "${duplicate.name}" already exists (id=${duplicate.id}, slug=${duplicate.slug}).`,
        duplicate,
      );
    }
    const category = await ctx.services.taxonomy.createCategory(input);
    return okResult(
      `Created category "${category.name}" (id=${category.id}, slug=${category.slug}).`,
      category,
    );
  },
});

const createTag = defineTool({
  name: 'create_tag',
  label: '创建标签',
  description:
    'Create a new blog tag (or reuse an existing one if the name already exists). Returns the tag id and slug.',
  pluginId: 'taxonomy',
  inputSchema: z
    .object({
      name: z.string().trim().min(1).max(80),
      slug: z
        .string()
        .trim()
        .min(1)
        .max(80)
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
        .optional(),
    })
    .strict(),
  risk: 'draft_write',
  permissions: ['content:read', 'content:write'],
  ui: { type: 'json', title: 'Tag' },
  execute: async (input, ctx) => {
    const existing = await ctx.services.taxonomy.listTags();
    const duplicate = existing.find(
      (tag) =>
        tag.name.toLowerCase() === input.name.toLowerCase() ||
        (input.slug ? tag.slug === input.slug : false),
    );
    if (duplicate) {
      return okResult(
        `Tag "${duplicate.name}" already exists (id=${duplicate.id}, slug=${duplicate.slug}).`,
        duplicate,
      );
    }
    const tag = await ctx.services.taxonomy.createTag(input);
    return okResult(`Created tag "${tag.name}" (id=${tag.id}, slug=${tag.slug}).`, tag);
  },
});

const updateCategory = defineTool({
  name: 'update_category',
  label: '修改分类',
  description:
    'Update a category by id. Provide at least one of name, slug or description. Existing fields are preserved when omitted.',
  pluginId: 'taxonomy',
  inputSchema: z
    .object({
      categoryId: z.string().trim().min(1).max(80),
      name: z.string().trim().min(1).max(80).optional(),
      slug: z
        .string()
        .trim()
        .min(1)
        .max(80)
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
        .optional(),
      description: z.string().trim().max(500).nullable().optional(),
    })
    .strict()
    .refine(
      (value) =>
        value.name !== undefined ||
        value.slug !== undefined ||
        value.description !== undefined,
      { message: '至少提供 name、slug 或 description' },
    ),
  risk: 'draft_write',
  permissions: ['content:read', 'content:write'],
  ui: { type: 'json', title: 'Updated category' },
  execute: async (input, ctx) => {
    const { categoryId, ...patch } = input;
    const category = await ctx.services.taxonomy.updateCategory(categoryId, patch);
    if (!category) return errorResult('CATEGORY_NOT_FOUND', `分类不存在: ${categoryId}`);
    return okResult(
      `Updated category "${category.name}" (id=${category.id}, slug=${category.slug}).`,
      category,
    );
  },
});

const updateTag = defineTool({
  name: 'update_tag',
  label: '修改标签',
  description:
    'Update a tag by id. Provide at least one of name or slug. Existing values are preserved when omitted.',
  pluginId: 'taxonomy',
  inputSchema: z
    .object({
      tagId: z.string().trim().min(1).max(80),
      name: z.string().trim().min(1).max(80).optional(),
      slug: z
        .string()
        .trim()
        .min(1)
        .max(80)
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
        .optional(),
    })
    .strict()
    .refine((value) => value.name !== undefined || value.slug !== undefined, {
      message: '至少提供 name 或 slug',
    }),
  risk: 'draft_write',
  permissions: ['content:read', 'content:write'],
  ui: { type: 'json', title: 'Updated tag' },
  execute: async (input, ctx) => {
    const { tagId, ...patch } = input;
    const tag = await ctx.services.taxonomy.updateTag(tagId, patch);
    if (!tag) return errorResult('TAG_NOT_FOUND', `标签不存在: ${tagId}`);
    return okResult(`Updated tag "${tag.name}" (id=${tag.id}, slug=${tag.slug}).`, tag);
  },
});

const deleteCategory = defineTool({
  name: 'delete_category',
  label: '删除分类',
  description:
    'Delete a category by id. Posts keep their content and lose the category link. HIGH RISK and needs explicit human approval.',
  pluginId: 'taxonomy',
  inputSchema: z.object({ categoryId: z.string().trim().min(1).max(80) }).strict(),
  risk: 'high_risk',
  permissions: ['content:read', 'content:write', 'admin:manage'],
  ui: { type: 'json', title: 'Deleted category' },
  execute: async (input, ctx) => {
    const existing = await ctx.services.taxonomy.getCategoryById(input.categoryId);
    if (!existing) return errorResult('CATEGORY_NOT_FOUND', `分类不存在: ${input.categoryId}`);
    const deleted = await ctx.services.taxonomy.deleteCategory(input.categoryId);
    if (!deleted) return errorResult('CATEGORY_DELETE_FAILED', `无法删除分类: ${input.categoryId}`);
    return okResult(`Deleted category "${existing.name}" (id=${existing.id}).`, {
      deleted: true,
      id: existing.id,
    });
  },
});

const deleteTag = defineTool({
  name: 'delete_tag',
  label: '删除标签',
  description:
    'Delete a tag by id and remove its post links. HIGH RISK and needs explicit human approval.',
  pluginId: 'taxonomy',
  inputSchema: z.object({ tagId: z.string().trim().min(1).max(80) }).strict(),
  risk: 'high_risk',
  permissions: ['content:read', 'content:write', 'admin:manage'],
  ui: { type: 'json', title: 'Deleted tag' },
  execute: async (input, ctx) => {
    const existing = await ctx.services.taxonomy.getTagById(input.tagId);
    if (!existing) return errorResult('TAG_NOT_FOUND', `标签不存在: ${input.tagId}`);
    const deleted = await ctx.services.taxonomy.deleteTag(input.tagId);
    if (!deleted) return errorResult('TAG_DELETE_FAILED', `无法删除标签: ${input.tagId}`);
    return okResult(`Deleted tag "${existing.name}" (id=${existing.id}).`, {
      deleted: true,
      id: existing.id,
    });
  },
});

export function createTaxonomyTools(): ToolDefinition[] {
  return [
    listTaxonomy,
    createCategory,
    createTag,
    updateCategory,
    updateTag,
    deleteCategory,
    deleteTag,
  ];
}
