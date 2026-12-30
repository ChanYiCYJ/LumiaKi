# Lumiaki HTTP API

Base URL：本地 `http://localhost:4321`，生产为 `SITE_URL`。所有 `/api/*` 路由（除公开博客接口外）由 `src/server/http/api.ts` 的 `withApi` 包装。

## 1. 通用约定

### 认证与 CSRF

- 登录成功后设置 Cookie：`lumia_session=<token>`；`HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`，HTTPS 时自动加 `Secure`。D1 `sessions` 只保存 token 哈希。
- 登录响应与 `GET /api/auth/me`（已登录时）返回 `csrfToken`。所有**需要认证的写请求**（非 GET/HEAD/OPTIONS）必须带 `X-CSRF-Token`；`withApi` 默认开启 CSRF 校验（显式 `csrf:false` 的只读路由除外）。
- 写请求若有 `Origin`，必须与请求站点同协议同主机，否则 403 `CSRF_FAILED`。
- 角色：`admin` / `editor` / `viewer`。viewer 只能读已发布的管理内容，且不能使用写模式 AI；发布文章/页面、Provider、插件启停、声明式注册仅 admin。
- 附加账号权限：`agent:configure`（参与配置 Agent）。非 admin 账号可由此访问 Skill 配置页并管理本账号令牌；admin 隐式拥有全部权限（落库 `permissions` 恒为 `[]`）。附加权限不会突破角色边界，令牌作用域仍受所属账号角色上限约束（见第 16 节）。
- 认证路由不使用 Cookie CSRF：bootstrap、login、`POST /api/auth/logout` 需要 Cookie（如果已登录）和 CSRF；`me` 为 optional。
- 外部 Agent / 工具接口使用 `Authorization: Bearer lumi_<prefix>_<secret>`（D1 `api_tokens`），不读 Cookie、不校验 CSRF，见第 16 节。

### 响应格式

成功：`Content-Type: application/json; charset=utf-8`，`Cache-Control: no-store`，`X-Request-Id: <uuid>`，`X-Lumia-Version: <package.json version>`。大多数成功体是 `{ "resource": ... }`；SSE 路由返回 `text/event-stream`。

错误：

```json
{
  "error": {
    "code": "BAD_REQUEST",
    "message": "可读错误说明",
    "details": {},
    "retryable": true
  },
  "requestId": "uuid"
}
```

| HTTP | 典型 code | 说明 |
| --- | --- | --- |
| 400 | `BAD_REQUEST`, `VALIDATION_ERROR` | JSON 校验/Zod 失败（`details` 为 issues） |
| 401 | `UNAUTHORIZED` | 未登录或会话过期 |
| 403 | `FORBIDDEN`, `CSRF_FAILED`, `PERMISSION_DENIED` | 角色/归属/审批/工具权限不足 |
| 404 | `NOT_FOUND` | 资源不存在或对当前用户不可见 |
| 409 | `CONFLICT` | 唯一键冲突、生成草稿已应用/丢弃、bootstrap 已完成 |
| 429 | `RATE_LIMITED` | 限流，响应头 `Retry-After` |
| 500 | `INTERNAL_ERROR` | 未处理异常，日志以 requestId 关联 |
| 502/上游状态 | `AI_CORE_ERROR` 或 Provider 映射 code | 模型上游失败，`retryable` 指示可重试 |

限流是 KV best-effort 固定窗口；KV 不可用时回退到 isolate 内存计数（不是强一致分布式限流）。

### 分页/查询约定（管理 API）

- `GET /api/posts?limit=100&q=&status=draft|published`
- `GET /api/media?limit=60&offset=0&q=&kind=&category=&tag=`（默认 60，limit 1–200，返回 `{ media, total, facets }`）
- 其它列表默认限制 50/100，详见各路由。
- 多语言：公开 API 通过 `?locale=zh-CN|en|ja`（也接受 `zh`、`en-US`、`ja_JP` 等别名，缺省 `zh-CN`）选择语言，未知值回退默认语言。后台对象字段使用规范标签 `zh-CN` / `en` / `ja`。`site_settings.multilingualEnabled=false` 时公开 HTML 的 `/en`、`/ja` 路由 302 回默认路径，所有 `/api/blog/*` 忽略 `locale` 并按 `zh-CN` 返回；翻译/重译与非默认 locale 写入接口返回 `409 MULTILINGUAL_DISABLED`。

## 2. 公开博客 API（匿名）

这些路由位于 `src/pages/api/blog/`，由公开站服务直接读取 `published_revision_id`，不接受管理写入。所有公开路由支持可选 `?locale=`；每个翻译组只返回一条：请求语言的已发布译文（若是 AI 译文，其 `metadata.aiTranslation.sourceRevisionId` 必须等于原文当前已发布修订）→ 原文 → 默认语言 → 其他已发布译文。列表、首页、归档、搜索、分类/标签计数、RSS 与 JSON API 都使用同一回退语义，分类/标签名称使用请求语言的译文并回退基础名称。公开文章/页面详情：有已发布且未过期的目标语言译文时直接展示（slug 不同时 HTML 302 到目标 slug）；缺失或 AI 译文过期时渲染原文并保持请求语言界面，回退页设置 `noindex` 与原文 canonical，语言切换器仍列出全部语言（缺失/过期语言链接回退到源 slug，旧译文 slug 会 302 到原文 slug）。草稿、未来发布时间与未发布译文永远不会因回退被公开。

| 方法与路径 | 参数 | 响应 |
| --- | --- | --- |
| `GET /api/blog/posts` | `page`（默认 1）、`pageSize`（默认 9，1–50）、`category`（slug）、`tag`（slug）、`q`（匹配该语言标题/摘要/分类/标签）、`sort=newest|oldest`、`locale?` | `PostListResult`：`items/total/page/pageSize/totalPages` |
| `GET /api/blog/posts/:slug` | `locale?` | `{ article, fallback, contentLocale, translations }`；目标语言没有可用译文时返回原文并设 `fallback: true`；仅当整组都没有已发布内容时 404 |
| `GET /api/blog/search` | `q`、`locale?` | `{ query, terms, total, items }`；空查询返回空结果；最多 30 条 |
| `GET /api/blog/categories` | `locale?` | `{ items }`（该语言分类名称/描述及已发布文章数量） |
| `GET /api/blog/tags` | `locale?` | `{ items }`（该语言标签名称及已发布文章数量） |
| `GET /api/version` | — | `{ name, version, tag, releaseUrl, repositoryUrl }`（当前应用版本与对应 GitHub Release） |

公开响应带自己的缓存头并遵循统一错误外壳；具体字段以 `src/lib/content/types.ts` 的 `PostListResult`/`ArticleDetail` 为准（`slug/title/summary/excerpt/tags/category/publishedAt/readingMinutes/featured` 等）。

## 3. 认证

| 方法与路径 | 认证/角色 | 请求体 | 响应/说明 |
| --- | --- | --- | --- |
| `POST /api/auth/bootstrap` | 匿名；仅当尚无用户 | `{ token, email, name?, password }`（password 至少 10） | 201 `{ user }`；`token` 必须匹配 `ADMIN_BOOTSTRAP_TOKEN`；已有用户返回 409。限流 10/小时/IP |
| `POST /api/auth/login` | 匿名 | `{ email, password }` | 200 `{ user, csrfToken, expiresAt }` + `Set-Cookie`。限流 20/5 分钟/IP |
| `POST /api/auth/logout` | 已登录 | 无 | 204 + 清除 Cookie；与其他认证写路由一样需要 `X-CSRF-Token` 与同源校验 |
| `GET /api/auth/me` | 可选 | — | `{ authenticated, user: null|User, csrfToken: null|string }` |
| `PATCH /api/auth/profile` | 登录 + CSRF | `{ name?, avatarUrl? }`（`strict`，至少一个字段；`name` trim 1–80；`avatarUrl` 为 null/站内路径/http(s) 地址，≤500 字符） | 200 `{ user }`；只修改当前账号的显示名称与头像，角色/权限/邮箱不可自改；写 `user.profile.update` 审计；限流 60/分钟 |
| `GET /api/auth/github/start?next=` | 匿名 | — | 302 跳转 GitHub 授权页（`scope=read:user`、`allow_signup=false`、HMAC 签名 `state`）；未配置 OAuth 凭据时 302 至 `/login?error=github_unavailable`；限流 20/5 分钟 |
| `GET /api/auth/github/bind?next=` | 登录 | — | 302 跳转 GitHub 授权页绑定当前账号；`state` 绑定当前 `userId`；未配置 OAuth 凭据时 302 回 `next` 并带 `github=unavailable`；限流 20/5 分钟 |
| `GET /api/auth/github/callback?code=&state=` | 可选（bind 模式要求已登录且与 `state` 的 `userId` 一致） | — | GitHub OAuth 回调：`bind` 成功 302 回 `next` + `github=bound`，失败 `github=error&github_reason=denied|taken|replace_required|oauth_failed`；`login` 成功颁发 `lumia_session` Cookie 并 302 到清洗后的 `next`，未绑定账号 302 `/login?error=github_unbound`；失败均重定向 `/login?error=github_*`；不保存 GitHub access token；限流 30/5 分钟 |
| `POST /api/auth/github/unbind` | 登录 + CSRF | 无 | 200 `{ user }`；解除当前账号 GitHub 绑定（幂等）；写 `auth.github.unbind` 审计；限流 30/分钟 |

公开 `User` 对象字段为 `{ id, email, name, role, avatarUrl, permissions, githubLogin, githubBoundAt }`（不包含密码哈希/盐/GitHub `github_id`/access token；`githubLogin`、`githubBoundAt` 未绑定时为 `null`）。头像地址只接受站内路径（以 `/` 开头且不以 `//` 开头）或 `http(s)://` 地址；文件上传走既有 `POST /api/media`（admin/editor；viewer 只能填写地址）。

bootstrap 成功后**不会自动登录**；需调用 login。后续账号由管理员在 `/admin/accounts` 创建/编辑（API 见第 13 节）；当前没有公开注册、修改登录邮箱、密码重置或账号删除接口。GitHub OAuth 为可选的登录/绑定方式，必须先在 `/admin/account` 登录并绑定 GitHub，之后才能用该 GitHub 账号登录；未绑定 GitHub 的登录请求返回 401 `GITHUB_ACCOUNT_NOT_BOUND`（并写 `auth.github.login.denied` 审计），不会自动注册或自动绑定。服务端使用 `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET`（回调 URL 为 `<SITE_URL>/api/auth/github/callback`）签发 10 分钟有效期的无状态 HMAC `state`；绑定时要求回调会话与 `state.userId` 一致，同一 GitHub 账号只能绑定一个 Lumiaki 账号，换绑需先解绑。

## 4. 文章

对象 `Post` 包含：`id/title/slug/status(draft|published)/locale(zh-CN|en|ja)/translationGroupId/lexicalState/litexml/markdown/metadata/version/updatedAt/publishedAt?/hasUnpublishedChanges/currentRevisionId/publishedRevisionId/taxonomy?`。`metadata` 允许字段：`excerpt`、`coverImage`、`coverAlt`、`featured`、`readingMinutes`、`category`（名称或 null）、`tags`（字符串数组）、`generationId`、`aiGenerated`（后两项用于生成草稿）。`slug` 在同一语言内唯一、不同语言可复用；同一文章的译文共享 `translationGroupId`。

