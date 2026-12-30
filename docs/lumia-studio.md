# Lumiaki Studio 可视化网站管理系统

Lumiaki Studio 是现有 Lumiaki 后台的**可视化操作入口**，不是另一套 CMS。它复用同一份 `site_settings`、`pages`/`page_revisions`、`posts`、`media`、认证会话与 API。Phase 1 审计映射见 [lumia-studio-audit.md](lumia-studio-audit.md)。

## 1. 入口与权限

- 页面：`/admin/studio`（`src/pages/admin/studio.astro`）。
- 仅 `admin` 可进入；未登录由 middleware 重定向 `/login?next=…`，非 admin 重定向 `/admin`。Studio 调用的设置/页面删除 API 仍由服务端 `withApi`/`requireAdmin` 校验，不能只靠隐藏 UI。
- 后台侧边栏为 admin 增加 Studio 入口；Pages 不再是独立页面：`/admin/pages` 与 `/admin/pages/:id` 只保留 302 重定向到 Studio（带 `?page=` 深链），侧边栏 Pages 项已移除。
- Studio 使用独立的全屏工具壳层（顶部工具栏 + 画布 + 右侧属性面板 + 项目内弹层），没有新增企业式侧边栏。
- 顶栏已移除重复的品牌图标/标题，左侧直接是页面切换器、当前路径与保存状态，右侧是编辑/预览、设备、撤销/重做、保存草稿与发布操作组；桌面单行对齐，窄屏拆为「页面切换 + 状态」与「操作组」两行并压缩控件，无横向溢出。页面切换卡片通过 Portal 固定定位在完整顶栏下方，按视口夹紧左右/底部边距并置于画布之上，不再被顶栏或画布遮挡。
- 视觉层与非功能布局严格沿用公开站：`studio.astro` 注入 `adminThemeCss()` 的 `--rc-*` 令牌，`studio.css` 只使用这些令牌（同一套字体、1px 边框、等宽小标签、方形按钮），不再自建配色或阴影体系。
- 右侧属性面板顶部用吸附式小标签栏拆为 **页面 / 站点 / 组件 / Pilot** 四组：**页面**只显示当前页面的页面设置（页面名称、路径、SEO 描述、保存按钮与语言版本/翻译设置），顶栏最左侧的页面切换器负责切换页面；**站点**容纳站点字段与导航；**组件**容纳布局；**Pilot** 是只操作当前页面的内嵌 AI 助手。点击/画布选中会自动切到对应标签，标签状态写入 `sessionStorage`，刷新后保留；切到页面标签或当前页加载完成时会自动进入当前页设置。**组件**用卡片展示模块（图标 + 线框缩略图 + 宽度百分比/可见状态），卡片可拖拽排序，末尾有「添加模块」卡片（含「媒体图集」「媒体展示」「数据图表」「功能网格」「提示块」「步骤列表」「常见问题」「书籍列表」「友情链接」「卡片列表」「评论区」及原有文字模板）；「评论区」只有在后台 Gitalk 已配置并启用时才可添加，每个页面最多一个，缺失配置时按钮禁用并给出 Settings → 评论 的指引；首页的四个站点默认组件与普通模块共用同一组件列表、同一套卡片/拖拽/上移下移/删除操作，可任意交错排序；仅当删除后剩余组件为 0 时阻止，默认组件的删除与显隐按页面保存，并可在「添加模块」中恢复。布局区可在「卡片 / JSON」间切换，JSON 不再单独占一个面板入口。

## 2. 真实前台画布

Studio 中央不是静态 mock，也不是复制的 React 页面，而是同源 iframe 加载真实公开路由：`home-modules` 用 `/`（非默认语言页面使用对应 `/en`、`/ja` 前缀；`?studio=1` 时读取 current revision，可预览草稿），其他页面用 `/preview/pages/:id`（同源、需登录、读取 current revision），iframe URL 追加 `?studio=1&r=<reloadToken>`（保存后递增，避免浏览器复用旧 URL 缓存）。

- 公开页仍由现有 Astro SSR、现有前台组件、现有动画和响应式 CSS 渲染。
- `PublicLayout` 只在 `?studio=1` 且当前登录用户是 admin 时加载 `public/studio-bridge.js`；普通访客不会加载该脚本。
- `X-Frame-Options` 调整为 `SAMEORIGIN`（仍防止跨源点击劫持），使同源 Studio 可以嵌入。
- `public/studio-bridge.js` 只做 UI 桥接：悬停/选中 outline（`outline` 不改变布局）、点击/双击事件转发、可缩放模块右侧的拖拽手柄，向上层发送 `studio:select`/`studio:open-module`/`studio:open-post`/`studio:resize-module`，接收 `studio:preview-settings`/`studio:set-mode`/`studio:apply-layout`/`studio:scroll-to`（恢复预览页面滚动位置）。它不保存任何数据。
- 模块缩放：选中的可缩放模块（`richText`、`featureGrid`、`callout`、`steps`、`faq`、`chart`、`bookList`、`friendLinks`、`cardList`、`mediaGallery`、`mediaShowcase`、`comments`，带 `data-studio-resizable`）右侧出现 12px 手柄；拖动时通过桥接自有的 `<style data-studio-layout>` 样式表按 `[data-studio-module="N"][data-studio-resizable]` 实时改 `max-width`（50%–100% 页面列宽），松手后把百分比回传父级写入 `schema.sections[i].widthPercent`；不直接写 React 拥有节点的内联样式，避免 React 19 hydration mismatch。`studio:apply-layout` 会把面板档位、撤销/重做与重新加载后的宽度同步回画布。手柄只是容器宽度的百分比约束，不改变前台响应式断点。`hero`/`cta` 没有布局字段，不出现在缩放模块中。
- 选中网站标题/简介/标语/页脚/Logo/社交链接/导航/文章卡片/内容模块时，父级属性面板切换；桥接层不直接修改 D1。
- 编辑模式拦截目标元素的默认点击，访问普通未标记链接仍可在 iframe 内正常浏览；预览模式发送 `studio:set-mode` 关闭桥接交互，允许真实页面交互。
- 设备预览：桌面 / 平板 820px / 手机 390px 通过改变 iframe 的真实 viewport 触发前台响应式断点；已实测手机预览下 `.site-nav` 隐藏、`.nav-toggle` 显示。

## 3. 全局设置与原有后台双向同步

Studio 直接调用现有 `GET/PUT /api/admin/settings`（`AdminSiteSettingsService`），不建立重复设置表。以下字段继续存放在 D1 `site_settings`：

