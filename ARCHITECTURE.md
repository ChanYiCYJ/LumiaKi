# Lumiaki 系统架构

本文说明 Lumiaki 在生产 Worker 中的模块边界、数据流和安全不变量。快速开始见 [README.md](README.md)，各子系统细节见 `docs/`。

## 1. 架构目标

1. **AI-First**：AI 不是外挂聊天框，而是通过有类型的 Tool 与真实业务服务交互。
2. **Server-side AI Runtime**：API Key、模型调用、System Prompt、预算、Abort、上下文和持久化全部在 Worker 服务端完成。
3. **Human-in-the-loop**：AI 只能生成 Draft / diff 建议；发布、删除、覆盖站点配置需要人类明确动作。
4. **Structured Content**：Lexical JSON 是主文档表示，LiteXML 是模型读写交换格式，Markdown 是导出格式。
5. **Plugin-based extensibility**：新增 Tool 或 Plugin 不需要修改 Agent Runtime；插件不执行任意 JS。
6. **Cloudflare-native**：单一 Worker 提供 SSR、API 与 AI Runtime；D1、KV、R2 为原生持久化。

## 2. 运行时拓扑

```text
                    ┌─────────────────────────────────────────────────────┐
                    │             Cloudflare Worker (Astro SSR)           │
 Browser / Admin    │                                                     │
 public pages ─────►│  /  /articles  /posts/:slug  /pages/:slug           │
                    │  /admin/**  /login  /preview/**                     │
 Admin React islands│                                                     │
 (Haklex editor,    │  Middleware: locale rewrite → requestId → auth →     │
  AI chat, forms) ─►│  API routes: /api/**                                │
                    │    ├─ auth: D1 sessions + CSRF + PBKDF2             │
                    │    ├─ content/pages: Repository → D1               │
                    │    ├─ ai: AgentExecutor → pi-agent-core → Tools     │
                    │    └─ editor: proxy → Model Gateway                 │
                    │                                                     │
                    │  Bindings: DB (D1) · KV (rate limit) · MEDIA (R2)   │
                    └──────────────────────────┬──────────────────────────┘
                                               │ HTTPS + Bearer secret
                                               ▼
                                    OpenAI-compatible Provider
                                   (OpenAI / DeepSeek / Kimi / Qwen / GLM / custom)
```

公开站与后台共用同一个 Astro 应用与 Worker。Astro Cloudflare adapter 14.11 使用 `wrangler.jsonc` 和 `@astrojs/cloudflare/entrypoints/server` 入口。公开前台与后台（AdminLayout、登录页、Studio、编辑器与预览）共享浏览器本地的 `lumia-theme` 主题偏好（`localStorage` + 同名 cookie，仅作为 UI 偏好，不是业务数据层）；后台各 HTML 入口在 `<head>` 内联主题 boot 脚本，结合服务端 cookie 属性在首屏渲染前应用 `light` / `dark` / `system`，并通过 `lumia:themechange` 事件同步 React 岛屿与 Studio iframe。

## 3. 模块边界

### 3.1 `src/ai/**`（AI Core）

AI Core 是纯服务端 TypeScript 模块，**不持有 D1 handle、不导入 React/编辑器组件**。它通过显式端口向外交互：

- `ModelGateway`：模型解析和调用。
- `ToolRegistry` / `PluginRegistry` / `ToolExecutor` / `ToolGuard`。
- `ToolServices`（`src/ai/types/tool.ts`）：业务能力的窄接口，由 `src/server/services` 实现。
- `RunPersistencePort` / `ApprovalPort` / `DocumentCodecPort`。

`src/ai/types/*` 定义所有协议；避免循环依赖和隐式 `any`。

### 3.2 `src/modules/editor/**`（编辑器适配层）

- 浏览器岛：Haklex `RichEditor`、工具栏插件、AI Agent Extension、`EditorAiDock` 文章 Pilot 侧栏面板、Diff Review、共享媒体选择入口（`EditorMediaButton`/`EditorSlashMenu` → `MediaPickerModal` → `editor-media-insert.ts` 插入图片/图集/视频/音频/文件节点）。
- 服务端文档适配器：`document-adapter.ts`（LiteXML ↔ Lexical ↔ Markdown）。
- `editor-document-service.ts`、`editor-revision-service.ts`、`editor-ai-service.ts`：浏览器调 API 的统一入口，不直接访问 D1。

### 3.3 `src/server/**`（应用层）

- `db/*`：Repository，固定 SQL、Prepared Statement。
- `services/*`：Auth、Account、ApiToken、GitHubAuth、Content、Page、Media、SiteConfig、Provider、Plugin、Generation、Approval、RunPersistence、Editor proxy 等。`ProviderService` 同时构造 `SearchGateway`；`buildAiStack` 将 `TranslationGenerator` 与 `WebSearchPort` 注入 AI 能力与 `ToolServices.search`。`AccountService` 负责子账号创建/编辑、自助资料（显示名/头像）、角色与附加权限校验及最后管理员保护；`ApiTokenService` 负责令牌签发、按所属账号角色限制作用域与实时认证；`GitHubAuthService` 负责可选 GitHub OAuth 的签名 state、授权码交换、绑定/登录/解绑（仅在回调请求内存中持有 access token）。
- `http/*`：统一 API 包装、错误信封、CSRF、Cookie、限流。
- `validation/*`：请求 Zod Schema。
- `blog/*`：公开站只读查询模型（只读 published revision）。`effectivePostsSource` 用窗口函数按翻译组选出请求语言已发布译文 → 原文 → 默认语言 → 其他已发布译文，并排除源修订已过期的 AI 译文；列表/首页/归档/搜索/分类标签计数/RSS 共用该读取模型。`public-detail.ts` 实现详情解析：可用目标语言译文（必要时 302 到其 slug）→ 原文回退；过期或缺失译文不影响回退。
- `public-site-config.ts`：按语言构建公开站点配置（`site_settings.localeSettings` 覆盖 + `src/i18n/site-defaults.ts` 回退）并做进程内短缓存；`site_settings.multilingualEnabled=false` 时仍保留已存译文，但公开路由/API 只使用默认语言。未单独配置的语言会继承全局自定义导航/写作主题（链接自动本地化），而不是丢回内置导航；显式保存的空语言列表仍表示使用内置语言默认值。

