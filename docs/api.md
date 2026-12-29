# Lumia Blog HTTP API

Base URL：本地 `http://localhost:4321`，生产为 `SITE_URL`。所有 `/api/*` 路由（除公开博客接口外）由 `src/server/http/api.ts` 的 `withApi` 包装。

## 1. 通用约定

### 认证与 CSRF

- 登录成功后设置 Cookie：`lumia_session=<token>`；`HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`，HTTPS 时自动加 `Secure`。D1 `sessions` 只保存 token 哈希。
- 登录响应与 `GET /api/auth/me`（已登录时）返回 `csrfToken`。所有**需要认证的写请求**（非 GET/HEAD/OPTIONS）必须带 `X-CSRF-Token`；`withApi` 默认开启 CSRF 校验（显式 `csrf:false` 的只读路由除外）。
- 写请求若有 `Origin`，必须与请求站点同协议同主机，否则 403 `CSRF_FAILED`。
- 角色：`admin` / `editor` / `viewer`。viewer 只能读已发布的管理内容，且不能使用写模式 AI；发布文章/页面、Provider、插件启停、声明式注册仅 admin。
- 认证路由不使用 Cookie CSRF：bootstrap、login、`POST /api/auth/logout` 需要 Cookie（如果已登录）和 CSRF；`me` 为 optional。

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
- `GET /api/media?limit=30&q=`
- 其它列表默认限制 50/100，详见各路由。

## 2. 公开博客 API（匿名）

这些路由位于 `src/pages/api/blog/`，由公开站服务直接读取 `published_revision_id`，不接受管理写入。

| 方法与路径 | 参数 | 响应 |
| --- | --- | --- |
| `GET /api/blog/posts` | `page`（默认 1）、`pageSize`（默认 9，1–50）、`category`（slug）、`tag`（slug）、`q`、`sort=newest|oldest` | `PostListResult`：`items/total/page/pageSize/totalPages` |
| `GET /api/blog/posts/:slug` | — | `{ article }`；仅已发布文章，否则 404 |
| `GET /api/blog/search` | `q` | `{ query, terms, total, items }`；空查询返回空结果；最多 30 条 |
| `GET /api/blog/categories` | — | `{ items }`（分类及已发布文章数量） |
| `GET /api/blog/tags` | — | `{ items }`（标签及已发布文章数量） |
| `GET /api/version` | — | `{ name, version, tag, releaseUrl, repositoryUrl }`（当前应用版本与对应 GitHub Release） |

公开响应带自己的缓存头并遵循统一错误外壳；具体字段以 `src/lib/content/types.ts` 的 `PostListResult`/`ArticleDetail` 为准（`slug/title/summary/excerpt/tags/category/publishedAt/readingMinutes/featured` 等）。

## 3. 认证

| 方法与路径 | 认证/角色 | 请求体 | 响应/说明 |
| --- | --- | --- | --- |
| `POST /api/auth/bootstrap` | 匿名；仅当尚无用户 | `{ token, email, name?, password }`（password 至少 10） | 201 `{ user }`；`token` 必须匹配 `ADMIN_BOOTSTRAP_TOKEN`；已有用户返回 409。限流 10/小时/IP |
| `POST /api/auth/login` | 匿名 | `{ email, password }` | 200 `{ user, csrfToken, expiresAt }` + `Set-Cookie`。限流 20/5 分钟/IP |
| `POST /api/auth/logout` | 已登录 | 无 | 204 + 清除 Cookie；与其他认证写路由一样需要 `X-CSRF-Token` 与同源校验 |
| `GET /api/auth/me` | 可选 | — | `{ authenticated, user: null|User, csrfToken: null|string }` |

bootstrap 成功后**不会自动登录**；需调用 login。账号由首位管理员创建后，后续用户创建接口当前未提供（见限制）。

## 4. 文章