| Studio 对象 | 现有/扩展 key | 公开前台消费 |
| --- | --- | --- |
| 站点标题 / 首页 Hero 标题 | `siteName`（主字段） | `BaseHead` 标题/OG、首页 Hero（由 `siteName` 派生 `shortName`，名称以 `Blog` 结尾时拆分）、Footer、About、RSS |
| 首页简介 | `homeBio`（同表扩展，默认当前中文 bio） | `BlogProfile` 简介 |
| 首页标签语 | `tagline`（同表扩展，默认当前标签语） | `BlogProfile` eyebrow、移动菜单底部、无标题页面 title 后缀 |
| 首页写作主题（Writing about） | `focus`（同表扩展，最多 12 项 `{ label, icon?, iconUrl? }`，默认 3 项主题） | `BlogProfile` Writing about 列表（可显示内置图标或 Logo 图片） |
| 站点描述 / SEO 描述 | `description`（既有；0005 校正旧默认文案） | BaseHead meta description / OG / RSS |
| 页脚文案 | `footerNote`（同表扩展，默认当前文案） | `BlogFooter` 文案 |
| Logo / Favicon / 站点品牌媒体 | `logoUrl` / `faviconUrl`（扩展，留空用默认） | Logo 图片或默认 SVG；`BaseHead` favicon |
| 作者头像 / 首页主视觉 / 首页背景 / 默认分享图 | `authorAvatar` / `homeHeroImage` / `homeBackgroundImage` / `shareImage`（扩展，均支持 API 安全 URL，Studio 与 Settings 用共享 `MediaField` 从媒体库选择或上传） | `BlogProfile` 头像与首屏主视觉、首页 `.home--with-bg` 低透明度背景、`BaseHead` 默认分享图（OG/Twitter，文章/页面自身封面优先） |
| 社交媒体 | `socialLinks`（既有；扩展可选 `icon`、`visible`） | Header 移动菜单、Profile、Footer |
| 导航 | `navigation`（扩展；默认现有 5 项） | `BlogNavigation`（桌面 + 移动） |

说明：

- 现有的 `authorName`、`language`、`timezone`、`defaultTheme` 等字段保留。`Bio` 用新 key 而不是覆盖 `description`，是为了保留“SEO/站点描述”和“首页简介”原本不同的公开文案。
- `socialLinks` 缺失时回退环境变量派生的默认 GitHub/RSS（以及配置的 Email）；显式保存空数组表示用户清空社交链接。旧的 `{label,url}` 数据继续兼容，可选 `icon`/`visible` 缺省时按名称推断且可见。
- `focus` 缺失时回退 `src/config/site.ts` 的默认主题；显式保存空数组表示清空首页 Writing about 列表。兼容旧的字符串数组；`icon` 只接受内置图标名，`iconUrl` 只允许站内路径或 http(s) 地址，Logo 优先于内置图标。Studio 面板中点击首页该区块或「站点 → 写作主题」可增删、排序、编辑文字并设置图标/Logo；原后台 Settings → 基本也提供同一组字段。
- 导航/社交默认值来自 `src/config/site.ts`，所以未修改的安装保持现有视觉；所有设置读取统一经 `getPublicSiteConfig()`（`src/server/services/public-site-config.ts`）与 middleware 注入的 `Astro.locals.siteConfig`。
- **多语言覆盖**：`site_settings.localeSettings` 存储 `en` / `ja` 的独立站点名称、描述、首页简介、标语、页脚说明、导航与写作主题（`focus`）；Studio 以当前打开页面的语言作为活动语言，编辑站点文案/导航/主题时写入 `draftSettings.localeSettings[activeLocale]`，未填写字段沿用 `LOCALIZED_SITE_DEFAULTS` 内置译文（站点名称为空继承全局名称）。面板显示内置默认占位与生效回退值；保存仍走同一 `PUT /api/admin/settings`（按语言合并），默认语言编辑全局字段。公开站导航/社交链接由 `localizePath` 补齐对应语言前缀。
- 公共同步测试已验证：原后台修改 `siteName` → Studio iframe 与公开前台同步；Studio 修改 `siteName`/`homeBio`/社交链接/导航 → `GET /api/admin/settings` 与公开前台同步，原后台 Settings 表单读取 Studio 写入的最新值。
- 保存只提交脏字段 (`settingsPatch`)；保存前会重新 GET 设置并比较基线，发现其他会话已修改同一字段时拒绝覆盖并保留 Studio 草稿（并发冲突提示）。

### AI 入口（Studio Pilot）

- Studio 不再挂载全局浮动 `AdminAiDock`，Pilot 固定为右侧属性面板的 **Pilot** 标签（`StudioPilotPanel`），不新建聊天后端：仍复用 `AiChat`、`/api/ai/chat` 事件流、模型选择和 ToolGuard 审批链路。
- Pilot 绑定当前打开的页面。会话通过 `scopePageId` 写入 `conversations.scope_page_id`，只在该页面的 Studio 会话列表中出现，不混入后台全局 Pilot 历史；续接会话时服务端要求会话与本次 `scopePageId` 完全一致，否则返回 404。
- 服务端在 `/api/ai/chat` 校验 `scopePageId` 存在、账号为 admin，并接收请求级 `allowedTools` 白名单。`buildAiStack` 通过 `ToolRegistry.filter()` 从注册表中真正移除其余工具，而不是只依赖提示词；Studio 可用工具为 `get_current_page`、`update_current_page`、`publish_current_page`、`get_page_schema`、`search_media`、`get_media_info`。
- 当前页工具的设计目标是“只编辑这一页”：`ToolContext.scopePageId` 绑定页面，模型不能传入或切换到其他页面 id。`update_current_page` 只保存为新的草稿 revision；`publish_current_page` 是高风险管理员工具，需经人工审批。成功后侧栏通过回调触发 Studio 重新加载当前页并刷新页面列表。
- 切到 Pilot 标签前会 flush 当前页未保存草稿，避免保存操作覆盖手工编辑。Pilot 标签仍使用与属性面板一致的 30px 小标签和 `sessionStorage` 记忆。面板头部与文章编辑器的 Pilot 对齐：只保留 12px 页面标题与 24px 新建对话图标（`10px 14px 11px` 内边距、hairline 底边），不再有「当前页面」范围标签、独立工具条或空状态标题/说明；`AiChat` 通过 `hideToolbar` 隐藏工具条。
- 页面切换卡片只保留「+ 新建」表单，不再提供「AI 生成」页面入口；需要审批的工具仍提示「打开审批」，不在这里另造审批 UI。

### 动效

- 后台统一使用 `src/styles/motion.css` 的 `data-motion-*` / `--motion-*` 约定：导航图标微位移、内容区进入淡入、列表行入场。
- Studio 自身的面板切换、卡片拖拽、弹层与 AI 卡片使用 `studio.css` 中的 `studio-view-in` / `studio-modal-in` / `studio-ai-in` 等动画，时长与缓动复用 `--motion-*` 回退值；`prefers-reduced-motion: reduce` 下全部关闭。

## 4. 页面内容与 Haklex Editor

### 首页模块的归属

首页模块不写进全局设置，也不新建表；它们使用现有 `pages` + `page_revisions`，保留 slug `home-modules`：