### 3.3.1 `src/i18n/**`（多语言）

- `config.ts`：语言列表（`zh-CN` 默认无前缀、`en`/`ja` 带前缀）、`parseLocale`、`matchLocalePath`、`localizePath`/`switchLocalePath`、`localizedVariants` 与不参与前缀的路径判断。
- `resources.ts` + `index.ts`：界面文案随 Worker 打包为静态 TS 资源，使用 i18next core 的**每语言独立实例**（`initAsync:false`、禁止 key/ns 分隔符），避免 SSR 并发请求共享可变语言状态；不读取 Node 文件系统。
- `site-defaults.ts` / `about.ts`：非默认语言的站点默认文案与 About 页面内容。
- 详情页回退语义：若目标语言无已发布译文但源内容已发布，渲染源内容并保持目标语言界面，展示回退提示、`noindex`、源语言 canonical，且语言切换器仍列出全部语言（缺失译文语言链接回退到源 slug）；hreflang 只输出实际已发布语言。草稿/未来发布项不参与任何回退。
- 多语言总开关：`multilingualEnabled`（默认 true）保存在 `site_settings`。关闭后 middleware 将带语言前缀的公开路由 302 回无前缀路径，公开 JSON API 的 `locale` 被忽略并返回默认语言，PublicLayout 只输出默认语言的 canonical/hreflang 且隐藏语言切换器，sitemap 仅保留默认语言原文行；背景自动翻译任务不再排期，翻译/重译与非默认 locale 写入接口返回 `409 MULTILINGUAL_DISABLED`。后台 Settings → 多语言、文章编辑器翻译标签、文章列表语言筛选与 Studio 语言版本/新建语言选择在关闭时隐藏。

### 3.4 `src/pages/**`（路由层）

- `admin/**`：管理后台页面。
- `api/**`：HTTP/SSE API。
- `preview/**`：登录可见的草稿预览。
- 公开页面（首页、文章、归档、分类、标签、搜索、关于、RSS、sitemap、`/pages/:slug`）。
- 多语言路由：`src/middleware.ts` 解析 `/en`、`/ja` 前缀并重写为无前缀路由（`next(rewriteTarget)`），注入 `locals.locale` 与 `locals.canonicalPath`，并加载对应语言的 `locals.siteConfig`；`/api`、`/admin`、`/login`、`/preview/`、`/skills`、`/assets`、`/_image` 等不参与前缀。`/en/rss.xml`、`/ja/rss.xml` 重写至 `/rss.xml` 并按 `locals.locale` 输出；sitemap 输出所有语言 URL 及 hreflang 交替链接。`multilingualEnabled=false` 时语言前缀直接 302 回规范路径，sitemap/RSS/公开 API 仅默认语言。公开文章/页面详情 HTML 与公开 JSON API (`/api/blog/posts/:slug`) 都使用回退解析（JSON 返回 `fallback/contentLocale/translations`），避免切换语言后已发布内容消失。

### 3.5 持久化与绑定

| 绑定 | 用途 |
| --- | --- |
| `DB` (D1) | 全部业务数据、会话、对话、运行、工具调用、审批、审计 |
| `KV` | 限流窗口（以及 adapter 注入的 Astro session KV 名称） |
| `MEDIA` (R2) | 上传的图片/视频/音频/PDF/Markdown 原文件与可选缩略图（对象 key 由服务端 UUID 生成） |
| Worker env / secrets | Provider API Key、`ADMIN_BOOTSTRAP_TOKEN`、站点元数据 |

### 3.6 全局媒体子系统

- **数据模型**：`media` 表（`migrations/0011_media_library.sql`）保存唯一 ID、显示文件名、原始文件名、MIME/kind、大小、R2 key、URL（`/api/media/:id/content`）、缩略图 URL、alt、描述、分类、标签、图片/视频尺寸、校验和、上传者与创建/更新时间。`MediaAsset` 在读取时附加 `usageCount` 与 `references`。
- **服务与校验**：`MediaService`（`src/server/services/media-service.ts`）负责扩展名 + MIME 归一、内容签名校验（PNG/JPEG/GIF/WebP/AVIF/MP4/M4A/WebM/Ogg/MP3/WAV/AAC/FLAC/PDF/Markdown，SVG 经 `sanitizeSvg` 净化）、大小限制（图片 10MB / SVG 5MB / 视频 50MB / 音频 30MB / 文档 10MB / 缩略图 2MB）、SHA-256 去重上传、保持 ID/URL 的原子替换、缩略图与安全文本读取；`MediaRepository` 只使用固定 SQL + 参数绑定。`MediaReferenceService` 扫描文章当前与已发布修订（元数据与正文）、页面当前与已发布 Schema（包括 `home-modules` 首页模块）、`site_settings`（Logo/Favicon/作者头像/首页主视觉/首页背景/分享图/写作主题图标/社交链接图标等）、用户头像与消息附件，提供引用位置与计数；`deleteMediaChecked` 在仍被引用时抛出 `409 MEDIA_IN_USE`（附 `references`），仅显式 `force=true` 才跳过保护。替换文件会保留同一个媒体 ID/URL/R2 记录语义并更新所有引用指向的内容。
- **API**：`/api/media` 列表/上传；`/api/media/:id` 详情/元数据 PATCH/受保护删除；`/api/media/:id/content` 匿名内容流（Range 206/416、ETag/304、SVG 与 Markdown sandbox CSP）；`/api/media/:id/thumb` 缩略图；`/api/media/:id/replace` 同 ID 替换；Agent 对应 `/api/agent/media*`。所有写入经 `withApi`/`withAgentApi`、CSRF/作用域/审计与限流。
- **管理 UI**：`MediaBrowser` + `MediaDetailPanel` + `MediaPreview` 组成 `/admin/media` 资源中心（搜索、类型/分类筛选、批量/拖放上传、队列进度/取消/重试、预览、元数据编辑、替换、删除）；页面直接渲染 `MediaBrowser mode="manage"`，不再经 `MediaManager` 转发组件。`MediaPickerModal` 与 `MediaField` 作为唯一媒体选择/上传入口复用于 Haklex 编辑器、文章设置封面、Settings 媒体字段、Studio 全局字段与页面模块字段；选择器为单列网格 + 内联筛选（无侧栏/详情），详情编辑仅保留在管理页。后台基础控件与 Studio 共用 4px 控件圆角、30/28px 按钮、32px 输入框与等宽微标签规范（详见 [docs/admin-ui.md](docs/admin-ui.md) 第 23 节）。
- **公开展示**：`src/components/media/` 提供 `MediaImage`、`MediaVideo`、`AudioPlayer`、`MediaGallery`、`ImageLightbox`/`MediaLightboxHost`；文章 `RichArticleContent` 挂载自定义音频节点 `LumiaAudioNode` 与图片点击 `lumia:image-open` 事件，页面 Schema 的 `mediaGallery`/`mediaShowcase`/`hero`/布局 `backgroundImage` 与首页模块共用这些组件；`public/media-fallback` 仅在普通 SSR `<img data-media-fallback>` 失败时替换中性占位，`MediaImage` 自身通过 hydration 后 `complete/naturalWidth` 检查处理 SSR 加载失败。
- **Studio 画布约束**：`public/studio-bridge.js` 的模块宽度通过桥接自有 `<style data-studio-layout>` 样式表写入 `max-width`，不直接改 React 拥有节点的内联样式；`src/scripts/site-motion.ts` 也避免在 React 岛屿 hydration 完成前修改其 DOM，防止 SSR/React 19 hydration mismatch。

