import { z } from 'zod';
import type { ToolDefinition, PageSchemaSection } from '../../types/tool';
import { defineTool, errorResult, okResult } from '../tool-interface';
import { pageSchemaDocumentSchema } from '../../generators/schema-generator';
import { safeJson } from './shared';

const pageSchemaInput = pageSchemaDocumentSchema;

async function validateRichTextSections(
  ctx: Parameters<ToolDefinition['execute']>[1],
  schema: { sections: PageSchemaSection[] },
): Promise<void> {
  for (const section of schema.sections) {
    if (section.type === 'richText' && typeof section.litexml === 'string') {
      await ctx.services.documents.validateLitexml(section.litexml);
    }
  }
}

const getPageSchema = defineTool({
  name: 'get_page_schema',
  label: '获取页面 Schema',
  description:
    'Return the allowed schema-driven page section types, their JSON Schema and an example. Use this before generate_page/update_page_schema.',
  pluginId: 'pages',
  inputSchema: z.object({}).strict(),
  risk: 'read',
  permissions: ['page:read'],
  ui: { type: 'json', title: 'Page schema' },
  execute: async (_input, ctx) => {
    const spec = await ctx.services.pages.getPageSchemaSpec();
    return okResult(safeJson(spec, 32_000), spec);
  },
});

const generatePage = defineTool({
  name: 'generate_page',
  label: '生成页面草稿',
  description:
    'Generate a schema-driven page draft from a title and brief. Saves a new DRAFT page (never publishes) and returns its id and schema.',
  pluginId: 'pages',
  inputSchema: z
    .object({
      title: z.string().trim().min(1).max(160),
      brief: z.string().trim().min(5).max(4_000),
      sections: z.array(z.enum(['hero', 'richText', 'featureGrid', 'cta'])).max(12).optional(),
    })
    .strict(),
  risk: 'draft_write',
  permissions: ['page:read', 'page:write'],
  ui: { type: 'page-draft', title: 'Generated page draft' },
  execute: async (input, ctx) => {
    const generated = await ctx.services.pageGenerator.generate({
      ...input,
      signal: ctx.signal,
      onPreview: (text) => {
        ctx.onProgress?.({ message: 'Generating page preview', data: { text: text.slice(0, 4_000) } });
      },
    });
    const schema = pageSchemaDocumentSchema.parse(generated.schema);
    await validateRichTextSections(ctx, schema);
    const page = await ctx.services.pages.savePageDraft({
      title: generated.title,
      schema,
      actorId: ctx.actor.id,
    });
    return okResult(
      `Generated page draft "${page.title}" (id=${page.id}, status=${page.status}, version=${page.version}). It is not published.`,
      page,
      { draft: true, draftId: page.id },
    );
  },
});

const updatePageSchema = defineTool({
  name: 'update_page_schema',
  label: '更新页面 Schema',
  description:
    'Update a page using a complete schema-derived document. Creates/updates a draft revision; a published page is never overwritten directly.',
  pluginId: 'pages',
  inputSchema: z
    .object({
      pageId: z.string().trim().min(1).max(80),
      title: z.string().trim().min(1).max(160).optional(),
      schema: pageSchemaInput,
    })
    .strict(),
  risk: 'draft_write',
  permissions: ['page:read', 'page:write'],
  ui: { type: 'page-draft', title: 'Updated page draft' },
  execute: async (input, ctx) => {
    const existing = await ctx.services.pages.getPage(input.pageId);
    if (!existing) return errorResult('PAGE_NOT_FOUND', `页面不存在: ${input.pageId}`);
    await validateRichTextSections(ctx, input.schema);
    const page = await ctx.services.pages.savePageDraft({
      id: input.pageId,
      title: input.title ?? input.schema.title,
      schema: input.schema,
      actorId: ctx.actor.id,
    });
    return okResult(
      `Saved draft page schema for "${page.title}" (id=${page.id}, version=${page.version}). A published page remains unchanged until a human publishes the revision.`,
      page,
      { draft: true, draftId: page.id },
    );
  },
});

const previewPage = defineTool({
  name: 'preview_page',
  label: '预览页面',
  description:
    'Return the authenticated preview URL and validated schema for a page draft. Read-only; does not publish anything.',
  pluginId: 'pages',
  inputSchema: z.object({ pageId: z.string().trim().min(1).max(80) }).strict(),
  risk: 'read',
  permissions: ['page:read'],
  ui: { type: 'page-draft', title: 'Page preview' },
  execute: async (input, ctx) => {
    const preview = await ctx.services.pages.getPagePreview(input.pageId);
    if (!preview) return errorResult('PAGE_NOT_FOUND', `页面不存在: ${input.pageId}`);
    return okResult(safeJson(preview, 30_000), preview);
  },
});

const publishPage = defineTool({
  name: 'publish_page',
  label: '发布页面',
  description:
    'Publish the latest revision of a schema-driven page. HIGH RISK: requires explicit human approval bound to the exact page id.',
  pluginId: 'pages',
  inputSchema: z.object({ pageId: z.string().trim().min(1).max(80) }).strict(),
  risk: 'high_risk',
  permissions: ['page:read', 'page:write'],
  ui: { type: 'page-draft', title: 'Published page' },
  execute: async (input, ctx) => {
    const existing = await ctx.services.pages.getPage(input.pageId);
    if (!existing) return errorResult('PAGE_NOT_FOUND', `页面不存在: ${input.pageId}`);
    const page = await ctx.services.pages.publishPage(input.pageId);
    if (!page) return errorResult('PAGE_PUBLISH_FAILED', `无法发布页面: ${input.pageId}`);
    return okResult(
      `Published page "${page.title}" (id=${page.id}, version=${page.version}). The published revision is now live.`,
      page,
      { published: true, draftId: page.id },
    );
  },
});

export function createPageTools(): ToolDefinition[] {
  return [getPageSchema, generatePage, updatePageSchema, previewPage, publishPage];
}
