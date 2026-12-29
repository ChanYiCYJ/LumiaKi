# Lumia Blog

**AI-Native Personal Blogging Platform**

Lumia Blog 将公开博客、Haklex 富文本编辑器和可追踪的服务端 AI Agent 放在同一个 Cloudflare Worker 中。它不是聊天套壳：模型只在 Worker 内通过 Model Gateway 调用，AI 的常规内容写入先成为 Draft 或 Diff Review；发布、删除、站点配置等高风险操作必须经过人类批准，所有运行与内容版本都保存在 D1。

> 当前仓库不包含任何真实 Provider API Key。未配置 Worker Secret 时，模型会在 `/api/ai/models` 中明确标记为不可用，不会伪造响应。本地 E2E 使用明确标记的确定性测试上游（`scripts/test-upstream.mjs`），不将其冒充为生产模型。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/ChanYiCYJ/LumiaKi)
[![CI](https://github.com/ChanYiCYJ/LumiaKi/actions/workflows/ci.yml/badge.svg)](https://github.com/ChanYiCYJ/LumiaKi/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/ChanYiCYJ/LumiaKi?display_name=tag&sort=semver)](https://github.com/ChanYiCYJ/LumiaKi/releases)

## 一键部署到 Cloudflare

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/ChanYiCYJ/LumiaKi)

点击按钮后，Cloudflare 会将本仓库克隆到你的 GitHub 账号，并在你的 Cloudflare 账号中自动创建 D1 / KV / R2 资源、构建并部署 Worker。仓库需要是公开的；R2 需先在 Cloudflare 账号中开通（可能需要绑定支付方式）。

部署时请在 Cloudflare 的构建配置中确认：

- **Build command**：`npm run build`
- **Deploy command**：`npm run deploy`（Cloudflare 通常会从 `package.json` 自动填入）。该脚本会执行 `wrangler d1 migrations apply DB --remote` 并运行 `wrangler deploy`。

部署完成后至少配置以下变量/Secret：

| 名称 | 说明 |
| --- | --- |
| `ADMIN_BOOTSTRAP_TOKEN` | 足够长的随机字符串，用于在 `/login` 创建首位管理员；初始化后请轮换或删除 |
| `SITE_URL` | 你的实际访问地址（如 `https://lumia-blog.<your-subdomain>.workers.dev`），用于站点设置、RSS、Gitalk 等 |
| `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` 等 | 可选；模型 Provider 密钥，也可稍后在 `/admin/providers` 配置对应的 Worker Secret |

> 按钮使用的 `wrangler.jsonc` 是通用模板（资源 ID 为占位值，Cloudflare 会自动替换）。仓库维护者现有生产部署的独立资源与自定义域配置在 `wrangler.production.jsonc`，使用 `npm run deploy:prod` 部署，两者互不影响。手动创建资源与部署步骤见 [Cloudflare 部署文档](docs/cloudflare-deployment.md)。

## 已实现的能力

### 公开站点

- 首页、文章列表、文章详情、归档、分类、标签、搜索、关于、RSS、sitemap。
- 文章从 D1 的 `published_revision_id` 读取，草稿/未发布修订不会泄漏到公开页面。
- 公开文章渲染使用 Haklex `RichRenderer`（复用 `@haklex/rich-compose`、`@haklex/rich-renderer-codeblock`、`@haklex/rich-renderer-mermaid`）。
- 可选演示内容由 `scripts/generate-seed.mjs` 生成，不会由应用自动加载。
- **全站动效系统**：Astro `ClientRouter` + Motion 滚动揭示 + 统一动效 token；页面淡出/进入、Hero 分层显现、卡片错峰与 Hover、文章正文/目录/阅读进度、导航指示器、移动菜单、搜索面板、Tooltip/按钮/输入框反馈；支持 `prefers-reduced-motion`。详见 [docs/motion-system.md](docs/motion-system.md)。
- **可选 Gitalk 评论区**：文章详情页底部可接入 GitHub Issues 评论；后台 **Settings → Gitalk** 可配置并启停（保存到 `site_settings`），`GITALK_*` 环境变量作为兜底。未配置或未启用时不渲染、不加载其 JS。详见 [docs/gitalk-comments.md](docs/gitalk-comments.md)。

### 管理后台

- 首次启动管理员、登录、HttpOnly Session Cookie、CSRF Token、退出登录。
- 新的管理壳层：左侧可折叠侧栏（桌面 64px 图标栏 / 移动端抽屉）、统一页头、Modal、空状态、分页与骨架屏；视觉 Token 直接复用公开站的 Haklex 主题。
- 后台主页即统一 AI 工作台；Posts（搜索 / 状态与分类筛选 / 分页 / 批量发布与删除）、Editor（顶栏保存状态、右侧文章设置与 AI 助手 tab）、Categories、Tags、Media（搜索 / 类型筛选 / 预览 / 上传入口）、Pages、Comments 空状态与 Settings（六组设置导航）。
- 文章列表、创建草稿、Haklex 编辑器、文章设置、保存修订、发布、预览、版本历史 API。
- Haklex **RichEditor**：格式化工具栏、Slash Menu、Block Handle、Floating Toolbar、图片/表格/Embed、LiteXML Paste。
- AI 侧栏使用 Haklex **AgentPanel / ChatPanel / UseAgentLoop**：
  - 选中文字后点击浮动工具栏的 **AI Rewrite**（也支持内置 **Ask AI**）。
  - 文档工具 `insert_node` / `replace_node` / `delete_node` / `search_document` 在浏览器端形成 Diff Review。
  - 接受后自动生成新版本；拒绝不修改原文。AI 预览不会写入正式文档。
- Schema 驱动页面：新建页面、AI 生成页面草稿、JSON Schema 编辑、发布、预览、公开 `/pages/:slug`。
- AI 工作台（后台主页 `/admin`）：对话历史直接并入后台主侧栏（新建、选择、重命名、删除、恢复；搜索默认收起为小图标按钮）；主区域只保留统一胶囊消息框、消息流与四个极简管理按钮。历史不显示时间文字。支持 Markdown、代码块、图片/PDF 附件（粘贴或拖放）、SSE 流式输出、轻量执行状态、停止生成、对话内高风险审批与历史执行轨迹。
- Drafts、Approvals、Plugins、Providers 不再占据主侧栏或作为独立工具页展示，统一收进 AI 工作台的四个小按钮，点击后展开紧凑面板；旧 `/admin/generations`、`/admin/approvals`、`/admin/plugins`、`/admin/providers` 均 302 到对应面板。
- 统一 Agent 控制入口：通过同一个消息框完成文章查询/创作/修改/发布/删除、分类标签创建、媒体检索、站点配置、SEO 审计与博客概览；发布、删除与站点配置在 ToolGuard 中要求人类审批。
- Provider 配置：OpenAI / DeepSeek / Kimi / Qwen / GLM 与自定义 OpenAI-compatible；API Key 只通过 Worker Secrets / `.dev.vars` 提供。
- 插件管理：查看工具与权限、启用/停用、声明式 Manifest 注册。
- 生成草稿管理：流式生成文章、应用为草稿文章、丢弃；页面生成器直接保存为草稿页面。
- 审批中心：查看待确认与已批准但未执行的操作，批准/拒绝，并回到原对话继续执行。

### AI Core

- 基于 `@earendil-works/pi-agent-core` 的服务端 Agent Runtime。
- 统一 Model Gateway、OpenAI-compatible 流式协议、工具调用累计、Usage、超时、取消、错误处理。
- 生命周期、执行预算、上下文裁剪/压缩、动态 System Prompt、工具权限守卫、插件生命周期。
- 统一 Agent SSE 事件协议，前端不依赖 pi-agent-core 内部事件。
- D1 持久化 conversation、message、agent_run、agent_tool_call、approval、audit_log、revision、generation。
- 跨 isolate 的中止通过 D1 `abort_requested` 轮询；同 isolate 通过 AbortRegistry 立即中止。

## 快速开始

### 前置条件

- Node.js **>= 22.23.4**（本次在 Node 26.8.1 / Windows 11 验证）
- npm 11+
- 本地开发无需预先创建 Cloudflare 资源；Wrangler 会使用本地 D1/KV/R2 模拟

### 1. 安装依赖

```bash
npm install
```

### 2. 配置本地环境变量

复制 `.env.example` 为 `.dev.vars`，至少设置：

```ini
ADMIN_BOOTSTRAP_TOKEN=请替换为足够长的随机字符串
ENVIRONMENT=development
SITE_URL=http://localhost:4321
SITE_NAME=Lumia Blog
ALLOW_INSECURE_PROVIDER_URLS=true
```

`ALLOW_INSECURE_PROVIDER_URLS=true` 只应在本机测试 HTTP/localhost 测试上游时启用；生产环境必须移除或设为 `false`。

### 3. 初始化本地 D1

```bash
npm run db:migrate:local
```

可选：加载演示内容和编辑器内容（仅本地验证；不会自动执行）：

```bash
npm run seed:generate
npm run db:seed:local
```

演示数据是静态 fixture，不是模型输出。若不需要演示内容，可以跳过。

### 4. 启动

```bash
npm run dev
```

打开 <http://localhost:4321>：

- 若 D1 中没有用户，访问 `/login` 会出现「初始化管理员」表单，使用 `.dev.vars` 中的 `ADMIN_BOOTSTRAP_TOKEN` 创建第一位管理员。
- 登录后进入 `/admin`。

> Windows 沙箱环境下 Workerd 可能无法使用系统临时目录。项目脚本通过 `scripts/run-local.mjs` 将 `TEMP/TMP` 指向工作区 `.tmp/`；正常 Windows/Unix 环境不受影响。

### 5. 配置一个真实模型

推荐在 Provider API Key 配置完成后才在后台启用真实 Provider：

```bash
# 以 DeepSeek 为例
npx wrangler secret put DEEPSEEK_API_KEY
```

本地开发则把密钥写进 `.dev.vars`（该文件已被 `.gitignore` 忽略）：

```ini
DEEPSEEK_API_KEY=sk-...
```

然后打开 `/admin/providers`：

1. 选择已有内置 Provider 并点击「编辑」，或使用 `openai-compatible` 类型新增 Provider。
2. Base URL 必须是 Provider 的 OpenAI-compatible 根路径（通常以 `/v1` 结尾）。
3. `Worker Secret 名称` 只填上面设置的变量名（如 `DEEPSEEK_API_KEY`），**不是** API Key 本身；不要在这里粘贴 `sk-…` 密钥。界面会拒绝不符合变量名格式的值。
4. 模型 ID、Context Window、Max Output 等按该 Provider 的模型配置填写。
5. 保存。只有 `enabled=true` 且对应 Secret 已存在时，模型才会被标记为 `available=true`。

API Key 不会进入 D1、日志或浏览器响应；D1 只保存 Secret 名称。

## 版本管理与发布

项目遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)：`package.json#version` 是唯一版本来源，`package-lock.json` 由脚本同步，用户可见的变更记录在 [CHANGELOG.md](CHANGELOG.md)。