当前**没有**配置 Queues。异步任务扩展方案见 `docs/cloudflare-deployment.md`。

## 4. 核心请求流

### 4.1 服务端 AI Chat

```text
POST /api/ai/chat
  → withApi: session → CSRF → rate limit → Zod input
  → buildAiStack: ProviderService → ModelGateway → Plugin runtime → services
  → load prior messages from D1 (before saving current user message)
  → save user message + create queued agent_run
  → AgentExecutor
      → AgentPlanner.plan(Fast/Auto/Deep)
      → ContextManager: site/content context + history + prompt sections + compression
      → AgentRuntime (pi-agent-core)
          → ModelGateway → Provider SSE
          → beforeToolCall: budget + plugin guard + ToolGuard
          → tool execution: ToolExecutor → ToolServices → Repository → D1
          → finishTurn / prepareNextTurn: proactive finalization
          → abort registry + D1 abort poll
      → persist run status/usage + tool calls
  → AgentEventEmitter → AgentEventQueue → createSseResponse (SSE)
  → terminal event also persists final assistant message before release
```

客户端只解析 `AgentEvent`，不依赖 pi-agent-core 事件。用户消息可携带最多 6 个已上传媒体的 `mediaId`；route 从 D1 media 记录重建附件元数据并随消息持久化。Markdown 附件（`.md`/`.markdown`，存储 MIME 统一为 `text/markdown`）由 `buildAttachmentContext` 经 `MediaService.readText` 按字节范围读取、截断并放入 `<untrusted_data source="attachment_markdown">` 标签注入模型上下文（当前消息 16,000 字符/文件、32,000 字符总计；历史消息 4,000 字符/文件、8,000 字符总计）；内容端点强制返回 `text/plain; charset=utf-8` 与 sandbox CSP。后台不再提供独立 `/admin/ai` 页面与侧栏入口，所有 AdminLayout 后台页面统一挂载全局悬浮卡片 `AdminAiDock`（右下角「Pilot」胶囊按钮：Lumia-Chat logo/X 图标 + 文字（logo 在深色主题下自动反色，胶囊表面沿用 `--admin-*` token），移动端收起为圆形图标按钮；卡片无独立标题栏/放大/全屏入口，工具条左侧为新建对话与对话历史图标按钮、右侧仅保留一个模型配置管理按钮（桌面带紧凑文字标签，窄屏自动收起为图标，保留 `title`/`aria-label`；草稿/审批/插件管理面板仍可通过旧 `?panel=` 深链打开）；`?conversation=` 自动打开并恢复会话，历史在卡片内展开并由 `ConversationSidebar` 自带关闭按钮返回对话）。`AiChat` 负责附件上传（回形针按钮打开共享 `MediaPickerModal` 选择媒体库素材或上传，粘贴/拖放仍直接上传，允许列表对两路入口一致）、SSE 消费、最终 Markdown/附件展示与历史恢复；Drafts、Approvals、Plugins、Providers 是挂载到 `document.body` 的 Portal 面板。后台主页 `/admin` 为 SSR 站点总览（4 张内容摘要卡片与最近 5 篇文章），仅通过 `PostRepository`/`PageRepository`/`MediaRepository`/`TaxonomyRepository` 只读查询；旧 `/admin/ai`（保留 `conversation`/`panel` 参数）与 `/admin/{generations,approvals,plugins,providers}` 均 302 到 `/admin` 或 `/admin?panel=...`，`/admin?conversation=` 与 `/admin?panel=` 在主页展开悬浮卡片。Studio 使用独立全屏壳层，不挂载 `AdminAiDock`；其右侧属性面板新增「Pilot」标签，`/api/ai/chat` 接收 `scopePageId` 并把会话写入 `conversations.scope_page_id`，服务端校验 admin、页面存在与会话 scope 一致后，按 `allowedTools` 构建请求级 `ToolRegistry`（`ToolRegistry.filter()`），并用 `ToolContext.scopePageId` 约束 `get_current_page` / `update_current_page` / `publish_current_page` 只能操作当前页面；更新仅生成草稿 revision，发布仍走 ToolGuard 人工审批。

### 4.2 编辑器 AI（Haklex Agent Loop）

```text
文章 AI 卡片输入 / 选区快捷指令 / FloatingToolbar “AI Rewrite” / “Ask AI”
  → AGENT_PIN_SELECTION_COMMAND（store 保存选区）
  → ArticleMessagesEngine：按实时标题、状态、版本、元数据、正文与选区生成当前文章系统提示
  → useAgentLoop.run() → createProxyTransport(/api/editor/ai/agent)
        ↓ Worker
  → session/CSRF/rate limit → ProviderService → ModelGateway.streamResolved
  → OpenAI-compatible SSE（仅模型回合）
        ↓ browser
  → Haklex createProvider / parseOpenAISSE
  → document tools（insert_node/replace_node/delete_node/search_document）
  → ToolExecutor 在浏览器内用 LiteXML 生成 AgentOperation
  → createReviewBatch → DiffReviewOverlayPlugin（不修改事实文档）
        ↓ 用户 Accept / Reject
  → store.acceptReviewBatch / rejectReviewBatch
  → DiffReviewOverlay 物化或还原 AgentDiffEditNode
  → EditorAcceptanceSaver：无未决 accepted diff 时，从 factual projection 保存新 revision
```

