# Lumia Blog 系统架构

本文说明 Lumia Blog 在生产 Worker 中的模块边界、数据流和安全不变量。快速开始见 [README.md](README.md)，各子系统细节见 `docs/`。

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
 (Haklex editor,    │  Middleware: requestId → session auth → security    │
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

公开站与后台共用同一个 Astro 应用与 Worker。Astro Cloudflare adapter 14.11 使用 `wrangler.jsonc` 和 `@astrojs/cloudflare/entrypoints/server` 入口。

## 3. 模块边界

### 3.1 `src/ai/**`（AI Core）

AI Core 是纯服务端 TypeScript 模块，**不持有 D1 handle、不导入 React/编辑器组件**。它通过显式端口向外交互：

- `ModelGateway`：模型解析和调用。
- `ToolRegistry` / `PluginRegistry` / `ToolExecutor` / `ToolGuard`。
- `ToolServices`（`src/ai/types/tool.ts`）：业务能力的窄接口，由 `src/server/services` 实现。
- `RunPersistencePort` / `ApprovalPort` / `DocumentCodecPort`。

`src/ai/types/*` 定义所有协议；避免循环依赖和隐式 `any`。

### 3.2 `src/modules/editor/**`（编辑器适配层）

- 浏览器岛：Haklex `RichEditor`、工具栏插件、AI Agent Extension、Diff Review。
- 服务端文档适配器：`document-adapter.ts`（LiteXML ↔ Lexical ↔ Markdown）。
- `editor-document-service.ts`、`editor-revision-service.ts`、`editor-ai-service.ts`：浏览器调 API 的统一入口，不直接访问 D1。

### 3.3 `src/server/**`（应用层）

- `db/*`：Repository，固定 SQL、Prepared Statement。
- `services/*`：Auth、Content、Page、Media、SiteConfig、Provider、Plugin、Generation、Approval、RunPersistence、Editor proxy 等。
- `http/*`：统一 API 包装、错误信封、CSRF、Cookie、限流。
- `validation/*`：请求 Zod Schema。
- `blog/*`：公开站只读查询模型（只读 published revision）。

### 3.4 `src/pages/**`（路由层）

- `admin/**`：管理后台页面。
- `api/**`：HTTP/SSE API。
- `preview/**`：登录可见的草稿预览。
- 公开页面（首页、文章、归档、分类、标签、搜索、关于、RSS、sitemap、`/pages/:slug`）。

### 3.5 持久化与绑定

| 绑定 | 用途 |
| --- | --- |
| `DB` (D1) | 全部业务数据、会话、对话、运行、工具调用、审批、审计 |
| `KV` | 限流窗口（以及 adapter 注入的 Astro session KV 名称） |
| `MEDIA` (R2) | 上传的图片/PDF 原文件 |
| Worker env / secrets | Provider API Key、`ADMIN_BOOTSTRAP_TOKEN`、站点元数据 |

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

客户端只解析 `AgentEvent`，不依赖 pi-agent-core 事件。用户消息可携带已上传媒体的 `mediaId` 列表；route 从 D1 media 记录重建附件描述并随消息持久化，浏览器后台主页 `/admin` 的 AI 工作台只负责消费 SSE、展示最终 Markdown/附件与恢复历史。对话历史位于后台主侧栏（另一个 React island，通过轻量 window 事件与工作区同步）；Drafts、Approvals、Plugins、Providers 是工作区内的紧凑面板，不新增服务端数据流。

### 4.2 编辑器 AI（Haklex Agent Loop）

```text
选中文字 → FloatingToolbar “AI Rewrite”
  → AGENT_PIN_SELECTION_COMMAND（store 保存选区）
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

### 4.3 显式结构化编辑 API

`/api/editor/ai/rewrite|continue|summarize|expand` 只把选区文档转为 LiteXML 发给 Model Gateway，模型返回替换用的 LiteXML 块；结果经过 Haklex codec 校验并归一化后再返回 JSON。它们**不会**直接写数据库。当前管理 UI 的快捷改写使用 Haklex Agent Loop（流式、工具化、Diff Review）；这些端点供其他客户端/自动化使用。

### 4.4 文章生成

`generate_article` tool 或 `POST /api/ai/generate/article`：

- 用模型生成带 `<h1>` 的 `<doc>` LiteXML；
- 用 Haklex codec 转换并验证；
- 保存到 `generations`，状态 `draft`；
- UI 可在 `/admin/generations` 再「应用」为新的文章草稿；不会自动发布。

`generate_page` 或 `POST /api/ai/generate/page`：

- 模型只输出 JSON，Zod 校验页面 Schema 与 URL；
- richText 区块的 LiteXML 再经 codec 校验；
- 直接保存为 draft page（`pages` + `page_revisions`）。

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
  - 从注入的 Worker env 解析 `secretName`；
  - `listModels` 给出 `available` 与 `unavailableReason`；
  - 显式 `providerId/modelId` 选择；未指定时选择第一个已启用且 Secret 存在的模型；
  - 对所有启用的 Provider 做 URL 安全校验；生产只允许 HTTPS 公网地址。
- `OpenAICompatibleClient` 直接基于 fetch：
  - 文本/推理文本/工具调用流式解析；
  - Usage 与 `prompt_cache_hit_tokens` 等兼容字段；
  - `stream_options` 被 400 拒绝时重试一次（无该字段）；
  - 超时、Abort、非 2xx 映射到安全 `AiCoreError`；错误只包含截断后的上游消息，不含 Authorization。
- 模型切换是每次请求的 `providerId/modelId` 解析，不在数据库中保存密钥。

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

- Tool 权限：`content:read/write`、`page:read/write`、`media:read/write`、`site:read/write`、`plugins:read/manage`、`approvals:decide`。
- 角色默认权限：admin 全部；editor 无 site:write/plugins:manage/approvals；viewer 只读。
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

表（全部通过 Repository 访问）：

| 领域 | 表 |
| --- | --- |
| 身份 | `users`, `sessions` |
| 内容 | `posts`, `post_revisions`, `categories`, `tags`, `post_tags` |
| 页面 | `pages`, `page_revisions` |
| 对话/Agent | `conversations`, `messages`, `agent_runs`, `agent_tool_calls` |
| Model 配置（无密钥） | `model_providers`, `model_configs` |
| 插件 | `plugins`, `plugin_settings`, `plugin_permissions` |
| 生成与媒体 | `generations`, `media` |
| 站点与治理 | `site_settings`, `approvals`, `audit_logs` |

关键语义：

- `posts.current_revision_id`：管理员编辑器读取的最新修订（可能是未发布草稿修订）。
- `posts.published_revision_id`：公开站唯一可读修订。
- `post_revisions` / `page_revisions` 为不可变版本；草稿被替换时旧草稿修订可为 `superseded`；发布时旧 published 修订变为 `superseded`。
- `conversations/messages`：只保存 user/assistant 最终消息（用户消息含附件元数据）；工具级过程在 `agent_tool_calls`，通过 runId 与消息关联。
- `agent_runs`：状态、模式、权限、模型、回合/工具计数、usage JSON、错误、abort 标志、审批、时间。
- `approvals`：args JSON + SHA-256 args hash + 决策/过期/used_at。
- `generations`：文章生成草稿（Lexical/LiteXML/Markdown）、页面/其他生成记录。
- `audit_logs`：按 requestId 追踪登录、Provider、内容、发布、AI 开始、审批、插件等操作。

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

## 12. 兼容性与实现注意

- **Astro / Adapter**：Astro 7.5.3 + `@astrojs/cloudflare` 14.4.11 + Wrangler 4.177；通过 `wrangler.jsonc` 管理 bindings 与 entrypoint。适配器 15 改用 `cf` CLI；本题选择仍支持 Wrangler 的 14.x。
- **pi-agent-core**：只在服务端 import；从 `pi-ai/utils/event-stream`、`pi-ai/utils/transcript` 子路径导入所需纯函数，避免 bundling 厂商 SDK 根入口。
- **Haklex**：
  - 所有 `@haklex/*` 精确锁 0.76.1，Lexical 0.54.x；编辑器/渲染器通过真实 compose API 使用。
  - 服务端只 import `@haklex/rich-litexml` 与 `@haklex/rich-headless`；不把 React 编辑器带进 Worker 或 AI Core。
  - 在 workerd 的打包条件下，LiteXML 会走 browser 出口；`document-adapter.ts` 通过 `linkedom/worker` 提供 `DOMParser` 适配（仅服务端，浏览器仍用 native DOMParser）。这是本次审计发现的真实兼容问题。
- **Node APIs**：Worker 启用 `nodejs_compat`；业务代码不依赖 `fs`。`linkedom`/HTML parser 会在 Worker 中打包。
- **Windows 本地**：Wrangler/Miniflare 需要可写临时目录；npm scripts 经 `scripts/run-local.mjs` 设置工作区 `.tmp`。

## 13. 已知边界/后续演进

- Queues 未接入；未来可把长生成、索引、清理、批量通知等移入 Queue consumer，API 只 enqueue。
- 插件 UI 描述符已有协议但没有通用宿主渲染；不执行插件提供的 JSX/JS。
- 单站点管理员 bootstrap，无公开注册/OAuth/邮箱找回。
- 评论数据模型与审核接口尚未提供；后台 Comments 页面只保留待审核/已通过/垃圾评论的真实空状态。
- 后台 Settings 只持久化现有 `site_settings` 键；公开前台的站点名称/描述/社交链接仍来自 `src/config/site.ts`（`PUBLIC_SITE_*`），后台不创建未被消费的 SEO/Writing 字段。
- 没有真实模型凭据的仓库内测试；本地 E2E 用确定性测试替身。
- 普通 D1 API 没有单独的全局请求超时；模型调用有 120s 超时并可显式中止。