- 查看当前版本：`npm run version:show`
- 校验版本一致性：`npm run version:check`（CI 与 Release 工作流都会验证 Git 标签与 `package.json` 是否匹配）
- 应用内可观测性：`GET /api/version` 返回 `{ name, version, tag, releaseUrl, repositoryUrl }`；所有正常响应带 `X-Lumia-Version` 响应头；公开页脚与后台顶栏显示版本号并链接到对应的 GitHub Release。

发布新版本：

```bash
# 1. 先将本次变更写入 CHANGELOG.md 的 "## [Unreleased]" 段落
# 2. 执行发布（可选 patch / minor / major 或显式 x.y.z）
npm run release -- patch
```

`npm run release` 会在干净的工作区中：提升 `package.json` 版本并同步 `package-lock.json` → 把 `[Unreleased]` 提升为 `[x.y.z] - 日期` → 运行 `npm run check` → 提交 `chore(release): vX.Y.Z` → 创建附注标签 `vX.Y.Z` → 推送提交与标签。推送标签后，[`.github/workflows/release.yml`](.github/workflows/release.yml) 会再次校验版本、运行检查，并根据 `CHANGELOG.md` 创建 GitHub Release。可用 `--skip-checks` 跳过本地检查，或用 `--no-push` 只在本地生成提交与标签。

