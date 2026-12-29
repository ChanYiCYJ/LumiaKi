import { z } from 'zod';
import type { ToolDefinition } from '../../types/tool';
import { defineTool, okResult } from '../tool-interface';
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

export function createTaxonomyTools(): ToolDefinition[] {
  return [listTaxonomy, createCategory, createTag];
}