- `index.astro` 用 `getHomeModules()` 读取 `home-modules` 的 **published revision**；Studio 画布（`?studio=1` 且 admin）读取 current revision 以便预览草稿。
- `richTextSectionSchema` 增加可选 `moduleType`/`background`/`spacing`/`width`/`widthPercent`/`align`/`visible`，由 `HomeModules.astro`、`PageSchemaRenderer` 与首页模块真实渲染。`width` 是容器宽度档位（`narrow` 680px / `standard` 840px / `full` 整列），`widthPercent` 是 Studio 画布拖拽缩放写下的 50–100 百分比（优先于档位）；`align` 控制模块在页面列中的水平位置；`background`/`spacing` 控制轻背景/高对比卡片与间距节奏；都只改模块容器，不改前台响应式断点。
- 图表：新增 `chartSectionSchema`（`chartType`：`bar`/`line`/`pie`，1–12 行 `{ label, value }`，可选 `unit`/`caption`，并与文字模块共用宽度/对齐/背景/间距/可见字段）。渲染由 `src/components/pages/SchemaChart.tsx` 的纯内联 SVG 完成（无图表依赖、无 HTML 注入），首页模块与普通页面共用同一组件。
- 结构化文章区块：新增 `calloutSectionSchema`（`tone` info/tip/warning/success、可选标题、`body` 1–2000）、`stepsSectionSchema`（标题/描述 + 1–12 步 `{ title, description }`）、`faqSectionSchema`（标题/描述 + 1–20 条 `{ question, answer }`），并与 `featureGrid` 一同支持布局字段；渲染由 `src/components/pages/SchemaContent.tsx`（`SchemaCallout` / `SchemaSteps` / `SchemaFaq`）服务端输出，前言/步骤/问答使用原生折叠 `<details>`，不注入 HTML。`featureGrid` 布局字段同步补齐，`PageSchemaRenderer` 统一输出 `data-width`/`data-align`/`data-background`/`data-spacing` 与 `widthPercent` 的 `max-width`。
- 列表与卡片：新增 `bookListSectionSchema`（1–24 本书：书名必填，可选作者/封面图/购书或详情链接/简介/标签/0–5 评分）、`friendLinksSectionSchema`（1–32 个友链：名称+安全 URL 必填，可选简介/头像或 Logo）、`cardListSectionSchema`（1–24 张卡片：标题必填，可选描述/徽标/辅助信息/图片/链接），三者均与文字/图表/结构化区块共用布局与 `visible` 字段。渲染由 `src/components/pages/SchemaLists.tsx`（`SchemaBookList` / `SchemaFriendLinks` / `SchemaCardList` / `SchemaFeatureGrid`）服务端输出，首页模块与普通页面共用；封面/头像缺失时分别显示内置占位图标或首字母，外链自动带 `noopener noreferrer`，不安全的 URL 不会生成可点击链接。
- 媒体模块：新增 `mediaGallerySectionSchema`（1–24 项图片/视频/音频 `{ type?, src, posterUrl?, mediaId?, title?, caption?, alt?, href?, width?, height? }`，`layout`: grid/masonry/strip，`columns` 2–4，`aspect`: auto/square/landscape/portrait/video`）与 `mediaShowcaseSectionSchema`（1–24 项作品卡片 `{ title, description?, badge?, meta?, mediaType?, src?, posterUrl?, href?, alt?, width?, height? }`），并支持共享布局字段与可选 `backgroundImage`。Studio 模块面板提供可视化表单（条目增删/上移下移、媒体字段使用共享 `MediaField` 选择或上传、图片尺寸/标题/说明/链接/视频封面/图集布局/列数/比例），修改通过防抖自动保存草稿并刷新画布；`hero` 支持 `backgroundImage`，所有带共享布局的模块也可设置背景图。`HomeModules.astro` 支持 `richText`、`callout`、`steps`、`faq`、`chart`、`featureGrid`、`bookList`、`friendLinks`、`cardList`、`mediaGallery`、`mediaShowcase`、`comments` 十二类首页区块，`hero`/`cta` 仅用于独立页面；`visible: false` 的模块在首页跳过。
- 评论区模块：新增 `commentsSectionSchema`（等价复用共享布局字段，可选 `title`/`description`；不保存任何 GitHub/OAuth 凭据），`PAGE_SECTION_TYPES` 与页面 Schema 同步，Schema 层限制每个页面最多一个 `comments` 区块。`PageSchemaRenderer` 在普通页面用 `styles.layoutSection` + 标准模块标题渲染，`HomeModules.astro` 用首页模块外壳渲染，二者均复用同一个 `GitalkComments` 岛屿；服务端 `resolvePublicCommentsConfig()` 依据页面/首页的**公开路径**、标题与当前语言解析配置。未配置或未启用时公开页面不输出该区块；Studio 画布（`studio=1`）显示占位提示，方便编辑移除。文章底部评论区不由 Studio 摆放，仍固定在文章模板底部，由文章编辑器的「启用评论区」控制（见 [gitalk-comments.md](gitalk-comments.md) §2.3）。
- 页面草稿/发布仍走 `PageService` + `PageRepository`；模块保存创建新的 draft revision，发布切换 `published_revision_id`。页面至少保留一个组件：普通页面仍要求至少 1 个 Schema 模块；首页在仍有可见站点默认组件时允许 Schema `sections` 为空（页面 Schema 通过可选 `homeOrder` 记录排序）。首页模板自带的「个人简介 / 精选文章 / 最新文章 / 分类与标签」仍由 `index.astro` 渲染，不属于普通页面 Schema；Studio 将其与普通模块放在同一组件列表中，可任意交错排序、删除与恢复，仅当删除会清空最后一个组件时提示「至少保留一个组件。」。
- 首页模块显示在首页 Hero 之后、原有 Featured/Latest/Browse 之前；无模块时完全不输出，不改变原首页。
- 模板固定的四个区块（个人简介 `profile`、精选文章 `featured`、最新文章 `latest`、分类与标签 `taxonomy`）不在普通页面 Schema 的 `sections` 内。每个 `home-modules` 页面可通过可选 `homeOrder: [{ id, afterSection }]` 记录默认组件位于第几个 Schema 模块之前（`afterSection` 0 为最前，`sections.length` 为最后），并通过可选 `homeHidden: [id]` 记录本页删除的默认组件；两者与 `sections` 一起保存、发布和按语言独立维护，Studio 的拖拽/上移下移/删除恢复会同步更新并随页面草稿自动保存；公开 `index.astro` 按 `homeOrder` 交错渲染 `HomeDefaultBlock` 与 `HomeModules`，按 `homeHidden` 跳过隐藏项。没有 `homeOrder` / `homeHidden` 的旧首页/译文继续回退 `site_settings.homeModuleLayout`（「模块前/模块后」槽位）与 `site_settings.homeHiddenModules`（全局显隐）。`GET/PUT /api/admin/settings` 与 `/api/agent/settings` 仍可读写这两个旧设置，但对已写入页面级 `homeOrder` / `homeHidden` 的页面不再覆盖；未知、重复或缺失值由 `normalizeHiddenHomeModules` / `normalizeHomeModuleLayout` / `normalizeHomeModuleOrder` 过滤补齐。

### Haklex 深度复用

- 文章编辑直接打开现有 `BlogEditor`（全屏 overlay），通过顶栏返回链接（`backHref="/admin/studio"`，标签 `Studio`）返回 Studio；布局与 Studio 保持一致（无品牌标题的 64px 顶栏内嵌可编辑标题、点状状态与无边框保存信息且不显示版本号，正文画布无外边距并去除独立标题区、占满工作区，右侧 320px Studio 式 TAB 侧边栏），侧栏按「文章 / 翻译 / Pilot」分组（顶部 30px 高小标签、5px 圆角、hairline 分区），支持收起/展开以让出主要写作空间。保存/发布继续调用 `/api/posts/:id`、`/api/posts/:id/publish`、版本表与 Diff Review/AI 链路；文章编辑助手 Pilot 的入口只保留侧栏 Pilot TAB（格式工具栏按钮已移除），`EditorAiDock` 以全高面板内嵌在侧栏中（标题 + 新建对话图标头部，聚焦当前文章状态，不显示版本号，不再使用覆盖画布的浮动卡片或右下角悬浮入口），选区 AI Rewrite / Ask AI 会自动打开该 TAB。管理员可在「文章」TAB 底部点击「转为页面」，先保存当前修订，再调用 `POST /api/posts/:id/convert-to-page` 生成 Studio 页面草稿（hero + richText）；独立编辑页跳转到新页面，Studio 文章浮层内则无刷新载入并刷新页面列表。
- 首页模块使用 `StudioSectionEditor`：基于 `BlogHaklexEditor`（`composeEditor(allEditorModules)`）+ `EditorSurfacePlugins`，提供 Slash Menu、Block Handle、Floating Toolbar、LiteXML Paste、图片/表格/链接/Embed/媒体库入口。媒体上传/选择统一走共享 `MediaPickerModal` 与 `/api/media`（R2），不另建上传实现。
- 内容格式统一：编辑中的 Lexical state → `browser-document-codec.ts` 的 Haklex `serializeToXml` → `litexml` 存入页面 Schema；不使用 Markdown ↔ HTML 往返。
- Markdown：编辑器抽屉的“Markdown 导入”使用 `@lexical/markdown` + `@haklex/rich-editor/plugins` 的 `ALL_TRANSFORMERS` 转成 Lexical，再进入同一 Haklex 编辑器。Haklex 原生 `CorePlugins` 的 Markdown 粘贴/快捷输入也保留。Markdown 是输入/辅助格式，不是另一套持久化格式。
- 支持标题、段落、列表、引用、代码块与高亮、图片、链接、表格、预览、草稿、发布、重新编辑与删除；浏览器测试覆盖了 Markdown 导入、保存草稿、发布、刷新持久化、重新打开读取、修改后再次发布、删除。

## 5. 页面管理（已合并进 Studio）

Pages 不再是独立后台页面，页面相关操作全部在 Studio 完成（旧的 `/admin/pages`、`/admin/pages/:id` 只做重定向）：

- 页面切换器在顶栏最左侧（已移除品牌图标/标题），默认收起，点开后按「已发布 / 草稿」分组列出全部页面；当前页高亮，`?page=:id` 深链可直接打开；有译文的页面在标题旁显示语言短标（中 / EN / 日），顶栏当前路径也显示语言标记。初始未指定 `?page=` 时优先打开默认语言 `home-modules`；若站点还没有该保留页面（例如全新部署），Studio 会自动创建一个空白首页内容草稿并直接载入编辑。菜单使用 `fixed` + Portal，定位在完整顶栏下方并受视口边界约束。
- 新建：切换器内联表单 `POST /api/pages`，支持可选自定义 slug、页面语言（默认简体中文）与页面模板（空白页面 / 标准文章页 `article` / 指南教程 `guide` / 关于页面 `about`）；选择模板时由服务端生成对应语言的规范占位草稿，创建后立即载入画布。复制页面保留源页面语言（`POST /api/pages` 传入 `locale`）。`?new=1` 深链会在初始加载后自动展开切换器的「+ 新建」表单并清理该查询参数；全新部署缺少 `home-modules` 时不会因该深链自动创建首页内容草稿。
- 页面设置（面板底部「页面设置」）：标题、路径、SEO 描述走 `PUT /api/pages/:id`；发布 `POST /api/pages/:id/publish`；复制用同一个 `POST /api/pages`；删除 `DELETE /api/pages/:id`（仅 admin、CSRF、审计 `page.delete`）。
- 语言版本：页面设置内「语言版本」头部显示当前语言与已关联数量（如「简体中文 · 2/3」），同译文组中其他语言页面可点击切换并显示草稿/已发布/有修改状态；另行创建的独立其他语言页面以「其他语言页面」列表列出（语言标记、标题、草稿/已发布/有修改，列表最高 220px 可滚动），可点击打开；独立（单成员翻译组）且目标语言未占用的页面可点击「关联」并入当前翻译组（只改 `translation_group_id`，不改内容/slug/发布状态），切换或关联前都会先 `flushPendingDraft()` 保存当前草稿。多成员组、语言已占用、自动保存中等不可用情况会在按钮上禁用并显示原因。缺失语言只显示一个动作按钮：有可用模型时为「AI 翻译」（自动识别原文语言，调用 `POST /api/pages/:id/translate` 入队后台任务并轮询 `GET`，完成后自动载入目标语言草稿），无可用模型时退化为「复制」（`POST /api/pages/:id/translations`）。模型选择、`优化润色`（`optimize`）、`DeepSeek 搜索`（`useSearch`，仅在 DeepSeek Provider 启用且配置 `DEEPSEEK_API_KEY` 时出现，按成功请求计费）与可选翻译要求（≤2000 字符）收进默认折叠的「翻译设置」，与文章编辑器的颗粒度一致；错误通过 Studio 顶栏/面板真实展示。页面预览路径与公开链接按活动语言本地化（`/en/pages/...`、`/ja/pages/...`）；`home-modules` 首页模块按语言独立保存，缺失该语言 `home-modules` 时首页回退默认语言版本。
- 顶栏仍保留「保存草稿」与「发布」两个动作：保存只生成新的 draft revision，发布会先保存再切换 `published_revision_id`；页面模块的日常修改已由自动保存写入草稿，按钮会先 flush 待保存修改。
- 组件自动保存草稿：选中/切换组件或页面会立即 flush 待保存草稿；填写名称/图表数据/布局属性等使用 550ms 防抖自动保存；添加、删除、复制、拖拽缩放以及撤销/重做立即自动保存。每次保存成功后页面版本、顶栏状态与画布 iframe 会刷新，已选中的组件面板不会因 iframe 刷新被重置。全局设置字段仍在点击保存/发布时写入。
- 布局区「JSON」用完整 Schema 编辑（hero / richText / callout / steps / faq / chart / featureGrid / bookList / friendLinks / cardList / mediaGallery / mediaShowcase / comments / cta），与卡片视图共用同一份草稿。客户端只做 JSON 解析与基本结构检查，最终仍由服务端 Zod 校验，非法结构会被拒绝。
- 模块缩放：面板「容器宽度」提供窄/标准/全宽三个档位，画布中拖动右侧手柄可连续缩放（50%–100%）；两种方式写同一份 `widthPercent`/`width`，卡片行显示当前百分比。
- 图表模块：`+ 添加` → 「数据图表」直接创建 `chart` 区块（默认柱状 + 4 行示例数据），面板内可切换柱状/折线/饼图、增删数据行、设置单位与说明；不进入 Haklex 编辑器。
- 列表/卡片模块：`+ 添加` → 「书籍列表」「友情链接」「卡片列表」直接创建对应结构化区块（默认 1 条示例项），面板提供专用表单：模块标题/描述、条目标题/作者/标签/评分/链接/图片/简介等字段、条目上移/下移/删除与添加按钮（上限分别为 24 / 32 / 24，至少保留 1 条）；外层提供与文字/图表模块一致的布局、可见性与模块上移/下移/复制/删除操作。修改通过 550ms 防抖自动保存草稿并刷新画布，不进入 Haklex 编辑器；也可在布局 JSON 中直接编辑同一份 Schema。
- 媒体模块：`+ 添加` → 「媒体图集」「媒体展示」直接创建 `mediaGallery` / `mediaShowcase` 区块（默认 1 条示例项），面板提供专用表单：图集布局/列数/比例与每条类型（图片/视频/音频）、素材（共享 `MediaField` 选择或上传）、标题/说明/替代文本/链接/封面/宽高；展示卡片可管理标题/描述/徽标/辅助信息/媒体类型/素材/封面/链接/替代文本/宽高。条目上移/下移/删除/添加与共享布局字段（含背景图）一并支持，修改通过 550ms 防抖自动保存草稿并刷新画布；也可在布局 JSON 中直接编辑同一份 Schema。
- 结构化文章模块：`+ 添加` → 「功能网格」「提示块」「步骤列表」「常见问题」直接创建对应区块，面板提供可视化表单——功能网格（标题 + 1–12 项标题/描述/图标）、提示块（标题 + 语气 info/tip/warning/success + 内容）、步骤列表（标题/描述 + 1–12 步标题/说明）、常见问题（标题/描述 + 1–20 条问题/回答），均支持条目上移/下移/删除/添加、共享布局字段与模块操作；同样通过防抖自动保存草稿并刷新画布，不进入 Haklex 编辑器。
- `home-modules` 的路径是保留值，页面设置中不可改；删除它会移除首页模块内容，需管理员二次确认。

## 6. 保存、发布、撤销与失败语义

- **组件自动保存**：页面模块的选中/切换、填写属性、添加、删除、复制、拖拽缩放与撤销/重做都会自动写入 draft revision（填写类 550ms 防抖，结构操作/选中切换立即 flush）；保存串行排队，只提交最新草稿，冲突或失败时保留前端草稿并在顶栏显示真实错误，不伪装成功。成功后会以新的 `reloadToken` URL 重新加载 iframe 并刷新页面版本/状态。
- **页面切换**：切换页面、新建、复制、打开页面信息或关闭当前页面前会先 flush 当前页待保存草稿，避免丢失最后一次编辑。
- **编辑中的临时状态**：全局设置与尚未落盘的模块修改保存在 Studio React state + 历史栈中；`beforeunload` 在存在未保存修改时触发离开提醒。
- **已保存草稿**：顶部保存会先 flush 自动保存队列，再调用现有 Settings/Pages API；全局设置保存即生效，模块草稿保存生成页面 draft revision，不自动发布。
- **已发布内容**：顶部发布先 flush/保存（设置保存即生效；页面保存为 draft revision），再对当前页调用 publish；成功/失败均保留草稿并显示真实错误，不会在失败时提示成功。
- **撤销/重做**：最多 60 个快照的设置+Schema 历史；自动保存或失败保存不会清空历史或草稿。
- **并发**：设置保存前比较最新设置；页面保存前比较 currentRevisionId；检测到另一会话已改时提示冲突并保留草稿。Settings API 本身仍是“最后写入者胜出”的字段级 API，Studio 的冲突检查只覆盖 Studio 保存路径。
- **缓存**：公开 HTML 无页面级缓存，保存/发布后下一次请求读 D1；RSS 仍按既有 `max-age=300`，最多 5 分钟延迟。

## 7. AI 预留

`src/components/studio/studio-ai-contract.ts` 定义 `StudioAiProposal` / `StudioAiAdapter` 与内存应用 helper。后续可复用现有 `/api/ai/chat` 产生建议，在 Studio 中预览、等待管理员确认，再走同一 Settings/Pages API。**Studio 目前没有启用 AI 对话建议 UI，也没有模型自动保存/发布**；页面设置的「语言版本」可按需调用 `POST /api/pages/:id/translate`（全局 AI Core，可选用 DeepSeek 官方搜索）入队后台任务，客户端轮询完成后载入独立译文草稿。

## 8. 验证结果（2026-12-29，真实 Chrome + Playwright）

- 原后台 → Studio/前台：Settings 改站点标题 → API、公开前台、Studio iframe 与属性面板同步。
- Studio → 原后台/前台：站点标题、首页简介、社交链接（含新增）、导航均保存到 D1 `site_settings`，原后台 Settings 与公开前台同步。
- Haklex：Studio 空白面板创建 Markdown 模块 → 打开 Haklex Editor → 导入 Markdown（含标题、列表、链接、引用、代码块）→ 保存草稿（`home-modules` 页面创建）→ Studio 草稿 iframe 显示、公开 `/` 未显示（未发布）→ 发布 → 公开 `/` 显示并刷新后保留 → 重新进入读取原内容 → 修改并再次发布 → 删除到只剩最后一个模块时提示改用「页面设置 → 删除」整页。
- 页面管理：创建带自定义 slug 的页面、改名/改路径/SEO 描述、复制、发布、删除；单独复测发布成功（首次测试中的失败是自动点击到了副本行，不是发布 API 失败）。
- 失败与并发：拦截 Settings PUT 返回 500 时显示错误、保持未保存草稿且 D1 未变；另一个会话先改同一字段时 Studio 拒绝覆盖；撤销/重做正常。
- 设备：手机预览 iframe 实际宽度 388/390px，前台导航切换为移动菜单；桌面预览恢复 1202px；无页面错误。
- 点击文章卡片打开现有 `BlogEditor`，`.editor-shell`、`.rich-editor` 与返回 Studio 链接存在。
- 顶栏与页面菜单：桌面 1440px 单行对齐且无品牌标题；页面切换卡片位于完整顶栏下方、背景不透明且命中测试位于最上层；390/360/320px 顶栏拆为两行、操作组右对齐、无横向溢出；移动端菜单完整落在视口内与顶栏下方，无遮挡；Escape/遮罩可关闭。
- 自动保存：填写模块名称 550ms 防抖后生成新版本并刷新 iframe、面板保持选中；切换/返回选中组件立即 flush；删除组件、取消新建模块、Haklex 编辑器保存与切换页面立即保存且刷新状态；无 console/page error。
- 列表/卡片组件（生产构建 preview + 系统 Chrome，25/25 通过）：临时页面添加 bookList、friendLinks、cardList → 表单字段自动保存并在画布刷新渲染（书籍评分/外链 `target=_blank` + `noopener noreferrer`、友链首字母头像、卡片站内链接无 `_blank`）→ 条目添加/删除/上移、最后一项不可删、画布拖拽缩放写入 `widthPercent`（65%）→ 布局档位（窄/居中/背景/间距）写回并生效 → 发布后公开 `/pages/:slug` 渲染三类卡片与标题；`home-modules` 草稿在 Studio 预览中添加三类列表模块并被标记可缩放，随后删除恢复原始草稿 JSON 与 `draft` 状态；临时页面已删除，无 console/page error。
- 静态检查与测试（同一代码版本）：`typecheck` 0 errors / 15 hints（401 files）、`lint` 0/0（397 files）、Vitest **24 个文件、145 项测试全部通过**、`npm run build` 成功。
- 全局媒体与 Studio 集成（Playwright-core + 系统 Chrome，`.tmp/verify-global-media.mjs`，49/49 项通过）：在 `/admin/studio` 的模块面板添加媒体图集/媒体展示并点击共享 `MediaField` 打开 `MediaPickerModal`（标题「选择图片」），选择/上传媒体后验证表单自动保存草稿、iframe 实际渲染媒体模块与背景图；首页模块在 Studio 预览和公开首页（发布后）均正确渲染 `mediaGallery`/`mediaShowcase`，灯箱交互正常；1440px 桌面与 390px 移动端均无横向溢出；全程无未预期 browser console error 与 page error（仅特意构造的损坏图片测试触发加载错误提示）。Studio 布局宽度由桥接样式表应用（实测 `max-width: 82%` 计算值生效且 React hydration error 为 0）。

> 浏览器测试中出现的唯一 console error 是故意拦截 API 返回 500 的失败用例；它不是产品回归。页面管理首次“发布”用例选到副本导致断言失败，随后单独对选中页复测发布成功。

## 9. 已知限制（如实披露）

1. **“设为首页”未实现**：Studio 面板支持创建/重命名/路径/SEO/复制/发布/删除，但不会把任意页面替换为站点首页；首页仍是现有 `/` 布局 + `home-modules` 模块内容。
2. **AI 只预留契约**：没有 Studio AI 对话框、模型建议应用或自动生成模块的 UI；不会伪造 AI 功能。
3. **首页模块类型**：文字类模块（普通文字/Markdown/技术笔记/图片/图文/代码/引用/外部链接/自定义）是编辑器起始标签/模板，底层都由 Haklex 保存为 `litexml`；`callout`、`steps`、`faq`、`chart`、`featureGrid`、结构化列表 `bookList` / `friendLinks` / `cardList`、媒体区块 `mediaGallery` / `mediaShowcase` 与 `comments` 评论区是独立的 section 类型，但都存入同一份页面 Schema，不会为每种文字模板建立独立表或独立 Schema 类型。`hero` / `cta` 仅用于独立页面。`comments` 只保存展示/布局字段，评论数据只在外部 GitHub Issues；站内评论表与审核接口仍未实现。Studio 画布的模块拖拽缩放通过桥接自有样式表实现，不会把运行时宽度写入 React 节点内联样式。
4. **属性面板范围**：站点标题/简介等提供内容与显示/排序等真实可用属性；字体族/字号/行高等完整 CSS 属性编辑器未实现（前台排版仍继承 Lumiaki 设计系统）。
5. **实时预览范围**：文字类全局字段在保存前通过桥接即时更新 iframe；社交链接、导航顺序、写作主题（`focus` 列表/图标）在保存后更新并重载 iframe。页面模块修改会自动保存草稿并刷新 iframe（无需点击保存），但不会自动发布到公开站；未保存的全局设置结构变更仍不做像素级预览。
6. **媒体选择**：Logo/Favicon、作者头像/首页主视觉/首页背景/默认分享图、写作主题的自定义 Logo、模块背景图与媒体区块条目均使用共享 `MediaField`（打开 `MediaPickerModal` 进行搜索/筛选/上传/选择），不再只是 URL 输入；媒体中心本身仍在 `/admin/media`，Studio 不复制第二套媒体库。
7. **模块布局档位与缩放**：模块支持宽度档位（窄/标准/全宽）与画布拖拽百分比缩放（50%–100%）、对齐、间距与背景，但仍是文档流内的响应式布局；没有绝对定位/自由坐标拖拽（那会破坏前台移动端断点）。画布内只能缩放宽度，排序通过右侧模块行的拖拽与上移/下移完成。
8. **图表能力**：图表是内联 SVG 的柱状/折线/饼图，数据由管理员或 AI 填入 Schema（最多 12 行、非负数值），不连接外部数据源、无交互 tooltip 与多数据集。
9. **预览模式导航**：Studio 预览模式下 iframe 内部导航可能切换 iframe 当前页面，父级顶栏仍指向 Studio 初始画布路径；重新保存/重新打开可重置。
10. **并发冲突范围**：Studio 保存路径检测冲突；直接调用 Settings API 的其他客户端仍是字段级最后写入者胜出。
11. **既有公开站缓存**：除非改动 RSS 缓存策略，RSS 最多滞后 5 分钟；普通 HTML SSR 即时反映 D1。
12. **多语言范围**：页面与文章译文可在 Studio/后台手动复制（复制当前已保存内容为独立草稿）或经全局 AI Core 的「AI 翻译」逐个生成目标语言草稿（可选 AI 优化、DeepSeek 官方搜索辅助与自定义要求），并继续人工编辑。AI 翻译均先入队 `translation_jobs`，Studio/编辑器轮询任务状态，不再以长 HTTP 请求阻塞界面；页面 AI 任务以 `entity_type='page'` 存储。独立同语言文章/页面可通过「关联」并入当前翻译组（只调整组归属）。文章发布后会自动为缺失或过期（源修订落后于原文当前已发布修订）的 AI 译文排入后台任务，只刷新目标语言草稿，不自动发布、不回写原文，也不改写人工维护的译文；文章编辑器提供显式「重新翻译」。Studio 的页面语言版本支持手动复制、缺失时 AI 翻译与关联已有独立页面，不参与自动翻译/重译任务；不提供批量手动翻译或自动发布。翻译任务由 `waitUntil` 即时启动，Worker Cron Trigger 每分钟继续认领排队项并回收中断任务。发布与草稿互相独立，草稿不公开。各语言站点覆盖仅提供 `en`/`ja`，默认原文语言固定为简体中文并继续编辑全局字段；后台与 Studio 界面仍为简体中文。`home-modules` 首页模块可按语言分别维护，未创建的语言回退默认语言内容。可在 Settings → 多语言 关闭多语言输出：关闭时 Studio 隐藏页面设置中的「语言版本」整块与新建页面的语言选择器，新建页面固定使用 `zh-CN`；已存在的其他语言页面仍可在页面切换器看到并编辑，但公开站只服务默认语言。全局自定义导航/写作主题在未单独配置的语言中沿用（链接自动加语言前缀），避免自定义页面在其他语言首页导航消失。

## 10. Studio 刷新、滚动与面板交互修复（2026-12-30）

- **首屏不空白**：`studio.astro` 在 `client:only` React 岛之前直接输出与服务端样式匹配的静态加载壳（`#studio-boot`），带页面头部、画布占位与三标签属性面板骨架；`StudioApp` 完成初始数据加载后移除该壳。加载壳使用 `adminThemeCss()` 的同一组 `--rc-*` 令牌，并遵守 `prefers-reduced-motion`；无 JavaScript 时由 `<noscript>` 隐藏。画布 iframe 在首次加载与自动保存触发重载时显示中性加载遮罩，避免白底闪烁。
- **刷新保留位置**：Studio 将当前页面的 `.studio-body`、`.studio-panel`、`.studio-canvas-area`、窗口以及预览 iframe 的滚动位置写入 `sessionStorage`（`lumia-studio-view-v1`），只对同一个页面 ID 恢复；刷新后重新打开原页面时恢复上次位置，切换页面则重置到顶部并写入新页的空位置。iframe 在自动保存导致的重新加载后也由父级通过 `studio:scroll-to` 恢复滚动。
  - **小标签栏**：属性面板的「页面 / 站点 / 组件 / Pilot」标签写入 `lumia-studio-panel-tab-v1`，刷新后保留；切换标签回到该组总览并重置面板滚动位置，点击画布/字段/模块时自动切组。
