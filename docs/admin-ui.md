# Lumia Blog 管理后台 UI 重构报告

日期：2026-12-29

## 1. 范围与约束

本次只重构管理后台界面与必要的后台管理能力；公开博客前台、已发布内容读取语义、现有认证/Provider/审批/生成/编辑器 AI Diff 流程均保持不变。没有修改 `src/styles/global.css`、`PublicLayout.astro` 等公开视觉文件。

设计依据只有两处：

1. **Lumia Chat**（`.references/lumia-chat`）：侧边栏 + 主内容结构、可折叠侧栏、移动端抽屉、页面动效、设置页左侧分区导航。
2. **Lumia Blog 公开前台与 Haklex Token**：颜色、字体、圆角、边框、语义色与克制的信息密度。

没有引入新的 UI 框架。复用已有 React、Astro、`lucide-react` 与 Haklex token 包。

## 2. 视觉系统与 Token

`src/lib/admin-theme.ts` 从 `@haklex/rich-style-token` 读取真实的 `lightArticleColors`、`fonts`、`articleLayout`，用 `createThemeStyle` 生成 `--rc-*`，再派生后台专用的 `--admin-*` 别名，由 `adminThemeCss()` 注入后台页面 `<head>`。

核心值：

- Light：背景 `#ffffff` / 次级背景 `#fafafa` / 三级背景 `#f5f5f5`；主文本 `#171717`，次文本 `#404040`，三级文本 `#737373`，占位/禁用 `#a3a3a3`；边框 `#e5e5e5`，弱边框 `#f0f0f0`；强调/链接 `#2563eb`。
- 字体：Haklex 的 Latin/CJK 字体栈、等宽字体；后台正文、表单、表格统一使用同一字体系统。
- 圆角：4 / 8 / 12px（由 `articleLayout.borderRadius` 派生）。
- 阴影：默认平面化；仅 Modal 使用 Haklex `modal` 阴影，避免卡片阴影堆叠。
- 语义状态色：成功 `#15803d`、警告 `#b45309`、危险 `#b91c1c`，保持足够文本对比度。

`src/styles/admin.css` 中还对后台既有 React 组件仍在使用的 Tailwind 色板做了重映射：

- `zinc-*` → Lumia 中性色阶。
- `indigo-*` → 强调蓝阶（`indigo-600` 即 `#2563eb`）。
- `rounded-xl/2xl/3xl` → 12px；`rounded-lg/md` → 8px；`rounded-sm` → 4px。
- 字体 utilities → Haklex 字体。

这样旧组件无需重写全部业务逻辑，就能继承统一的视觉语言。另修正了一个旧问题：原先全局 `input/button { font: inherit }` 覆盖了后台组件字号，现交由 Tailwind 的 base 层控制，表单与按钮字号恢复为 12–13px。

## 3. 管理后台壳层

文件：`src/layouts/AdminLayout.astro`。

- 桌面侧栏默认 248px，可折叠为 64px 图标栏；保持挂载，宽度平滑过渡，状态写入 `localStorage` 的 `lumia-admin-sidebar`。折叠后图标仍可操作，顶部菜单按钮可展开。
- 移动端（<1024px）为 272px 左滑抽屉 + scrim；`inert` / `aria-hidden` 管理关闭状态，打开时锁定 body 滚动、聚焦关闭按钮，支持关闭按钮、遮罩与 Escape。
- 与 Astro ClientRouter 协作：通过 `astro:page-load` 在页面切换后重新同步折叠状态、抽屉状态和当前导航项；事件委托保证不会重复绑定。
- 导航分组：Workspace（Posts、Categories、Tags、Media、Comments、Pages）与 Settings；`/admin` 后台主页即 AI 工作台，不再保留单独的 AI 导航项，通过侧栏品牌链接回到主页。Drafts、Approvals、Plugins、Providers 不再占用侧栏项，收进工作台内的四个极简按钮面板（见第 10 节）。
- 选中态采用浅中性背景，不使用渐变；图标来自 Lucide，统一 17px；侧栏文字 13px。
- 底部账户区显示头像首字母、姓名、角色与邮箱，退出登录为图标按钮；顶部栏提供 View site 入口。
- 内容最大宽度 1120px；Page 级页头统一为标题 + 说明 + 操作；主要依靠留白与 hairline，而非卡片。
- 动效：内容进入淡入、列表/表格行淡入、Modal 淡入与轻微上移；均遵循 `prefers-reduced-motion`。按钮与 hover 反馈克制。