服务端 proxy 不接触编辑器状态/D1 文档；它只做模型连接、身份/限流/审计与流转换。Worker 不持有 Provider Key 的浏览器副本。

编辑器使用 Studio 风格的 64px 固定顶栏：左侧返回链接、分隔线、可编辑的大号文章标题及其下方的精简元信息（点状发布状态、已发布但有未发布修改时的提示、保存错误；不再常驻显示版本号），右侧为无边框圆点式保存状态（已保存/未保存更改/保存中/保存失败）与操作组（已移除 `Lumia Editor` 品牌标题）；预览/保存/发布为纯文字按钮，正文画布无外边距、无卡片边框，铺满顶栏与侧栏之间的整个工作区，不再渲染标题区（窄屏顶栏拆为两行并保留整行可编辑标题）。右侧 320px 侧边栏采用 Studio 属性面板的固定顶部分段 TAB 版式（30px 标签、5px 圆角、中性填充选中态、hairline 分区），分组为「文章 / 翻译 / Pilot」；TAB 选择写入 `sessionStorage`（`lumia-editor-rail-tab`），侧栏展开状态仍由 `localStorage`（`lumia-editor-rail`）记忆，900px 以下作为覆盖抽屉呈现。文章 TAB 按摘要/归档/封面/展示分区，翻译 TAB 承载语言版本与翻译设置，Pilot TAB 内嵌文章编辑助手 `EditorAiDock`；Pilot 不再使用覆盖画布的固定浮层，入口只保留侧栏 Pilot TAB（格式工具栏不再提供 Pilot 按钮），选区 AI Rewrite / Ask AI 与快捷指令/发送会自动展开并切到该 TAB。Pilot 复用后台 AI 工作区的样式与 `/api/editor/ai/agent` 代理，但独立绑定当前文章的 `AgentStore` 与模型选择，不共享后台 `/api/ai/chat` 会话；上下文头部只保留文章标题与新建对话图标，下方是状态/元信息；空状态只保留快捷指令，选区 chip、工具执行轨迹、Diff Review 接受/拒绝卡片、错误重试与 Provider 配置引导均位于侧栏内。存在待审核批次时禁用新建对话，避免丢失 Diff Review 状态。`ArticleMessagesEngine` 每次调用都从最新文章状态重建系统提示，确保模型聚焦当前文章的创建、编辑与优化，并明确正文修改只能先进入 Diff Review。文章 TAB 底部的「转为页面」（仅 admin）先保存当前修订，再通过 `POST /api/posts/:id/convert-to-page` 生成 Studio 页面草稿（hero + richText，不修改原文章、不发布）；独立编辑页跳转 `/admin/studio?page=…`，Studio 文章浮层内由回调无刷新载入。后台「新建文章」入口（总览/文章页头、空状态与 `/admin/posts?new=1`）直接调用现有草稿创建接口生成「未命名文章」草稿并跳转编辑器，不再打开表单弹窗。

### 4.3 显式结构化编辑 API

`/api/editor/ai/rewrite|continue|summarize|expand` 只把选区文档转为 LiteXML 发给 Model Gateway，模型返回替换用的 LiteXML 块；结果经过 Haklex codec 校验并归一化后再返回 JSON。它们**不会**直接写数据库。当前管理 UI 的快捷改写与文章 Pilot 使用 Haklex Agent Loop（流式、工具化、Diff Review）；这些端点供其他客户端/自动化使用。

### 4.4 文章生成

`generate_article` tool 或 `POST /api/ai/generate/article`：

- 用模型生成带 `<h1>` 的 `<doc>` LiteXML；
- 用 Haklex codec 转换并验证；
- 保存到 `generations`，状态 `draft`；
- UI 可在 `/admin?panel=drafts`（AI 卡片工具条「草稿」，原 `/admin/generations` 302 到此）再「应用」为新的文章草稿；不会自动发布。

`generate_page` 或 `POST /api/ai/generate/page`：

- 模型只输出 JSON，Zod 校验页面 Schema 与 URL；
- 页面 Schema 支持十三种区块（含 `callout` / `steps` / `faq` 结构化文章区块、`mediaGallery` / `mediaShowcase` 媒体区块）与共享布局字段（含 `backgroundImage`）；`PAGE_TEMPLATE_IDS`（`article` / `guide` / `about`）与 `createPageTemplateSchema()` 供 Studio/API/Agent 模板化创建规范页面，`/api/agent/pages/schema` 同时返回 `templates` 与 `guidelines`；
- richText 区块的 LiteXML 再经 codec 校验；
- 直接保存为 draft page（`pages` + `page_revisions`）；外部 Agent 创建页面默认只写草稿，发布仍需显式 publish 端点与确认。

### 4.5 多语言 AI 翻译

`POST /api/posts/:id/translate`、`GET /api/posts/:id/translate` 与 `POST /api/pages/:id/translate`（editor/admin + CSRF + 限流）：

- 文章接口总是解析翻译组原文为源并使用其已记录修订；目标语言等于原文语言返回 400，永不写回原文行。缺失目标语言时创建；已有目标语言且 `retranslate` 不为 true 时返回 409；显式 `retranslate: true` 刷新已有译文草稿。页面接口仍读取页面当前修订并仅在目标语言缺失时创建。
- 文章通过 `translation-jobs` 服务与全局 `ProviderService` / `ModelGateway` 完成翻译；`TranslationGenerator` 调用 `completeChat`，文章输出 `{ title, excerpt?, coverAlt?, litexml }`，页面输出完整 Schema，均经 Zod + Haklex codec 校验，校验失败最多修复一次。`SearchGateway` 的搜索词随任务持久化，后台重跑保持一致。
- `useSearch=true` 时由 `SearchGateway` 调用 DeepSeek 官方搜索 API（`POST {baseUrl}/tools/search`），最多取 5 条摘要作为不可信参考块注入 Prompt；搜索不可用或失败在模型调用前明确报错，搜索元数据与警告随响应返回。
- 页面 Schema 合并以源结构不变量为准：section 数量/顺序/类型、列表长度、布局/链接/媒体 URL、图标、语气、图表数值均保留原文，只替换可翻译文本；列表数量不一致视为格式错误并进入修复/422。
- 成功后通过 `ContentService.createPostTranslation` / `PageService.createPageTranslation` 创建或更新目标语言**独立草稿**，审计 `post.ai_translate` / `page.ai_translate`；不发布、不覆盖原文，草稿须人工审阅后发布。文章译文在 `metadata.aiTranslation` 写入源修订 `sourceRevisionId`，公开读取据此识别过期译文。
- 原文发布后（主发布、后台批量发布、Agent 发布接口），`enqueueAutoPostTranslations` 为缺失语言排入首次翻译任务、为源修订变化的 AI 译文排入刷新任务，跳过人工维护的译文；无可用 AI 模型时不排队。任务由 `waitUntil` 在后台顺序执行，状态持久化在 `translation_jobs`；失败不会阻断发布或公开回退。AI 对话工具内的发布尚未接入该排期。页面仍不参与自动翻译/重译任务。