- **默认组件**：四个首页站点默认组件从只读行改为完整卡片（拖拽手柄、上移/下移、删除），拖动可重排并跨「模块前 / 模块后」移动；删除隐藏后可从「添加模块」的「已删除的站点默认组件」中恢复。新增 `homeModuleLayout` 设置并更新 `index.astro` 按布局渲染，旧站点无需迁移，缺失字段自动回退原来的「个人简介在前、其余在后」顺序。（第 14 节进一步取消模块前/后分组，改为与普通模块同一列表并任意交错排序。）
- **文字对齐**：顶栏标题切换卡片、页面切换菜单与状态徽标中的「中文 / 草稿 / 有未发布修改」统一改为正文字体、18px 统一行高与 flex 居中，标题行高同步调整，修复中英文混排时的垂直错位；模块卡片操作按钮在悬停/聚焦时显示（与拖拽手柄一致），触屏设备始终显示。
- **验证**：`typecheck`、`lint`、`test`、`build` 通过（全量测试 31 个文件、245 项；新增 `homeModuleLayout` 规范化用例）。浏览器验证确认：SSR HTML 已含加载壳且水合后移除；短视口下刷新恢复属性面板、画布 55px、预览 iframe 240px 与「组件」标签；默认组件可组内重排、从模块前拖到模块后、删除并恢复；保存后刷新仍保留布局，公开首页顺序与保存的布局一致（验证后已恢复本地默认设置）。