新增公共组件：

- `AdminIcon`：后台图标映射。
- `AdminModal`：Portal 对话框，焦点陷阱、Escape、遮罩关闭、body 滚动锁定与焦点恢复。
- `AdminPageHeader`、`AdminBadge`、`AdminEmptyState`、`AdminPagination`、`AdminFlash`。

## 4. 页面实现

### Overview（历史记录；现已被主页 AI 工作台替代）

- 仅保留文章总数、已发布、草稿三项紧凑文字统计（无统计大卡片）。
- Recently edited 列表直接进入编辑器；Recent comments 在无评论后端时展示真实空状态。
- 移除原有 AI 对话/Agent 运行等概览大块，相关入口仍在侧栏。

### Posts

- 表格式文章列表：标题 + slug、状态 Badge、分类、更新时间、行内预览/编辑操作。
- 工具条：搜索、状态筛选、分类筛选、清除筛选；结果总数显示；分页 20 篇/页。
- `New post` 改为 Modal 触发；支持 `/admin/posts?new=1` 自动打开并清理查询参数；仍调用现有 `createPostDraft`。
- 管理员（admin）可勾选多篇进行批量发布/批量删除；每行与批量操作前有确认 Modal；批量发布逐篇校验，部分失败会反馈具体原因。
- 编辑器角色仍可搜索、筛选、创建与编辑文章，但没有批量发布/删除；只读角色没有创建/编辑/勾选入口。

### Editor

- 独立全屏工作区：固定 52px 顶栏 + 简洁标题区 + 主编辑画布 + 右侧设置/AI 侧栏。
- 顶栏包含返回 Posts、保存状态（已保存/未保存更改/保存中/保存失败）、预览、保存、发布（仅 admin）。
- 右侧栏在 1180px 以上为 sticky 320px 侧栏，以下堆叠到编辑区下方；文章设置与 AI 助手用同一侧栏的两个 tab，`ChatPanel` 保持挂载，切换不丢会话。
- 摘要、分类、标签、封面 URL/替代文本、精选标记移入右侧设置表单；不再使用顶部 `<details>`。
- 保存按钮仅在存在未保存变更时可用；保存状态使用变更修订计数器，避免保存过程中的新编辑被误标为已保存。初次挂载的 Lexical 规范化事件会被识别为基线，不显示为“未保存”。
- 保留全部编辑功能与 AI 工作流：Haklex 工具栏、Slash Menu、浮层工具、AI Rewrite、Agent Diff Review、接受后自动保存为新修订、发布接口与版本控制均未改动。
- 本轮没有加入防抖式服务端自动保存：现有 `createDraftRevision` 每次保存都会新增不可变修订，未经 revision 策略调整的高频自动保存会造成修订膨胀；AI 接受自动保存仍然保留。界面明确显示“已保存/未保存”，不伪装自动保存。

### Categories / Tags

- 简单表格列表：名称/slug、分类描述、关联文章数、行内编辑/删除。
- 新建/编辑用 Modal；删除用确认 Modal。管理员可删除，editor 可新增/编辑，viewer 只读。
- 删除分类会保留文章并清空 `posts.category_id`；删除标签只移除 `post_tags`。

### Media

- 轻量缩略图网格（图片与 PDF 文件条目），不添加媒体仪表盘。
- 搜索通过现有 `/api/media?q=` 防抖查询；类型筛选（全部/图片/PDF）在客户端过滤；空状态、骨架屏与错误提示。
- 点击条目打开详情：预览、类型、大小、上传时间、alt 文本、URL、复制 URL、打开原文件。
- 上传 Modal 使用原生 file input；调用既有 multipart `POST /api/media`，带 CSRF 头；保留 10MB 与类型限制。只读角色没有上传入口。

### Comments

- 提供“待审核 / 已通过 / 垃圾评论”状态页签与真实空状态。
- 仓库当前没有 comments 表、评论 API、审核/回复/删除接口；没有伪造评论或无效按钮。

### Settings

