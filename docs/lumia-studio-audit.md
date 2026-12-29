# Lumiaki Studio 现有系统审计与数据归属映射

审计日期：2026-12-29。范围：公开前台、管理后台、D1 `site_settings`、Pages/Posts/Media API、认证与权限、Haklex Editor 以及现有配置消费路径。本文是 Phase 1 的交付物，后续实现以此为准。

## 1. 当前架构

```
公开前台（Astro SSR）
  PublicLayout.astro
    BaseHead.astro        ← src/config/site.ts（静态）
    BlogHeader.astro      ← site.ts + socialLinks() + BlogNavigation
    BlogProfile.astro     ← site.ts + socialLinks()
    index.astro           ← getHomePageData()（D1 posts）
    ArticleLayout.astro   ← article + ArticleComments(Gitalk)
    BlogFooter.astro      ← site.ts + socialLinks()
  pages/[slug].astro      ← PageRepository → pageSchemaToRenderModel → PageSchemaRenderer
  rss.xml.ts              ← site.ts

管理后台（Astro + React islands）
  /admin/settings         ← AdminSiteSettingsService → SiteSettingsRepository → D1 site_settings
  /admin/posts/:id/edit   ← BlogEditor（Haklex RichEditor + AI + Diff Review）
  /admin/pages/:id        ← 旧入口，现重定向到 /admin/studio?page=:id（JSON 编辑已合并进 Studio）
  /admin/media            ← MediaManager（R2/D1）
  /admin/categories|tags  ←  TaxonomyManager

服务端
  src/server/http/api.ts  ← withApi / Cookie auth / CSRF / rate limit
  src/middleware.ts       ← /admin & /preview require login
  src/server/db/*         ← D1 repositories（Prepared Statement）
  src/ai/**               ← Agent Core（不直接访问 D1）
```

重要现状：

- `site_settings` 是通用 key/value 表（`key`、`value_json`、`updated_by`、`updated_at`）。没有单独的 `site_settings_v2`、`homepage_settings` 等表；全局配置应继续使用该表。
- `content` 主存储是 D1 `posts` / `pages`（加各自 revisions）；Haklex 使用 Lexical JSON，LiteXML 是交换格式，Markdown 作为导出/可粘贴格式。
- `X-Frame-Options: DENY` 当前会阻止同源 iframe；Studio 画布需要使用真实前台页面，需要将公开页允许同源嵌入（`SAMEORIGIN`），仍然禁止跨源点击劫持。
- 公开 HTML 没有页面级缓存；RSS 有 `Cache-Control: max-age=300`。修改设置或页面后，后续请求立即读 D1；RSS 最多滞后 5 分钟。

## 2. 全局设置字段清单与现状