## 11. Studio 页面入口清理与 AI 卡片交互修复（2026-12-30）

- **移除 AI 生成入口**：页面切换卡片不再显示「AI 生成」按钮，Studio 不再挂载 `PageGeneratorPanel` 或对应的生成弹层；页面仍可通过「+ 新建」表单选择空白/文章/指南/关于模板创建。`PageGeneratorPanel` 组件与 `/api/ai/generate/page` 仍保留在代码中，但 Studio 不再挂载入口。
- **AI 卡片布局**：内嵌 Pilot 卡片的工具条补齐底部 hairline 分隔；草稿 / 审批 / 插件 / 模型四个管理按钮在桌面显示紧凑文字标签，窄屏自动收起为图标。输入栏改为中性 18px 圆角矩形，移除左侧装饰性 `/` 斜杠与多余的左侧内边距，附件按钮与发送按钮在输入框右侧居中对齐。
- **焦点样式**：消息输入框聚焦时不再出现浏览器默认的蓝色 2px outline 或蓝色外发光；改用中性的深一号边框与轻微阴影提示聚焦，同时保持键盘焦点可见性。对应 `.ai-workspace .ai-composer-input:focus(-visible)` 与 `.ai-composer:focus-within` 覆盖通用 `.ai-workspace textarea:focus-visible` 规则。
- **媒体库附件**：AI 输入栏回形针按钮改为打开共享 `MediaPickerModal`（标题「选择聊天附件」，多选），可直接复用媒体库或上传新素材；确认后将图片/PDF/Markdown 转为待发送附件，保留条数/类型限制与去重。输入框粘贴和拖放仍直接上传；不再渲染隐藏 `<input type="file">`。
- **改动文件**：`src/components/studio/StudioApp.tsx`、`src/components/admin/AiChat.tsx`、`src/components/admin/ai/AiUtilityPanels.tsx`、`src/styles/admin-ai.css`。
- **验证**：新增 `tests/ai-attachments.test.ts`（3 项）覆盖附件允许列表；生产预览浏览器验证页面切换卡片无「AI 生成」、AI 输入框无左侧斜杠与蓝色焦点框、四个管理按钮在桌面显示文字标签、390px 自动收起且无横向溢出、附件按钮打开「选择聊天附件」弹窗并能回填/移除待发送附件。

