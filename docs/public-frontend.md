# Lumiaki 公开前台实现报告

日期：2026-12-29

## 1. 范围与审计结论

本报告只覆盖公开博客前台。开始实现时，工作区只有 Astro 7 + Cloudflare adapter 的脚手架与依赖；没有可复用的前台源码、文章 Service/Repository 或 D1 迁移。随后并入的 `posts` / `post_revisions` / `post_tags` 数据模型成为前台唯一数据源，本前台没有另建文章表、没有修改编辑器 Schema，也没有绕过发布流程。

设计参考只有 **Haklex**（仓库版本 `dedb92ac`，包版本 `0.76.1`）。未引入 Fuwari、AstroPaper、Hexo 主题或其他博客模板。

公开读取语义：

- `posts.status = 'published'`
- `posts.published_revision_id` 指向的修订属于同一篇文章，且修订状态为 `published`
- `posts.published_at` 非空且已到当前时间
- 永远不读取 `current_revision_id` 作为展示内容
- 按当前语言过滤：`posts.locale = 当前语言`（默认 `zh-CN`，`/en`、`/ja` 前缀由 middleware 重写并注入 `locals.locale`）；分类/标签名称与描述使用该语言译文并回退基础值

草稿、`superseded` 修订、未来发布时间文章、未发布或缺失的译文不会进入列表、分类、标签、归档、搜索、RSS 或 sitemap。

## 2. Haklex 实际复用

### 2.1 包与实际入口

| 包 | 本前台使用的真实入口 / 能力 |
| --- | --- |
| `@haklex/rich-compose` | `RichRenderer`、`mergeModules`、`dedupNodes`、`wrapLazy` 以及 `./modules/*` 的模块化渲染器 |
| `@haklex/rich-editor/static` | 静态节点、`NestedContentRendererProvider`、`sharedStyles`、`semanticClassNames`、主题与 Variant 能力 |
| `@haklex/rich-compose/style.css` | 公开站渲染器与静态组件样式来源；公开布局不再额外引入编辑器专用的 `@haklex/rich-editor-ui/style.css`（该样式只在后台编辑器配置中加载） |
| `@haklex/rich-style-token` | 颜色、字体、间距、圆角、阴影等 `--rc-*` token（通过 Haklex 样式和主题 class 生效） |
| `@haklex/rich-renderer-codeblock` | 同步静态代码块渲染器 `CodeBlockRenderer` |
| `@haklex/rich-renderer-mermaid` | 同步静态 Mermaid 渲染器 |
| `@haklex/rich-renderer-linkcard` 等 | 由 compose 模块间接使用的静态渲染组件 |
| `@haklex/rich-ext-whiteboard` | 仅在浏览器动态加载的 Excalidraw 白板渲染器 |
| compose 子模块 | `alert`、`banner`、`chart`、`chat`、`code-block`、`code-snippet`、`embed`、`file`、`gallery`、`image`、`katex`、`link-card`、`mention`、`mermaid`、`nested-doc`、`poll`、`ruby`、`steps`、`video` |

确认过的实际 API 事实：

- 0.76.1 不存在独立的 `rich-static-renderer` 包；`RichRenderer` 位于 `@haklex/rich-compose` 的 `static-renderer`。
- 公开详情页使用 `@haklex/rich-compose/renderer` 之外的显式子模块列表，避免把 whiteboard 的浏览器场景静态带入 Worker 全局作用域。
- `RichRenderer` 由 `@haklex/rich-editor/static` 的 headless editor 解析 Lexical 状态，再用静态节点渲染；公开页面没有 `composeEditor`、`RichEditor` 或编辑器插件运行时。
- `composeRenderer` 在 0.76.1 不转发 `lang`。本前台用 Haklex 导出的 `mergeModules` / `wrapLazy` / `dedupNodes` 和 `RichRenderer` 复用同一套组合逻辑，同时显式转发当前语言的 `lang`（`zh-CN` / `en` / `ja`），让对应语言标点排版生效。

### 2.2 主题与 Variant

