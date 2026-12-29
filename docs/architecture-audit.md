# Lumia Blog 架构审计与集成方案

审计日期：2026-12-28

## 1. 起点

`E:\\LumiaKi` 初始为空目录（仅含本次会话生成的权限修复报告），因此这是一个绿地实现，不存在需要保留的旧功能或历史数据迁移冲突。项目从以下版本开始：

- Node.js：本机 v26.8.1（满足 Astro 7 的 `>=22.23.4` 要求）；项目声明 `>=22.23.4`。
- 包管理器：npm 11.x（`package-lock.json` 锁定依赖）。
- 参考仓库：
  - Lumia Chat `3b19a613`（2026-12-22，main）
  - Haklex `dedb92ac`（2026-12-26，v0.76.1）

## 2. 参考实现研究结论

### 2.1 Lumia Chat

已阅读 `docs/agent-design.md`、`src/lib/agent/piRunner.ts`、`piLlm.ts`、`piTools.ts`、`src/lib/agent/plugins/types.ts`、`index.ts`、`forge.ts`、`shared.ts` 片段。

可复用且本次重新实现的设计：

1. `new Agent({ initialState, streamFn, hooks })` 的 pi 运行时形态；`pi-agent-core 1.5.2` 提供 `Agent`、`AgentEvent`、`AgentTool`、生命周期事件和 `abort()`。
2. 以 `createAssistantMessageEventStream()` 适配 OpenAI-compatible `/chat/completions`，自己解析 SSE 和流式 tool calls，避免把厂商 SDK 带进 Worker。
3. 三层预算 fast / auto / deep 与 `transformContext`、`prepareNextTurn`、`beforeToolCall`、`finishTurn` 的组合。
4. 声明式插件/工具协议、工具名唯一性校验、读写权限守卫、高风险操作要求确认。
5. `approval_required` 一类"停下来让用户决定"的交互必须显式建模，而不是依赖 system prompt 自觉。

明确不照搬：

- 不继承 Lumia Chat 的 localStorage / IndexedDB 数据层、浏览器直连模型配置、人工编排降级标签通道。
- 不复制其 UI、上下文诊断、个人知识库和第三方 MCP/联网实现；Lumia Blog 有自己的业务边界。
- 所有状态、会话、运行、工具调用均持久化到服务端 D1，浏览器只持有会话 cookie 和 UI 临时状态。

### 2.2 Haklex

已阅读公开包 `package.json`、`demo/src/lexical/LexicalEditor.tsx`、`LexicalRenderer.tsx`、`AgentPage.tsx`、各核心包 README 与真实导出：

- `@haklex/rich-editor` 0.76.1 导出 `RichEditor`，props 包含 `initialValue`、`onChange`、`onEditorReady`、`header`、`actions`、`variant`、`theme`、`fileUpload`。
- `@haklex/rich-compose` 提供 `composeEditor({ modules: allEditorModules })` 和 `composeRenderer`；公开导出 `allEditorModules`、`allRendererModules`。
- `@haklex/rich-agent-core` 提供 `AgentStore`、`createAgentStore`、`createAgentExecutor`、`createReviewBatch`、`createSnapshot`、`buildDocumentContext`、LiteXML 读取/解析、provider 与 transport 抽象。
- `@haklex/rich-agent-chat` 提供 `ChatPanel`（需要 store、provider groups、selectedModel、onSend、onAbort 等回调）。
- `@haklex/rich-ext-ai-agent` 提供 `AgentPanelPlugin`、`useAgentLoop`、`AgentDiffEditNode`、`DiffReviewOverlayPlugin`、`AgentSelectionPinPlugin`、`AgentAskAIAction`、`projectAgentDiffNodesToFactualState`。
- `@haklex/rich-litexml` 是纯转换包：Node 入口使用 linkedom，浏览器入口使用 DOMParser；公开 `serializeToXml`、`serializeNodesToXml`、`deserializeFromXml`、`deserializeNodesFromXml`、`createDefaultRegistry`。
- `@haklex/rich-headless` 提供 `allHeadlessNodes`、`$toMarkdown`，依赖 `@lexical/headless`。
- `@haklex/rich-diff` 是独立 diff UI；AI 审核工作流使用 `rich-ext-ai-agent` 的 Diff Review Overlay。

关键 API 事实：