| 方法与路径 | 角色 | 请求 | 响应/语义 |
| --- | --- | --- | --- |
| `GET /api/posts` | 任意登录；viewer 只见已发布 | `q?`, `status?`, `limit?`（1–200，默认 100） | `{ posts }`；摘要包含 `locale` 与 `translationGroupId`（旧行回退当前语言/自身 id），供文章编辑器「其他语言文章」列表区分当前译文组与独立文档 |
| `POST /api/posts` | editor/admin | `{ title, slug?, locale?, lexicalState? | litexml?, metadata? }`，schema `strict` | 201 `{ post }`；`locale` 缺省 `zh-CN`；创建文章 + 首个 draft revision；两者至少一个可空文档即可，内容可后补；多语言关闭时非默认 `locale` 返回 `409 MULTILINGUAL_DISABLED` |
| `GET /api/posts/:id` | 登录；viewer 不可见非发布文章 | — | `{ post }` 最新草稿修订（含当前/已发布 revision 标识与 taxonomy） |
| `PUT /api/posts/:id` | editor/admin；修改 `publishedAt` 需 admin | `{ title?, slug?, lexicalState? \| litexml?, metadata?, publishedAt? }`（至少一项），`strict` | 200 `{ post }`；提供正文/标题/metadata 时保存新的 **draft** 修订，仅 slug/发布时间时不会创建内容修订，不自动发布；已发布文章保留 `published_revision_id`。`publishedAt` 接受带时区偏移的 ISO-8601 时间（归一化为 UTC）或草稿可传 `null`；已发布文章不能清空（`400 POST_PUBLISHED_AT_REQUIRED`）。该字段只修改文章级发布时间与 `updatedAt`；未来时间会延迟公开展示，审计 `post.update_publish_time` |
| `POST /api/posts/:id/publish` | admin | 无 | 200 `{ post }`；把最新修订设为 `published_revision_id`，要求标题和 LiteXML 非空；公开站立即读新发布修订。限流 30/分钟 |
| `POST /api/posts/:id/convert-to-page` | admin + CSRF | 无 | 201 `{ page, studioPath }`；把文章**当前已保存修订**复制为新的 Studio 页面草稿：标题/摘要/安全封面写入 `hero`，正文 LiteXML 写入 `richText` 模块（`width: standard`），页 slug 从文章 slug 派生并自动去重；不修改原文章、不发布新页面；审计 `post.convert_to_page`，限流 20/分钟。Studio 文章浮层内使用 `studioPath` 的无刷新加载回调。 |
| `GET /api/posts/:id/revisions` | 登录；viewer 不可见非发布文章 | — | `{ revisions }`（版本列表/元数据，仓库读取；不返回全文的裁剪语义由 repository 决定） |
| `POST /api/posts/:id/translations` | editor/admin（viewer 403）+ CSRF | `{ locale: "zh-CN" \| "en" \| "ja" }`，`strict` | 创建/复用译文：若同组该语言已存在（含源文章本身语言）返回 200 `{ post, created: false }` 且不修改内容；否则复制源文章当前已保存修订（标题/正文/metadata/分类/标签）创建**独立草稿**，返回 201 `{ post, created: true }`。译文独立发布，不影响源语言；目标语言 slug 冲突时自动追加 `-2`、`-3`；审计 `post.create_translation` / `post.translation_exists`；限流 60/分钟 |
| `GET /api/posts/:id/translate` | 登录 | `{ groupId, jobs }` | 最近 30 条 post 翻译任务，含 `status`（`queued/running/completed/failed`）、`trigger`（`manual/source_published/retry`）、目标语言、源修订、`targetPostId`/目标修订与失败原因。编辑器语言版本区据此展示后台翻译进度与失败信息。 |
| `POST /api/posts/:id/translate` | editor/admin（viewer 403）+ CSRF | `{ locale, providerId?, modelId?, optimize?, useSearch?, instructions?, searchQuery?, retranslate? }`，`strict` | 以该文章所属翻译组的**原文**为源，入队后台翻译任务并立即返回 `202 { job, created, retranslated }`。目标语言缺失时 `created: true`；已有目标语言且 `retranslate` 非 true 时 409；显式 `retranslate: true` 时刷新已有译文草稿并 `created: false`。客户端轮询 GET 任务，`completed` 后打开 `job.targetPostId`。目标语言为原文语言时 400（永不覆盖原文）；任务不自动发布；审计 `post.ai_translate`；限流 6/分钟。 |
| `POST /api/posts/:id/translation-attach` | editor/admin（viewer 403）+ CSRF | `{ targetId }`，`strict` | 将一个**独立（单成员翻译组）且目标语言未被当前组占用**的其他语言文章并入当前文章的翻译组，返回 `{ post, attached, sourceId, translationGroupId }`；仅更新 `translation_group_id`，不改正文、slug 或发布状态。自身/同语言 400；目标已属于其他多成员组或语言已占用 409；审计 `post.translation_attach`；限流 30/分钟。 |

写入使用 `title` 1–200 字符、LiteXML ≤200,000 字符；`lexicalState` 与 `litexml` 同时出现时由服务端文档输入规范化。所有写操作记录 `audit_logs`。`publishedAt` 用于修正或预设文章的公开发布时间：草稿可设置/清空，首次发布沿用预设值（未设置则记录当前时间），已发布文章可改到过去（调整归档与列表位置）或未来（延迟公开展示）；它不生成内容 revision，也不改变发布状态。译文可人工复制（`POST .../translations`），也可按需调用 AI Core 翻译（`POST .../translate`）生成目标语言草稿；AI 翻译不发布、不覆盖原文，公开站只展示已发布且未过期的译文。原文发布时（主发布接口、后台批量发布、Agent 发布接口）会自动为缺失目标语言创建首次翻译任务，并为已有 AI 译文但源修订已变化的语言创建刷新任务；人工维护的译文不会被自动任务改写。任务通过 `waitUntil` 在后台执行；批量发布先为全部文章入队，再以最多 2 个并发统一调度，失败只记录在任务表中，不影响发布和公开站回退。

## 5. 页面（Schema 驱动）

`Page` 包含 `id/title/slug/status/locale(zh-CN|en|ja)/translationGroupId/schema/version/...`；`schema` 结构：

```json
{
  "version": 1,
  "title": "页面标题",
  "sections": [
    {
      "type": "hero",
      "heading": "首屏标题",
      "subheading": "可选副标题",
      "backgroundImage": "/api/media/x/content",
      "primaryCta": { "label": "查看文章", "href": "/articles" }
    },
    { "type": "richText", "title": "...", "litexml": "<doc>...</doc>", "width": "standard", "widthPercent": 74 },
    { "type": "callout", "tone": "tip", "title": "要点", "body": "一段提示内容", "background": "subtle", "spacing": "compact" },
    { "type": "steps", "title": "操作步骤", "steps": [{ "title": "准备", "description": "确认环境" }] },
    { "type": "faq", "title": "常见问题", "items": [{ "question": "可以回退吗？", "answer": "可以，请先备份。" }] },
    { "type": "chart", "title": "...", "chartType": "bar", "data": [{ "label": "一月", "value": 12 }], "unit": "次" },
    { "type": "featureGrid", "title": "...", "features": [{ "title": "...", "description": "..." }] },
    {
      "type": "bookList",
      "title": "书架",
      "books": [{ "title": "书名", "author": "作者", "coverUrl": "/api/media/x/content", "tag": "已读", "rating": 5 }]
    },
    {
      "type": "friendLinks",
      "title": "友情链接",
      "links": [{ "name": "站点名", "url": "https://example.com", "avatarUrl": "https://example.com/avatar.png" }]
    },
    {
      "type": "cardList",
      "title": "推荐",
      "items": [{ "title": "卡片标题", "description": "...", "meta": "指南", "badge": "推荐", "href": "/posts" }]
    },
    {
      "type": "mediaGallery",
      "title": "相册",
      "layout": "grid",
      "columns": 3,
      "items": [{ "type": "image", "src": "/api/media/x/content", "alt": "示例图片", "caption": "说明" }]
    },
    {
      "type": "mediaShowcase",
      "title": "作品",
      "items": [{ "title": "项目", "description": "...", "mediaType": "image", "src": "/api/media/x/content", "href": "/pages/project" }]
    },
    { "type": "cta", "heading": "...", "buttonLabel": "前往", "buttonHref": "/posts" }
  ]
}
```

确切字段由 `pageSchemaDocumentSchema`（`src/ai/generators/schema-generator.ts`）决定：十三个 section 联合类型（`hero` / `richText` / `callout` / `steps` / `faq` / `chart` / `featureGrid` / `bookList` / `friendLinks` / `cardList` / `mediaGallery` / `mediaShowcase` / `cta`），全部 `strict()`；链接/图片仅允许站内路径、锚点或 http(s)（`javascript:`、协议相对 `//host`、`data:` 均拒绝），`richText` 的 LiteXML 服务端校验，`chart` 最多 12 行非负 `{ label, value }`。`callout`（`tone`: info/tip/warning/success，`body` 1–2000）、`steps`（1–12 步 `{ title, description }`）与 `faq`（1–20 条 `{ question, answer }`）用于规范化文章区块；`bookList` 含 1–24 本书 `{ title, author?, coverUrl?, url?, description?, tag?, rating?(0–5 整数) }`；`friendLinks` 含 1–32 项 `{ name, url(必填安全 URL), description?, avatarUrl? }`；`cardList` 含 1–24 张卡片 `{ title, description?, meta?, badge?, imageUrl?, href? }`；`mediaGallery` 含 1–24 项图片/视频/音频媒体（`type?`: image/video/audio、`src` 必填、`posterUrl?`、`mediaId?`、`title?`、`caption?`、`alt?`、`href?`、`width?`、`height?`），支持 `layout`（grid/masonry/strip）、`columns`（2–4）、`aspect`（auto/square/landscape/portrait/video）；`mediaShowcase` 含 1–24 项作品卡片（`title` 必填、`description?`、`badge?`、`meta?`、`mediaType?`、`src?`、`posterUrl?`、`href?`、`alt?`、`width?`、`height?`）。`hero` 支持可选 `backgroundImage`；`richText`、`callout`、`steps`、`faq`、`chart`、`featureGrid`、`bookList`、`friendLinks`、`cardList`、`mediaGallery`、`mediaShowcase` 支持可选布局字段 `background`（none/subtle/contrast）、`backgroundImage`、`spacing`（compact/normal/spacious）、`width`（narrow/standard/full）、`widthPercent`（整数 50–100，优先于 `width`）、`align`（left/center）、`visible`（false 时不渲染）。`home-modules` 首页页面另支持可选 `homeOrder`（每个默认组件 `{ id: profile|featured|latest|taxonomy, afterSection: 0–20 }`，唯一）与 `homeHidden`（被隐藏的默认组件 id 数组，唯一），用于与普通 section 交错排序和按语言隐藏默认组件；`sections` 至少保留一个模块，但首页在仍有默认组件时允许为空（普通页面保存空 `sections` 返回 400）。页面模板 `article` / `guide` / `about` 由 `createPageTemplateSchema()` 生成同样通过该 Schema 的草稿结构。请以该 Zod schema 为准。