CI 由 [`.github/workflows/ci.yml`](.github/workflows/ci.yml) 执行：在 push 到 `main` 及 Pull Request 时运行 `typecheck`、`lint`、测试与构建。

## 本地 E2E 与浏览器验证

### 确定性测试上游

仓库包含一个仅用于本地测试的 OpenAI-compatible 上游：

```bash
node scripts/test-upstream.mjs
```

它监听 `http://127.0.0.1:4010/v1`，生成带「本地测试上游」标识的文本、工具调用和 LiteXML/JSON；**它不是真实模型**。

本地配置示例：

```ini
ALLOW_INSECURE_PROVIDER_URLS=true
CUSTOM_OPENAI_API_KEY=local-test-key
```

在 `/admin/providers` 新增：

- Provider ID: `local-test`
- Kind: `openai-compatible`
- Base URL: `http://127.0.0.1:4010/v1`
- Secret name: `CUSTOM_OPENAI_API_KEY`
- Model ID: `lumia-test-model`

启动开发服务器后运行：

```bash
npm run dev
# 另一个终端
node scripts/e2e-local.mjs
```

`scripts/e2e-local.mjs` 使用真实 Worker API、真实 pi Agent 循环和真实 D1，覆盖 14 项：管理员初始化/登录、Provider/模型可用性、文章草稿与发布版本、Agent 流式工具调用与持久化、文章生成与应用、页面生成、高风险审批与消费、Abort、Haklex 代理工具调用、编辑器结构化改写接口、R2 媒体上传/读取、插件启用停用、声明式插件注册、页面 CRUD。

