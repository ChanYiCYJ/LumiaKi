# Lumia Blog 公开前台实现报告

日期：2026-12-29

## 1. 范围与审计结论

本报告只覆盖公开博客前台。开始实现时，工作区只有 Astro 7 + Cloudflare adapter 的脚手架与依赖；没有可复用的前台源码、文章 Service/Repository 或 D1 迁移。随后并入的 `posts` / `post_revisions` / `post_tags` 数据模型成为前台唯一数据源，本前台没有另建文章表、没有修改编辑器 Schema，也没有绕过发布流程。

设计参考只有 **Haklex**（仓库版本 `dedb92ac`，包版本 `0.76.1`）。未引入 Fuwari、AstroPaper、Hexo 主题或其他博客模板。

公开读取语义：

- `posts.status = 'published'`
- `posts.published_revision_id` 指向的修订属于同一篇文章，且修订状态为 `published`
- `posts.published_at` 非空且已到当前时间
- 永远不读取 `current_revision_id` 作为展示内容

草稿、`superseded` 修订、未来发布时间文章不会进入列表、分类、标签、归档、搜索、RSS 或 sitemap。

## 2. Haklex 实际复用

### 2.1 包与实际入口

| 包 | 本前台使用的真实入口 / 能力 |
| --- | --- |
| `@haklex/rich-compose` | `RichRenderer`、`mergeModules`、`dedupNodes`、`wrapLazy` 以及 `./modules/*` 的模块化渲染器 |
| `@haklex/rich-editor/static` | 静态节点、`NestedContentRendererProvider`、`sharedStyles`、`semanticClassNames`、主题与 Variant 能力 |
| `@haklex/rich-editor-ui/style.css` | 代码块等静态组件所需样式；公开页面不导入编辑器 React 入口 |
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
- `composeRenderer` 在 0.76.1 不转发 `lang`。本前台用 Haklex 导出的 `mergeModules` / `wrapLazy` / `dedupNodes` 和 `RichRenderer` 复用同一套组合逻辑，同时显式转发 `lang="zh-CN"`，让中文标点排版生效。

### 2.2 主题与 Variant

- 正文使用 Haklex `article` Variant；标题层级、正文行高、引用、列表、表格、代码、提示、图片说明都来自 Haklex 的 `article` / 共享正文样式。
- 页面外壳、卡片边界、元信息、按钮和输入框直接使用 `--rc-*` Neutral token；Lumia 没有另建一套颜色体系。
- Light / Dark 通过 Haklex 的 `data-theme` 与全局 `.dark` 切换；`ArticleRenderer` 监听主题变化并同步 `RichRenderer` 的 `theme` prop。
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
| `/articles` | 按发布时间排序、搜索、分类筛选、标签筛选、最新/最早排序、分页、当前筛选条件 chips |
| `/posts/[slug]` | 标题、摘要、作者、发布时间、更新时间、阅读时间、分类、标签、可选封面；Haklex 静态正文；桌面侧边 TOC / 移动折叠 TOC；当前章节高亮；阅读进度；返回顶部；代码复制；图片预览；上下篇；相关文章 |
| `/categories` | 分类名称、描述、文章数量、每类最近文章列表、查看全部入口 |
| `/tags` | 标签名称、文章数量、每个标签的最近文章列表、查看全部入口 |
| `/archives` | 按年份、月份分组的简洁归档列表 |
| `/about` | 使用 Haklex `articleVariant` 的关于页，包含个人介绍、正在做的事、技术方向、兴趣、项目与社交入口 |
| `/search` | 无 JS 可用的全站搜索页；`/api/blog/search` 供 SearchDialog 使用 |
| `/rss.xml` | 真实已发布文章 RSS 2.0 |
| `/sitemap.xml` | 静态路由 + 已发布文章 urlset |
| `/404` | 品牌一致的 404 页面 |

SearchDialog 支持 `Ctrl/⌘ + K` 与 `/` 打开、`↑/↓` 选择、`Enter` 跳转、`Esc` 关闭、焦点还回、空查询提示、加载中、错误、无结果状态和关键词 `<mark>` 高亮。

## 4. 数据层与 API

### 4.1 Repository / Service 边界

- `src/server/blog/repository.ts`：按固定 SQL + 绑定参数构造公开只读查询；只读 `posts` + `published_revision_id` 对应修订 + `post_tags` / `tags` / `categories`。
- `src/server/blog/service.ts`：将 D1 行映射为前台领域对象，解析 Lexical JSON，生成 TOC，计算阅读时间、搜索摘要和相关文章。
- 页面只调用 Service；浏览器不接触 D1；API 只返回已经过公开过滤的结果，不提供任何编辑/发布入口。

### 4.2 公开 API

| 方法 | 路径 | 参数 |
| --- | --- | --- |
| GET | `/api/blog/posts` | `page`、`pageSize`、`category`、`tag`、`q`、`sort` |
| GET | `/api/blog/posts/:slug` | 已发布文章 slug |
| GET | `/api/blog/categories` | — |
| GET | `/api/blog/tags` | — |
| GET | `/api/blog/search?q=` | 查询字符串（标题、摘要、正文、分类、标签） |

搜索正文使用 `post_revisions.markdown`，不是前端拼装摘要；未发布修订的 Markdown 不会参与搜索。

### 4.3 本地验证数据

`scripts/generate-seed.mjs` 生成 `seed/demo.sql`，仅用于本地验证，不会由应用自动加载。种子包含：

