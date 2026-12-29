import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createHeadlessEditor } from '@lexical/headless';
import { allHeadlessNodes, $toMarkdown } from '@haklex/rich-headless';
import { serializeToXml, createDefaultRegistry } from '@haklex/rich-litexml';

import { estimateReadingMinutes, extractPlainText } from '../src/lib/content/lexical.ts';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputPath = resolve(rootDir, 'seed/demo.sql');

const FORMAT = {
  bold: 1,
  italic: 2,
  strikethrough: 4,
  underline: 8,
  code: 16,
  subscript: 32,
  superscript: 64,
  highlight: 128,
};

const t = (value, format = 0) => ({
  type: 'text',
  text: value,
  format,
  detail: 0,
  mode: 'normal',
  style: '',
  version: 1,
});

const p = (...children) => ({
  type: 'paragraph',
  children,
  direction: 'ltr',
  format: '',
  indent: 0,
  textFormat: 0,
  textStyle: '',
  version: 1,
});

const h = (tag, ...children) => ({
  type: 'heading',
  tag,
  children,
  direction: 'ltr',
  format: '',
  indent: 0,
  version: 1,
});

const quote = (...children) => ({
  type: 'quote',
  children,
  direction: 'ltr',
  format: '',
  indent: 0,
  version: 1,
});

const li = (...children) => ({
  type: 'listitem',
  children,
  value: 1,
  direction: 'ltr',
  format: '',
  indent: 0,
  version: 1,
});

const list = (listType, items) => ({
  type: 'list',
  listType,
  tag: listType === 'number' ? 'ol' : 'ul',
  start: 1,
  children: items,
  direction: 'ltr',
  format: '',
  indent: 0,
  version: 1,
});

const ul = (...items) => list('bullet', items);
const ol = (...items) => list('number', items);
const ulText = (...values) => ul(...values.map((value) => li(p(t(value)))));
const olText = (...values) => ol(...values.map((value) => li(p(t(value)))));

const checklist = (items) =>
  list(
    'check',
    items.map((item, index) => ({
      type: 'listitem',
      checked: item.checked,
      value: index + 1,
      children: [p(t(item.label))],
      direction: 'ltr',
      format: '',
      indent: 0,
      version: 1,
    })),
  );

const link = (url, ...children) => ({
  type: 'link',
  url,
  rel: null,
  target: null,
  title: null,
  children,
  direction: 'ltr',
  format: '',
  indent: 0,
  version: 1,
});

const codeBlock = (language, code) => ({
  type: 'code-block',
  language,
  code,
  version: 1,
});

const katexBlock = (equation) => ({ type: 'katex-block', equation, version: 1 });
const katexInline = (equation) => ({ type: 'katex-inline', equation, version: 1 });
const mermaid = (diagram) => ({ type: 'mermaid', diagram, version: 1 });

const image = (src, altText, caption, width = 1440, height = 900) => ({
  type: 'image',
  src,
  altText,
  caption,
  width,
  height,
  version: 1,
});

const gallery = (images) => ({
  type: 'gallery',
  layout: 'grid',
  aspect: '4:3',
  fit: 'cover',
  images,
  version: 1,
});

const video = (src, width = 1280, height = 720) => ({
  type: 'video',
  src,
  width,
  height,
  version: 1,
});

const substate = (...children) => ({
  root: {
    children,
    direction: 'ltr',
    format: '',
    indent: 0,
    type: 'root',
    version: 1,
  },
});

const alert = (alertType, ...children) => ({
  type: 'alert-quote',
  alertType,
  content: substate(...children),
  version: 1,
});

const banner = (bannerType, ...children) => ({
  type: 'banner',
  bannerType,
  content: substate(...children),
  version: 1,
});

const details = (summary, open, ...children) => ({
  type: 'details',
  summary,
  open,
  children,
  direction: 'ltr',
  format: '',
  indent: 0,
  version: 1,
});

const table = (rows) => ({
  type: 'table',
  children: rows.map((row) => ({
    type: 'tablerow',
    children: row.map((cell) => ({
      type: 'tablecell',
      headerState: cell.header ? 1 : 0,
      colSpan: 1,
      rowSpan: 1,
      width: null,
      children: [p(t(cell.text))],
      direction: 'ltr',
      format: '',
      indent: 0,
      version: 1,
    })),
    direction: 'ltr',
    format: '',
    indent: 0,
    version: 1,
  })),
  direction: 'ltr',
  format: '',
  indent: 0,
  version: 1,
});

const linkCard = (url, title, description, favicon) => ({
  type: 'link-card',
  url,
  title,
  description,
  ...(favicon ? { favicon } : {}),
  version: 1,
});

const mention = (platform, handle, displayName) => ({
  type: 'mention',
  platform,
  handle,
  displayName,
  version: 1,
});

const grid = (cols, gap, cells) => ({
  type: 'grid-container',
  cols,
  gap,
  cells: cells.map((children) => substate(...children)),
  version: 1,
});

const whiteboard = (snapshot) => ({
  type: 'excalidraw',
  snapshot: JSON.stringify(snapshot),
  version: 1,
});

const state = (...children) => ({
  root: {
    children,
    direction: 'ltr',
    format: '',
    indent: 0,
    type: 'root',
    version: 1,
  },
});

