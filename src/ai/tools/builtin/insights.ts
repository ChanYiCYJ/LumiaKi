import { z } from 'zod';
import type { ToolDefinition } from '../../types/tool';
import { defineTool, errorResult, okResult } from '../tool-interface';
import { safeJson } from './shared';

/**
 * Example non-core builtin plugin tool. It demonstrates that a plugin can add
 * a new real Agent Tool without changing the runtime or registry core.
 */
const seoAudit = defineTool({
  name: 'seo_audit',
  label: '文章 SEO 体检',
  description:
    'Analyze a stored post and return deterministic SEO/readability checks (title/excerpt length, headings, links, images, word count). Read-only; no model call.',
  pluginId: 'content-insights',
  inputSchema: z.object({ postId: z.string().trim().min(1).max(80) }).strict(),
  risk: 'read',
  permissions: ['content:read'],
  ui: { type: 'json', title: 'SEO audit' },
  execute: async (input, ctx) => {
    const post = await ctx.services.content.getPost(input.postId);
    if (!post) return errorResult('POST_NOT_FOUND', `文章不存在: ${input.postId}`);
    const markdown = post.markdown ?? '';
    const headings = markdown.match(/^#{1,6}\s+.+$/gm)?.length ?? 0;
    const links = markdown.match(/\[[^\]]+\]\([^)]+\)/g)?.length ?? 0;
    const images = markdown.match(/!\[[^\]]*\]\([^)]+\)/g)?.length ?? 0;
    const cjk = (markdown.match(/[\u3400-\u9fff]/g) ?? []).length;
    const latinWords = (markdown.replace(/[\u3400-\u9fff]/g, ' ').match(/[A-Za-z0-9]+/g) ?? []).length;
    const wordEquivalents = cjk + latinWords;
    const excerpt = typeof post.metadata.excerpt === 'string' ? post.metadata.excerpt : '';
    const checks = [
      {
        id: 'title_length',
        ok: post.title.trim().length >= 8 && post.title.trim().length <= 70,
        detail: `title has ${post.title.trim().length} chars (suggested 8-70)`,
      },
      {
        id: 'excerpt_present',
        ok: excerpt.trim().length > 0,
        detail: excerpt.trim() ? `excerpt has ${excerpt.trim().length} chars` : 'missing excerpt in metadata',
      },
      {
        id: 'has_headings',
        ok: headings >= 2,
        detail: `${headings} Markdown heading(s)`,
      },
      {
        id: 'has_internal_or_external_links',
        ok: links > 0,
        detail: `${links} Markdown link(s)`,
      },
      {
        id: 'content_depth',
        ok: wordEquivalents >= 300,
        detail: `~${wordEquivalents} characters/words (CJK chars + Latin words)`,
      },
    ];
    const result = {
      postId: post.id,
      title: post.title,
      status: post.status,
      metrics: {
        headings,
        links,
        images,
        cjkCharacters: cjk,
        latinWords,
        approximateWordEquivalents: wordEquivalents,
        estimatedReadingMinutes: Math.max(1, Math.ceil(wordEquivalents / 350)),
      },
      checks,
      suggestions: checks.filter((check) => !check.ok).map((check) => check.detail),
    };
    return okResult(safeJson(result), result);
  },
});

const getBlogOverview = defineTool({
  name: 'get_blog_overview',
  label: '博客运行概览',
  description:
    'Read site status and content statistics: post totals, posts published in a recent window, recent published posts, category/tag counts and media count. Comments are reported as unavailable because this blog has no comment store.',
  pluginId: 'content-insights',
  inputSchema: z
    .object({
      days: z.number().int().min(1).max(365).default(30),
    })
    .strict(),
  risk: 'read',
  permissions: ['content:read', 'media:read'],
  ui: { type: 'json', title: 'Blog overview' },
  execute: async (input, ctx) => {
    const overview = await ctx.services.insights.getBlogOverview({ days: input.days });
    return okResult(safeJson(overview), overview);
  },
});

export function createInsightsTools(): ToolDefinition[] {
  return [seoAudit, getBlogOverview];
}
