# Lumiaki 实施与验证报告

日期：2026-12-29（Asia/Hong_Kong）  
工作区：`E:\LumiaKi`  
结论：在空工作区完成了 Lumiaki 的公开站、管理后台、服务端 AI Core、D1 持久化、Haklex 编辑器集成、API 与文档，并通过了最终静态检查、单元/集成测试、生产构建、14 项本地 E2E 和真实 Chrome 交互验证。仍存在下文明确列出的限制，未将其描述为已完成。

## 1. 构建结果概览

| 交付面 | 状态 | 主要位置 |
| --- | --- | --- |
| 架构审计与兼容性验证 | 完成；记录了一次真实 Workerd 故障及修复 | [architecture-audit.md](architecture-audit.md) |
| 公开博客前台（首页、文章、归档、分类、标签、搜索、关于、RSS、sitemap） | 完成并通过构建/页面检查 | `src/pages/`、`src/components/blog|article|seo/`、`src/server/blog/` |
| 服务端 AI Core（Provider Gateway、pi Agent Runtime、预算、Abort、工具、插件、Prompt、生成器、SSE） | 完成 | `src/ai/`（67 个源文件） |
| D1 持久化与迁移 | 完成；3 个迁移 | `migrations/`、`src/server/db/` |
| 认证/内容/页面/媒体/审批/生成等业务服务 | 完成 | `src/server/services/`、`src/server/http/` |
| HTTP API | 37 个路由文件（含 5 个公开博客 API） | `src/pages/api/` |
| Haklex 编辑器与 AI Diff Review | 完成并通过 Chrome 交互验证 | `src/modules/editor/` |
| 管理后台 | 完成并通过浏览器检查 | `src/pages/admin/`、`src/components/admin/` |
| 测试 | 8 个测试文件 / 43 个测试通过 | `tests/` |
| 文档 | README、AGENTS、ARCHITECTURE、8 篇 docs | 根目录与 `docs/` |

工作区从空目录构建。保留了协作过程中形成的公开前台实现、`docs/public-frontend.md`、seed 脚本与公开站测试；没有用本地测试数据自动填充应用。

## 2. 目录结构

```text
E:\LumiaKi
├─ README.md                    快速开始、能力、限制、文档索引
├─ AGENTS.md                    仓库开发/架构约束
├─ ARCHITECTURE.md              运行时拓扑与模块流程
├─ astro.config.mjs             Astro + Cloudflare/React/Tailwind
├─ wrangler.jsonc               Worker、D1/KV/R2、vars
├─ package.json / package-lock.json
├─ tsconfig.json / vitest.config.ts / oxlint.config.json
├─ .env.example                 env 变量说明；真实密钥不入库
├─ .dev.vars                    本地验证用（ignored）
├─ migrations/                  0001–0003 D1 迁移
├─ seed/                        demo.sql（可选演示数据）
├─ public/                      favicon、图片、robots
├─ scripts/
│  ├─ run-local.mjs             Windows 临时目录适配
│  ├─ test-upstream.mjs         本地 OpenAI-compatible 测试替身（非真实模型）
│  ├─ e2e-local.mjs             14 项真实 Worker E2E
│  └─ generate-seed.mjs         生成可选演示 SQL
├─ src/
│  ├─ ai/                       Provider/Agent/Runtime/Tools/Plugins/Prompts/Generators/SSE
│  ├─ modules/editor/           Haklex 适配器、组件、服务、schema、类型
│  ├─ server/                   env、HTTP、db 仓储、业务服务、校验、公开站数据访问
│  ├─ components/               admin、article、blog、pages、seo 等 React 组件
│  ├─ layouts/                  AdminLayout、公开布局
│  ├─ pages/                    Astro 页面与 /api 路由（含公开站）
│  ├─ lib/                      客户端 SSE、内容类型/搜索等前端工具
│  └─ styles/                   admin/公开站样式
├─ tests/                       ai-core、provider SSE、流、文档/Haklex、D1 集成、公开站
├─ docs/                        本文档、AI Core、插件、Haklex、API、部署、公开前台、审计
└─ .references/                 参考仓库（ignored，不属于交付运行代码）
```

## 3. 核心实现说明

### 3.1 服务端 AI Core