const article1 = state(
  p(t('我一直在想，一个个人博客到底需要多少界面。')),
  p(
    t(
      '我们见过太多把首页做成仪表盘的博客：文章、标签、阅读量、社交按钮、订阅横幅，所有东西都在争夺同一块注意力。但阅读本身是一件很安静的事。它需要的是合适的行宽、清楚的层级，以及一点不被打扰的空白。',
    ),
  ),
  h('h2', t('内容应该站在前面')),
  p(
    t(
      '所以这次重新设计 Lumia Blog，我没有先画卡片，而是先确定三件事：一篇文章从哪里开始、怎样被扫读、又在哪里结束。',
    ),
  ),
  quote(p(t('页面不是内容的容器，它只是让内容被看见的方式。'))),
  p(
    t(
      '这个判断听起来很抽象，但它直接影响了很多细节。比如文章列表不再使用大封面，日期退到左侧成为节奏，而不是装饰；首页的精选文章可以很大，但它的背景仍然是纸面，而不是一块彩色横幅。',
    ),
  ),
  h('h2', t('三个很小的决定')),
  ol(
    li(p(t('把标题的字号交给内容，而不是交给卡片。'))),
    li(p(t('让元信息只保留真正帮助判断的信息：分类、日期、阅读时间。'))),
    li(
      p(
        t(
          '同一种交互只出现一次。既然有搜索，就在任何页面都能按同一个快捷键打开。',
        ),
      ),
    ),
  ),
  h('h2', t('写作是主语')),
  p(
    t(
      '界面会变化，文章会留下来。一个博客真正需要维护的，不是越来越多的模块，而是让旧文章仍然可读、可找、可被重新发现的能力。',
    ),
  ),
  p(t('这就是“把博客重新交还给阅读”的意思。不是把页面做得更空，而是让每一个留下的元素都有理由。')),
);

const article2 = state(
  p(
    t(
      '一个内容站点最需要的，通常不是复杂，而是可预测。文章在哪里、发布后会发生什么、请求经过哪些步骤，都应该能被清楚地回答。',
    ),
  ),
  h('h2', t('为什么是 Workers')),
  p(
    t(
      'Cloudflare Workers 把阅读路径缩得很短：请求到达边缘节点，渲染页面，必要时读取 D1。没有需要常驻的应用服务器，也没有单独维护的缓存层。对于一个以文字为主的个人博客，这种简单是一种优势。',
    ),
  ),
  h('h2', t('静态优先，动态按需')),
  p(t('公开页面只做读取。编辑器和发布流程可以很复杂，但它们不应该出现在读者的请求路径里。')),
  codeBlock(
    'ts',
    [
      'const page = await getArticle(slug);',
      'if (!page) return new Response("Not found", { status: 404 });',
      '',
      'return renderArticle(page);',
    ].join('\n'),
  ),
  p(t('这里的边界比技术选型更重要：公开层永远只读取已发布版本。草稿、修订中的内容和后台元数据不会越过这条线。')),
  h('h2', t('一次请求的路径')),
  mermaid(
    [
      'graph LR',
      '  Request[Reader request] --> Route[Public route]',
      '  Route --> Service[Public blog service]',
      '  Service --> D1[(D1)]',
      '  Service --> Render[Static renderer]',
      '  Render --> Page[HTML]',
    ].join('\n'),
  ),
  p(
    t(
      '这条路径里没有模型调用，也没有编辑器运行时。读者看到的每一个字，都来自已经发布的那一版内容。',
    ),
  ),
  h('h2', t('把边界写下来')),
  ulText(
    '公开查询只连接 posts 与 published_revision_id 指向的 revision。',
    '当前草稿可以继续编辑，但不会覆盖已经发布的内容。',
    '渲染器只负责把 Lexical 状态变成 HTML，不再承担内容决策。',
  ),
  alert(
    'note',
    p(
      t(
        '发布权限属于内容系统，而不是展示层。博客前台不提供任何绕过它的入口。',
      ),
    ),
  ),
);

const article3 = state(
  p(
    t(
      '编辑器在解决输入问题：光标、选区、撤销、协作、粘贴。渲染器在解决输出问题：把一份确定的内容状态，稳定地变成页面。它们共享数据格式，但不应该共享运行时。',
    ),
  ),
  h('h2', t('一份状态，两种职责')),
  table([
    [{ text: '部分', header: true }, { text: '关心的问题', header: true }],
    [{ text: '编辑器' }, { text: '如何写入、修改、撤销与协作' }],
    [{ text: '静态渲染器' }, { text: '如何快速、稳定、可访问地展示' }],
    [{ text: '内容服务' }, { text: '谁可以写、谁可以读、哪一版已经发布' }],
  ]),
  p(t('把这三件事混在一起，最早出问题的往往是读者：页面开始下载与自己无关的代码，渲染结果开始依赖交互状态。')),
  h('h2', t('为什么使用 Haklex')),
  p(
    t('Haklex 把节点、静态渲染器和主题 token 放在同一个设计系统里。对博客来说，最有价值的不是编辑器本身，而是 '),
    t('@haklex/rich-compose', FORMAT.code),
    t(' 提供的渲染组合方式和 '),
    t('@haklex/rich-style-token', FORMAT.code),
    t(' 定义的中性色与排版尺度。'),
  ),
  alert(
    'warning',
    p(
      t(
        '静态渲染不等于取消所有客户端代码。代码块的复制与高亮、图片预览、白板缩放仍然需要交互；关键是不加载完整编辑器。',
      ),
    ),
  ),
  h('h2', t('一条可以检查的规则')),
  quote(
    p(
      t(
        '公开页面只导入静态渲染入口。任何只有编辑器才需要的插件、工具条和状态管理，都应该留在后台。',
      ),
    ),
  ),
  p(t('这条规则足够简单，也足够具体。它让博客的每个页面都能保持快速，同时给编辑器留下自由演进的空间。')),
);

