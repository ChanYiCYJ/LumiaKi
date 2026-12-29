# AGENTS.md — Lumiaki

本文件面向在本仓库继续工作的 AI Agent / 开发者。先读本文件，再读相关设计文档。

## 1. 项目定位

Lumiaki 是独立产品，不是 Lumia Chat 的前端壳。它结合：

- Astro SSR + React 19 + TypeScript Strict；
- Cloudflare Worker 内的同一套 SSR/API/AI Runtime；
- 服务端 pi-agent-core Agent Runtime；
- Haklex / Lexical 富文本编辑、渲染、LiteXML、AI Diff Review；
- D1 服务端持久化（不要使用 localStorage 作为业务数据层）。

## 2. 必读文档

- [README.md](README.md) — 快速开始、能力边界、已知限制。
- [ARCHITECTURE.md](ARCHITECTURE.md) — 模块边界与主流程。
- [docs/admin-ui.md](docs/admin-ui.md) — 管理后台 UI 重构：Token、壳层、页面与后台管理 API。
- [docs/architecture-audit.md](docs/architecture-audit.md) — 参考仓库结论、兼容性问题与修复。
- [docs/ai-core.md](docs/ai-core.md) — Agent 生命周期、预算、Provider、事件协议、上下文。
- [docs/plugin-system.md](docs/plugin-system.md) — 工具/插件/权限/审批/声明式 Manifest。
- [docs/haklex-integration.md](docs/haklex-integration.md) — 编辑器、渲染器、LiteXML、Diff Review 数据流。
- [docs/api.md](docs/api.md) — API 合约。
- [docs/cloudflare-deployment.md](docs/cloudflare-deployment.md) — D1/KV/R2、Secrets、部署、排障。
- [docs/lumia-studio-audit.md](docs/lumia-studio-audit.md) — Studio 前的数据归属/API/Haklex 审计与最小改动清单。
- [docs/lumia-studio.md](docs/lumia-studio.md) — Lumiaki Studio 真实前台画布、Settings 双向同步、首页模块与页面管理。

## 3. 常用命令

```bash
npm run dev                 # Astro dev (Workerd via Cloudflare Vite plugin)
npm run typecheck           # astro check + tsc --noEmit
npm run lint                # oxlint src tests scripts
npm test                    # Vitest
npm run build               # Astro + Cloudflare Worker production build
npm run check               # 以上四项
npm run version:show        # 查看 package.json 中的当前版本
npm run release -- patch    # 发布 patch 版本（提升版本、更新 CHANGELOG、检查、提交、打标签并推送）
npm run db:migrate:local
npm run db:migrate:remote   # 维护者生产配置 wrangler.production.jsonc
npm run db:migrate:test     # 维护者测试配置 wrangler.test.jsonc
node scripts/test-upstream.mjs  # 仅本地 OpenAI-compatible 测试替身
node scripts/e2e-local.mjs      # 需要 dev server + 测试替身
```

部署配置区分：`wrangler.jsonc` 是通用/一键部署模板，`wrangler.production.jsonc` 是维护者生产站点 `blog.yogofor.top`（`npm run deploy:prod`），`wrangler.test.jsonc` 是测试站点 `lumiaki.yogofor.top`（`npm run deploy:test`）。README 与 `docs/cloudflare-deployment.md` 有完整说明。

Windows 沙箱/受限环境如果 Workerd 报临时目录 `CreateDirectory` 拒绝访问，请使用 npm scripts（它们经 `scripts/run-local.mjs` 把 TEMP/TMP 指向 `.tmp/`），或手动将 `TEMP/TMP/TMPDIR` 指向工作区可写目录。不要因此修改生产 Worker 代码。

## 4. 不可破坏的架构边界

1. **`src/ai/**` 不直接访问 D1，不导入 React/编辑器组件。**
   - 通过注入的 ports / services 与外部交互：`ModelGateway`、`ToolServices`、`RunPersistencePort`、`ApprovalPort`、`DocumentCodecPort`。
   - 运行测试在 `tests/ai-core.test.ts`（真实 pi-agent-core + 测试 Model transport）。
2. **浏览器永远拿不到 Provider API Key。**
   - Provider Key 默认从 Worker env 的 `secretName` 读取；可选的后台保存值只以 AES-256-GCM 密文存于 `provider_credentials`，主密钥 `CREDENTIALS_ENCRYPTION_KEY` 只来自 Worker env。`model_providers` 仍只存 `secret_name`。
   - 不要新增返回密钥、Base URL 之外凭据字段的接口/日志。
   - 密钥明文只在 Worker 内解密；写接口必须 admin + CSRF + 限流，生产强制 HTTPS，审计元数据不得包含 Key。密文须绑定 Provider ID、Base URL 与 Secret 名称，变更后旧 Key 失效。
   - Provider URL 校验会拒绝内网/HTTP（除非显式本地开发标志）。