- Haklex 0.76.1 的 AI Editor Loop 默认在浏览器内执行 `insert_node/replace_node/delete_node/search_document`，通过 `LLMProvider` 的 transport 取模型流。Lumia 必须用 `createProxyTransport` 指向自己的 Worker，不能把 API Key 暴露给它。
- 审核批次是不可变操作集合，`DiffReviewOverlayPlugin` 把待审操作显示为 `AgentDiffEditNode`；用户接受/拒绝后，只有事实节点留在编辑器。保存/版本化前必须用 `projectAgentDiffNodesToFactualState` 剥离未决 diff 节点。
- 发布包 0.76.1 的 `rich-litexml` 是条件导出，必须由构建器和运行时分别验证 Node/Worker 条件解析。
- 编辑器组件依赖 React/Lexical，不能放进服务端 AI Runtime 的导入图；服务端仅允许导入 `rich-litexml` 与 `rich-headless`（若 Workers 验证通过）。

## 3. 目标架构决策

### 3.1 运行时与构建

- Astro 7.5.3 SSR + `@astrojs/cloudflare` 14.4.11（继续使用 Wrangler 配置路径和 `wrangler.jsonc`）。
- 选择 adapter 14 而非 15：adapter 15 迁移到 `cf` CLI 和新 `cloudflare.config.ts`，会改变部署/迁移命令；14.4.11 同时支持 Astro 7.4+ 与 Wrangler，与本项目要求的 Wrangler/D1 迁移工作流一致。该选择记录在 `docs/cloudflare-deployment.md`。
- 单一 Cloudflare Worker：Astro SSR、API 与 AI Runtime 同 Worker；React 编辑器通过客户端岛加载。
- `@astrojs/cloudflare` 会注入 `main: @astrojs/cloudflare/entrypoints/server`；`wrangler.jsonc` 显式写同一入口，避免隐式生成。

### 3.2 模块边界

```
browser island (Haklex editor)
  -> /api/editor/ai/* (same-origin cookie + CSRF)
worker API route
  -> application services (auth, content, pages, media, site, generation)
  -> src/ai/* (no DB handles; only ports/interfaces)
  -> repository layer (D1 prepared statements)
  -> Model Gateway -> OpenAI-compatible provider
```

`src/ai` 不导入 `src/server` 的实际 D1 Repository，也不导入 React/Haklex 编辑器组件。`AgentRuntime` 通过注入的 `AgentRunPort`、`ToolExecutor`、`ContextPort` 与外部交互。生成器需要的 Lexical/LiteXML 转换通过注入的 `DocumentCodec` 完成，因此 AI Core 可在 Node 测试、Worker 或未来独立服务间迁移。

### 3.3 两条 AI 路径

1. **服务端主 Agent 路径**：`POST /api/ai/chat` → pi-agent-core `Agent` → Tool Registry/Plugin Registry → ToolExecutor → 业务服务 → D1 Repository。工具调用在服务端执行，SSE 输出统一事件协议。适用于博客管理、内容检索、生成草稿。
2. **Haklex 编辑 Agent 路径**：`POST /api/editor/ai/agent` 是 OpenAI-compatible 的流式代理；Haklex `useAgentLoop` 在浏览器中用 `insert_node/replace_node/delete_node/search_document` 形成 diff 批次，由 `DiffReviewOverlayPlugin` 审核。Worker 只做鉴权、模型调用与流式协议转换，文档工具执行发生在编辑器内，密钥仍在 Worker。

两条路径共享 Model Gateway、Provider 校验、secrets 查找、限流、超时和审计。Haklex 不直连外部 provider。

### 3.4 文档格式

- 主持久化：Lexical JSON (`posts.lexical_state_json` / `post_revisions.lexical_state_json`)。
- AI 交换：LiteXML (`litexml` 字段)，由 Haklex 的 `serializeToXml`/`deserializeFromXml` 或 agent document tools 生成，不手写第二套 XML 协议。
- 导出/兼容：Markdown，由 `@haklex/rich-headless` 的 `$toMarkdown` 生成。
- 三类内容分列存储，服务层用 `DocumentService` 统一转换并记录 metadata/version；数据库禁止把三者混入一个不透明 JSON 字段。

### 3.5 数据层

迁移文件位于 `migrations/`，由 Wrangler D1 migrations 执行。除了任务要求的最小表集，额外增加：

- `site_settings`（键值化站点配置，不包含密钥）；
- `approvals`（高风险工具/操作的待批准记录）；
- `agent_runs`、`messages` 关联 run，支持恢复与追踪；
- `post_revisions`/`page_revisions` 区分 draft revision 与已发布 current revision。

所有 SQL 使用固定的 Prepared Statement 与绑定参数；禁止把用户输入拼接进 SQL。对话→消息→run→tool_call→audit 形成可追踪链路。

## 4. Cloudflare Workers 兼容性评估（构建前）