- **Provider**：`src/ai/providers/` 实现 OpenAI-compatible fetch/SSE 客户端、Model Gateway、Provider Registry（OpenAI/DeepSeek/Kimi/Qwen/GLM/自定义）、模型可用性、URL/Secret 校验、usage、取消与超时。密钥只来自 Worker env，HTTP 客户端经 Model Gateway 注入测试 transport。
- **Runtime**：`src/ai/runtime/agent-runtime.ts` 使用真实 `@earendil-works/pi-agent-core` `Agent`，带生命周期、事件翻译、Fast/Auto/Deep 预算、主动收尾、AbortRegistry + D1 abort 轮询、上下文裁剪和工具守卫。没有用自写的假 Agent 循环替代 pi；本地测试通过脚本化模型 transport 驱动真实 pi 循环。
- **Tools/Plugins**：Zod `defineTool` + Registry/Executor/Guard；6 个内置插件、16 个工具；高风险 `update_site_config` 必须人工审批；声明式 Manifest 只能安全别名内置工具。详见 [plugin-system.md](plugin-system.md)。
- **生成器**：文章/页面/Schema/Document 生成器，文章与页面生成均先保存 `generations` 草稿，再由人类 apply；从 LiteXML 到 Lexical、Markdown、Schema 校验全部走 Haklex/真实转换。
- **SSE**：统一 `AgentEvent` 协议 12 种事件，`stream-adapter.ts` 输出 SSE、15s keep-alive、取消/错误/终态关闭。协议见 [ai-core.md](ai-core.md)。

### 3.2 持久化

迁移：

1. `migrations/0001_initial_schema.sql`（10,257 字节）：users、sessions、posts、post_revisions、pages、page_revisions、categories、tags、post_tags、conversations、messages、agent_runs、agent_tool_calls、model_providers、model_configs、plugins、plugin_settings、plugin_permissions、media、generations、audit_logs、site_settings、approvals 及索引。
2. `migrations/0002_default_site_settings.sql`：默认站点配置。
3. `migrations/0003_approval_used_at.sql`：审批消费时间，防止批准重放。

`src/server/db/` 内每个 Repository 使用固定 SQL + 绑定参数；AI Core 只通过端口/服务接口访问数据。内容版本以 `current_revision_id`（最新管理员修订）与 `published_revision_id`（公开唯一可读）分离；发布是 admin 显式动作。

### 3.3 Haklex

- 使用 `0.76.1` 的 `RichEditor`/`composeEditor`、`RichRenderer`、`LiteXML`、`AgentPanelPlugin`、`AgentSelectionPinPlugin`、`useAgentLoop`、`AgentDiffEditNode`、`DiffReviewOverlayPlugin`、`projectAgentDiffNodesToFactualState`。
- `BlogEditor.tsx` 真实驱动 `AI Rewrite`（pin selection → agent loop → 本地代理 → Diff Review）与 Chat；`EditorAcceptanceSaver` 只在 accepted diff 物化后保存新修订，拒绝不保存。
- 服务端 `document-adapter.ts` 使用 Haklex `rich-litexml` + `rich-headless` 做 LiteXML↔Lexical↔Markdown；Workerd 缺 DOMParser 时用 `linkedom/worker` 补齐（仅服务端全局 polyfill，未改 Haklex）。
- 细节见 [haklex-integration.md](haklex-integration.md)。

### 3.4 API 与 UI

API 覆盖认证、文章、页面、媒体、AI 对话/中止/模型/Provider、生成、审批、对话查询、编辑器 AI 代理与结构化编辑、插件；公开博客 API 5 个。完整合约见 [api.md](api.md)。

管理 UI 覆盖登录、Dashboard、文章列表/编辑/Haklex、页面、AI 对话（SSE、停止、工具时间线、审批卡片、模型/权限）、Provider、生成草稿、插件、审批、预览。详见 [README.md](../README.md)。

### 3.5 文档

- [README.md](../README.md)：本地/模型/E2E/部署快速开始、能力、限制、结构。
- [ARCHITECTURE.md](../ARCHITECTURE.md)：系统图、模块、预算、流程、数据和 Workerd 注意事项。
- [architecture-audit.md](architecture-audit.md)：参考仓库研究、技术决策与实测修正。
- [ai-core.md](ai-core.md)：Agent 生命周期、预算、Provider、事件协议、上下文、生成器。
- [plugin-system.md](plugin-system.md)：工具/插件/权限/审批/Manifest。
- [haklex-integration.md](haklex-integration.md)：编辑器、LiteXML、Diff Review、版本、Workerd 修复。
- [api.md](api.md)：HTTP API 合约与流程。
- [cloudflare-deployment.md](cloudflare-deployment.md)：资源创建、迁移、Secrets、部署、排障、检查清单。
- [public-frontend.md](public-frontend.md)：公开前台实现说明（并发协作产物）。

## 4. 最终验证证据

最终检查在完成代码清理后执行（2026-12-29）：