3. **服务端 AI 主路径**：`/api/ai/chat` → `AgentRuntime` → Tool Registry/Executor/Guard → Repositories。前端只消费统一 SSE 事件。
4. **Haklex 浏览器 Agent 路径**：浏览器执行文档工具，Worker 的 `/api/editor/ai/agent` 只做模型代理与 OpenAI SSE 转换；不要让浏览器直连 Provider。
5. **插件不执行任意代码。**
   - 禁止 `eval`、`new Function`、动态 import 不可信源码。
   - 第一阶段只支持可信内置插件和声明式 Manifest（工具只能 `toolRef` 到内置可信工具）。
   - Zod Tool Schema 必须走 `defineTool`，执行前二次校验。
   - 所有工具必须经过 `ToolGuard`；高风险操作必须人类审批。
6. **AI 不能直接覆盖正式文档。**
   - 服务器常规内容工具只创建 Draft / draft revision / generation；发布、删除与站点配置仅可通过 high_risk 工具执行，必须先获得与工具名/参数哈希/用户/会话绑定的人类审批，消费后不可重放。
   - 编辑器 AI 修改先进入 Haklex Diff Review；持久化前必须用 `projectAgentDiffNodesToFactualState`。
   - 接受才保存新 revision；拒绝不保存。不要绕过 `EditorAcceptanceSaver`。
   - Studio Pilot 的当前页作用域是服务端强制边界：`scopePageId`、请求级 `allowedTools` 与会话 `scope_page_id` 都不能只靠前端或提示词实现；`get_current_page` / `update_current_page` / `publish_current_page` 必须忽略模型提供的页面参数，只使用 `ToolContext.scopePageId`，更新只写草稿、发布仍经审批。
7. **所有业务写入必须经过 Repository/Service。**
   - 固定 SQL + Prepared Statement 参数绑定；禁止把用户输入拼接进 SQL。
   - API Key 明文不进普通 DB/JSON 字段；只允许通过 `provider_credentials` 的加密服务写入密文。
   - 编辑器和页面不要直接访问 D1；浏览器只通过 API。
8. **公开站只读已发布 revision。**
   - 公开 SQL 用 `published_revision_id`，不能读 `current_revision_id`（可能含未发布草稿）。
   - 不要改变 `src/server/blog/**` 的该语义。
9. **Haklex 版本固定为 `0.76.1`，Lexical 为 `0.54.x`。**
   - 优先使用已发布 `@haklex/*` 的真实 API；不要重写编辑器、工具栏、节点、Renderer、LiteXML parser 或 headless Markdown 转换。
   - 修改前先读 `node_modules/@haklex/.../dist/*.d.ts` 或 `.references/haklex/` 源码。
10. **Workerd 兼容性**
    - 不要依赖 Node `fs`/`process`/任意原生模块。
    - `@haklex/rich-litexml` 在 Worker 中选择 browser 出口，需要 `DOMParser`；`src/modules/editor/adapters/document-adapter.ts` 已用 `linkedom/worker` 补齐。不要删掉这个适配并假设 Workers 有 DOMParser。
    - 只在服务端导入 LiteXML/Headless；不要将 `rich-editor`/`rich-compose` 编辑器包带进 Worker bundle。

## 5. 如何扩展

### 新增 Provider

1. 在 `src/ai/providers/provider-registry.ts` 增加非敏感默认配置（id/name/kind/baseUrl/secretName/models）。
2. OpenAI-compatible 协议已由 `OpenAICompatibleClient` 支持；仅在协议差异无法用配置表达时扩展客户端。
3. Provider 信息进入 `/api/ai/models`、`/api/ai/providers`；密钥通过 Worker Secret 或后台加密凭据解析，二者都不得返回浏览器。
4. 加测试：可用性/缺密钥/URL 校验/不泄露密钥。参考 `tests/server-integration.test.ts` 与 `tests/provider-credentials.test.ts`。

### 新增内置 Tool

1. 在 `src/ai/tools/builtin/*.ts` 用 `defineTool({ name, description, pluginId, inputSchema: z.object(...), risk, permissions, execute })` 定义。
2. 在对应内置插件（`src/ai/plugins/builtin/index.ts`）的 `tools` 中注册；插件 `permissions` 必须覆盖工具权限。
3. Tool 的 `execute` 通过 `ctx.services` 访问业务服务，不能直接访问 D1；结果失败用 `errorResult` 或抛错。
4. 更新 `docs/plugin-system.md` 与测试。

### 新增声明式插件

通过 `POST /api/plugins/declarative`（管理员）注册 manifest；只能 `toolRef` 到已有可信工具，不能带源码。参考 `docs/plugin-system.md` 示例。

### 新增页面区块类型

1. `src/ai/generators/schema-generator.ts` 的 Zod schema / `PAGE_SECTION_CATALOG`。
2. `src/server/services/page-render.ts` 转换为渲染模型（richText 需要 LiteXML→Lexical）。
3. `src/components/pages/PageSchemaRenderer.tsx` 与对应 CSS Module 渲染。
4. 更新 `src/ai/tools/builtin/page.ts` 的允许 section 列表与测试。