- 左侧七个分区：General / Appearance / SEO / Social / Writing / Gitalk / Advanced；移动端为横向可滚动页签。
- 真实可编辑字段来自既有 `site_settings`：General（站点名称/描述）、Appearance（默认主题分段控件）、Social（社交链接列表）、Writing（作者、语言、时区）、Gitalk（GitHub Issues 评论 OAuth/仓库/启停）。Gitalk 配置由文章详情页真实消费；Client Secret 不在读取接口/后台回显，留空保存保持原值。
- 保存按变更字段发 `PUT /api/admin/settings`，仅 admin 可写；底部 sticky 保存栏显示未保存/正在保存/已保存反馈。
- SEO 显示站点级搜索外观预览与说明，没有创建未被消费的伪 SEO 字段。
- Advanced 只读展示站点 URL、站点名称来源、存储/运行环境与密钥边界。
- `authorName` 等字段通过 API 读写；本轮 E2E 验证了修改后持久化并恢复。

### Pages 与 AI 工具页

- Pages：统一页头，新建页面与 AI 生成面板改为平面分区，页面列表改为表格；编辑页保留 `PageSchemaEditor`。
- Pages 的新建与 AI 生成入口对 viewer 隐藏。
- 后台主页 `/admin` 现为极简 AI 工作台，历史记录并入后台主侧栏（见第 10 节）；Drafts、Approvals、Plugins、Providers 为工作台内的紧凑面板，不再保留原独立页面。

### Login

- 移除深色渐变分区与模糊光斑装饰，改为居中的品牌 + 单一表单面板 + 简短脚注；保留 bootstrap 模式、错误/成功反馈、next 路径校验。
- 使用相同后台 Token 与 Haklex 字体/边框/圆角系统。

## 5. 后台数据与 API

本节列出的是早期后台重构；AI 工作台后续新增的 migration 与 API 见第 9 节（`0004_message_attachments.sql`、会话 PATCH/DELETE 与 `?q=` 搜索）。

### Repository / Service

- `PostRepository`：
  - `listAdmin({ query?, status?, categorySlug?, page?, pageSize? })`：返回分页文章、总数、当前页、页大小、总页数；返回 `category` 信息。只供管理页使用，公开站永远不使用。
  - `countByStatus()`：精确统计 total/published/draft。
  - `deletePosts(ids)`：按存在的 ID 删除文章、修订与 `post_tags` 关联。
- 新增 `TaxonomyRepository` 与 `TaxonomyService`：分类/标签列表、唯一 slug 分配、创建、更新、删除；不删除文章。
- 新增 `AdminSiteSettingsService`：规范化读取 `site_settings`，按允许键写入，保留其他键；默认值与环境变量回退与既有站点配置一致。
- 校验：`src/server/validation/taxonomy.ts`、`src/server/validation/settings.ts`。

### 新增 API

- `GET/POST /api/admin/categories`、`PATCH/DELETE /api/admin/categories/:id`
- `GET/POST /api/admin/tags`、`PATCH/DELETE /api/admin/tags/:id`
- `POST /api/admin/posts/batch`
- `GET/PUT /api/admin/settings`

权限：

- GET 需登录；viewer 可读。
- 分类/标签创建与修改需 editor/admin；删除需 admin。
- 批量文章接口需 admin（与现有发布权限一致）。
- Settings 写入需 admin。
- 所有写请求经 `withApi` 的 CSRF/同源校验并继承限流；分类/标签/批量操作/设置均写审计日志。

输入校验与上限：分类/标签名 ≤80、slug 仅小写字母/数字/连字符；socialLinks 最多 12 条且 URL 必须 http/https；批量文章最多 50 个 ID；所有批量与删除操作拒绝未知 ID 或逐项返回错误。

## 6. 验证结果

### 静态与单元测试

- `npm run typecheck`：**0 errors，0 warnings**（15 条既有代码提示，不包含本次新增错误）。
- `npm run lint`：**0 warnings，0 errors**（298 个文件）。
- `npm test`：**10 个测试文件、53 项测试通过**。新增 `tests/admin-management.test.ts` 覆盖：
  - 管理文章分页、搜索、状态/分类过滤、分类元数据；
  - 批量/计数与删除修订/标签关联；
  - 分类唯一 slug、文章计数、删除时清空文章分类；
  - 标签创建/更新/删除不删文章；
  - 站点设置 env/默认回退、仅写入允许键、保留未知键、updated_by。
- `npm run build`：**Cloudflare Worker 生产构建成功**。

### 浏览器端验收

在最新生产预览（1440×1000 与 390×844）执行完整 Playwright 验收，**63 项检查通过**，另有独立退出登录检查通过：