const article4 = state(
  p(
    t(
      '一个 Agent 表现得是否可靠，很大程度上取决于它看到的上下文是否清楚。把更多文字塞进窗口，并不等于给了它更多理解。',
    ),
  ),
  h('h2', t('上下文不是容器')),
  p(
    t(
      '我更愿意把上下文看成一张工作台：当前目标放在最上面，真正相关的材料放在手边，其余的东西留在可以检索的地方。',
    ),
  ),
  banner(
    'tip',
    p(t('先固定目标，再补充材料。任何无法追溯到当前目标的上下文，都值得再问一次“为什么它在这里”。')),
  ),
  h('h2', t('让上下文可检查')),
  p(t('如果一个系统不能解释它为什么带上了某段材料，那它就很难被信任。下面这些问题，是我设计 Agent 时的检查清单：')),
  details(
    '我会检查哪些内容？',
    false,
    p(t('目标、约束、已知事实和待确认的问题，比“尽可能多的历史记录”更重要。')),
    ulText('当前任务是否被明确写出', '材料是否来自可信来源', '结论能否回到具体证据'),
  ),
  checklist([
    { label: '明确当前目标与完成标准', checked: true },
    { label: '只保留与当前步骤相关的材料', checked: true },
    { label: '在输出中标明不确定的部分', checked: true },
    { label: '把长期记忆留在可检索的外部存储', checked: false },
  ]),
  h('h2', t('更小的约定')),
  p(
    t('Lumia Blog 的 AI Core 把工具调用、数据访问与展示层分开；编辑器里的写作 Agent 则只处理当前文档。两条路径共享模型网关和权限边界，但不共享浏览器里的执行环境。这些约定看起来琐碎，却决定了一个系统是否容易检查。'),
  ),
  p(t('如果你也在做类似的事，欢迎在 '), mention('GH', 'ChanYiCYJ', 'Lumia'), t(' 找我聊聊。')),
  quote(p(t('可靠的智能，来自清楚的环境，而不是更长的提示词。'))),
);

const article5 = state(
  p(
    t(
      '留白经常被误解为“还没想好放什么”。事实上，好的留白是一种非常具体的编辑决定：它告诉读者哪里应该停下来，哪里可以继续。',
    ),
  ),
  h('h2', t('空白在做什么')),
  p(
    t(
      '一篇长文里，标题上方的空白帮助读者切换主题，段落之间的空白让论证有呼吸，页面两侧的空白则把视线拉回正文。它们不是装饰，而是结构的一部分。',
    ),
  ),
  image(
    '/images/plate-layout.svg',
    '三栏排版示意：正文居中，两侧保留空白，右侧是目录',
    '图：正文、页边与目录之间的关系。',
  ),
  p(
    t(
      '这也是为什么博客文章详情采用窄栏：一行文字太长时，眼睛回到下一行会很费力。合适的行宽能让阅读节奏自然发生。',
    ),
  ),
  h('h2', t('几条可以遵守的规则')),
  olText(
    '相邻两个模块之间，只用一种距离层级，不用负边距制造“惊喜”。',
    '同一屏里，只保留一个最主要的视觉焦点。',
    '当不确定某个元素是否有用时，先删掉它，看看页面是否真的变差。',
  ),
  quote(p(t('留白不是没有内容，而是让已有的内容更容易被看见。'))),
  p(t('当页面安静下来，文字本身会开始说话。')),
);

