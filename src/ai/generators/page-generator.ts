import type { ModelGateway } from '../providers/model-gateway';
import type { ModelSelection, ModelUsage } from '../types/provider';
import type { PageGenerationPort, PageSchemaDocument } from '../types/tool';
import { AiCoreError } from '../providers/provider-interface';
import {
  PAGE_SECTION_CATALOG,
  pageSchemaDocumentSchema,
  type PageSchemaDocument as PageSchemaDocumentType,
} from './schema-generator';

const PAGE_SYSTEM_PROMPT = `You design schema-driven pages for Lumiaki.
Return ONLY one JSON object, no Markdown fence and no commentary, matching this TypeScript shape:
{
  "version": 1,
  "title": string,
  "description"?: string,
  "sections": Array<
    | { "type": "hero", "heading": string, "subheading"?: string, "eyebrow"?: string, "imageUrl"?: string, "backgroundImage"?: string, "primaryCta"?: { "label": string, "href": string } }
    | { "type": "richText", "title"?: string, "litexml": string, ...layout }
    | { "type": "callout", "tone"?: "info" | "tip" | "warning" | "success", "title"?: string, "body": string, ...layout }
    | { "type": "steps", "title"?: string, "description"?: string, "steps": Array<{ "title": string, "description": string }>, ...layout }
    | { "type": "faq", "title"?: string, "description"?: string, "items": Array<{ "question": string, "answer": string }>, ...layout }
    | { "type": "chart", "title"?: string, "chartType": "bar" | "line" | "pie", "data": Array<{ "label": string, "value": number }>, "unit"?: string, "caption"?: string, ...layout }
    | { "type": "featureGrid", "title"?: string, "features": Array<{ "title": string, "description": string, "icon"?: string }>, ...layout }
    | { "type": "bookList", "title"?: string, "description"?: string, "books": Array<{ "title": string, "author"?: string, "coverUrl"?: string, "url"?: string, "description"?: string, "tag"?: string, "rating"?: 0|1|2|3|4|5 }>, ...layout }
    | { "type": "friendLinks", "title"?: string, "description"?: string, "links": Array<{ "name": string, "url": string, "description"?: string, "avatarUrl"?: string }>, ...layout }
    | { "type": "cardList", "title"?: string, "description"?: string, "items": Array<{ "title": string, "description"?: string, "meta"?: string, "badge"?: string, "imageUrl"?: string, "href"?: string }>, ...layout }
    | { "type": "mediaGallery", "title"?: string, "description"?: string, "layout"?: "grid" | "masonry" | "strip", "columns"?: 2 | 3 | 4, "aspect"?: "auto" | "square" | "landscape" | "portrait" | "video", "items": Array<{ "type"?: "image" | "video" | "audio", "src": string, "posterUrl"?: string, "mediaId"?: string, "title"?: string, "caption"?: string, "alt"?: string, "href"?: string, "width"?: number, "height"?: number }>, ...layout }
    | { "type": "mediaShowcase", "title"?: string, "description"?: string, "items": Array<{ "title": string, "description"?: string, "badge"?: string, "meta"?: string, "mediaType"?: "image" | "video" | "audio", "src"?: string, "posterUrl"?: string, "href"?: string, "alt"?: string, "width"?: number, "height"?: number }>, ...layout }
    | { "type": "cta", "heading": string, "description"?: string, "buttonLabel": string, "buttonHref": string }
  >
}
layout (on richText, callout, steps, faq, chart, featureGrid, bookList, friendLinks, cardList, mediaGallery, mediaShowcase) = { "background"?: "none" | "subtle" | "contrast", "backgroundImage"?: string, "spacing"?: "compact" | "normal" | "spacious", "width"?: "narrow" | "standard" | "full", "widthPercent"?: integer 50-100, "align"?: "left" | "center", "visible"?: boolean }.
Start standalone content pages with one hero, end with one cta, and keep a clear section order (overview -> body/steps -> supporting callout/faq/lists -> cta). Use h2-h6 (not h1) inside richText LiteXML; no Markdown syntax.
Allowed section types: ${PAGE_SECTION_CATALOG.map((item) => `${item.type} (${item.description})`).join('; ')}.
All URLs (imageUrl, backgroundImage, coverUrl, url, avatarUrl, src, posterUrl, href, buttonHref) must be site-relative paths starting with /, #anchors, or http(s) URLs; use /api/media/... content URLs for real library assets when the user provides them.
For richText sections, litexml must be valid Haklex LiteXML wrapped in <doc>...</doc>; use tags like <h2>, <p>, <ul>, <b>, <codeblock>, never Markdown syntax.
Do not emit HTML, scripts, styles, unknown section types or unknown fields. Use 3-7 sections.`;

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim() ?? trimmed;
  try {
    return JSON.parse(fenced);
  } catch {
    const start = fenced.indexOf('{');
    const end = fenced.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(fenced.slice(start, end + 1));
      } catch {
        // fall through
      }
    }
    throw new Error('模型输出不是合法 JSON');
  }
}