- 正文使用 Haklex `article` Variant；标题层级、正文行高、引用、列表、表格、代码、提示、图片说明都来自 Haklex 的 `article` / 共享正文样式。
- 页面外壳、卡片边界、元信息、按钮和输入框直接使用 `--rc-*` Neutral token；Lumiaki 没有另建一套颜色体系。
- Light / Dark / System 通过 `html[data-theme]`（解析后的实际主题）、`html[data-theme-mode]`（`light` / `dark` / `system` 偏好）与全局 `.dark` 切换；`ArticleRenderer` 监听 `lumia:themechange` 并同步 `RichRenderer` 的 `theme` prop。Schema 页面与首页富文本模块首屏使用请求时解析出的主题，水合后由 `useDocumentTheme` 跟随页面切换（含 `ClientRouter` 换页后的主题写入）。
- Schema 页面、图表与列表组件统一使用 `--rc-*` token；静态 Haklex 代码块会输出内联浅色高亮背景，前台由 `.rich-content` 规则重绑定到 `--rc-code-bg` 和 `--hls-dark`，因此正文与代码块无需刷新即可随主题切换。
- 首屏内联脚本优先读取 `localStorage` / cookie 中的 `lumia-theme`（支持 `light` / `dark` / `system`）；未保存偏好时使用 `site_settings.defaultTheme`，为 `system` 时读取 `prefers-color-scheme` 并监听系统主题实时变化。`ThemeToggle` 三态循环（浅色 → 深色 → 跟随系统），图标同步反映当前状态（移动端底栏仅保留图标，状态通过图标与 `aria-label` / `title` 表达）。
- `article`、`note`、`comment` 三种 Variant 均保留在渲染组合中；博客文章详情固定使用 `article`。

### 2.3 兼容性适配

1. **表格 hydration**  
   Haklex 0.76.1 的 builtin table 输出 `<table><tr>`，浏览器解析时会自动插入 `<tbody>`，导致首帧 hydration mismatch。`RichArticleContent` 使用 `builtinNodeOverrides.table` 输出相同 Haklex 语义 class 的 `table`，并显式包裹 `<tbody>`。

2. **Whiteboard / Excalidraw 与 Workers**  
   `@haklex/rich-ext-whiteboard` 0.76.1 的 `viewport-fit` 在模块顶层调用 `crypto.getRandomValues()`。Cloudflare Workers 禁止在请求处理之外生成随机值，直接静态导入会使文章 Worker 在模块初始化阶段返回 500。  
   `WhiteboardAdapter` 实现同 Schema（`type: 'excalidraw'`、`snapshot`、`version: 1`）的兼容节点：
   - SSR 与首次客户端渲染输出确定性占位；
   - 进入浏览器后动态加载 Haklex 白板渲染器，实际场景 SVG 正常渲染；
   - 白板脚本不进入服务端全局作用域，且不修改 Lexical 数据结构。

3. **客户端交互范围**  
   公开文章页只有以下客户端岛：`ArticleRenderer`（含图片预览）、`SearchDialog`、`ThemeToggle`。代码块复制、Mermaid 图片、KaTeX、表格、Gallery、Grid、Details、Task List、Link Card、Video、Mention 均由 Haklex 静态渲染器输出；Mermaid 与 KaTeX 仅在包含相应节点时加载对应客户端资源。

4. **ESM / React 19 / Lexical 0.54**  
   所有 Haklex 包锁定在 `0.76.1`，React 为 19.x，Lexical 为 0.54.x；公开前台在 Astro 7 的 Cloudflare adapter 14 / workerd 下完成 SSR、hydration 与 API 验证。

## 3. 页面实现

| 路由 | 实现内容 |
| --- | --- |
| `/` | 个人介绍、写作方向、社交链接、精选文章、最新文章列表、分类与标签轻量入口 |
| `/articles` | 按发布时间形成跨月跨年时间轴（桌面固定年份/月份索引、移动折叠索引、平滑跳转与当前月份高亮），展示全部公开文章并提供年份/月份统计与空状态；不提供关键词搜索、分类/标签/排序筛选与分页 |
| `/posts/[slug]` | 标题、摘要、作者、发布时间、更新时间、阅读时间、分类、标签、可选封面；Haklex 静态正文；桌面侧边 TOC / 移动折叠 TOC；当前章节高亮；阅读进度；返回顶部；代码复制；图片预览；上下篇；相关文章 |
| `/categories` | 分类名称、描述、文章数量、每类最近文章列表、查看全部入口 |
| `/tags` | 默认以全幅固定背景展示标签语义图谱（服务端确定性力导向布局、共现连线、悬停邻域预览、点击切换详情；桌面端图谱网络避开右侧标签索引，点阵底纹铺满视口），正文、标签索引侧栏与移动折叠索引叠加其上，并提供每个标签的最近文章列表与查看全部入口 |
| `/archives` | 按年份、月份分组的简洁归档列表 |
| `/about` | 使用 Haklex `articleVariant` 的关于页，包含个人介绍、正在做的事、技术方向、兴趣、项目与社交入口 |
| `/search` | 无 JS 可用的全站搜索页；`/api/blog/search` 供 SearchDialog 使用 |
| `/rss.xml` | 真实已发布文章 RSS 2.0 |
| `/sitemap.xml` | 静态路由 + 已发布文章 urlset |
| `/404` | 品牌一致的 404 页面 |