| 方法与路径 | 角色 | 请求 | 响应/语义 |
| --- | --- | --- | --- |
| `GET /api/pages` | 登录；viewer 只见已发布 | — | `{ pages }`（最多 100） |
| `POST /api/pages` | editor/admin | `{ title, schema?, template?, slug?, locale? }` | 201 `{ page }`；`locale` 缺省 `zh-CN`；`schema` 与 `template`（`article`/`guide`/`about`）互斥，均省略时为单个空 richText 区块；`template` 生成对应语言的占位草稿；创建 draft revision；多语言关闭时非默认 `locale` 返回 `409 MULTILINGUAL_DISABLED` |
| `GET /api/pages/:id` | 登录；viewer 不可见非发布页面 | — | `{ page }` |
| `PUT /api/pages/:id` | editor/admin | `{ title?, schema? }`（至少一项） | 200 `{ page }`；保存新 draft revision，不发布 |
| `POST /api/pages/:id/publish` | admin | 无 | 200 `{ page }`；发布最新修订；限流 30/分钟 |
| `POST /api/pages/:id/translations` | editor/admin（viewer 403）+ CSRF | `{ locale: "zh-CN" \| "en" \| "ja" }`，`strict` | 与文章译文相同语义：已有同语言译文或源语言本身返回 200 `{ page, created: false }`；否则复制当前已保存页面 schema 创建独立草稿并返回 201 `{ page, created: true }`；目标语言 slug 冲突时追加 `-2`、`-3`；审计 `page.create_translation` / `page.translation_exists`；限流 60/分钟 |
| `GET /api/pages/:id/translate` | 登录 | `{ groupId, jobs }` | 当前页面所在翻译组最近 30 条 page 翻译任务，字段与文章任务一致；`targetPostId` 在 page 任务中表示目标页面 id。Studio 用它轮询进度。 |
| `POST /api/pages/:id/translate` | editor/admin（viewer 403）+ CSRF | `{ locale, providerId?, modelId?, optimize?, useSearch?, instructions?, searchQuery? }`，`strict` | 入队 page 后台翻译任务并立即返回 `202 { job, created: true }`；任务通过全局 AI Core 翻译页面 schema，保留 section 数量/顺序/类型、列表长度、布局/链接/媒体 URL、图标/语气/图表数值等结构不变量，仅翻译可读文本。目标语言缺失时创建目标语言草稿；已有目标语言时 409（页面不自动重译）；任务不发布；审计 `page.ai_translate`；限流 6/分钟。 |
| `POST /api/pages/:id/translation-attach` | editor/admin（viewer 403）+ CSRF | `{ targetId }`，`strict` | 与文章关联同语义：把独立且目标语言未占用的其他语言页面并入当前页面的翻译组，返回 `{ page, attached, sourceId, translationGroupId }`；只改 `translation_group_id`，不改页面 schema 或发布状态；审计 `page.translation_attach`；限流 30/分钟。 |

页面 slug 在语言内唯一、跨语言可复用；由 `PageService` 生成/分配并保证语言内唯一。默认语言公开访问 `/pages/:slug`，另两种语言为 `/en/pages/:slug`、`/ja/pages/:slug`（页面内容按语言独立发布）。保留 slug `home-modules` 属于首页模块配置，不进入公开页面译文列表。公开页面 HTML 与文章相同：目标语言有已发布译文则展示（slug 不同时 302），否则回退渲染源语言已发布页面并提示/`noindex`/源 canonical；草稿不参与回退。

## 6. 媒体

统一媒体库的元数据模型为 `MediaAsset`：`id`、`filename`、`originalFilename`、`mimeType`、`kind`（`image|video|audio|document`）、`size`、`url`（`/api/media/:id/content`）、`thumbnailUrl`（无缩略图为 `null`）、`altText`、`description`、`category`（默认 `uncategorized`，预设 `uncategorized/article/cover/avatar/project/gallery/brand`，服务端归一为 slug）、`tags`（最多 12 个、每个 ≤24 字符）、`width`、`height`、`uploadedBy`、`createdAt`、`updatedAt`，以及读取时的 `usageCount` 与引用详情 `references: [{ type: post|page|setting|user|message, id, title, field, fieldLabel, href? }]`。

### 6.1 上传与列表

| 方法与路径 | 角色 | 请求 | 响应/说明 |
| --- | --- | --- | --- |
| `GET /api/media` | 登录 | `q?`（≤200）、`kind?`（`all|image|video|audio|document`）、`category?`（`all` 或归一分类）、`tag?`（≤40）、`limit?`（默认 60，1–200）、`offset?`（默认 0） | 200 `{ media, total, facets }`；`facets` 为 `{ total, counts: { image, video, audio, document }, categories: [{ name, count }], tags: [{ name, count }] }`；`media` 每项带 `usageCount` |
| `POST /api/media` | editor/admin（viewer 403）+ CSRF | `multipart/form-data`：`file`（必填）、可选 `thumbnail`、`altText`、`description`、`category`、`tags`（重复字段或逗号/JSON 字符串）、`width`、`height` | 201 `{ media, deduplicated }`；写入 R2 `MEDIA` 与 D1 `media`；审计 `media.upload`；限流 30/5 分钟。相同内容（SHA-256 + 大小 + MIME 相同）不重复写入，返回已有 `media` 且 `deduplicated: true`（若原记录无缩略图且本次携带缩略图则补齐）；文件名仅取安全 basename，对象 key 由服务端 `media/YYYY-MM-DD/<uuid>.<ext>` 生成 |
| `GET /api/media/:id` | 登录 | — | 200 `{ media }`，含 `usageCount` 与完整 `references`；不存在 404 |
| `PATCH /api/media/:id` | editor/admin + CSRF | 严格 JSON，至少一个字段：`filename?`（1–200）、`altText?`（≤500 或 `null`）、`description?`（≤2000 或 `null`）、`category?`（≤40）、`tags?`（数组 ≤12 项、每项 ≤24） | 200 `{ media }`；空白 alt/description 归一为 `null`；审计 `media.update`；限流 120/分钟 |
| `DELETE /api/media/:id` | editor/admin + CSRF | 可选 `?force=true` 或 `?force=1` | 200 `{ deleted: true, id }`。默认先经 `MediaReferenceService` 检查：仍被文章（当前/已发布修订的元数据与正文）、页面（当前/已发布 Schema，含 `home-modules`）、站点设置、用户头像或消息附件引用时返回 **409 `MEDIA_IN_USE`**，`details.references` 列出引用位置；仅显式 `force=true` 才跳过引用保护。删除先移除 D1 记录（内容端点立即 404），再尽力清理 R2 原文件与缩略图；审计 `media.delete`；限流 120/分钟 |
| `POST /api/media/:id/replace` | editor/admin + CSRF | `multipart/form-data`：`file`（必填）、可选 `thumbnail`、`width`、`height` | 200 `{ media }`；保持原媒体 `id` 与 URL 不变，校验并替换 R2 对象与元数据（文件名/MIME/大小/宽高/校验和，以及可选缩略图），旧 R2 对象在成功后清理；所有文档/设置/头像中的既有 URL 引用继续有效；审计 `media.replace`；限流 30/5 分钟 |

### 6.2 公开内容与缩略图

| 方法与路径 | 认证 | 说明 |
| --- | --- | --- |
| `GET /api/media/:id/content` | 匿名 | 二进制内容流。支持 `Range: bytes=...`（206 Partial Content，非法范围 416 + `Content-Range: bytes */<size>`）、`If-None-Match`/304、`ETag`、`Accept-Ranges: bytes`、`X-Content-Type-Options: nosniff`、`Cache-Control: public, max-age=0, must-revalidate`；不存在 404。Markdown 强制 `Content-Type: text/plain; charset=utf-8`、`Content-Disposition: inline; filename*=UTF-8''...` 与 `Content-Security-Policy: default-src 'none'; sandbox`；SVG 返回 `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox` |
| `GET /api/media/:id/thumb` | 匿名 | 返回已上传缩略图/视频封面，带 `ETag`/304 与 `nosniff`（SVG 缩略图附同样的 sandbox CSP）；无缩略图或不存在返回 404 |

允许的类型、大小与校验：

- 图片：PNG/JPEG/WebP/GIF/AVIF（≤10MB，MIME `image/png`、`image/jpeg`、`image/webp`、`image/gif`、`image/avif`）；SVG（≤5MB，`image/svg+xml`）上传时经服务端 DOMParser 净化：移除 `script`/`foreignObject`/`iframe`/`object`/`embed`/`style`/`link`/`meta`/`base`/动画等危险标签、`on*` 事件属性、`javascript:` 与外部 `url()`，保留安全 `data:image` base64，并可从 `width`/`height` 或 `viewBox` 提取尺寸。
- 视频：MP4/M4V（`video/mp4`）、WebM（`video/webm`）、OGV/OGG（`video/ogg`），≤50MB。
- 音频：MP3（`audio/mpeg`）、WAV（`audio/wav`）、OGG/OGA（`audio/ogg`）、M4A（`audio/mp4`）、AAC（`audio/aac`）、FLAC（`audio/flac`），≤30MB。
- 文档：PDF（`application/pdf`，≤10MB）、Markdown（`.md`/`.markdown`，服务端归一为 `text/markdown`，≤10MB；拒绝 `.txt` 冒充 Markdown 或 `text/html` 等危险 MIME）。
- 缩略图/视频封面：仅 WebP/JPEG/PNG，≤2MB。
- 所有上传先按扩展名 + MIME 归一，再校验文件内容签名（例如 PNG 魔数、JPEG `FF D8 FF`、GIF87a/GIF89a、`RIFF....WEBP`、ISO-BMFF `ftyp`、WebM `1A 45 DF A3`、Ogg `OggS`、MP3 `ID3`/帧同步、`RIFF....WAVE`、`fLaC`、`%PDF-`、Markdown 文本无 NUL）；扩展名或 MIME 与真实字节不符（如 HTML 伪装为 PNG/MP4/MP3）返回 400。
- 客户端错误统一使用响应信封 `{ error: { code, message, details? }, requestId }`；删除被引用返回 409 `MEDIA_IN_USE`。

## 7. AI 对话（SSE）

### `POST /api/ai/chat`

认证：登录（viewer 只允许只读模式）；CSRF；限流 30/分钟。

```json
{
  "message": "请搜索我的文章",
  "attachments": [{ "mediaId": "可选，已上传媒体 UUID，最多 6 个" }],
  "conversationId": "可选已有 UUID",
  "mode": "fast | auto | deep",
  "permission": "read | write",
  "providerId": "可选",
  "modelId": "可选",
  "postId": "可选，作为上下文",
  "pageId": "可选，作为上下文",
  "scopePageId": "可选；仅 Studio Pilot 使用，必须是存在的页面 UUID 且仅 admin 可用",
  "approvalId": "可选，必须与原 conversationId 一起使用"
}
```