- 12 篇已发布文章、1 篇草稿、1 篇带更新草稿的已发布文章（用于验证发布版本隔离）；
- 4 个分类、10 个标签；
- 覆盖标题、段落、引用、列表、任务列表、表格、代码块、Mermaid、KaTeX、图片、视频、Alert、Banner、Link Card、Gallery、Grid、Details、Excalidraw、Mention；
- 所有种子正文均由 Haklex 的真实 LiteXML / Markdown 转换器生成 `litexml` 与 `markdown`，没有手写第二套转换协议。

## 5. 文件清单

新增 / 修改的前台文件：

- 配置与样式：`src/env.d.ts`、`src/config/site.ts`、`src/styles/global.css`
- 内容与数据：`src/lib/content/{lexical,search,types,mapper}.ts`、`src/lib/format.ts`、`src/server/db.ts`、`src/server/blog/{repository,service,http}.ts`
- 公共组件：`src/components/ui/Icon.tsx`、`src/components/blog/{BlogHeader,BlogFooter,BlogNavigation,BlogProfile,ArticleList,ArticleItem,FeaturedArticle,CategoryList,TagList,PageIntro,Pagination,FilterBar,EmptyState,CoverImage}.astro`、`src/components/blog/{SearchDialog,ThemeToggle}.tsx`、`src/components/seo/BaseHead.astro`
- 阅读组件：`src/components/article/{RichArticleContent,ArticleRenderer,WhiteboardAdapter}.tsx`、`src/components/article/{ArticleHeader,ArticleTOC,ArticleProgress,ArticleNavigation,RelatedArticles}.astro`
- 布局与页面：`src/layouts/{PublicLayout,ArticleLayout}.astro`、`src/pages/{index,articles,categories,tags,archives,about,search,404}.astro`、`src/pages/posts/[slug].astro`、`src/pages/{rss.xml,sitemap.xml}.ts`
- API：`src/pages/api/blog/{posts,categories,tags,search}.ts`、`src/pages/api/blog/posts/[slug].ts`
- 静态资源：`public/favicon.svg`、`public/robots.txt`、`public/images/*.svg`
- 脚本与种子：`scripts/generate-seed.mjs`、`scripts/run-local.mjs`、`seed/demo.sql`
- 测试：`tests/lexical.test.ts`、`tests/search.test.ts`、`tests/repositories.test.ts`、`tests/helpers/sqlite-d1.ts`
- 工程配置：`package.json`（前台依赖与本地脚本）、`.gitignore`

## 6. 验证结果

验证日期：2026-12-29；Node 26.8.1；Windows 11。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 0 errors / 0 warnings / 13 hints（Astro + TS） |
| `npm run lint` | 0 warnings / 0 errors |
| `npm test` | 8 个测试文件、43 项全部通过（含本前台 14 项） |
| `npm run build` | 成功，Cloudflare Worker 入口与客户端产物生成完成 |

浏览器回归（生产预览，系统 Chrome 159 headless）：

- 桌面 `1440×1000` 与移动 `390×844` 均无横向溢出；
- 首页、文章列表/详情、分类、标签、归档、关于、搜索页全部返回 200；
- 分页第 2 页、分类筛选、标签筛选、排序、活动筛选 chips 生效；
- 首页 SearchDialog：`Ctrl+K` 打开、输入 2 个结果、3 处关键词高亮、`Esc` 关闭；
- ThemeToggle：`#ffffff → #0a0a0a`、`#171717 → #ededed`，cookie 与 dark class 同步；
- 文章页：7 个标题与 7 个 TOC 链接一一对应；代码复制后按钮变为 `Copied`；TOC 点击后 URL hash、scrollY、当前章节与进度条同步；返回顶部回到顶部；上下篇与相关文章存在；
- 富内容实测：代码块 1、KaTeX 2、Mermaid 1、表格 1、Alert 1、Banner 1、Link Card 1、图片 4、Grid 1、Details 1、Task List 3、Mention 2、Video 1；Hydration 后 Whiteboard SVG 渲染完成；图片预览打开与 `Esc` 关闭成功；
- 移动端：移动导航、搜索弹层、折叠 TOC、代码块、返回顶部均可用；
- 生产预览控制台：无 error / warning；文章页 hydration 无错误。

说明：自动化检查覆盖布局可见性、溢出、DOM 计数、计算颜色与交互行为，但最终主观视觉判断仍建议在浏览器中打开若干页面确认。

## 7. 已知限制

1. **公开可见性模型**：现有 Schema 只有 `draft` / `published`，没有隐藏字段。当前“允许公开访问”映射为“状态已发布 + 已发布修订有效 + 发布时间已到”。如果将来需要 `private` / `unlisted`，需要扩展 Schema 与发布 Service，前台条件也应在同一语义下扩展。
2. **Mermaid 资源体积**：为保证 Mermaid 在 SSR 首屏即有内容，当前使用同步静态渲染器，包含 Pele 的渲染代码会随文章页共享静态渲染 chunk 加载；没有加载完整编辑器。若后续对文章页 JS 体积有更严格预算，可将“SSR 同步渲染 + 客户端按需渲染”拆成更细的适配层。
3. **后台内容方向**：文章、分类、标签的写入由后台和 AI Core 服务负责；公开前台不提供写入能力。本报告只验证公开读取和发布版本隔离。
4. **本地演示数据**：`seed/demo.sql` 是可选本地验证内容，不随 migration 自动执行；生产应使用真实文章。
5. **自动化与人工视觉**：浏览器截图已生成用于验证，但未替代人工对字体、留白和长期内容质量的最终审美判断。