SearchDialog 支持 `Ctrl/⌘ + K` 与 `/` 打开、`↑/↓` 选择、`Enter` 跳转、`Esc` 关闭、焦点还回、空查询提示、加载中、错误、无结果状态和关键词 `<mark>` 高亮。

多语言路由与页面：

- 默认语言简体中文使用无前缀路径；English 与 日本語 使用 `/en/...`、`/ja/...`。middleware 识别前缀后重写至同一套 Astro 路由并设置 `locals.locale` / `locals.canonicalPath`，因此所有公开页面组件共用同一实现；`/`、文章、归档、分类、标签、搜索、关于、404、独立页面 `/pages/:slug` 均有对应语言版本。
- 界面文案来自 `src/i18n/resources.ts`（随 Worker 打包的 zh-CN/en/ja 资源，i18next core 每语言独立实例），站点名称/描述/导航/社交链接来自 `getPublicSiteConfig(env, locale)`（`site_settings.localeSettings` 覆盖 + 内置默认）。页头/移动菜单提供默认收起的语言下拉菜单（触发器仅显示当前语言短标，展开后列出可用语言并标记当前项），切换到当前页面的对应语言路径并保留查询与 hash；支持点击外部、失焦或 Escape 关闭，移动端菜单向上展开。文章/页面详情页只列出同组中已发布的译文语言；若除当前语言外没有其他已发布译文，则直接隐藏语言切换器（不会跳转到文章列表或首页）。尚未发布的对应语言页面仍可访问路由，但文章/页面按其语言已发布内容显示或 404。
- `BaseHead` 按当前语言输出 `<html lang>`、canonical、`hreflang`（`zh-CN` / `en` / `ja` 及 `x-default`）与 `og:locale`/`og:locale:alternate`；alternates 仅包含同译文组内已发布且有公开地址的版本，noindex 预览页不输出 hreflang。
- `/rss.xml` 默认中文，`/en/rss.xml`、`/ja/rss.xml` 输出对应语言已发布文章与站点文案；`/sitemap.xml` 列出所有语言静态路由、已发布文章及页面 URL，并按 `translation_group_id` 输出 `xhtml:link` 交替语言链接。
- 多语言总开关：`site_settings.multilingualEnabled=false` 时，`/en`、`/ja` 前缀 302 回无前缀路径；`PublicLayout` 的 `alternates`/`localeLinks` 只保留默认语言（隐藏语言切换器与 en/ja hreflang）；详情页不显示回退提示/noindex；公开 API 与 `/api/blog/posts/:slug` 忽略 `locale` 按默认语言返回；sitemap 只列静态默认路由与每个翻译组的原文行（默认路径）；已发布译文与站点 `localeSettings` 保留，重新开启后恢复原行为。自定义全局导航/写作主题在未单独配置的语言中沿用（链接自动加 `/en`、`/ja` 前缀）。

## 4. 数据层与 API

### 4.1 Repository / Service 边界

- `src/server/blog/repository.ts`：按固定 SQL + 绑定参数构造公开只读查询；只读 `posts` + `published_revision_id` 对应修订 + `post_tags` / `tags` / `categories`；按 `locale` 过滤内容并 LEFT JOIN `category_translations` / `tag_translations`（`COALESCE(NULLIF(translation,''), base)` 回退），另提供按 `translation_group_id` 查询已发布译文行的接口供 alternates/sitemap 使用。
- `src/server/blog/service.ts`：将 D1 行映射为前台领域对象，解析 Lexical JSON，生成 TOC，计算阅读时间、搜索摘要和相关文章。
- `src/server/services/public-site-config.ts`：按语言合并全局设置、`localeSettings` 与 `LOCALIZED_SITE_DEFAULTS`，本地化导航/社交链接，并按语言短缓存（设置保存时整体失效）；输出 `multilingualEnabled` 供中间件、布局与公开 API 使用。
- 页面只调用 Service；浏览器不接触 D1；API 只返回已经过公开过滤的结果，不提供任何编辑/发布入口。内容译文由后台人工维护或经后台 AI Core 生成草稿后人工审阅发布。公开 HTML 详情页在目标语言无已发布译文时回退展示源语言已发布内容（保持请求语言 UI，带提示、`noindex`、源语言 canonical 与全部语言切换链接）；公开 JSON API 仍精确按 `?locale=` 匹配。若已发布修订带有 `metadata.aiTranslation`（后台 AI 翻译生成），文章标题下方会显示 AI 翻译标注（`AiTranslationNotice`，文案随请求语言本地化），说明译文来源语言并提示以原文为准。