- 登录、CSRF 读取、桌面壳层尺寸、ClientRouter 页面切换、侧栏折叠/展开状态持久化；
- Overview / Posts / 搜索 / 状态筛选 / 分页 / 批量删除 / 批量发布 / New post Modal / 自动打开后 URL 清理；
- Editor 初始已保存状态、编辑文章元数据后的未保存状态、保存为新修订、预览路由可访问、移动端单栏；
- Categories 与 Tags 的新增、编辑、删除及弹窗确认；
- Media 详情、搜索空状态与重置、类型筛选、上传 Modal 文件选择；
- Media 真实上传另用独立 Playwright 脚本验证：通过后台 Modal 上传 1×1 PNG，卡片数 2 → 3，出现「已上传」提示，详情显示新 URL、alt 文本且图片实际加载成功（`naturalWidth > 0`）；测试记录随后从本地 D1 与 R2 删除。
- Comments 三状态空状态；
- Settings 六分区、Appearance 分段控件、Social 增删行、Writing 保存持久化并恢复、SEO/Advanced 内容；
- Pages 的新建面板、AI 生成面板与 Schema 编辑器；
- 后台主页 AI 工作台、Providers、Plugins、Approvals、Drafts 页面可访问；
- 移动端抽屉打开/关闭/遮罩/焦点/滚动锁定/导航后自动关闭；
- 桌面与移动端主要页面无横向滚动溢出；
- 全部流程中控制台无错误、无未捕获异常、无失败请求（已过滤导航取消导致的 `ERR_ABORTED`）。

本地验收数据已清理：文章 13、分类 4、标签 10、页面 4、媒体 2；测试用分类/标签/文章均已通过 UI 或 API 删除，站点 authorName 已恢复。

## 7. 已知限制

1. **站内 Comments 没有后端**：当前数据模型没有评论表，也没有评论 CRUD/审核/回复 API；后台 Comments 页仍只提供真实空状态，后台主页已改为 AI 工作台，不再展示最近评论占位。公开文章评论通过可选的 Gitalk（GitHub Issues）提供，不写入站内 D1；要交付站内评论流程仍需新增 comments schema、审核/回复/删除接口、反垃圾策略以及公开评论提交面。
2. **Settings 不改变公开前台的视觉/元数据来源（Gitalk 除外）**：`site_settings` 继续供 AI 上下文与读取站点配置的界面使用；公开前台的名称、描述与社交链接目前仍来自 `src/config/site.ts`（环境变量）。本轮只把 Gitalk 评论设置接到公开文章页（D1 优先、env 兜底），没有改变名称/描述/社交链接等既有前台内容来源。SEO 组因此只提供预览与说明，没有新增未被消费的独立 SEO 字段。
3. **后台主题**：后台保持与 Lumia Blog 默认前台一致的浅色视觉；`defaultTheme` 作为站点设置被持久化，但后台壳层未新增暗色切换。Haklex 编辑器的 `theme` 继续为 `light`，避免未经充分验证的暗色对比度问题。
4. **媒体上传与删除**：真实二进制上传（1×1 PNG）已通过后台 UI 验证并清理本地测试记录；媒体删除/替换接口仍不存在，因此 Media 页面不提供删除按钮。
5. **AI 工具页的视觉密度**：后台主页 AI 工作台已按第 9、10 节重写；Drafts、Approvals、Plugins、Providers 进一步收拢为工作台内的紧凑面板，不再作为独立侧栏项。
6. **Editor 自动保存**：本轮保留手动保存与“接受 AI Diff 后自动保存新修订”，未实现高频防抖服务端自动保存，以避免不可变 revision 表快速膨胀。
7. **媒体删除/替换接口**仍不存在；Media 页面没有伪造不可用的删除操作。
8. **AI 生成/审批运行链路**没有新增或修改业务逻辑；本轮验证以构建、现有单测、页面可访问性和核心 CRUD/发布流程为主，未使用真实模型 Provider 凭据。

## 8. 主要改动文件

