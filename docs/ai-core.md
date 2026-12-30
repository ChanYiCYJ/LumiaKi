# Lumiaki AI Core

AI Core 位于 `src/ai/`，是独立于 D1、HTTP 与 React 的服务端 Agent 基础设施。它参考 Lumia Chat 的成熟设计（pi-agent-core 运行时、预算、工具/插件、上下文），但重新实现了面向博客业务的数据边界与安全模型。

## 1. 目录与职责

| 路径 | 职责 |
| --- | --- |
| `types/agent.ts` | Agent 模式、预算、运行结果、持久化端口 |
| `types/provider.ts` | Provider/Model、消息、Usage、流事件类型 |
| `types/search.ts` | `WebSearchPort` 与搜索请求/结果/可用性类型，供生成器与工具复用 |
| `types/tool.ts` | Tool 定义、权限、风险、执行结果、`ToolServices` / `DocumentCodecPort` |
| `types/plugin.ts` | 可信插件与声明式 Manifest 的类型 |
| `types/events.ts` | 统一 `AgentEvent` 联合类型与各 payload |
| `providers/` | Provider 注册表/配置/Schema、OpenAI-compatible client、Model Gateway、DeepSeek Search Gateway |
| `runtime/` | pi Agent 适配、生命周期、预算、AbortRegistry、Session、EventEmitter、pi stream |
| `agent/` | Planner、Context 转换、Executor、Factory、Response 提取 |
| `context/` | 对话、站点、内容上下文、预算裁剪/压缩 |
| `prompts/` | PromptRegistry 与默认 sections |
| `tools/` | Tool 接口/注册/守卫/执行器、builtin 工具 |
| `plugins/` | 插件接口/生命周期/权限/loader/registry、内置插件 |
| `generators/` | Article/Page/Schema/Document 生成器、多语言 TranslationGenerator |
| `streaming/` | SSE 协议、事件序列化、AgentEvent → SSE Response |

AI Core 不直接 import `src/server/db/*`、`cloudflare:workers` 或任何 React/Haklex 编辑器组件。

## 2. 运行主链路（服务端）

1. `/api/ai/chat` 由 `withApi` 完成认证、CSRF、限流、Zod 输入校验与 `requestId`。
2. `buildAiStack()` 从 Worker env 读取 D1/KV/R2 与 Secrets，构造 Provider、Plugin runtime、ToolExecutor、Guard 与业务服务适配器。可选的 `allowedTools` 会用 `ToolRegistry.filter()` 生成请求级注册表，未列入的工具在模型可见和可执行两个层面都不存在；它用于 Studio Pilot 等需要最小权限的作用域，而不是替代 ToolGuard。
3. `AgentExecutor.run()`：
   - 解析实际模型（`ModelGateway.resolveModel`）；
   - `AgentPlanner.plan()` 计算模式计划；
   - 过滤当前权限可用的工具（只读运行不向模型暴露写工具）；
   - `ContextManager.prepare()` 组装动态 System Prompt、历史、站点/内容上下文并按预算裁剪；Studio Pilot 额外注入 `studioPilotSystemPrompt`（当前页 id/标题/slug、只操作该页、更新仅草稿、发布需审批）。工具白名单由服务端执行，提示词只解释意图，不能替代注册表过滤。
   - 调用 `AgentRuntime.execute()`。
   - 工具上下文可携带 `scopePageId`：Studio 当前页工具只使用该服务端绑定值，不接受模型传入的页面 id；普通 `pageId` 上下文不会把工具权限扩大为页面写权限。
4. `AgentRuntime` 构造 pi-agent-core `Agent`：
   - `initialState`：systemPrompt / model / messages / tools；
   - `streamFn`：`createPiStreamFn(gateway, resolvedModel)`；
   - `transformContext`：按上下文预算保持连续历史；
   - `prepareRequest`：收尾阶段移除全部工具；
   - `prepareNextTurn`：注入收尾指令；
   - `beforeToolCall`：预算、插件 hook、ToolGuard；
   - `finishTurn`：记录回合，触发主动收尾或结束。
5. Runtime 将 pi 事件翻译为 `AgentEvent`，通过 `AgentEventEmitter` 发送；API 用 `AgentEventQueue` 桥接 `createSseResponse`。
6. `RunPersistenceService` 将 run 开始、完成、工具调用开始/完成写入 D1；最终 assistant 消息由 route 在发出终态 SSE 之前写入 `messages`。

