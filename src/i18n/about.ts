import type { Locale } from './config';

export interface AboutContent {
  greeting: string;
  introParagraphs: string[];
  quote: string;
  principle: string;
  workHeading: string;
  workItems: Array<{ strong: string; text: string }>;
  focusHeading: string;
  focusLead: string;
  focusItems: string[];
  interestsHeading: string;
  interests: string;
  projectsHeading: string;
  blogHeading: string;
  blogText: string;
  chatHeading: string;
  chatPrefix: string;
  chatSuffix: string;
  siteHeading: string;
  siteParagraphs: string[];
  contactPrefix: string;
  contactSuffix: string;
  thanks: string;
}

export const ABOUT_CONTENT: Record<Locale, AboutContent> = {
  'zh-CN': {
    greeting: '你好，我是 Lumia。',
    introParagraphs: [
      '这里是我的个人博客，也是一个慢慢生长的知识空间。我写代码，也写关于代码的思考；更准确地说，是在记录自己如何理解智能系统、网页，以及知识的组织方式。',
    ],
    quote: '把复杂的事情写简单，把简单的事情做扎实。',
    principle: '我相信好的文章和好的软件有相似的品质：结构清楚、克制、经得起反复阅读。这个网站也按照同样的标准来搭建。',
    workHeading: '正在做的事',
    workItems: [
      { strong: 'Lumiaki', text: '：重新整理这个个人博客，让写作、发布与阅读回到内容本身。' },
      { strong: 'Lumia Chat', text: '：一个可以调用工具、维护知识与完成任务的 AI 工作台。' },
      { strong: '编辑器与 AI', text: '：探索富文本编辑、静态渲染和 Agent 协作之间更自然的边界。' },
    ],
    focusHeading: '技术方向',
    focusLead: '我主要关注这些问题：',
    focusItems: [
      'AI Agent、工具调用与上下文工程',
      'Web 应用的交互、性能与长期可维护性',
      '编辑器、排版系统与静态内容渲染',
      '个人知识管理，以及写作作为一种思考方式',
    ],
    interestsHeading: '兴趣',
    interests:
      '阅读非虚构作品，研究界面里的细节，做可以长期维护的小项目。也喜欢在散步时想问题——很多文章的最初提纲，都是在没有屏幕的时候形成的。',
    projectsHeading: '项目',
    blogHeading: 'Lumiaki',
    blogText: '你正在阅读的这个网站。前台使用 Astro 与 Cloudflare Workers，内容存放在 D1，正文由 Haklex 的静态渲染器以 article 排版呈现。',
    chatHeading: 'Lumia Chat',
    chatPrefix: '一个独立的 AI 工作台：支持工具调用、知识库、学习进度与可交互角色。源码在',
    chatSuffix: '上。',
    siteHeading: '关于这个网站',
    siteParagraphs: [
      '设计语言来自 Haklex 的 Neutral 主题与排版体系。首页负责介绍与精选，文章列表负责浏览，文章详情负责阅读；所有页面共享同一套颜色、间距与文字层级。',
      '这里没有评论系统，也不追求更新频率。如果某篇文章对你有帮助，欢迎通过',
    ],
    contactPrefix: '',
    contactSuffix: '找到我。',
    thanks: '感谢阅读。下一篇文章见。',
  },
  en: {
    greeting: "Hi, I'm Lumia.",
    introParagraphs: [
      "This is my personal blog and a knowledge space that grows slowly. I write code, and I write about code — more precisely, I record how I understand intelligent systems, the web, and the ways we organize knowledge.",
    ],
    quote: 'Write complex things simply, and build simple things solidly.',
    principle:
      'I believe good essays and good software share similar qualities: clear structure, restraint, and the ability to be read again and again. This site is built by the same standard.',
    workHeading: 'What I am working on',
    workItems: [
      { strong: 'Lumiaki', text: ': rebuilding this personal blog so writing, publishing and reading return to the content itself.' },
      { strong: 'Lumia Chat', text: ': an AI workspace that calls tools, maintains knowledge and completes tasks.' },
      { strong: 'Editor & AI', text: ': exploring a more natural boundary between rich text editing, static rendering and agent collaboration.' },
    ],
    focusHeading: 'Technical focus',
    focusLead: 'I mostly care about these questions:',
    focusItems: [
      'AI agents, tool calling and context engineering',
      'Interaction, performance and long-term maintainability of web apps',
      'Editors, typography systems and static content rendering',
      'Personal knowledge management, and writing as a way of thinking',
    ],
    interestsHeading: 'Interests',
    interests:
      'Reading non-fiction, studying the details of interfaces, and building small projects meant to last. I also like thinking while walking — many first outlines were formed without a screen.',
    projectsHeading: 'Projects',
    blogHeading: 'Lumiaki',
    blogText:
      'The site you are reading. The front end runs on Astro and Cloudflare Workers, content lives in D1, and articles are typeset by Haklex’s static renderer.',
    chatHeading: 'Lumia Chat',
    chatPrefix: 'A standalone AI workspace with tool calling, a knowledge base, learning progress and interactive characters. The source is on',
    chatSuffix: '.',
    siteHeading: 'About this site',
    siteParagraphs: [
      'The design language comes from Haklex’s Neutral theme and typography system. The home page introduces and features, the article list helps you browse, and the article page is for reading; every page shares the same colors, spacing and type hierarchy.',
      'There is no comment system here, and no chasing of publishing frequency. If an article helped you, feel free to reach me on',
    ],
    contactPrefix: '',
    contactSuffix: '.',
    thanks: 'Thanks for reading. See you in the next piece.',
  },
  ja: {
    greeting: 'こんにちは、Lumia です。',
    introParagraphs: [
      'ここは私のパーソナルブログであり、少しずつ育っていくナレッジスペースです。コードを書き、コードについて考えます。より正確には、知能システム、Web、そして知識の整理のしかたについての理解を記録しています。',
    ],
    quote: '複雑なことをシンプルに書き、シンプルなことを確かに積み上げる。',
    principle:
      'よい文章とよいソフトウェアには似た資質があると信じています。明快な構造、節度、そして何度でも読み返せること。このサイトも同じ基準で作られています。',
    workHeading: '取り組んでいること',
    workItems: [
      { strong: 'Lumiaki', text: '：この個人ブログを再整理し、執筆・公開・読書を内容そのものへ返しています。' },
      { strong: 'Lumia Chat', text: '：ツール呼び出し、知識の管理、タスク完了を担う AI ワークスペース。' },
      { strong: 'エディタと AI', text: '：リッチテキスト編集、静的レンダリング、エージェント協働のあいだにある、より自然な境界を探っています。' },
    ],
    focusHeading: '技術的な関心',
    focusLead: '主に次の問題に関心があります：',
    focusItems: [
      'AI エージェント、ツール呼び出し、コンテキストエンジニアリング',
      'Web アプリのインタラクション、パフォーマンス、長期的な保守性',
      'エディタ、タイポグラフィシステム、静的コンテンツのレンダリング',
      '個人の知識管理、そして思考の方法としての執筆',
    ],
    interestsHeading: '趣味',
    interests:
      'ノンフィクションを読むこと、UI の細部を眺めること、長く保守できる小さなプロジェクトを作ること。散歩しながら考えるのも好きです。多くの記事の最初の構想は、画面のないときに生まれました。',
    projectsHeading: 'プロジェクト',
    blogHeading: 'Lumiaki',
    blogText:
      'いまご覧になっているサイトです。フロントエンドは Astro と Cloudflare Workers、内容は D1 に保存され、本文は Haklex の静的レンダラーで組版されます。',
    chatHeading: 'Lumia Chat',
    chatPrefix: 'ツール呼び出し、ナレッジベース、学習進捗、対話的なキャラクターを備えた独立した AI ワークスペースです。ソースコードは',
    chatSuffix: 'にあります。',
    siteHeading: 'このサイトについて',
    siteParagraphs: [
      'デザイン言語は Haklex の Neutral テーマとタイポグラフィ体系に由来します。ホームは紹介と注目記事、記事一覧は閲覧、記事ページは読書のための場所です。すべてのページが同じ色、余白、文字階層を共有しています。',
      'ここにはコメントシステムはなく、更新頻度を追うこともありません。記事が役に立ったなら、',
    ],
    contactPrefix: '',
    contactSuffix: 'から気軽に連絡してください。',
    thanks: '読んでいただきありがとうございます。次の記事で。',
  },
};