| 命令 | 结果 | 输出摘要 |
| --- | --- | --- |
| `npm run typecheck` | 退出码 0 | `Result (259 files): 0 errors, 0 warnings, 13 hints` |
| `npm run lint` | 退出码 0 | `Found 0 warnings and 0 errors`；255 files，96 rules |
| `npm test` | 退出码 0 | `Test Files 8 passed (8)`、`Tests 43 passed (43)` |
| `npm run build` | 退出码 0 | Astro server + client + Cloudflare Worker 构建 `Complete!` |
| `node scripts/e2e-local.mjs` | 退出码 0 | `ALL 14 E2E checks passed` |
| 浏览器 AI 改写（Chrome） | 通过 | Accept 后 v2→v3；Reject 后保持 v3；正文为第 2 次改写；`pageErrors: []`、`consoleErrors: []` |
| 浏览器 AI 对话（Chrome） | 通过 | 工具调用完成；审批卡片出现；批准并继续后执行成功、卡片消失；`pageErrors: []`、`consoleErrors: []` |

### 4.1 E2E 14 项（真实 Worker / D1 / pi Agent）

运行方式：

```bash
npm run dev -- --host 127.0.0.1 --port 4321
node scripts/test-upstream.mjs
node scripts/e2e-local.mjs
```

检查项：

1. 登录 + `/api/auth/me` + CSRF token（管理员已存在时走登录；首次走 bootstrap）
2. 配置 OpenAI-compatible Provider + `/api/ai/models` 可用且不泄露密钥
3. 文章创建 → 修订 → 发布 → 发布后草稿修订不改变已发布内容
4. `/api/ai/chat` SSE：真实注册工具、流式事件、D1 conversation/run 持久化
5. 文章生成（真实 Agent 工具）→ 应用为新的草稿文章
6. `/api/ai/generate/page` SSE Schema 校验 → 保存页面草稿
7. 高风险工具被阻断 → 人工批准 → 精确参数执行 → 审批消费
8. `/api/ai/abort` 中止运行并写入 D1 aborted
9. Haklex AI Agent 代理流式返回 `replace_node` 工具调用和最终文本
10. 编辑器 AI rewrite/continue/summarize/expand 返回经过验证的 LiteXML
11. 媒体上传到 R2 + 公开内容读取
12. 插件列表暴露真实新工具 `seo_audit`；启用/禁用持久化
13. 声明式插件注册，安全别名一个内置工具
14. 页面创建 → 修订 → 发布

模型侧使用 `scripts/test-upstream.mjs`（本地 OpenAI-compatible **测试替身**），输出带“本地测试上游”标识。它验证服务端协议、pi Runtime、工具、审批、持久化和边界，不代表真实模型质量。

### 4.2 浏览器验证

使用系统 Chrome `159.0.8154.113` + 既有 `playwright-core 1.66.1`，验证脚本位于 ignored 的 `.tmp/`（`ui-probe.mjs`、`ui-rewrite.mjs`、`ui-chat.mjs`）。

- UI 探针：登录、8 个管理页面、编辑器加载、输入正文并保存草稿；页面错误 0、控制台错误 0。
- AI Rewrite：真实选区 pin 与 agent loop；Diff Review 出现；接受触发新修订并更新版本；拒绝保持版本和原文；最终浏览器错误 0。
- AI 对话：首轮工具调用完成；高风险更新站点配置的审批卡片出现；点击“批准并继续执行”后成功写入并移除卡片；浏览器错误 0。

### 4.3 Workerd 实测发现

在真实 Worker 请求下首次创建文章时，`@haklex/rich-litexml` 的 browser 导出调用不存在的全局 `DOMParser`，返回 `Invalid LiteXML: DOMParser is not defined`。修复为在 `src/modules/editor/adapters/document-adapter.ts` 中为 Worker 安装 `linkedom/worker` 的 `DOMParser`，并把 `linkedom ^0.18.15` 加入直接依赖；修复后 E2E 的文章/页面/生成器/编辑器代理链路全部通过。

## 5. 环境与部署状态

- `wrangler.jsonc` 已配置 `DB`/`KV`/`MEDIA` 绑定，但 D1 `database_id` 与 KV `id` 仍是零占位符，`ENVIRONMENT=development`、`SITE_URL=http://localhost:4321` 仍是本地示例值。部署前必须替换，步骤见 [cloudflare-deployment.md](cloudflare-deployment.md)。
- 本地 `.dev.vars` 是 ignored 的开发配置；`.env.example` 提供字段说明。仓库内没有真实 Provider API Key。
- 未部署到生产 Cloudflare；本次验证均为本地 Workerd/D1/KV/R2 兼容环境。

## 6. 未解决项与限制（如实披露）