| 依赖/API | 风险 | 方案 |
| --- | --- | --- |
| Astro SSR + Cloudflare adapter | 中 | 使用官方 adapter；禁止在服务端路由导入 Haklex 编辑器包 |
| pi-agent-core / pi-ai | 中 | 只从 `@earendil-works/pi-ai/utils/event-stream`、`utils/transcript` 等子路径导入所需纯工具；避免根入口带入 AWS/Google/OpenAI SDK。安装后通过生产构建与 workerd 运行验证 |
| `node:crypto` / PBKDF2 | 低 | 使用 Web Crypto；Node 内置模块仅作类型/测试用途 |
| `Buffer`/`process`/`fs` | 高 | AI Runtime 与生成器禁止使用；仅在构建/测试脚本中允许 |
| `@haklex/rich-litexml` | 中 | 条件导出：Worker 端实际打包测试；若 linkedom 不兼容，使用适配器或隔离服务，不强行打破 Worker |
| `@haklex/rich-headless` + `@lexical/headless` | 中 | 纯解析路径测试；若失败，Markdown 转换隔离到独立 Worker/服务或按需仅做客户端导出 |
| Haklex editor/React | 中 | 只能客户端岛加载；SSR 时输出占位，避免 Lexical DOM 依赖进入服务端 |
| `ReadableStream` / SSE / `AbortSignal` | 低 | Workers 原生支持；客户端断开由 request signal 触发取消，并用 D1 中止标志轮询覆盖跨 isolate 情况 |
| R2 / KV / Queues | 低 | R2 存媒体、KV 做限流与短期缓存；Queues 在阶段五按实际能力接入并验证 |

兼容性结论必须经阶段四/五的 `astro build`、`astro preview`（workerd）和 API 冒烟测试更新，不以静态阅读代替验证。

## 5. 已知风险与应对

1. **没有真实模型凭据时无法宣称模型可用**。Provider 列表会明确返回 `available: false` 与原因；不伪造响应。传输层测试使用明确标记的本地 OpenAI-compatible 测试上游，生产演示必须配置真实 secret。
2. **跨 isolate 的取消**。`AbortController` 只在当前 isolate 有效。每个 run 在 D1 记录 `abort_requested=1`，运行时以低频率轮询该标记并中止 pi Agent；本地也有同步 registry。
3. **Diff 节点污染持久化**。保存/导出必须经 `projectAgentDiffNodesToFactualState`；未接受的批次绝不进入 posts/revisions。
4. **插件安全**。第一阶段只注册可信内置插件与声明式 manifest；禁止 eval/new Function/动态 import 不可信代码。工具 schema 由 Zod 定义并转 JSON Schema 后交给模型；执行前重复校验并经过权限守卫。
5. **Provider 配置 SSRF**。生产环境只允许 `https://` 且拒绝内网地址；本地通过 `ALLOW_INSECURE_PROVIDER_URLS=true` 明确放开 HTTP/localhost，仅用于测试。
6. **高风险操作**。发布、删除、覆盖站点配置等不提供自动执行路径；必须由人类明确确认。`update_site_config` 等工具只能生成待审 Draft/approval。
7. **Haklex 发布包版本与 peer 依赖**。全部 `@haklex/*` 锁到 0.76.1，`lexical` 锁到 `^0.54.0`；安装后以实际导出为准，若包接口变动优先升级适配层而不是复制编辑器实现。

## 6. 阶段验收点

- Phase 2：AI Core 无 DB/React 依赖；预算/守卫/流协议/中止单测通过；pi Agent 在 Node 测试中能跑通真实工具调用（使用测试 gateway）。
- Phase 3：D1 迁移可在本地创建全部表；Repository 覆盖 CRUD、版本、run/tool call、provider、plugin、audit。
- Phase 4：Haklex 编辑器、渲染器、LiteXML、AI 代理、Diff Review 在 workerd 下可用；接受/拒绝分别产生正确版本行为。
- Phase 5：真实 API 冒烟（无密钥时返回明确错误；有密钥时调用真实 provider）；`typecheck`、`lint`、`test`、`build` 全绿；文档与部署命令可执行。

---

## 7. 实施后验证结果（2026-12-28，逐项实测）

本节记录实际实现与上述前期审计的差异和证据。以这里与仓库内脚本/测试结果为准。

### 7.1 实际技术栈与资源