## 12. 评论整合：Studio 评论区组件与文章级开关（2026-12-30）

- **统一配置与 UI**：新增 `src/server/services/public-comments.ts`，文章页、独立页面与首页模块统一经 `resolvePublicCommentsConfig()` 读取 `site_settings.gitalk` + env、生成标题/正文与公开路径 issue id；三处共用 `GitalkComments` 岛屿与 `comments.css`。组件新增自身 `IntersectionObserver` 懒加载（240px 预加载，`?code=` OAuth 回调立即加载），即使页面渲染器是 `client:load` 也不会首屏下载 Gitalk bundle。
- **Studio 组件**：页面 Schema 增加 `comments` 区块（`title`、`description` + 通用布局字段；不含凭据），`PAGE_SECTION_TYPES` / 页面生成器 catalog 与 `PageSchemaDocument` 同步；服务端限制每个页面最多一个评论区。Studio 模块目录新增「评论区」缩略图与卡片，面板提供标题/描述/布局/显隐以及 Gitalk 状态说明；未配置或未启用时「添加模块」按钮禁用并显示 Settings → 评论 指引，已存在但配置失效时画布显示占位。文章页底部位置保持固定，不开放自由摆放。
- **每篇文章开关**：文章编辑器「文章」标签的「展示」区新增「启用评论区」，写入修订元数据 `commentsEnabled`（缺省视为启用，兼容历史文章；关闭不删除 GitHub issue/评论，重新启用复用同一 issue）。未配置时开关禁用并提示。公开文章读取增加 `comments_enabled` 字段；复制译文继承该开关，AI 翻译保留目标文章自己的元数据。
- **验证（2026-12-30，临时 Gitalk 配置与临时页面/文章，验证后已清理）**：`tests/comments-integration.test.ts` 8 项通过；浏览器验证 21/21（STUDIO 未配置态按钮禁用与提示、配置态通过「+ 添加 → 评论区」自动保存仅含展示字段的区块、卡片/属性面板/画布 `comments-island` 正常；发布后公开页距首屏 3274px 时未请求 Gitalk JS bundle，滚动后加载并挂载 `.gt-container`；文章 `commentsEnabled=false/true` 与历史缺省均正确）、文章编辑器开关 10/10（关闭→保存→发布后无评论区，重新开启后恢复；未配置态禁用）、首页 `home-modules` 草稿 2/2（预渲染共享评论岛屿，移除配置后只显示 Studio 占位）。全量 `typecheck` 0 errors，`lint` 0 errors（1 条非评论 warning），`test` 35 文件 / 271 项通过，`build` 成功。