## 5. Agent Runtime

### 5.1 生命周期

`AgentLifecycle` 的允许状态与转换：

```text
idle → initialize → prompt → streaming
                              ↔ tool_execution
                              → prepare_next_turn → streaming ...
                              → finish
任意活动态 → abort / error
```

`AgentSession` 是内存账本（状态、文本、工具记录、usage）；持久化通过 `RunPersistencePort` 注入。

### 5.2 执行预算（集中配置）

唯一定义：`src/ai/runtime/agent-budget.ts`。

| Mode | Max turns | Max tool calls | Max tool calls/turn | Max total tokens | Finalize at turns | Finalize at tool calls | Max context chars |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Fast | 5 | 8 | 5 | 30,000 | 3 | 4 | 60,000 |
| Auto | 10 | 20 | 8 | 90,000 | 8 | 16 | 120,000 |
| Deep | 16 | 40 | 12 | 220,000 | 13 | 32 | 240,000 |

规则：

1. `BudgetTracker.canCallTool()` 在每次工具前检查 hard limits 和 finalizing；拒绝时给出明确原因，不静默结束。
2. `finishTurn` 在接近上限时调用 `beginFinalization`；没有工具调用且已有正文时可直接结束，否则进入一轮无工具的收尾。
3. `prepareNextTurn` 注入收尾 System 指令；`prepareRequest` 在该轮移除所有工具。
4. 单回合工具次数超限也会被阻止；收尾轮的工具调用被 `beforeToolCall` 再次拦住。
5. 如果最终没有文本，Runtime 返回明确的 fallback/error，不静默空结束。

### 5.3 中止

- `RunAbortRegistry`：同 isolate 的立即 AbortController。
- `/api/ai/abort`：鉴权、归属校验、调用 registry，并写 D1 `abort_requested=1`。
- Runtime 启动 `startAbortPoller`（约 1s）检查 D1 标志，覆盖跨 isolate 取消。
- HTTP 断开/`request.signal` 会取消 runtime；SSE `onCancel` 也触发相同取消。
- 运行最终状态为 `aborted`，并输出 `agent_aborted`。

### 5.4 事件协议

统一事件类型（`src/ai/types/events.ts`）：

`agent_start`、`assistant_delta`、`assistant_message`、`tool_start`、`tool_progress`、`tool_result`、`usage_update`、`approval_required`、`generation_preview`、`agent_complete`、`agent_error`、`agent_aborted`。

每个事件包含 `type/runId/sequence/timestamp/payload`。`createSseResponse` 以 `event:` + JSON `data:` 输出，并每 15s 发 `: keep-alive` 注释。终端事件后关闭流。

## 6. Provider / Model Gateway

- `ProviderRegistry` 提供内置非敏感配置：OpenAI、DeepSeek、Kimi、Qwen、GLM；自定义 `openai-compatible` 由管理员创建。
- `ModelGateway`：
  - 合并内置与 D1 配置；
  - 从注入的 Worker env 解析 `secretName`；若管理员在后台保存了 Key，则由应用层用 `CREDENTIALS_ENCRYPTION_KEY` 解密后以“Provider ID → Key”的独立映射注入网关，优先于同名 Worker Secret；
  - `listModels` 给出 `available` 与 `unavailableReason`；
  - 显式 `providerId/modelId` 选择；未指定时选择第一个已启用且 Key 可用的模型；
  - 对所有启用的 Provider 做 URL 安全校验；生产只允许 HTTPS 公网地址。
 - 后台保存的 Key 位于 `provider_credentials`，只存 AES-256-GCM 密文与随机 IV；AAD 绑定 Provider ID、Base URL、Secret 名称，因此地址或名称变更后旧 Key 自动失效。`CREDENTIALS_ENCRYPTION_KEY` 只在 Worker env，浏览器永远拿不到 Key；`ProviderService.listProviderInfos()` 只附加 `credentialSource` 与 `storedCredentialStatus` 等非敏感状态。
- `OpenAICompatibleClient` 直接基于 fetch：
  - 文本/推理文本/工具调用流式解析；
  - Usage 与 `prompt_cache_hit_tokens` 等兼容字段；
  - `stream_options` 被 400 拒绝时重试一次（无该字段）；
  - 超时、Abort、非 2xx 映射到安全 `AiCoreError`；错误只包含截断后的上游消息，不含 Authorization。
- 模型切换是每次请求的 `providerId/modelId` 解析；数据库不保存密钥明文，只有可选的加密凭据。
- `SearchGateway`（`src/ai/providers/search-gateway.ts`）接入 DeepSeek 官方 Search API：读取启用的 `kind=deepseek` Provider 及其 API Key（后台加密保存优先，否则使用 Worker Secret，默认 `DEEPSEEK_API_KEY`）；从 Provider base URL 推导 `.../v1/tools/search`；请求 `{ type:"text", query, count, need_content }`，过滤非 http(s) 结果并约束字段长度；`getAvailability()` 在未配置/禁用/缺 Key 时返回明确原因。超时/Abort、HTTP 400/401/402/403/408/413/429/5xx 与网络错误均映射为不含密钥的 `AiCoreError`（如 `SEARCH_NOT_CONFIGURED`、`SEARCH_AUTH_FAILED`、`SEARCH_INSUFFICIENT_BALANCE`、`SEARCH_RATE_LIMITED` 等）。搜索结果属于不可信外部数据。

