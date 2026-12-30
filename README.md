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

  [生产站点](https://blog.yogofor.top) · [测试站点](https://lumiaki.yogofor.top) · [部署文档](docs/cloudflare-deployment.md) · [系统架构](ARCHITECTURE.md) · [API 文档](docs/api.md) · [问题反馈](https://github.com/ChanYiCYJ/LumiaKi/issues)
</div>

> [!NOTE]
> 仓库不包含任何真实 Provider API Key。未配置 Worker Secret 或后台加密保存的 Key 时，模型会在 `/api/ai/models` 中标记为不可用；本地 E2E 使用明确标记的确定性测试上游，不冒充真实模型。

## 特性

### 公开站点

- 首页、文章、归档、分类、标签、搜索、关于、RSS、sitemap 与独立页面。
- 公开内容只读取 `published_revision_id`，草稿和未发布修订不会泄漏。
- 多语言：默认简体中文（无 URL 前缀）+ English（`/en`）+ 日本語（`/ja`）；界面文案、站点名称/描述/导航/写作主题、分类与标签名称、hreflang/canonical、RSS 与 sitemap 均按语言输出，页面右上角提供默认收起的语言切换菜单（展开后包含全部语言）。任何语言下的首页、文章列表、归档、搜索、分类、标签、RSS 与详情页都以“每个翻译组只显示一篇”的方式读取：优先请求语言的已发布译文，缺失时回退到该组原文；分类/标签名称使用请求语言译文并回退基础名称。文章/页面详情有对应已发布译文且 slug 不同时跳转；否则保持请求语言界面展示原文并显示回退提示、`noindex` 与原文 canonical。AI 译文记录的源修订落后于原文当前已发布修订时视为过期并立即回退原文，直到刷新后的译文再次发布；草稿、定时与未发布译文仍不可见。管理员可在 Settings → 多语言 关闭多语言输出：关闭后 `/en`、`/ja` 302 回默认路径，语言切换器与 hreflang 隐藏，公开 API 忽略 `locale` 并返回默认语言；已保存的译文保留，重新开启即恢复。
- 全站动效系统：Astro `ClientRouter` 原生 View Transition 跨页过渡（旧页快照常驻、新页按前进/后退方向淡入）+ 仅首次加载播放的分层入场 + CSS 滚动淡入（`IntersectionObserver` 只负责触发）+ 统一动效 Token；卡片悬停阴影与手机文章目录展开使用轻量 CSS 过渡，支持 `prefers-reduced-motion`。
- 统一前台媒体展示：`MediaImage`（自适应比例、懒加载、加载失败中性占位）、`MediaVideo`（海报、原生控件、禁止自动播放）、`AudioPlayer`（统一播放/暂停、进度、标题与封面）、`MediaGallery`（网格/瀑布流/横向条带）与共享 `ImageLightbox`（键盘切换、前后翻页、计数）；公开页面媒体区块、首页模块与文章/页面预览共用同一套组件。
- 可选 Gitalk 评论区（GitHub Issues）：文章页底部自动展示且每篇文章可在编辑器中单独启停；同一组件也可由 Studio 作为「评论区」模块加入独立页面或首页模块。未配置/未启用时不渲染、不加载脚本，评论区接近视口才懒加载 Gitalk。

### 写作与 Lumiaki Studio

- **Haklex RichEditor**：工具栏、Slash Menu、Block Handle、Floating Toolbar、图片/表格/Embed、LiteXML Paste；编辑器工具栏与 Slash Menu 的「媒体库」共用全局媒体选择器，可插入图片、多图图集、视频（库缩略图作海报）、音频与文件节点。
- **修订版本**：每次保存或接受 AI 编辑生成不可变 revision；发布只切换 `published_revision_id`。
- **文章 Pilot**：内嵌在文章编辑器的 Studio 式侧边栏（文章 / 翻译 / Pilot 三段 TAB；格式工具栏不再有 Pilot 按钮），读取当前文章上下文，在浏览器端用 Haklex Diff Review 审核 AI 修改；接受才保存，拒绝不保存。管理员可在文章侧栏点击「转为页面」，先保存当前修订再生成可直接在 Studio 编辑的页面草稿（hero + 正文模块），原文章保留。
- **Lumiaki Studio**（`/admin/studio`，admin）：同源真实前台画布 + 带「页面 / 站点 / 组件 / Pilot」小标签栏的属性面板；直接编辑 `site_settings` 全局字段、进入文章编辑器，或在首页创建 `home-modules` 内容模块（含 `mediaGallery` 媒体图集、`mediaShowcase` 媒体展示与 `comments` 评论区）并自动保存草稿；**Pilot 只读取和修改当前页面**，会话按页面隔离，修改先保存为草稿，发布需人工审批。评论区模块仅在 Gitalk 已配置并启用时可添加，每页最多一个；右侧「页面」标签只显示当前页面的页面设置（页面名称、路径、SEO 描述与语言版本），页面切换由顶栏左上角的页面切换器完成；首页四个站点默认组件与普通模块共用同一组件列表，支持任意交错排序、拖拽、上移/下移、删除与恢复，删除和显隐按页面保存、仅要求至少保留一个组件；首屏有静态加载壳避免刷新空白，刷新后恢复属性面板、画布与预览 iframe 的滚动位置。全局媒体字段（Logo/Favicon/作者头像/首页主视觉/首页背景/分享图）、模块背景图与媒体区块条目均使用共享 `MediaField`/`MediaPickerModal` 从媒体库选取或上传。

### AI Agent

- 基于 `@earendil-works/pi-agent-core` 的服务端 Agent Runtime，统一 Model Gateway、SSE 事件协议、执行预算、Abort、上下文裁剪与 D1 持久化。
- 预算与调度：Fast / Auto / Deep 的回合、工具调用与 Token 预算统一在 `src/ai/runtime/agent-budget.ts`；Auto 提供 24 回合 / 64 次工具，Deep 提供 40 回合 / 120 次工具，只读工具可并行执行，写入与高风险工具保持顺序和人工审批；Studio 页面作用域内的 Pilot 使用 Deep 预算。
- 支持 OpenAI / DeepSeek / Kimi / Qwen / GLM 及自定义 OpenAI-compatible Provider；API Key 可继续使用 Worker Secrets，也可在后台粘贴后由 Worker 加密保存，浏览器和 Agent API 永远拿不到明文。
- DeepSeek 官方搜索 API 已接入 AI Core：当存在启用的 DeepSeek Provider 且 Worker Secret `DEEPSEEK_API_KEY` 可用时，Agent 可调用只读 `web_search` 工具，文章/页面 AI 翻译也可按请求勾选联网搜索辅助；搜索结果作为不可信参考资料注入 Prompt，不暴露给浏览器密钥，按 DeepSeek 成功请求计费。
- 统一 Pilot 卡片：对话历史、附件、Markdown/代码块、工具调用轨迹；管理工具条仅保留一个「模型」按钮（桌面显示紧凑文字标签，窄屏收起为图标），用于打开模型配置面板。输入框附件按钮打开共享媒体弹窗（可复用媒体库或上传），输入聚焦使用中性边框而非蓝色外框。
- Skill 能力对齐：内置工具覆盖文章批量发布/删除、分类与标签更新/删除、媒体元数据/删除、页面列表/新建/删除、插件启停/声明式注册、Provider 元数据管理，以及站点公开设置（品牌资源、首页文案/模块布局、导航、多语言覆盖、Gitalk 非密钥字段）。`admin:manage` 与 `providers:manage` 仅管理员拥有；批量操作、删除、发布、插件/Provider 写入与站点设置均走高风险审批。
- 工具经 `ToolGuard` 二次校验；AI 只创建 Draft、草稿 revision 或可丢弃的 generation，高风险操作必须人类审批。

### Skill 与外部 Agent API

- `/admin/skill` 管理 Lumiaki Skill 文档与 API 令牌；admin 或具有 `agent:configure` 附加权限的账号可访问，admin 可选择令牌所属账号，子账号只能管理本账号令牌；页面提供「导入 Skill → 配置令牌 → 首次运行引导」三步引导，公开 `GET /skills/lumiaki` 下载 `SKILL.md`（旧 `/skills/lumia-blog` 保持兼容）。
- 规范文章页：页面 Schema 支持 `callout` / `steps` / `faq` 等结构化文章区块与共享布局字段，内置 `article` / `guide` / `about` 页面模板；`SKILL.md` 含首次运行引导与规范文章页编写规则，外部 Agent 导入后可引导导入 Markdown 或按模板创建并补全草稿页面。
- Skill 热更新：本地开发监听 `src/skills/lumiaki/SKILL.md` 变更并自动整页刷新 `/admin/skill`；生产下载端点改为 `Cache-Control: no-cache, must-revalidate`，带内容哈希 `ETag` 与 `If-None-Match` → `304`，并通过 `GET /api/agent/skill`（及 `/api/agent/me` 的 `skill` 字段）暴露版本清单。Skill §0.1 要求外部 Agent 在每个新任务前检查版本、变化时自动重新下载；`npm run skill:link` 仍将 `.claude/skills/lumiaki` 直接链接到规范目录，本机 Agent 读取的源文件天然热更新。
- Bearer 令牌（`lumi_<prefix>_<secret>`）只显示一次，支持预设/细粒度 scope、有效期、撤销；令牌作用域不超过所属账号角色上限，请求时按实时角色再校验。
- `/api/agent/*` 开放文章、页面、媒体、分类标签、站点设置、插件、Provider 与概览能力；页面接口支持模板创建与规范/准则查询，文章/页面接口支持显式复制创建译文、将已存在的独立其他语言文档关联进当前翻译组（`POST .../translation-attach`），文章接口还支持管理员凭 `posts:publish` 修改发布时间。
- 保留 `/api/import/obsidian` 与 `/admin/import`（重定向至 `/admin/skill`）兼容旧导入流程。

### 管理后台

- 账号体系：`admin` / `editor` / `viewer` 角色、附加权限（如 `agent:configure`）、个人资料与头像、管理员创建子账号。
- GitHub 登录绑定（可选）：完成一次性的专用 OAuth App 配置后，登录后在 `/admin/account` 或 `/admin/comments` 一键绑定 GitHub 账号，之后可在登录页使用 GitHub 登录；仅已绑定现有账号可登录，不开放注册；管理员可在 `/admin/accounts` 查看并解除绑定。
- **全局媒体中心**（`/admin/media`）：统一列表、搜索/类型/分类筛选、批量与拖放上传、上传进度/取消/重试、预览、详情与元数据编辑（文件名、alt、描述、分类）、替换、删除；支持图片（PNG/JPEG/WebP/GIF/AVIF，≤10MB；SVG ≤5MB 服务端净化）、视频（MP4/M4V/WebM/OGV/OGG，≤50MB）、音频（MP3/WAV/OGG/OGA/M4A/AAC/FLAC，≤30MB）、PDF 与 Markdown（≤10MB），缩略图 ≤2MB。上传按扩展名 + MIME + 内容签名校验（拒绝伪装文件），相同内容按 SHA-256 + 大小 + MIME 去重并复用已有素材；替换保持同一 ID/URL 并同步更新所有引用；删除仍被引用时返回 `409 MEDIA_IN_USE`（显式 `force=true` 才可强制删除）。
- 内容管理：文章、分类、标签、页面（经 Studio，支持空白/标准文章/指南/关于模板与结构化/媒体模块）、站点设置（含 Gitalk 与作者头像/首页主视觉/首页背景/默认分享图媒体字段）。管理员可在文章编辑器「文章」TAB 修改发布时间（按本机时区输入、保存为 UTC，不生成新内容修订）；未来时间会延后公开，过去时间会重排归档与列表，已发布文章不能清空时间。
- 多语言内容维护：文章与页面可手动复制源内容创建各语言译文，也可在后台文章编辑器或 Studio 页面设置中调用 **AI 翻译** 创建目标语言草稿（全局 AI Core 的 Provider/模型配置，可选模型、优化润色、附加翻译要求，并在 DeepSeek 搜索可用时按需开启搜索辅助；不覆盖原文、不自动发布）。Studio「语言版本」与文章编辑器「翻译」TAB 会显示当前语言和已关联数量，并列出未关联当前译文组的独立其他语言页面/文章，可直接点击打开；独立（单成员翻译组）且目标语言未被占用的文章/页面可点击「关联」，并入当前翻译组成为正式译文（只调整 `translation_group_id`，不改正文、slug 或发布状态）。编辑器有未保存修改时阻止切换/关联并提示先保存。AI 翻译（文章与页面）统一先创建 `translation_jobs` 后台任务，编辑界面以轮询显示进度，不阻塞长 HTTP 请求；文章发布后会自动为缺失目标语言创建首次翻译任务，并为已有 AI 译文但源修订过期的语言创建刷新任务，人工维护的译文不会被自动任务改写。文章编辑器为已有译文提供“重新翻译”，并可查看后台任务状态与失败原因；批量发布先统一入队，再以有界并发调度，避免模型调用突发。AI 未配置、调用失败或译文尚未发布时，公开站自动回退原文。分类/标签可在管理后台填写 en/ja 译文；设置与 Studio 支持按语言覆盖文案、导航与首页主题（留空字段继承内置译文；全局导航/写作主题已自定义且该语言未单独配置时沿用全局配置，导航链接自动本地化）。Settings → 多语言 可关闭多语言输出，关闭后语言编辑入口与语言版本列表隐藏，翻译/重译接口返回 `409 MULTILINGUAL_DISABLED`，自动翻译任务不再排期，Agent 写接口拒绝非默认 locale。
- 统一后台壳层：可折叠侧栏、页头、Modal、空状态与分页；后台按钮（30/28px）、输入框（32px）、Badge、Modal 与表单统一对齐 Studio 规范（4px 圆角、12.5px 字号、hairline 扁平分区与中性选中态）；普通后台页面保留底部悬浮「Pilot」入口（30px 高、等宽小标签、Lumia-Chat logo，深色主题自动反色适配），Studio 使用右侧「Pilot」标签且不挂载浮动入口。媒体选择弹窗为 1040px 单列网格 + 内联筛选，媒体中心保留扁平详情侧栏，不再包含重复的旧版面板组件。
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

推荐直接在后台配置 API Key，无需把模型 Key 写入 `.dev.vars` 或执行 `wrangler secret put <模型 Secret>`：

1. 首次启用后台加密存储时，配置一个 32 字节主密钥：`npx wrangler secret put CREDENTIALS_ENCRYPTION_KEY`，值可用 `openssl rand -base64 32` 生成；本地开发写入 `.dev.vars`。该主密钥只用于加解密，不会下发给浏览器。
2. 打开 `/admin?panel=providers`，在对应 Provider 上点击 **配置 Key**，粘贴 API Key 并保存。密钥以 AES-256-GCM 加密后存入 D1，页面和接口只返回“后台加密保存 / Worker Secret / 未配置”等来源状态，不会回显 Key。
3. 修改 Provider 的 Base URL 或 Secret 名称后，旧的后台 Key 会自动失效，需要重新保存；移除后台 Key 后若存在同名 Worker Secret，会继续使用它。

仍可继续使用 Worker Secret 方式：

```bash
npx wrangler secret put DEEPSEEK_API_KEY
```

`DEEPSEEK_API_KEY` 同时用于 DeepSeek 模型与官方搜索 API（`/api/ai/models` 的 `search` 字段会返回搜索是否可用及不可用原因）。本地开发写入 `.dev.vars`（已忽略提交）。后台保存的 Key 优先于同名 Worker Secret。打开 `/admin?panel=providers` 编辑内置 Provider，或用 `openai-compatible` 新增：

1. Base URL 填 OpenAI-compatible 根路径（通常以 `/v1` 结尾）。
2. **Worker Secret 名称**只填变量名（如 `DEEPSEEK_API_KEY`），不要粘贴 `sk-…` 密钥。
3. 保存后，只有 `enabled=true` 且 Worker Secret 或后台加密 Key 可用的模型才会标记为 `available=true`。

> `CREDENTIALS_ENCRYPTION_KEY` 丢失后，后台已保存的 Key 无法解密（状态显示为“无法解密”），需要重新填写；它不应与 D1 数据放在同一处备份中。不要提交 `.dev.vars`，也不要将模型 Key 或主密钥写入站点设置、内容或代码仓库。
>
> 加密存储用于降低 D1/备份单独泄漏时的风险；管理员账号或 Worker 运行环境被攻破时，攻击者仍可能消耗模型额度（但 API 不返回 Key）。请使用强管理员密码、限制管理员数量并定期轮换密钥。

## 配置

| 变量 / Secret | 说明 |
| --- | --- |
| `ADMIN_BOOTSTRAP_TOKEN` | 首次启动创建管理员的随机长令牌；初始化后请轮换或删除 |
| `SITE_URL` | 站点访问地址，用于 RSS、sitemap、站点设置与 Gitalk |
| `SITE_NAME` | 站点名称，默认 `Lumiaki` |
| `ENVIRONMENT` | `development` / `production` |
| `CREDENTIALS_ENCRYPTION_KEY` | 可选但推荐；32 字节 base64/base64url 或 64 位 hex 主密钥，用于加密后台保存的 Provider API Key。丢失后需重新填写已保存的 Key |
| `OPENAI_API_KEY` 等 | Provider 密钥兜底，可选；支持 OpenAI / DeepSeek / Kimi / Qwen / GLM / 自定义；后台保存的 Key 优先 |
| `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET` | 可选 GitHub OAuth App，用于后台 GitHub 登录绑定；回调 URL 填 `<SITE_URL>/api/auth/github/callback`，务必使用独立 OAuth App（不要复用 Gitalk） |
| `GITALK_*` | 可选 Gitalk 评论兜底配置；建议在后台设置 → 评论编辑，后台值优先 |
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
- 浏览器永远拿不到 Provider API Key。`model_providers` 只保存 `secret_name`；可选的 `provider_credentials` 只保存 AES-256-GCM 密文（随机 IV，附加数据绑定 Provider ID、Base URL 与 Secret 名称），主密钥 `CREDENTIALS_ENCRYPTION_KEY` 只来自 Worker Secret。密钥配置接口仅管理员可用，校验 CSRF、限流与生产 HTTPS，且从不返回、记录或审计明文 Key；修改 Base URL 或 Secret 名称会使旧密文失效。
- 所有业务写入经过 Repository/Service，固定 SQL + Prepared Statement。
- 多语言路由由 middleware 将 `/en`、`/ja` 前缀重写为无前缀路由并注入 `locals.locale`；`src/i18n/**` 随 Worker 打包静态文案。`site_settings.multilingualEnabled=false` 时 middleware 对语言前缀返回 302、公开 API 固定默认语言、sitemap 仅输出默认语言原文行，自动翻译任务直接跳过。公开 SQL 用 `WITH effective_posts` 按翻译组选出一篇“请求语言已发布译文 → 原文 → 默认语言 → 其他已发布译文”，并 JOIN 请求语言的分类/标签译文；仍只读取 `published_revision_id`，过期 AI 译文会在选择阶段被排除。AI 翻译通过 `TranslationGenerator` + 全局 `ModelGateway` 生成目标语言草稿，可选 DeepSeek 官方搜索辅助；发布后由 `translation_jobs` 记录任务并以异步 `waitUntil` 执行。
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
| `npm run db:migrate:test` | 应用测试站 D1 migration |
| `npm run deploy` | 构建并使用 `wrangler.jsonc` 部署 |
| `npm run deploy:prod` | 使用 `wrangler.production.jsonc` 部署维护者生产环境（`blog.yogofor.top`） |
| `npm run deploy:test` | 使用 `wrangler.test.jsonc` 部署测试环境（`lumiaki.yogofor.top`） |
| `npm run release -- patch` | 提升版本、更新 CHANGELOG、检查、提交、打标签并推送 |
| `node scripts/test-upstream.mjs` | 启动本地 OpenAI-compatible 测试上游 |
| `node scripts/e2e-local.mjs` | 运行本地 API E2E（需 dev server + 测试上游） |

## 部署到 Cloudflare

点击顶部 **Deploy to Cloudflare** 按钮即可由 Cloudflare 自动创建 D1 / KV / R2 并部署。构建配置：

- **Build command**：`npm run build`
- **Deploy command**：`npm run deploy`（执行 D1 remote migration 后 `wrangler deploy`）

一键部署使用 `wrangler.jsonc` 通用模板；维护者生产站点（`blog.yogofor.top`，独立 D1/KV/R2）位于 `wrangler.production.jsonc`，通过 `npm run deploy:prod` 发布；测试站点（`lumiaki.yogofor.top`）位于 `wrangler.test.jsonc`，通过 `npm run deploy:test` 发布。部署后至少配置 `ADMIN_BOOTSTRAP_TOKEN` 与 `SITE_URL`，然后在 `/login` 创建首位管理员。详见 [Cloudflare 部署文档](docs/cloudflare-deployment.md)。

## 安全与数据

- **密码**：PBKDF2-HMAC-SHA256，100,000 次迭代 + 随机盐。
- **会话**：随机 32 字节 Token，D1 只存 SHA-256 哈希；Cookie `HttpOnly; SameSite=Lax`，HTTPS 下附加 `Secure`。
- **CSRF / 同源**：写操作校验 `X-CSRF-Token`，存在 `Origin` 时校验同源；bootstrap 登录入口同样校验。
- **请求限制**：JSON 请求体默认上限 2MB（流式计数）；登录、bootstrap、搜索、Agent API 等使用 KV 限流。
- **高风险审批**：发布、删除、站点配置等需人类审批，绑定用户/会话/工具/参数哈希，消费后不可重放。
- **账号权限**：admin 隐式拥有全部权限；非 admin 可附加 `agent:configure` 以参与 Skill 配置并管理本人令牌；令牌作用域受所属账号角色上限约束，且每次请求按实时角色校验。
- **AI 写入边界**：常规内容工具只创建 Draft / draft revision / generation；编辑器 AI 修改先进入 Diff Review，接受后才保存新 revision。
- **公开只读**：公开 SQL 只读取 `published_revision_id`，草稿预览需要登录；每个翻译组按请求语言选择已发布译文或回退到原文，未发布译文不会出现在公开站。
- **多语言数据**：`migrations/0009_i18n.sql` 为文章/页面增加 `locale` 与 `translation_group_id`（同组译文共享分组，slug 按语言唯一），并新增 `category_translations` / `tag_translations`；`migrations/0012_translation_jobs.sql` 增加翻译任务表、`(group, locale)` 唯一约束与进行中任务唯一索引，`0016_translation_job_entity_unique.sql` 将进行中任务唯一索引扩展到 `(entity_type, group, target_locale, source_revision)`，使文章与页面共用任务表。界面文案是随 Worker 打包的 TS 资源（i18next core 按语言隔离实例），不依赖 Node 文件系统。AI 翻译使用全局 AI Core（`ModelGateway`）并只创建/刷新目标语言草稿；文章 `POST /api/posts/:id/translate` 使用 `retranslate` 显式刷新已有译文，页面 `POST /api/pages/:id/translate` 只创建缺失目标语言草稿；两者均返回 `202 { job }`，`GET` 同路径返回任务状态。`POST /api/{posts,pages}/:id/translation-attach` 用于把独立同语言文档关联进当前翻译组。DeepSeek 搜索使用 Worker Secret，密钥不会发送到浏览器；搜索结果按不可信外部数据处理。
- **数据归属**：D1 持久化内容/版本/会话/审批/审计，KV 用于限流与 Astro session binding，R2 存储媒体；不使用 localStorage 保存业务数据。
- **响应头**：`nosniff`、`Referrer-Policy`、`X-Frame-Options: SAMEORIGIN`、`Permissions-Policy`、基础 CSP（`frame-ancestors/base-uri/form-action/object-src`）与 HTTPS HSTS。

## 已知限制

- 未接入 Cloudflare Queues；文章/页面的翻译任务先由请求的 `waitUntil` 即时启动，并由 `src/worker.ts` 的自定义 Worker 入口在每分钟 Cron Trigger 中继续清理 `translation_jobs` 队列、回收中断的 `running` 任务。文章批量任务以最多 2 个并发运行；任务表保留状态与失败原因，但没有事件驱动队列或按源修订自动重试。手动翻译与自动翻译失败后都可在编辑界面重新发起。
- 认证为单站点 bootstrap 模型，没有公开注册、找回密码、修改登录邮箱或账号删除；可选 GitHub OAuth 仅用于已确认绑定的现有账号登录（不自动注册、不自动绑定、不保存 GitHub access token），子账号由管理员在 `/admin/accounts` 创建并分配角色/附加权限。
- 站内评论表与审核接口未实现；`/admin/comments` 现在展示 Gitalk 接入状态、前置条件、评论仓库入口与一键 GitHub 绑定入口，不提供站内评论审核列表。可选 Gitalk 评论区使用 GitHub Issues，文章页可在编辑器单独启停，并可由 Studio 作为页面/首页模块复用；它不写入站内 D1，也不提供站内审核/回复管理。
- 插件 UI 描述符已建模，但尚未实现按描述符的通用渲染器。
- 仓库内没有真实 Provider 凭据验证；E2E 只覆盖协议、Agent、工具、持久化与安全边界。
- 多语言覆盖 zh-CN（默认无前缀）/ en / ja，范围包括公开界面与内容；译文可在后台文章编辑器或 Studio 手动复制或通过 AI 翻译创建草稿，独立同语言文章/页面可一键关联进当前翻译组。文章在发布后自动为缺失或过期的 AI 译文排入翻译/重译任务（主发布接口、后台批量发布与 Agent 发布接口），但自动任务只更新目标语言草稿，不自动发布，也不改写人工维护的译文；AI 对话工具内的发布尚未触发自动排期。页面只在缺失时手动发起 AI 翻译（后台任务 + 轮询）或复制，不参与发布后的自动翻译/重译任务。后台管理界面仍为中文。DeepSeek 官方搜索仅在配置启用的 DeepSeek Provider 与 `DEEPSEEK_API_KEY` 时可用。Settings → 多语言 的 `multilingualEnabled` 开关可整体关闭多语言输出；外部 Skill 默认只创建用户请求语言的版本，不自动生成外语版本，只有用户明确要求且多语言开启时才通过 `POST /api/agent/{posts,pages}/:id/translations` 创建同组草稿译文。
- Studio 尚未实现「将任意页面设为首页」；Studio Pilot 当前直接修改当前页面的 Schema，正文级 Diff Review 仍在文章编辑器的文章 Pilot 中完成。媒体中心统一位于 `/admin/media`；文章编辑器、Settings、Studio 全局/模块媒体字段与页面媒体区块通过共享 `MediaPickerModal`/`MediaField` 选取或上传素材，不再维护重复的上传组件。

## 文档

- [系统架构](ARCHITECTURE.md)
- [AI Core](docs/ai-core.md) · [插件系统](docs/plugin-system.md) · [Haklex 集成](docs/haklex-integration.md)
- [API 合约](docs/api.md) · [Cloudflare 部署](docs/cloudflare-deployment.md)
- [管理后台 UI](docs/admin-ui.md) · [Lumiaki Studio](docs/lumia-studio.md) · [动效系统](docs/motion-system.md)
- [Gitalk 评论](docs/gitalk-comments.md) · [架构审计](docs/architecture-audit.md)
- [AGENTS.md](AGENTS.md) — 面向 AI Agent / 开发者的约定

## License

本项目未附带根级 LICENSE 文件。参考实现 Lumia Chat（MIT）与 Haklex（MIT）的许可证与版权归各自作者所有；Lumiaki 为独立产品，不依赖 Lumia Chat 运行。
