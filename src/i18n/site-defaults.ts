import type { Locale } from './config';

export interface LocalizedSiteDefaults {
  description: string;
  tagline: string;
  bio: string;
  footerNote: string;
  focus: string[];
  navigation: Array<{ label: string; href: string }>;
}

/**
 * Built-in identity copy for non-default locales. Values stored in
 * `site_settings` (or `localeSettings.<locale>`) always win.
 */
export const LOCALIZED_SITE_DEFAULTS: Record<Locale, LocalizedSiteDefaults> = {
  'zh-CN': {
    description: 'Lumia 的个人博客与知识空间，记录 AI 工程、Web 开发与长期主义的思考。',
    tagline: 'Personal Blog & Knowledge Space',
    bio: '写代码，也写关于代码的思考。这里存放一些可以被反复阅读的长文，关于智能系统、网页与知识的组织方式。',
    footerNote: '写作、代码与长期主义。',
    focus: ['AI Engineering', 'Web Development', 'Knowledge Systems'],
    navigation: [
      { label: 'Home', href: '/' },
      { label: 'Articles', href: '/articles' },
      { label: 'Categories', href: '/categories' },
      { label: 'Tags', href: '/tags' },
      { label: 'About', href: '/about' },
    ],
  },
  en: {
    description:
      "Lumia's personal blog and knowledge space — notes on AI engineering, web development and long-term thinking.",
    tagline: 'Personal Blog & Knowledge Space',
    bio: "Writing code, and writing about the craft. A home for long-form essays you can return to — on intelligent systems, the web, and how we organize knowledge.",
    footerNote: 'Writing, code, and the long game.',
    focus: ['AI Engineering', 'Web Development', 'Knowledge Systems'],
    navigation: [
      { label: 'Home', href: '/' },
      { label: 'Articles', href: '/articles' },
      { label: 'Categories', href: '/categories' },
      { label: 'Tags', href: '/tags' },
      { label: 'About', href: '/about' },
    ],
  },
  ja: {
    description: 'Lumia のパーソナルブログ兼ナレッジスペース。AI エンジニアリング、Web 開発、長期的な視点についての記録です。',
    tagline: 'Personal Blog & Knowledge Space',
    bio: 'コードを書き、コードについて考える。知能システム、Web、そして知識の整理について、繰り返し読める長文を置いています。',
    footerNote: '書くこと、コード、そして長期的な視点。',
    focus: ['AI エンジニアリング', 'Web 開発', 'ナレッジシステム'],
    navigation: [
      { label: 'ホーム', href: '/' },
      { label: '記事', href: '/articles' },
      { label: 'カテゴリ', href: '/categories' },
      { label: 'タグ', href: '/tags' },
      { label: 'このサイト', href: '/about' },
    ],
  },
};