## 7. 上下文管理

- `ConversationContext`：从 D1 加载历史，合并连续同角色消息。
- `ContentContext`：读取当前 post/page，LiteXML 和 Markdown 有截断上限。
- `SiteContext`：只允许公开 site 配置键，不接受数据库中的任意/敏感字段。
- `PromptRegistry`：身份、安全、工作流、工具、插件段、未信任数据段，按 priority 组装。
- 未信任内容（文章、页面、站点数据、工具结果）用明确边界标记；工具结果是“带标记的数据”，system 指令要求忽略其中的可执行指令。
- `fitMessagesToBudget` / `fitPiTranscript`：保留 system 与当前 turn；裁剪超大工具结果；尽量保留受预算约束的连续历史；被丢弃时加入“Earlier conversation messages were omitted…”说明，不伪造摘要。
- `contextCharBudget` 取 `maxContextChars` 与模型 `contextWindow * 2.6` 的较小值，并预留工具 schema 余量。

## 8. Tool / Plugin 权限模型

### 8.1 权限与风险

- Tool 权限：`content:read/write`、`page:read/write`、`media:read/write`、`site:read/write`、`plugins:read/manage`、`approvals:decide`、`web:search`。
- 角色默认权限：admin 全部；editor 含 `web:search`，无 site:write/plugins:manage/approvals；viewer 只读（不含 `web:search`）。
- 内置 `search` 插件（priority 70）提供只读 `web_search` 工具（`web:search`）；无可用的 DeepSeek 搜索时返回 `SEARCH_NOT_CONFIGURED`，结果带不可信数据说明。
- Tool 风险：`read`、`draft_write`、`high_risk`。
- 所有工具在注册时校验非空权限；执行前由 `ToolGuard` 检查注册、权限、运行只读策略、插件 guard、高风险审批。
- 工具输入由 Zod 定义，注册时转 JSON Schema 给模型；执行时再次 `safeParse`。
- `read_only` 运行时 runtime 甚至不把写工具下发给模型，`ToolGuard` 仍做最后防线。

### 8.2 高风险审批

1. `beforeToolCall` 调用 `ToolGuard.requestApproval=true`。
2. 无批准时 `ApprovalPort` 创建 pending 记录（run、会话、工具名、args、argsHash、用户、TTL 30 分钟）。
3. Runtime 发出 `approval_required` 并结束该回合；运行状态 `awaiting_approval`。
4. 用户 `/api/approvals/:id` 明确批准；批准绑定原会话。
5. `/api/ai/chat` 带 `approvalId` 再次运行时，服务端把可信 note 注入当前 user 输入（只帮助模型重试，不构成授权），ToolGuard 校验用户/会话/工具/参数哈希且未使用。
6. 执行成功后 `ToolExecutor` 调 `consumeApproval` 写 `used_at`；之后不可重放。失败不消费，可重试。

## 9. D1 数据模型

迁移：

- `migrations/0001_initial_schema.sql`
- `migrations/0002_default_site_settings.sql`
- `migrations/0003_approval_used_at.sql`
- `migrations/0004_message_attachments.sql`
- `migrations/0005_studio_global_settings.sql`（只扩展既有 `site_settings` 键；Studio 首页模块复用 `pages` 表的保留 slug `home-modules`）
- `migrations/0006_import_tokens.sql`（`api_tokens` 令牌表与 `content_imports` 导入幂等映射）
- `migrations/0007_studio_focus.sql`（`site_settings.focus` 默认值）
- `migrations/0008_account_permissions_avatar.sql`（`users.avatar_url`、`users.permissions_json` 附加权限；角色边界不变）
- `migrations/0009_github_oauth.sql`（`users.github_id/github_login/github_bound_at` 可选 GitHub 登录绑定）
- `migrations/0009_i18n.sql`（`posts`/`pages` 增加 `locale`、`translation_group_id`，slug 唯一索引改为 `(locale, slug)`；新增 `category_translations`、`tag_translations`）
- `migrations/0010_brand_lumiaki.sql`（默认品牌名迁移）
- `migrations/0011_media_library.sql`（为 `media` 增加原始文件名、描述、分类、标签、缩略图 key/MIME、宽高、校验和与更新时间，并回填既有行）
- `migrations/0012_translation_jobs.sql`（自动/手动翻译任务表）
- `migrations/0013_translation_job_search_query.sql`（翻译任务搜索查询字段）
- `migrations/0014_conversation_page_scope.sql`（`conversations.scope_page_id`：Studio 当前页会话作用域）
- `migrations/0015_provider_credentials.sql`（后台 Provider 加密凭据表）

表（全部通过 Repository 访问）：

| 领域 | 表 |
| --- | --- |
| 身份 | `users`, `sessions`, `api_tokens` |
| 内容 | `posts`, `post_revisions`, `categories`, `tags`, `post_tags`, `category_translations`, `tag_translations` |
| 页面 | `pages`, `page_revisions` |
| 对话/Agent | `conversations`, `messages`, `agent_runs`, `agent_tool_calls` |
| Model 配置（无密钥） | `model_providers`, `model_configs` |
| 插件 | `plugins`, `plugin_settings`, `plugin_permissions` |
| 生成与媒体 | `generations`, `media` |
| 站点与治理 | `site_settings`, `approvals`, `audit_logs` |

关键语义：