1. **没有真实模型凭据验证**：未调用 OpenAI/DeepSeek/Kimi/Qwen/GLM 真实 API；需要配置真实 Secret 后做供应商专项验证。模型不可用时 API 明确报错/返回不可用原因，不伪造结果。
2. **Cloudflare Queues 未接入**：只有 D1/KV/R2；无 producer/consumer 或自定义 Worker entrypoint。长 Agent/生成任务同步运行于 Worker 请求生命周期，受平台请求时间约束。
3. **插件 UI 描述符未通用渲染**：`ui.toolViews`/`ToolViewDescriptor` 已建模，但聊天 UI 尚未按描述符渲染插件专用卡片；当前是工具时间线条目与结果文本，另有页面 Schema 生成面板。
4. **浏览器 Agent 与服务端 Agent 的审计边界不同**：Haklex 的文档工具在浏览器执行，不写 `agent_runs`/`agent_tool_calls`；只有服务端 pi Agent 的工具调用入这些表。浏览器路径仅记录模型调用审计（如 `editor.ai.agent.turn`）。
5. **认证/用户管理有限**：只有单站点首位管理员 bootstrap 与登录/登出/me；无公开注册、用户 CRUD、密码找回、OAuth。admin/editor/viewer 权限模型存在，但无用户管理 UI。
6. **媒体能力有限**：仅 PNG/JPEG/WebP/GIF/AVIF/PDF，≤10MB，禁止 SVG；无删除/替换接口。
7. **限流与超时边界**：KV best-effort 限流，KV 故障回退 isolate 内存；普通 D1 API 无统一全局超时；模型 HTTP 单请求默认 120s 超时。
8. **编辑器保存不自动持久化手动输入**：手动编辑需点击“保存草稿”；只有接受的 AI 修改会自动保存新修订。无多人协同/冲突合并。
9. **部署前配置**：必须替换 D1/KV 占位 ID、设置生产 `SITE_URL`/`ENVIRONMENT`、配置 Worker Secrets，并移除 `ALLOW_INSECURE_PROVIDER_URLS`。

## 7. 复现命令

```bash
npm ci
npm run db:migrate:local
npm run typecheck
npm run lint
npm test
npm run build

# 可选：真实本地链路 E2E
node scripts/test-upstream.mjs      # 终端 A，测试替身
npm run dev -- --host 127.0.0.1 --port 4321   # 终端 B
node scripts/e2e-local.mjs          # 终端 C
```

Windows 受限环境请通过 npm scripts 运行 Workerd 命令，让 `scripts/run-local.mjs` 处理 TEMP/TMP；不要为本地目录问题修改 Worker 生产代码。重置本地状态可停止 dev 后删除 `.wrangler/` 并重新迁移。


---

## 8. 后续增量（2026-12-29）：全站动效与 Gitalk 评论区

### 8.1 动效系统

- 新增 `src/config/motion.ts`、`src/styles/motion.css`、`src/scripts/site-motion.ts` 与 `src/components/motion/{MotionHead,PageTransition,FadeIn,StaggerContainer,AnimatedCard}.astro`。
- 公开站、管理后台、登录页接入 Astro `ClientRouter`；旧页 body 200ms 淡出，新文档 main 带 `data-motion-enter`，无初始加载 wrapper 淡入；内容使用分层 intro 与 IntersectionObserver + Motion reveal。
- 首页 Hero 分层、文章卡片 Hover、文章标题/元信息/封面进入、正文折叠线以下块逐步显现、目录平滑滚动、阅读进度平滑、导航滑动指示器、移动菜单过渡、搜索面板进出、Tooltip、输入聚焦/按钮按下反馈、Lightbox/骨架屏均已实现。完整设计与取舍见 [motion-system.md](motion-system.md)。
- 修复：ClientRouter 替换 `<html>` 属性后需在 `before-swap/after-swap/initPage` 恢复 `motion-js` class 与当前主题；Motion 完成后需延迟一帧移除 inline `opacity/transform`，否则卡片 Hover transform 被内联样式覆盖；文章正文是 SSR + hydration 的 React 岛屿，必须等 `astro:hydrate` 后再延迟 250ms 才给折叠线以下块加属性，且不隐藏可见内容，避免 hydration mismatch。

### 8.2 Gitalk 评论区

