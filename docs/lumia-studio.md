# Lumiaki Studio 可视化网站管理系统

Lumiaki Studio 是现有 Lumiaki 后台的**可视化操作入口**，不是另一套 CMS。它复用同一份 `site_settings`、`pages`/`page_revisions`、`posts`、`media`、认证会话与 API。Phase 1 审计映射见 [lumia-studio-audit.md](lumia-studio-audit.md)。

## 1. 入口与权限

- 页面：`/admin/studio`（`src/pages/admin/studio.astro`）。
- 仅 `admin` 可进入；未登录由 middleware 重定向 `/login?next=…`，非 admin 重定向 `/admin`。Studio 调用的设置/页面删除 API 仍由服务端 `withApi`/`requireAdmin` 校验，不能只靠隐藏 UI。
- 后台侧边栏为 admin 增加 Studio 入口；Pages 不再是独立页面：`/admin/pages` 与 `/admin/pages/:id` 只保留 302 重定向到 Studio（带 `?page=` 深链），侧边栏 Pages 项已移除。
- Studio 使用独立的全屏工具壳层（顶部工具栏 + 画布 + 右侧属性面板 + 项目内弹层），没有新增企业式侧边栏。
- 顶栏已移除重复的品牌图标/标题，左侧直接是页面切换器、当前路径与保存状态，右侧是编辑/预览、设备、撤销/重做、保存草稿与发布操作组；桌面单行对齐，窄屏拆为「页面切换 + 状态」与「操作组」两行并压缩控件，无横向溢出。页面切换卡片通过 Portal 固定定位在完整顶栏下方，按视口夹紧左右/底部边距并置于画布与 AI 卡片之上，不再被顶栏或画布遮挡。
- 视觉层与非功能布局严格沿用公开站：`studio.astro` 注入 `adminThemeCss()` 的 `--rc-*` 令牌，`studio.css` 只使用这些令牌（同一套字体、1px 边框、等宽小标签、方形按钮），不再自建配色或阴影体系。
- 右侧属性面板按「页面 / 站点 / 导航 / 布局」四组组织：**页面**只显示当前页一行（标题 + 路径/状态），完整页面列表收在顶栏最左侧的页面切换器中（默认收起，按「已发布 / 草稿」分组）；**布局**用卡片展示模块（图标 + 线框缩略图 + 宽度百分比/可见状态），卡片可拖拽排序，末尾有「添加模块」卡片（含「媒体图集」「媒体展示」「数据图表」「功能网格」「提示块」「步骤列表」「常见问题」「书籍列表」「友情链接」「卡片列表」及原有文字模板）；布局区可在「卡片 / JSON」间切换，JSON 不再单独占一个面板入口。

## 2. 真实前台画布

Studio 中央不是静态 mock，也不是复制的 React 页面，而是同源 iframe 加载真实公开路由：`home-modules` 用 `/`（非默认语言页面使用对应 `/en`、`/ja` 前缀；`?studio=1` 时读取 current revision，可预览草稿），其他页面用 `/preview/pages/:id`（同源、需登录、读取 current revision），iframe URL 追加 `?studio=1&r=<reloadToken>`（保存后递增，避免浏览器复用旧 URL 缓存）。

- 公开页仍由现有 Astro SSR、现有前台组件、现有动画和响应式 CSS 渲染。
- `PublicLayout` 只在 `?studio=1` 且当前登录用户是 admin 时加载 `public/studio-bridge.js`；普通访客不会加载该脚本。
- `X-Frame-Options` 调整为 `SAMEORIGIN`（仍防止跨源点击劫持），使同源 Studio 可以嵌入。
- `public/studio-bridge.js` 只做 UI 桥接：悬停/选中 outline（`outline` 不改变布局）、点击/双击事件转发、可缩放模块右侧的拖拽手柄，向上层发送 `studio:select`/`studio:open-module`/`studio:open-post`/`studio:resize-module`，接收 `studio:preview-settings`/`studio:set-mode`/`studio:apply-layout`。它不保存任何数据。
- 模块缩放：选中的可缩放模块（`richText`、`featureGrid`、`callout`、`steps`、`faq`、`chart`、`bookList`、`friendLinks`、`cardList`、`mediaGallery`、`mediaShowcase`，带 `data-studio-resizable`）右侧出现 12px 手柄；拖动时通过桥接自有的 `<style data-studio-layout>` 样式表按 `[data-studio-module="N"][data-studio-resizable]` 实时改 `max-width`（50%–100% 页面列宽），松手后把百分比回传父级写入 `schema.sections[i].widthPercent`；不直接写 React 拥有节点的内联样式，避免 React 19 hydration mismatch。`studio:apply-layout` 会把面板档位、撤销/重做与重新加载后的宽度同步回画布。手柄只是容器宽度的百分比约束，不改变前台响应式断点。`hero`/`cta` 没有布局字段，不出现在缩放模块中。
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