export class PageGenerator implements PageGenerationPort {
  constructor(
    private readonly options: {
      gateway: ModelGateway;
      selection?: ModelSelection;
      maxRepairAttempts?: number;
    },
  ) {}

  async generate(input: {
    title: string;
    brief: string;
    sections?: string[];
    signal?: AbortSignal;
    onPreview?: (text: string) => void;
  }): Promise<{ title: string; schema: PageSchemaDocument; usage?: ModelUsage }> {
    const allowedSections = input.sections?.length
      ? PAGE_SECTION_CATALOG.filter((section) => input.sections!.includes(section.type))
      : PAGE_SECTION_CATALOG;
    if (!allowedSections.length) {
      throw new Error('sections 中没有合法的页面 section 类型');
    }
    const userPrompt = [
      `Page title: ${input.title}`,
      `Brief:\n${input.brief}`,
      `Use only these section types: ${allowedSections.map((section) => section.type).join(', ')}.`,
      'Output the JSON object now.',
    ].join('\n\n');

    let lastRaw = '';
    let lastError: unknown;
    const maxAttempts = 1 + (this.options.maxRepairAttempts ?? 1);
    const totalUsage: ModelUsage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      totalTokens: 0,
    };
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      let raw = '';
      const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
        { role: 'system', content: PAGE_SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ];
      if (attempt > 0) {
        messages.push(
          { role: 'assistant', content: lastRaw.slice(0, 30_000) },
          {
            role: 'user',
            content: `The previous JSON failed validation: ${(lastError as Error)?.message ?? 'invalid schema'}.\nReturn a corrected complete JSON object only.`,
          },
        );
      }
      try {
        const result = await this.options.gateway.completeChat(
          {
            selection: this.options.selection,
            messages,
            temperature: 0.6,
            maxOutputTokens: 5_000,
            signal: input.signal,
          },
          {
            onDelta: (text) => {
              raw += text;
              input.onPreview?.(raw);
            },
          },
        );
        raw = result.content;
        lastRaw = raw;
        totalUsage.inputTokens += result.usage.inputTokens;
        totalUsage.outputTokens += result.usage.outputTokens;
        totalUsage.cacheReadTokens += result.usage.cacheReadTokens;
        totalUsage.totalTokens += result.usage.totalTokens;
        const schema = pageSchemaDocumentSchema.parse(extractJsonObject(raw));
        if (input.sections?.length) {
          const allowed = new Set(input.sections);
          for (const section of schema.sections) {
            if (!allowed.has(section.type)) {
              throw new Error(`section 类型 ${section.type} 不在允许列表中`);
            }
          }
        }
        return {
          title: input.title || schema.title,
          schema: schema as PageSchemaDocumentType,
          usage: { ...totalUsage },
        };
      } catch (error) {
        lastError = error;
        if (input.signal?.aborted) throw error;
        if (error instanceof AiCoreError) throw error;
      }
    }
    throw new Error(
      `页面生成结果未通过 Schema 校验: ${(lastError as Error)?.message ?? 'unknown error'}`,
    );
  }
}