| 业务字段 | 当前数据来源 | 后台是否有字段 | 公开前台是否消费 | Studio 处理 |
| --- | --- | --- | --- | --- |
| 网站名称 | `site_settings.siteName`（D1）有值，但前台实际读 `src/config/site.ts` 的 `site.name`/`shortName` | 有（General） | 否（静态） | 让前台读取 D1；`siteName` 继续作为唯一来源 |
| 网站描述 / SEO 描述 | `site_settings.description`（D1，默认英文），前台实际读 `site.ts` 的 `site.description` | 有（General） | 否（静态） | 迁移补齐前台文案；前台 `BaseHead` 读 D1 |
| 首页主标题 | `site.shortName`（静态 `Lumia`） | 无独立字段 | 是（博客 Hero h1） | 复用 `siteName` 派生 `shortName`/`brandSuffix`（默认 `Lumiaki` → `Lumiaki` / 空；名称以 `Blog` 结尾时拆分） |
| 首页简介 | `site.bio` 静态 | 无 | 是（BlogProfile） | 在现有 `site_settings` 增加 `homeBio`，默认当前中文 bio |
| Tagline | `site.tagline` 静态 | 无 | 是 | 同一表增加 `tagline`，默认当前值 |
| Logo | `BlogHeader`/`BlogFooter` 内联 SVG | 无 | 是 | 增加 `logoUrl`（若设置则替换 SVG 标记；保留尺寸/布局） |
| 网站图标 | `BaseHead` 固定 `/favicon.svg` | 无 | 是 | 增加 `faviconUrl` |
| GitHub / 社交链接 | `site.ts` 的 `site.github`、`socialLinks()`（GitHub/Email/RSS） | `site_settings.socialLinks` 有，但前台未消费 | 是（静态） | 统一使用 `site_settings.socialLinks`；缺失时回退 env 默认（保留现有 GitHub/RSS/Email） |
| 社交图标/显示状态 | 静态按 label 推断 | 当前 schema 仅 label/url | 是 | 在 `socialLinks` 项内扩展可选 `icon`、`visible`，默认保持现有显示 |
| 导航菜单 | `src/config/site.ts` 的 `navItems` 静态 | 无 | 是（Header/移动端） | 在 `site_settings` 增加 `navigation`，默认当前 5 项 |
| Footer 文案 | `BlogFooter` 硬编码“写作、代码与长期主义。”等 | 无 | 是 | 增加 `footerNote`，默认当前文案；版权/版本/Social 复用现有结构 |
| SEO 标题/描述 | 页面 title + `site.ts` | 设置中仅站点描述 | 是 | `siteName`/`description` 直接驱动 BaseHead；不新增伪 SEO 字段 |
| 主题/外观 | 前端主题本地偏好；`site_settings.defaultTheme` | 有 | 否（现有行为） | 保持现有主题逻辑，不在本次引入新缓存或覆盖 |
| 作者/语言/时区 | `site_settings.authorName` 已有但前台读 `site.ts`；`language`/`timezone` 已有 | 有 | 部分 | 作者名接入 BaseHead/RSS/About；语言/时区保持原样（避免改变日期格式） |
| Gitalk 评论 | `site_settings.gitalk` + env 兜底 | 有（设置 → 评论） | 是（文章页 + Studio `comments` 区块） | 已接入并继续复用；文章级 `metadata.commentsEnabled` 可独立启停，Studio 组件只存展示/布局字段，每页最多一个 |

## 3. 首页组件与数据来源映射

| 页面/组件 | 文件 | 数据来源 | Studio 入口 |
| --- | --- | --- | --- |
| 整体壳层 | `src/layouts/PublicLayout.astro` | `BaseHead`、`BlogHeader`、`BlogFooter`、`PageTransition` | 画布 iframe 载入真实路由 |
| Site metadata | `src/components/seo/BaseHead.astro` | `site.ts`（切换为 `Astro.locals.siteConfig`） | 站点名称/描述/Icon 设置 |
| 顶部导航 | `BlogHeader.astro` + `BlogNavigation.astro` | `site.ts` + `navItems` + `socialLinks()` | 点击导航 → Navigation 属性面板 |
| 首页 Hero | `BlogProfile.astro` | `site.shortName`/`tagline`/`bio`/`focus` + `socialLinks()` | 点击标题/简介/GitHub/写作主题 → Global Setting / 写作主题面板 |
| 首页文章区 | `FeaturedArticle.astro` / `ArticleList.astro` / `ArticleItem.astro` | D1 `posts`（published revision） | 点击卡片 → 现有 BlogEditor（Haklex） |
| 首页探索区 | `CategoryList.astro` / `TagList.astro` | D1 categories/tags | 点击分类/标签区域可选（后续扩展） |
| Header/Footer/Profile 社交 | 上述组件 | `socialLinks()` 静态 | Social 属性面板；保存回 `site_settings.socialLinks` |
| 页脚 | `BlogFooter.astro` | `site.ts` + `socialLinks()` + `footerNote` | 点击 Footer → FooterNote 设置 |
| 文章详情 | `src/layouts/ArticleLayout.astro` | D1 post/published revision；Gitalk 设置；`related/newer/older` | 文章点击 → 现有 BlogEditor；不改变文章结构 |
| 分类/标签 | `categories.astro` / `tags.astro` | D1 categories/tags + posts | 保持现有页面；Studio Page Manager 可打开 |
| 搜索 | `search.astro` + `/api/blog/search` | D1 published posts | 保持现有，不作为本次画布编辑目标 |
| 关于 | `about.astro` | 静态文案 + `site.github` | 保留现有页面；可打开预览 |
| 自定义页面 | `src/pages/pages/[slug].astro` | D1 `pages` + `page_revisions`，`PageSchemaRenderer` | Page Manager：创建/复制/改名/路径/发布/删除；页内容通过 Haklex |
| 图片/附件 | `src/pages/api/media`、R2 `MEDIA` | `media` 表 + R2 | Studio 通过现有 Media API 上传/引用；复用 `/admin/media` |