const article6 = state(
  p(
    t(
      '一篇文章可以同时包含文字、代码、公式、图表和可展开的细节。挑战不在于支持多少组件，而在于让它们看起来仍然属于同一个页面。',
    ),
  ),
  p(t('下面这些组件，正好构成了一次完整的排版检查。它们都来自 Haklex 的静态渲染体系。')),
  h('h2', t('先看整体')),
  checklist([
    { label: '标题、段落与引用保持同一套行高和间距', checked: true },
    { label: '代码块、公式与表格不会撑破正文栏', checked: true },
    { label: '交互只出现在真正需要交互的地方', checked: true },
  ]),
  p(t('任务列表、表格和提示块都应该是正文的一部分，而不是漂浮在文章外面的卡片。')),
  h('h2', t('提示与折叠')),
  alert(
    'note',
    p(t('提示块用于补充上下文。它应该被读到，但不应该打断主线。')),
  ),
  banner(
    'tip',
    p(t('把可选的细节放进折叠块，让需要它的人自己展开。')),
  ),
  details(
    '这些组件从哪里来？',
    false,
    p(t('正文组件来自 Haklex 的静态渲染模块，视觉上共享同一套主题变量。')),
    ulText('提示与横幅用于补充信息', '代码、Mermaid 和公式各有自己的渲染器', '表格、图片与视频保持正文的节奏'),
  ),
  h('h2', t('代码与图表')),
  codeBlock(
    'ts',
    [
      'const render = (value: SerializedEditorState) => (',
      '  <RichRenderer value={value} variant="article" />',
      ');',
    ].join('\n'),
  ),
  mermaid(
    [
      'graph LR',
      '  Editor[Editor] --> State[Lexical JSON]',
      '  State --> Renderer[RichRenderer]',
      '  Renderer --> Page[Public page]',
    ].join('\n'),
  ),
  p(
    t('行内公式 '),
    katexInline('E = mc^2'),
    t(' 和行内代码 '),
    t('variant="article"', FORMAT.code),
    t(' 可以出现在同一段文字里，而不破坏句子的节奏。'),
  ),
  katexBlock(String.raw`\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}`),
  h('h2', t('表格与图片')),
  table([
    [{ text: '组件', header: true }, { text: '职责', header: true }, { text: '阅读时的角色', header: true }],
    [{ text: 'Alert' }, { text: '补充上下文' }, { text: '提示' }],
    [{ text: 'Code Block' }, { text: '展示可复制的代码' }, { text: '例子' }],
    [{ text: 'Mermaid' }, { text: '把流程变成图形' }, { text: '结构' }],
    [{ text: 'Excalidraw' }, { text: '承载手绘草稿' }, { text: '思考过程' }],
  ]),
  image(
    '/images/plate-notes.svg',
    '笔记与批注的排版示意，页面上有多行文字和几个蓝色标记',
    '图：笔记、行与旁注之间的关系。',
  ),
  gallery([
    { src: '/images/plate-order.svg', alt: '由多个色块组成的版面编排示意', width: 1440, height: 900 },
    { src: '/images/plate-layout.svg', alt: '正文与目录的栅格布局示意', width: 1440, height: 900 },
    { src: '/images/plate-notes.svg', alt: '带有蓝色标记的笔记页面示意', width: 1440, height: 900 },
  ]),
  p(t('图片画廊沿用同一套圆角、边框与说明文字样式，点击图片可以打开预览。')),
  h('h2', t('并排布局')),
  grid(2, '16px', [
    [p(t('左侧单元格可以是一段说明文字，也可以是列表或引用。'))],
    [p(t('右侧单元格与左侧共享同一套正文样式，只是被放进一个更窄的容器里。'))],
  ]),
  h('h2', t('视频与白板')),
  video('https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4'),
  whiteboard({
    elements: [
      {
        id: 'rect1',
        type: 'rectangle',
        x: 100,
        y: 100,
        width: 220,
        height: 120,
        strokeColor: '#1c1c1c',
        backgroundColor: '#f2f1ed',
        fillStyle: 'solid',
        strokeWidth: 2,
        roughness: 1,
        opacity: 100,
        seed: 1,
        version: 1,
        versionNonce: 1,
        isDeleted: false,
        boundElements: null,
        updated: 1,
        link: null,
        locked: false,
      },
      {
        id: 'ellipse1',
        type: 'ellipse',
        x: 380,
        y: 120,
        width: 160,
        height: 80,
        strokeColor: '#3b6ef6',
        backgroundColor: '#dbe7ff',
        fillStyle: 'solid',
        strokeWidth: 2,
        roughness: 1,
        opacity: 100,
        seed: 2,
        version: 1,
        versionNonce: 2,
        isDeleted: false,
        boundElements: null,
        updated: 1,
        link: null,
        locked: false,
      },
    ],
    appState: {},
    files: {},
  }),
  h('h2', t('引用与链接')),
  quote(p(t('好的内容组件不会打断阅读。它们只是让同一篇文章拥有了更多表达方式。'))),
  linkCard('https://astro.build/', 'Astro', 'The web framework for content-driven websites.'),
  p(
    t('Haklex 的作者是 '),
    mention('GH', 'innei', 'Innei'),
    t('；这个博客的作者是 '),
    mention('GH', 'ChanYiCYJ', 'Lumia'),
    t('。'),
  ),
  p(t('你也可以直接回到 '), link('/articles', t('文章列表')), t('，继续读下一篇。')),
);

const article7 = state(
  p(t('写作是一种缓存。我们把读过的东西、想过的路径和犯过的错误压缩成文字，下次需要时，就不必重新经历一遍。')),
  quote(p(t('一篇好文章，是给未来的自己留下的一张地图。'))),
  h('h2', t('缓存了什么')),
  ulText(
    '一个问题的来龙去脉，而不只是最后的选择。',
    '当时的约束与权衡，帮助未来的自己判断是否还适用。',
    '那些没有写进结论、却真正影响思考过程的细节。',
  ),
  p(
    t(
      '也正因为如此，我越来越少写“速查表”，更多写那些需要时间才能形成的判断。速查表会过期，判断方式不会。',
    ),
  ),
  h('h2', t('让缓存可以失效')),
  p(t('缓存不是永久有效的。写下日期、上下文和适用边界，是让文字在变化之后仍然有用的方式。')),
  p(t('写作不是为了证明自己已经知道，而是为了保留继续思考的入口。')),
);

