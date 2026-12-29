import { z } from 'zod';
import type { ToolDefinition } from '../../types/tool';
import { defineTool, errorResult, okResult } from '../tool-interface';

const importMarkdownDraft = defineTool({
  name: 'import_markdown_draft',
  label: '导入 Markdown 草稿',
  description:
    'Create a NEW draft post from raw Markdown. Obsidian syntax is supported and downgraded: ![[image]] embeds (need an assets URL map), [[wikilink|alias]], > [!note] callouts, %%comments%% and ==highlights==. The import pipeline converts Markdown into the canonical Lexical/LiteXML/Markdown document, so prefer this over hand-writing LiteXML when the source is Markdown. Never publishes. Uses path as an idempotency key: re-importing the same path with identical content returns "skipped".',
  pluginId: 'content',
  inputSchema: z
    .object({
      markdown: z.string().min(1).max(200_000),
      path: z.string().trim().min(1).max(500).optional(),
      vault: z.string().trim().max(80).optional(),
      title: z.string().trim().min(1).max(200).optional(),
      slug: z.string().trim().max(80).optional(),
      category: z.string().trim().max(80).optional(),
      tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
      assets: z.record(z.string().max(500), z.string().max(2_000)).optional(),
    })
    .strict(),
  risk: 'draft_write',
  permissions: ['content:read', 'content:write'],
  ui: { type: 'post-draft', title: 'Imported markdown draft' },
  execute: async (input, ctx) => {
    ctx.onProgress?.({ message: 'Importing Markdown as a draft' });
    // Without an explicit path every call must create a new draft instead of
    // colliding with an earlier import, so the idempotency key stays unique.
    const path = input.path ?? `agent/${crypto.randomUUID()}`;
    const result = await ctx.services.imports.importDocument({
      path,
      markdown: input.markdown,
      actorId: ctx.actor.id,
      ...(input.vault ? { vault: input.vault } : {}),
      ...(input.assets ? { assets: input.assets } : {}),
      ...(input.title ? { title: input.title } : {}),
      ...(input.slug ? { slug: input.slug } : {}),
      ...(input.category ? { category: input.category } : {}),
      ...(input.tags ? { tags: input.tags } : {}),
    });

    if (result.action === 'skipped') {
      const reason =
        result.reason === 'already_imported'
          ? '该路径已导入过且内容有变化，当前版本只创建草稿，不会覆盖已有文章。'
          : '该路径与内容此前已导入，本次没有写入。';
      return okResult(
        `Import skipped for "${path}": ${reason}${result.post ? ` Existing draft id=${result.post.id}.` : ''}`,
        result,
        {
          draft: true,
          ...(result.post ? { draftId: result.post.id } : {}),
        },
      );
    }

    if (!result.post) {
      return errorResult('IMPORT_NO_POST', '导入没有返回草稿记录');
    }
    const warnings = result.warnings.length
      ? ` Warnings: ${result.warnings.map((warning) => warning.code).join(', ')}.`
      : '';
    return okResult(
      `Imported Markdown as draft "${result.post.title}" (id=${result.post.id}, slug=${result.post.slug}, status=${result.post.status}, version=${result.post.version}). It is a draft and is not public.${warnings}`,
      result,
      { draft: true, draftId: result.post.id },
    );
  },
});

export function createImportTools(): ToolDefinition[] {
  return [importMarkdownDraft];
}
