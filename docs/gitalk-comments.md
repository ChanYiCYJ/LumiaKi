# Gitalk 评论区接入

文章详情页可选接入 [gitalk](https://github.com/gitalk/gitalk)（GitHub Issues 评论组件）。文章评论区固定在底部“Related writing”之后，复用原文的窄栏宽度；**未配置或未启用时完全不渲染评论区**，不改变现有文章页面。Gitalk 同时是 Studio 的「评论区」组件（`comments` 页面区块），可放入独立页面或首页模块，与文章共用同一份站点配置与评论样式；每篇文章还可在编辑器中单独关闭评论区。

推荐在管理后台 **设置 → 评论**（`/admin/settings?tab=gitalk`）配置并启停；配置保存到 D1 `site_settings` 的 `gitalk` 键。环境变量 `GITALK_*` 作为未保存字段的兜底。`/admin/comments` 是接入状态页：展示启用状态、OAuth App/仓库前置条件、评论仓库入口与一键 GitHub 绑定，不保存评论正文。

## 1. 前置条件

Gitalk 使用 GitHub Issues 保存评论，需要：

1. 一个 **公开** GitHub 仓库（Issues 已启用），用于保存每个页面一条 issue；
2. 一个 **专用 GitHub OAuth App**（Settings → Developer settings → OAuth Apps → New OAuth App）：
   - Homepage URL：你的站点 URL；
   - Authorization callback URL：你的站点源（例如 `https://blog.example.com/`；Gitalk 会使用当前文章 URL 作为 redirect_uri）；
   - 记下 Client ID 与 Client Secret。
3. 仓库 owner / 管理员 GitHub 用户名作为 `GITALK_OWNER`、`GITALK_ADMIN`。只有 `admin` 列表中的用户可以自动初始化 issue（Gitalk 行为）；普通读者用 GitHub 登录后评论。

> Gitalk 1.8.0 最后更新较早。它会把 OAuth Client Secret 放在浏览器端（包括 GitHub API Basic Auth），这是该组件的设计，不是本项目的疏忽。**请只用专用 OAuth App**，不要复用 GitHub PAT 或任何高权限凭据；如果安全要求更高，应替换为服务端 OAuth 评论系统。Gitalk 还带有较旧的浏览器依赖（如 axios 0.19.2 等打包在预构建 bundle 中），上线前请按你的安全基线评估。

## 2. 后台设置或环境变量

### 2.1 后台 设置 → 评论

以 admin 登录 → `/admin/settings?tab=gitalk` → **评论**（或从 `/admin/comments` 进入）。字段包括：

- 启用 Gitalk 评论；
- GitHub OAuth App Client ID / Client Secret；
- 仓库 Owner / 仓库名称；
- 管理员 GitHub 用户名（逗号分隔，默认使用 Owner）；
- Issue 标签（默认 `Gitalk`）、界面语言（默认 `zh-CN`）；
- OAuth Token 代理（默认本站 `/api/comments/gitalk/token`）；
- Gitalk 免打扰模式。

行为：

- 读取 `GET /api/admin/settings` 时 **Client Secret 永远不返回**，只返回 `hasClientSecret` 布尔；留空保存表示保留已存 secret，环境变量里的 secret 也会继续作为兜底。
- 后台优先于环境变量：D1 中非空的字段覆盖同名环境变量，未保存/为空的字段回退到环境变量。
- 后台启停开关写入 `gitalk.enabled`；显式关闭后即使环境变量仍有完整配置，文章页也不会显示评论区。
- `gitalk` 配置保存在 `site_settings`（`key = 'gitalk'`）；写入仍走 Repository/Service 与 `siteSettingsUpdateSchema` 校验，保存动作记录 `settings.update` 审计（只记录顶层键名，不记录 secret）。
- 只有 admin 可保存；GET 可由已登录后台用户读取，但不会得到 Client Secret。
- Client Secret 输入框下方展示安全提示：Gitalk 会把 Secret 下发浏览器，只能使用无其他权限的专用 OAuth App，不得填写 PAT 或复用登录用 OAuth App。

### 2.2 环境变量（兜底/部署级配置）

环境变量配置到本地 `.dev.vars`，生产通过 `wrangler secret put` / Dashboard 或 `wrangler.jsonc` `vars` 提供。后台未保存的字段才会使用这里的值；四项必填全部存在（或后台已保存完整字段）时评论区才出现：

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `GITALK_CLIENT_ID` | 是 | OAuth App Client ID |
| `GITALK_CLIENT_SECRET` | 是 | OAuth App Client Secret（Gitalk 需要下发浏览器） |
| `GITALK_REPO` | 是 | 保存评论的公开仓库名（不含 owner） |
| `GITALK_OWNER` | 是 | 仓库 owner（用户或组织） |
| `GITALK_ADMIN` | 否 | 逗号分隔的 GitHub 登录名，可自动初始化 issue；缺省为 `[owner]` |
| `GITALK_LABELS` | 否 | 逗号分隔 issue 标签；默认 `Gitalk` |
| `GITALK_LANGUAGE` | 否 | Gitalk 界面语言；默认 `zh-CN` |
| `GITALK_PROXY` | 否 | 自定义 OAuth token 代理 URL；缺省使用本站 `/api/comments/gitalk/token` |
| `GITALK_DISTRACTION_FREE_MODE` | 否 | `true/1/yes/on` 开启 Gitalk 的免打扰模式；默认 `false` |

本地示例（`.dev.vars`，已被 ignore）：

```dotenv
GITALK_CLIENT_ID=Iv1_xxxxxxxxxxxx
GITALK_CLIENT_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
GITALK_REPO=lumia-comments
GITALK_OWNER=ChanYiCYJ
GITALK_ADMIN=ChanYiCYJ
GITALK_LABELS=Gitalk
```

生产示例：

```bash
npx wrangler secret put GITALK_CLIENT_ID
npx wrangler secret put GITALK_CLIENT_SECRET
# 其他非敏感字段可放在 wrangler.jsonc vars 或 Dashboard
```

修改本地 `.dev.vars` 后需重启 dev server；后台 Settings 的修改保存后即时生效（下个文章页请求读取 D1）。全部/部分必填缺失或显式关闭时，`resolveGitalkConfig` 返回 `null`，文章页/页面区块/首页模块都不输出评论区。

### 2.3 文章级开关与 Studio 评论区组件

- **每篇文章独立启停**：文章编辑器右侧「展示」区新增「启用评论区」开关（`EditorSettingsPanel`）。状态随文章修订的 `metadata.commentsEnabled` 保存；字段缺失（历史文章、导入文章）按启用处理，因此升级后既有文章的行为不变。关闭后文章页不输出评论区、不加载 Gitalk，但不会删除 GitHub issue 或已有评论；重新启用后沿用同一条 issue。
- 开关只在站点 Gitalk 已完整配置且 `enabled=true` 时可用；未配置时开关禁用并提示先到 **Settings → 评论** 完成配置。该开关作用于当前语言的文章修订；复制译文会继承源文章的开关，AI 翻译保留目标草稿自己的元数据，可分别设置。
- **Studio 组件**：页面 Schema 新增 `comments` 区块（只保存 `title`、`description` 与通用布局字段，绝不保存 OAuth/仓库凭据）。在 Studio 的「组件 → + 添加 → 评论区」添加；仅当 Gitalk `configured && enabled` 时可添加，每个页面最多一个（服务端 Schema 校验会拒绝多个 `comments` 区块，复制操作也被禁用）。组件建议放在内容末尾，可按通用模块设置宽度、对齐、背景、间距与可见性。
- 普通页面、页面预览与首页模块都由服务端 `resolvePublicCommentsConfig()` 解析同一份 Gitalk 配置；issue id 使用**公开路径**（页面 `/pages/<slug>`、首页 `/`；预览页同样使用公开路径，不使用 `/preview/...`），因此预览与发布后共用同一讨论。标题缺省使用当前语言的 `post.commentsTitle`，说明缺省使用 `post.commentsNote`。
- 未配置或未启用时：公开页面完全不输出 `comments` 区块（与文章页一致），不加载 Gitalk 脚本；Studio 画布显示「尚未配置」占位并在面板中提示，方便删除或等待配置。文章底部评论区的位置仍由文章模板固定，不在 Studio 中自由摆放，避免评论区脱离文章主体。

## 3. 同源 OAuth 代理

Gitalk 默认依赖公共 CORS 代理 `cors-anywhere.azm.workers.dev`，并不可靠。本项目提供：

```text
POST /api/comments/gitalk/token
```

- 只接受 JSON `{ code, ... }`，校验 `code`；
- 使用与评论区相同的 effective Gitalk 配置（后台保存的 Client ID/Secret 优先，`GITALK_CLIENT_ID`/`GITALK_CLIENT_SECRET` 兜底）向 `https://github.com/login/oauth/access_token` 交换 token；因此只在后台保存凭据时也能正常换码；
- 忽略请求体里 Gitalk 发来的 `client_id/client_secret`，支持 Gitalk 的请求格式；
- 返回 GitHub 的 JSON 响应；失败返回统一错误外壳/503，不记录密钥；
- 公开、无需 Cookie、KV 限流 30 次/5 分钟/IP；未配置 Gitalk 时返回 503。

若配置了 `GITALK_PROXY`，Gitalk 会直接使用它（需自行保证 CORS 与 GitHub 交换逻辑）。站点自建代理只承担 OAuth 交换；评论的读写仍由 Gitalk 在浏览器通过 GitHub API 用 OAuth App 凭据完成。

## 4. 实现位置

- `src/components/comments/GitalkComments.tsx`：唯一的评论区 React 岛屿，文章页、Studio 页面区块与首页模块共用。通过 `import('gitalk/dist/gitalk.min.js')` 懒加载预构建 bundle；自带 `IntersectionObserver`（`rootMargin: 240px`），只有评论区接近视口才加载 Gitalk，`?code=` OAuth 回调或缺少观察器时立即加载。`gitalk/dist/gitalk.css` 和 `src/styles/comments.css` 只作用于评论区。
- `src/components/comments/ArticleComments.astro`：文章页评论外壳；仅在文章 `commentsEnabled !== false` 且站点配置完整可用时渲染，标题立即输出，`client:visible` / OAuth 回调时 `client:load`。未配置/未启用时不渲染任何节点。
- `src/config/gitalk.ts`：配置解析、`isGitalkConfigComplete` / `isGitalkAvailable`、稳定 issue id。`id` 去掉 query/hash，短 slug 生成 `lumia-posts-<slug>`，超过 50 字符时使用 FNV-1a 短哈希；同一文章始终复用同一条 issue。
- `src/server/services/public-comments.ts`：文章、普通页面与首页共用 `resolvePublicCommentsConfig()` / `resolveCommentsSiteUrl()`，统一标题、正文、语言与路径规则。
- `src/server/services/site-settings-service.ts`、`src/server/validation/settings.ts`、`src/components/admin/SettingsPanel.tsx`：Gitalk 设置读取/保存、secret 不回显、后台 Gitalk 分区与校验。
- `src/server/services/gitalk-token-service.ts`：解析 effective Gitalk 凭据并交换 OAuth code；`src/pages/api/comments/gitalk/token.ts` 只负责请求校验、响应与限流。
- `src/pages/admin/comments/index.astro`：接入状态页（启用状态、前置条件、仓库 Issues 入口、一键 GitHub 绑定与模型 Key 入口）；`src/pages/admin/settings/index.astro` 支持 `?tab=gitalk` 深链。
- `src/components/admin/ProfilePanel.tsx`：个人资料中的一键 GitHub 绑定；OAuth App 未配置时仅对 admin 展示回调 URL、环境变量与创建步骤。
- `src/layouts/ArticleLayout.astro`：文章评论区固定在 `article-after` 内、Related writing 之后。
- `src/ai/generators/schema-generator.ts`：`commentsSectionSchema` 与页面 Schema 单评论区校验；不包含任何凭据字段。
- `src/components/pages/PageSchemaRenderer.tsx`、`src/pages/pages/[slug].astro`、`src/pages/preview/pages/[id].astro`、`src/components/home/HomeModules.astro`、`src/pages/index.astro`：页面/首页评论区模块渲染与服务端配置解析；Studio 预览使用公开路径作为 issue id，未配置时仅 Studio 显示占位。
- `src/components/studio/StudioApp.tsx`、`src/styles/studio.css`：Studio 模块目录/缩略图/表单/校验与「未配置」提示；不新增第二套 Gitalk 设置界面。
- `src/modules/editor/components/EditorSettingsPanel.tsx`、`BlogEditor.tsx`、`src/pages/admin/posts/[id]/edit.astro`、`src/server/validation/content.ts`、`src/server/blog/repository.ts`、`src/server/blog/public-detail.ts`：文章级 `commentsEnabled` 编辑、校验、持久化与公开读取。
- `src/pages/api/comments/gitalk/token.ts`：OAuth 交换代理。
- `src/styles/comments.css`：Loading 骨架、错误重试与 Gitalk 基础样式的中性色/暗色适配；文章页与页面组件共用 `.comments-island`。

## 5. 行为与性能

- 未配置/未启用（或文章关闭、页面区块未配置）时：不显示评论标题/模块、不加载 Gitalk JS bundle、不发送 GitHub 请求。开发模式下 Vite 仍可能提前请求 `gitalk.css`（组件样式）与源码模块，但不会下载 `gitalk.min.js`、不会创建 `.comments-island`/`.gt-container`。
- 已配置时：标题/模块立即由服务端与页面渲染输出，Gitalk 在评论区接近视口（240px 预加载）时按需加载；加载期间显示骨架条，失败时显示“重试”按钮。Gitalk 初始化后由其自身提供登录、评论框、列表与分页。即使宿主组件是 `client:load`，也不会在首屏立即下载 Gitalk bundle。
- 主题与排版：文章评论区与 Studio 页面组件共用 `.comments-island` 与 `comments.css`；`comments.css` 覆盖 Gitalk 容器的字体、边框、按钮、输入框及评论底色以适配站点的明暗主题；页面组件的外层宽度/对齐/间距沿用 `PageSchemaRenderer` 的模块布局规则。Gitalk 内部 Markdown 规则仍来自其自身 CSS。
- Gitalk OAuth 回调：GitHub 重定向回当前页面并带 `code`；命中 `?code=` 时评论区组件跳过 IntersectionObserver 立即加载。Gitalk 处理后会调用 `history.replaceState` 移除 `code`；本页的 ClientRouter 不会拦截该外部回调。

## 6. 验证范围

已验证（2026-12-29）：

- 单元测试 `tests/gitalk-config.test.ts`（7 项）：未完整配置时返回 null、issue id 稳定/去 query/≤50 字符/长 slug 哈希、admin/label/language/proxy/distractionFreeMode 环境变量解析、D1 覆盖/逐字段兜底、显式关闭。
- 单元测试 `tests/gitalk-settings.test.ts`（2 项）：后台读取不回显 secret、`hasClientSecret` 正确、保存后重新读取保留 secret、留空更新不擦除 secret、关闭后公开解析返回 null。
- 临时完整测试配置下，浏览器真实加载 `gitalk.min.js` 与 CSS；滚动到评论区后生成 `.gt-container`，`data-gitalk-status="ready"`；未出现页面错误。
- 使用 Playwright 拦截 `api.github.com` 返回空 issue 列表时，Gitalk 正常渲染 “未找到相关的 Issues 进行评论 … 使用 GitHub 登录”，`consoleErrors: []`、`pageErrors: []`。
- 移除配置并重启后，文章页 `.article-comments` 数量为 0，不产生 Gitalk 请求。
- 后台 设置 → 评论：通过真实浏览器登录 admin，填写 Client ID/Secret/Owner/Repo 并启用保存；`GET /api/admin/settings` 返回 `configured=true`、`hasClientSecret=true`、`clientSecret=""`；刷新后 secret 显示“已配置，留空保持不变”；文章页出现评论区并渲染 Gitalk；清理本地 `gitalk` 设置后文章页评论区为 0。测试中 GitHub API 以 Playwright 模拟；本地测试凭据已清理。
- 生产构建包含懒加载 `gitalk.min.*.js` chunk（约 1.2MB unminified/含 Vite 包装，仅评论区加载）。

补充（2026-12-30）：

- Vitest `tests/gitalk-token.test.ts`（4 项）验证后台保存凭据优先、env 兜底、禁用/不完整时拒绝，以及换码请求使用服务端凭据、上游错误与不可读响应映射。
- 浏览器真实加载评论的验证仍来自 2026-12-29；本次未使用真实 GitHub OAuth App 重新跑评论发表/审核流程。
- 本次「画面组件 + 文章级开关」增量：`tests/comments-integration.test.ts`（8 项）覆盖 `comments` 区块 Schema（拒绝凭据字段/每页最多一个/保留布局字段）、`pageSchemaToRenderModel` 保留区块、共享配置的标题/公开路径/首页/禁用门控、`isGitalkAvailable`、公开文章 `commentsEnabled` 缺省/显式关闭与 metadata 校验。
- 浏览器验证（Playwright-core + 系统 Chrome，临时 Gitalk 配置与临时页面/文章，GitHub API 以路由拦截模拟，验证后已删除并移除临时配置）：
  - Studio 21/21：未配置时「评论区」按钮禁用并显示 Settings → 评论 指引；配置后通过「+ 添加 → 评论区」自动保存一个仅含展示/布局字段的区块、返回卡片列表可见、属性面板显示「评论区已就绪」、画布渲染共享 `.comments-island`；发布后公开页渲染标题，评论区距首屏 3274px，滚动前不请求 Gitalk JS bundle，滚动后请求并挂载 `.gt-container`。
  - 文章开关 10/10：配置态开关可用、历史文章默认开启；关闭并保存后 API 元数据为 `false`、发布后文章页无评论区；重新开启保存发布后恢复；未配置态开关禁用且提示前往配置。
  - 首页模块 2/2：临时把 `comments` 区块追加到 `home-modules` 草稿，Studio 预览（`/?studio=1`）渲染共享 `.comments-island`；移除 Gitalk 配置后只显示 Studio 占位，随后恢复草稿与配置。
- 全量检查（同一代码版本）：`npm run typecheck` 0 errors / 0 warnings / 14 hints（481 files）；`npm run lint` 0 errors（1 条 warning 位于 `src/ai/tools/builtin/media.ts`，非评论改动）；`npm test` 35 文件 / 271 项通过；`npm run build` 成功（首次并行构建争用 `dist` 失败，重试成功；>500kB chunk 提示为既有）。

**未验证**：真实 GitHub OAuth App 的登录跳转、真实仓库 issue 初始化、发表/回复/删除评论、GitHub API 限流下的行为。没有使用真实 GitHub 凭据，因此不能声称真实评论流程已在生产或真实仓库中跑通。配置好上述 env 后，请依次验证：首次登录 → 管理员初始化 issue → 发表评论 → 刷新后持久化 → 删除/回复。

## 7. 常见问题

| 现象 | 检查 |
| --- | --- |
| 文章页没有 Comments | 后台 `/admin/comments` 或 设置 → 评论 是否显示已启用且四项必填完整；或 env 是否完整；文章编辑器「展示 → 启用评论区」是否被关闭；修改 `.dev.vars` 后是否重启 dev；生产是否重新部署并生效 |
| Studio 添加不了「评论区」 | 先在后台 Settings → 评论 完整配置并启用 Gitalk；每个页面只能有一个评论区，已存在时添加按钮会禁用 |
| 页面/首页的评论区区块不显示 | 确认该区块 `visible` 未关闭、站点 Gitalk 已配置并启用；公开站不会输出未配置的评论区，Studio 画布仍会显示「尚未配置」占位以便删除或等待配置 |
| 显示“未找到相关的 Issues” | `GITALK_ADMIN` 是否包含当前登录 GitHub 用户；仓库是否公开且启用 Issues；`GITALK_OWNER/REPO` 是否正确 |
| GitHub OAuth 回调 `redirect_uri` 错误 | OAuth App 的 Authorization callback URL 是否包含站点根/域名；必须与 `SITE_URL` 的站点一致 |
| OAuth 登录后一直停在文章页且未评论 | 评论区可能在折叠线以下；OAuth 回调用 `client:load` 立即初始化；检查 `/api/comments/gitalk/token`，确认后台保存或 env 中的 Gitalk Client Secret 可用且评论区已启用 |
| 控制台 404 / GitHub API 错误 | 多为仓库/issue 不存在，或 `GITALK_OWNER/REPO` 拼写错误；默认测试配置使用假仓库会出现 |
| 评论样式与站点不一致 | Gitalk 1.8.0 自带 UI；`src/styles/comments.css` 做了中性主题桥接，但不会重写其内部全部 UI |
| 安全审计提示旧依赖 | Gitalk 1.8.0 的预构建 bundle 包含旧 axios/core-js；若不能接受，应改用服务端 OAuth 评论方案，而不是继续放宽权限 |