const article8 = state(
  p(t('静态渲染很适合以阅读为主的内容，但它并不是一个可以无脑套用的答案。理解它的边界，比记住它的好处更有用。')),
  h('h2', t('什么时候静态足够')),
  p(
    t(
      '当内容已经确定、读者只需要阅读时，服务端把 Lexical 状态渲染成 HTML，浏览器只负责少量增强。这是最稳定的一条路径。',
    ),
  ),
  codeBlock(
    'ts',
    [
      'const state = editor.parseEditorState(serialized);',
      'const html = renderToStaticMarkup(<RichRenderer value={state} variant="article" />);',
    ].join('\n'),
  ),
  h('h2', t('什么时候需要边界')),
  alert(
    'warning',
    p(t('富交互组件需要被明确标注。折叠块是原生 HTML，代码高亮可以按需加载，白板和图片预览则需要客户端状态。')),
  ),
  ulText(
    '代码高亮与复制可以在进入视口后再启用。',
    'Mermaid 可以同步生成 SVG，避免布局抖动。',
    '图片预览与白板交互属于增强能力，不应阻塞正文出现。',
  ),
  h('h2', t('一个更实际的结论')),
  p(t('把静态渲染当作默认值，把客户端交互当作例外。这样得到的不只是更快的首屏，也是一套更容易推理的页面行为。')),
);

const article9 = state(
  p(t('知识库回答“我保存过什么”，工作台回答“接下来做什么”。两者之间的差距，往往不是模型能力，而是上下文是否围绕当前任务被重新组织。')),
  h('h2', t('从检索到行动')),
  olText(
    '先确认目标与输出形态。',
    '检索相关材料，而不是把整个知识库交给模型。',
    '让工具调用产生的中间结果可检查、可撤销。',
    '把结果写回长期存储，让下一次任务从中受益。',
  ),
  p(t('这条路径里，最重要的界面不是聊天框，而是用户可以看到系统正在做什么、以及结果如何被保存。')),
  h('h2', t('可见性是一种产品能力')),
  p(t('当工具调用、审批和失败原因都能被看见，用户才可能把更重要的任务交给系统。这比在回答里多写几段解释更有价值。')),
  quote(p(t('知识只有进入下一步行动，才真正完成了一次流动。'))),
);

const article10 = state(
  p(t('颜色越多，页面越容易显得热闹，却不一定更清楚。为一个以文字为主的博客建立色彩系统，关键是让每一种颜色只承担一种职责。')),
  h('h2', t('中性色是骨架')),
  table([
    [{ text: '层级', header: true }, { text: '用途', header: true }],
    [{ text: '正文' }, { text: '标题、段落与主要内容' }],
    [{ text: '次级文字' }, { text: '摘要、引用与说明' }],
    [{ text: '辅助文字' }, { text: '日期、分类与元信息' }],
    [{ text: '边框' }, { text: '分隔结构与内容区域' }],
  ]),
  p(t('中性色不是“没有颜色”，而是把注意力留给真正重要的地方。只要层级是清楚的，一篇文章不需要额外的品牌色来证明自己有设计。')),
  h('h2', t('强调色要克制')),
  p(t('Lumia 沿用 Haklex 的强调色，只用于链接、选中状态和极少数需要被记住的标记。它不应该出现在每一张卡片、每一个图标和每一条边框上。')),
  alert('tip', p(t('如果一个颜色可以用中性色替代而不损失信息，那么它大概率不该出现。'))),
  p(t('这套规则也延伸到暗色模式：背景更深、文字更亮，但层级关系保持不变。读者切换主题时，不应该需要重新学习页面结构。')),
);

const article11 = state(
  p(t('当 Agent 开始调用工具，界面需要回答的问题就变了：不是“它说了什么”，而是“它做了什么、现在到哪一步、结果是否可信”。')),
  h('h2', t('调用是一种状态')),
  p(t('一次工具调用至少有开始、进行中、成功、失败或被拦截几种状态。把这些状态压缩成一段文字，会丢失用户最需要的信息。')),
  ulText('正在调用哪个工具', '为什么调用它', '是否等待确认', '失败后是否可以重试'),
  h('h2', t('让确认成为界面的一部分')),
  p(t('高风险操作不应该藏在滚动日志里。把参数、影响范围和需要确认的内容放在同一个上下文中，用户才能在真正理解之后做决定。')),
  quote(p(t('好的 Agent 界面，让自动化显得透明，而不是神秘。'))),
  p(t('这也是为什么 Lumia 的 AI 工作台把审批、运行记录和最终结果放进同一套界面，而不是散落在不同的弹窗里。')),
);

const article12 = state(
  p(t('这一年读得不算快，但有几本书在之后很久都还在起作用。趁年末，把它们放在一起，做一个不需要排序的记录。')),
  h('h2', t('关于系统')),
  ulText(
    '系统的复杂性，往往来自我们不愿承认的约束。',
    '好的抽象不是隐藏细节，而是让人知道什么时候需要看细节。',
    '可维护性是一种产品能力，不是工程洁癖。',
  ),
  h('h2', t('关于写作')),
  p(t('我越来越相信，写作的价值有一半发生在写完之后：当你隔一段时间重读，发现自己当时没有看见的东西。')),
  quote(p(t('阅读是把别人的思考借过来，写作是把它还回去。'))),
  h('h2', t('明年')),
  p(t('继续读，继续写，继续做一些需要时间才能看到结果的事。少一点即时反馈，多一点长期记忆。')),
);