Studio Pilot 的会话通过 `conversations.scope_page_id` 与普通全局会话隔离；同一用户的全局会话列表默认不包含 scoped 会话。`/api/ai/chat` 在创建/续接会话时校验 scope 与页面存在，变更 scope 的续接请求返回 404。

### 错误/取消闭环

- 模型 HTTP/JSON/协议错误 → `AiCoreError` → pi stream 的 `error` 事件 → Agent end → Runtime `error` 结果 → `agent_error`。
- 外部 signal / AbortRegistry / D1 abort flag → pi `agent.abort()` → `agent_aborted` → run `aborted`。
- 预算耗尽或主动收尾：无工具收尾轮；仍无内容则返回明确 fallback/错误，绝不空结束。

## 3. 统一事件协议

SSE 每一帧：

```text
id: 1
event: agent_start
data: {"type":"agent_start","runId":"…","sequence":1,"timestamp":…,"payload":{…}}
```

事件及 payload：

| 事件 | 关键字段 |
| --- | --- |
| `agent_start` | `mode`, `providerId`, `modelId`, `conversationId?` |
| `assistant_delta` | `delta`（流式正文增量） |
| `assistant_message` | `content`（当前 assistant 消息完整正文） |
| `tool_start` | `toolCallId`, `toolName`, `args` |
| `tool_progress` | `toolCallId`, `toolName`, `message`, `data?` |
| `tool_result` | `toolCallId`, `toolName`, `isError`, `result?`（含 text/details）, `durationMs?` |
| `usage_update` | `usage`（input/output/cacheRead/total） |
| `approval_required` | `approvalId?`, `toolCallId`, `toolName`, `args`, `reason` |
| `generation_preview` | `kind`, `draftId?`, `preview?`, `litexml?`, `streaming?`, `title?` |
| `agent_complete` | `status`（completed/awaiting_approval/budget_exhausted）, `content`, `usage`, `turns`, `toolCalls`, `draftId?`, `reason?` |
| `agent_error` | `code`, `message`, `retryable?` |
| `agent_aborted` | `reason?` |

`sequence` 单调递增；`timestamp` 为毫秒。客户端不要依赖 pi-agent-core 的内部事件。

`src/ai/streaming/stream-adapter.ts` 会在 15s 无事件时写 SSE 注释 `: keep-alive`，在终态事件后关闭流；`request.signal` abort 会触发 `onCancel` 并关闭。

## 4. Fast / Auto / Deep 预算

唯一定义位置：`src/ai/runtime/agent-budget.ts` 的 `AGENT_BUDGETS`。

| 参数 | Fast | Auto | Deep |
| --- | --- | --- | --- |
| `maxTurns` | 8 | 24 | 40 |
| `maxToolCalls` | 16 | 64 | 120 |
| `maxToolCallsPerTurn` | 6 | 12 | 20 |
| `maxTotalTokens` | 60,000 | 180,000 | 400,000 |
| `finalizeAtTurn` | 7 | 22 | 38 |
| `finalizeAtToolCalls` | 14 | 58 | 112 |
| `maxContextChars` | 80,000 | 160,000 | 240,000 |

`BudgetTracker` 行为：

- `canCallTool()`：在 finalizing、回合上限、工具上限、单回合上限、token 上限时阻止，并返回用户可读原因。
- `needsFinalization()`：接近软上限或到达硬上限时要求收尾；优先让 Runtime 进入无工具收尾轮，而不是无声中断。
- `finishTurn`：记录本回合；如果已无工具且已有正文，可立即结束；否则注入收尾指令；收尾轮结束后终止。
- `snapshot()` 用于观测与测试。

系统 Prompt 的 Workflow section 明确提示“收尾阶段不要再调用工具”；Runtime 的 `beforeToolCall` 也禁止工具。

工具调度：`ToolExecutor.toPiTools()` 为只读工具设置 `executionMode: 'parallel'`，写入/高风险工具保持 `'sequential'`；`AgentRuntime` 开启 `toolExecution: 'parallel'`，因此一次模型回合内的多个独立查询可以并行执行，而写入、审批与重放仍按顺序经过 `ToolGuard`/`beforeToolCall`。`AiChat` 对普通全局对话使用 `auto`，带 `scopePageId` 的 Studio Pilot 使用 `deep`。所有工具调用仍受上面的回合、工具次数与 Token 硬上限约束，收尾阈值始终早于硬上限，以保留最终无工具回答。