## 4. 现有 API / Service / 权限

### 已存在且应复用

- `GET /api/admin/settings`、`PUT /api/admin/settings`：SettingsPanel 的保存入口；仅 admin 可写，CSRF + 限流；写入 `site_settings`。
- `GET/POST /api/posts`、`GET/PUT /api/posts/:id`、`POST /api/posts/:id/publish`、`GET /api/posts/:id/revisions`：文章草稿/修订/发布；`BlogEditor`、`EditorDocumentService` 使用。
- `GET/POST /api/pages`、`GET/PUT /api/pages/:id`、`POST /api/pages/:id/publish`：页面 schema 草稿/发布；`PageService` + `PageRepository`。
- `GET/POST /api/media`、`GET /api/media/:id/content`：R2 上传与读取。
- `GET/POST /api/ai/models`、`/api/ai/chat` 等：已有 AI Runtime，可用于未来 Studio AI 建议；本次只预留接口，不重做 AI 后端。
- `src/server/services/admin-site-settings`（`site-settings-service.ts`）、`src/server/db/site-settings-repository.ts`、`src/server/validation/settings.ts`。
- `src/middleware.ts` 对 `/admin*`、`/preview*` 统一要求登录；API `withApi` 负责角色、CSRF、限流。

### 当前缺失 / 需要最小扩展

1. 公开前台不读取 `site_settings`；需要公共 `PublicSiteConfig` 服务和中间件注入 `Astro.locals.siteConfig`。
2. `site_settings` 缺少 `homeBio`、`tagline`、`footerNote`、`logoUrl`、`faviconUrl`、`navigation` 的 typed 读写与后台 UI；新增同表 key，不建新表。
3. `socialLinks` 需要支持可选 `icon`/`visible`；缺省回退当前 env 社交链接，避免默认前台丢失 GitHub/RSS。
4. Pages API 缺少自定义 slug、slug 更新、`DELETE`、复制；现有 `PageRepository` 可最小扩展。
5. 页面 schema 仅为 JSON 编辑；需要可嵌入 Studio 的原生 Haklex section 编辑器（`BlogHaklexEditor` + `EditorSurfacePlugins` + document codec）。
6. 没有首页模块内容入口；在现有 `pages` 表建立保留 slug `home-modules` 的页面作为 Homepage content，首页读取其 published revision（Studio 管理员预览读取 current/draft revision）；不新建模块表。
7. Studio 需要三栏工作台、真实前台画布、元素桥接、属性面板、撤销/重做、保存/发布、iframe 同源加载与 `SAMEORIGIN` 响应头。
8. 没有 Studio 路由和导航入口。

## 5. Haklex Editor 审计