- 壳层与样式：`src/layouts/AdminLayout.astro`、`src/styles/admin.css`、`src/lib/admin-theme.ts`、`src/pages/login.astro`
- 公共管理组件：`src/components/admin/AdminIcon.tsx`、`AdminModal.tsx`、`AdminPageHeader.astro`、`AdminBadge.astro`、`AdminEmptyState.astro`、`AdminPagination.astro`、`AdminFlash.tsx`
- 核心页面：`src/pages/admin/index.astro`、`src/pages/admin/posts/index.astro`、`src/pages/admin/posts/[id]/edit.astro`、`src/pages/admin/categories/index.astro`、`src/pages/admin/tags/index.astro`、`src/pages/admin/media/index.astro`、`src/pages/admin/comments/index.astro`、`src/pages/admin/settings/index.astro`、`src/pages/admin/pages/index.astro`、`src/pages/admin/pages/[id].astro`
- 管理 React 组件：`PostsManager.tsx`、`NewPostForm.tsx`、`TaxonomyManager.tsx`、`MediaManager.tsx`、`SettingsPanel.tsx`、`LogoutButton.tsx`；以及统一外观的 `ArticleGeneratorPanel.tsx`、`GenerationsManager.tsx`、`ApprovalsManager.tsx`、`NewPageForm.tsx`、`PageGeneratorPanel.tsx`
- 编辑器：`src/modules/editor/components/BlogEditor.tsx`、`EditorSettingsPanel.tsx`、`EditorSidebar.tsx`、`EditorToolbar.tsx`
- 数据与服务：`src/server/db/post-repository.ts`、`src/server/db/taxonomy-repository.ts`、`src/server/services/taxonomy-service.ts`、`src/server/services/site-settings-service.ts`、`src/server/validation/taxonomy.ts`、`src/server/validation/settings.ts`
- API：`src/pages/api/admin/categories/index.ts`、`src/pages/api/admin/categories/[id].ts`、`src/pages/api/admin/tags/index.ts`、`src/pages/api/admin/tags/[id].ts`、`src/pages/api/admin/posts/batch.ts`、`src/pages/api/admin/settings/index.ts`
- 测试：`tests/admin-management.test.ts`
- 文档：`README.md`、`ARCHITECTURE.md`、`AGENTS.md`、`docs/api.md`、`docs/admin-ui.md`

## 9. 后续重构：AI Agent 极简对话工作台（2026-12-29）

### 9.1 范围

最初重构后台 `/admin/ai` 及其必要会话/工具能力，随后将整个工作台迁入后台主页 `/admin`（旧 `/admin/ai` 仅保留重定向），并进一步将对话历史并入后台主侧栏、将 Drafts/Approvals/Plugins/Providers 收进工作台内嵌面板（见第 10 节）。页面移除页头、模式/模型/写权限工具栏、AI 功能卡片和独立快捷入口，主区域只保留统一消息输入框与消息流；原 Overview 文章统计/最近编辑看板不再作为主页内容。公开前台、Haklex 编辑器 AI、Provider 配置、审批中心和数据安全边界均未改动。

### 9.2 交互与布局

- 历史记录（最终形态见第 10 节）：显示标题与相对更新时间；支持新建、搜索（服务端 `?q=` 防抖搜索）、点击恢复、行内重命名、删除确认 Modal；当前会话写入 `?conversation=` 以便刷新恢复。后台导航中 AI 入口指向 `/admin`，审批页「打开原对话」等回跳也指向 `/admin?conversation=...`。
- 主区域：空状态只显示简短欢迎文字；对话后按用户气泡与无气泡的 AI Markdown 排版展示。Markdown 渲染标题、段落、列表、引用、表格、链接、图片、行内代码与 fenced code block（仅 React 元素，不注入 HTML）；代码块带复制按钮。
- 统一输入框：大圆角胶囊、hairline 边框、柔和背景、左侧 `/` 提示、自适应高度 textarea、右侧圆形发送/停止按钮；Enter 发送、Shift+Enter 换行、输入法组合输入不误发；支持粘贴/拖放图片或 PDF，显示待发送附件；下方只保留快捷键与当前模型名称。
- 执行反馈：流式期间只显示一条轻量状态（正在理解请求/正在检索文章/正在修改文章/整理结果等），完成后在助手消息下折叠显示执行轨迹（已完成 · N 步、失败项与耗时）；不渲染大型任务卡。
- 审批：高风险操作在对话流内显示紧凑确认块，可查看参数、批准并继续或拒绝；已批准但未消费的审批显示继续执行入口。

### 9.3 数据与 API