- 新增 Gitalk 1.8.0 可选评论：`src/config/gitalk.ts`、`src/components/comments/GitalkComments.tsx`、`src/components/comments/ArticleComments.astro`、`src/styles/comments.css`、`src/pages/api/comments/gitalk/token.ts`。
- 文章详情页底部在 Related writing 后渲染评论区；四项必填 `GITALK_*` 不全时完全不输出、不加载脚本、不发起 GitHub 请求。
- Gitalk 在评论区进入视口时懒加载；OAuth 回调用 `?code` 时立即加载；issue id 去掉 query/hash，长 slug 使用 FNV-1a 短哈希；同源 `/api/comments/gitalk/token` 使用 Worker 中的 OAuth 凭据交换 token，默认不再依赖公共 cors-anywhere。
- 配置、GitHub OAuth App/回调 URL、安全注意和未验证项见 [gitalk-comments.md](gitalk-comments.md)。
- 后续已把 Gitalk 配置接入后台 **Settings → Gitalk**：保存到 D1 `site_settings` 的 `gitalk` 键，后台值按字段覆盖环境变量，`enabled=false` 可关闭评论区；`GET /api/admin/settings` 不回显 Client Secret，只返回 `hasClientSecret`，留空保存保留原 secret。SettingsPanel 新增 Gitalk 分区、校验与状态提示，文章页 `ArticleComments` 读取 D1 并合并 env。真实浏览器已验证设置保存→刷新→文章页出现评论区→清除设置后隐藏。

### 8.3 增量验证（当前代码版本）

| 项目 | 结果 |
| --- | --- |
| `npm run typecheck` | 退出码 0；310 files，0 errors、0 warnings、14 hints |
| `npm run lint` | 0 warnings、0 errors；306 files |
| `npm test` | 最终复跑：13 个测试文件 / 64 个测试通过（含 Gitalk 配置/设置测试 9 项及并行后台管理/工作区测试） |
| `npm run build` | 成功（并行后台改动落定后再次复跑）；Gitalk 产物为独立懒加载 chunk（约 1.18MB unminified） |
| 全站动效浏览器检查 | 直接加载 10 个公开路由逐个滚到底，全部 reveal 元素已显现；ClientRouter 导航、旧页 leaving/新页 enter、主题保持、Hover、搜索进出/结果跳转、移动菜单、reduced-motion、TOC/进度/文章正文 reveal 通过；无页面/控制台错误 |
| 滚动恢复 | 首页 950 → 文章 → 后退恢复 950；文章 1100 → 另一篇 → 后退恢复 1100（JS 点击避免 Playwright 自动滚动后验证） |
| 后台回归 | 通过 ClientRouter 从 /admin 到 /admin/posts 后 JS 状态保持；进入 Haklex 编辑器后 .rich-editor 与 contenteditable 存在，无页面/控制台错误 |
| Gitalk 配置单测 | 5 项通过：未完整配置隐藏、issue id 稳定/去 query/长路径哈希、admin/label/language/proxy 解析 |
| Gitalk 浏览器 | 临时配置下滚动到评论区后加载 gitalk.min.js 并渲染 .gt-container；用 Playwright 路由模拟 GitHub Issues API 后显示 Gitalk 无 issue 初始化界面，0 页面/控制台错误；恢复无配置后评论区为 0 且无 Gitalk 请求；令牌代理未配置时返回 503 JSON |
| 未验证 | 真实 GitHub OAuth 登录、真实仓库 issue 初始化、发表/回复/删除评论；本仓库没有真实 GitHub 凭据 |

> 动效测试中唯一一次 scroll 断言失败源于 Playwright 点击链接会自动滚动（记录 950 但点击时变为 569）；改用 JS click 后应用自身正确恢复 950。Gitalk 的“无 issue”提示来自测试用假仓库，不代表真实配置失败。


---

## 9. Lumiaki Studio 增量（2026-12-29）