### AI 入口

- Studio 不新建聊天后端，也不复制一套对话协议：全局 AI 入口 `AdminAiDock` 同时挂在 `AdminLayout` 与 `studio.astro`，后台任何页面与 Studio 都是同一套卡片、同一份对话历史、同一个 `/api/ai/chat` 事件流与审批链路。
- 卡片沿用 Lumia Chat Live2D 模式的最小化对话卡：只保留最近一轮问答，长回答默认折叠并给「展开全文/收起」，生成中用单行状态点显示当前工具；不写说明性文案。
- 默认只显示右下角 `AI` 按钮（30px 高、1px 边框、等宽小标签），不占据画布；在 Studio 中自动让开右侧属性面板（`right: 348px`，窄屏 328px，单列时贴底）。
- 对话历史、Drafts/Approvals/Plugins/Providers 胶囊都在同一张卡片内，不再有第二个 AI 页面或第二套按钮。
- 「AI 生成页面」仍走 `PageGeneratorPanel`；需要审批的工具会提示「打开审批」，不在这里另造审批 UI。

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
- 媒体模块：新增 `mediaGallerySectionSchema`（1–24 项图片/视频/音频 `{ type?, src, posterUrl?, mediaId?, title?, caption?, alt?, href?, width?, height? }`，`layout`: grid/masonry/strip，`columns` 2–4，`aspect`: auto/square/landscape/portrait/video`）与 `mediaShowcaseSectionSchema`（1–24 项作品卡片 `{ title, description?, badge?, meta?, mediaType?, src?, posterUrl?, href?, alt?, width?, height? }`），并支持共享布局字段与可选 `backgroundImage`。Studio 模块面板提供可视化表单（条目增删/上移下移、媒体字段使用共享 `MediaField` 选择或上传、图片尺寸/标题/说明/链接/视频封面/图集布局/列数/比例），修改通过防抖自动保存草稿并刷新画布；`hero` 支持 `backgroundImage`，所有带共享布局的模块也可设置背景图。`HomeModules.astro` 支持 `richText`、`callout`、`steps`、`faq`、`chart`、`featureGrid`、`bookList`、`friendLinks`、`cardList`、`mediaGallery`、`mediaShowcase` 十一类首页区块，`hero`/`cta` 仅用于独立页面；`visible: false` 的模块在首页跳过。
- 页面草稿/发布仍走 `PageService` + `PageRepository`；模块保存创建新的 draft revision，发布切换 `published_revision_id`。页面 Schema 要求至少 1 个模块，删除最后一个模块时 Studio 会提示改用「页面设置 → 删除」整页；首页模板自带的「个人简介 / 精选文章 / 最新文章 / 分类与标签」由 `index.astro` 固定渲染，不属于页面 Schema，因此在模块列表中只以只读的「站点默认」行展示（个人简介在所有模块之前，其余在模块之后），不可删除或排序。
- 首页模块显示在首页 Hero 之后、原有 Featured/Latest/Browse 之前；无模块时完全不输出，不改变原首页。
- 模板固定的四个区块（个人简介 `profile`、精选文章 `featured`、最新文章 `latest`、分类与标签 `taxonomy`）不在页面 Schema 内，由 `site_settings.homeHiddenModules` 控制显隐：`GET/PUT /api/admin/settings` 与 `/api/agent/settings` 均可读写，`index.astro` 读取后跳过被隐藏的区块；Studio 概览面板的「站点默认」列表用右侧眼睛按钮切换，未知或重复值由 `normalizeHiddenHomeModules` 过滤。

### Haklex 深度复用

- 文章编辑直接打开现有 `BlogEditor`（全屏 overlay），通过顶栏返回链接（`backHref="/admin/studio"`，标签 `Studio`）返回 Studio；布局与 Studio 保持一致（无品牌标题的 64px 顶栏内嵌可编辑标题、点状状态与无边框保存信息且不显示版本号，正文画布无外边距并去除独立标题区、占满工作区，右侧 320px 文章设置面板），右侧栏仅承载文章设置并按摘要/归档/封面/展示分区，支持收起/展开以让出主要写作空间。保存/发布继续调用 `/api/posts/:id`、`/api/posts/:id/publish`、版本表与 Diff Review/AI 链路；文章编辑助手 Pilot 由编辑器格式工具栏末端的纯文字「Pilot」按钮打开/收起扁平化 `EditorAiDock` 卡片（聚焦当前文章状态，不显示版本号，层级高于 Studio 壳层，不再使用右下角悬浮入口按钮）。
- 首页模块使用 `StudioSectionEditor`：基于 `BlogHaklexEditor`（`composeEditor(allEditorModules)`）+ `EditorSurfacePlugins`，提供 Slash Menu、Block Handle、Floating Toolbar、LiteXML Paste、图片/表格/链接/Embed/媒体库入口。媒体上传/选择统一走共享 `MediaPickerModal` 与 `/api/media`（R2），不另建上传实现。
- 内容格式统一：编辑中的 Lexical state → `browser-document-codec.ts` 的 Haklex `serializeToXml` → `litexml` 存入页面 Schema；不使用 Markdown ↔ HTML 往返。
- Markdown：编辑器抽屉的“Markdown 导入”使用 `@lexical/markdown` + `@haklex/rich-editor/plugins` 的 `ALL_TRANSFORMERS` 转成 Lexical，再进入同一 Haklex 编辑器。Haklex 原生 `CorePlugins` 的 Markdown 粘贴/快捷输入也保留。Markdown 是输入/辅助格式，不是另一套持久化格式。
- 支持标题、段落、列表、引用、代码块与高亮、图片、链接、表格、预览、草稿、发布、重新编辑与删除；浏览器测试覆盖了 Markdown 导入、保存草稿、发布、刷新持久化、重新打开读取、修改后再次发布、删除。

## 5. 页面管理（已合并进 Studio）

Pages 不再是独立后台页面，页面相关操作全部在 Studio 完成（旧的 `/admin/pages`、`/admin/pages/:id` 只做重定向）：

- 页面切换器在顶栏最左侧（已移除品牌图标/标题），默认收起，点开后按「已发布 / 草稿」分组列出全部页面；当前页高亮，`?page=:id` 深链可直接打开；有译文的页面在标题旁显示语言短标（中 / EN / 日），顶栏当前路径也显示语言标记。初始未指定 `?page=` 时优先打开默认语言 `home-modules`；若站点还没有该保留页面（例如全新部署），Studio 会自动创建一个空白首页内容草稿并直接载入编辑。菜单使用 `fixed` + Portal，定位在完整顶栏下方并受视口边界约束。
- 新建：切换器内联表单 `POST /api/pages`，支持可选自定义 slug、页面语言（默认简体中文）与页面模板（空白页面 / 标准文章页 `article` / 指南教程 `guide` / 关于页面 `about`）；选择模板时由服务端生成对应语言的规范占位草稿，创建后立即载入画布。复制页面保留源页面语言（`POST /api/pages` 传入 `locale`）。
- AI 生成：切换器「AI 生成」打开 `PageGeneratorPanel`（`/api/ai/generate/page` 流式生成并校验 Schema → 创建草稿），完成后 Studio 自动打开该草稿。
- 页面设置（面板底部「页面设置」）：标题、路径、SEO 描述走 `PUT /api/pages/:id`；发布 `POST /api/pages/:id/publish`；复制用同一个 `POST /api/pages`；删除 `DELETE /api/pages/:id`（仅 admin、CSRF、审计 `page.delete`）。
- 语言版本：页面设置内「语言版本」列出同译文组中其他语言页面（可点击切换并显示草稿/已发布/有修改状态），缺失语言只显示一个动作按钮：有可用模型时为「AI 翻译」（自动识别原文语言，调用 `POST /api/pages/:id/translate`，创建目标语言独立草稿后自动载入），无可用模型时退化为「复制」（`POST /api/pages/:id/translations`）。点击前都会先 `flushPendingDraft()` 保存当前草稿。模型选择、`优化润色`（`optimize`）、`DeepSeek 搜索`（`useSearch`，仅在 DeepSeek Provider 启用且配置 `DEEPSEEK_API_KEY` 时出现，按成功请求计费）与可选翻译要求（≤2000 字符）收进默认折叠的「翻译设置」，与文章编辑器的颗粒度一致；错误通过 Studio 顶栏/面板真实展示。页面预览路径与公开链接按活动语言本地化（`/en/pages/...`、`/ja/pages/...`）；`home-modules` 首页模块按语言独立保存，缺失该语言 `home-modules` 时首页回退默认语言版本。
- 顶栏仍保留「保存草稿」与「发布」两个动作：保存只生成新的 draft revision，发布会先保存再切换 `published_revision_id`；页面模块的日常修改已由自动保存写入草稿，按钮会先 flush 待保存修改。
- 组件自动保存草稿：选中/切换组件或页面会立即 flush 待保存草稿；填写名称/图表数据/布局属性等使用 550ms 防抖自动保存；添加、删除、复制、拖拽缩放以及撤销/重做立即自动保存。每次保存成功后页面版本、顶栏状态与画布 iframe 会刷新，已选中的组件面板不会因 iframe 刷新被重置。全局设置字段仍在点击保存/发布时写入。
- 布局区「JSON」用完整 Schema 编辑（hero / richText / callout / steps / faq / chart / featureGrid / bookList / friendLinks / cardList / mediaGallery / mediaShowcase / cta），与卡片视图共用同一份草稿。客户端只做 JSON 解析与基本结构检查，最终仍由服务端 Zod 校验，非法结构会被拒绝。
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

`src/components/studio/studio-ai-contract.ts` 定义 `StudioAiProposal` / `StudioAiAdapter` 与内存应用 helper。后续可复用现有 `/api/ai/chat` 产生建议，在 Studio 中预览、等待管理员确认，再走同一 Settings/Pages API。**Studio 目前没有启用 AI 对话建议 UI，也没有模型自动保存/发布**；仅页面设置的「语言版本」可按需调用 `POST /api/pages/:id/translate`（全局 AI Core，可选用 DeepSeek 官方搜索）生成独立译文草稿。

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
3. **首页模块类型**：文字类模块（普通文字/Markdown/技术笔记/图片/图文/代码/引用/外部链接/自定义）是编辑器起始标签/模板，底层都由 Haklex 保存为 `litexml`；`callout`、`steps`、`faq`、`chart`、`featureGrid`、结构化列表 `bookList` / `friendLinks` / `cardList` 与媒体区块 `mediaGallery` / `mediaShowcase` 是独立的 section 类型，但都存入同一份页面 Schema，不会为每种文字模板建立独立表或独立 Schema 类型。`hero` / `cta` 仅用于独立页面。Studio 画布的模块拖拽缩放通过桥接自有样式表实现，不会把运行时宽度写入 React 节点内联样式。
4. **属性面板范围**：站点标题/简介等提供内容与显示/排序等真实可用属性；字体族/字号/行高等完整 CSS 属性编辑器未实现（前台排版仍继承 Lumiaki 设计系统）。
5. **实时预览范围**：文字类全局字段在保存前通过桥接即时更新 iframe；社交链接、导航顺序、写作主题（`focus` 列表/图标）在保存后更新并重载 iframe。页面模块修改会自动保存草稿并刷新 iframe（无需点击保存），但不会自动发布到公开站；未保存的全局设置结构变更仍不做像素级预览。
6. **媒体选择**：Logo/Favicon、作者头像/首页主视觉/首页背景/默认分享图、写作主题的自定义 Logo、模块背景图与媒体区块条目均使用共享 `MediaField`（打开 `MediaPickerModal` 进行搜索/筛选/上传/选择），不再只是 URL 输入；媒体中心本身仍在 `/admin/media`，Studio 不复制第二套媒体库。
7. **模块布局档位与缩放**：模块支持宽度档位（窄/标准/全宽）与画布拖拽百分比缩放（50%–100%）、对齐、间距与背景，但仍是文档流内的响应式布局；没有绝对定位/自由坐标拖拽（那会破坏前台移动端断点）。画布内只能缩放宽度，排序通过右侧模块行的拖拽与上移/下移完成。
8. **图表能力**：图表是内联 SVG 的柱状/折线/饼图，数据由管理员或 AI 填入 Schema（最多 12 行、非负数值），不连接外部数据源、无交互 tooltip 与多数据集。
9. **预览模式导航**：Studio 预览模式下 iframe 内部导航可能切换 iframe 当前页面，父级顶栏仍指向 Studio 初始画布路径；重新保存/重新打开可重置。
10. **并发冲突范围**：Studio 保存路径检测冲突；直接调用 Settings API 的其他客户端仍是字段级最后写入者胜出。
11. **既有公开站缓存**：除非改动 RSS 缓存策略，RSS 最多滞后 5 分钟；普通 HTML SSR 即时反映 D1。
12. **多语言范围**：页面与文章译文可在 Studio/后台手动复制（复制当前已保存内容为独立草稿）或经全局 AI Core 的「AI 翻译」逐个生成目标语言草稿（可选 AI 优化、DeepSeek 官方搜索辅助与自定义要求），并继续人工编辑；不提供批量翻译、跨语言自动同步、自动发布或回写源语言。发布与草稿互相独立，草稿不公开。各语言站点覆盖仅提供 `en`/`ja`，默认语言继续编辑全局字段；后台与 Studio 界面仍为简体中文。`home-modules` 首页模块可按语言分别维护，未创建的语言回退默认语言内容。