const articleDraft = state(
  p(t('这是一篇尚未完成的笔记。它还没有准备好被公开发布。')),
  h('h2', t('稍后再写')),
  p(t('草稿会保留在编辑器中，但不会出现在公开的文章列表、分类页、标签页或搜索里。')),
);

const categories = [
  { id: 'cat-engineering', slug: 'engineering', name: '工程', description: '构建、工具与工程实践。' },
  { id: 'cat-design', slug: 'design', name: '设计', description: '界面、排版与阅读体验。' },
  { id: 'cat-ai', slug: 'ai', name: '智能', description: 'AI 系统、Agent 与知识工作。' },
  { id: 'cat-notes', slug: 'notes', name: '随笔', description: '一些没有归类的想法。' },
];

const tags = [
  { id: 'tag-astro', slug: 'astro', name: 'Astro' },
  { id: 'tag-ai', slug: 'ai', name: 'AI' },
  { id: 'tag-agents', slug: 'agents', name: 'Agent' },
  { id: 'tag-cloudflare', slug: 'cloudflare', name: 'Cloudflare' },
  { id: 'tag-design', slug: 'design', name: '设计' },
  { id: 'tag-haklex', slug: 'haklex', name: 'Haklex' },
  { id: 'tag-knowledge', slug: 'knowledge', name: '知识管理' },
  { id: 'tag-typescript', slug: 'typescript', name: 'TypeScript' },
  { id: 'tag-writing', slug: 'writing', name: '写作' },
  { id: 'tag-typography', slug: 'typography', name: '排版' },
];

const categoryName = (id) => categories.find((category) => category.id === id)?.name ?? id;
const tagName = (id) => tags.find((tag) => tag.id === id)?.name ?? id;

const articles = [
  {
    id: 'seed-post-01',
    slug: 'return-blog-to-reading',
    title: '把博客重新交还给阅读',
    excerpt: '当页面安静下来，文字本身会开始说话。一次关于首页、列表与文章详情的重新设计。',
    categoryId: 'cat-design',
    tagIds: ['tag-design', 'tag-writing', 'tag-haklex', 'tag-typography'],
    publishedAt: '2026-12-20T09:00:00.000Z',
    revisionAt: '2026-12-22T10:30:00.000Z',
    featured: true,
    coverImage: '/images/cover-reading.svg',
    coverAlt: '纸面上的文字行与一枚蓝色圆环',
    content: article1,
  },
  {
    id: 'seed-post-02',
    slug: 'quiet-content-system-on-workers',
    title: '在 Cloudflare Workers 上搭一套安静的内容系统',
    excerpt: '静态优先，动态按需：让请求路径里只留下读者真正需要的东西。',
    categoryId: 'cat-engineering',
    tagIds: ['tag-cloudflare', 'tag-astro', 'tag-typescript'],
    publishedAt: '2026-11-28T08:00:00.000Z',
    revisionAt: '2026-11-28T08:00:00.000Z',
    coverImage: '/images/cover-system.svg',
    coverAlt: '深色背景上的节点与连接线',
    content: article2,
  },
  {
    id: 'seed-post-03',
    slug: 'separate-editor-and-renderer',
    title: '为什么我把编辑器和渲染器分开',
    excerpt: '它们共享数据格式，但不应该共享运行时。',
    categoryId: 'cat-engineering',
    tagIds: ['tag-haklex', 'tag-typescript', 'tag-design'],
    publishedAt: '2026-10-16T08:00:00.000Z',
    revisionAt: '2026-10-18T11:20:00.000Z',
    coverImage: '/images/cover-render.svg',
    coverAlt: '左侧的编辑器与右侧的渲染结果示意图',
    content: article3,
  },
  {
    id: 'seed-post-04',
    slug: 'inspectable-context-for-agents',
    title: '给 Agent 一个可检查的上下文',
    excerpt: '可靠的智能，来自清楚的环境，而不是更长的提示词。',
    categoryId: 'cat-ai',
    tagIds: ['tag-ai', 'tag-agents', 'tag-knowledge'],
    publishedAt: '2026-09-24T08:00:00.000Z',
    revisionAt: '2026-09-24T08:00:00.000Z',
    coverImage: '/images/cover-context.svg',
    coverAlt: '同心圆与两侧的信息块',
    content: article4,
  },
  {
    id: 'seed-post-05',
    slug: 'whitespace-is-not-empty',
    title: '留白不是空白',
    excerpt: '留白是一种非常具体的编辑决定：它告诉读者哪里应该停下来，哪里可以继续。',
    categoryId: 'cat-design',
    tagIds: ['tag-design', 'tag-typography'],
    publishedAt: '2026-08-18T08:00:00.000Z',
    revisionAt: '2026-08-18T08:00:00.000Z',
    coverImage: '/images/cover-space.svg',
    coverAlt: '大片留白中的方形与蓝色小方块',
    content: article5,
  },
  {
    id: 'seed-post-06',
    slug: 'content-components-on-one-page',
    title: '把复杂内容放进一张页面',
    excerpt: '从代码、公式到 Excalidraw，一次完整的富内容排版检查。',
    categoryId: 'cat-design',
    tagIds: ['tag-haklex', 'tag-design', 'tag-astro', 'tag-typography'],
    publishedAt: '2026-07-26T08:00:00.000Z',
    revisionAt: '2026-07-26T08:00:00.000Z',
    featured: true,
    coverImage: '/images/cover-components.svg',
    coverAlt: '深色背景上的多种几何组件与排列',
    content: article6,
  },
  {
    id: 'seed-post-07',
    slug: 'writing-as-cache',
    title: '写作是一种缓存',
    excerpt: '一篇好文章，是给未来的自己留下的一张地图。',
    categoryId: 'cat-notes',
    tagIds: ['tag-writing', 'tag-knowledge'],
    publishedAt: '2026-07-07T08:00:00.000Z',
    revisionAt: '2026-07-07T08:00:00.000Z',
    content: article7,
  },
  {
    id: 'seed-post-08',
    slug: 'limits-of-static-rendering',
    title: '静态渲染的边界',
    excerpt: '把静态渲染当作默认值，把客户端交互当作例外。',
    categoryId: 'cat-engineering',
    tagIds: ['tag-haklex', 'tag-astro'],
    publishedAt: '2026-06-15T08:00:00.000Z',
    revisionAt: '2026-06-15T08:00:00.000Z',
    content: article8,
  },
  {
    id: 'seed-post-09',
    slug: 'from-knowledge-base-to-workbench',
    title: '从知识库到工作台',
    excerpt: '知识只有进入下一步行动，才真正完成了一次流动。',
    categoryId: 'cat-ai',
    tagIds: ['tag-ai', 'tag-knowledge'],
    publishedAt: '2026-05-09T08:00:00.000Z',
    revisionAt: '2026-05-09T08:00:00.000Z',
    content: article9,
  },
  {
    id: 'seed-post-10',
    slug: 'a-restrained-color-system',
    title: '一套克制的颜色系统',
    excerpt: '让每一种颜色只承担一种职责。',
    categoryId: 'cat-design',
    tagIds: ['tag-design', 'tag-typography'],
    publishedAt: '2026-04-02T08:00:00.000Z',
    revisionAt: '2026-04-02T08:00:00.000Z',
    content: article10,
  },
  {
    id: 'seed-post-11',
    slug: 'tool-calls-as-interface',
    title: '把工具调用当作产品界面',
    excerpt: '好的 Agent 界面，让自动化显得透明，而不是神秘。',
    categoryId: 'cat-ai',
    tagIds: ['tag-ai', 'tag-agents'],
    publishedAt: '2026-03-11T08:00:00.000Z',
    revisionAt: '2026-03-11T08:00:00.000Z',
    content: article11,
  },
  {
    id: 'seed-post-12',
    slug: 'notes-on-reading-2025',
    title: '2025 年的阅读记录',
    excerpt: '继续读，继续写，继续做一些需要时间才能看到结果的事。',
    categoryId: 'cat-notes',
    tagIds: ['tag-writing', 'tag-knowledge'],
    publishedAt: '2025-12-30T08:00:00.000Z',
    revisionAt: '2025-12-30T08:00:00.000Z',
    content: article12,
  },
];

