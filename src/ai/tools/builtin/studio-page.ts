import { z } from 'zod';
import type { PageSchemaDocument, ToolContext } from '../../types/tool';
import { pageSchemaDocumentSchema } from '../../generators/schema-generator';
import { defineTool, errorResult, okResult } from '../tool-interface';
import { safeJson } from './shared';

/**
 * Everything the Studio page Pilot may touch. The allowlist is enforced by the
 * request-scoped ToolRegistry and ToolGuard, not only by the system prompt.
 */
export const STUDIO_PAGE_TOOL_NAMES = [
  'get_current_page',
  'update_current_page',
  'publish_current_page',
  'get_page_schema',
  'search_media',
  'get_media_info',
] as const;

function requireScope(ctx: ToolContext): string | null {
  return ctx.scopePageId?.trim() || null;
}

const getCurrentPage = defineTool({
  name: 'get_current_page',
  label: '读取当前页面',
  description:
    'Read the Studio page currently open: id, title, slug, status, locale and full schema. Read-only.',
  pluginId: 'studio-page',
  inputSchema: z.object({}).strict(),
  risk: 'read',
  permissions: ['page:read'],
  ui: { type: 'page-draft', title: 'Current Studio page' },
  execute: async (_input, ctx) => {
    const pageId = requireScope(ctx);
    if (!pageId) return errorResult('SCOPE_REQUIRED', '当前对话未绑定 Studio 页面。');
    const page = await ctx.services.pages.getPage(pageId);
    if (!page) return errorResult('PAGE_NOT_FOUND', `页面不存在: ${pageId}`);
    return okResult(safeJson(page, 56_000), page);
  },
});

const updateCurrentPage = defineTool({
  name: 'update_current_page',
  label: '修改当前页面',
  description:
    'Update ONLY the Studio page currently open. Provide at least one of title, slug, description or complete schema. Saves a draft revision and never publishes or touches another page. The pageId comes from the server-bound Studio tab, not from model arguments.',
  pluginId: 'studio-page',
  inputSchema: z
    .object({
      title: z.string().trim().min(1).max(160).optional(),
      slug: z
        .string()
        .trim()
        .min(1)
        .max(80)
        .regex(/^[a-z0-9][a-z0-9-]*$/)
        .optional(),
      description: z.string().trim().max(4_000).optional(),
      schema: pageSchemaDocumentSchema.optional(),
    })
    .strict()
    .refine(
      (value) =>
        value.title !== undefined ||
        value.slug !== undefined ||
        value.description !== undefined ||
        value.schema !== undefined,
      { message: '至少提供 title、slug、description 或 schema' },
    ),
  risk: 'draft_write',
  permissions: ['page:read', 'page:write'],
  ui: { type: 'page-draft', title: 'Updated current page draft' },
  execute: async (input, ctx) => {
    const pageId = requireScope(ctx);
    if (!pageId) return errorResult('SCOPE_REQUIRED', '当前对话未绑定 Studio 页面。');
    const existing = await ctx.services.pages.getPage(pageId);
    if (!existing) return errorResult('PAGE_NOT_FOUND', `页面不存在: ${pageId}`);

    const hasSchemaChange =
      input.schema !== undefined ||
      input.title !== undefined ||
      input.description !== undefined;
    let saved = existing;
    if (hasSchemaChange) {
      const schema: PageSchemaDocument = input.schema
        ? structuredClone(input.schema)
        : structuredClone(existing.schema);
      const title = input.title ?? input.schema?.title ?? existing.title;
      schema.title = title;
      if (input.description !== undefined) {
        if (input.description.trim()) schema.description = input.description.trim();
        else delete schema.description;
      }
      saved = await ctx.services.pages.savePageDraft({
        id: pageId,
        title,
        schema,
        actorId: ctx.actor.id,
      });
    }
    if (input.slug) {
      const updated = await ctx.services.pages.setPageSlug(pageId, input.slug);
      if (updated) saved = updated;
    }
    const latest = await ctx.services.pages.getPage(pageId);
    const page = latest ?? saved;
    return okResult(
      `Updated the current page "${page.title}" (id=${page.id}, version=${page.version}). The published revision is unchanged until publication is approved.`,
      page,
      { draft: true, draftId: page.id },
    );
  },
});

const publishCurrentPage = defineTool({
  name: 'publish_current_page',
  label: '发布当前页面',
  description:
    'Publish the current Studio page after explicit human approval. HIGH RISK: the guard verifies an approval bound to this conversation and exact arguments. It cannot publish another page.',
  pluginId: 'studio-page',
  inputSchema: z.object({}).strict(),
  risk: 'high_risk',
  permissions: ['page:read', 'page:write', 'admin:manage'],
  ui: { type: 'page-draft', title: 'Published current page' },
  execute: async (_input, ctx) => {
    const pageId = requireScope(ctx);
    if (!pageId) return errorResult('SCOPE_REQUIRED', '当前对话未绑定 Studio 页面。');
    const page = await ctx.services.pages.publishPage(pageId);
    if (!page) return errorResult('PAGE_PUBLISH_FAILED', `无法发布页面: ${pageId}`);
    return okResult(
      `Published the current page "${page.title}" (id=${page.id}, version=${page.version}).`,
      page,
      { published: true, draftId: page.id },
    );
  },
});

export function createStudioPageTools() {
  return [getCurrentPage, updateCurrentPage, publishCurrentPage];
}