- 新增 migration `0004_message_attachments.sql`：`messages.attachments_json` 保存服务端从 media 记录重建的附件描述（id/filename/mimeType/size/url/altText）。
- `/api/ai/chat` 新增 `attachments[{mediaId}]`（最多 6 个，仅当存在附件时允许空消息）；用户消息按附件元数据持久化，模型上下文中附加可信的服务端引用。历史消息加载时把附件引用继续传给模型，避免多轮上下文丢失。
- 会话 API：`GET /api/conversations?q=` 搜索；`PATCH /api/conversations/:id` 重命名；`DELETE /api/conversations/:id` 删除（级联消息，关联运行解除会话关联，未决/未消费审批过期）；操作写审计日志。`GET /api/conversations/:id` 的 run 增加 `toolCalls`，消息增加 `attachments`/`runId`，供历史执行轨迹恢复。
- 工具：新增 `publish_post`、`delete_post`、`publish_page`（high_risk，审批）、`list_taxonomy`、`create_category`、`create_tag`、`get_blog_overview`；复用现有内容/页面/媒体/站点/SEO 工具与 AI Core。
- 新增服务/端口：`TaxonomyService` 实现 `TaxonomyServicePort`；`ContentInsightsService` 提供只读概览统计；`ContentService`/`PageService` 的发布/删除操作通过 ToolServices 暴露。AI Core 仍不直接访问 D1。

### 9.4 验证

- `npm run typecheck`：0 errors。
- `npm run lint`：0 warnings，0 errors。
- `npm test`：当前完整检查为 14 个测试文件、65 项测试通过；本轮新增：
  - `tests/ai-workspace.test.ts`：会话搜索/重命名/删除/附件持久化、审批过期、Markdown 解析与 URL 安全；
  - `tests/markdown-render.test.ts`：Markdown React 渲染、代码/表格/脚本转义、危险链接/图片不输出；
  - `tests/ai-core.test.ts`：统一工具注册与发布/删除高风险审批、只读阻止。
- `npm run build`：Cloudflare Worker 生产构建成功。
- `node scripts/e2e-local.mjs`：既有 14 项端到端 API 验收通过。
- Playwright-core + 系统 Chrome（1440×1000、390×844）验收通过：`/admin` 主页直接展示工作台、`/admin/ai` 与带 `?conversation=` 的旧链接 302 到主页、导航无独立 AI Chat 项、极简布局与无横向溢出、胶囊圆角/圆形发送按钮、粘贴上传真实 PNG、发送、SSE 完成、执行轨迹、D1 历史恢复、重命名、搜索、删除确认、移动端历史抽屉；无控制台错误或页面异常。

### 9.5 已知限制

1. **评论仍无数据模型**：Agent 的 `get_blog_overview` 会明确返回评论不可查询，不伪造最近评论。
2. **附件类型沿用媒体库限制**：仅 PNG/JPEG/WebP/GIF/AVIF/PDF，≤10MB，SVG 仍被拒绝；媒体删除/替换接口仍不存在。
3. **模型选择简化**：工作台自动使用第一个可用模型与 Auto 预算；不再提供原 Fast/Deep、模型切换与 Token Usage 表面。后端仍保留这些能力与事件，Provider/预算测试继续覆盖。
4. **站点设置与公开前台的既有边界**：`update_site_config` 继续只写 `site_settings`；公开前台名称/描述仍按原配置读取，本轮未扩大改动范围。
5. **通用插件卡片未实现**：执行轨迹只显示内置中文步骤名，不执行或渲染插件自定义 UI。

### 9.6 主要新增/修改文件

- 界面：`src/components/admin/AiChat.tsx`、`src/components/admin/ai/MarkdownMessage.tsx`、`src/components/admin/ai/ai-format.ts`、`src/styles/admin-ai.css`、`src/pages/admin/index.astro`、`src/pages/admin/ai/index.astro`（重定向）、`src/lib/markdown.ts`
- 会话/附件：`migrations/0004_message_attachments.sql`、`src/server/db/conversation-repository.ts`、`src/server/db/approval-repository.ts`、`src/pages/api/conversations/index.ts`、`src/pages/api/conversations/[id].ts`、`src/pages/api/ai/chat.ts`
- 工具/服务：`src/ai/types/tool.ts`、`src/ai/tools/builtin/content.ts`、`page.ts`、`taxonomy.ts`、`insights.ts`、`src/ai/plugins/builtin/index.ts`、`src/server/services/content-service.ts`、`page-service.ts`、`taxonomy-service.ts`、`content-insights-service.ts`、`src/server/services/ai-stack.ts`
- 测试：`tests/ai-workspace.test.ts`、`tests/markdown-render.test.ts`、`tests/ai-core.test.ts`、`tests/helpers/ai-fixtures.ts`