文章编辑器内的浏览器 Agent 不属于上述服务端 Runtime；其 `@haklex/rich-agent-core` 执行器当前固定单次 20 回合。`BlogEditor.runAgent` 会在一次 `useAgentLoop.run()` 以工具组结束（说明达到回合上限而非正常给出答案）时，用已有的消息历史与文档快照自动续跑最多两段，即最多 60 回合；用户仍经过 Haklex Diff Review 接受修改，续跑不会绕过写库边界。

## 5. Provider / Model Gateway

### 5.1 配置模型

`ProviderConfig`（D1 持久化部分，无密钥）：

- `id`, `name`, `kind`（openai/deepseek/kimi/qwen/glm/openai-compatible）
- `baseUrl`, `secretName`, `enabled`, `builtin`
- `models[]`: `id`, `label`, `contextWindow`, `maxOutputTokens`, `defaultTemperature`, `capabilities.{streaming,tools,vision}`, `enabled`

密钥解析顺序：应用层先用 `CREDENTIALS_ENCRYPTION_KEY` 尝试解密 `provider_credentials` 中与当前 Provider、Base URL、Secret 名称匹配的密文，成功时以 Provider ID 为键注入 `providerSecrets`；否则回退到 Worker env 的 `secretName`（`resolveEnvSecret` 只接受非空字符串）。后台 Key 仅以 AES-256-GCM 密文持久化，`ProviderInfo` 只暴露 `credentialSource`（`database`/`environment`/`none`）与 `storedCredentialStatus`（`none`/`active`/`locked`/`stale`），不返回密钥。修改 Base URL 或 Secret 名称后旧密文标记为 `stale` 并停止使用。

### 5.2 内置 Provider

`src/ai/providers/provider-registry.ts` 提供非敏感预设：

- OpenAI：`https://api.openai.com/v1`，`OPENAI_API_KEY`，模型 `gpt-4.1`, `gpt-4.1-mini`, `gpt-4o`, `gpt-4o-mini`
- DeepSeek：`https://api.deepseek.com/v1`，`DEEPSEEK_API_KEY`，`deepseek-chat`, `deepseek-reasoner`
- Kimi：`https://api.moonshot.cn/v1`，`MOONSHOT_API_KEY`，`moonshot-v1-8k/32k/128k`
- Qwen：`https://dashscope.aliyuncs.com/compatible-mode/v1`，`DASHSCOPE_API_KEY`，`qwen-plus/max/turbo`
- GLM：`https://open.bigmodel.cn/api/paas/v4`，`ZHIPU_API_KEY`，`glm-4-plus/flash`
- 自定义：管理员创建 `openai-compatible` Provider。

模型 ID/上下文/输出上限均为可编辑预设，不代表任意时刻上游一定提供；实际可用性以 API Key 是否可用（后台加密保存或 Worker Secret）和上游返回为准。

### 5.3 选择与可用性

- `resolveModel(selection)` 优先显式 `providerId/modelId`；否则选择第一个可用启用模型。
- 缺 API Key、Provider/模型禁用、模型不支持流式 → 不可用，`listModels` 给出原因，调用返回 `MODEL_NOT_CONFIGURED`/`MODEL_NOT_FOUND`。
- 没有“假可用”的 fallback；没有配置模型时 AI 功能会明确报错，UI 引导去配置 Provider。

### 5.4 OpenAI-compatible 流

`OpenAICompatibleClient`：

- `POST {baseUrl}/chat/completions` 带 `stream:true`、`stream_options.include_usage`；
- 如果兼容网关因 `stream_options` 返回 400，会去掉该字段重试一次；
- 解析 `content`、`reasoning_content`/`reasoning`、流式 `tool_calls`（按 index 累积、发出 arguments 增量）、`usage`、`finish_reason`；
- 如果上游响应是 `application/json` 而非 SSE，仍解析标准 completion JSON；
- 每请求组合 timeout（默认 120s）与外部 signal，取消时抛 `AiAbortError`；
- HTTP 错误映射为 `ProviderHttpError`/`AiCoreError`（带 retryable），错误文本截断并不包含 key。

pi 适配（`runtime/pi-stream.ts`）把 Gateway 事件累积为 pi `AssistantMessageEventStream`：`start → text_start/delta/end → toolcall_start/delta/end → done`。它从 `@earendil-works/pi-ai` 的 `utils/event-stream`、`utils/transcript` 子路径导入纯函数，避免把 provider SDK 根入口带入 Worker。

### 5.5 DeepSeek 官方搜索（SearchGateway）

