import { z } from 'zod';
import { HOME_DEFAULT_MODULE_IDS } from '@/config/home-modules';

/** Only in-site paths and explicit http(s) URLs are valid page links/images. */
export function isSafePageUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#')) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const url = new URL(trimmed);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

const safeUrlString = z
  .string()
  .trim()
  .min(1)
  .max(2_000)
  .refine((value) => isSafePageUrl(value), { message: 'URL 只允许站内路径、http(s) 地址或锚点' });

/**
 * Schema-driven generative UI for pages. Only these known section types can
 * be persisted/rendered; raw HTML from a model is never accepted.
 */
export const heroSectionSchema = z
  .object({
    type: z.literal('hero'),
    heading: z.string().trim().min(1).max(160),
    subheading: z.string().trim().max(600).optional(),
    eyebrow: z.string().trim().max(80).optional(),
    imageUrl: safeUrlString.optional(),
    backgroundImage: safeUrlString.optional(),
    primaryCta: z
      .object({
        label: z.string().trim().min(1).max(60),
        href: safeUrlString,
      })
      .strict()
      .optional(),
  })
  .strict();

/**
 * Studio layout metadata shared by the sections that live inside the page
 * column. `widthPercent` is what the canvas resize handle writes; it always
 * wins over the `width` preset when present.
 */
const sectionLayoutShape = {
  background: z.enum(['none', 'subtle', 'contrast']).optional(),
  /** Optional decorative/cover image rendered behind the section content. */
  backgroundImage: safeUrlString.optional(),
  spacing: z.enum(['compact', 'normal', 'spacious']).optional(),
  /** Container width preset; `full` uses the whole page column. */
  width: z.enum(['narrow', 'standard', 'full']).optional(),
  /** Canvas drag-resize result: 50-100% of the page column. */
  widthPercent: z.number().int().min(50).max(100).optional(),
  align: z.enum(['left', 'center']).optional(),
  visible: z.boolean().optional(),
};

export const richTextSectionSchema = z
  .object({
    type: z.literal('richText'),
    title: z.string().trim().max(160).optional(),
    /** Haklex LiteXML. Validated by the document codec before persistence. */
    litexml: z.string().trim().min(1).max(100_000),
    /** Studio module presentation metadata (legacy pages omit these). */
    moduleType: z.string().trim().max(40).optional(),
    ...sectionLayoutShape,
  })
  .strict();

export const chartSectionSchema = z
  .object({
    type: z.literal('chart'),
    title: z.string().trim().max(160).optional(),
    chartType: z.enum(['bar', 'line', 'pie']),
    data: z
      .array(
        z
          .object({
            label: z.string().trim().min(1).max(40),
            value: z.number().min(0).max(1_000_000_000),
          })
          .strict(),
      )
      .min(1)
      .max(12),
    unit: z.string().trim().max(20).optional(),
    caption: z.string().trim().max(300).optional(),
    ...sectionLayoutShape,
  })
  .strict();