### 4.2 公开 API

| 方法 | 路径 | 参数 |
| --- | --- | --- |
| GET | `/api/blog/posts` | `page`、`pageSize`、`category`、`tag`、`q`、`sort`、`locale?` |
| GET | `/api/blog/posts/:slug` | 已发布文章 slug；`locale?` |
| GET | `/api/blog/categories` | `locale?` |
| GET | `/api/blog/tags` | `locale?` |
| GET | `/api/blog/search?q=` | 查询字符串（该语言标题、摘要、正文、分类、标签）；`locale?` |

`locale` 缺省为 `zh-CN`，接受 `zh`、`en-US`、`ja_JP` 等别名；未知值回退默认语言。搜索正文使用 `post_revisions.markdown`，不是前端拼装摘要；未发布修订的 Markdown 不会参与搜索。分类/标签的本地化名称也参与该语言搜索，且不会跨语言匹配。

### 4.3 本地验证数据

`scripts/generate-seed.mjs` 生成 `seed/demo.sql`，仅用于本地验证，不会由应用自动加载。种子包含：

- 12 篇已发布文章、1 篇草稿、1 篇带更新草稿的已发布文章（用于验证发布版本隔离）；
- 4 个分类、10 个标签；
- 覆盖标题、段落、引用、列表、任务列表、表格、代码块、Mermaid、KaTeX、图片、视频、Alert、Banner、Link Card、Gallery、Grid、Details、Excalidraw、Mention；
- 所有种子正文均由 Haklex 的真实 LiteXML / Markdown 转换器生成 `litexml` 与 `markdown`，没有手写第二套转换协议。

## 5. 文件清单

新增 / 修改的前台文件：

- 配置与样式：`src/env.d.ts`、`src/config/site.ts`、`src/styles/global.css`
- 内容与数据：`src/lib/content/{lexical,search,types,mapper,timeline}.ts`、`src/lib/tags/graph.ts`、`src/lib/format.ts`、`src/server/db.ts`、`src/server/blog/{repository,service,http}.ts`
- 公共组件：`src/components/ui/Icon.tsx`、`src/components/blog/{BlogHeader,BlogFooter,BlogNavigation,BlogProfile,ArticleList,ArticleItem,FeaturedArticle,CategoryList,TagList,TagNav,PageIntro,ArticlesTimeline,TimelineNav,EmptyState,CoverImage}.astro`、`src/components/blog/{SearchDialog,ThemeToggle}.tsx`、`src/components/seo/BaseHead.astro`
- 阅读组件：`src/components/article/{RichArticleContent,ArticleRenderer,WhiteboardAdapter}.tsx`、`src/components/article/{ArticleHeader,ArticleTOC,ArticleProgress,ArticleNavigation,RelatedArticles}.astro`
- 布局与页面：`src/layouts/{PublicLayout,ArticleLayout}.astro`、`src/pages/{index,articles,categories,tags,archives,about,search,404}.astro`、`src/pages/posts/[slug].astro`、`src/pages/{rss.xml,sitemap.xml}.ts`
- API：`src/pages/api/blog/{posts,categories,tags,search}.ts`、`src/pages/api/blog/posts/[slug].ts`
- 静态资源：`public/favicon.svg`、`public/robots.txt`、`public/images/*.svg`
- 脚本与种子：`src/scripts/tag-graph.ts`、`scripts/generate-seed.mjs`、`scripts/run-local.mjs`、`seed/demo.sql`
- 测试：`tests/lexical.test.ts`、`tests/search.test.ts`、`tests/repositories.test.ts`、`tests/timeline.test.ts`、`tests/tag-graph.test.ts`、`tests/helpers/sqlite-d1.ts`
- 工程配置：`package.json`（前台依赖与本地脚本）、`.gitignore`

## 6. 验证结果