- `SearchGateway`（`providers/search-gateway.ts`）实现 `WebSearchPort`，供 `TranslationGenerator`（`useSearch`）与内置 `web_search` 工具共用。
- 可用性由 `ProviderService.createSearchGateway()` 根据 D1 中启用的 `kind=deepseek` Provider 是否有可用 Key（后台加密保存或 Worker Secret，默认 `DEEPSEEK_API_KEY`）决定；与具体模型 ID 无关。未配置/禁用/缺 Key 时 `getAvailability()` 返回原因。
- 端点由 Provider `baseUrl` 推导（`.../v1/tools/search`，兼容尾部斜杠、`/chat/completions` 与已带 `/tools/search` 的 URL）；请求 `POST { type:"text", query, count?, need_content? }`，Bearer 使用同一个 DeepSeek API Key。
- 响应 `{ type, results: [{ rerank_score?, title, url, snippet?, summary?, content?, site_name?, site_icon?, date?, authority? }] }`；空结果合法。结果只保留 http(s) URL，字段截断/归一化，且属于**不可信外部数据**。
- 错误映射为 `AiCoreError`：未配置 `SEARCH_NOT_CONFIGURED`，400 参数错误，401 `SEARCH_AUTH_FAILED`，402 `SEARCH_INSUFFICIENT_BALANCE`，403 `SEARCH_FORBIDDEN`，408/429 限流，413 查询过大，5xx/网络/超时 `SEARCH_UPSTREAM_ERROR`/`SEARCH_TIMEOUT`；错误信息不含密钥。
- DeepSeek 搜索按成功请求（HTTP 200 且结果非空）计费，官方当前价格 5 元 / 1000 次；产品不会替用户静默开启，只有请求显式 `useSearch=true`（或调用 `web_search` 工具）时才发起。

## 6. Context Window 管理

- `estimateTokens`：CJK ~1.5 字符/token，其他 ~4 字符/token 的保守估算。
- `fitMessagesToBudget`：
  - 始终保留 system prompt 与当前 user turn；
  - 先裁剪过大的 tool result / user 输入；
  - 历史从新到旧保留连续对话，一旦一个最近的片段放不下就停止，避免保留“旧 user 但丢失最近 assistant”的断链；
  - 发生丢弃时插入明确 omission 说明（system note），不是伪造摘要；
  - 返回 `ContextFitStats` 用于日志/测试。
- `fitPiTranscript` 对 pi `AgentMessage` 做同样的按 user turn 分段裁剪。
- `ContextManager` 的 prompt 将站点和当前文章/页面内容放在 `<untrusted_data>` 中；内容会截断（LiteXML 36k、Markdown 18k、site 值 400 字符）。

## 7. Prompt 组装

`PromptRegistry` 按 priority 渲染 `PromptSectionDefinition`：

1. Identity & Mission
2. Safety & Permissions（含当前 read/write 权限）
3. Working Method（模式提示 + planner hint + 收尾提示）
4. Tools（可用工具名/插件说明）
5. Plugin Guidance（插件 `systemSection`）
6. Untrusted Context（site/content 数据，带标签）

插件可通过 `pluginRegistry.promptLines()` 与 `pluginRegistry.systemSections()` 注入；`AgentExecutor` 将两部分传给 ContextManager。外部文本永远不拼入工具声明或安全规则本身。

## 8. Tool 体系

Tool 定义见 `src/ai/types/tool.ts`：

```ts
defineTool({
  name, label, description, pluginId,
  inputSchema: z.object(...),
  risk: 'read' | 'draft_write' | 'high_risk',
  permissions: ['content:read'],
  execute: async (input, ctx) => okResult(...)
});
```

- `defineTool` 用 Zod 4 生成 JSON Schema（去掉 `$schema`），供模型函数调用；执行时 `ToolExecutor` 再 `safeParse`。
- Tool 只通过 `ctx.services` 调用业务能力，不直接访问 D1。
- 工具异常/非法返回统一转为错误结果，`isError` 回传给模型；不会被当作成功。

内置工具集合（第一方内容/页面/媒体/站点/插件/Provider/分类标签/内容洞察/搜索）与权限矩阵详见 [plugin-system.md](plugin-system.md)。其中发布、删除、批量操作、插件与 Provider 管理、`update_site_config` 及 Studio 的 `publish_current_page` 为 high_risk，必须经过 ToolGuard 的人类审批；普通内容工具仍只创建 Draft / draft revision / generation。新增工具覆盖批量文章处理、分类/标签更新删除、媒体元数据/删除、页面列表/创建/删除、插件启停/声明式注册、Provider 元数据读写（不含 API Key）与站点公开设置；写操作要求 admin。`web_search` 为只读工具，受 `web:search` 权限约束，DeepSeek 搜索不可用时返回 `SEARCH_NOT_CONFIGURED`，结果内容标注为不可信外部数据。