const draft = {
  id: 'seed-post-draft',
  slug: 'unfinished-notes',
  title: '尚未完成的笔记',
  excerpt: '这是一篇尚未完成的笔记。',
  categoryId: 'cat-notes',
  tagIds: ['tag-writing'],
  content: articleDraft,
  createdAt: '2026-12-26T08:00:00.000Z',
};

const databaseRegistry = createDefaultRegistry();
let markdownFailures = 0;
let litexmlFailures = 0;

function escapeXml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function stateToMarkdown(value) {
  try {
    const editor = createHeadlessEditor({ nodes: allHeadlessNodes });
    editor.setEditorState(editor.parseEditorState(JSON.stringify(value)));
    return editor.getEditorState().read(() => $toMarkdown());
  } catch {
    markdownFailures += 1;
    return extractPlainText(value);
  }
}

function stateToLitexml(value) {
  try {
    return serializeToXml(value, databaseRegistry);
  } catch {
    litexmlFailures += 1;
    return `<doc>\n  <p>${escapeXml(extractPlainText(value))}</p>\n</doc>\n`;
  }
}

const sqlString = (value) => {
  if (value === null || value === undefined) return 'NULL';
  return `'${String(value).replaceAll("'", "''")}'`;
};

const insertStatements = [];
const allPostIds = [...articles.map((article) => article.id), draft.id];

insertStatements.push('-- Auto-generated by scripts/generate-seed.mjs');
insertStatements.push('-- Local verification only. This file is not loaded by the application.');
insertStatements.push('BEGIN TRANSACTION;');
insertStatements.push(
  `DELETE FROM post_tags WHERE post_id IN (${allPostIds.map(sqlString).join(', ')});`,
);
insertStatements.push(
  `DELETE FROM post_revisions WHERE post_id IN (${allPostIds.map(sqlString).join(', ')});`,
);
insertStatements.push(`DELETE FROM posts WHERE id IN (${allPostIds.map(sqlString).join(', ')});`);

for (const category of categories) {
  insertStatements.push(
    `INSERT OR REPLACE INTO categories (id, name, slug, description, created_at) VALUES (${[
      sqlString(category.id),
      sqlString(category.name),
      sqlString(category.slug),
      sqlString(category.description),
      sqlString('2025-12-01T00:00:00.000Z'),
    ].join(', ')});`,
  );
}
for (const tag of tags) {
  insertStatements.push(
    `INSERT OR REPLACE INTO tags (id, name, slug, created_at) VALUES (${[
      sqlString(tag.id),
      sqlString(tag.name),
      sqlString(tag.slug),
      sqlString('2025-12-01T00:00:00.000Z'),
    ].join(', ')});`,
  );
}

