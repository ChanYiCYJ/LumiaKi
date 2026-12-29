import { describe, expect, it } from 'vitest';
import {
  DocumentCodecError,
  HaklexDocumentCodec,
  normalizeLiteXml,
} from '@/modules/editor/adapters/document-adapter';
import { extractLiteXmlDocument, extractTitleFromLiteXml } from '@/ai/generators/document-generator';
import { PageGenerator } from '@/ai/generators/page-generator';
import { pageSchemaToRenderModel } from '@/server/services/page-render';
import {
  PAGE_SECTION_TYPES,
  PAGE_SCHEMA_EXAMPLE,
  PAGE_TEMPLATE_IDS,
  createPageSchemaSpec,
  createPageTemplateSchema,
  isSafePageUrl,
  pageSchemaDocumentSchema,
} from '@/ai/generators/schema-generator';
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

  it('accepts chart sections and clamps the canvas width override', async () => {
    const chart = {
      type: 'chart' as const,
      title: 'Weekly reads',
      chartType: 'bar' as const,
      data: [
        { label: 'Mon', value: 12 },
        { label: 'Tue', value: 18 },
      ],
      unit: '次',
      width: 'standard' as const,
      widthPercent: 74,
    };
    const schema = { version: 1 as const, title: 'Stats', sections: [chart] };
    expect(pageSchemaDocumentSchema.parse(schema).sections[0]?.type).toBe('chart');

    const model = await pageSchemaToRenderModel(schema, new HaklexDocumentCodec());
    expect(model.sections[0]).toMatchObject({ type: 'chart', widthPercent: 74, chartType: 'bar' });

    expect(() =>
      pageSchemaDocumentSchema.parse({
        ...schema,
        sections: [{ ...chart, widthPercent: 120 }],
      }),
    ).toThrow();
    expect(() => pageSchemaDocumentSchema.parse({ ...schema, sections: [{ ...chart, data: [] }] })).toThrow();
  });

  it('accepts bookList, friendLinks and cardList sections with safe URLs, limits and layout', async () => {
    const lists = {
      version: 1 as const,
      title: 'Lists',
      sections: [
        {
          type: 'bookList' as const,
          title: 'Reading',
          description: 'Books I recommend.',
          width: 'standard' as const,
          widthPercent: 88,
          books: [
            {
              title: 'The Design of Everyday Things',
              author: 'Don Norman',
              coverUrl: '/api/media/cover/content',
              url: 'https://example.com/books/design',
              description: 'A classic on design.',
              tag: '已读',
              rating: 5,
            },
          ],
        },
        {
          type: 'friendLinks' as const,
          title: 'Friends',
          links: [
            {
              name: 'Example Blog',
              url: 'https://example.com',
              description: 'Notes on building for the web.',
              avatarUrl: 'https://cdn.example.com/avatar.png',
            },
          ],
        },
        {
          type: 'cardList' as const,
          title: 'Resources',
          background: 'subtle' as const,
          items: [
            {
              title: 'Writing guide',
              description: 'Practical notes.',
              meta: 'Guide',
              badge: '推荐',
              imageUrl: '/api/media/card/content',
              href: '/posts',
            },
          ],
        },
      ],
    };
    const parsed = pageSchemaDocumentSchema.parse(lists);
    expect(parsed.sections.map((section) => section.type)).toEqual([
      'bookList',
      'friendLinks',
      'cardList',
    ]);
    const model = await pageSchemaToRenderModel(lists, new HaklexDocumentCodec());
    expect(model.sections[0]).toMatchObject({ type: 'bookList', widthPercent: 88 });
    expect(model.sections[1]?.type).toBe('friendLinks');
    expect(model.sections[2]?.type).toBe('cardList');

    const unsafeSections = [
      { type: 'bookList', books: [{ title: 'Bad', coverUrl: 'javascript:alert(1)' }] },
      { type: 'friendLinks', links: [{ name: 'Bad', url: '//evil.example' }] },
      { type: 'cardList', items: [{ title: 'Bad', href: 'data:text/html,x' }] },
      { type: 'bookList', books: [{ title: 'Bad', rating: 6 }] },
      { type: 'bookList', widthPercent: 120, books: [{ title: 'Bad' }] },
      { type: 'bookList', books: [] },
      { type: 'friendLinks', links: [] },
      { type: 'cardList', items: [] },
      {
        type: 'friendLinks',
        links: Array.from({ length: 33 }, (_, index) => ({
          name: `Friend ${index}`,
          url: 'https://example.com',
        })),
      },
      {
        type: 'cardList',
        items: Array.from({ length: 25 }, (_, index) => ({ title: `Card ${index}` })),
      },
    ];
    for (const section of unsafeSections) {
      expect(() =>
        pageSchemaDocumentSchema.parse({ version: 1, title: 'Invalid', sections: [section] }),
      ).toThrow();
    }
  });

  it('accepts mediaGallery and mediaShowcase with safe media URLs, backgrounds and limits', async () => {
    const media = {
      version: 1 as const,
      title: 'Media page',
      sections: [
        {
          type: 'hero' as const,
          heading: 'Work',
          imageUrl: '/api/media/hero/content',
          backgroundImage: '/api/media/hero-bg/content',
        },
        {
          type: 'mediaGallery' as const,
          title: 'Gallery',
          description: 'Images, video and audio.',
          layout: 'masonry' as const,
          columns: 3,
          aspect: 'landscape' as const,
          backgroundImage: '/api/media/gallery-bg/content',
          widthPercent: 86,
          items: [
            {
              type: 'image' as const,
              src: '/api/media/g1/content',
              mediaId: 'g1',
              alt: 'First image',
              caption: 'A caption',
              width: 1200,
              height: 800,
            },
            {
              type: 'video' as const,
              src: '/api/media/v1/content',
              posterUrl: '/api/media/v1-thumb/content',
              title: 'Clip',
            },
            {
              type: 'audio' as const,
              src: '/api/media/a1/content',
              posterUrl: '/api/media/a1-cover/content',
              title: 'Voice note',
            },
          ],
        },
        {
          type: 'mediaShowcase' as const,
          title: 'Selected work',
          description: 'Projects and recordings.',
          items: [
            {
              title: 'Project one',
              description: 'A project.',
              badge: 'Featured',
              meta: '2026',
              mediaType: 'audio' as const,
              src: '/api/media/p1-audio/content',
              posterUrl: '/api/media/p1-cover/content',
              href: '/pages/project-one',
              alt: 'Project audio',
            },
            {
              title: 'Project two',
              mediaType: 'video' as const,
              src: 'https://cdn.example.com/p2.mp4',
              posterUrl: 'https://cdn.example.com/p2.jpg',
            },
          ],
        },
      ],
    };
    const parsed = pageSchemaDocumentSchema.parse(media);
    expect(parsed.sections.map((section) => section.type)).toEqual([
      'hero',
      'mediaGallery',
      'mediaShowcase',
    ]);

    const model = await pageSchemaToRenderModel(media, new HaklexDocumentCodec());
    expect(model.sections[0]).toMatchObject({ type: 'hero', backgroundImage: '/api/media/hero-bg/content' });
    expect(model.sections[1]).toMatchObject({
      type: 'mediaGallery',
      layout: 'masonry',
      columns: 3,
      aspect: 'landscape',
      backgroundImage: '/api/media/gallery-bg/content',
      widthPercent: 86,
    });
    const gallery = model.sections[1];
    expect(gallery?.type === 'mediaGallery' && gallery.items).toHaveLength(3);
    expect(model.sections[2]?.type).toBe('mediaShowcase');

    const invalidSections = [
      { type: 'mediaGallery', items: [] },
      { type: 'mediaGallery', items: [{ src: 'javascript:alert(1)' }] },
      { type: 'mediaGallery', items: [{ src: '//evil.example/a.png' }] },
      { type: 'mediaGallery', items: [{ type: 'image', src: '/api/media/a/content' }], columns: 5 },
      { type: 'mediaGallery', items: [{ type: 'image', src: '/api/media/a/content' }], columns: 1 },
      { type: 'mediaGallery', items: [{ type: 'image', src: '/api/media/a/content' }], layout: 'slider' },
      { type: 'mediaGallery', items: [{ type: 'image', src: '/api/media/a/content' }], aspect: 'wide' },
      {
        type: 'mediaGallery',
        backgroundImage: 'javascript:alert(1)',
        items: [{ type: 'image', src: '/api/media/a/content' }],
      },
      {
        type: 'mediaGallery',
        items: Array.from({ length: 25 }, (_, index) => ({
          type: 'image',
          src: `/api/media/a${index}/content`,
        })),
      },
      { type: 'mediaShowcase', items: [] },
      { type: 'mediaShowcase', items: [{ title: '', src: '/api/media/a/content' }] },
      { type: 'mediaShowcase', items: [{ title: 'Bad', src: 'javascript:alert(1)' }] },
      { type: 'mediaShowcase', items: [{ title: 'Bad', mediaType: 'file' }] },
      {
        type: 'mediaGallery',
        items: [{ type: 'image', src: '/api/media/a/content', extra: true }],
      },
    ];
    for (const section of invalidSections) {
      expect(() =>
        pageSchemaDocumentSchema.parse({ version: 1, title: 'Invalid', sections: [section] }),
      ).toThrow();
    }
  });

  it('accepts callout, steps, faq and featureGrid blocks with shared layout fields', async () => {
    const structured = {
      version: 1 as const,
      title: 'Structured guide',
      sections: [
        { type: 'hero' as const, heading: 'Guide' },
        {
          type: 'callout' as const,
          tone: 'warning' as const,
          title: 'Before you start',
          body: 'Back up important data first.',
          background: 'subtle' as const,
          spacing: 'compact' as const,
          width: 'narrow' as const,
          widthPercent: 92,
          align: 'center' as const,
          visible: true,
        },
        {
          type: 'steps' as const,
          title: 'Steps',
          description: 'Follow in order.',
          steps: [
            { title: 'Prepare', description: 'Check prerequisites.' },
            { title: 'Run', description: 'Apply the change.' },
          ],
          width: 'standard' as const,
        },
        {
          type: 'faq' as const,
          title: 'FAQ',
          items: [{ question: 'Can I undo it?', answer: 'Yes, restore from backup.' }],
          spacing: 'spacious' as const,
        },
        {
          type: 'featureGrid' as const,
          title: 'Features',
          features: [{ title: 'Fast', description: 'Renders quickly.', icon: 'zap' }],
          background: 'contrast' as const,
          align: 'center' as const,
        },
      ],
    };
    const parsed = pageSchemaDocumentSchema.parse(structured);
    expect(parsed.sections.map((section) => section.type)).toEqual([
      'hero',
      'callout',
      'steps',
      'faq',
      'featureGrid',
    ]);
    const model = await pageSchemaToRenderModel(structured, new HaklexDocumentCodec());
    expect(model.sections[1]).toMatchObject({
      type: 'callout',
      tone: 'warning',
      background: 'subtle',
      spacing: 'compact',
      widthPercent: 92,
      align: 'center',
    });
    expect(model.sections[2]).toMatchObject({ type: 'steps', width: 'standard' });
    expect(model.sections[4]).toMatchObject({ type: 'featureGrid', background: 'contrast' });

    const invalidSections = [
      { type: 'callout', body: '' },
      { type: 'callout', tone: 'danger', body: 'x' },
      { type: 'callout', title: 'Missing body' },
      { type: 'callout', body: 'x', extra: true },
      { type: 'callout', body: 'x', widthPercent: 120 },
      { type: 'steps', steps: [] },
      { type: 'steps', steps: [{ title: 'Missing description' }] },
      {
        type: 'steps',
        steps: Array.from({ length: 13 }, (_, index) => ({
          title: `Step ${index}`,
          description: 'Do it.',
        })),
      },
      { type: 'faq', items: [] },
      { type: 'faq', items: [{ question: 'Q', answer: '' }] },
      {
        type: 'faq',
        items: Array.from({ length: 21 }, (_, index) => ({
          question: `Question ${index}`,
          answer: 'Answer',
        })),
      },
      { type: 'featureGrid', features: [] },
      { type: 'featureGrid', features: [{ title: 'F', description: 'D' }], widthPercent: 49 },
    ];
    for (const section of invalidSections) {
      expect(() =>
        pageSchemaDocumentSchema.parse({ version: 1, title: 'Invalid', sections: [section] }),
      ).toThrow();
    }
  });

  it('builds valid localized page templates that start with hero and end with cta', async () => {
    const codec = new HaklexDocumentCodec();
    for (const template of PAGE_TEMPLATE_IDS) {
      const sectionSets = new Set<string>();
      for (const locale of ['zh-CN', 'en', 'ja'] as const) {
        const page = createPageTemplateSchema(template, 'Template Title', locale);
        expect(pageSchemaDocumentSchema.parse(page).title).toBe('Template Title');
        expect(page.sections[0]?.type).toBe('hero');
        expect(page.sections[page.sections.length - 1]?.type).toBe('cta');
        expect(page.sections.length).toBeGreaterThanOrEqual(4);
        expect(page.sections.length).toBeLessThanOrEqual(20);
        for (const section of page.sections) {
          if (section.type === 'richText') {
            await expect(codec.validateLitexml(section.litexml)).resolves.toBeUndefined();
          }
        }
        const model = await pageSchemaToRenderModel(page, codec);
        expect(model.sections.map((section) => section.type)).toEqual(
          page.sections.map((section) => section.type),
        );
        if (locale !== 'ja') sectionSets.add(page.sections.map((section) => section.type).join(','));
      }
      // ja currently shares the English fallback copy, so expect two distinct layouts max.
      expect(sectionSets.size).toBe(1);
    }
  });

  it('publishes all section types in the schema spec and keeps the example valid', () => {
    const spec = createPageSchemaSpec();
    expect(spec.sections.map((section) => section.type)).toEqual([...PAGE_SECTION_TYPES]);
    for (const type of [
      'callout',
      'steps',
      'faq',
      'bookList',
      'friendLinks',
      'cardList',
      'featureGrid',
      'mediaGallery',
      'mediaShowcase',
    ]) {
      expect(spec.sections.some((section) => section.type === type)).toBe(true);
    }
    expect(spec.templates.map((template) => template.id)).toEqual([...PAGE_TEMPLATE_IDS]);
    expect(spec.guidelines.length).toBeGreaterThanOrEqual(5);
    expect(spec.guidelines.join('\n')).toContain('template');
    expect(JSON.stringify(spec).length).toBeLessThan(32_000);
    expect(pageSchemaDocumentSchema.parse(spec.example).sections.map((section) => section.type)).toEqual(
      expect.arrayContaining(['callout', 'bookList', 'friendLinks', 'cardList']),
    );
    expect(pageSchemaDocumentSchema.parse(PAGE_SCHEMA_EXAMPLE).version).toBe(1);
  });

  it('lets the page generator use the new list sections when allowed', async () => {
    const gateway = {
      completeChat: async () => ({
        content: JSON.stringify({
          version: 1,
          title: 'Shelf',
          sections: [
            { type: 'bookList', title: 'Books', books: [{ title: 'A Book', rating: 4 }] },
            {
              type: 'friendLinks',
              title: 'Friends',
              links: [{ name: 'Friend', url: 'https://example.com' }],
            },
          ],
        }),
        usage: {
          inputTokens: 1,
          outputTokens: 1,
          cacheReadTokens: 0,
          totalTokens: 2,
        },
      }),
    };
    const generator = new PageGenerator({
      gateway: gateway as unknown as ConstructorParameters<typeof PageGenerator>[0]['gateway'],
      maxRepairAttempts: 0,
    });
    const result = await generator.generate({
      title: 'Shelf',
      brief: 'Show my books and friend links.',
      sections: ['bookList', 'friendLinks'],
    });
    expect(result.schema.sections.map((section) => section.type)).toEqual([
      'bookList',
      'friendLinks',
    ]);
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
      siteName: 'Lumiaki',
      siteUrl: 'https://example.com',
      secretToken: 'do-not-leak',
      description: 'x'.repeat(800),
    });
    expect(formatted).toContain('siteName: Lumiaki');
    expect(formatted).not.toContain('do-not-leak');
    expect(formatted.length).toBeLessThan(700);
    expect(() => sanitizeSitePatch({ openaiApiKey: 'x' })).toThrow(/敏感/);
    expect(sanitizeSitePatch({ siteName: 'Name' })).toEqual({ siteName: 'Name' });
  });
});