## 9. 生成器

### ArticleGenerator

- System Prompt 要求只输出 Haklex LiteXML `<doc>`；
- `DocumentGenerator` 从模型文本中提取 `<doc>`（允许 code fence），经 codec 验证、转 Lexical、再转 Markdown；
- 失败时最多一次修复尝试；
- 结果保存 `generations`（kind=article, status=draft），不创建文章、不发布；
- 返回 `draftId/title/document/warnings/usage`。

### PageGenerator / SchemaGenerator

- `schema-generator.ts` 定义 `hero`、`richText`、`callout`、`steps`、`faq`、`chart`、`featureGrid`、`bookList`、`friendLinks`、`cardList`、`mediaGallery`、`mediaShowcase`、`cta` 十三种区块的 `strict()` Zod Schema；链接/图片只允许站内路径、锚点或 http(s)。`callout`（tone info/tip/warning/success，body 1–2000）、`steps`（1–12 步 `{ title, description }`）与 `faq`（1–20 条 `{ question, answer }`）用于规范化文章区块；`bookList`（1–24 本书，可选作者/封面/购买链接/标签/0–5 评分）、`friendLinks`（1–32 项，名称+安全 URL 必填，可选简介/头像 Logo）与 `cardList`（1–24 张，可选描述/徽标/辅助信息/图片/链接）用于结构化列表卡片；`mediaGallery`（1–24 项图片/视频/音频，支持 grid/masonry/strip 布局、2–4 列与 aspect 比例）与 `mediaShowcase`（1–24 项带封面媒体的作品/项目卡片）用于统一媒体展示，`hero` 与各布局区块支持可选 `backgroundImage`；`richText`/`callout`/`steps`/`faq`/`chart`/`featureGrid`/`bookList`/`friendLinks`/`cardList`/`mediaGallery`/`mediaShowcase` 支持可选布局字段（`background`/`backgroundImage`/`spacing`/`width`/`widthPercent` 50–100/`align`/`visible`）。同文件还定义 `PAGE_TEMPLATE_IDS`（`article`/`guide`/`about`）、`createPageTemplateSchema()` 与 `PAGE_DESIGN_GUIDELINES`。
- `PageGenerator` 要求模型只输出 JSON；最多一次校验修复；若调用方限制 section 类型，校验结果必须在其子集内。`generate_page` 工具与 `/api/ai/generate/page` 的 `sections` 枚举、`PAGE_SECTION_CATALOG`/`createPageSchemaSpec()` 均覆盖全部十三种类型；`createPageSchemaSpec()` 额外返回 `templates` 与 `guidelines` 供外部 Agent 按规范编写文章页。
- `page-render` 在服务端将 richText 的 LiteXML 转为 Lexical，其他区块保留结构化数据，供 `PageSchemaRenderer` 与首页 `HomeModules.astro` 统一渲染；列表/卡片/功能网格与媒体展示由共享服务端组件 `SchemaLists.tsx` 输出，`callout`/`steps`/`faq` 由 `SchemaContent.tsx` 输出（均不水合），浏览器不解析 XML。布局字段在独立页面与首页模块中统一生效（宽度档位/百分比、对齐、背景/背景图、间距、可见性）。
- 不渲染模型输出的任意 HTML；React 会转义所有文本；无效或不安全 URL 渲染为 `#`/不生成链接。

### DocumentGenerator

- 接受 LiteXML 文本，剥离 code fence，抽取 `<doc>...</doc>`；
- 用 Haklex codec 校验/归一化并生成 Markdown；
- 从 first `<h1>` 提取标题，失败用 fallback；
- 记录 warnings（例如无可读文本）。

### TranslationGenerator

