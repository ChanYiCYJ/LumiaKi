import { describe, expect, it } from 'vitest';
import {
  DocumentCodecError,
  HaklexDocumentCodec,
  normalizeLiteXml,
} from '@/modules/editor/adapters/document-adapter';
import { extractLiteXmlDocument, extractTitleFromLiteXml } from '@/ai/generators/document-generator';
import { pageSchemaToRenderModel } from '@/server/services/page-render';
import { isSafePageUrl, pageSchemaDocumentSchema } from '@/ai/generators/schema-generator';
import {
  estimateTokens,
  fitMessagesToBudget,
  messagesChars,
} from '@/ai/context/context-compression';
import { formatSiteContext, sanitizeSitePatch } from '@/ai/context/site-context';
import type { ChatCompletionMessage } from '@/ai/types/provider';

describe('Haklex document codec (LiteXML ↔ Lexical ↔ Markdown)', () => {
  const codec = new HaklexDocumentCodec();

  it('converts a real LiteXML document into Lexical JSON and Markdown', async () => {
    const xml =
      '<doc><h2>标题</h2><p>Hello <b>world</b> and <a href="https://example.com">link</a>.</p><ul><li><p>One</p></li><li><p>Two</p></li></ul></doc>';
    const lexical = await codec.litexmlToLexical(xml);
    const state = lexical as { root?: { type?: string; children?: unknown[] } };
    expect(state.root?.type).toBe('root');
    expect(state.root?.children?.length).toBeGreaterThanOrEqual(3);
    expect(await codec.lexicalToLitexml(lexical)).toContain('<doc>');
    const markdown = await codec.lexicalToMarkdown(lexical);
    expect(markdown).toContain('## 标题');
    expect(markdown).toContain('**world**');
    expect(markdown).toContain('[link](https://example.com)');
    expect(markdown).toContain('- One');
    await expect(codec.validateLitexml(xml)).resolves.toBeUndefined();
  });

  it('normalizes fenced fragments and rejects empty or malformed documents', async () => {
    expect(normalizeLiteXml('```xml\n<doc><p>x</p></doc>\n```')).toBe('<doc><p>x</p></doc>');
    expect(normalizeLiteXml('<p>fragment</p>')).toBe('<doc>\n<p>fragment</p>\n</doc>');
    expect(() => normalizeLiteXml('')).toThrow(DocumentCodecError);
    expect(() => normalizeLiteXml('not xml')).toThrow(DocumentCodecError);
    await expect(codec.validateLitexml('<doc></doc>')).rejects.toThrow(DocumentCodecError);
    expect(extractLiteXmlDocument('prefix <doc><p>inside</p></doc> suffix')).toBe('<doc><p>inside</p></doc>');
    expect(extractTitleFromLiteXml('<doc><h1>Hello &amp; bye</h1></doc>', 'fallback')).toBe('Hello & bye');
  });
});

describe('schema-generated pages', () => {
  it('accepts only typed sections and safe URLs', async () => {
    expect(isSafePageUrl('/articles')).toBe(true);
    expect(isSafePageUrl('#top')).toBe(true);
    expect(isSafePageUrl('https://example.com/a?b=1')).toBe(true);
    expect(isSafePageUrl('javascript:alert(1)')).toBe(false);
    expect(isSafePageUrl('//evil.example/x')).toBe(false);
    const base = {
      version: 1 as const,
      title: 'About',
      sections: [
        {
          type: 'hero' as const,
          heading: 'Hi',
          primaryCta: { label: 'Posts', href: '/articles' },
        },
        {
          type: 'richText' as const,
          title: 'Body',
          litexml: '<doc><p>Hello</p></doc>',
        },
        {
          type: 'cta' as const,
          heading: 'Read',
          buttonLabel: 'Go',
          buttonHref: '/posts',
        },
      ],
    };
    expect(pageSchemaDocumentSchema.parse(base).sections).toHaveLength(3);
    expect(() =>
      pageSchemaDocumentSchema.parse({
        ...base,
        sections: [
          {
            type: 'hero',
            heading: 'Bad',
            primaryCta: { label: 'Click', href: 'javascript:alert(1)' },
          },
        ],
      }),
    ).toThrow();

    const codec = new HaklexDocumentCodec();
    const model = await pageSchemaToRenderModel(
      {
        ...base,
        sections: [
          {
            type: 'richText',
            title: 'Body',
            litexml: '<doc><p>Rendered body</p></doc>',
          },
          ...base.sections.filter((section) => section.type !== 'richText'),
        ],
      },
      codec,
    );
    expect(model.sections).toHaveLength(3);
    const rich = model.sections.find((section) => section.type === 'richText');
    expect(rich?.type === 'richText' && rich.lexicalState.root.type).toBe('root');
  });
});

describe('context compression', () => {
  it('preserves system + latest user, clamps tool output, drops old turns, and reports stats', () => {
    const messages: ChatCompletionMessage[] = [
      { role: 'system', content: 'system prompt' },
      { role: 'user', content: 'old question '.repeat(30) },
      { role: 'assistant', content: 'old answer '.repeat(60) },
      { role: 'user', content: 'latest question' },
      { role: 'tool', toolCallId: 'call_1', content: `tool ${'x'.repeat(20_000)}` },
    ];
    const result = fitMessagesToBudget(messages, { maxChars: 1_600, maxToolResultChars: 600 });
    expect(result.stats.droppedMessages).toBeGreaterThan(0);
    expect(result.stats.clampedToolResults).toBe(1);
    expect(result.messages.some((message) => message.role === 'user' && message.content === 'latest question')).toBe(true);
    expect(result.messages.some((message) => message.role === 'user' && message.content.startsWith('old question'))).toBe(false);
    expect(result.messages.some((message) => message.role === 'system' && message.content.includes('Context note'))).toBe(true);
    expect(result.messages.some((message) => message.role === 'tool' && message.content.length <= 700)).toBe(true);
    expect(messagesChars(result.messages)).toBeLessThanOrEqual(1_600);
    expect(estimateTokens('中文和 English')).toBeGreaterThan(0);
    expect(result.stats.inputChars).toBeGreaterThan(result.stats.keptChars);
  });
});

describe('site context sanitization', () => {
  it('allowlists public metadata, clamps values, and rejects secret fields in AI patches', () => {
    const formatted = formatSiteContext({
      siteName: 'Lumia Blog',
      siteUrl: 'https://example.com',
      secretToken: 'do-not-leak',
      description: 'x'.repeat(800),
    });
    expect(formatted).toContain('siteName: Lumia Blog');
    expect(formatted).not.toContain('do-not-leak');
    expect(formatted.length).toBeLessThan(700);
    expect(() => sanitizeSitePatch({ openaiApiKey: 'x' })).toThrow(/敏感/);
    expect(sanitizeSitePatch({ siteName: 'Name' })).toEqual({ siteName: 'Name' });
  });
});