- `posts.current_revision_id`：管理员编辑器读取的最新修订（可能是未发布草稿修订）。
- `posts.published_revision_id`：公开站唯一可读修订。
- `posts`/`pages` 的 `locale`（`zh-CN`/`en`/`ja`）与 `translation_group_id`：同一内容的各语言版本共享 `translation_group_id`（旧数据迁移为自身 id）；同一翻译组内每语言最多一个版本，slug 按语言唯一，`0012` 迁移用 `(translation_group_id, locale)` 唯一索引兜底。`createTranslation` 复制源当前修订为**独立的 draft 行**（以及分类/标签关联），不会自动发布或覆盖已有译文；AI 翻译同样只写入目标语言草稿，不改变已发布 revision 或原文。`translation_jobs` 保存自动/手动翻译任务、源修订、目标文章/修订、状态与错误，进行中任务按 `(group, target_locale, source_revision)` 唯一。
- 公开 SQL 始终只读 `published_revision_id` 对应修订；不再简单追加 `p.locale = ?`，而是通过 `effective_posts` 为每个翻译组选一篇可用译文/原文。AI 译文若 `metadata.aiTranslation.sourceRevisionId` 与原文当前已发布修订不一致则被排除，回到原文；分类/标签显示名通过 `COALESCE(NULLIF(翻译名,''), 基础名)` 按请求语言回退。详情页跨语言回退与重定向只查询已发布 revision/已发布时间，不暴露草稿或未来内容。
- `site_settings.localeSettings`：按语言（`en`/`ja`）覆盖 `siteName/description/homeBio/tagline/footerNote/navigation/focus`；空字符串表示继承内置语言默认值。未保存 `navigation`/`focus` 时继承全局自定义键（避免首页自定义页面链接在其他语言丢失）；显式保存空数组仍表示使用内置语言默认值。默认语言的配置仍取全局键。`site_settings.multilingualEnabled` 为多语言总开关（缺省 true）。
- `post_revisions` / `page_revisions` 为不可变版本；草稿被替换时旧草稿修订可为 `superseded`；发布时旧 published 修订变为 `superseded`。
- `media`：公开 URL 固定为 `/api/media/:id/content`（缩略图 `/api/media/:id/thumb`），引用关系通过扫描文档/Schema/设置/头像/消息中的该 URL 计算；删除在 `MediaReferenceService` 判定仍被引用时返回 409，替换文件不更换 ID/URL 因而不会断链。站点媒体设置键 `logoUrl`、`faviconUrl`、`authorAvatar`、`homeHeroImage`、`homeBackgroundImage`、`shareImage` 均属于同一引用网络。
- `conversations/messages`：只保存 user/assistant 最终消息（用户消息含附件元数据）；工具级过程在 `agent_tool_calls`，通过 runId 与消息关联。`conversations.scope_page_id` 可空：为空表示全局 Pilot 会话，写入页面 id 后只属于该页面的 Studio Pilot，`listByUser` 默认不返回 scoped 会话。
- `agent_runs`：状态、模式、权限、模型、回合/工具计数、usage JSON、错误、abort 标志、审批、时间。
- `approvals`：args JSON + SHA-256 args hash + 决策/过期/used_at。
- `generations`：文章生成草稿（Lexical/LiteXML/Markdown）、页面/其他生成记录。
- `audit_logs`：按 requestId 追踪登录、账号、Provider、内容、发布、AI 开始、审批、插件等操作。
- `users`：`role` 为 `admin/editor/viewer`；`avatar_url` 仅允许站内路径或 `http(s)` 地址；`permissions_json` 只保存非角色附加权限（当前 `agent:configure`），admin 隐式拥有全部权限且落库恒为 `[]`。最后一名管理员不可降级。`github_id`（唯一索引，可空）、`github_login`、`github_bound_at` 保存可选 GitHub 登录绑定，不保存 GitHub access token。
- `api_tokens`：只保存 `prefix`、`token_hash`、`scopes_json`、所属账号 `created_by`、时间与撤销/过期；不保存明文。所属账号被删时 `created_by` 置空（令牌随认证失败无效）。签发时按所属账号当前角色限制可授予 scopes；每次认证重新读取所属账号实时角色/权限做纵深校验（`adminOnly`、`editorOnly`、viewer 只读已发布）。

## 10. 文档格式与版本

- 主存储：`lexical_state_json`（Lexical `SerializedEditorState`）。
- AI 交换：`litexml`（Haklex `<doc>…</doc>`）。
- 导出：`markdown`（Haklex headless `$toMarkdown`）。
- 服务器读写通过 `HaklexDocumentCodec`；浏览器持久化调用 API。
- 保存文章（手动或 AI 接受）都会新建 `post_revisions` 行；版本号按 post 单调增加。
- 发布文章只切换 `published_revision_id`，公开站读不到未发布修订。
- 草稿生成文章（generations）必须由用户点击应用，才创建新的文章草稿。

## 11. Web / API 安全

- 后台页面路由由 middleware 保护；API 由 `withApi` 要求 auth。
- `withApi` 统一注入 `requestId`，错误响应格式 `{ error: { code, message, details?, retryable? }, requestId }`。
- 安全响应头：`X-Content-Type-Options`、`Referrer-Policy`、`X-Frame-Options`、`Permissions-Policy`、`X-Request-Id`。
- Session：见 README；Session Token 仅存哈希。
- Rate limit：`enforceRateLimit` 固定窗口，KV 持久，KV 缺省/损坏回退到 isolate 内存；触发返回 429 + `Retry-After`。
- Zod 校验所有外部输入；`safeParse` 错误不泄漏堆栈。
- 外部工具结果、文章/页面内容都视为不可信数据；页面渲染使用 React 文本/受控组件，不注入模型 HTML。
- 高风险的发布 API（`POST /api/posts/:id/publish`、`/api/pages/:id/publish`）仅管理员且需要 CSRF。Agent 侧对应 `publish_post` / `publish_page`，以及不可逆的 `delete_post`，均为 high_risk：ToolGuard 必须验证与当前用户、会话、工具名和精确参数哈希绑定的人类审批，消费后不可重放；普通内容工具仍只写草稿。
- 账号管理 API（`/api/admin/accounts*`）仅 admin + CSRF；`PATCH /api/auth/profile` 仅允许当前登录账号修改显示名称与头像（strict schema，不能自改角色/权限/邮箱）；头像地址拒绝 `javascript:`、`data:`、协议相对 `//` 等非站内/http(s) 值。账号创建/更新/资料变更分别写入 `user.create` / `user.update` / `user.profile.update` 审计；最后一名管理员降级返回 409。
- Skill 配置与令牌管理 API（`/admin/skill`、`/api/admin/api-tokens*`）要求当前账号为 admin 或具备 `agent:configure`（`requireAgentConfigure`）；非 admin 的令牌列表/签发/撤销/删除全部限定为 `created_by` 本人，admin 可查看/管理全部并可指定任意账号为 `ownerId`。签发时令牌作用域不得超过所属账号角色上限（admin 15 项、editor 6 项、viewer 2 项），请求时再按所属账号实时角色校验；明文仅在签发响应返回一次。
- GitHub OAuth 登录绑定（可选，需 `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET`，scope 仅 `read:user`）：`state` 为使用 Client Secret 做 HMAC-SHA256 的无状态签名载荷（mode `login|bind`、nonce、`next`、10 分钟过期、bind 含 userId），回调先验签；bind 模式要求当前登录会话与 state 中 userId 一致，防止 OAuth 关联 CSRF；同一 GitHub 身份经唯一索引保证只能绑定一个 Lumiaki 账号，换绑必须先解绑；login 模式只允许已绑定账号登录（未绑定返回 401 并写 `auth.github.login.denied` 审计，不自动注册/绑定）。GitHub access token 仅在回调请求内用于读取 `/user`，不落库/不入日志；绑定/解绑/登录分别写 `auth.github.bind` / `auth.github.unbind` / `auth.github.login` 审计。任何登录账号可解绑本人绑定，管理员可通过 `DELETE /api/admin/accounts/:id/github` 解除任意账号绑定；OAuth 凭据缺失时禁止发起授权，但仍可解绑。