### 自动化检查

```bash
npm run typecheck   # astro check + tsc --noEmit
npm run lint        # oxlint
npm test            # Vitest
npm run build       # Astro production build, Cloudflare Worker target
npm run check       # 以上四项依次执行
```

本次最终验证结果见 [docs/implementation-report.md](docs/implementation-report.md)。

## 目录结构（核心）

```text
src/
├── ai/                         # 独立 AI Core（无 D1、无 React 编辑器依赖）
│   ├── agent/                  # Planner / Executor / Factory / Context
│   ├── context/                # 会话、站点、内容上下文与裁剪
│   ├── generators/             # 文章、页面、Schema、文档生成
│   ├── plugins/                # 插件协议、生命周期、声明式 loader
│   ├── prompts/                # 动态 System Prompt 组装
│   ├── providers/              # Provider Registry、Model Gateway、SSE client
│   ├── runtime/                # pi Agent Runtime、预算、Abort、事件
│   ├── streaming/              # 统一 SSE 协议
│   ├── tools/                  # Zod Tool、注册表、守卫、执行器、内置工具
│   └── types/                  # 强类型协议
├── modules/editor/             # Haklex 适配层（不直接访问 DB）
│   ├── adapters/               # editor/renderer/document codec
│   ├── components/             # BlogEditor、Sidebar、Toolbar、Preview、Diff bridge
│   ├── schema/                 # Editor 配置与默认状态
│   ├── services/               # Document / Revision / AI 客户端服务
│   └── types/
├── server/
│   ├── db/                     # D1 Repository（固定 SQL + Prepared Statement）
│   ├── http/                   # API handler、错误、Cookie、限流
│   ├── services/               # 业务与 AI 依赖装配、Auth、Approval、Generation…
│   ├── validation/             # API Zod Schema
│   └── blog/                   # 公开站只读 SQL Repository
├── pages/
│   ├── admin/                  # 管理后台
│   ├── api/                    # 全部 Worker API 路由
│   ├── preview/                # 需要登录的草稿预览
│   └── …                       # 公开站点页面
├── components/                 # 公开站点与管理 UI 组件
├── styles/                     # 公开站与后台样式
├── middleware.ts               # 请求追踪、认证、后台页面保护、安全响应头
└── …
migrations/                     # D1 migration 0001–0004
tests/                          # Vitest 单元、协议与 SQLite/D1 集成测试
scripts/                        # 本地启动辅助、seed、E2E 与测试上游
docs/                           # 架构、AI Core、插件、Haklex、部署与 API 文档
.github/workflows/              # CI（typecheck/lint/test/build）与标签驱动的 GitHub Release
CHANGELOG.md                    # Keep a Changelog 格式的版本变更记录
wrangler.production.jsonc       # 维护者现有生产部署（独立资源与自定义域）
```

## 数据与安全语义

- **会话认证**：随机 32 字节 Session Token，仅在 D1 保存 SHA-256 哈希；Cookie 为 `HttpOnly; SameSite=Lax`，HTTPS 下附加 `Secure`。
- **密码**：PBKDF2-HMAC-SHA256，150,000 次迭代 + 随机盐。
- **CSRF**：登录后的写操作必须带 `X-CSRF-Token`；存在 `Origin` 时校同源。
- **权限**：`admin` / `editor` / `viewer`；只读运行不提供写工具，`ToolExecutor` 二次校验。
- **高风险操作**：`update_site_config`、`publish_post`、`publish_page`、`delete_post` 等需要审批；审批绑定用户、会话、工具名与参数哈希；执行成功后写入 `used_at`，不可重放。会话删除会使关联的未决/未消费审批失效。
- **AI 写入**：文章 `create_post/update_post` 只产生 draft/draft revision；`generate_article` 进入 `generations`；页面生成直接产生 draft 页面。发布与删除只能由经人类审批的高风险工具执行，普通聊天不会自动发布。
- **内容格式**：主存储 Lexical JSON；LiteXML 作为 AI 交换格式；Markdown 作为导出格式，三者分列保存并由 Document Service 转换。
- **版本**：每次保存/接受 AI 编辑产生新的不可变 `post_revisions`/`page_revisions` 版本；发布只切换 `published_revision_id`。