- 审计：新增 [lumia-studio-audit.md](lumia-studio-audit.md)，记录前台组件/数据来源、Settings/D1/API 映射、Haklex 能力与最小改动。
- 数据：迁移 `0005_studio_global_settings.sql` 仅扩展既有 `site_settings`（homeBio/tagline/footerNote/navigation/logoUrl/faviconUrl，并校正旧默认 description），未新增全局设置表。公开前台通过 `PublicSiteConfig` 与 middleware `Astro.locals.siteConfig` 消费同一份 D1 设置，缺失字段回退 env 默认。
- Studio：新增 `/admin/studio` 与 `StudioApp`（三栏工作台、真实同源 iframe、`public/studio-bridge.js` 元素选择、属性面板、设备预览、撤销/重做、保存/发布、失败/冲突处理）、`StudioSectionEditor`（Haklex + Markdown 导入）、`StudioPageManager`。文章点击直接复用现有 `BlogEditor`；页面模块复用 `pages` 表与 `HomeModules` 渲染器（保留 slug `home-modules`）；Pages API 最小扩展 custom slug、slug 更新、DELETE；已添加 Studio AI 类型契约但未启用模型 UI。
- 浏览器实测：全局设置双向同步 14/14；Haklex 内容模块（Markdown 导入、草稿、发布、刷新持久化、重新读取、修改再发布、删除）13/13；页面管理功能与文章点击进入 BlogEditor 通过（首次发布断言误选了副本行，单独复测发布成功）；失败保留/并发冲突/撤销重做/设备预览 8/8（故意 mock 500 的 console error 属预期）；页面/控制台无回归错误。
- 最终静态检查：`typecheck` 331 files / 0 errors / 14 hints；`lint` 327 files / 0 warnings / 0 errors；Vitest 16 文件 / 71 测试全部通过；`npm run build` 成功。
- 未实现/限制：Page Manager 不提供“把任意页面设为首页”；AI 仅类型契约；Studio 模块仅基于 richText section；社交/导航/模块结构变更的即时预览需保存后重载；完整页面 Schema 仍通过原 JSON 编辑；媒体库仍在 `/admin/media`。详见 [lumia-studio.md](lumia-studio.md)。

---

## 10. 交互动效细节与性能优化（2026-12-30）

- 首页卡片 Hover：`.article-item` / `.featured-article` 本体不再 `translate3d` 或过渡 `box-shadow`；改为 `isolation: isolate` 的 `::before` 静态阴影层，只动画伪元素的 opacity 与 -2px transform。桌面左右各外扩 14px / 18px（760px 以下收窄为 10px / 12px），上下分别留 4px / 8px；`:focus-within` 同样显示，避免只照顾鼠标。实测卡片与标题矩形在 Hover 前后完全一致、无水平溢出。
- 滚动揭示：由 `IntersectionObserver` 翻转状态 + CSS opacity 过渡（0.52s）实现；移除文字块的 translate、`will-change` 和 Motion `animate`。滚动时不再为文字创建合成层，JS 只计算视口与错峰延迟。文章正文 hydration 后仍只给折叠线以下直接子块加 reveal 标记，保留显式可见内容与 hydration 安全。
- 手机文章目录：保留服务端 `<details>` 语义；`interpolate-size: allow-keywords` + `::details-content` 的 `block-size` / `opacity` / `content-visibility`（`allow-discrete`）实现纯 CSS 展开收起；加号用两段 CSS 线旋转成减号。没有新增点击监听，旧浏览器回退为原生即时开关，减少动态效果时禁用过渡。
- 依赖与清理：移除 `motion/mini` 导入和未再使用的 `motion` 依赖（package.json / package-lock 仅删除该依赖及其纯属它的传递依赖）；移除 `distance.card` token 与未使用的 `rise` 参数、`--motion-rise` 写入和 `.motion-card` 位移规则。
- 浏览器验证：本次专用回归 19/19 通过（悬停几何、揭示中间帧、手机目录高度序列、减动效、ClientRouter）；公开站 10 路由 14/14 通过（含 Featured 悬停、桌面侧栏/移动目录断点切换、无页面/非预期控制台错误）。首次对 `/tags` 与 `/404` 的失败均为测试断言未排除 `hidden` 详情面板/预期 404，修正测试后通过。
- 最终检查：`typecheck` 464 files / 0 errors / 0 warnings / 14 hints；`lint` 460 files / 0 warnings / 0 errors；Vitest 31 files / 245 tests 全部通过；`npm run build` 成功（存在既有 chunk >500kB 提示，非本次引入）；dist 中无 `motion/mini` 引用。

---

## 11. 跨页转场自然度优化（2026-12-30）