对象 `Post` 包含：`id/title/slug/status(draft|published)/lexicalState/litexml/markdown/metadata/version/updatedAt/publishedAt?/hasUnpublishedChanges/currentRevisionId/publishedRevisionId/taxonomy?`。`metadata` 允许字段：`excerpt`、`coverImage`、`coverAlt`、`featured`、`readingMinutes`、`category`（名称或 null）、`tags`（字符串数组）、`generationId`、`aiGenerated`（后两项用于生成草稿）。

| 方法与路径 | 角色 | 请求 | 响应/语义 |
| --- | --- | --- | --- |
| `GET /api/posts` | 任意登录；viewer 只见已发布 | `q?`, `status?`, `limit?`（1–200，默认 100） | `{ posts }` |
| `POST /api/posts` | editor/admin | `{ title, slug?, lexicalState? | litexml?, metadata? }`，schema `strict` | 201 `{ post }`；创建文章 + 首个 draft revision；两者至少一个可空文档即可，内容可后补 |
| `GET /api/posts/:id` | 登录；viewer 不可见非发布文章 | — | `{ post }` 最新草稿修订（含当前/已发布 revision 标识与 taxonomy） |
| `PUT /api/posts/:id` | editor/admin | `{ title?, lexicalState? | litexml?, metadata? }`（至少一项），`strict` | 200 `{ post }`；总是保存新的 **draft** 修订，`current_revision_id` 更新，不自动发布；已发布文章保留 `published_revision_id` |
| `POST /api/posts/:id/publish` | admin | 无 | 200 `{ post }`；把最新修订设为 `published_revision_id`，要求标题和 LiteXML 非空；公开站立即读新发布修订。限流 30/分钟 |
| `GET /api/posts/:id/revisions` | 登录；viewer 不可见非发布文章 | — | `{ revisions }`（版本列表/元数据，仓库读取；不返回全文的裁剪语义由 repository 决定） |

写入使用 `title` 1–200 字符、LiteXML ≤200,000 字符；`lexicalState` 与 `litexml` 同时出现时由服务端文档输入规范化。所有写操作记录 `audit_logs`。

## 5. 页面（Schema 驱动）

`Page` 包含 `id/title/slug/status/schema/version/...`；`schema` 结构：

```json
{
  "version": 1,
  "title": "页面标题",
  "sections": [
    { "type": "hero", "title": "...", "subtitle": "..." },
    { "type": "richText", "title": "...", "litexml": "<doc>...</doc>" },
    { "type": "featureGrid", "title": "...", "items": [{ "title": "...", "description": "..." }] },
    { "type": "cta", "title": "...", "label": "...", "href": "/..." }
  ]
}
```

确切字段由 `pageSchemaDocumentSchema`（`src/ai/generators/schema-generator.ts`）决定：四个 section 联合类型，链接仅站内路径/锚点/http(s)，`richText` 的 LiteXML 服务端校验。请以该 Zod schema 为准。

| 方法与路径 | 角色 | 请求 | 响应/语义 |
| --- | --- | --- | --- |
| `GET /api/pages` | 登录；viewer 只见已发布 | — | `{ pages }`（最多 100） |
| `POST /api/pages` | editor/admin | `{ title, schema? }` | 201 `{ page }`；缺省 schema 为单个空 richText 区块；创建 draft revision |
| `GET /api/pages/:id` | 登录；viewer 不可见非发布页面 | — | `{ page }` |
| `PUT /api/pages/:id` | editor/admin | `{ title?, schema? }`（至少一项） | 200 `{ page }`；保存新 draft revision，不发布 |
| `POST /api/pages/:id/publish` | admin | 无 | 200 `{ page }`；发布最新修订；限流 30/分钟 |

页面 slug 由 `PageService` 生成/分配并保证唯一；公开访问 `/pages/:slug`。

## 6. 媒体

| 方法与路径 | 角色 | 请求 | 响应/说明 |
| --- | --- | --- | --- |
| `GET /api/media` | 登录 | `q?`, `limit?`（默认 30，1–50） | `{ media }`，按文件名/alt 等搜索元数据 |
| `POST /api/media` | editor/admin | `multipart/form-data`，字段 `file`、可选 `altText` | 201 `{ media }`；保存到 R2 `MEDIA`，D1 `media` 元数据；返回 `/api/media/:id/content` URL；限流 30/5 分钟 |
| `GET /api/media/:id/content` | 匿名 | — | 二进制流，带 `Content-Type`/`ETag`/`Cache-Control: public, max-age=31536000, immutable`/`nosniff`；不存在 404 |