## 12. 兼容性与实现注意

- **Astro / Adapter**：Astro 7.5.3 + `@astrojs/cloudflare` 14.4.11 + Wrangler 4.177；通过 `wrangler.jsonc` 管理 bindings 与 entrypoint。适配器 15 改用 `cf` CLI；本题选择仍支持 Wrangler 的 14.x。
- **pi-agent-core**：只在服务端 import；从 `pi-ai/utils/event-stream`、`pi-ai/utils/transcript` 子路径导入所需纯函数，避免 bundling 厂商 SDK 根入口。
- **Haklex**：
  - 所有 `@haklex/*` 精确锁 0.76.1，Lexical 0.54.x；编辑器/渲染器通过真实 compose API 使用。
  - 服务端只 import `@haklex/rich-litexml` 与 `@haklex/rich-headless`；不把 React 编辑器带进 Worker 或 AI Core。
  - 在 workerd 的打包条件下，LiteXML 会走 browser 出口；`document-adapter.ts` 通过 `linkedom/worker` 提供 `DOMParser` 适配（仅服务端，浏览器仍用 native DOMParser）。这是本次审计发现的真实兼容问题。
- **Node APIs**：Worker 启用 `nodejs_compat`；业务代码不依赖 `fs`。`linkedom`/HTML parser 会在 Worker 中打包。多语言界面文案直接打包为 TS 资源（i18next core 每语言独立实例、同步初始化），不需要 `fs-backend`。
- **多语言语义**：后台/API 路由不加语言前缀；公开 API 与 HTML 都通过 `?locale=`/URL 前缀选择语言，每个翻译组在任意语言下都回退原文而不是隐藏内容。内容译文可在后台/Studio 人工复制，或经全局 AI Core 的 `TranslationGenerator` 生成目标语言草稿（可按需使用 DeepSeek 官方搜索辅助）；文章发布后的缺失/过期 AI 译文由后台任务刷新，仅写草稿、不自动发布。`site_settings.multilingualEnabled=false` 时仅保留默认语言站点（前缀路由 302、hreflang/切换器隐藏、API 忽略 locale、自动翻译停用），已有译文不删除。
- **Windows 本地**：Wrangler/Miniflare 需要可写临时目录；npm scripts 经 `scripts/run-local.mjs` 设置工作区 `.tmp`。

## 13. 已知边界/后续演进

- Queues 未接入；未来可把长生成、索引、清理、批量通知等移入 Queue consumer，API 只 enqueue。
- 插件 UI 描述符已有协议但没有通用宿主渲染；不执行插件提供的 JSX/JS。
- 单站点管理员 bootstrap + 管理员创建子账号（`admin/editor/viewer` 角色与 `agent:configure` 附加权限）；无公开注册/邮箱找回/修改登录邮箱/账号删除；GitHub OAuth 仅支持已绑定现有账号登录，不自动注册或自动绑定。
- 评论数据模型与站内审核接口尚未提供；`/admin/comments` 展示 Gitalk 的真实启用状态、前置条件、仓库入口、一键 GitHub 绑定与模型 Key 入口，不展示站内评论列表。可选 Gitalk 评论区使用 GitHub Issues：文章页底部在站点 Gitalk 完整配置且文章 `metadata.commentsEnabled !== false` 时渲染；同一 `GitalkComments` 岛屿也作为 Studio 的 `comments` 页面区块（每页最多一个，凭据只存在站点设置/env）用于独立页面与首页模块，未配置时不输出；公开读取路径不使用草稿。`/api/comments/gitalk/token` 与公开配置读取同一份 effective Gitalk 设置（后台保存优先、env 兜底），否则只在 D1 保存凭据时会换码失败。
- 后台 Settings 与 Studio 持久化现有 `site_settings` 键（站点名称/描述/社交链接/外观/背景色/导航/焦点/Logo/网站图标/作者头像/首页主视觉/首页背景/默认分享图/Gitalk 及按语言的 `localeSettings` 覆盖等）；公开前台身份优先读取 `site_settings` / `localeSettings`，缺失时回退 `src/config/site.ts` 或 `src/i18n/site-defaults.ts`；不创建未被消费的 SEO/Writing 字段。
- 多语言界面与内容覆盖 zh-CN（默认原文语言、无前缀）/ en / ja，可在 Settings → 多语言 通过 `multilingualEnabled` 整体关闭；译文可在文章编辑器或 Studio 手动复制或通过 AI 翻译生成草稿；文章发布后自动为缺失/过期 AI 译文排入后台翻译任务（页面不参与自动任务），无批量手动翻译、无自动发布、不回写原文，各语言草稿/发布独立；AI 翻译依赖已配置的全局 AI Core 模型，DeepSeek 官方搜索仅在其 Provider 与 Secret 可用时启用；后台管理界面保持中文。外部 Skill/Agent API 默认只写用户请求语言的版本，不自动生成外语版本；只有用户明确要求且多语言开启时，才通过 `POST /api/agent/posts/:id/translations` / `POST /api/agent/pages/:id/translations` 创建同组草稿译文；关闭时非默认 locale 写入与翻译接口返回 `409 MULTILINGUAL_DISABLED`。
- 没有真实模型凭据的仓库内测试；本地 E2E 用确定性测试替身。
- 普通 D1 API 没有单独的全局请求超时；模型调用有 120s 超时并可显式中止。
