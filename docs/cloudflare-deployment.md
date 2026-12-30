# Cloudflare 部署与运维

本项目是 **单个 Cloudflare Worker**（Astro 7 SSR + `@astrojs/cloudflare` 14.4.11），绑定：

| 绑定 | 资源 | 用途 |
| --- | --- | --- |
| `DB` | D1 `lumia-blog-db` | 用户/会话、文章/页面/修订、会话消息、Agent runs/tool calls、Provider 配置（无密钥）、审批、审计、媒体元数据、生成草稿 |
| `KV` | KV namespace（示例名 `LUMIA_RATE_LIMIT`） | 限流固定窗口；Astro adapter 的 session 支持也使用该 KV 绑定，但业务认证使用 D1 自定义 session |
| `MEDIA` | R2 `lumia-blog-media` | 上传的图片/视频/音频/PDF/Markdown 原文件与可选缩略图（key 由服务端生成，公开经 `/api/media/:id/content` 与 `/thumb` 读取） |

未配置任何 Queue producer/consumer；没有自定义 Worker entrypoint。`wrangler.jsonc` 的 `main` 是 `@astrojs/cloudflare/entrypoints/server`。

仓库维护三份 Wrangler 配置：

- `wrangler.jsonc`：通用模板，供 README 的 **Deploy to Cloudflare** 一键部署按钮与他人自托管使用。D1/KV 使用占位 ID，Cloudflare 会在一键部署流程中自动创建并替换；不包含自定义域。
- `wrangler.production.jsonc`：维护者生产站点 `blog.yogofor.top`（Worker `lumiaki-blog`，独立 D1/KV/R2 资源），通过 `npm run deploy:prod` 使用。
- `wrangler.test.jsonc`：维护者测试站点 `lumiaki.yogofor.top`（Worker `lumia-blog`，独立 D1/KV/R2 资源），通过 `npm run deploy:test` 使用。

## 0. 一键部署（推荐新用户）

