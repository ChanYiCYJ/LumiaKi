<div align="center">
  <img src="public/favicon.svg" width="72" height="72" alt="Lumiaki" />
  <h1>Lumiaki</h1>
  <p><strong>AI-Native Personal Blogging Platform</strong><br />公开博客 · Haklex 富文本编辑 · Lumiaki Studio · 服务端 AI Agent，全部运行在同一个 Cloudflare Worker 中。</p>

  [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/ChanYiCYJ/LumiaKi)
  [![CI](https://github.com/ChanYiCYJ/LumiaKi/actions/workflows/ci.yml/badge.svg)](https://github.com/ChanYiCYJ/LumiaKi/actions/workflows/ci.yml)
  [![Release](https://img.shields.io/github/v/release/ChanYiCYJ/LumiaKi?display_name=tag&sort=semver)](https://github.com/ChanYiCYJ/LumiaKi/releases)
  ![Astro](https://img.shields.io/badge/Astro-7-FF5D01?logo=astro&logoColor=white)
  ![React](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
  ![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
  ![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)

  [在线站点](https://lumiaki.yogofor.top) · [部署文档](docs/cloudflare-deployment.md) · [系统架构](ARCHITECTURE.md) · [API 文档](docs/api.md) · [问题反馈](https://github.com/ChanYiCYJ/LumiaKi/issues)
</div>

> [!NOTE]
> 仓库不包含任何真实 Provider API Key。未配置 Worker Secret 时，模型会在 `/api/ai/models` 中标记为不可用；本地 E2E 使用明确标记的确定性测试上游，不冒充真实模型。

## 特性

### 公开站点

- 首页、文章、归档、分类、标签、搜索、关于、RSS、sitemap 与独立页面。
- 公开内容只读取 `published_revision_id`，草稿和未发布修订不会泄漏。
- 多语言：默认简体中文（无 URL 前缀）+ English（`/en`）+ 日本語（`/ja`）；界面文案、站点名称/描述/导航/写作主题、分类与标签名称、文章与页面内容、hreflang/canonical、RSS 与 sitemap 均按语言输出，页面右上角提供默认收起的语言切换菜单（展开后包含全部语言）。文章/页面详情页切换语言时不会因缺少译文而看不到内容：目标语言有已发布译文时跳转到对应页面；没有已发布译文时以目标语言界面展示原文，并显示回退提示、对回退页设置 `noindex` 与原文 canonical；草稿、定时与未发布译文仍不可见。
- 全站动效系统：Astro `ClientRouter` + `motion/mini` 滚动揭示 + 统一动效 Token，支持 `prefers-reduced-motion`。
- 统一前台媒体展示：`MediaImage`（自适应比例、懒加载、加载失败中性占位）、`MediaVideo`（海报、原生控件、禁止自动播放）、`AudioPlayer`（统一播放/暂停、进度、标题与封面）、`MediaGallery`（网格/瀑布流/横向条带）与共享 `ImageLightbox`（键盘切换、前后翻页、计数）；公开页面媒体区块、首页模块与文章/页面预览共用同一套组件。
- 可选 Gitalk 评论区（GitHub Issues），未配置时不渲染、不加载脚本。

### 写作与 Lumiaki Studio

- **Haklex RichEditor**：工具栏、Slash Menu、Block Handle、Floating Toolbar、图片/表格/Embed、LiteXML Paste；编辑器工具栏与 Slash Menu 的「媒体库」共用全局媒体选择器，可插入图片、多图图集、视频（库缩略图作海报）、音频与文件节点。
- **修订版本**：每次保存或接受 AI 编辑生成不可变 revision；发布只切换 `published_revision_id`。
- **文章 Pilot**：读取当前文章上下文，在浏览器端用 Haklex Diff Review 审核 AI 修改；接受才保存，拒绝不保存。
- **Lumiaki Studio**（`/admin/studio`，admin）：同源真实前台画布 + 三栏属性面板；直接编辑 `site_settings` 全局字段、进入文章编辑器，或在首页创建 `home-modules` 内容模块（含 `mediaGallery` 媒体图集与 `mediaShowcase` 媒体展示）并自动保存草稿；全局媒体字段（Logo/Favicon/作者头像/首页主视觉/首页背景/分享图）、模块背景图与媒体区块条目均使用共享 `MediaField`/`MediaPickerModal` 从媒体库选取或上传。

### AI Agent

- 基于 `@earendil-works/pi-agent-core` 的服务端 Agent Runtime，统一 Model Gateway、SSE 事件协议、执行预算、Abort、上下文裁剪与 D1 持久化。
- 支持 OpenAI / DeepSeek / Kimi / Qwen / GLM 及自定义 OpenAI-compatible Provider；API Key 只从 Worker Secrets 读取。
- DeepSeek 官方搜索 API 已接入 AI Core：当存在启用的 DeepSeek Provider 且 Worker Secret `DEEPSEEK_API_KEY` 可用时，Agent 可调用只读 `web_search` 工具，文章/页面 AI 翻译也可按请求勾选联网搜索辅助；搜索结果作为不可信参考资料注入 Prompt，不暴露给浏览器密钥，按 DeepSeek 成功请求计费。
- 统一 Pilot 卡片：对话历史、附件、Markdown/代码块、工具调用轨迹、草稿/审批/插件/模型管理。
- 工具经 `ToolGuard` 二次校验；AI 只创建 Draft、草稿 revision 或可丢弃的 generation，高风险操作必须人类审批。

### Skill 与外部 Agent API

- `/admin/skill` 管理 Lumiaki Skill 文档与 API 令牌；admin 或具有 `agent:configure` 附加权限的账号可访问，admin 可选择令牌所属账号，子账号只能管理本账号令牌；页面提供「导入 Skill → 配置令牌 → 首次运行引导」三步引导，公开 `GET /skills/lumiaki` 下载 `SKILL.md`（旧 `/skills/lumia-blog` 保持兼容）。
- 规范文章页：页面 Schema 支持 `callout` / `steps` / `faq` 等结构化文章区块与共享布局字段，内置 `article` / `guide` / `about` 页面模板；`SKILL.md` 含首次运行引导与规范文章页编写规则，外部 Agent 导入后可引导导入 Markdown 或按模板创建并补全草稿页面。
- Skill 热更新：本地开发监听 `src/skills/lumiaki/SKILL.md` 变更并自动整页刷新 `/admin/skill`，开发环境下载端点返回 `Cache-Control: no-store`；`npm run skill:link` 将 `.claude/skills/lumiaki` 直接链接到该规范目录，本机 Claude / Agent 无需复制即可读取最新 Skill（旧 `lumia-write-article` 保留为指向规范文件的别名）。
- Bearer 令牌（`lumi_<prefix>_<secret>`）只显示一次，支持预设/细粒度 scope、有效期、撤销；令牌作用域不超过所属账号角色上限，请求时按实时角色再校验。
- `/api/agent/*` 开放文章、页面、媒体、分类标签、站点设置、插件、Provider 与概览能力；页面接口支持模板创建与规范/准则查询。
- 保留 `/api/import/obsidian` 与 `/admin/import`（重定向至 `/admin/skill`）兼容旧导入流程。

### 管理后台

- 账号体系：`admin` / `editor` / `viewer` 角色、附加权限（如 `agent:configure`）、个人资料与头像、管理员创建子账号。
- GitHub 登录绑定（可选）：登录后在 `/admin/account` 绑定 GitHub 账号，之后可在登录页使用 GitHub 登录；仅已绑定现有账号可登录，不开放注册；管理员可在 `/admin/accounts` 查看并解除绑定。
- **全局媒体中心**（`/admin/media`）：统一列表、搜索/类型/分类筛选、批量与拖放上传、上传进度/取消/重试、预览、详情与元数据编辑（文件名、alt、描述、分类）、替换、删除；支持图片（PNG/JPEG/WebP/GIF/AVIF，≤10MB；SVG ≤5MB 服务端净化）、视频（MP4/M4V/WebM/OGV/OGG，≤50MB）、音频（MP3/WAV/OGG/OGA/M4A/AAC/FLAC，≤30MB）、PDF 与 Markdown（≤10MB），缩略图 ≤2MB。上传按扩展名 + MIME + 内容签名校验（拒绝伪装文件），相同内容按 SHA-256 + 大小 + MIME 去重并复用已有素材；替换保持同一 ID/URL 并同步更新所有引用；删除仍被引用时返回 `409 MEDIA_IN_USE`（显式 `force=true` 才可强制删除）。
- 内容管理：文章、分类、标签、页面（经 Studio，支持空白/标准文章/指南/关于模板与结构化/媒体模块）、站点设置（含 Gitalk 与作者头像/首页主视觉/首页背景/默认分享图媒体字段）。
- 多语言内容维护：文章与页面可手动复制源内容创建各语言译文，也可在后台文章编辑器或 Studio 页面设置中调用 **AI 翻译** 创建目标语言草稿（必须接入全局 AI Core 的 Provider/模型配置，可选择模型、AI 优化润色、附加翻译要求，并在 DeepSeek 搜索结果可用时按需开启搜索辅助；不覆盖原文、不自动发布，需人工审阅后发布；支持语言筛选与 Studio「语言版本」切换）。分类/标签可在管理后台填写 en/ja 译文；设置与 Studio 支持按语言覆盖文案、导航与首页主题（留空继承内置默认）。
- 统一后台壳层：可折叠侧栏、页头、Modal、空状态与分页；底部悬浮「Pilot」胶囊入口（Lumia-Chat logo，深色主题自动反色适配）。
- 后台主题：登录页、后台壳层、Studio、编辑器与草稿预览均支持浅色 / 深色 / 跟随系统切换（与公开前台共享 `lumia-theme` 偏好，首屏无闪烁，切换带圆形扩散动效，Studio iframe 预览同步）。

## 快速开始

需要 Node.js **>= 22.23.4**。

```bash
npm install
cp .env.example .dev.vars   # 至少设置 ADMIN_BOOTSTRAP_TOKEN
npm run db:migrate:local
npm run skill:link         # 可选：将本机 .claude/skills/lumiaki 链接到规范 Skill 源
npm run dev
```

打开 <http://localhost:4321/login>：

- D1 中没有账号时显示「初始化管理员」，使用 `.dev.vars` 中的 `ADMIN_BOOTSTRAP_TOKEN` 创建首位管理员并登录。
- 之后管理员可在 `/admin/accounts` 创建编辑/只读账号；登录后进入 `/admin`。
- 如需 GitHub 登录，创建专用 GitHub OAuth App（回调 URL 为 `<SITE_URL>/api/auth/github/callback`），配置 `GITHUB_OAUTH_CLIENT_ID` 与 `GITHUB_OAUTH_CLIENT_SECRET`，登录后在个人资料中绑定 GitHub 账号。

可选演示数据（静态 fixture，不是模型输出）：

```bash
npm run seed:generate
npm run db:seed:local
```

> Windows 沙箱若遇到 Workerd 临时目录权限问题，请直接使用上面的 npm scripts：`scripts/run-local.mjs` 会把 `TEMP/TMP` 指向工作区 `.tmp/`。

### 接入真实模型

```bash
npx wrangler secret put DEEPSEEK_API_KEY
```

`DEEPSEEK_API_KEY` 同时用于 DeepSeek 模型与官方搜索 API（`/api/ai/models` 的 `search` 字段会返回搜索是否可用及不可用原因）。本地开发则写入 `.dev.vars`（已忽略提交）。打开 `/admin?panel=providers`，编辑内置 Provider 或用 `openai-compatible` 新增：

1. Base URL 填 OpenAI-compatible 根路径（通常以 `/v1` 结尾）。
2. **Worker Secret 名称**只填变量名（如 `DEEPSEEK_API_KEY`），不要粘贴 `sk-…` 密钥。
3. 保存后，只有 `enabled=true` 且 Secret 存在的模型才会标记为 `available=true`。

## 配置

| 变量 / Secret | 说明 |
| --- | --- |
| `ADMIN_BOOTSTRAP_TOKEN` | 首次启动创建管理员的随机长令牌；初始化后请轮换或删除 |
| `SITE_URL` | 站点访问地址，用于 RSS、sitemap、站点设置与 Gitalk |
| `SITE_NAME` | 站点名称，默认 `Lumiaki` |
| `ENVIRONMENT` | `development` / `production` |
| `OPENAI_API_KEY` 等 | Provider 密钥，可选；支持 OpenAI / DeepSeek / Kimi / Qwen / GLM / 自定义 |
| `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET` | 可选 GitHub OAuth App，用于后台 GitHub 登录绑定；回调 URL 填 `<SITE_URL>/api/auth/github/callback`，务必使用独立 OAuth App（不要复用 Gitalk） |
| `GITALK_*` | 可选 Gitalk 评论兜底配置；建议在后台 Settings → Gitalk 编辑 |
| `ALLOW_INSECURE_PROVIDER_URLS` | 仅本地开发允许 `http://` Provider，生产不要启用 |

## 架构

```text
浏览器
  ├─► 公开站点 (Astro SSR) ──► D1 published_revision_id（仅已发布修订）
  ├─► /api/ai/chat ──► AgentRuntime ──► Model Gateway ──► Provider
  │                       ├─ ToolGuard ──► 人类审批（高风险）
  │                       └─ ToolExecutor ──► Repository ──► D1 / R2
  ├─► /api/editor/ai/agent ──► 模型代理 + SSE（浏览器端 Haklex Diff Review）
  ├─► /api/agent/* ──► Bearer Token + Scope ──► 后台能力（admin 限制）
  └─► /admin/studio ──► 同源画布 ──► site_settings / pages
```

- `src/ai/**` 不直接访问 D1，也不导入 React/编辑器组件；通过注入 ports/services 交互。
- 浏览器永远拿不到 Provider API Key；D1 只保存 `secret_name`。
- 所有业务写入经过 Repository/Service，固定 SQL + Prepared Statement。
- 多语言路由由 middleware 将 `/en`、`/ja` 前缀重写为无前缀路由并注入 `locals.locale`；`src/i18n/**` 随 Worker 打包静态文案，公开 SQL 按 `locale` 过滤并 JOIN 分类/标签译文，仍只读取 `published_revision_id`。详情页语言回退只会回退到已发布 revision；AI 翻译通过 `TranslationGenerator` + 全局 `ModelGateway` 生成目标语言草稿，可选 DeepSeek 官方搜索辅助。
- Worker 兼容：`@haklex/rich-litexml` 的 `DOMParser` 由 `linkedom/worker` 适配。

## 目录结构

```text
src/
├── ai/                  # AI Core：Runtime、Provider、Tools、Plugins、Generators
├── i18n/                # 语言配置、界面文案资源、多语言站点默认值
├── modules/editor/      # Haklex 适配层、编辑器组件与 Document Codec
├── server/              # D1 Repository、Service、API 工具、限流、校验
├── pages/               # 公开站点、/admin、/api、/preview
├── components/          # 公开站与管理后台 UI
├── layouts/             # PublicLayout / ArticleLayout / AdminLayout
├── styles/              # 公开站与后台设计 Token / 动效
├── skills/              # 内置 Lumiaki Skill
├── middleware.ts        # 认证、后台保护、安全响应头
└── scripts/             # 动效编排、主题与 Studio bridge
migrations/              # D1 migrations
tests/                   # Vitest 单测与集成测试
docs/                    # 架构、AI Core、插件、Haklex、部署、API 等文档
scripts/                 # 本地运行、seed、E2E、测试上游、release
```

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 启动本地 Astro dev（Workerd，经 Cloudflare Vite 插件） |
| `npm run typecheck` | `astro check` + `tsc --noEmit` |
| `npm run lint` | oxlint |
| `npm test` | Vitest |
| `npm run build` | Astro + Cloudflare Worker 生产构建 |
| `npm run check` | typecheck / lint / test / build |
| `npm run db:migrate:local` | 应用本地 D1 migration |
| `npm run db:migrate:remote` | 应用生产 D1 migration |
| `npm run deploy` | 构建并使用 `wrangler.jsonc` 部署 |
| `npm run deploy:prod` | 使用 `wrangler.production.jsonc` 部署维护者生产环境 |
| `npm run release -- patch` | 提升版本、更新 CHANGELOG、检查、提交、打标签并推送 |
| `node scripts/test-upstream.mjs` | 启动本地 OpenAI-compatible 测试上游 |
| `node scripts/e2e-local.mjs` | 运行本地 API E2E（需 dev server + 测试上游） |

## 部署到 Cloudflare

点击顶部 **Deploy to Cloudflare** 按钮即可由 Cloudflare 自动创建 D1 / KV / R2 并部署。构建配置：

- **Build command**：`npm run build`
- **Deploy command**：`npm run deploy`（执行 D1 remote migration 后 `wrangler deploy`）

一键部署使用 `wrangler.jsonc` 通用模板；维护者现有生产部署（`lumiaki.yogofor.top`，独立 D1/KV/R2）位于 `wrangler.production.jsonc`，通过 `npm run deploy:prod` 发布。部署后至少配置 `ADMIN_BOOTSTRAP_TOKEN` 与 `SITE_URL`，然后在 `/login` 创建首位管理员。详见 [Cloudflare 部署文档](docs/cloudflare-deployment.md)。

## 安全与数据

- **密码**：PBKDF2-HMAC-SHA256，100,000 次迭代 + 随机盐。
- **会话**：随机 32 字节 Token，D1 只存 SHA-256 哈希；Cookie `HttpOnly; SameSite=Lax`，HTTPS 下附加 `Secure`。
- **CSRF / 同源**：写操作校验 `X-CSRF-Token`，存在 `Origin` 时校验同源；bootstrap 登录入口同样校验。
- **请求限制**：JSON 请求体默认上限 2MB（流式计数）；登录、bootstrap、搜索、Agent API 等使用 KV 限流。
- **高风险审批**：发布、删除、站点配置等需人类审批，绑定用户/会话/工具/参数哈希，消费后不可重放。
- **账号权限**：admin 隐式拥有全部权限；非 admin 可附加 `agent:configure` 以参与 Skill 配置并管理本人令牌；令牌作用域受所属账号角色上限约束，且每次请求按实时角色校验。
- **AI 写入边界**：常规内容工具只创建 Draft / draft revision / generation；编辑器 AI 修改先进入 Diff Review，接受后才保存新 revision。
- **公开只读**：公开 SQL 只读取 `published_revision_id`，草稿预览需要登录；每个语言只读取该语言已发布内容，未发布译文不会出现在公开站。
- **多语言数据**：`migrations/0009_i18n.sql` 为文章/页面增加 `locale` 与 `translation_group_id`（同组译文共享分组，slug 按语言唯一），并新增 `category_translations` / `tag_translations`。界面文案是随 Worker 打包的 TS 资源（i18next core 按语言隔离实例），不依赖 Node 文件系统。AI 翻译使用全局 AI Core（`ModelGateway`）并只创建目标语言草稿；`POST /api/posts/:id/translate` 与 `POST /api/pages/:id/translate` 需要登录、CSRF 与写权限，不发布、不覆盖原文。DeepSeek 搜索使用 Worker Secret，密钥不会发送到浏览器；搜索结果按不可信外部数据处理。
- **数据归属**：D1 持久化内容/版本/会话/审批/审计，KV 用于限流与 Astro session binding，R2 存储媒体；不使用 localStorage 保存业务数据。
- **响应头**：`nosniff`、`Referrer-Policy`、`X-Frame-Options: SAMEORIGIN`、`Permissions-Policy`、基础 CSP（`frame-ancestors/base-uri/form-action/object-src`）与 HTTPS HSTS。

## 已知限制

- 未接入 Cloudflare Queues，异步任务目前同步执行。
- 认证为单站点 bootstrap 模型，没有公开注册、找回密码、修改登录邮箱或账号删除；可选 GitHub OAuth 仅用于已确认绑定的现有账号登录（不自动注册、不自动绑定、不保存 GitHub access token），子账号由管理员在 `/admin/accounts` 创建并分配角色/附加权限。
- 站内评论表与审核接口未实现；Comments 页面为真实空状态，Gitalk 使用 GitHub Issues。
- 插件 UI 描述符已建模，但尚未实现按描述符的通用渲染器。
- 仓库内没有真实 Provider 凭据验证；E2E 只覆盖协议、Agent、工具、持久化与安全边界。
- 多语言覆盖 zh-CN（默认无前缀）/ en / ja，范围包括公开界面与内容；译文可在后台文章编辑器或 Studio 手动复制或通过 AI 翻译逐个创建草稿，不提供批量翻译、跨语言自动同步或自动发布，各语言草稿与发布相互独立；后台管理界面仍为中文。DeepSeek 官方搜索仅在配置启用的 DeepSeek Provider 与 `DEEPSEEK_API_KEY` 时可用。
- Studio 尚未实现「将任意页面设为首页」与 AI 建议 UI。媒体中心统一位于 `/admin/media`；文章编辑器、Settings、Studio 全局/模块媒体字段与页面媒体区块通过共享 `MediaPickerModal`/`MediaField` 选取或上传素材，不再维护重复的上传组件。

## 文档

- [系统架构](ARCHITECTURE.md)
- [AI Core](docs/ai-core.md) · [插件系统](docs/plugin-system.md) · [Haklex 集成](docs/haklex-integration.md)
- [API 合约](docs/api.md) · [Cloudflare 部署](docs/cloudflare-deployment.md)
- [管理后台 UI](docs/admin-ui.md) · [Lumiaki Studio](docs/lumia-studio.md) · [动效系统](docs/motion-system.md)
- [Gitalk 评论](docs/gitalk-comments.md) · [架构审计](docs/architecture-audit.md)
- [AGENTS.md](AGENTS.md) — 面向 AI Agent / 开发者的约定

## License

本项目未附带根级 LICENSE 文件。参考实现 Lumia Chat（MIT）与 Haklex（MIT）的许可证与版权归各自作者所有；Lumiaki 为独立产品，不依赖 Lumia Chat 运行。