- 通过 `ModelGateway.completeChat` 使用全局 AI Core 模型（显式 `providerId/modelId` 或默认首个可用模型），不直连厂商，也不读取密钥；上下文注入源语言/目标语言与不可信内容包裹。
- 文章输出严格 JSON：`{ title, excerpt?, coverAlt?, litexml }`，经 Zod 与 Haklex codec 校验/归一化 LiteXML；`excerpt`/`coverAlt` 缺失时回退源字段并记录 warning。页面输出完整 Schema JSON，并按源结构不变量合并：section 数量/顺序/类型、列表长度、布局/URL/媒体字段/图标/语气/图表数值保持源值，只翻译可读文本；结构不一致视为格式错误。
- 校验/格式失败默认修复一次（`maxRepairAttempts ?? 1`），usage 跨原尝试与修复累加；Provider/网络/中止错误不重试直接抛出；最终失败返回 `TRANSLATION_FORMAT_ERROR`（HTTP 422，不可重试）。
- 可选 `search: WebSearchPort`：`useSearch=true` 时先用 `searchQuery || title` 取最多 5 条摘要（`needContent:false`），作为明确标注的不可信参考块注入 Prompt；搜索不可用/失败在模型调用前报错，零结果返回 warning 与 `search` 元数据 `{ providerId, providerName, query, resultCount }`。
- 生成器本身不写数据库；由路由/服务在成功后创建目标语言草稿，不发布、不覆盖源内容。

## 10. 持久化端口

`RunPersistencePort`（`types/agent.ts`）：

- `markRunning`
- `finishRun`
- `isAbortRequested`
- `recordToolCall` / `finishToolCall`（可选）

实际实现由 `src/server/services/run-persistence.ts` 委托给 D1 Repository。`AgentRuntime` 侧重试/容错：工具调用日志写入失败只记录错误不破坏用户流；run 完成状态写入失败会记录，尽力不丢终态事件。

## 11. 扩展指南

### 添加 Provider

1. 在 `provider-registry.ts` 增加配置或让管理员在 UI 添加。
2. 如果 OpenAI-compatible 足够，不用改 client。
3. 若新协议不同，实现 `ModelClient` 并从 `ModelGateway.clientFactory` 注入。
4. 必须通过 `providerConfigSchema` 与 URL 校验。

### 添加工具

1. 用 `defineTool` 加 Zod schema、权限、风险、描述。
2. 加入某个 `AgentPlugin.tools`；插件权限必须覆盖。
3. 在 `ToolServices` 中定义窄接口并由服务层实现。
4. 加单测；高风险工具必须通过 approval 流程，不要用 `confirm: boolean` 取代服务端审批。

### 添加 Plugin

见 [plugin-system.md](plugin-system.md)。

## 12. 测试与证据

- `tests/ai-core.test.ts`：预算、生命周期、事件、Model Gateway 可用性、pi Agent 工具循环（脚本化 transport，真实 pi-agent-core）、高风险审批/重放消费、Abort、插件禁用/声明式 alias、权限拒绝。
- `tests/openai-stream.test.ts`：真实本地 HTTP 上游解析流式文本/推理/tool call/usage、`stream_options` 重试、401 错误映射、Abort。
- `tests/streaming.test.ts`：事件序列化往返、队列到 SSE、终态关闭。
- `tests/server-integration.test.ts`：D1 SQLite 集成（Auth、Content 版本、Provider、DeepSeek Search 可用性、Approval、Generation）。
- `tests/search-gateway.test.ts`：DeepSeek 搜索端点推导、请求/响应映射、字段过滤、Abort/超时与错误映射、无密钥泄露。
- `tests/translation-generator.test.ts`：文章/页面翻译、Schema 结构不变量合并、修复与错误、搜索注入与不可用处理、usage 累加。
- `tests/web-search-tool.test.ts`：`web_search` 插件/工具注册、权限矩阵与 Guard、只读执行、`SEARCH_NOT_CONFIGURED` 与 `AiCoreError` 映射。
- `tests/i18n-content.test.ts`：多语言文案、译文创建与公开详情回退/重定向语义。
- 真实 workerd E2E：`scripts/e2e-local.mjs` 14 项检查（含 Agent 工具、审批、Abort、生成器、Editor proxy）。

## 13. 限制

- 当前未接 Cloudflare Queues；长任务同步运行在 Worker 请求生命周期内（受平台 wall time 约束）。
- 没有真实厂商凭据验证；OpenAI-compatible 行为覆盖了测试上游与协议单测。
- Token 预算的 usage 依赖 Provider 返回；未返回 usage 时按 0 计（不会伪造 token 数），仍受回合/工具数/上下文限制。
- 生成器与 AI 翻译的 usage 累加在单次调用内的修复尝试；跨多次 API 调用汇总未做。
- DeepSeek 官方搜索未配置或无 Secret 时不可用（不会回退到其他搜索源）；仓库内验证使用脚本化 transport/测试替身，未用真实 DeepSeek 凭据发起付费请求。
