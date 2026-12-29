# Gitalk 评论区接入

文章详情页可选接入 [gitalk](https://github.com/gitalk/gitalk)（GitHub Issues 评论组件）。评论区位于文章底部“Related writing”之后，复用原文的窄栏宽度；**未配置或未启用时完全不渲染评论区**，不改变现有文章页面。

推荐在管理后台 **Settings → Gitalk**（`/admin/settings`）配置并启停；配置保存到 D1 `site_settings` 的 `gitalk` 键。环境变量 `GITALK_*` 作为未保存字段的兜底。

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

### 2.1 后台 Settings → Gitalk

以 admin 登录 → `/admin/settings` → **Gitalk**。字段包括：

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

修改本地 `.dev.vars` 后需重启 dev server；后台 Settings 的修改保存后即时生效（下个文章页请求读取 D1）。全部/部分必填缺失或显式关闭时，`resolveGitalkConfig` 返回 `null`，文章页不输出评论区。

## 3. 同源 OAuth 代理

Gitalk 默认依赖公共 CORS 代理 `cors-anywhere.azm.workers.dev`，并不可靠。本项目提供：

```text
POST /api/comments/gitalk/token
```

- 只接受 JSON `{ code, ... }`，校验 `code`；
- 使用 Worker 环境变量中的 `GITALK_CLIENT_ID` / `GITALK_CLIENT_SECRET` 向 `https://github.com/login/oauth/access_token` 交换 token；
- 忽略请求体里 Gitalk 发来的 `client_id/client_secret`，支持 Gitalk 的请求格式；
- 返回 GitHub 的 JSON 响应；失败返回统一错误外壳/503，不记录密钥；
- 公开、无需 Cookie、KV 限流 30 次/5 分钟/IP；未配置 Gitalk 时返回 503。

若配置了 `GITALK_PROXY`，Gitalk 会直接使用它（需自行保证 CORS 与 GitHub 交换逻辑）。站点自建代理只承担 OAuth 交换；评论的读写仍由 Gitalk 在浏览器通过 GitHub API 用 OAuth App 凭据完成。

## 4. 实现位置

- `src/components/comments/GitalkComments.tsx`：React 岛屿，通过 `import('gitalk/dist/gitalk.min.js')` 懒加载预构建 bundle；`gitalk/dist/gitalk.css` 和 `src/styles/comments.css` 只作用于评论区。
- `src/components/comments/ArticleComments.astro`：服务端读取 env + `site_settings.gitalk` 并合并解析配置；文章页 URL 搜索参数有 `code`（OAuth 回调）时立即加载，否则 `client:visible` 等评论区滚动进入视口才加载。未配置/未启用时不渲染任何节点。
- `src/config/gitalk.ts`：配置解析、稳定 issue id。`id` 去掉 query/hash，短 slug 生成 `lumia-posts-<slug>`，超过 50 字符时使用 FNV-1a 短哈希；同一文章始终复用同一条 issue。
- `src/server/services/site-settings-service.ts`、`src/server/validation/settings.ts`、`src/components/admin/SettingsPanel.tsx`：Gitalk 设置读取/保存、secret 不回显、后台 Gitalk 分区与校验。
- `src/layouts/ArticleLayout.astro`：评论区在 `article-after` 内、Related writing 之后。
- `src/pages/api/comments/gitalk/token.ts`：OAuth 交换代理。
- `src/styles/comments.css`：Loading 骨架、错误重试与 Gitalk 基础样式的中性色/暗色适配。

## 5. 行为与性能

- 文章页未配置/未启用时：不显示 “Comments” 标题、不加载 Gitalk 脚本、不发送 GitHub 请求。
- 已配置时：标题立即存在，Gitalk 在评论区接近视口时按需加载；加载期间显示两条骨架条，失败时显示“重试”按钮。Gitalk 初始化后由其自身提供登录、评论框、列表与分页。
- 主题：`comments.css` 覆盖 Gitalk 容器的字体、边框、按钮、输入框及评论底色以适配站点的明暗主题；Gitalk 内部 Markdown 规则仍来自其自身 CSS。
- Gitalk OAuth 回调：GitHub 重定向回文章 URL 并带 `code`；Gitalk 处理后会调用 `history.replaceState` 移除 `code`；本页的 ClientRouter 不会拦截该外部回调。

## 6. 验证范围

已验证（2026-12-29）：

- 单元测试 `tests/gitalk-config.test.ts`（7 项）：未完整配置时返回 null、issue id 稳定/去 query/≤50 字符/长 slug 哈希、admin/label/language/proxy/distractionFreeMode 环境变量解析、D1 覆盖/逐字段兜底、显式关闭。
- 单元测试 `tests/gitalk-settings.test.ts`（2 项）：后台读取不回显 secret、`hasClientSecret` 正确、保存后重新读取保留 secret、留空更新不擦除 secret、关闭后公开解析返回 null。
- 临时完整测试配置下，浏览器真实加载 `gitalk.min.js` 与 CSS；滚动到评论区后生成 `.gt-container`，`data-gitalk-status="ready"`；未出现页面错误。
- 使用 Playwright 拦截 `api.github.com` 返回空 issue 列表时，Gitalk 正常渲染 “未找到相关的 Issues 进行评论 … 使用 GitHub 登录”，`consoleErrors: []`、`pageErrors: []`。
- 移除配置并重启后，文章页 `.article-comments` 数量为 0，不产生 Gitalk 请求。
- 后台 Settings → Gitalk：通过真实浏览器登录 admin，填写 Client ID/Secret/Owner/Repo 并启用保存；`GET /api/admin/settings` 返回 `configured=true`、`hasClientSecret=true`、`clientSecret=""`；刷新后 secret 显示“已配置，留空保持不变”；文章页出现评论区并渲染 Gitalk；清理本地 `gitalk` 设置后文章页评论区为 0。测试中 GitHub API 以 Playwright 模拟；本地测试凭据已清理。
- 生产构建包含懒加载 `gitalk.min.*.js` chunk（约 1.2MB unminified/含 Vite 包装，仅评论区加载）。

**未验证**：真实 GitHub OAuth App 的登录跳转、真实仓库 issue 初始化、发表/回复/删除评论、GitHub API 限流下的行为。没有使用真实 GitHub 凭据，因此不能声称真实评论流程已在生产或真实仓库中跑通。配置好上述 env 后，请依次验证：首次登录 → 管理员初始化 issue → 发表评论 → 刷新后持久化 → 删除/回复。

## 7. 常见问题

| 现象 | 检查 |
| --- | --- |
| 文章页没有 Comments | 后台 Settings → Gitalk 是否启用且四项必填完整；或 env 是否完整；修改 `.dev.vars` 后是否重启 dev；生产是否重新部署并生效 |
| 显示“未找到相关的 Issues” | `GITALK_ADMIN` 是否包含当前登录 GitHub 用户；仓库是否公开且启用 Issues；`GITALK_OWNER/REPO` 是否正确 |
| GitHub OAuth 回调 `redirect_uri` 错误 | OAuth App 的 Authorization callback URL 是否包含站点根/域名；必须与 `SITE_URL` 的站点一致 |
| OAuth 登录后一直停在文章页且未评论 | 评论区可能在折叠线以下；OAuth 回调用 `client:load` 立即初始化；检查 `/api/comments/gitalk/token` 与 `GITALK_CLIENT_SECRET` |
| 控制台 404 / GitHub API 错误 | 多为仓库/issue 不存在，或 `GITALK_OWNER/REPO` 拼写错误；默认测试配置使用假仓库会出现 |
| 评论样式与站点不一致 | Gitalk 1.8.0 自带 UI；`src/styles/comments.css` 做了中性主题桥接，但不会重写其内部全部 UI |
| 安全审计提示旧依赖 | Gitalk 1.8.0 的预构建 bundle 包含旧 axios/core-js；若不能接受，应改用服务端 OAuth 评论方案，而不是继续放宽权限 |