- Astro `7.5.3`、`@astrojs/cloudflare` `14.4.11`、React `19.3.1`、TypeScript `5.9.3`、Zod `4.x`、Vitest `5.1.2`、Wrangler `4.177.0`、Haklex 全系 `0.76.1`、Lexical `0.54.x`、`pi-agent-core`/`pi-ai` `1.5.2`。
- `wrangler.jsonc` 绑定 D1 `DB`、KV `KV`、R2 `MEDIA`；**没有 Queues 绑定或消费者**。这与 4 节审计表中“Queues 在阶段五按实际能力接入并验证”的计划不同：本阶段按实际需求只实现 D1/KV/R2，Queues 明确列为后续项，不声称已接入。
- adapter 选择 14.4.11（Wrangler 配置路径），未采用 adapter 15 的 `cf` CLI 配置路径；部署文档按前者编写。

### 7.2 构建与静态检查

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck`（`astro check && tsc --noEmit`） | 0 errors、0 warnings、13 hints（Zod 弃用提示/未使用类型提示等）；退出码 0 |
| `npm run lint`（oxlint，255 文件、96 规则） | 0 warnings、0 errors；退出码 0 |
| `npm test`（Vitest） | 8 个测试文件、43 个测试全部通过；退出码 0 |
| `npm run build` | 生产构建成功（server + client + Cloudflare worker）；退出码 0 |

测试文件包括：`ai-core.test.ts`、`server-integration.test.ts`、`document-context.test.ts`、`openai-stream.test.ts`、`streaming.test.ts`，以及并发实现的 `lexical.test.ts`、`repositories.test.ts`、`search.test.ts`。集成测试使用 `tests/helpers/sqlite-d1.ts`（读取全部 `migrations/*.sql`、`node:sqlite`、D1 兼容 batch facade），不是对 D1 的模拟对象断言。

### 7.3 Workerd 兼容性：实际发现与修复

| 项 | 计划/风险 | 实测结论 |
| --- | --- | --- |
| Astro + Cloudflare adapter | 待验证 | 本地 `astro dev` 运行于 Workerd；SSR、API、D1/KV/R2、PBKDF2、SSE 通过 |
| `@haklex/rich-litexml` | 条件导出风险（第 4 节） | **实际故障**：Worker 打包选择 `dist/browser.mjs`，其 HTML 解析回调调用 `new DOMParser()`，Workerd 无此全局；创建文章报 `Invalid LiteXML: DOMParser is not defined`。 |
| DOMParser 修复 | 隔离/适配器 | 在 `src/modules/editor/adapters/document-adapter.ts` 顶部，仅当全局无 DOMParser 时安装 `linkedom/worker` 的 `DOMParser`；`linkedom ^0.18.15` 直接列入 dependencies 并同步 lockfile。浏览器保留原生实现；未修改 Haklex 包、未重写 parser。 |
| `@haklex/rich-headless` + `@lexical/headless` | 待验证 | 在 Workerd 中通过 `HaklexDocumentCodec.lexicalToMarkdown` 调用（生成器/文章保存/测试） |
| pi-agent-core / pi-ai | 避免根入口 SDK | 从 `@earendil-works/pi-ai/utils/event-stream`、`utils/transcript` 等子路径导入；生产构建与真实 pi Agent 循环通过 |
| Haklex editor/React | 仅客户端 | 编辑器在 React island 中加载；服务端仅导入 `rich-litexml`/`rich-headless` 与渲染组合（公开页 SSR）；构建通过 |
| ReadableStream/SSE/AbortSignal | 低风险 | 统一事件 SSE、heartbeat、Abort、D1 abort 轮询均在 E2E 中跑通 |
| R2/KV | 低风险 | 媒体上传/读取、限流 KV（E2E 多次请求）通过 |

这次故障说明“静态阅读 exports”不足以证明 Worker 兼容；最终以 `npm run build`、Workerd dev 与真实 API 调用为准。

### 7.4 本地端到端（真实 Worker/D1/pi Runtime）

命令：dev server（`http://127.0.0.1:4321`）+ `node scripts/test-upstream.mjs`（本地 OpenAI-compatible 测试替身，日志/输出明确标记）+ `node scripts/e2e-local.mjs`。

结果：**14/14 通过**：

1. 首次管理员 bootstrap / 已有管理员时登录（校验 201/409 分支）+ `/api/auth/me` + CSRF token
2. 配置 OpenAI-compatible Provider + `/api/ai/models` 显示模型且不泄露密钥
3. 文章创建 → 保存修订 → 发布 → 发布后继续保存草稿修订，`published_revision_id` 保持而草稿不泄漏
4. `/api/ai/chat` SSE：真实 pi-agent-core 循环 + 已注册工具 + 流式事件 + D1 conversation/run 持久化
5. 文章生成（真实 Agent 工具 `generate_article`）→ `generations` 草稿 → apply 为新的文章草稿
6. 页面生成 SSE：Schema 校验 → 保存页面生成草稿
7. 高风险工具被阻断为 `awaiting_approval` → 人类批准 → 精确工具执行 → 审批消费（`used_at`）
8. `/api/ai/abort` 中止运行并写入 D1 `aborted`
9. Haklex 代理 `/api/editor/ai/agent` 流式返回 `replace_node` 工具调用与终轮文本
10. `/api/editor/ai/{rewrite,continue,summarize,expand}` 返回经 Haklex 校验的 LiteXML 建议
11. 媒体上传 R2 + 公开读取内容
12. 插件列表暴露真实新工具 `seo_audit`，启用/禁用持久化
13. 声明式插件注册成功（仅安全别名一个内置工具）
14. 页面创建 → 修订 → 发布

D1 抽查（E2E 后）：

- `agent_runs`：`completed`、`awaiting_approval`、`aborted` 均存在；
- `agent_tool_calls`：`search_posts`、`generate_article` 成功；`update_site_config` 有被阻止失败与批准后成功记录；
- `approvals`：一条 `approved` 且 `used_at IS NOT NULL`；
- `site_settings.siteName = "Lumia Test Site"`（由测试工具真实写入）。

需要强调：模型响应来自本地测试上游，不是任何真实厂商模型；此 E2E 证明的是协议、运行时、工具、持久化与安全语义，不是真实模型效果。

### 7.5 浏览器实测（真实 Chrome + Playwright-core）

本环境 Chrome `159.0.8154.113`，Playwright-core `1.66.1`（通过既有 node_modules 使用，不加入 package.json；验证脚本在 ignored `.tmp/`）：

- 登录、`/admin`、文章/Provider/插件/审批/生成/页面/AI 对话页面加载；编辑器加载、输入正文并保存草稿成功。
- 编辑器选区 **AI Rewrite**：本地测试上游返回 `replace_node` → 出现 Diff Review 的 Reject/Accept → 点击 Accept 后版本 `v2 → v3`，正文为第 1 次改写；第二轮改写点击 Reject 后版本保持 `v3`，正文仍为第 1 次改写。`pageErrors: []`。
- `/admin`（AI 工作台主页，原 `/admin/ai`）：真实工具调用流式完成；`update_site_config` 出现审批卡片；点击“批准并继续执行”后执行成功、卡片消失，站点名写入 D1；`pageErrors: []`、`consoleErrors: []`。
- favicon 404 在初测出现，已给管理布局/登录/编辑页补 `<link rel="icon">`；最终测试 console error 为空。

### 7.6 与前期方案的实际差异/边界

1. **Queues**：未接入。任务要求的目标拓扑为 D1/KV/R2；没有 producer/consumer 或自定义 Worker entrypoint。长运行在同一次 Worker 请求内完成，受平台时间限制。
2. **人工审批**：实现的是服务端 ToolGuard 的高风险工具审批（`update_site_config` 为内置高风险工具），不是“每个写入工具都弹审批”。AI 写内容仅生成草稿/修订，发布由独立 admin API 显式调用；草稿应用（`/api/generations/:id/apply`）是用户动作，不需要审批记录。
3. **插件 UI 描述符**：`ui.toolViews`/`ToolViewDescriptor` 已建模并由 `PluginRegistry.uiForTool` 可读，但管理聊天没有按描述符做通用插件卡片渲染；现有 UI 为工具时间线/结果文本与页面 Schema 生成面板。不能声称已实现通用插件 UI 宿主。
4. **浏览器 Agent 审计**：Haklex 文档工具在浏览器执行，只产生模型调用审计；不写服务端 `agent_runs`/`agent_tool_calls`。服务端主 Agent 的所有工具执行才写这些表。
5. **真实 Provider**：仓库无真实 API Key；仅通过协议单测与真实本地 HTTP SSE 测试上游验证。没有真实 OpenAI/DeepSeek 等账号的调用证据。
6. **认证**：只有首位管理员 bootstrap 与 login/logout/me；没有公开注册、用户 CRUD、密码找回/OAuth。角色模型存在于 DB/权限层，但未提供管理 UI 创建 editor/viewer。
7. **媒体**：PNG/JPEG/WebP/GIF/AVIF/PDF，10MB，禁止 SVG；无删除/替换 API。
8. **限流**：KV best-effort，KV 失败回退 isolate 内存；不是强一致全局配额。普通 D1 API 无单独全局超时；模型 HTTP 请求默认 timeout 120s。
9. **部署准备**：`wrangler.jsonc` 的 D1/KV 仍为零占位 ID，`SITE_URL`/`ENVIRONMENT` 仍为本地值，部署前必须替换；部署手册已给出步骤。