export const featureGridSectionSchema = z
  .object({
    type: z.literal('featureGrid'),
    title: z.string().trim().max(160).optional(),
    features: z
      .array(
        z
          .object({
            title: z.string().trim().min(1).max(100),
            description: z.string().trim().min(1).max(600),
            icon: z.string().trim().max(40).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(12),
    ...sectionLayoutShape,
  })
  .strict();

export const calloutSectionSchema = z
  .object({
    type: z.literal('callout'),
    tone: z.enum(['info', 'tip', 'warning', 'success']).optional(),
    title: z.string().trim().max(160).optional(),
    body: z.string().trim().min(1).max(2_000),
    ...sectionLayoutShape,
  })
  .strict();

export const stepsSectionSchema = z
  .object({
    type: z.literal('steps'),
    title: z.string().trim().max(160).optional(),
    description: z.string().trim().max(400).optional(),
    steps: z
      .array(
        z
          .object({
            title: z.string().trim().min(1).max(120),
            description: z.string().trim().min(1).max(600),
          })
          .strict(),
      )
      .min(1)
      .max(12),
    ...sectionLayoutShape,
  })
  .strict();

export const faqSectionSchema = z
  .object({
    type: z.literal('faq'),
    title: z.string().trim().max(160).optional(),
    description: z.string().trim().max(400).optional(),
    items: z
      .array(
        z
          .object({
            question: z.string().trim().min(1).max(200),
            answer: z.string().trim().min(1).max(1_200),
          })
          .strict(),
      )
      .min(1)
      .max(20),
    ...sectionLayoutShape,
  })
  .strict();

export const bookListSectionSchema = z
  .object({
    type: z.literal('bookList'),
    title: z.string().trim().max(160).optional(),
    description: z.string().trim().max(400).optional(),
    books: z
      .array(
        z
          .object({
            title: z.string().trim().min(1).max(160),
            author: z.string().trim().max(120).optional(),
            coverUrl: safeUrlString.optional(),
            url: safeUrlString.optional(),
            description: z.string().trim().max(600).optional(),
            tag: z.string().trim().max(40).optional(),
            rating: z.number().int().min(0).max(5).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(24),
    ...sectionLayoutShape,
  })
  .strict();

export const friendLinksSectionSchema = z
  .object({
    type: z.literal('friendLinks'),
    title: z.string().trim().max(160).optional(),
    description: z.string().trim().max(400).optional(),
    links: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(100),
            url: safeUrlString,
            description: z.string().trim().max(300).optional(),
            avatarUrl: safeUrlString.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(32),
    ...sectionLayoutShape,
  })
  .strict();

export const cardListSectionSchema = z
  .object({
    type: z.literal('cardList'),
    title: z.string().trim().max(160).optional(),
    description: z.string().trim().max(400).optional(),
    items: z
      .array(
        z
          .object({
            title: z.string().trim().min(1).max(120),
            description: z.string().trim().max(400).optional(),
            meta: z.string().trim().max(80).optional(),
            badge: z.string().trim().max(40).optional(),
            imageUrl: safeUrlString.optional(),
            href: safeUrlString.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(24),
    ...sectionLayoutShape,
  })
  .strict();

const mediaItemSchema = z
  .object({
    /** Defaults to image when omitted. */
    type: z.enum(['image', 'video', 'audio']).optional(),
    src: safeUrlString,
    /** Video/audio poster or audio cover. */
    posterUrl: safeUrlString.optional(),
    /** Optional media library asset id for reference tracking hints. */
    mediaId: z.string().trim().max(100).optional(),
    title: z.string().trim().max(120).optional(),
    caption: z.string().trim().max(300).optional(),
    alt: z.string().trim().max(200).optional(),
    href: safeUrlString.optional(),
    width: z.number().int().min(1).max(100_000).optional(),
    height: z.number().int().min(1).max(100_000).optional(),
  })
  .strict();

export const mediaGallerySectionSchema = z
  .object({
    type: z.literal('mediaGallery'),
    title: z.string().trim().max(160).optional(),
    description: z.string().trim().max(400).optional(),
    layout: z.enum(['grid', 'masonry', 'strip']).optional(),
    columns: z.number().int().min(2).max(4).optional(),
    aspect: z.enum(['auto', 'square', 'landscape', 'portrait', 'video']).optional(),
    items: z.array(mediaItemSchema).min(1).max(24),
    ...sectionLayoutShape,
  })
  .strict();

export const mediaShowcaseSectionSchema = z
  .object({
    type: z.literal('mediaShowcase'),
    title: z.string().trim().max(160).optional(),
    description: z.string().trim().max(400).optional(),
    items: z
      .array(
        z
          .object({
            title: z.string().trim().min(1).max(120),
            description: z.string().trim().max(400).optional(),
            badge: z.string().trim().max(40).optional(),
            meta: z.string().trim().max(80).optional(),
            mediaType: z.enum(['image', 'video', 'audio']).optional(),
            src: safeUrlString.optional(),
            posterUrl: safeUrlString.optional(),
            href: safeUrlString.optional(),
            alt: z.string().trim().max(200).optional(),
            width: z.number().int().min(1).max(100_000).optional(),
            height: z.number().int().min(1).max(100_000).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(24),
    ...sectionLayoutShape,
  })
  .strict();

/**
 * Discussion area rendered by the site-owned Gitalk integration. The section
 * only stores presentation (heading/description/layout); GitHub OAuth and
 * repository credentials stay in site settings/env and are resolved per
 * request by the server. Without a complete, enabled Gitalk configuration the
 * section renders nothing on the public site.
 */
export const commentsSectionSchema = z
  .object({
    type: z.literal('comments'),
    title: z.string().trim().max(160).optional(),
    description: z.string().trim().max(400).optional(),
    ...sectionLayoutShape,
  })
  .strict();

export const ctaSectionSchema = z
  .object({
    type: z.literal('cta'),
    heading: z.string().trim().min(1).max(160),
    description: z.string().trim().max(600).optional(),
    buttonLabel: z.string().trim().min(1).max(60),
    buttonHref: safeUrlString,
  })
  .strict();

export const PAGE_SECTION_TYPES = [
  'hero',
  'richText',
  'callout',
  'steps',
  'faq',
  'chart',
  'featureGrid',
  'bookList',
  'friendLinks',
  'cardList',
  'mediaGallery',
  'mediaShowcase',
  'comments',
  'cta',
] as const;

export type PageSectionType = (typeof PAGE_SECTION_TYPES)[number];

export const pageSectionSchema = z.discriminatedUnion('type', [
  heroSectionSchema,
  richTextSectionSchema,
  calloutSectionSchema,
  stepsSectionSchema,
  faqSectionSchema,
  chartSectionSchema,
  featureGridSectionSchema,
  bookListSectionSchema,
  friendLinksSectionSchema,
  cardListSectionSchema,
  mediaGallerySectionSchema,
  mediaShowcaseSectionSchema,
  commentsSectionSchema,
  ctaSectionSchema,
]);

/**
 * Optional per-page order for the fixed homepage blocks. `afterSection` is the
 * number of schema sections rendered before the block, allowing default blocks
 * to sit between regular modules instead of only before/after all of them.
 */
export const homeModuleOrderItemSchema = z
  .object({
    id: z.enum(HOME_DEFAULT_MODULE_IDS),
    afterSection: z.number().int().min(0).max(20),
  })
  .strict();

export const pageSchemaDocumentSchema = z
  .object({
    version: z.literal(1),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().max(600).optional(),
    sections: z.array(pageSectionSchema).max(20),
    homeOrder: z
      .array(homeModuleOrderItemSchema)
      .max(HOME_DEFAULT_MODULE_IDS.length)
      .optional(),
    /** Per-page hidden fixed homepage blocks; absent falls back to site settings. */
    homeHidden: z.array(z.enum(HOME_DEFAULT_MODULE_IDS)).max(HOME_DEFAULT_MODULE_IDS.length).optional(),
  })
  .strict()
  .refine(
    (value) =>
      new Set(value.homeOrder?.map((item) => item.id) ?? []).size ===
      (value.homeOrder?.length ?? 0),
    { message: '默认组件顺序不能重复', path: ['homeOrder'] },
  )
  .refine(
    (value) =>
      new Set(value.homeHidden ?? []).size === (value.homeHidden?.length ?? 0),
    { message: '已隐藏的默认组件不能重复', path: ['homeHidden'] },
  )
  .refine((value) => value.sections.length > 0 || Boolean(value.homeOrder?.length), {
    message: '页面至少保留一个模块',
    path: ['sections'],
  })
  .refine(
    (value) => value.sections.filter((section) => section.type === 'comments').length <= 1,
    { message: '每个页面最多只能包含一个评论区', path: ['sections'] },
  );

export const PAGE_SECTION_CATALOG = [
  { type: 'hero', description: 'Large opening heading, optional image and primary call to action.' },
  {
    type: 'richText',
    description:
      'Haklex LiteXML article body with optional heading and layout fields; use h2-h6 headings, paragraphs, lists, quotes and code blocks.',
  },
  {
    type: 'callout',
    description:
      'Highlighted note box: tone? (info|tip|warning|success), title?, body (1-2000 chars), optional layout fields.',
  },
  {
    type: 'steps',
    description:
      'Ordered procedure: title?, description?, steps (1-12 { title, description }), optional layout fields.',
  },
  {
    type: 'faq',
    description:
      'Frequently asked questions: title?, description?, items (1-20 { question, answer }), optional layout fields.',
  },
  {
    type: 'chart',
    description:
      'Data chart (bar/line/pie) from 1-12 { label, value } rows with optional unit and caption, optional layout fields.',
  },
  {
    type: 'featureGrid',
    description: 'A grid of 1-12 short feature cards with optional layout fields.',
  },
  {
    type: 'bookList',
    description:
      'Book shelf card grid: 1-24 books { title, author?, coverUrl?, url?, description?, tag?, rating? (0-5 integer) } with optional layout fields.',
  },
  {
    type: 'friendLinks',
    description:
      'Friend links card grid: 1-32 links { name, url, description?, avatarUrl? } with optional layout fields.',
  },
  {
    type: 'cardList',
    description:
      'Generic card grid: 1-24 cards { title, description?, meta?, badge?, imageUrl?, href? } with optional layout fields.',
  },
  {
    type: 'mediaGallery',
    description:
      'Unified media gallery for images, video and audio from /api/media: layout? (grid|masonry|strip), columns? (2-4), aspect? (auto|square|landscape|portrait|video), items (1-24 { type? (image|video|audio), src, posterUrl?, mediaId?, title?, caption?, alt?, href?, width?, height? }), optional layout fields.',
  },
  {
    type: 'mediaShowcase',
    description:
      'Project / work showcase with cover media: items (1-24 { title, description?, badge?, meta?, mediaType? (image|video|audio), src?, posterUrl?, href?, alt?, width?, height? }), optional layout fields.',
  },
  {
    type: 'comments',
    description:
      'Discussion area backed by the site Gitalk configuration (GitHub Issues): optional title, description and layout fields. Include only when the user explicitly asks for a comment section; at most one per page, placed last. It renders nothing publicly until Gitalk is configured and enabled in Settings.',
  },
  { type: 'cta', description: 'Closing call-to-action with one button.' },
] as const;

export const PAGE_SCHEMA_EXAMPLE = {
  version: 1 as const,
  title: 'About Lumia',
  description: 'A personal blog about building with AI.',
  sections: [
    { type: 'hero' as const, heading: 'Hi, I am Lumia', subheading: 'Notes on AI-native publishing.' },
    {
      type: 'richText' as const,
      title: 'What you will find here',
      litexml: '<doc><p>Essays about AI agents, writing and the web.</p></doc>',
    },
    {
      type: 'callout' as const,
      tone: 'tip' as const,
      title: 'Start from a template',
      body: 'Create a page with template "article", "guide" or "about", then replace the placeholder sections.',
      background: 'subtle' as const,
    },
    {
      type: 'bookList' as const,
      title: 'Reading list',
      description: 'Books I keep coming back to.',
      width: 'standard' as const,
      books: [
        {
          title: 'The Design of Everyday Things',
          author: 'Don Norman',
          url: 'https://example.com/books/design',
          description: 'A classic on human-centered design.',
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
        },
      ],
    },
    {
      type: 'cardList' as const,
      title: 'Resources',
      items: [
        {
          title: 'Writing guide',
          meta: 'Guide',
          badge: '推荐',
          href: '/posts',
          description: 'Practical notes on publishing.',
        },
      ],
    },
    {
      type: 'cta' as const,
      heading: 'Read the latest posts',
      buttonLabel: 'Browse posts',
      buttonHref: '/posts',
    },
  ],
};

export const PAGE_TEMPLATE_IDS = ['article', 'guide', 'about'] as const;
export type PageTemplateId = (typeof PAGE_TEMPLATE_IDS)[number];

export const PAGE_TEMPLATE_CATALOG = [
  {
    id: 'article',
    name: 'Standard article page',
    description: 'Hero, overview, structured LiteXML body, key-takeaway callout and CTA.',
  },
  {
    id: 'guide',
    name: 'Step-by-step guide',
    description: 'Hero, overview, ordered steps, warning callout, FAQ and CTA.',
  },
  {
    id: 'about',
    name: 'About page',
    description: 'Hero, introduction, feature grid and CTA.',
  },
] as const satisfies ReadonlyArray<{ id: PageTemplateId; name: string; description: string }>;

export const PAGE_DESIGN_GUIDELINES = [
  'Standalone content pages use one hero first and one cta last; homepage modules exclude hero and cta.',
  'On create pick a template: article (hero, overview, body, callout, cta), guide (hero, overview, steps, callout, faq, cta) or about (hero, body, featureGrid, cta); replace all placeholder copy with real content.',
  'Keep a typical article page to 4-8 sections (max 20), one idea per section; order content as hero -> overview -> body/steps -> supporting callout/faq/chart/lists -> cta.',
  'Layout defaults: width "standard", align "left", background "none", spacing "normal", visible true. Use width "narrow" for focused prose and "full" only for dense grids/charts; widthPercent (50-100) overrides width and is managed by Studio resizing.',
  'Use background "subtle" for one highlight block and "contrast" for at most one emphasis card; vary spacing compact/normal/spacious for rhythm.',
  'richText litexml must be valid Haklex LiteXML wrapped in <doc>...</doc>; start headings at <h2> because the hero owns the h1, and never put Markdown tokens or raw HTML inside LiteXML.',
  'Use callout for key takeaways and warnings (tone info|tip|warning|success), steps for ordered procedures (1-12 items), and faq for recurring questions (1-20 items).',
  'Only safe URLs are allowed: site-relative paths starting with "/", "#" anchors, or http(s):// URLs; prefer media URLs returned by /api/agent/media or /api/media for images, videos and audio.',
  'Use mediaGallery for image/video/audio galleries (layout grid|masonry|strip, columns 2-4, aspect auto|square|landscape|portrait|video; items { type?, src, posterUrl?, title?, caption?, alt? }) and mediaShowcase for project/work cards with cover media and optional links; set backgroundImage on hero or any layout section for a restrained cover/background, never use raw HTML.',
  'Use comments only when the user explicitly wants a discussion area. It is powered by the site Gitalk settings (never put credentials in the schema), must appear at most once and belongs as the last section after the content; it renders nothing publicly while Gitalk is unconfigured or disabled.',
  'Use visible:false to hide a section instead of deleting it, and never invent IDs, URLs, quotes or facts.',
] as const;

type TemplateCopy = {
  metaDescription: string;
  heroEyebrow: string;
  heroSubheading: string;
  overviewTitle: string;
  overviewLitexml: string;
  bodyTitle: string;
  bodyLitexml: string;
  takeawayTitle: string;
  takeawayBody: string;
  ctaHeading: string;
  ctaDescription: string;
  ctaButton: string;
  stepsTitle: string;
  stepsDescription: string;
  steps: Array<{ title: string; description: string }>;
  warningTitle: string;
  warningBody: string;
  faqTitle: string;
  faqDescription: string;
  faqItems: Array<{ question: string; answer: string }>;
  featuresTitle: string;
  features: Array<{ title: string; description: string }>;
};

const TEMPLATE_COPY: Record<'zh-CN' | 'en', TemplateCopy> = {
  'zh-CN': {
    metaDescription: '使用 Lumiaki 页面模板创建的结构化页面草稿。',
    heroEyebrow: '文章',
    heroSubheading: '用结构化的模块组织一篇清晰、易读的文章。',
    overviewTitle: '概述',
    overviewLitexml:
      '<doc><p>用一两段话说明这篇文章的主题、读者能获得什么，以及阅读本文需要的前置知识。</p></doc>',
    bodyTitle: '正文',
    bodyLitexml:
      '<doc><h2>背景</h2><p>补充背景信息，解释为什么这个问题值得关注。</p><h2>核心内容</h2><p>展开主要观点，使用 <b>粗体</b>、<code>行内代码</code> 或 <a href="/posts">站内链接</a> 增强表达。</p><h3>关键细节</h3><p>补充实现细节、示例或注意事项。</p><ul><li><p>要点一</p></li><li><p>要点二</p></li></ul></doc>',
    takeawayTitle: '要点提示',
    takeawayBody: '在文末放一句最值得记住的结论，或提醒读者下一步可以做什么。',
    ctaHeading: '继续阅读',
    ctaDescription: '浏览更多文章，了解相关的实践经验与更新。',
    ctaButton: '查看文章',
    stepsTitle: '操作步骤',
    stepsDescription: '按顺序完成以下步骤。',
    steps: [
      { title: '准备环境', description: '确认所需的工具、权限或依赖已经就绪。' },
      { title: '执行操作', description: '按照说明完成主要配置或操作。' },
      { title: '验证结果', description: '检查输出是否符合预期，并记录任何异常。' },
    ],
    warningTitle: '注意事项',
    warningBody: '执行前请确认操作可回退，并备份重要数据；涉及公开或不可逆操作时先征求确认。',
    faqTitle: '常见问题',
    faqDescription: '补充读者最常遇到的问题。',
    faqItems: [
      { question: '遇到报错怎么办？', answer: '先核对前置条件和输入内容，再根据错误信息逐项排查。' },
      { question: '可以跳过某个步骤吗？', answer: '除非步骤中明确说明可选，否则请按顺序执行。' },
    ],
    featuresTitle: '这里可以找到',
    features: [
      { title: '深度文章', description: '围绕具体主题的实践记录与方法总结。' },
      { title: '项目与工具', description: '持续维护的项目、资源与写作主题。' },
      { title: '持续更新', description: '按主题归档内容，保持长期更新。' },
    ],
  },
  en: {
    metaDescription: 'A structured page draft created from a Lumiaki page template.',
    heroEyebrow: 'Article',
    heroSubheading: 'Shape a clear, readable article with structured modules.',
    overviewTitle: 'Overview',
    overviewLitexml:
      '<doc><p>Use one or two paragraphs to explain the topic, what readers will learn, and any prerequisites.</p></doc>',
    bodyTitle: 'Body',
    bodyLitexml:
      '<doc><h2>Background</h2><p>Add context and explain why the topic matters.</p><h2>Main points</h2><p>Develop the argument with <b>bold text</b>, <code>inline code</code>, or an <a href="/posts">internal link</a> when useful.</p><h3>Key details</h3><p>Add implementation notes, examples, or caveats.</p><ul><li><p>First point</p></li><li><p>Second point</p></li></ul></doc>',
    takeawayTitle: 'Key takeaway',
    takeawayBody: 'Close with the single most important conclusion or the next step for readers.',
    ctaHeading: 'Keep reading',
    ctaDescription: 'Browse more posts for related guides and updates.',
    ctaButton: 'Browse posts',
    stepsTitle: 'Steps',
    stepsDescription: 'Complete the following steps in order.',
    steps: [
      { title: 'Prepare', description: 'Confirm the required tools, permissions, and dependencies are ready.' },
      { title: 'Run the task', description: 'Follow the instructions to complete the main change.' },
      { title: 'Verify', description: 'Check the result and note any unexpected behavior.' },
    ],
    warningTitle: 'Before you proceed',
    warningBody: 'Make sure the change is reversible and back up important data before proceeding.',
    faqTitle: 'FAQ',
    faqDescription: 'Answer the questions readers ask most often.',
    faqItems: [
      {
        question: 'What if something fails?',
        answer: 'Check prerequisites and inputs first, then use the error message to narrow down the cause.',
      },
      { question: 'Can I skip a step?', answer: 'Follow the order unless a step is explicitly marked optional.' },
    ],
    featuresTitle: "What you'll find here",
    features: [
      { title: 'In-depth posts', description: 'Practical notes and methods on focused topics.' },
      { title: 'Projects & tools', description: 'Ongoing projects, resources, and writing themes.' },
      { title: 'Regular updates', description: 'Organized by topic and kept up to date.' },
    ],
  },
};

export function createPageTemplateSchema(
  template: PageTemplateId,
  title: string,
  locale: 'zh-CN' | 'en' | 'ja' = 'zh-CN',
): PageSchemaDocument {
  const copy = locale === 'zh-CN' ? TEMPLATE_COPY['zh-CN'] : TEMPLATE_COPY.en;
  const hero = {
    type: 'hero' as const,
    eyebrow: copy.heroEyebrow,
    heading: title,
    subheading: copy.heroSubheading,
    primaryCta: { label: copy.ctaButton, href: '/posts' },
  };
  const cta = {
    type: 'cta' as const,
    heading: copy.ctaHeading,
    description: copy.ctaDescription,
    buttonLabel: copy.ctaButton,
    buttonHref: '/posts',
  };
  let sections: unknown[];
  if (template === 'guide') {
    sections = [
      hero,
      {
        type: 'richText',
        title: copy.overviewTitle,
        litexml: copy.overviewLitexml,
        width: 'standard',
        spacing: 'normal',
      },
      {
        type: 'steps',
        title: copy.stepsTitle,
        description: copy.stepsDescription,
        steps: copy.steps,
      },
      {
        type: 'callout',
        tone: 'warning',
        title: copy.warningTitle,
        body: copy.warningBody,
        background: 'subtle',
        spacing: 'compact',
      },
      {
        type: 'faq',
        title: copy.faqTitle,
        description: copy.faqDescription,
        items: copy.faqItems,
      },
      cta,
    ];
  } else if (template === 'about') {
    sections = [
      hero,
      {
        type: 'richText',
        title: copy.bodyTitle,
        litexml: copy.bodyLitexml,
        width: 'standard',
        spacing: 'normal',
      },
      {
        type: 'featureGrid',
        title: copy.featuresTitle,
        features: copy.features,
      },
      cta,
    ];
  } else {
    sections = [
      hero,
      {
        type: 'richText',
        title: copy.overviewTitle,
        litexml: copy.overviewLitexml,
        width: 'standard',
        spacing: 'normal',
      },
      {
        type: 'richText',
        title: copy.bodyTitle,
        litexml: copy.bodyLitexml,
        width: 'standard',
        spacing: 'normal',
      },
      {
        type: 'callout',
        tone: 'tip',
        title: copy.takeawayTitle,
        body: copy.takeawayBody,
        background: 'subtle',
        spacing: 'compact',
      },
      cta,
    ];
  }
  return pageSchemaDocumentSchema.parse({
    version: 1,
    title,
    description: copy.metaDescription,
    sections,
  });
}

export function createPageSchemaSpec() {
  const schema = z.toJSONSchema(pageSchemaDocumentSchema, {
    io: 'input',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  delete schema.$schema;
  return {
    schema,
    sections: PAGE_SECTION_CATALOG.map((section) => ({ ...section })),
    example: structuredClone(PAGE_SCHEMA_EXAMPLE),
    templates: PAGE_TEMPLATE_CATALOG.map((template) => ({ ...template })),
    guidelines: [...PAGE_DESIGN_GUIDELINES],
  };
}

export type PageSchemaDocument = z.output<typeof pageSchemaDocumentSchema>;
export type PageSchemaSpec = ReturnType<typeof createPageSchemaSpec>;