## 13. Studio Pilot 侧栏与当前页作用域（2026-12-30）

### 13.1 界面

- 属性面板新增第四个标签 **Pilot**（`StudioPilotPanel`），与「页面 / 站点 / 组件」共用 30px 小标签与 `lumia-studio-panel-tab-v1` 记忆。Pilot 面板按当前 `pageId` 重建并常驻隐藏，切换页面不会复用上一页的对话状态；切到 Pilot 前先 flush 当前页草稿。
- 面板头部只显示页面标题与 24px 新建对话图标（与文章编辑器 Pilot 相同的内边距、字号与底边）；嵌入的 `AiChat` 通过 `hideToolbar` 隐藏工具条，并隐藏全局工具面板与站点级管理入口，只保留对话与输入框；空状态文案已移除。更新/发布当前页成功后回调 Studio 重新加载页面并刷新页面列表。
- `studio.astro` 移除 `AdminAiDock`；Studio 不再显示右下角浮动 Pilot。普通后台页面仍保留该全局入口。

### 13.2 服务端边界

- `/api/ai/chat` 新增 `scopePageId`：仅 admin、页面必须存在；带 `conversationId` 时会话的 `scope_page_id` 必须与本次 scope 一致，否则 404。新会话写入 `conversations.scope_page_id`，迁移见 `0014_conversation_page_scope.sql`。
- 请求级 `allowedTools` 由 `buildAiStack` 通过 `ToolRegistry.filter()` 真正裁剪注册表；Studio 白名单为 `get_current_page`、`update_current_page`、`publish_current_page`、`get_page_schema`、`search_media`、`get_media_info`。另注入 `studioPilotSystemPrompt`，明确页面 id/标题/slug、只改当前页、更新仅存草稿、发布需审批。
- 三个当前页工具不接受页面 id 参数，只读取 `ToolContext.scopePageId`；`update_current_page` 保存新草稿 revision，`publish_current_page` 是高风险管理员工具，仍需 ToolGuard 人工审批。
- `GET /api/conversations` 默认只返回全局会话；`?scopePageId=` 返回指定页面的会话。Studio 当前页会话不会出现在后台全局 Pilot 历史中。