点击 [README](../README.md#一键部署到-cloudflare) 中的 **Deploy to Cloudflare** 按钮。Cloudflare 会把仓库克隆到你的 GitHub 账号，并在你的 Cloudflare 账号中自动创建 D1/KV/R2、构建并部署 Worker。随后在 Worker 的 Variables/Secrets 中设置 `ADMIN_BOOTSTRAP_TOKEN`、`SITE_URL` 与所需的模型 Provider 密钥。R2 需要先在 Cloudflare 账号中开通。

构建配置应使用 Build command `npm run build`、Deploy command `npm run deploy`；`npm run deploy` 会执行 `wrangler d1 migrations apply DB --remote` 后运行 `wrangler deploy`。如果按钮没有自动填入这些命令，请手动填写。使用按钮时不需要执行下面的手动资源创建与替换 ID 步骤。

## 1. 前置条件

- Node.js ≥ 22.23.4（`package.json#engines`）；
- Cloudflare 账号与 `wrangler login`（或 `CLOUDFLARE_API_TOKEN`）；
- 依赖已安装：`npm ci`（lockfile 包含直接依赖 `linkedom`）。

当前 Wrangler 为 4.x；配置兼容日期为 `2026-08-04`，启用 `nodejs_compat`。不要在没有验证的情况下自行升 major；以仓库 `package.json`/lockfile 为准。

## 2. 创建资源

在仓库根目录执行：

```bash
npx wrangler d1 create lumia-blog-db
npx wrangler kv namespace create LUMIA_RATE_LIMIT
npx wrangler r2 bucket create lumia-blog-media
```

手动自托管时，记录创建输出：

- D1 → `database_id`，替换 `wrangler.jsonc` 中的 `00000000-0000-0000-0000-000000000000`；
- KV → `id`（32 位），替换 `wrangler.jsonc` 中的 `00000000000000000000000000000000`。

R2 绑定使用 `bucket_name`，不需要额外 ID。若账号已有同名资源，改用 `wrangler d1 list` / `wrangler kv namespace list` / `wrangler r2 bucket list` 获取实际值。

> 仓库维护者的生产部署在 `wrangler.production.jsonc` 中：使用独立的 D1/KV/R2 资源（`lumiaki-blog-db`、`LUMIAKI_RATE_LIMIT`、`lumiaki-blog-media`），通过 `routes[].custom_domain` 把 `blog.yogofor.top` 绑定到 Worker `lumiaki-blog`，并设置 `ENVIRONMENT=production`、`SITE_URL=https://blog.yogofor.top`。测试站点 `lumiaki.yogofor.top` 与 Worker `lumia-blog` 使用 `wrangler.test.jsonc` 与独立的 `lumia-blog*` 资源；两站数据完全隔离，不要合并 D1/KV/R2。若要在其他环境部署，必须换用独立的 D1/KV/R2 与站点域名，避免共享数据；`ENVIRONMENT=production` 同时确保 RSS/sitemap 不指向 localhost，且不会启用仅开发期可用的不安全 Provider 配置。

建议用 Wrangler 配置非敏感变量，用 Dashboard 或 `wrangler secret put` 配置密钥：

```jsonc
"vars": {
  "ENVIRONMENT": "production",
  "SITE_NAME": "Lumiaki",
  "SITE_URL": "https://blog.example.com"
}
```

## 3. 数据库迁移

迁移文件位于 `migrations/`，当前：

- `0001_initial_schema.sql`：全部业务表与索引
- `0002_default_site_settings.sql`：默认站点设置
- `0003_approval_used_at.sql`：审批消费字段
- `0004_message_attachments.sql`：会话消息附件字段
- `0005_studio_global_settings.sql`：仅扩展既有 `site_settings`（主页简介/标签语/页脚/导航/Logo/Favicon，并校正旧默认站点描述），不建新表
- `0006_import_tokens.sql`：Obsidian 导入令牌
- `0007_studio_focus.sql`：首页写作主题设置
- `0008_account_permissions_avatar.sql`：账号附加权限与头像
- `0009_github_oauth.sql` / `0009_i18n.sql`：GitHub 登录绑定；多语言字段（`posts` / `pages` 的 `locale`、`translation_group_id` 与按语言唯一 slug，以及 `category_translations` / `tag_translations` 表）
- `0010_brand_lumiaki.sql`：仅在默认站点名仍为旧品牌时将 `siteName` 更新为 `Lumiaki`
- `0011_media_library.sql`：扩展 `media` 元数据（原始文件名、描述、标签、分类、缩略图、校验和、宽高、更新时间）并回填既有行；既有媒体 URL `/api/media/:id/content` 保持不变，媒体对象仍存于 R2 `MEDIA`，无需迁移 R2 key。若从旧版本升级，先执行本迁移再启用媒体中心/替换/引用保护功能。服务端会对上传内容做扩展名/MIME + 内容签名校验（伪装文件拒绝）、SVG 净化与大小限制（图片 10MB、SVG 5MB、视频 50MB、音频 30MB、文档 10MB、缩略图 2MB），并在删除仍被引用的素材时返回 409 `MEDIA_IN_USE`（需显式 `force=true`），避免误删造成前台断链。
- `0012_translation_jobs.sql` / `0013_translation_job_search_query.sql` / `0016_translation_job_entity_unique.sql`：AI 翻译任务表、同组译文唯一约束、可选搜索词，以及按 `entity_type + 翻译组 + 目标语言 + 源修订` 唯一索引（文章与页面共用一个任务表）
- `0014_conversation_page_scope.sql`：Studio Pilot 会话的页面作用域字段与索引
- `0015_provider_credentials.sql`：后台加密保存 Provider 密钥的密文表（主密钥仅来自 Worker Secret）

多语言界面文案在 Worker 代码内静态打包，不需要额外迁移或外部翻译服务；内容译文存储在 D1 上述表中。后台/Studio 的 AI 翻译与优化通过全局 AI Core（模型 Provider + 可选 DeepSeek 官方 Search API）生成目标语言草稿，不自动发布。

本地（Wrangler 的 `.wrangler/state`）：

```bash
npm run db:migrate:local
```

维护者生产（读取 `wrangler.production.jsonc`）：

```bash
npm run db:migrate:remote
```

维护者测试站（读取 `wrangler.test.jsonc`）：

```bash
npm run db:migrate:test
```

自托管模板的远程迁移：

```bash
node scripts/run-local.mjs wrangler d1 migrations apply DB --remote
```

迁移通过 `wrangler d1 migrations apply DB --remote` 执行（使用绑定名 `DB`，以兼容一键部署时自动替换的数据库名/ID）；应先在 staging/预览环境运行并备份生产 D1 导出。迁移按文件名顺序应用，不要修改已应用的迁移；新增 schema 变化写新编号文件。脚本经 `scripts/run-local.mjs` 仅在本地设置 TEMP/TMP。

可选演示内容（不会自动加载，应用启动也不依赖它）：

```bash
npm run seed:generate   # 重新生成 seed/demo.sql
npm run db:seed:local   # 本地 D1 导入
```

生产导入 seed 需要显式 `wrangler d1 execute ... --remote --file=./seed/demo.sql`；通常不推荐把测试/演示数据导入生产。

## 4. Secrets 与 Provider

至少配置：

```bash
npx wrangler secret put ADMIN_BOOTSTRAP_TOKEN   # 足够长的随机值；只用于首位管理员初始化，成功后可移除/轮换
```

推荐先配置一次性的 Provider Key 加密主密钥，然后在后台 `/admin?panel=providers` 点击 **配置 Key** 粘贴模型 Key：

```bash
# 生成 32 字节随机主密钥，然后把它粘贴到 wrangler secret put 的提示中
openssl rand -base64 32
npx wrangler secret put CREDENTIALS_ENCRYPTION_KEY
```

后台保存的 Key 只以 AES-256-GCM 密文存于 D1 `provider_credentials`，密文绑定 Provider ID、Base URL 与 Secret 名称；修改 Base URL 或 Secret 名称后旧 Key 自动失效，需要重新保存。`CREDENTIALS_ENCRYPTION_KEY` 丢失或轮换后，已保存的 Key 无法解密（状态显示为“无法解密”），只能重新填写。不要将主密钥放入 vars 或仓库。

加密存储可以降低 D1 或备份被单独读取时的风险，但不能抵御已登录管理员会话或 Worker 运行环境被攻破：这类攻击者仍可能消耗模型额度（API 不会返回 Key）。请限制管理员数量、使用强密码并定期轮换主密钥。

也可以继续使用 Worker Secret 配置模型 Key（变量名必须与 Provider 的 `secretName` 一致）；后台保存的 Key 优先，移除后回退到同名 Worker Secret：

```bash
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put DEEPSEEK_API_KEY
npx wrangler secret put MOONSHOT_API_KEY
npx wrangler secret put DASHSCOPE_API_KEY
npx wrangler secret put ZHIPU_API_KEY
```

自定义 OpenAI-compatible Provider 可使用任意合法 Secret 名（如 `CUSTOM_OPENAI_API_KEY`）。密钥明文不会出现在 `/api/ai/models`、`/api/ai/providers`、日志或审计中；`model_providers` 只保存 `secret_name`，可选的后台 Key 仅存于 `provider_credentials` 的密文中。`hasApiKey` 表示当前存在可用的 Worker Secret 或后台加密 Key，`credentialSource` 标明来源（`environment`/`database`/`none`），`storedCredentialStatus` 标明后台密文状态（`active`/`locked`/`stale`/`none`）。后台保存接口要求管理员登录 + CSRF + 限流，生产环境必须 HTTPS。

启用 `kind=deepseek` 的内置 DeepSeek Provider 并配置可用 Key（`DEEPSEEK_API_KEY` 或后台保存）后，同一密钥也会用于 DeepSeek 官方 Search API（`POST {baseUrl}/tools/search`），供 `web_search` 工具与 AI 翻译的可选 `useSearch=true` 使用；`GET /api/ai/models` 的 `search` 字段返回可用性（未配置/禁用/缺 Key 时给出原因）。搜索不会自动触发，仅在显式调用时发生；官方按成功请求计费（5 元/1000 次），不需要额外搜索密钥，也不会把密钥返回给浏览器。

### 可选：GitHub 登录绑定

不配置时登录页不显示 GitHub 登录按钮，个人资料页只提示需要配置，不影响邮箱密码登录；已存在的绑定仍可由本人或管理员解除。GitHub OAuth 仅作为**已绑定现有账号**的登录方式，不开放注册，也不会在首次 GitHub 登录时自动创建或自动绑定账号。

1. 在 GitHub **Settings → Developer settings → OAuth Apps** 新建一个**专用** OAuth App（不要复用 Gitalk 或其它应用的 Client Secret）。
2. Authorization callback URL 填 `<SITE_URL>/api/auth/github/callback`（本地调试可用 `http://localhost:4321/api/auth/github/callback`，并与 `.dev.vars` 的 `SITE_URL` 保持一致）。
3. 配置 Worker Secrets：

```bash
npx wrangler secret put GITHUB_OAUTH_CLIENT_ID
npx wrangler secret put GITHUB_OAUTH_CLIENT_SECRET
```

本地开发写入 `.dev.vars`（变量名相同，见 `.env.example`）后重启 dev server。登录后进入 `/admin/account` 或 `/admin/comments`，点击「一键绑定 GitHub」完成绑定，之后登录页会出现「使用 GitHub 登录」；未完成 OAuth App 配置时这两个页面会显示回调 URL 与配置步骤。OAuth `state` 使用 Client Secret 做 HMAC-SHA256 签名（10 分钟有效），bind 模式还要求当前登录会话与发起绑定的账号一致；GitHub access token 只在回调请求内用于读取用户资料，不写入 D1/KV/日志。审计动作：`auth.github.bind`、`auth.github.unbind`、`auth.github.login`、`auth.github.login.denied`。

### 可选：Gitalk 评论区

不配置时文章页、Studio 的 `comments` 页面区块与首页模块都不会出现评论区，文章编辑器的「启用评论区」开关也不可用。推荐在后台 **设置 → 评论**（`/admin/settings?tab=gitalk`）配置并启停（保存在 D1 `site_settings.gitalk`，环境变量作为兜底）；`/admin/comments` 会展示当前状态、前置条件与评论仓库入口。配置完成后仍可在每篇文章的编辑器中单独关闭评论区，或由 Studio 添加「评论区」组件（每页最多一个）。配置步骤、GitHub OAuth App/回调 URL 要求、专用 OAuth App 的安全注意与排障见 [Gitalk 评论区接入](gitalk-comments.md)。若偏好部署级配置，生产至少需要：

```bash
npx wrangler secret put GITALK_CLIENT_ID
npx wrangler secret put GITALK_CLIENT_SECRET
```

并在 Worker vars 中设置 `GITALK_REPO`、`GITALK_OWNER`（以及可选 `GITALK_ADMIN`/`GITALK_LABELS`/`GITALK_LANGUAGE`/`GITALK_PROXY`）。同源 OAuth 交换路由 `/api/comments/gitalk/token` 使用与评论区相同的 effective 配置：后台 Settings 保存的 Client ID/Secret 优先，env 作为兜底，因此仅在后台保存凭据时也能正常换码；Gitalk 组件本身会在浏览器持有 OAuth App 凭据，这是该组件的设计，务必使用专用 OAuth App，不要填写 PAT 或复用登录用 OAuth App。未配置完整、凭据缺失或 Gitalk 被禁用时该路由返回 503。

其他可选环境变量：

| 变量 | 说明 |
| --- | --- |
| `ADMIN_EMAIL` | 本地/示例文档中记录的默认管理员邮箱提示；bootstrap API 的邮箱由请求体决定 |
| `SITE_NAME`, `SITE_URL`, `ENVIRONMENT` | 站点元数据/环境（vars） |
| `ALLOW_INSECURE_PROVIDER_URLS` | **仅本地开发**；设为 `true` 才允许 `http://127.0.0.1` 等内网 Provider。生产不要设置 |
| `CREDENTIALS_ENCRYPTION_KEY` | 可选但推荐；32 字节 base64/base64url 或 64 位 hex，用于后台保存模型 Key 的 AES-256-GCM 加密。建议通过 `wrangler secret put` 配置 |

本地 `.dev.vars` 可复制 `.env.example`：它只用于 `astro dev`/Wrangler 本地环境，不要提交。

## 5. 构建与部署

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run deploy          # 对 dist/server/wrangler.json 执行远程迁移 + wrangler deploy
```

维护者生产部署（通用构建 + `wrangler.production.jsonc` 的迁移与部署）：

```bash
npm run deploy:prod
```

维护者测试站部署（`wrangler.test.jsonc`）：

```bash
npm run deploy:test
```

>`npm run deploy` 不再自动构建；本地手动部署前需先执行 `npm run build`（或 `npm run check`）。Cloudflare Workers Builds 会先运行 Build command 再运行 Deploy command。`npm run deploy:prod` 则包含构建步骤，一步完成。

构建产物在 `dist/`（ignored）。Astro 构建时会根据 `wranglerConfigPath` 生成 `dist/server/wrangler.json`：默认使用通用的 `wrangler.jsonc`；`npm run deploy:prod` 会设置 `LUMIA_WRANGLER_CONFIG=wrangler.production.jsonc` 再构建，`npm run deploy:test` 则使用 `wrangler.test.jsonc`，因此 `dist/server/wrangler.json` 包含对应环境的独立资源与 `routes`。部署脚本（`scripts/deploy.mjs`）随后使用这个生成配置执行 D1 迁移与 `wrangler deploy`。`wrangler.production.jsonc` 通过 `routes` 的 `custom_domain: true` 在部署时绑定 `blog.yogofor.top`（域名区必须与 Worker 在同一账号），`wrangler.test.jsonc` 绑定 `lumiaki.yogofor.top`。如需更换环境/域名：

- 修改 `routes` 与 `SITE_URL`，或在 Cloudflare Dashboard 的 Workers Routes/Custom Domains 绑定新域名；
- 确保 `SITE_URL` 是用户实际访问的 HTTPS 源，避免 RSS/sitemap 混用；
- `compatibility_date`/`nodejs_compat` 保持与当前代码验证一致。

部署后冒烟：

1. `GET /`、`GET /api/blog/posts`、`GET /login` 正常。
2. 用 `ADMIN_BOOTSTRAP_TOKEN` 调 `POST /api/auth/bootstrap` 创建首位管理员，再 `POST /api/auth/login`。
3. 配置 Provider Secret + 启用模型；`GET /api/ai/models` 显示可用；如需 DeepSeek 官方搜索，确认 DeepSeek Provider 已启用且 `DEEPSEEK_API_KEY` 存在（`search.available=true`）；做一次安全的只读聊天（不要先做写入）。
4. 初始化完成后轮换/移除 `ADMIN_BOOTSTRAP_TOKEN`（bootstrap API 会因用户已存在返回 409，但移除可缩小攻击面）。
5. 若需要生产管理员，使用 admin 账号并保存 CSRF token；当前没有用户 CRUD UI。

## 6. 本地开发/E2E

```bash
npm run dev                     # http://localhost:4321，Workerd via Cloudflare Vite
node scripts/test-upstream.mjs  # 仅测试替身，OpenAI-compatible at 127.0.0.1:4010/v1
node scripts/e2e-local.mjs      # 真实 Worker API + D1 + pi Agent 的本地 E2E
```

`.dev.vars` 示例：

```dotenv
ADMIN_BOOTSTRAP_TOKEN=replace-with-a-long-random-token
ALLOW_INSECURE_PROVIDER_URLS=true
CUSTOM_OPENAI_API_KEY=local-test-key
```

说明：

- `scripts/e2e-local.mjs` 从 `.dev.vars` 读取 bootstrap token，需先启动 dev server 与测试上游；测试上游是 `scripts/test-upstream.mjs` 的确定性测试替身，输出带“本地测试上游”字样，**不是真实模型**。
- E2E 首次会 bootstrap 管理员（`e2e-admin@lumia.test` / `LumiaLocal!2026`，仅本地）并注册 Provider `local-test` → `http://127.0.0.1:4010/v1`，模型 `lumia-test-model`。重复运行会因 bootstrap 409 自动改登录。
- 本地状态位于 `.wrangler/`（ignored）。要重置：停止 dev，删除 `.wrangler/`，重新 `npm run db:migrate:local`（可选 `npm run db:seed:local`）。
- `.tmp/`、`dist/`、`.astro/`、`.npm-*`、`.references/` 均被 ignore。

Windows 受限环境：如果 Workerd 报临时目录 `CreateDirectory` 拒绝访问，请通过 npm scripts 运行（`scripts/run-local.mjs` 把 TEMP/TMP 指向 `.tmp/`），不要为了绕过而修改 Worker 生产代码。`linkedom/worker` 的 DOMParser 适配是 Worker 运行所必需的，不要删除。

## 7. 运维与排障

| 现象 | 排查 |
| --- | --- |
| 启动后 `/api/auth/bootstrap` 返回 401“未配置 ADMIN_BOOTSTRAP_TOKEN” | 本地 dev server 未在设置 `.dev.vars` 后重启，或生产未 `secret put`。重启 dev / 重新部署 |
| bootstrap 409 | 已有用户，直接 login |
| 文章页没有评论区 | 检查四项必填 `GITALK_*`、`.dev.vars` 修改后重启 dev、生产重新部署；详见 [Gitalk 接入文档](gitalk-comments.md) |
| 登录页没有「使用 GitHub 登录」/ 绑定提示未配置 | 检查 `GITHUB_OAUTH_CLIENT_ID` 与 `GITHUB_OAUTH_CLIENT_SECRET` 是否同时存在且非空，修改 `.dev.vars` 后需重启 dev、生产需重新部署 |
| GitHub 登录跳转 `redirect_uri` 不一致或 `redirect_uri_mismatch` | 确认 GitHub OAuth App 的 Authorization callback URL 为 `<SITE_URL>/api/auth/github/callback`，且 `SITE_URL` 与用户实际访问的协议/域名一致 |
| GitHub 登录提示「该 GitHub 账号尚未绑定」 | 先用邮箱密码登录，在 `/admin/account` 绑定该 GitHub 账号；系统不会自动注册或自动绑定 |
| GitHub 绑定返回已失效/失败 | `state` 10 分钟过期或签名不匹配（检查 Client Secret 是否变更）；GitHub 账号已绑定其他 Lumiaki 账号时需先在原账号或由管理员解绑 |
| `/api/ai/models` 模型不可用 | 检查 Secret 名称与 Provider `secretName` 一致、Provider/模型 enabled、有 streaming 能力；本地测试需 `ALLOW_INSECURE_PROVIDER_URLS=true` 且 4010 上游已启动 |
| `search.available=false` / `SEARCH_NOT_CONFIGURED` | 检查内置 DeepSeek Provider 已启用、Worker Secret `DEEPSEEK_API_KEY`（或该 Provider 的 `secretName`）非空且非空白；Base URL 需能推导 `/v1/tools/search`；修改 Secret 后需重新部署/重启本地 dev |
| DeepSeek 搜索 401/402/429 | 检查 `DEEPSEEK_API_KEY` 有效性与账户余额/限流；错误映射为 `SEARCH_AUTH_FAILED` / `SEARCH_INSUFFICIENT_BALANCE` / `SEARCH_RATE_LIMITED`，不会泄露密钥 |
| 创建文章报 `Invalid LiteXML: DOMParser is not defined` | 使用了不包含 `document-adapter.ts` linkedom 适配的旧构建；确认 `linkedom` 已安装并重新 `npm run build` |
| AI 请求 401/429/5xx | 看 `X-Request-Id` 与服务端日志；检查上限（chat 30/min、login 20/5min）、上游密钥/配额；`retryable` 字段 |
| SSE 中途断开 | 查看 `/api/ai/abort` 或 run 状态；服务端在 15s 无事件时发 keep-alive；Worker 不能无限运行，很长的运行可能受平台请求时间限制 |
| D1 `no such column: rowid` 或迁移缺失 | 确认应用了全部迁移（当前 0001–0011）；不要手工改已应用迁移；在本地重建 `.wrangler` 验证 |
| 审批后仍无法执行 | 审批必须未过期、未使用、同用户、同 conversation、同工具名、同参数哈希；批准后需在聊天中继续并带同一个 `approvalId` |
| R2 上传失败 | 检查 MIME/扩展名与内容签名（图片 PNG/JPEG/WebP/GIF/AVIF 与净化 SVG、视频 MP4/M4V/WebM/OGV/OGG、音频 MP3/WAV/OGG/OGA/M4A/AAC/FLAC、PDF/Markdown）、大小限制（图片 10MB、SVG 5MB、视频 50MB、音频 30MB、文档 10MB、缩略图 2MB）、R2 binding `MEDIA`、multipart 字段名 `file`；删除返回 409 `MEDIA_IN_USE` 时先查看 `details.references` 解除引用而非强制删除 |

Cloudflare 观测：`observability.enabled=true`。错误日志包含 requestId；需要长期分析时可接 Logpush/Workers Logs，但不要把 Prompt/密钥写入日志。D1 备份可用 `wrangler d1 export`（按 Cloudflare 当前命令帮助执行）。

## 8. 安全部署检查清单

- [ ] 替换 D1/KV 零占位 ID；确认 R2 bucket 名称；
- [ ] 生产 `SITE_URL` 为 HTTPS 正式域名；`ENVIRONMENT=production`；
- [ ] 不设置 `ALLOW_INSECURE_PROVIDER_URLS`；
- [ ] `ADMIN_BOOTSTRAP_TOKEN` 随机且仅临时使用，初始化后轮换/删除；
- [ ] 所有模型密钥为 Worker Secrets，不在仓库/构建/前端出现；启用 DeepSeek 搜索时确认 `DEEPSEEK_API_KEY` 仅以 Secret 配置，并知悉搜索按成功请求计费；
- [ ] 如启用 GitHub 登录绑定：使用独立 GitHub OAuth App（回调 URL `<SITE_URL>/api/auth/github/callback`），Client Secret 仅存 Worker Secret，未复用 Gitalk 凭据；
- [ ] 远端应用全部迁移（当前 0001–0011）；
- [ ] `/admin`、`/preview`、`/api/posts`、`/api/ai/*` 未登录返回 401/重定向，公开站只读已发布内容；
- [ ] 验证 `PUT /api/posts/:id` 不改已发布内容、发布需 admin；
- [ ] 首次管理员创建后检查 `audit_logs`、`agent_runs`、`approvals` 入库。

## 9. 未接入/后续

- **Cloudflare Queues 未接入**：当前长任务（Agent 循环、生成器）同步在请求生命周期内执行；AI 翻译通过 `translation_jobs` + `waitUntil` 即时启动并由客户端轮询，另有 `src/worker.ts` 自定义 Worker 入口配合每分钟 Cron Trigger 继续处理队列与回收中断任务（Wrangler 配置的 `triggers.crons`）。任务表保留失败原因，但没有事件驱动队列消费者或按源修订自动重试；API 层不直接依赖 Queues，当前没有 producer/consumer 配置。
- 未提供多环境 `wrangler env` 配置（staging/prod 分离），部署前请为不同环境使用独立 D1/KV/R2 与 Secrets。
- 未配置自定义域/访问策略（Cloudflare Access）；管理后台目前依赖应用自身登录。若暴露在公网，建议额外加 Access 或 IP 限制作为纵深防御。
- 没有自动备份/恢复脚本；依赖 Cloudflare D1/R2 的备份能力并制定恢复演练。