## 10. 主侧栏历史与 AI 内嵌管理面板（2026-12-29）

### 10.1 主侧栏承载对话历史

- 删除后台主页内嵌的第二层历史侧栏；`AdminLayout` 的 `.admin-sidebar-scroll` 在 `/admin` 下挂载 `ConversationSidebar` React island，历史记录直接出现在后台主侧栏中。
- 主侧栏历史保留新建、选择恢复、行内重命名、删除确认与当前会话高亮；不再显示时间文字。搜索默认收起为一个小图标按钮，点击后展开精简输入栏，可清除或收起；当前会话仍用 `?conversation=` 持久化，刷新可恢复。侧栏折叠时隐藏历史区。
- 侧栏与 AI 工作区是两个独立 React island，通过 `src/components/admin/ai/ai-events.ts` 中的轻量 window 事件协作：选择/新建/删除会话、列表刷新、流式锁定、审批变化与模型变化；没有把业务数据放进 localStorage。
- 生成期间主侧栏历史操作锁定，避免切换对话丢流；移动端选择/新建后自动关闭主导航抽屉。

### 10.2 四个工具收进 AI 工作台

- Drafts、Approvals、Plugins、Providers 从主侧栏导航移除；AI 主区域右上角只保留四个小型胶囊按钮（移动端仅图标），点击后在当前页展开固定在右侧的紧凑面板，不跳转独立页面。
- 面板通过 `?panel=drafts|approvals|plugins|providers` 同步，可直接刷新或回到同一面板；旧路由 `/admin/generations`、`/admin/approvals`、`/admin/plugins`、`/admin/providers` 全部 302 到 `/admin?panel=...`。
- **Drafts**：仅保留草稿列表、应用为草稿文章/页面、丢弃和打开已应用目标；移除独立的大块文章生成器表单，文章/页面生成继续通过 AI 对话与现有生成 API 完成。
- **Approvals**：仅保留待确认/已批准列表、参数折叠、批准/拒绝与原对话回跳；不再有冗长说明卡片。
- **Plugins**：仅保留插件列表、状态与启停（管理员）；声明式 Manifest 注册的独立大表单不再展示，后端注册 API 与校验逻辑保留。
- **Providers**：仅保留 Provider 列表、状态、启停和紧凑编辑/新增表单；保留 ID、名称、类型、Base URL、Secret 名称、启用状态及模型 ID/名称/上下文/最大输出/工具/视觉/启用字段，密钥仍只存在 Worker Secrets。
- 面板内操作全部复用现有 API：`/api/generations*`、`/api/approvals*`、`/api/plugins*`、`/api/ai/providers`，没有新增重复后端。

### 10.3 验证

- `npm run typecheck`：0 errors。
- `npm run lint`：0 warnings，0 errors。
- `npm test`：14 个测试文件、65 项测试通过。
- `npm run build`：Cloudflare Worker 生产构建成功。
- Playwright + Chrome（1440×1000、390×844）验证通过：历史位于后台主侧栏且不在 AI 内容区；无独立 AI 导航项、无历史时间文字；搜索默认收起为小按钮，点击后展开/收起；四个工具按钮与四个面板可打开/关闭；四个旧路由重定向到对应面板；Providers 紧凑编辑表单可进入并返回；侧栏新建/恢复/重命名/搜索/删除、附件上传、SSE、移动端图标按钮与主侧栏抽屉、无横向溢出、无控制台错误或页面异常。

### 10.4 主要新增/修改文件

- 主侧栏：`src/layouts/AdminLayout.astro`、`src/components/admin/ConversationSidebar.tsx`、`src/components/admin/ai/ai-events.ts`
- 内嵌面板：`src/components/admin/ai/AiUtilityPanels.tsx`、`src/components/admin/ai/AiProvidersPanel.tsx`
- 工作台：`src/components/admin/AiChat.tsx`、`src/styles/admin-ai.css`、`src/pages/admin/index.astro`
- 路由兼容：`src/pages/admin/{generations,approvals,plugins,providers}/index.astro`、`src/pages/admin/ai/index.astro`