- 旧方案（首页 → `/articles` 实测）：点击后 215ms 进入 `is-leaving`，445ms `body` opacity 为 0，465ms swap，579ms 原生 View Transition 才释放并开始 `main` 淡入，893ms 完全可见。问题由“整页先淡出到空白 + 新 `main` 二次淡入 + 导航后重播 hero/header 入场”叠加造成。
- 新方案：`MotionHead` 使用 `<ClientRouter fallback="swap" />`，初始文档写 `motion-js motion-entering`；删除自定义加载器包装、`body.is-leaving`、`data-motion-enter`、`main` 二次淡入与 `pageExit` token。`prepareSwap` 只复制主题/`motion-js` 并移除新旧文档的 `motion-entering`。跨页交给原生 View Transition：旧页快照作为稳定底层不淡出，新页快照由 `html[data-astro-transition]` 驱动，`forward` 从 +10px、`back` 从 -10px 以 0.32s 淡入。
- 首屏分层 intro 仅限初始文档；ClientRouter 导航后 hero/header/`main` 子项不再重播，新页快照直接包含完整内容。主题圆形扩散继续由 `theme-transitioning` 独立驱动，与路由转场互斥。
- 独立生产预览导航边界测试 14/14：初始 intro、前进方向、后退方向、swap 时 body/main 完全可见且无二次动画、导航后 intro 不重播、列表滚动 900 → 文章顶部 0 → 后退恢复 900、同步连点最终到 `/categories`、主题切换/保持、减少动态效果（route 动画 `none`、0s）、禁用原生 View Transition 的 `fallback=swap`、页面/控制台 0 错误。
- CDP screencast 合成帧检查：115 帧（点击后 64 帧），点击后亮度标准差最小 15.8、最高白色像素占比 82.9%，没有低于 5 的接近纯色空白帧；可见变化集中在点击后约 309–467ms。
- 既有动效于同一预览复跑：`motion-regression.mjs` 19/19、公开站 10 路由 `motion-public-smoke.mjs` 14/14 均通过。
- 本轮最后一次静态检查状态：`typecheck` 481 files / 0 errors / 0 warnings / 14 hints；`lint` 477 files / 0 errors / 1 warning（并行修改中的 `src/ai/tools/builtin/media.ts` 多余 spread）；`npm run build` 成功（01:06，仍有通用 chunk >500kB 提示）。全量 Vitest 35 files 中 34 个通过，267/269 tests；唯一失败的 2 项位于 `tests/i18n.test.ts` 的导航标签断言，属于并行 i18n 配置改动，不是本轮转场代码。浏览器侧所有本轮相关断言均通过。

---

## 12. 评论整合：Studio 组件与文章级开关（2026-12-30）

- **统一评论配置与共享岛屿**：新增 `src/server/services/public-comments.ts`（`resolvePublicCommentsConfig` / `resolveCommentsSiteUrl`），文章页、独立页面、页面预览与首页模块统一读取 `site_settings.gitalk` + env 并生成标题/正文/公开路径 issue id；`ArticleComments.astro`、`PageSchemaRenderer.tsx` 与 `HomeModules.astro` 共用 `GitalkComments` 与 `comments.css`。`GitalkComments` 增加自身 `IntersectionObserver`（`rootMargin: 240px`），`?code=` OAuth 回调立即加载，页面渲染器为 `client:load` 时也不会首屏下载 Gitalk JS bundle。
- **Studio 评论区组件**：`schema-generator.ts` 增加 `commentsSectionSchema`（仅 `title`/`description`/通用布局字段，无凭据），同步 `PAGE_SECTION_TYPES`、页面区块 catalog、设计指引与页面 Schema 单评论区校验（每页最多一个）。`PageSchemaRenderer` 与 `HomeModules` 渲染共享评论区，未配置时公开站隐藏、Studio 画布显示占位；`StudioApp` 增加「评论区」模块目录/缩略图/卡片/属性面板与添加校验，仅在 Gitalk `configured && enabled` 时允许添加并给出 Settings → 评论 指引。文章底部评论区保持固定位置，不在 Studio 中自由摆放。
- **每篇文章开关**：文章元数据新增 `commentsEnabled`（缺省启用，兼容历史文章）；`postMetadataInputSchema` 校验、编辑器「展示」区开关写入、`BlogEditor` 保存、`edit.astro`/Studio 文章 overlay 传入站点可用性；公开文章详情 SQL 增加 `comments_enabled` 并映射到 `ArticleDetail.commentsEnabled`，文章关闭时不渲染评论区、不加载 Gitalk、不删除 GitHub issue。未配置时开关禁用并提示。复制译文继承开关，AI 翻译保留目标文章自己的元数据。
- **文档与测试**：更新 `docs/gitalk-comments.md`（§2.3、实现位置、行为、验证、FAQ）、`docs/lumia-studio.md`（模块目录/渲染/§12）、`docs/api.md`、`docs/admin-ui.md`、`docs/cloudflare-deployment.md`、`README.md`、`ARCHITECTURE.md`、`AGENTS.md`；新增 `tests/comments-integration.test.ts`（8 项）。
- **验证结果（2026-12-30）**：`typecheck` 481 files / 0 errors / 0 warnings / 14 hints；`lint` 477 files / 0 errors / 1 warning（并行修改的 `src/ai/tools/builtin/media.ts` 多余 spread，非评论改动）；`npm test` 35 files / 271 tests 全部通过；`npm run build` 成功（首次与并行构建争用 `dist/server/.vite` 失败，重试成功；chunk >500kB 为既有提示）。
- **浏览器验证**（Playwright-core + 系统 Chrome；临时 Gitalk 配置与临时页面/文章，GitHub API 用路由拦截模拟，验证后已删除临时记录并移除配置）：Studio 21/21——未配置时添加按钮禁用并显示指引，配置后通过「+ 添加 → 评论区」自动保存仅含展示字段的区块、卡片与属性面板可见、画布渲染 `.comments-island`；发布后公开页标题与评论区正常，评论区距首屏 3274px 时未请求 Gitalk JS bundle，滚动后加载并挂载 `.gt-container`；`commentsEnabled=false/true` 与历史缺省均正确。文章编辑器开关 10/10——关闭→保存→发布后无评论区，重新开启后恢复；未配置态禁用提示。首页 `home-modules` 草稿 2/2——Studio 预览渲染共享评论岛屿，移除配置后只显示占位，随后恢复草稿。未验证真实 GitHub OAuth 登录与真实仓库评论读写（无真实凭据）。