## 文档索引

- [架构审计与兼容性记录](docs/architecture-audit.md)
- [公开前台实现报告（Haklex 复用、页面、数据与验证）](docs/public-frontend.md)
- [管理后台 UI 重构报告（设计 Token、壳层、页面、API 与验证）](docs/admin-ui.md)
- [系统架构](ARCHITECTURE.md)
- [AI Core 设计与扩展](docs/ai-core.md)
- [插件与工具系统](docs/plugin-system.md)
- [Haklex 编辑器集成](docs/haklex-integration.md)
- [Cloudflare 部署与配置](docs/cloudflare-deployment.md)
- [API 文档](docs/api.md)
- [全站页面转场与微交互动效](docs/motion-system.md)
- [Gitalk 评论系统接入](docs/gitalk-comments.md)
- [实现与验证报告](docs/implementation-report.md)
- [贡献者/Agent 指南](AGENTS.md)

## 已知限制与未解决项

1. **没有真实 Provider 凭据的环境验证**：本仓库和本次验证未包含 OpenAI/DeepSeek/Kimi/Qwen/GLM 的真实 API Key。真实模型可用性需要你配置 Secret 后验证；E2E 只证明服务端协议、Agent、工具、持久化和安全边界，并明确使用了本地测试上游。
2. **Cloudflare Queues 尚未接入**：当前拓扑使用 D1 + KV + R2；没有添加 Queue producer/consumer，也没有自定义 Worker entrypoint。异步任务（批量索引、长任务队列）应在后续通过 Cloudflare Queues + 独立 consumer worker 接入。详见部署文档。
3. **插件 UI 描述符**：插件协议可以声明 `ui.toolViews` 和 `ToolViewDescriptor`，内置工具也声明了视图类型；但管理后台工作台目前只渲染轻量执行轨迹、审批面板与最终 Markdown，尚未实现按描述符渲染的通用插件卡片渲染器。不会执行插件提供的任意 React/JS 代码。
4. **认证范围**：当前是单站点/首位管理员 bootstrap 模型，没有公开注册、邮箱验证、找回密码或 OAuth。适合个人博客/小团队；多租户/公开协作需扩展 users/roles 与邀请流程。
5. **媒体限制**：上传允许 PNG/JPEG/WebP/GIF/AVIF/PDF，最大 10MB；SVG 被禁止以降低同源脚本风险。
6. **评论功能尚未启用**：没有评论表、评论 API 或审核接口；因此 Agent 的博客概览会明确返回“评论不可查询”，不会伪造最近评论。
7. **限流**：KV 限流是 best-effort；KV 最终一致性/跨 isolate 场景下可能短暂放宽。生产可按需叠加 Cloudflare Rate Limiting。
8. **超时**：模型请求有服务端超时（默认 120s）与 Abort；普通 D1 API 依赖平台/数据库超时，没有额外的全路由硬超时包装。
9. **Seed/demo 数据**：`seed/demo.sql` 是静态演示内容，不是 AI 生成内容；不随 migration 自动加载。
9. **评论与站点设置边界**：当前没有评论表或评论 API；后台 Comments 页面提供真实的待审核/已通过/垃圾评论空状态，不伪造数据或无效操作。后台 Settings 只持久化现有 `site_settings` 键；公开前台的站点名称/描述/社交链接仍读取 `src/config/site.ts`，且后台保持浅色主题；这是本次不改变前台视觉与内容的边界。
10. **Gitalk 凭据与安全**：评论区需要专用 GitHub OAuth App 和公开 Issues 仓库；Gitalk 1.8.0 会把 OAuth client secret 暴露在浏览器中（其设计），且带有较旧的浏览器依赖。本仓库没有配置真实 GitHub 凭据，真实登录/评论发布需配置后验证。若未配置 `GITALK_*` 或未在后台启用，文章页不显示评论区。
11. **动效取舍**：文章正文的滚动 reveal 只作用于 hydration 时位于折叠线以下的直接子块，避免让 SSR 正文等待 JS 或产生 hydration mismatch；浏览器原生 View Transition 视觉层被关闭，由项目自定义淡出/进入控制。

## License

本项目代码按仓库实际用途使用；参考实现 Lumia Chat（MIT）与 Haklex（MIT）的许可证与版权归各自作者所有。Lumia Blog 为独立产品，不依赖 Lumia Chat 运行。