允许的 MIME：`image/png`、`image/jpeg`、`image/webp`、`image/gif`、`image/avif`、`application/pdf`；最大 10MB；**拒绝 SVG**（避免脚本）。文件名仅用于生成安全扩展名，对象 key 由服务端 UUID 构造。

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
  "approvalId": "可选，必须与原 conversationId 一起使用"
}
```

- `message` 0–60,000 字符；仅当 `attachments` 非空时允许空消息。附件引用必须是已存在的 `/api/media` 记录，服务端重新读取文件名、MIME、大小与 URL 并写入消息，不信任客户端提供的 URL。`mode` 默认 `auto`；`permission` 默认非 viewer=write，viewer=read。
- 未带 `conversationId` 时新建会话，标题取消息前 60 字符（纯附件消息标题为「附件对话」）。带 id 时必须是当前用户会话。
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

登录。返回可用 Provider 的模型列表与可用性原因（缺 Secret、禁用、能力不满足等）；**不返回任何 API Key**。

### `POST /api/ai/generate/article`

登录 + CSRF；Body（`strict`）：`{ topic(2–300), instructions?, tone?, targetWords?(150–8000), providerId?, modelId? }`。

响应为 SSE：`generation_preview`（kind/article、draftId、title、document/litexml、warnings、usage）→ `agent_complete`，或 `agent_error`。生成结果保存在 `generations`（kind=article, status=draft），**不自动创建/发布文章**。

### `POST /api/ai/generate/page`

登录 + CSRF；Body：`{ title(1–160), brief(5–4000), sections?(hero|richText|featureGrid|cta 的数组，最多 12), providerId?, modelId? }`。

响应为 SSE `generation_preview`（页面 schema）→ `agent_complete`；保存 `generations`（kind=page, draft），**不自动创建/发布页面**。

### 生成草稿

| 方法与路径 | 角色 | 说明 |
| --- | --- | --- |
| `GET /api/generations` | 登录 | 当前用户的生成草稿（最多 50） |
| `POST /api/generations/:id/apply` | editor/admin，且为创建者或 admin | 把 draft 应用为**草稿**文章/页面；响应 `{ generation, targetType: "post"|"page", targetId }`；非 draft 返回 409；二次应用被拒 |
| `POST /api/generations/:id/discard` | 同上 | 把 draft 标为 discarded；返回 `{ generation }`；非 draft 409 |

## 8. 超时/预算、供应商和模型

| 方法与路径 | 认证/角色 | 请求/响应 |
| --- | --- | --- |
| `GET /api/ai/providers` | admin | `{ providers }` 含 `id/name/kind/baseUrl/secretName/enabled/builtin/models/hasApiKey` 等**非密钥**信息；`hasApiKey` 表示 env 中 Secret 是否非空 |
| `POST /api/ai/providers` | admin + CSRF | upsert Provider（`id/name/kind/baseUrl/secretName/enabled/models`；每个 model 有 `id/label/contextWindow/maxOutputTokens/defaultTemperature/capabilities{streaming,tools,vision}/enabled`）。返回 `{ provider }`，不含密钥 |

Provider URL 规则（`normalizeBaseUrl`/`validateProviderBaseUrl`）：

- 生产要求 HTTPS；
- 拒绝 localhost、`.local/.internal`、内网/回环/链路本地/保留 IPv4 等 SSRF 风险地址；
- 仅当 Worker env `ALLOW_INSECURE_PROVIDER_URLS=true`（只用于本地开发）才允许 `http://127.0.0.1` 等本地地址。
- `secretName` 必须是 Worker Secret 名风格 `^[A-Z][A-Z0-9_]*$`；密钥值从 env 读取，不写 D1。