---

## 13. 多语言关闭开关、语言导航继承与 Skill 语言策略（2026-12-30）

- **主页自定义页面在其他语言不显示**：根因是 `buildPublicSiteConfig` 在 `localeSettings.en/ja.navigation` 未配置时直接回退内置导航，导致全局导航中的自定义页面（例如 `友情链接` → `/pages/links`）在 `/en`、`/ja` 首页导航中消失，`focus` 自定义主题同样丢失。修复为：该语言未单独保存 `navigation`/`focus` 时继承全局自定义列表并本地化站内链接（`/pages/links` → `/en/pages/links`）；显式保存的空数组仍按原语义回退内置语言默认值。
- **多语言总开关**：`site_settings.multilingualEnabled`（默认 `true`，缺省兼容旧数据）。`Settings → 多语言` 新增「启用多语言（English / 日本語）」开关；关闭后隐藏语言编辑分组，公开站 `/en`、`/ja` 302 回默认路径，`PublicLayout` 只输出默认语言 canonical/hreflang 并隐藏语言切换器，`/api/blog/*` 忽略 `locale`，sitemap 只输出默认语言原文行，自动翻译任务不再排期。文章列表隐藏语言筛选、文章编辑器隐藏翻译 TAB、Studio 隐藏「语言版本」与新建页面语言选择器（新建固定 `zh-CN`）。已保存译文/任务/语言配置不删除，重新开启恢复。
- **服务端守卫**：新增 `src/server/services/multilingual.ts`（`assertLocaleWriteAllowed` / `requireMultilingual` / `resolvePublicLocale`）；`/api/posts`、`/api/pages`、`/api/agent/posts`、`/api/agent/pages` 的非默认 locale 写入与文章/页面 `translations`、`translate` 接口在关闭时返回 `409 MULTILINGUAL_DISABLED`；AI 工具 `create_page` 同样拒绝非默认 locale。
- **Skill 策略**：`src/skills/lumiaki/SKILL.md`（并同步 `.claude/skills/lumiaki/SKILL.md`）明确：创建文章/页面默认只写用户请求的语言（缺省 `zh-CN`），**不自动生成外语版本**；只有用户明确要求且 `multilingualEnabled` 为 true 时，才用新增的 `POST /api/agent/posts/:id/translations` 或 `POST /api/agent/pages/:id/translations` 创建同组草稿译文，仍需人工编辑并另行确认发布。Agent 文章创建新增可选 `locale`；`GET /api/agent/overview` 返回 `multilingualEnabled` 供 Skill 判断。
- **测试**：`tests/i18n.test.ts` 更新导航继承语义并新增开关持久化、公开 locale 解析、写入拒绝、自动翻译跳过与恢复用例（16 项）；全量 Vitest 36 files / 276 tests 通过。
- **验证**：本地 dev + 管理员 API 19/19——关闭后 `/en`、`/en/pages/links`、`/en/rss.xml` 302；首页无语言切换器/ja hreflang；posts/categories API 忽略 locale；sitemap 无 en/ja；非默认 locale 创建文章与创建译文 409；后台文章筛选隐藏；编辑器收到 `multilingualEnabled=false`；恢复后 `/en` 200 且导航保留 `/en/pages/links`。浏览器（Playwright-core + 系统 Chrome）8/8——开关显示与持久化、关闭后隐藏语言分组、Studio 隐藏语言版本与语言选择、恢复开启、无控制台错误。
- **静态检查**：`typecheck` 0 errors / 0 warnings / 14 hints；`build` 成功（chunk >500kB 为既有提示）；`lint` 479 files / 0 errors / 0 warnings（顺带消除 `src/ai/tools/builtin/media.ts` 的多余 spread 警告）。