- `message` 0–60,000 字符；仅当 `attachments` 非空时允许空消息。附件引用必须是已存在的 `/api/media` 记录，服务端重新读取文件名、MIME、大小与 URL 并写入消息，不信任客户端提供的 URL。Markdown 附件（`text/markdown` 或 `.md`/`.markdown`）由服务端按字节范围读取后注入模型上下文：当前消息每个 16,000 字符、总计 32,000 字符；历史消息每个 4,000 字符、总计 8,000 字符；内容包裹在 `<untrusted_data source="attachment_markdown" filename="...">` 中并转义伪造标签，超限截断、超出预算省略并标注。`mode` 默认 `auto`；`permission` 默认非 viewer=write，viewer=read。
- 未带 `conversationId` 时新建会话，标题取消息前 60 字符（纯附件消息标题为「附件对话」）。带 id 时必须是当前用户会话。
- `scopePageId` 用于 Studio 右侧 Pilot 的当前页作用域：仅 admin 可传，页面必须存在；带 `conversationId` 时其 `scope_page_id` 必须与本次值一致，否则返回 404。服务端据此把会话写入 `conversations.scope_page_id`，并以请求级 `allowedTools` 将工具注册表收窄为 `get_current_page`、`update_current_page`、`publish_current_page`、`get_page_schema`、`search_media`、`get_media_info`，同时把页面 id 绑定到 `ToolContext.scopePageId`。这个参数不会接受其他页面的 id 来改变作用域。
- 模型解析顺序：显式 `providerId/modelId`，否则第一个可用启用模型；无可用模型返回错误（明确说明需配置 Secret/Provider），不会伪造输出。
- 响应为 SSE（`event:` 为事件类型，`data:` 为 `AgentEvent` JSON）。事件类型与 payload 见 [ai-core.md](ai-core.md#3-统一事件协议)；终态是 `agent_complete`（`status=completed|awaiting_approval|budget_exhausted`）或 `agent_error`/`agent_aborted`。心跳为 15s 注释帧。
- 服务端在发出 `agent_complete` 前把 assistant 最终内容写入 `messages`；`agent_runs` 记录 queued/running/completed/awaiting_approval/aborted/error、usage/turns/toolCalls/approvalId。
- 客户端断开/取消会触发 `onCancel` → 立即 abort registry + 持久化 abort 请求。运行也可能通过后续轮询 D1 中的 abort 标记被中止。
- 传入 `approvalId` 时：必须是本人的、`approved` 且未过期的审批；服务端在发给模型的用户消息后附加可信系统说明，要求它重试与审批完全一致的参数。真正授权仍由 ToolGuard 对审批逐字段校验。

### `POST /api/ai/abort`

登录 + CSRF；Body `{ "runId": "..." }`。

- 仅运行所有者或 admin 可中止；返回 `{ runId, aborted: boolean, status: "abort_requested" | 原状态 }`。
- 先查内存 AbortRegistry，再对 queued/running 运行写 D1 abort 标记；审计 `ai.abort`。

### `GET /api/ai/models`

登录。返回 `{ models, providers, search }`：可用 Provider 的模型列表与可用性原因（缺 Secret、禁用、能力不满足等）、非密钥 Provider 列表，以及 DeepSeek 官方搜索可用性 `search`（`{ available: true, providerId, providerName }` 或 `{ available: false, reason }`）；**不返回任何 API Key**。

### `POST /api/ai/generate/article`

登录 + CSRF；Body（`strict`）：`{ topic(2–300), instructions?, tone?, targetWords?(150–8000), providerId?, modelId? }`。

响应为 SSE：`generation_preview`（kind/article、draftId、title、document/litexml、warnings、usage）→ `agent_complete`，或 `agent_error`。生成结果保存在 `generations`（kind=article, status=draft），**不自动创建/发布文章**。

### `POST /api/ai/generate/page`

登录 + CSRF；Body：`{ title(1–160), brief(5–4000), sections?(hero|richText|callout|steps|faq|chart|featureGrid|bookList|friendLinks|cardList|mediaGallery|mediaShowcase|cta 的数组，最多 12), providerId?, modelId? }`。

响应为 SSE `generation_preview`（页面 schema）→ `agent_complete`；保存 `generations`（kind=page, draft），**不自动创建/发布页面**。

### 生成草稿

| 方法与路径 | 角色 | 说明 |
| --- | --- | --- |
| `GET /api/generations` | 登录 | 当前用户的生成草稿（最多 50） |
| `POST /api/generations/:id/apply` | editor/admin，且为创建者或 admin | 把 draft 应用为**草稿**文章/页面；响应 `{ generation, targetType: "post"|"page", targetId }`；非 draft 返回 409；二次应用被拒 |
| `POST /api/generations/:id/discard` | 同上 | 把 draft 标为 discarded；返回 `{ generation }`；非 draft 409 |

### AI 翻译（文章 / 页面）

`POST /api/posts/:id/translate` 与 `POST /api/pages/:id/translate`：登录 + CSRF（viewer 403）+ 限流 6/分钟；Body 为严格 schema，成功统一返回 `202 { job }`；`GET` 兼容路径返回任务列表，客户端轮询直到 `completed` 或 `failed`：

```json
{
  "locale": "en | ja | zh-CN",
  "providerId": "可选；默认走全局 AI Core 首个可用模型",
  "modelId": "可选",
  "optimize": true,
  "useSearch": false,
  "instructions": "可选，≤2000 字符",
  "searchQuery": "可选，≤500 字符；默认使用源标题",
  "retranslate": false
}
```

- 文章接口始终解析到翻译组的原文作为源（即使从某个译文页面发起）；目标语言必须不同于原文语言（400），不会写回原文行。页面接口仍读取页面当前修订，目标语言必须不同于源语言；已有目标语言时 409，不自动重译。
- 通过全局 `ModelGateway` 完成翻译/优化；`optimize` 默认 true，`useSearch=true` 时通过 `SearchGateway` 调用 DeepSeek 官方搜索 API（`POST {baseUrl}/tools/search`，最多 5 条摘要）并把结果作为不可信参考块注入；`searchQuery` 随任务持久化，后台重跑使用同一搜索词，未提供时使用源标题。搜索不可用/失败与 Provider/格式错误按对应 `AiCoreError` 返回。
- 后台任务成功后创建或更新目标语言**独立草稿**，不发布；审计 `post.ai_translate` / `page.ai_translate`。文章译文在当前修订 `metadata.aiTranslation` 写入 `{ sourcePostId, sourceLocale, sourceRevisionId, providerId, modelId, translatedAt }`；`sourceRevisionId` 与原文当前已发布修订不一致时公开读取将其视为过期并回退原文。公开文章页据此在正文开头标注「AI 翻译」。页面任务以 `entity_type='page'` 存储，`sourcePostId`/`targetPostId` 字段分别承载源页面/目标页面 id；页面译文也会写入对应 `metadata.aiTranslation`（源页面、源修订与模型）。
- 任务表 `translation_jobs`（`migrations/0012_translation_jobs.sql`、`0013_translation_job_search_query.sql`、`0016_translation_job_entity_unique.sql`）持久化 `entity_type`、源文章/页面与修订、目标语言、Provider/模型、触发方式、状态、尝试次数、目标文章/页面与修订、错误；同一 `(entity_type, translation_group_id, target_locale, source_revision_id)` 只允许一个 `queued/running` 任务，重复排期复用现有任务，失败或完成后可再次手动发起。手动与自动任务使用同一批 runner；失败或原文在排队期间被修改会使任务失败并保留错误信息。请求结束后的 `waitUntil` 只负责低延迟启动；`src/worker.ts` 的 Cron Trigger（每分钟）会继续认领排队任务，并将超过 8 分钟仍为 `running` 的中断任务标记失败，避免大批量发布后任务永久卡住。`failStaleRunning` 仅按时间回收，不自动重试已失败任务。
- 输出校验失败默认自动修复一次；最终失败返回 422 `TRANSLATION_FORMAT_ERROR`（`retryable: false`），Provider/搜索错误按对应 `AiCoreError` 返回。

### 关联已有译文

`POST /api/posts/:id/translation-attach` 与 `POST /api/pages/:id/translation-attach` 接收 `{ targetId }`，把另一个语言下的独立文档并入当前文档的翻译组。服务端只允许目标文档处于单成员翻译组、目标语言与当前文档不同且当前组尚未占用该语言；同时写入源/目标两行的 `translation_group_id`，因此不会出现只改一边的半关联状态。接口只改变翻译组归属，不复制/重写正文、slug、分类标签，也不改变任何一方的发布状态；目标文档原本对外的 URL 与草稿/发布状态保持不变。后台入口会禁用不适用的目标（已属于其他多成员组、语言已占用或当前有未保存草稿）并展示原因。

## 8. 超时/预算、供应商和模型

| 方法与路径 | 认证/角色 | 请求/响应 |
| --- | --- | --- |
| `GET /api/ai/providers` | admin | `{ providers, keyStorage }`；Provider 含 `id/name/kind/baseUrl/secretName/enabled/builtin/models/hasApiKey/credentialSource/storedCredentialStatus` 等**非密钥**信息。`hasApiKey` 表示当前已有可用 Key（后台加密保存或 env Secret）；`keyStorage` 为 `{ available, reason? }` |
| `POST /api/ai/providers` | admin + CSRF | upsert Provider（`id/name/kind/baseUrl/secretName/enabled/models`；每个 model 有 `id/label/contextWindow/maxOutputTokens/defaultTemperature/capabilities{streaming,tools,vision}/enabled`）。返回 `{ provider }`，不含密钥 |
| `PUT /api/ai/providers/:id/credential` | admin + CSRF + 限流 | Body `{ apiKey }`（8–512 字符，strict）。用 Worker Secret `CREDENTIALS_ENCRYPTION_KEY` 加密后保存，返回 `{ provider }`；接口永不回显 Key；生产环境要求 HTTPS |
| `DELETE /api/ai/providers/:id/credential` | admin + CSRF + 限流 | 删除该 Provider 后台保存的 Key，返回 `{ provider }`；如存在同名 Worker Secret 则继续生效 |

Provider URL 规则（`normalizeBaseUrl`/`validateProviderBaseUrl`）：

- 生产要求 HTTPS；
- 拒绝 localhost、`.local/.internal`、内网/回环/链路本地/保留 IPv4 等 SSRF 风险地址；
- 仅当 Worker env `ALLOW_INSECURE_PROVIDER_URLS=true`（只用于本地开发）才允许 `http://127.0.0.1` 等本地地址。
- `secretName` 必须是 Worker Secret 名风格 `^[A-Z][A-Z0-9_]*$`。密钥值默认从 env 读取；可选的后台 Key 只以 AES-256-GCM 密文存入 `provider_credentials`，主密钥为 Worker Secret `CREDENTIALS_ENCRYPTION_KEY`。密文绑定 Provider ID、Base URL 与 Secret 名称，修改地址或名称后旧 Key 失效；明文永不写入 D1、日志、审计或响应。

内置 Provider 预设（OpenAI/DeepSeek/Kimi/Qwen/GLM）及其 Secret 名称见 [ai-core.md](ai-core.md#5-provider--model-gateway) 和 `src/ai/providers/provider-registry.ts`。`POST /api/ai/providers` 的 upsert 可覆盖/创建自定义 `openai-compatible` Provider。DeepSeek 官方搜索复用启用的 `kind=deepseek` Provider 及其可用 Key（后台加密保存优先，否则 Worker Secret，默认 `DEEPSEEK_API_KEY`），可用性在 `GET /api/ai/models` 的 `search` 字段与翻译界面展示；搜索请求按成功调用计费（5 元/1000 次），仅显式开启 `useSearch` 或调用 `web_search` 时发生。后台保存 Key 的接口不属于 Agent API；Agent API 仍只能写 `secretName`。

## 9. 审批

| 方法与路径 | 角色 | 请求 | 说明 |
| --- | --- | --- | --- |
| `GET /api/approvals?status=` | 登录 | `status=pending|approved|rejected|expired`（默认 pending） | `{ approvals }`，只返回当前用户自己的审批；admin 也不能通过该列表接口查看他人的审批 |
| `POST /api/approvals/:id` | 登录 + CSRF；申请人本人或 admin | `{ decision: "approved" | "rejected" }`，strict | 200 `{ approval }`；仅 pending 可决定，重复决定/已过期返回 403/404；TTL 30 分钟；审计 |

审批消费发生在 `update_site_config`、`publish_post`、`publish_page`、`publish_current_page`、`delete_post`、`delete_page`、`batch_posts`、`delete_media`、`delete_category`、`delete_tag`、`enable_plugin`、`disable_plugin`、`register_declarative_plugin`、`save_provider`、`toggle_provider` 等高风险工具真正执行成功后（`approvals.used_at`），不是批准动作本身。批准后需要再发起 `/api/ai/chat` 并携带原 `conversationId` + `approvalId`；Studio 当前页会话还需保持同一 `scopePageId`。

## 10. 对话

| 方法与路径 | 认证 | 说明 |
| --- | --- | --- |
| `GET /api/conversations` | 登录 | 当前用户最近 100 个全局会话 `{ conversations }`；可选 `?q=` 按标题搜索（≤100 字符，SQL LIKE 转义）；传 `scopePageId=<uuid>` 时只返回该 Studio 页面的会话，默认列表不包含 scoped 会话 |
| `GET /api/conversations/:id` | 登录；仅所有者 | `{ conversation, messages, runs }`；消息按时间排序（最多 100 条，仅 user/assistant），每条含 `attachments` 与 `runId`；runs 最近 20 条，每条含 `toolCalls`（状态、耗时、错误信息） |
| `PATCH /api/conversations/:id` | 登录；仅所有者 | Body `{ title: 1–80 字符 }`；返回 `{ conversation }`；审计 `conversation.rename` |
| `DELETE /api/conversations/:id` | 登录；仅所有者 | 204；级联删除消息，保留/解除运行关联，并使该会话的未决/未消费审批过期；审计 `conversation.delete` |

消息只通过 `/api/ai/chat` 产生；会话本身支持搜索、重命名与删除，不提供直接写入消息的公开接口。

## 11. 编辑器 AI

### `POST /api/editor/ai/agent`

登录 + CSRF；Haklex `createProxyTransport` 调用。Body 是 OpenAI-compatible 的受限子集（`editorProxyBodySchema`）：

- `model`（`"providerId::modelId"` 或 modelId）、`messages`（role/content/tool_calls 等，最多约 1.5M 字符）、可选 `tools[]`（name/description/parameters，由浏览器 Haklex 定义并执行）。

响应为 OpenAI-style `chat.completion.chunk` SSE（含文本 delta、tool_calls、usage、`[DONE]`），由 `streamEditorCompletion` 将 Model Gateway 事件转换。模型不在此路由执行工具；工具调用返回浏览器由 Haklex 执行。审计 `editor.ai.agent.turn`。

### `POST /api/editor/ai/:operation`

`operation ∈ {rewrite, continue, summarize, expand}`；登录 + CSRF；限流 30/分钟。

```json
{
  "litexml": "<doc>...</doc>",
  "instruction": "可选",
  "tone": "可选",
  "selection": { "text": "...", "anchorBlockId": "...", "focusBlockId": "...", "anchorOffset": 0, "focusOffset": 0 },
  "providerId": "可选",
  "modelId": "可选"
}
```

返回 200 `{ operation, litexml, blockId?, warnings, usage, providerId, modelId }`；LiteXML 服务端经 Haklex codec 验证/归一化。不会保存文章；须经调用方审阅后手动/通过保存 API 应用。非模型工具循环。

## 12. 插件

| 方法与路径 | 角色 | 请求/响应 |
| --- | --- | --- |
| `GET /api/plugins` | 登录 | `{ plugins }`：id/name/version/description/builtin/enabled/permissions/toolNames 等；内置 `search` 插件提供只读 `web_search` 工具（权限 `web:search`，admin/editor 可用，viewer 不可用） |
| `POST /api/plugins/:id/enable` | admin + CSRF | `{ plugin }`；写入 D1 并重建运行时 |
| `POST /api/plugins/:id/disable` | admin + CSRF | 同上；禁用后该插件的工具不再可被模型/Guard 使用 |
| `POST /api/plugins/declarative` | admin + CSRF | Body `{ manifest }`；201 `{ plugin }`；严格 Manifest 校验，只允许 toolRef 别名；详见 [plugin-system.md](plugin-system.md) |

## 13. 后台管理 API（账号、分类标签、批量文章与站点设置）

这一组路由复用现有 D1 表；账号相关字段由 `0008_account_permissions_avatar.sql` 增加。写入均经过 `withApi` 的认证、CSRF 与限流，并按角色/附加权限授权。

### 账号

| 方法与路径 | 角色 | 请求/响应 | 说明 |
| --- | --- | --- | --- |
| `GET /api/admin/accounts` | admin | — → `{ accounts }` | 账号摘要按角色 `admin/editor/viewer`、创建时间、邮箱排序；字段 `id/email/name/role/avatarUrl/permissions/createdAt/updatedAt/lastLoginAt/githubLogin/githubBoundAt`，不含密码哈希/盐/GitHub `github_id` |
| `POST /api/admin/accounts` | admin + CSRF | `strict` `{ email, name, password, role, permissions?, avatarUrl? }` → 201 `{ account }` | `email` trim 3–254；`name` trim 1–80；`password` 10–200；`role` 为 `admin/editor/viewer`；`permissions` 仅允许 `agent:configure`；`avatarUrl` 为 null 或合法站内/http(s) 地址（≤500）。重复邮箱返回 409 `该邮箱已注册`；写 `user.create` 审计；限流 20/5 分钟 |
| `PATCH /api/admin/accounts/:id` | admin + CSRF | `strict` `{ name?, avatarUrl?, role?, permissions? }`（至少一个字段）→ `{ account }` | 账号不存在返回 404；写 `user.update` 审计；限流 60/分钟。角色改为 admin 时 `permissions` 归一化为 `[]`；不能将最后一名管理员降级（409 `至少需要保留一名管理员账号`）；`avatarUrl: null` 清空头像 |
| `DELETE /api/admin/accounts/:id/github` | admin + CSRF | 无 → `{ account }` | 解除目标账号的 GitHub 登录绑定（幂等，未绑定也返回当前账号摘要）；写 `auth.github.unbind` 审计（`byAdmin: true`）；限流 30/分钟 |

账号权限语义：

- 角色是权限边界：`admin` 隐式拥有全部后台与站点权限；`editor` 可编辑内容但不能发布/删除或修改站点配置；`viewer` 只读已发布内容。
- 附加权限当前仅 `agent:configure`（参与配置 Agent），只对非 admin 生效并可持久化；它授予 `/admin/skill` 与 `/api/admin/api-tokens*` 的访问资格，但不会扩大令牌作用域上限。
- 管理员可在账号页为账号改名、改头像、调整角色与附加权限，并可查看/解除账号的 GitHub 绑定（`DELETE /api/admin/accounts/:id/github`）；任何登录账号可在 `/admin/account`（`PATCH /api/auth/profile`）修改自己的显示名称与头像，或在个人资料中绑定/解绑本人 GitHub；角色/权限/邮箱不可自改。
- 头像显示统一使用首字母回退与 `no-referrer` 引用；图片文件通过既有 `/api/media` 上传（支持 PNG/JPEG/WebP/GIF/AVIF/SVG，≤10MB，SVG ≤5MB）。

### 分类与标签

| 方法与路径 | 角色 | 请求/响应 | 说明 |
| --- | --- | --- | --- |
| `GET /api/admin/categories` | 登录 | `{ categories }`：`id/name/slug/description/createdAt/postCount/translations`；`translations` 为 `{ en?: { name, description }, ja?: { name, description } }`（已有译文时出现） | 分类按名称排序；`postCount` 包含草稿与已发布文章 |
| `POST /api/admin/categories` | editor/admin + CSRF | Body `{ name, slug?, description?, translations? }` → 201 `{ category }` | Slug 留空时由名称生成；重复 slug 自动追加后缀；`translations` 仅允许 `en`/`ja`，每项 `{ name?, description? }`（名称 1–80，描述 ≤300 或 null），`null` 清除该语言译文 |
| `PATCH /api/admin/categories/:id` | editor/admin + CSRF | Body `{ name?, slug?, description?, translations? }` → `{ category }` | 至少一个字段；slug 留空字符串时按名称重新生成；`translations` 按语言/字段部分合并，`null` 或空名称清除 |
| `DELETE /api/admin/categories/:id` | admin + CSRF | 204 | 删除分类；关联文章保留，`posts.category_id` 置空；分类译文一并删除 |
| `GET /api/admin/tags` | 登录 | `{ tags }`：`id/name/slug/createdAt/postCount/translations`；`translations` 为 `{ en?: { name }, ja?: { name } }` | 按名称排序；`postCount` 包含草稿与已发布文章 |
| `POST /api/admin/tags` | editor/admin + CSRF | Body `{ name, slug?, translations? }` → 201 `{ tag }` | 与分类相同的 slug 生成规则；`translations` 仅允许 `en`/`ja` 的 `{ name }` |
| `PATCH /api/admin/tags/:id` | editor/admin + CSRF | Body `{ name?, slug?, translations? }` → `{ tag }` | 至少一个字段；`null` 或空白名称清除该语言译文 |
| `DELETE /api/admin/tags/:id` | admin + CSRF | 204 | 删除标签及 `post_tags` 关联；文章不受影响；标签译文一并删除 |

分类、标签变更会写审计日志（`taxonomy.category.*` / `taxonomy.tag.*`）。

### 批量文章

`POST /api/admin/posts/batch` 仅 admin；Body 为严格校验的 `{ action: "delete" | "publish", ids: string[] }`，单次最多 50 个 ID。

- `delete`：通过 Repository 删除文章、其修订 `post_revisions` 与 `post_tags` 关联，返回 `{ action: "delete", deleted, succeeded: [], failed: [] }`。没有单篇文章删除路由。
- `publish`：逐篇复用当前发布校验（文章必须存在、标题与 LiteXML 非空），返回 `{ action: "publish", succeeded, failed: [{ id, message }] }`。部分失败不会回滚已发布文章；成功项逐篇写 `post.publish` 审计，另写汇总 `post.batch_publish`。

### 站点设置

| 方法与路径 | 角色 | 请求/响应 | 说明 |
| --- | --- | --- | --- |
| `GET /api/admin/settings` | 登录 | `{ settings, siteNameSource }` | `settings` 包含 `siteName/description/authorName/multilingualEnabled/language/timezone/defaultTheme/backgroundTint/socialLinks/siteUrl/logoUrl/faviconUrl/authorAvatar/homeHeroImage/homeBackgroundImage/shareImage/homeHiddenModules/homeModuleLayout` 以及归一化后的 `localeSettings`（`en`/`ja` 各含 `siteName/description/homeBio/tagline/footerNote/navigation/focus`，未填写为空字符串或空数组）；`siteUrl` 来自 `SITE_URL`，只读；`siteNameSource` 为 `database/environment/default` |
| `PUT /api/admin/settings` | admin + CSRF | Body 为下列键的任意子集 → `{ settings }` | 严格 schema，不接受未知字段；至少更新一个字段；写 `site_settings` 并记录 `settings.update` 审计 |

允许更新的键：`siteName`、`description`、`homeBio`、`tagline`、`footerNote`、`logoUrl`、`faviconUrl`、`authorAvatar`、`homeHeroImage`、`homeBackgroundImage`、`shareImage`、`authorName`、`multilingualEnabled`（布尔，默认 `true`；`false` 关闭多语言输出与译文写入）、`defaultTheme`（`light/dark/system`）、`backgroundTint`（6 位十六进制颜色 `#rrggbb`，默认 `#2563eb`，服务端归一化为小写）、`language`、`timezone`、`socialLinks`、`navigation`、`focus`（最多 12 条 `{label,icon?,iconUrl?}`，`icon` 为内置图标名，`iconUrl` 为站内路径或 http(s) 图片地址）、`homeHiddenModules`（`profile/featured/latest/taxonomy` 的隐藏列表）、`homeModuleLayout`（上述四个默认首页组件的顺序与 `before/after` 槽位，每项 `{ id, position }`）、`localeSettings`（仅允许 `en`/`ja`，每个语言仅允许 `siteName`（≤80）、`description`（≤500）、`homeBio`（≤1000）、`tagline`（≤200）、`footerNote`（≤500）、`navigation`（≤20）、`focus`（≤12）；`navigation.href` 拒绝 `javascript:` 等危险协议），以及 `gitalk`。所有媒体/资源 URL 字段（`logoUrl`、`faviconUrl`、`authorAvatar`、`homeHeroImage`、`homeBackgroundImage`、`shareImage` 等）接受空字符串（清除）、站内路径（`/` 开头且非 `//`）或 `http(s)://` 地址，最长 2000 字符。`localeSettings` 按语言与已有数据合并，未提交的字段保留；空字符串表示继承内置语言默认值（`siteName` 空时继承全局站点名）；未保存 `navigation`/`focus` 的语言继承全局自定义列表（链接自动本地化），显式保存的空数组仍使用内置语言默认值。`site_settings` 中其他已有键不会被覆盖或删除。`language` 为兼容键（Gitalk 默认语言回退等），不决定公开站默认语言或路由；公开站默认原文语言固定为 `zh-CN`，Settings「写作与格式」不再提供该字段。

## 14. 典型客户端流程

### 管理员初始化

1. `POST /api/auth/bootstrap` `{ token: ADMIN_BOOTSTRAP_TOKEN, email, password }` → 201。
2. `POST /api/auth/login` → 保存 Cookie，内存保留 `csrfToken`。
3. 写作或配置 Provider 时，每个非 GET 请求带 `X-CSRF-Token`。

### 子账号与 Skill 令牌

1. admin 调用 `POST /api/admin/accounts` 创建子账号并分配角色与附加权限（例如 `editor` + `["agent:configure"]`）。
2. 子账号登录后可进入 `/admin/skill`，但只能签发/撤销/删除本账号的令牌；admin 可在 Skill 页面选择任意账号作为令牌所属账号。
3. 签发的令牌作用域不能超过所属账号角色上限；作用域省略时按旧客户端兼容默认 `posts:write` + `assets:write`，同样要满足角色上限（例如 viewer 默认会被拒绝）。
4. 角色或 `agent:configure` 变更在下一次请求立即生效：失去 `agent:configure` 后 Skill 页面重定向 `/admin`、令牌 API 返回 403；令牌按所属账号的实时角色接受 `adminOnly` / `editorOnly` 校验。

### AI 高风险操作

1. `POST /api/ai/chat`（无 approvalId）→ SSE `tool_start(update_site_config)` → `approval_required(approvalId)` → `agent_complete(status=awaiting_approval)`。
2. `POST /api/approvals/:id` `{decision:"approved"}`。
3. `POST /api/ai/chat` `{ conversationId, approvalId, message: "继续执行刚才的操作", ... }` → `tool_start` → `tool_result` → `agent_complete(status=completed)`。
4. 同一 `approvalId` 再次使用会得到 `APPROVAL_INVALID`。

### 生成草稿到文章

1. `POST /api/ai/generate/article` → SSE `generation_preview` + `agent_complete`；记录 `generationId`（或从 `/api/generations` 查看）。
2. `POST /api/generations/:id/apply` → 得到 `targetId` 的文章草稿。
3. 打开 `/admin/posts/:id/edit`，审阅/编辑后用 `PUT /api/posts/:id` 保存修订。
4. admin 调 `POST /api/posts/:id/publish` 发布；也可在对话中让 Agent 调用 `publish_post`，该工具为 high_risk，必须经过第 3 节的审批流程后才会切换 `published_revision_id`。

## 15. 限制与未实现的路由

- 没有公开注册、修改登录邮箱、密码重置或账号删除接口；账号管理只提供管理员创建/编辑子账号（角色、附加权限、显示名称、头像、解除 GitHub 绑定）与用户自助修改显示名称/头像及绑定/解绑 GitHub；GitHub OAuth 仅用于已绑定账号登录，不自动注册或自动绑定。
- 没有 `/api/queues`、任务队列或异步作业接口（Cloudflare Queues 未接入）。
- 生成草稿只支持 apply/discard，不支持再次应用；媒体删除/替换已提供（见第 6 节：`DELETE /api/media/:id` 默认受引用保护，`POST /api/media/:id/replace` 保持 ID/URL）。
- 管理 API 提供 `/api/admin/posts/batch`（最多 50 篇、仅 admin），但没有单篇删除/恢复接口。
- 评论表、评论 CRUD/审核接口和回复接口尚未提供；`/admin/comments` 页面现在展示 Gitalk 的启用状态、接入前置条件、评论仓库入口、一键 GitHub 绑定与模型 Key 入口，不提供站内评论审核列表。
- 多语言译文可人工复制（文章/页面 `POST .../translations`、分类/标签 `translations` 字段）或经 `POST .../translate` 使用全局 AI Core 生成目标语言草稿；文章发布后自动为缺失/过期 AI 译文创建后台任务，可用 `retranslate: true` 手动刷新，不提供批量手动翻译或自动发布、回写源语言；页面只支持缺失时手动 AI 翻译/复制（同样使用后台任务）。独立同语言文章/页面可通过 `translation-attach` 关联进当前翻译组。`site_settings.multilingualEnabled=false` 时公开站仅默认语言、自动翻译不排期、上述译文接口与非默认 locale 写入返回 `409 MULTILINGUAL_DISABLED`，已有译文保留。后台界面与 API 错误文案仍为中文。
- 所有时间按服务端 UTC ISO 字符串返回（任务记录中部分时间字段为毫秒时间戳，以类型定义为准）。

## 15. Gitalk OAuth 交换代理

`POST /api/comments/gitalk/token`（公开、无 Cookie CSRF、30 次/5 分钟/IP）：

```json
{ "code": "GitHub OAuth authorization code", "client_id": "optional (ignored)", "client_secret": "optional (ignored)" }
```

使用与评论区相同的 effective Gitalk 配置（后台 Settings 保存的 `clientID`/`clientSecret` 优先，`GITALK_CLIENT_ID`/`GITALK_CLIENT_SECRET` 兜底）向 GitHub 交换 access token，返回 GitHub 的 JSON；请求体里的 `client_id`/`client_secret` 一律忽略。未配置完整、缺少可用凭据或 Gitalk 被禁用时返回 503 `SERVICE_UNAVAILABLE`。该路由服务于文章页与 Studio/页面共用的可选 Gitalk 评论组件，详见 [Gitalk 接入文档](gitalk-comments.md)。

Gitalk 的配置与启停通过既有管理设置 API `GET/PUT /api/admin/settings` 的 `gitalk` 字段读写：读取时不会返回 `clientSecret`（只返回 `hasClientSecret`）；保存需要 admin + CSRF；`gitalk.enabled=false` 会隐藏所有评论入口（文章页、页面 `comments` 区块、首页模块），并禁用文章编辑器的评论区开关与 Studio 的添加操作。

文章元数据新增可选布尔字段 `commentsEnabled`（`PUT /api/posts/:id` 的 `metadata.commentsEnabled`）：缺省视为 `true`（兼容历史文章），显式 `false` 时公开文章页不渲染评论区/不加载 Gitalk，但不删除 GitHub issue 或已有评论。它只控制该文章修订；站点 Gitalk 未配置或未启用时即使为 `true` 也不会渲染。页面 Schema 新增 `comments` 区块（仅 `title`/`description`/通用布局字段，不包含任何 OAuth 或仓库凭据），每个页面最多一个，由服务端 Schema 校验；公开页面/首页在 Gitalk 未配置或未启用时完全不输出该区块。字段与后台界面见 [Gitalk 接入文档](gitalk-comments.md)。

## 16. Skill 与 Agent API（Bearer 令牌）

外部 Agent 通过带作用域的 Bearer 令牌调用 `/api/agent/*` 管理站点全部后台能力（文章、页面、媒体、分类/标签、站点设置、插件、Provider、概览）；文章/页面支持显式创建同组译文，以及把已存在的独立其他语言文档关联进当前翻译组（`translation-attach`）。旧的 Obsidian 导入接口 `/api/import/obsidian*` 继续保留兼容。

### 16.1 Skill 文件与后台入口

- 后台导航「站点 → Skill」指向 `/admin/skill`；旧 `/admin/import` 在具备权限时重定向到 `/admin/skill`（否则重定向 `/admin`）。管理员或拥有 `agent:configure` 附加权限的账号可访问；页面包含 Skill 复制/下载与三步导入引导（导入 Skill → 配置令牌 → 首次运行引导）、令牌创建（所属账号选择、预设/细粒度作用域/有效期）与已有令牌管理。admin 可查看/管理全部账号令牌，并可为其他账号签发；非 admin 子账号只能查看/签发/撤销/删除本账号令牌。
- 规范 Skill 源文件为 `src/skills/lumiaki/SKILL.md`；公开下载端点 `GET /skills/lumiaki` 以 `text/markdown; charset=utf-8` 返回同一文件（`Content-Disposition: attachment; filename="SKILL.md"`，`X-Content-Type-Options: nosniff`）。旧 `GET /skills/lumia-blog` 作为兼容下载别名继续返回同一文件。生产环境响应头为 `Cache-Control: no-cache, must-revalidate`，带内容 SHA-256 生成的 `ETag`（`"sha256-…"`；经 Cloudflare 压缩的 200 响应可能呈现为 `W/"sha256-…"` 弱校验器，条件请求同样支持）与 `X-Lumiaki-Skill-Version`；支持 `If-None-Match` 返回 `304`，因此 Agent 每次检查只产生一次条件请求，Skill 更新无需改 Agent 配置。本地开发服务器使用 `Cache-Control: no-store`，并在源码变更时自动整页刷新后台 Skill 页面。`npm run skill:link` 可将 `.claude/skills/lumiaki` 链接到规范目录实现本机 Skill 更新。
- Agent 热更新接口 `GET /api/agent/skill`（任意有效令牌）返回 `{ skill: { name, version, etag, size, downloadUrl, legacyDownloadUrl, manifestUrl } }`；同一 `skill` 对象也包含在 `GET /api/agent/me` 响应中。版本为 Skill 内容的 SHA-256，Agent 在加载时记录版本、每个新任务前（长任务至少每 5 分钟）检查版本，变化时按 `downloadUrl` 重新下载并替换指令；仅允许同源下载地址。Skill 文档的 §0.1 定义了该流程。
- Skill 文档含 `0. First Run — Onboarding & Import`：首次加载时验证环境变量与 `/api/agent/me`，读取 `/api/agent/pages/schema` 的 `templates`/`guidelines`，并让用户选择导入 Markdown、从模板创建规范文章页或维护现有站点；标准文章页规则（section 顺序、布局、LiteXML 与 callout/steps/faq 用法）、模板创建流程、显式译文复制与独立译文关联（含目标校验、冲突错误码和不得旁路）也写入 Skill。
- Skill 只描述公开 HTTP 契约，不包含任何密钥或站点私有配置。

### 16.2 鉴权与安全边界

- `Authorization: Bearer lumi_<prefix>_<secret>`；不读 Cookie，因此不校验 CSRF，也不依赖登录会话。
- 新签发令牌使用 `lumi_<12 位小写 hex prefix>_<64 位小写 hex secret>`，避免 `_` 与分隔符冲突；解析器同时兼容旧版 8 位 base64url prefix 以及 secret 中含 `_`/`-` 的已签发令牌。
- D1 `api_tokens` 只保存 `prefix`、SHA-256(secret) 与 scopes；明文只在签发响应返回一次。前缀不存在、哈希不匹配、已撤销、已过期或创建者已被删除统一返回 401 `UNAUTHORIZED`；撤销立即生效；`last_used_at` 按 60 秒节流更新。已撤销令牌可在后台永久删除，删除后记录不可恢复。
- 访问资格与操作权限由 `requireAgentConfigure` 校验：当前登录账号必须是 `admin` 或 `permissions` 含 `agent:configure`，否则 403 `此操作需要「参与配置 Agent」权限`。CSRF 与登录会话仍按普通后台 API 校验。
- 作用域与所属账号角色共同构成权限边界：
  - 签发时按令牌所属账号（`created_by`）的**当前角色**限制可授予作用域：admin 为全部 15 项；editor 仅 `content:read`、`posts:write`、`pages:write`、`assets:write`、`taxonomy:write`、`site:read`；viewer 仅 `content:read`、`site:read`；未知角色为空集。越界返回 403 `账号角色（…）不能授予作用域：…`。
  - 请求认证时加载所属账号的实时记录与实时角色，再做角色纵深校验：`adminOnly` 路由要求当前角色为 `admin`；写操作标记 `editorOnly`，拒绝当前 `viewer` 角色令牌（403 `只读账号令牌不能执行写操作`）；`viewer` 令牌读列表/详情时只能看到已发布内容，未发布返回 404。历史令牌不会因账号降级而自动扩权，角色提升也不会自动扩展令牌已授予的 scopes。
  - `agent:configure` 只决定能否配置 Skill/管理令牌，不改变 Agent API 的 scope 与角色校验；非 admin 只能管理 `created_by` 为本人的令牌（跨账号签发/撤销/删除返回 403）。
  - 未显式传 `scopes` 时按旧客户端兼容默认 `posts:write` + `assets:write`，去重后保存，并同样经过所属账号角色上限校验。
- Agent API 不返回任何密钥：Provider 仅暴露 `secretName` / `hasApiKey` / `credentialSource` / `storedCredentialStatus`，站点设置中 `gitalk.clientSecret` 永远为空（只返回 `hasClientSecret`）。`PUT /api/agent/settings` 拒绝非空 `gitalk.clientSecret`（403），空字符串会被剥离，需在后台设置页更新密钥。Agent API 不接受、不返回 Provider API Key，也不能读写 `provider_credentials` 的明文；后台加密保存入口仅对管理员登录会话开放。
- 所有 Agent 写操作写入审计（`metadata.tokenId`）；请求体采用严格 Zod 校验（未知字段拒绝）与固定 SQL 参数绑定。
- 限流为 KV best-effort 固定窗口：认证前按 IP 600 次/分钟；认证后按令牌默认 300 次/分钟（各路由可覆盖，见下表）；成功响应带 `X-RateLimit-Limit/Remaining/Reset`，超限返回 429 + `Retry-After`。
- 请求体大小：JSON ≤ 2MB；multipart ≤ 11MB。Markdown ≤ 1,000,000 字符；LiteXML ≤ 200,000 字符；`altText` ≤ 500 字符。
- 内容语义不变：POST/PUT 只写 Draft / draft revision，不自动发布，公开站仍只读已发布 revision；发布、删除、站点设置、插件、Provider 等操作需显式调用且受 `adminOnly` 保护。仅修改 slug 的 PUT 不生成新 draft revision。

### 16.3 作用域与预设

共 15 个作用域，定义在 `src/config/api-token-scopes.ts`：

| Scope | 说明 |
| --- | --- |
| `content:read` | 读取文章与修订、页面与修订、分类标签、媒体列表/详情、页面 schema 与内容概览 |
| `posts:write` | 创建/更新文章草稿（不发布、不覆盖已发布版本） |
| `posts:publish` | 发布文章或批量发布（需 admin 令牌） |
| `posts:delete` | 删除文章及全部修订（不可恢复，需 admin 令牌） |
| `pages:write` | 创建/更新页面草稿、修改页面 slug（不发布） |
| `pages:publish` | 发布页面草稿（需 admin 令牌） |
| `pages:delete` | 删除页面及其修订（不可恢复，需 admin 令牌） |
| `assets:write` | 上传 PNG/JPEG/WebP/GIF/AVIF、PDF 或 Markdown，修改 alt 文本 |
| `media:delete` | 删除媒体库记录与 R2 对象（不可恢复，需 admin 令牌） |
| `taxonomy:write` | 创建、更新分类与标签 |
| `taxonomy:delete` | 删除分类或标签及其关联（需 admin 令牌） |
| `site:read` | 读取站点设置（密钥脱敏）、插件状态与 Provider 元数据 |
| `site:write` | 更新非密钥站点设置（需 admin 令牌） |
| `plugins:manage` | 启停插件、注册声明式 Manifest（需 admin 令牌） |
| `providers:manage` | 新增/更新/启停 Provider（需 admin 令牌，只能写 `secretName`） |

预设：

- `creator`（内容创作）：`content:read`、`posts:write`、`assets:write`、`taxonomy:write`。
- `obsidian`（Obsidian 导入）：`posts:write`、`assets:write`（旧兼容接口所需最小权限）。
- `full`（完全控制）：全部 15 个作用域，仅交给可信 Agent。

### 16.4 令牌管理接口（admin 或具有 `agent:configure` 的账号 + CSRF）

| 路由 | 请求 | 响应 |
| --- | --- | --- |
| `GET /api/admin/api-tokens` | — | `{ tokens }`；admin 返回全部令牌，非 admin 仅返回 `createdBy` 为本账号的令牌。令牌字段 `id/name/prefix/scopes/lastUsedAt/expiresAt/revokedAt/createdAt/ownerId/ownerName/ownerEmail/ownerRole`（所属账号已删除时 `ownerName: "已删除账号"`、`ownerEmail: ""`、`ownerRole: null`）；不含哈希与明文 |
| `POST /api/admin/api-tokens` | `{ name, scopes?, expiresInDays?, ownerId? }`（`strict`；`name` trim 1–80；`expiresInDays` 1–3650；`scopes` 1–15 个合法值且不超过所属账号角色上限；`ownerId` 缺省为当前账号） | 201 `{ token }`；含明文 `token: "lumi_<prefix>_<secret>"`（仅此一次返回）与所属账号字段 `ownerId/ownerName/ownerEmail/ownerRole`；限流 20/5 分钟。admin 可指定任意已存在账号为 `ownerId`（不存在返回 404 `所选账号不存在`）；非 admin 指定其他账号返回 403 `子账号只能为本账号签发令牌`。签发作用域超出所属账号角色上限返回 403。写 `api_token.issue` 审计（metadata 含 `name/scopes/ownerId/ownerRole`） |
| `DELETE /api/admin/api-tokens/:id` | — | 撤销令牌，`{ ok: true }`；不存在或已撤销返回 404；非 admin 操作其他账号令牌返回 403 `只能管理本账号的令牌`；写 `api_token.revoke` 审计（metadata 含 `ownerId`） |
| `DELETE /api/admin/api-tokens/:id?permanent=1` | — | 永久删除**已撤销**令牌，`{ ok: true }`；未撤销返回 409 `请先撤销令牌，再删除`，不存在返回 404；非 admin 操作其他账号令牌返回 403；写 `api_token.delete` 审计（含名称、前缀与 `ownerId`，不含哈希/明文） |

`PATCH /api/auth/profile` 用于用户自助修改显示名称/头像（见第 3 节）；管理员修改任意账号资料、角色与附加权限使用第 13 节 `PATCH /api/admin/accounts/:id`。

### 16.5 Agent API 端点

所有路由由 `withAgentApi` 包装：Bearer 鉴权、scope 校验、角色校验、限流与统一错误响应。响应体沿用 `{ resource }` 约定。

**身份与概览**

| 方法与路径 | 权限 | 说明 |
| --- | --- | --- |
| `GET /api/agent/me` | 任意有效令牌 | 返回 `{ user, token, baseUrl, scopes, skill }`（已授予作用域的 label/description，以及 Skill 热更新清单 `{ name, version, etag, size, downloadUrl, legacyDownloadUrl, manifestUrl }`）；限流 120/分钟 |
| `GET /api/agent/skill` | 任意有效令牌 | 仅返回 `{ skill }` 热更新清单；`version`/`etag` 来自当前部署的 `SKILL.md` 内容哈希，用于判断是否需要重新下载 `/skills/lumiaki`；限流 120/分钟 |
| `GET /api/agent/overview?days=30` | `content:read` | 返回 `{ overview, multilingualEnabled }` 内容统计（文章/分类标签/媒体概览）与多语言开关状态；`days` 1–365 |

**文章**

| 方法与路径 | 权限 | 说明 |
| --- | --- | --- |
| `GET /api/agent/posts?q=&status=draft\|published&limit=50` | `content:read` | 返回 `{ posts }`；`limit` 1–100（带 `q` 时搜索最多 50）；viewer 仅见已发布 |
| `GET /api/agent/posts/:id` | `content:read` | 返回 `{ post: { ...post, taxonomy } }`；viewer 读未发布返回 404 |
| `GET /api/agent/posts/:id/revisions?limit=20` | `content:read` | 返回 `{ revisions }`，新的在前，`limit` 1–50 |
| `POST /api/agent/posts` | `posts:write`（非 viewer） | 创建草稿 + 首个 draft revision。请求体 `strict`：`title` 必填；可选 `slug`、`locale`（`zh-CN` 默认，`en`/`ja` 需多语言开启）、`markdown`/`litexml`/`lexicalState`（三选一）、`metadata`；无正文时创建空文档。多语言关闭时非默认 `locale` 返回 `409 MULTILINGUAL_DISABLED`。返回 201 `{ post, warnings }` |
| `PUT /api/agent/posts/:id` | `posts:write`（非 viewer）；`publishedAt` 另需 `posts:publish` + admin | 更新草稿/文章时间；字段至少一个：`title`、`slug`、`markdown`/`litexml`/`lexicalState`（三选一）、`metadata`、`publishedAt`。传入正文会替换当前草稿正文；slug 冲突自动追加 `-2`、`-3`。`publishedAt` 为带偏移的 ISO-8601 时间（归一化 UTC）或草稿传 `null`；仅修改发布时间时不创建内容 revision，未来时间会延迟公开展示，已发布文章不能清空（`400 POST_PUBLISHED_AT_REQUIRED`），审计 `post.update_publish_time`。返回 `{ post, warnings }` |
| `POST /api/agent/posts/:id/publish` | `posts:publish` + admin | 发布当前修订（标题与 LiteXML 正文不能为空）；返回 `{ post: { ...post, taxonomy } }` |
| `DELETE /api/agent/posts/:id` | `posts:delete` + admin | 删除文章及全部修订；返回 `{ deleted: true, id }` |
| `POST /api/agent/posts/batch` | 按 action 校验 `posts:publish` 或 `posts:delete` + admin | 请求体 `strict`：`{ action: "publish" \| "delete", ids: string[] }`（1–50 个，去重）。publish 返回 `{ action: "publish", requested, succeeded: string[], failed: Array<{ id, message }> }`；delete 返回 `{ action: "delete", requested, deleted }` |
| `POST /api/agent/posts/:id/translations` | `posts:write`（非 viewer） | 显式译文入口：请求体 `{ locale }`，复制文章当前已保存修订为同组**草稿**（slug 冲突追加 `-2`、`-3`；已存在则返回 `created: false`），不发布、不覆盖原文、不调用 AI；多语言关闭返回 `409 MULTILINGUAL_DISABLED`。返回 201/200 `{ post, created }`；限流 30/分钟 |
| `POST /api/agent/posts/:id/translation-attach` | `posts:write`（非 viewer） | 显式关联入口：请求体 `{ targetId }`，把已存在的独立其他语言文章并入当前文章的翻译组；目标必须是单成员翻译组、语言不同且当前组未占用该语言；只调整组归属，不改内容/slug/发布状态。返回 200 `{ post, attached, sourceId, translationGroupId }`（目标文章为 `post`，`attached: false` 表示已关联）。错误：`400 TRANSLATION_ATTACH_SELF/SAME_LOCALE`、`409 TRANSLATION_ATTACH_TARGET_LINKED/LOCALE_OCCUPIED/CONFLICT`、`409 MULTILINGUAL_DISABLED`；限流 30/分钟 |

`metadata` 字段沿用管理后台文章元数据：`excerpt`、`coverImage`、`coverAlt`、`featured`、`readingMinutes`、`category`（分类名/slug 字符串）、`tags`（标签名/slug 字符串数组）。Markdown 转换会自动剥离与标题一致的正文首个 H1，并返回 `warnings`（如缺失附件）。

**页面**

| 方法与路径 | 权限 | 说明 |
| --- | --- | --- |
| `GET /api/agent/pages?limit=100` | `content:read` | 返回 `{ pages }`（`limit` 1–200）；viewer 仅见已发布 |
| `GET /api/agent/pages/schema` | `content:read` | 返回 `{ schema, sections, example, templates, guidelines }`：页面 JSON Schema、全部 13 种 section 目录（含结构化区块、媒体区块、列表字段限制与布局字段）、可提交示例、页面模板列表（`article`/`guide`/`about`）与规范文章页面设计准则 |
| `GET /api/agent/pages/:id` | `content:read` | 返回 `{ page }`；viewer 读未发布返回 404 |
| `GET /api/agent/pages/:id/revisions?limit=20` | `content:read` | 返回 `{ revisions }`，`limit` 1–50 |
| `POST /api/agent/pages` | `pages:write`（非 viewer） | 请求体 `strict`：`title` 必填，可选 `slug`、`locale`、`schema` 或 `template`（`article`/`guide`/`about`，与 `schema` 互斥；均省略时创建默认空 richText 页面）；模板生成对应语言占位草稿；richText 校验 `litexml`，结构化区块/列表校验字段限制、安全 URL 与布局字段。返回 201 `{ page }` |
| `PUT /api/agent/pages/:id` | `pages:write`（非 viewer） | 请求体至少一个：`title`、`slug`、`schema`；仅修改 slug 不生成新页面版本。返回 `{ page }` |
| `POST /api/agent/pages/:id/publish` | `pages:publish` + admin | 发布页面草稿；返回 `{ page }` |
| `DELETE /api/agent/pages/:id` | `pages:delete` + admin | 删除页面及其修订；返回 `{ deleted: true, id }` |
| `POST /api/agent/pages/:id/translations` | `pages:write`（非 viewer） | 显式译文入口：请求体 `{ locale }`，复制页面当前已保存 Schema 为同组**草稿**（已存在则返回 `created: false`），不发布、不覆盖原文；多语言关闭返回 `409 MULTILINGUAL_DISABLED`。返回 201/200 `{ page, created }`；限流 30/分钟 |
| `POST /api/agent/pages/:id/translation-attach` | `pages:write`（非 viewer） | 显式关联入口：请求体 `{ targetId }`，把已存在的独立其他语言页面并入当前页面的翻译组；约束与文章关联一致，只调整组归属，不改 schema/slug/发布状态。返回 200 `{ page, attached, sourceId, translationGroupId }`；错误码同上；限流 30/分钟 |

首页模块保存在保留 slug 为 `home-modules` 的页面中，可通过同一组页面 Agent API 读取/修改草稿并发布；支持的首页区块为 `richText`、`callout`、`steps`、`faq`、`chart`、`featureGrid`、`bookList`、`friendLinks`、`cardList`、`mediaGallery`、`mediaShowcase`（`hero` / `cta` 仅用于独立页面），`visible: false` 的区块在公开首页跳过。`GET /api/agent/pages/schema` 的 section 目录同样覆盖首页模块字段。

**媒体**

| 方法与路径 | 权限 | 说明 |
| --- | --- | --- |
| `GET /api/agent/media?q=&kind=&category=&tag=&limit=30` | `content:read` | 返回 `{ media, total }`；`kind` 为 `image|video|audio|document`，`limit` 1–50（默认 30）；每项带 `usageCount`；限流 120/分钟 |
| `GET /api/agent/media/:id` | `content:read` | 返回 `{ media }`，含 `usageCount` 与 `references` |
| `POST /api/agent/media` | `assets:write`（非 viewer） | `multipart/form-data`：`file`（必填）+ 可选 `thumbnail`、`altText?`（≤500）、`description?`（≤2000）、`category?`（≤40）、`tags?`（≤12 项 × ≤24）、`width?`、`height?`。类型/大小/内容签名校验与去重规则同 `/api/media`（图片含净化后的 SVG、视频、音频、PDF、Markdown；图片 10MB/SVG 5MB/视频 50MB/音频 30MB/文档 10MB，缩略图 2MB）；相同内容返回已有记录与 `deduplicated: true`；返回 201 `{ media, deduplicated }`；限流 30/5 分钟 |
| `PATCH /api/agent/media/:id` | `assets:write`（非 viewer） | `strict`：`{ filename?, altText?, description?, category?, tags? }`（至少一项；`altText`/`description` 可为 `null`，空白归一为 `null`）。返回 `{ media }`；仅更新 altText 时审计 `media.update_alt_text`，否则 `media.update`；限流 60/分钟 |
| `DELETE /api/agent/media/:id` | `media:delete` + admin | 可选 `?force=true|1`。默认由 `MediaReferenceService` 检查引用，仍被引用时返回 409 `MEDIA_IN_USE`（`details.references` 列出引用位置）；仅 `force=true` 跳过保护。删除先删 D1 记录（内容端点立即 404）再 best-effort 删 R2 对象；返回 `{ deleted: true, id }`；审计 `media.delete`；限流 30/分钟 |

**分类与标签**

| 方法与路径 | 权限 | 说明 |
| --- | --- | --- |
| `GET /api/agent/taxonomy` | `content:read` | 一次返回 `{ categories, tags }` |
| `GET /api/agent/categories` / `GET /api/agent/tags` | `content:read` | 返回 `{ categories }` / `{ tags }` |
| `POST /api/agent/categories` | `taxonomy:write`（非 viewer） | `strict`：`{ name, slug?, description? }`；返回 201 `{ category }` |
| `PATCH /api/agent/categories/:id` | `taxonomy:write`（非 viewer） | 至少一个：`name`、`slug`、`description`；返回 `{ category }` |
| `DELETE /api/agent/categories/:id` | `taxonomy:delete` + admin | 返回 `{ deleted: true, id }` |
| `POST /api/agent/tags` | `taxonomy:write`（非 viewer） | `strict`：`{ name, slug? }`；返回 201 `{ tag }` |
| `PATCH /api/agent/tags/:id` | `taxonomy:write`（非 viewer） | 至少一个：`name`、`slug`；返回 `{ tag }` |
| `DELETE /api/agent/tags/:id` | `taxonomy:delete` + admin | 返回 `{ deleted: true, id }` |

**站点设置、插件与 Provider**

| 方法与路径 | 权限 | 说明 |
| --- | --- | --- |
| `GET /api/agent/settings` | `site:read` | 返回 `{ settings, siteNameSource }`；`siteNameSource` 为 `database` \| `environment` \| `default`；`gitalk.clientSecret` 永远为空并带 `hasClientSecret` |
| `PUT /api/agent/settings` | `site:write` + admin | 部分更新（含 `multilingualEnabled` 等 `siteSettingsUpdateSchema` 字段），未知字段拒绝；拒绝非空 `gitalk.clientSecret`；返回 `{ settings }`；限流 30/分钟 |
| `GET /api/agent/plugins` / `GET /api/agent/plugins/:id` | `site:read` | 返回 `{ plugins }` / `{ plugin }` |
| `POST /api/agent/plugins/:id/enable` / `disable` | `plugins:manage` + admin | 返回 `{ plugin }` |
| `POST /api/agent/plugins/declarative` | `plugins:manage` + admin | 请求体 `strict`：`{ manifest }`，只能 `toolRef` 到可信内置工具；返回 201 `{ plugin }`；限流 30/5 分钟 |
| `GET /api/agent/providers` | `site:read` + admin | 单次查询返回 `{ providers, models }`（只含 `secretName`/`hasApiKey`，不含密钥） |
| `POST /api/agent/providers` | `providers:manage` + admin | `strict` 请求体执行 `providerUpsertSchema` 校验并验证 Base URL（拒绝内网/HTTP/凭据，除非显式本地开发标志）；返回 `{ provider }`；限流 30/5 分钟 |
| `PATCH /api/agent/providers/:id` | `providers:manage` + admin | `strict`：`{ enabled: boolean }`；内置 Provider 需先经 POST 保存自定义配置；返回 `{ provider }` |

### 16.6 旧版 Obsidian 导入接口（兼容保留）

旧客户端仍可使用 `/admin/skill` 创建的 `obsidian` 预设令牌（`posts:write` + `assets:write`）。

**先传附件**：`POST /api/import/obsidian/assets`（`assets:write`，`multipart/form-data`），字段 `file`、`path`（vault 内相对路径，不能包含 `..`）。201 `{ path, mediaId, url, filename, size }`。类型与大小限制沿用 `MediaService` 统一上传校验（图片含净化 SVG、视频、音频、PDF、Markdown；图片 10MB / SVG 5MB / 视频 50MB / 音频 30MB / 文档 10MB，并校验内容签名）；限流 120/分钟/IP。

**再推正文**：`POST /api/import/obsidian`（`posts:write`，`application/json`）：

```json
{
  "vault": "my-vault",
  "path": "posts/hello.md",
  "markdown": "---\ntitle: Hello\ntags: [a]\n---\n# Hello\n\n![[images/a.png]]",
  "assets": { "images/a.png": "/api/media/<id>/content" },
  "mtime": "2026-12-29T10:00:00Z",
  "title": "可选，覆盖 frontmatter 标题",
  "slug": "可选",
  "category": "可选",
  "tags": ["可选"]
}
```

- 201 `{ action: "created", post, warnings }`：创建 Draft + 首个 draft revision，并写入 `content_imports` 映射（`source=obsidian`，`external_id=<vault>/<path>`）。
- 200 `{ action: "skipped", reason: "unchanged" | "already_imported", post, warnings }`：同一路径内容未变时幂等返回；已导入但内容有变化时**不覆盖**，返回 `already_imported` 警告（当前版本只创建草稿）。
- 413 `PAYLOAD_TOO_LARGE`：请求体超过 2MB，或 Markdown 超过 1,000,000 字符（Markdown 转换是纯 CPU 工作，Workers CPU 预算比 Node 紧）；400 `VALIDATION_ERROR`：参数不合法；限流 60/分钟/IP。

### 转换规则

Markdown 解析交给 `@lexical/markdown`，再经 `HaklexDocumentCodec` 生成 LiteXML 与 Markdown 三格式，不另写解析器。Obsidian 专有语法：

- `![[img.png]]` → 图片节点（需 `assets` 提供媒体 URL；缺失时降级为 `[附件缺失: img.png]` 并返回 `image_missing` 警告）
- `[[note|别名]]` → 别名纯文本
- `> [!note]` callout → 普通引用（`callout_downgraded`）
- `%%注释%%` → 删除；`==高亮==` → 粗体
- 围栏代码块内部不做任何改写
- 正文首个 H1 与解析出的标题一致时会被移除，避免渲染出重复标题

frontmatter 只解析标量、内联数组与 `- item` 列表；`title`/`slug`/`tags`/`category`/`description`/`cover` 会映射到文章标题、slug 与 metadata。