内置 Provider 预设（OpenAI/DeepSeek/Kimi/Qwen/GLM）及其 Secret 名称见 [ai-core.md](ai-core.md#5-provider--model-gateway) 和 `src/ai/providers/provider-registry.ts`。`POST /api/ai/providers` 的 upsert 可覆盖/创建自定义 `openai-compatible` Provider。

## 9. 审批

| 方法与路径 | 角色 | 请求 | 说明 |
| --- | --- | --- | --- |
| `GET /api/approvals?status=` | 登录 | `status=pending|approved|rejected|expired`（默认 pending） | `{ approvals }`，只返回当前用户自己的审批；admin 也不能通过该列表接口查看他人的审批 |
| `POST /api/approvals/:id` | 登录 + CSRF；申请人本人或 admin | `{ decision: "approved" | "rejected" }`，strict | 200 `{ approval }`；仅 pending 可决定，重复决定/已过期返回 403/404；TTL 30 分钟；审计 |

审批消费发生在 `update_site_config`、`publish_post`、`publish_page`、`delete_post` 等高风险工具真正执行成功后（`approvals.used_at`），不是批准动作本身。批准后需要再发起 `/api/ai/chat` 并携带原 `conversationId` + `approvalId`。

## 10. 对话

| 方法与路径 | 认证 | 说明 |
| --- | --- | --- |
| `GET /api/conversations` | 登录 | 当前用户最近 100 个会话 `{ conversations }`；可选 `?q=` 按标题搜索（≤100 字符，SQL LIKE 转义） |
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
| `GET /api/plugins` | 登录 | `{ plugins }`：id/name/version/description/builtin/enabled/permissions/toolNames 等 |
| `POST /api/plugins/:id/enable` | admin + CSRF | `{ plugin }`；写入 D1 并重建运行时 |
| `POST /api/plugins/:id/disable` | admin + CSRF | 同上；禁用后该插件的工具不再可被模型/Guard 使用 |
| `POST /api/plugins/declarative` | admin + CSRF | Body `{ manifest }`；201 `{ plugin }`；严格 Manifest 校验，只允许 toolRef 别名；详见 [plugin-system.md](plugin-system.md) |

## 13. 后台管理 API（分类、标签、批量文章与站点设置）

这一组路由复用现有 D1 表，不新增 migration；写入均经过 `withApi` 的认证、CSRF 与限流，并按角色授权。

### 分类与标签

| 方法与路径 | 角色 | 请求/响应 | 说明 |
| --- | --- | --- | --- |
| `GET /api/admin/categories` | 登录 | `{ categories }`：`id/name/slug/description/createdAt/postCount` | 分类按名称排序；`postCount` 包含草稿与已发布文章 |
| `POST /api/admin/categories` | editor/admin + CSRF | Body `{ name, slug?, description? }` → 201 `{ category }` | Slug 留空时由名称生成；重复 slug 自动追加后缀 |
| `PATCH /api/admin/categories/:id` | editor/admin + CSRF | Body `{ name?, slug?, description? }` → `{ category }` | 至少一个字段；slug 留空字符串时按名称重新生成 |
| `DELETE /api/admin/categories/:id` | admin + CSRF | 204 | 删除分类；关联文章保留，`posts.category_id` 置空 |
| `GET /api/admin/tags` | 登录 | `{ tags }`：`id/name/slug/createdAt/postCount` | 按名称排序；`postCount` 包含草稿与已发布文章 |
| `POST /api/admin/tags` | editor/admin + CSRF | Body `{ name, slug? }` → 201 `{ tag }` | 与分类相同的 slug 生成规则 |
| `PATCH /api/admin/tags/:id` | editor/admin + CSRF | Body `{ name?, slug? }` → `{ tag }` | 至少一个字段 |
| `DELETE /api/admin/tags/:id` | admin + CSRF | 204 | 删除标签及 `post_tags` 关联；文章不受影响 |

分类、标签变更会写审计日志（`taxonomy.category.*` / `taxonomy.tag.*`）。

### 批量文章

`POST /api/admin/posts/batch` 仅 admin；Body 为严格校验的 `{ action: "delete" | "publish", ids: string[] }`，单次最多 50 个 ID。

- `delete`：通过 Repository 删除文章、其修订 `post_revisions` 与 `post_tags` 关联，返回 `{ action: "delete", deleted, succeeded: [], failed: [] }`。没有单篇文章删除路由。
- `publish`：逐篇复用当前发布校验（文章必须存在、标题与 LiteXML 非空），返回 `{ action: "publish", succeeded, failed: [{ id, message }] }`。部分失败不会回滚已发布文章；成功项逐篇写 `post.publish` 审计，另写汇总 `post.batch_publish`。

### 站点设置

| 方法与路径 | 角色 | 请求/响应 | 说明 |
| --- | --- | --- | --- |
| `GET /api/admin/settings` | 登录 | `{ settings, siteNameSource }` | `settings` 包含 `siteName/description/authorName/language/timezone/defaultTheme/socialLinks/siteUrl`；`siteUrl` 来自 `SITE_URL`，只读；`siteNameSource` 为 `database/environment/default` |
| `PUT /api/admin/settings` | admin + CSRF | Body 为下列键的任意子集 → `{ settings }` | 严格 schema，不接受未知字段；至少更新一个字段；写 `site_settings` 并记录 `settings.update` 审计 |

允许更新的键：`siteName`、`description`、`authorName`、`defaultTheme`（`light/dark/system`）、`language`、`timezone`、`socialLinks`（最多 12 条 `{label,url}`，URL 必须使用 http/https）。`site_settings` 中其他已有键不会被覆盖或删除。当前这些值用于站点身份、AI 上下文与支持站点配置的功能；公开前台的姓名/描述/社交链接仍主要读取 `src/config/site.ts` 的公开配置。

## 14. 典型客户端流程

### 管理员初始化

1. `POST /api/auth/bootstrap` `{ token: ADMIN_BOOTSTRAP_TOKEN, email, password }` → 201。
2. `POST /api/auth/login` → 保存 Cookie，内存保留 `csrfToken`。
3. 写作或配置 Provider 时，每个非 GET 请求带 `X-CSRF-Token`。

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

- 没有公开注册、用户管理 CRUD、密码重置/OAuth 路由。
- 没有 `/api/queues`、任务队列或异步作业接口（Cloudflare Queues 未接入）。
- 媒体删除/替换接口未提供；生成草稿只支持 apply/discard，不支持再次应用。
- 管理 API 提供 `/api/admin/posts/batch`（最多 50 篇、仅 admin），但没有单篇删除/恢复接口。
- 评论表、评论 CRUD/审核接口和回复接口尚未提供；后台 Comments 页面目前只提供分类标签与真实空状态。
- 所有时间按服务端 UTC ISO 字符串返回（任务记录中部分时间字段为毫秒时间戳，以类型定义为准）。

## 15. Gitalk OAuth 交换代理

`POST /api/comments/gitalk/token`（公开、无 Cookie CSRF、30 次/5 分钟/IP）：

```json
{ "code": "GitHub OAuth authorization code", "client_id": "optional (ignored)", "client_secret": "optional (ignored)" }
```

使用 Worker env 的 `GITALK_CLIENT_ID`/`GITALK_CLIENT_SECRET` 向 GitHub 交换 access token，返回 GitHub 的 JSON；未配置 Gitalk 时返回 503 `SERVICE_UNAVAILABLE`。该路由只服务于文章页可选的 Gitalk 评论组件，详见 [Gitalk 接入文档](gitalk-comments.md)。

Gitalk 的配置与启停通过既有管理设置 API `GET/PUT /api/admin/settings` 的 `gitalk` 字段读写：读取时不会返回 `clientSecret`（只返回 `hasClientSecret`）；保存需要 admin + CSRF；`gitalk.enabled=false` 会隐藏文章页评论区。字段与后台界面见 [Gitalk 接入文档](gitalk-comments.md)。