function metadataFor(article, revisionAt) {
  return JSON.stringify({
    excerpt: article.excerpt,
    category: categoryName(article.categoryId),
    tags: article.tagIds.map(tagName),
    coverImage: article.coverImage,
    coverAlt: article.coverAlt,
    featured: article.featured ?? false,
    readingMinutes: estimateReadingMinutes(extractPlainText(article.content)),
    updatedNote: revisionAt,
  });
}

for (const article of articles) {
  const contentJson = JSON.stringify(article.content);
  const markdown = stateToMarkdown(article.content);
  const litexml = stateToLitexml(article.content);
  const metadataJson = metadataFor(article, article.revisionAt);
  const revisionId = `${article.id}-r1`;
  const hasPendingDraft = article.id === 'seed-post-01';
  const draftRevisionId = `${article.id}-r2`;
  const currentRevisionId = hasPendingDraft ? draftRevisionId : revisionId;
  const createdAt = article.publishedAt;
  const updatedAt = hasPendingDraft ? '2026-12-24T07:20:00.000Z' : article.revisionAt;

  insertStatements.push(
    `INSERT INTO posts (id, author_id, slug, status, category_id, current_revision_id, published_revision_id, created_at, updated_at, published_at) VALUES (${[
      sqlString(article.id),
      'NULL',
      sqlString(article.slug),
      sqlString('published'),
      sqlString(article.categoryId),
      sqlString(currentRevisionId),
      sqlString(revisionId),
      sqlString(createdAt),
      sqlString(updatedAt),
      sqlString(article.publishedAt),
    ].join(', ')});`,
  );
  insertStatements.push(
    `INSERT INTO post_revisions (id, post_id, version, title, lexical_state_json, litexml, markdown, metadata_json, status, created_by, created_at) VALUES (${[
      sqlString(revisionId),
      sqlString(article.id),
      '1',
      sqlString(article.title),
      sqlString(contentJson),
      sqlString(litexml),
      sqlString(markdown),
      sqlString(metadataJson),
      sqlString('published'),
      'NULL',
      sqlString(article.revisionAt),
    ].join(', ')});`,
  );
  if (hasPendingDraft) {
    insertStatements.push(
      `INSERT INTO post_revisions (id, post_id, version, title, lexical_state_json, litexml, markdown, metadata_json, status, created_by, created_at) VALUES (${[
        sqlString(draftRevisionId),
        sqlString(article.id),
        '2',
        sqlString(`${article.title}（修订中）`),
        sqlString(contentJson),
        sqlString(litexml),
        sqlString(markdown),
        sqlString(metadataJson),
        sqlString('draft'),
        'NULL',
        sqlString(updatedAt),
      ].join(', ')});`,
    );
  }
  for (const tagId of article.tagIds) {
    insertStatements.push(
      `INSERT INTO post_tags (post_id, tag_id, created_at) VALUES (${[
        sqlString(article.id),
        sqlString(tagId),
        sqlString(createdAt),
      ].join(', ')});`,
    );
  }
}

{
  const draftRevisionId = `${draft.id}-r1`;
  const metadataJson = JSON.stringify({
    excerpt: draft.excerpt,
    category: categoryName(draft.categoryId),
    tags: draft.tagIds.map(tagName),
  });
  insertStatements.push(
    `INSERT INTO posts (id, author_id, slug, status, category_id, current_revision_id, published_revision_id, created_at, updated_at, published_at) VALUES (${[
      sqlString(draft.id),
      'NULL',
      sqlString(draft.slug),
      sqlString('draft'),
      sqlString(draft.categoryId),
      sqlString(draftRevisionId),
      'NULL',
      sqlString(draft.createdAt),
      sqlString(draft.createdAt),
      'NULL',
    ].join(', ')});`,
  );
  insertStatements.push(
    `INSERT INTO post_revisions (id, post_id, version, title, lexical_state_json, litexml, markdown, metadata_json, status, created_by, created_at) VALUES (${[
      sqlString(draftRevisionId),
      sqlString(draft.id),
      '1',
      sqlString(draft.title),
      sqlString(JSON.stringify(draft.content)),
      sqlString(stateToLitexml(draft.content)),
      sqlString(stateToMarkdown(draft.content)),
      sqlString(metadataJson),
      sqlString('draft'),
      'NULL',
      sqlString(draft.createdAt),
    ].join(', ')});`,
  );
  for (const tagId of draft.tagIds) {
    insertStatements.push(
      `INSERT INTO post_tags (post_id, tag_id, created_at) VALUES (${[
        sqlString(draft.id),
        sqlString(tagId),
        sqlString(draft.createdAt),
      ].join(', ')});`,
    );
  }
}

insertStatements.push('COMMIT;');
insertStatements.push('');

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, insertStatements.join('\n'), 'utf8');

console.log(`Wrote ${outputPath}`);
console.log(`Published seed articles: ${articles.length}; drafts: 1`);
console.log(`Markdown fallbacks: ${markdownFailures}; LiteXML fallbacks: ${litexmlFailures}`);