验证日期：2026-12-29；Node 26.8.1；Windows 11。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 0 errors / 0 warnings / 15 hints（Astro + TS） |
| `npm run lint` | 0 warnings / 0 errors |
| `npm test` | 23 个测试文件、132 项全部通过（含时间轴分组与标签图算法） |
| `npm run build` | 成功，Cloudflare Worker 入口与客户端产物生成完成 |

浏览器回归（生产预览，系统 Chrome 159 headless）：

- 桌面 `1440×1000` 与移动 `390×844` 均无横向溢出；
- 首页、文章列表/详情、分类、标签、归档、关于、搜索页全部返回 200；
- Articles 页搜索栏与筛选栏（分类、标签、排序下拉及筛选按钮）均已移除；时间轴跨 2026/2025 两个年份、11 个月份分组；统计信息与空状态生效；桌面索引点击、滚动高亮与触底高亮正确；移动折叠索引可展开并跳转；
- 首页 SearchDialog：`Ctrl+K` 打开、输入 2 个结果、3 处关键词高亮、`Esc` 关闭；
- ThemeToggle：`#ffffff → #0a0a0a`、`#171717 → #ededed`，cookie 与 dark class 同步；
- 文章页：7 个标题与 7 个 TOC 链接一一对应；代码复制后按钮变为 `Copied`；TOC 点击后 URL hash、scrollY、当前章节与进度条同步；返回顶部回到顶部；上下篇与相关文章存在；
- 富内容实测：代码块 1、KaTeX 2、Mermaid 1、表格 1、Alert 1、Banner 1、Link Card 1、图片 4、Grid 1、Details 1、Task List 3、Mention 2、Video 1；Hydration 后 Whiteboard SVG 渲染完成；图片预览打开与 `Esc` 关闭成功；
- 移动端：移动导航、搜索弹层、折叠 TOC、折叠时间轴索引、代码块、返回顶部均可用；
- 标签页：语义图谱默认作为全幅固定背景显示，滚动时保持视口锚定（top 为站点头部下沿，底部由不透明页脚遮挡），桌面端（1100–1920 宽）所有节点均位于侧栏之外可交互；1440 与 390 均无横向溢出；节点悬停/点击、侧栏悬停预览与切换、移动折叠索引、键盘聚焦、`?tag=` 无 JS 回退、ClientRouter 往返、reduced-motion 降级、暗色主题均通过；
- 生产预览控制台：无 error / warning；文章页 hydration 无错误。

说明：自动化检查覆盖布局可见性、溢出、DOM 计数、计算颜色与交互行为，但最终主观视觉判断仍建议在浏览器中打开若干页面确认。

## 7. 已知限制

1. **公开可见性模型**：现有 Schema 只有 `draft` / `published`，没有隐藏字段。当前“允许公开访问”映射为“状态已发布 + 已发布修订有效 + 发布时间已到”。如果将来需要 `private` / `unlisted`，需要扩展 Schema 与发布 Service，前台条件也应在同一语义下扩展。
2. **Mermaid 资源体积**：为保证 Mermaid 在 SSR 首屏即有内容，当前使用同步静态渲染器，包含 Pele 的渲染代码会随文章页共享静态渲染 chunk 加载；没有加载完整编辑器。若后续对文章页 JS 体积有更严格预算，可将“SSR 同步渲染 + 客户端按需渲染”拆成更细的适配层。
3. **后台内容方向**：文章、分类、标签的写入由后台和 AI Core 服务负责；公开前台不提供写入能力。本报告只验证公开读取和发布版本隔离。
4. **本地演示数据**：`seed/demo.sql` 是可选本地验证内容，不随 migration 自动执行；生产应使用真实文章。
5. **自动化与人工视觉**：浏览器截图已生成用于验证，但未替代人工对字体、留白和长期内容质量的最终审美判断。
6. **多语言内容**：公开界面支持 zh-CN（默认）/ en / ja，并可在后台 Settings → 多语言 关闭（关闭后仅默认语言站点、前缀 302、语言切换器/hreflang 隐藏、API 忽略 locale、自动翻译停用，已有译文保留）；文章、页面、分类、标签、站点文案的译文在后台人工维护，或经全局 AI Core 翻译生成独立草稿后人工发布；不提供批量翻译、跨语言自动同步或自动发布，后台界面仍为中文。文章/页面详情页在目标语言无已发布译文时回退展示源语言已发布内容（提示、`noindex`、源 canonical、语言切换器仍可用），草稿/未来发布内容不会通过回退公开；公开 JSON API 在开启多语言时只精确匹配该语言已发布内容，关闭时固定默认语言。`public-frontend.md` 第 6 节的历史浏览器验收在引入多语言前完成，多语言新增逻辑以 `tests/i18n.test.ts`、`tests/i18n-content.test.ts` 与 `tests/translation-jobs.test.ts` 的单元/集成测试为准；关闭开关已用本地 dev + API/浏览器回归（19/19 与 8/8）。