- 入口/适配：`src/modules/editor/adapters/haklex-editor-adapter.ts` → `BlogHaklexEditor = composeEditor({ modules: [...allEditorModules] })`。
- 组件：`src/modules/editor/components/BlogEditor.tsx` 已整合 Haklex 编辑器、工具栏、Slash Menu、Block Handle、Floating Toolbar、LiteXML Paste、图片/表格、Diff Review、AI 侧栏与版本保存；**本次文章编辑直接复用 BlogEditor**，不复制编辑器实现。
- 文档编解码：`src/modules/editor/adapters/document-adapter.ts` 的 `HaklexDocumentCodec`：LiteXML ↔ Lexical ↔ Markdown；服务端 Worker 需要 `linkedom/worker` DOMParser 适配，浏览器原生 DOMParser 可用。
- Markdown：Haklex `RichEditor` 的 `CorePlugins` 内含 `MarkdownPastePlugin` 与 `MarkdownShortcutsPlugin`；`@haklex/rich-editor/plugins` 导出 `ALL_TRANSFORMERS`。当前没有“独立 section 的 Markdown 源码编辑器”，Studio 将在 Haklex 原生编辑器内提供 Markdown 粘贴/导入入口。
- 图片上传：编辑器通过 `POST /api/media`（multipart + CSRF）上传 R2，返回 `/api/media/:id/content`，由 Haklex image/file node 使用；不新建资源服务。
- 页面内容：`pages` / `page_revisions` 使用 Schema JSON（`pageSchemaDocumentSchema`：hero / richText / chart / featureGrid / cta），`PageSchemaRenderer` 把 richText 的 LiteXML 在服务端转 Lexical；当前页面编辑仅 JSON。
- 安全边界：AI 仍走服务端 Agent；BlogEditor 的 AI Rewrite/Diff Review 逻辑不动；Studio 只新增内容编辑器入口，不修改 AI 安全链路。

## 6. Phase 1 结论：最小改动清单

1. **Data**：迁移扩展既有 `site_settings`（新 key + description 默认值校正）；不新增全局设置表。 
2. **Public data**：`getPublicSiteConfig()` 读现有 `site_settings`，缺省回退 `src/config/site.ts`；中间件注入 locals；更新仍在消费静态 site 的前台组件（Header/Nav/Footer/Profile/BaseHead/About/RSS/ArticleComments/ArticleLayout）。
3. **Admin settings**：扩展 `AdminSiteSettingsService`、`siteSettingsUpdateSchema`、SettingsPanel；继续使用 `GET/PUT /api/admin/settings` 和现有 Gitalk 分区，确保 Studio 与原 Settings 双向同一份数据。
4. **Pages**：最小扩展 Pages API/Repository（custom slug、slug update、DELETE、duplicate 由客户端复用 POST）；不重写路由。
5. **Homepage content**：复用 `pages` 表保留 slug `home-modules`；首页读取 published/current（admin studio preview）revision；不新建内容表。richText section 扩展可选展示元数据（background/spacing/visible/moduleType）并由新 HomeModules 渲染器消费。
6. **Studio**：新增 `/admin/studio`（管理员）与独立三栏界面；同源 iframe 加载真实 URL（`?studio=1`）+ `public/studio-bridge.js` 元素选择/内联编辑；文章卡片打开现有 `BlogEditor`，页面模块打开原生 section 编辑器；Page Manager 复用现有 API。
7. **Verify**：单元/集成测试 + Chrome 真实运行测试；覆盖全局设置双向同步、导航/社交/Footer、Haklex 模块保存草稿/发布/重编辑/删除、页面管理、权限、失败保留未保存内容与移动/桌面预览。**未实现项必须在报告中明确列出**。

## 7. 后续状态：Studio Pilot

本审计中的“未来 Studio AI 建议”已落地为右侧属性面板的 **Pilot** 标签（`StudioPilotPanel`），不再使用全局 `AdminAiDock`。Studio 不重做 AI 后端：继续调用 `/api/ai/chat`，但新增服务端强制作用域：`scopePageId` 绑定当前页面、会话写入 `conversations.scope_page_id`、请求级 `allowedTools` 仅保留当前页与只读辅助工具、`ToolContext.scopePageId` 约束 `get_current_page` / `update_current_page` / `publish_current_page`。更新只保存草稿 revision，发布仍需人工审批；当前页 Schema 没有文章正文的浏览器 Diff Review，因此 Studio Pilot 不是文章编辑器 Pilot 的替代品。