### 修改编辑器 AI 工作流

先理解 `docs/haklex-integration.md`：

- 浮动工具栏按钮 → `AGENT_PIN_SELECTION_COMMAND` → `useAgentLoop.run()` → proxy transport；
- `/api/editor/ai/agent` → `streamEditorCompletion` → Model Gateway；
- `DiffReviewOverlayPlugin` → store `acceptReviewBatch` / `rejectReviewBatch`；
- `EditorAcceptanceSaver` 监听 accepted 条目，待 diff 节点物化后持久化 new revision。

不要直接对正式文档执行模型输出。

## 6. 测试要求

每次改动至少运行：

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

重要模块需加单测：

- 预算/生命周期/Abort：`tests/ai-core.test.ts`
- Provider SSE 解析/重试/中止：`tests/openai-stream.test.ts`
- 统一事件协议/SSE：`tests/streaming.test.ts`
- LiteXML/Headless/Page Schema/上下文压缩：`tests/document-context.test.ts`
- Auth/Content 版本/Provider/Approval/Generation 集成：`tests/server-integration.test.ts`
- 公开只读 SQL 边界：`tests/repositories.test.ts`
- 后台管理（文章分页/批量、分类标签、站点设置）：`tests/admin-management.test.ts`
- 账号角色/附加权限/头像/最后管理员保护、令牌作用域上限与实时角色校验：`tests/accounts.test.ts`
- GitHub OAuth 登录绑定（state 签名、绑定/登录/冲突/解绑/错误映射）：`tests/github-oauth.test.ts`
- Provider Key 服务端加密存储、绑定/失效/不回显：`tests/provider-credentials.test.ts`
- Gitalk token 代理读取后台凭据、换码与错误映射：`tests/gitalk-token.test.ts`

浏览器/E2E 验证：

- API：`scripts/e2e-local.mjs`（本地测试上游；需 dev server）。
- 浏览器验证使用 Playwright-core + 系统 Chrome（本环境 v159）。若修改编辑器 AI、Diff Review、自动保存逻辑，应至少重新验证：
  - 选中文字 → AI Rewrite → 接受 → 新版本；
  - 再次改写 → 拒绝 → 版本不变且原文不变；
  - AI 对话工具调用与审批继续执行。
- **绝不要**把测试替身返回的文本当作真实模型能力写进产品文案。

## 7. 数据迁移与本地状态

- 迁移文件按编号递增，已用 migration 不要修改；新增变更写新文件。
- 本地 `.wrangler/`、`.dev.vars`、`.tmp/`、`.references/` 都是 ignored；不要把测试记录或密钥带入提交。
- 本地 E2E 会创建测试账号/Provider/文章。若需要干净本地状态，可删除 `.wrangler/` 后重新执行 `npm run db:migrate:local`（然后可选 seed）。
- `.references/` 只用于阅读参考仓库；不要从其中复制 localStorage/浏览器直连架构。

## 8. 当前已知限制（更新前先看 README）

- 未接入 Cloudflare Queues（目标拓扑只用了 D1/KV/R2）。
- 插件 UI 描述符已建模但尚未在管理 UI 中做按描述符的通用渲染。
- 没有真实 Provider 凭据的仓库内验证；E2E 使用测试替身。
- 认证为单站点 bootstrap 模型，无公开注册/找回密码/账号删除/修改登录邮箱；可选 GitHub OAuth 仅用于已绑定现有账号登录（不自动注册/自动绑定，不保存 GitHub access token），子账号由管理员在 `/admin/accounts` 创建（角色与 `agent:configure` 附加权限），Skill 令牌按所属账号角色限制作用域并实时校验角色。
- 评论数据模型/审核接口尚未提供；`/admin/comments` 展示 Gitalk 接入状态、仓库入口和引导，不提供站内评论列表。可选 Gitalk 评论区可在文章编辑器按篇启停（`metadata.commentsEnabled`，缺省启用），也作为 Studio 的 `comments` 页面区块复用同一份站点配置（每页最多一个，未配置时不渲染）；评论数据仍在 GitHub Issues，其 Client Secret 按 Gitalk 设计会下发浏览器，必须使用专用 OAuth App，不能填写 PAT 或复用登录用 OAuth App。
- 公开前台站点身份现在由 `site_settings` 驱动（仅缺失时回退 `src/config/site.ts`）；`/admin/studio` 的全局字段通过现有 Settings API 写入同一份数据。Home 模块使用现有 `pages` 表中保留 slug `home-modules`，不新建内容表。Studio 尚未实现“设为任意页面为首页”；Studio Pilot 位于右侧属性面板的「Pilot」标签，只操作当前页面 Schema，文章正文的 Diff Review 仍在文章编辑器的文章 Pilot 中完成。

如果修改这些内容，请同时更新 README、ARCHITECTURE 与对应 docs。