## 8. 全局媒体展示规范（2026-12-29）

公开站所有媒体展示复用 `src/components/media/` 与 `src/styles/media-display.css`，不按页面重复实现：

| 组件 | 行为 |
| --- | --- |
| `MediaImage` | 支持 `aspect`（`auto` / `square` / `landscape` / `portrait` / `video`）与 `fit`（`cover` / `contain`），默认 `loading="lazy"`，无效 URL 或加载失败时渲染中性图标占位（不出现破图图标）；除 `onError` 外还在 hydration 后检查 `img.complete && img.naturalWidth === 0`，覆盖 SSR 阶段已失败的图片 |
| `MediaVideo` | 固定比例容器（`auto` / `video` / `landscape` / `square` / `portrait`）、可选 `poster`、原生 `controls` + `playsInline`、默认预加载 `metadata`，**不自动播放**；无有效源或加载失败显示占位 |
| `AudioPlayer` | 统一播放器：播放/暂停、可点击进度条、当前/总时长、音量、标题/说明与可选封面；用于文章 `LumiaAudioNode`、`MediaGallery` 音频项与页面媒体区块 |
| `MediaGallery` | 统一图集：`layout`（`grid` / `masonry` / `strip`）、`columns` 2–4、`aspect`；图片点击打开共享灯箱，视频使用 `MediaVideo`，音频使用 `AudioPlayer`；条目可带标题/说明/链接，外链自动 `noopener noreferrer` |
| `ImageLightbox` / `MediaLightboxHost` | 共享灯箱：Escape 关闭、左右键/按钮循环切换、点击遮罩关闭、计数、打开/关闭时焦点恢复；`MediaLightboxHost` 监听文章/富文本的 `lumia:image-open` 事件，`MediaGallery` 直接复用同一灯箱 |

接入点：

- **文章**：`RichArticleContent`（Haklex `RichRenderer` + compose 模块）注册自定义 `LumiaAudioNode` 渲染 `AudioPlayer`，图片/图库点击派发 `lumia:image-open`，由文章页宿主的共享灯箱处理；编辑器预览使用同一组合。
- **独立页面**：`PageSchemaRenderer` 渲染 `hero`（含 `backgroundImage`、`imageUrl` 用 `MediaImage`）、共享布局 `backgroundImage`、`mediaGallery` 与 `mediaShowcase`（`SchemaLists.tsx` 的作品卡片，媒体用统一图片/视频组件与占位）。
- **首页模块**：`HomeModules.astro` 除既有结构化/文字模块外渲染 `mediaGallery` 与 `mediaShowcase`，与独立页面共用 Schema 与组件；`visible: false` 跳过。
- **首页身份与分享**：`site_settings` 的 `authorAvatar`、`homeHeroImage` 在 `BlogProfile` 渲染头像与首屏主视觉；`homeBackgroundImage` 在 `index.astro` 通过 `--home-bg-image` 作为低透明度背景；`shareImage` 在 `BaseHead` 作为文章/页面未自带封面时的默认 OG/Twitter 图片。
- **加载失败兜底**：全局 `src/scripts/media-fallback.ts` 仅为普通 SSR `<img data-media-fallback>`（如头像/历史封面）监听错误并替换为内联 SVG 占位；React 的 `MediaImage` 自带失败占位，不依赖该脚本，避免 SSR/hydration 竞争。
- **Studio/motion 兼容**：`site-motion.ts` 在 React 岛屿 hydration 完成前不改写其 DOM；`public/studio-bridge.js` 的布局宽度通过桥接自有 `<style data-studio-layout>` 应用，避免 SSR/React 19 hydration mismatch。

验证：`.tmp/verify-global-media.mjs`（本地 dev + 系统 Chrome，49/49 项通过）在实际发布的独立页面与首页模块中验证图片/视频/音频/Gallery/Showcase、损坏图片中性占位、视频 poster/controls/无 `autoplay`、音频播放/暂停/标题/封面、灯箱键盘与点击交互、桌面 1440px 与移动 390px 无横向溢出，且无未预期 console/page error（仅故意构造的损坏图片测试产生加载错误日志）。