### 13.3 验证

- 定向单测：`tests/ai-core.test.ts` + `tests/ai-workspace.test.ts` 共 18 项通过，覆盖工具注册/请求级白名单、错误 scope 无法续接、`get_current_page`/`update_current_page` 绑定当前页、发布审批、站点设置 schema（拒绝 `clientSecret`）与会话按页面隔离。
- 浏览器验收（Playwright-core + 本地 Chrome + 本地测试替身）：Studio 无 `.ai-dock`，Pilot 标签及隐藏挂载正常；AI 将当前页标题写入后产生新草稿 revision；scoped 会话不出现在全局历史；以错误 scope 续接返回 404；发布当前页先出现审批卡，批准后成功发布。临时页面与会话已清理。

## 14. 页面设置标签与组件自由排序 / 删除（2026-12-30）

本节覆盖第 1、4、10 节中关于「页面标签只显示当前页」「默认组件只能在模块前/后分组中移动」「页面至少保留一个 Schema 模块」的旧描述；不改变 API 权限、发布审批、公开站只读已发布 revision 或现有媒体/评论边界。

### 14.1 页面设置标签

- 右侧属性面板的 **页面** 标签只显示当前页面的页面设置：页面名称、页面路径、SEO 描述、保存页面信息，以及语言版本与翻译设置；不再展示全部页面列表。点击标签、当前页加载完成或从顶栏切换页面后，页面标签都会直接呈现当前页的设置内容；页面切换仍由顶栏最左侧的页面切换器完成（`?page=` 深链与已发布/草稿分组保留）。从其他标签通过面板底部「页面设置」进入时仍显示「返回」，在页面标签内则不需要返回。

### 14.2 组件列表统一（默认组件与普通模块一视同仁）

- **统一列表**：组件标签不再分「站点默认组件（模块前 / 模块后）」，而是把首页默认组件（个人简介、精选文章、最新文章、分类与标签）与 Schema 模块放进同一个 `studio-card-list`，共用序号、拖拽手柄、上移/下移、删除与恢复流程；默认组件在列表中标记「站点默认」，其余样式和行为一致。
- **任意交错排序**：`home-modules` 页面 Schema 新增可选 `homeOrder: [{ id, afterSection }]`，`afterSection` 表示默认组件位于第几个 Schema 模块之前（0 为最前，`sections.length` 为最后）；Studio 拖拽/上移下移会同时更新 `sections` 顺序和 `homeOrder`，随页面草稿自动保存并按语言独立维护。公开 `index.astro` 按 `homeOrder` 交错渲染 `HomeDefaultBlock` 与 `HomeModules`（`HomeModules` 新增 `sectionIndices` 子集渲染以保留原有 `data-studio-module` 索引），富文本灯箱宿主只渲染一次。
- **显隐与兼容旧数据**：`home-modules` 页面 Schema 新增可选 `homeHidden: [id]`，默认组件删除/恢复按页面（语言）保存并随草稿自动生效，「已删除的默认组件」恢复区同步读取它；没有 `homeOrder` / `homeHidden` 的旧页面继续回退 `site_settings.homeModuleLayout` 的「模块前/模块后」槽位与 `site_settings.homeHiddenModules` 的全局显隐，不需要数据迁移。`GET/PUT /api/admin/settings` 仍可读写这两个旧设置，但对已保存页面级设置的首页不再覆盖。
- **删除规则**：删除时只检查「Schema 模块 + 可见默认组件」总数，`<= 1` 才提示「至少保留一个组件。」并阻止；删除默认组件与删除普通模块可交替进行。页面 Schema 允许首页在存在可见默认组件时 `sections` 为空（零 Schema 模块），普通页面仍要求至少 1 个 Schema 模块（`PageService.savePageDraft` 按页面 slug 校验）。Studio 删除最后一个模块时会自动写入 `homeOrder`；服务端同时兼容历史或外部写入的零 Schema 首页（无 `homeOrder` 时按站点默认组件与旧布局回退），不会因此拒绝保存。

### 14.3 验证

- 静态检查：`npm run typecheck`（astro check + tsc）0 errors / 14 条既有 hints；`npm run lint` 0 warnings / 0 errors（483 files）；`npm test` 38 个测试文件、286 项测试通过；`npm run build` 成功（仅既有 Vite chunk 体积提示）。
- 新增 `tests/home-modules.test.ts`（6 项）：`homeOrder` 回退/规范化/越界与重复处理、默认组件与 Schema 模块交错顺序与隐藏过滤、Schema 零 `sections` 与 `homeOrder` 的允许/拒绝、首页零 Schema 模块保存成功而普通页面被拒绝、无 `homeOrder` 的历史空首页仍可保存，另覆盖 `homeHidden` 页面级显隐字段与重复值拒绝。
- 浏览器验收（Playwright-core + 系统 Chrome，1440×960，本地 dev server）：页面标签直接显示当前页设置字段（页面名称、页面路径、SEO 描述），不渲染全部页面列表，且不出现其他页面标题；从顶栏页面切换器切换到另一页再切回时，页面标签的设置内容跟随当前页更新；首页组件列表初始为「个人简介 / 常见问题 / 数据图表 / 精选文章 / 最新文章 / 分类与标签」，上移/下移可让默认组件跨过普通模块，拖拽可把默认组件拖到最前并同步写入 `homeOrder`；画布 iframe 与刷新后的顺序一致；连续删除模块至 Schema `sections=[]` 仍保留 4 个默认组件并保存成功；删除默认组件会写入页面级 `homeHidden` 并自动保存（不改全局设置），画布同步隐藏，可删除至只剩「个人简介」，继续删除被阻止并显示「至少保留一个组件。」；可通过「添加模块 → 已删除的默认组件」恢复；所有测试完成后已用 API 恢复原首页 Schema（`sections` 2 项、无 `homeOrder` / `homeHidden`，全局 `homeHiddenModules=[]`），控制台错误为 0。

### 14.4 主要改动文件

- 数据模型与排序：`src/config/home-modules.ts`、`src/ai/generators/schema-generator.ts`、`src/ai/types/tool.ts`、`src/lib/page-schema.ts`、`src/server/services/page-render.ts`、`src/server/services/page-service.ts`
- Studio：`src/components/studio/StudioApp.tsx`、`src/styles/studio.css`
- 公开首页：`src/pages/index.astro`、`src/components/home/HomeModules.astro`
- 测试与文档：`tests/home-modules.test.ts`、`docs/lumia-studio.md`、`README.md`
