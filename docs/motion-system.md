# 全站页面转场与微交互动效系统

本系统只补全动效，不改变既有页面结构、配色、排版、内容与业务逻辑。实现建立在 Astro 7.5.3 的多页应用（MPA）和官方 `ClientRouter` 之上：跨页切换由原生 View Transition 完成方向感知的交叉过渡；滚动揭示通过 `IntersectionObserver` 切换状态、由 CSS 透明度过渡完成；首次进入、Hover、搜索/弹层和移动端菜单使用统一 CSS 变量与关键帧。

## 1. 快速决策

- **路由**：`MotionHead.astro` 在公开站、管理后台、登录页的 `<head>` 中挂载 `ClientRouter`。它接管同源链接/表单导航、历史记录和滚动恢复，不引入独立 SPA 路由框架。
- **跨页切换**：不再拦截加载器，也不再把整页淡出到背景色。`ClientRouter` 在 DOM swap 时保留旧页快照作为稳定底层，新页快照按当前导航方向从 10px 偏移淡入；前进/后退由 Astro 的 `html[data-astro-transition]` 驱动。fetch 是切换前唯一等待，不会先出现一段空白等待，也不再叠加新的 `main` 淡入。
- **首屏入场只播一次**：`MotionHead` 在初始文档给 `<html>` 加 `motion-entering`；`[data-motion-intro]`、Hero 标题、Header 和 `main > *` 的入场动画只在该 class 下生效。ClientRouter 导航在 `before-swap` 中从新旧文档移除该 class，因此新页不会再重播整体 intro，新页快照直接是完整可见的内容。
- **内容错峰**：首屏元素用 CSS `[data-motion-intro]` 的 `opacity + translateY` 分层进入；折叠线以下的内容用 `[data-motion-reveal]`，由 `IntersectionObserver` 翻转状态，再用 CSS `opacity` 过渡按组内顺序错峰显现。滚动揭示不再位移文字块或保留 `will-change`，避免滚动时字形在独立合成层上被重新光栅化。
- **React 岛屿安全**：文章正文是 `ArticleRenderer` 的 SSR + hydration 内容。动效脚本等待 `astro:hydrate` 并让 React 19 的 hydration 提交稳定 250ms 后才给折叠线以下的直接子块加 `data-motion-*`；可见区块保持原样，避免 SSR 内容被隐藏或被 React 判定为 hydration mismatch。文章正文 SSR 内容因此不会被动效拖慢首屏。
- **减少动态效果**：CSS `prefers-reduced-motion` 关闭跨页/主题/首屏关键帧和过渡；JS 在减少动态效果模式下跳过 reveal 与按压缩放，所有内容直接可见。

## 2. 统一配置

`src/config/motion.ts` 是计时相关的唯一 JS 配置，包含：

| 类别 | 值 |
| --- | --- |
| 跨页进入 | 320ms（ClientRouter 原生 View Transition 快照） |
| 首屏 intro / Hero 标题 / 折叠线 reveal | 560ms / 640ms / 520ms |
| 微交互 / 按下 / 模态 | 220ms / 160ms / 320ms |
| 位移 | 首次 intro 12px、Hero 18px、跨页进入按方向 ±10px（滚动 reveal 只做透明度） |
| 错峰 | 60ms / 70ms，最多 8 个索引 |
| 缓动 | `cubic-bezier(0.22,1,0.36,1)`、`(0.16,1,0.3,1)`、`(0.4,0,1,1)` |

`motionRootStyle()` 把同一组值输出为 `--motion-*` CSS 变量，由 `MotionHead.astro` 内联到页面 `<head>`。`src/styles/motion.css` 使用这些变量；不要在页面里各自写一套时长/缓动。

## 3. 可复用组件

组件位于 `src/components/motion/`：

| 组件 | 用途 |
| --- | --- |
| `MotionHead.astro` | 挂载 `ClientRouter`（`fallback="swap"`）、注入变量、启动 `initSiteMotion()`，并标记首次进入 |
| `PageTransition.astro` | 生成带 `data-page-transition` / `.motion-page` 的 `<main>`，作为初始内容入场与跨页快照的统一页面根 |
| `FadeIn.astro` | 动态标签（`as`）、`mode="intro" | "reveal"`、`order`、`delay`、`group`；`rise` 仅用于 intro（reveal 只淡入）；其余属性透传 |
| `StaggerContainer.astro` | 设置 `data-motion-group` 与 `data-motion-stagger`（毫秒）及 CSS `--motion-stagger` |
| `AnimatedCard.astro` | 卡片容器：`as`、`order`、`group`、label/href，添加 `.motion-card` 与 reveal 标记；滚动揭示只淡入 |

页面使用方式见 `src/pages/index.astro`、`src/components/blog/ArticleList.astro`、`src/components/blog/ArticleItem.astro`、`src/components/blog/FeaturedArticle.astro`。没有使用这些组件的旧页面仍会通过 `PageTransition` 的跨页 View Transition 与 `<main>` 内容中的标记获得统一过渡。

## 4. 覆盖范围

| 区域 | 实现 |
| --- | --- |
| 跨页导航 | ClientRouter 原生 View Transition：旧页快照常驻底层，新页快照按 `forward` / `back` 从 +10px / -10px 淡入，时长 320ms；未配置的其他 View Transition 动画全部关闭；主题圆形扩散与页面切换互斥。不支持原生 API 时 `fallback="swap"` 直接替换。 |
| 首页 | Header、Logo、Hero eyebrow/标题词/句点/bio/meta 分层进入；Featured/Latest/Browse 区块与标题/卡片/分类标签组滚动淡入；精选卡片本身不再显示整卡阴影或位移，仅精选标题使用与文章列表标题共用的 1px 下划线（`--rc-border`、5px offset、次级文字色），封面保留轻缩放；文章列表行的阴影和 -2px 上浮仍由独立伪元素完成，文字保持原位 |
| 文章详情 | 标题、meta、日期、标签、封面分层进入（cover 仅淡入不位移）；正文直接子块在 hydration 后对折叠线以下做逐块淡入；图片 Hover 轻缩放；代码块 Hover 阴影；目录平滑滚动与 `aria-current` 平滑高亮；手机目录用服务端 `<details>` 的原生展开状态与 CSS `::details-content` 高度插值平滑展开/收起（加号旋转为减号）；阅读进度条使用 rAF + 140ms 线性插值；上一篇/下一篇与 Related 标题/文章 cards 错峰 |
| 列表/分类/标签/归档/搜索/关于 | PageIntro 分层 intro；搜索表单 intro；Block 与文章 cards 滚动 reveal；空状态、搜索结果项 reveal；Articles 时间轴年份/月份索引平滑跳转与 `aria-current` 高亮（触底高亮最后月份）；列表数据/排序/链接不变 |
| 导航栏 | sticky header 在滚动超过 12px 时加 `data-scrolled`，背景透明度、阴影与 backdrop blur 平滑变化；导航区 JS 指示器在 Hover/Focus/当前路由之间滑动（无当前项时隐藏）；Logo 按压缩放 + 品牌标记微旋转反馈 |
| 移动菜单 | 改用 `.is-open` + 过渡（opacity/translateY），关闭时延迟 340ms 再设置 `hidden`；菜单项依次进入；Escape/断点/点击链接关闭；减少动态效果时立即切换 |
| 搜索面板 | 遮罩层、数据面板 340ms 淡入与轻微下滑；关闭时加 `.is-closing` 播放 180ms 退出后卸载；无结果/报错状态保持原逻辑；加载时显示轻量骨架条 |
| 图片 Lightbox | 背景从 blur(0) 到 blur(6px) 淡入；figure 轻微淡入；无新循环动画 |
| 全局 | 链接颜色/下划线过渡；按钮/图标按钮按下使用原生 WAAPI 的独立 `scale` 属性（不覆盖原有 transform，因此 lightbox 箭头保持 `translateY(-50%)`）；输入框 focus 时边框与 ring 过渡；主题切换按钮与搜索按钮使用延迟 360ms 的 CSS tooltip |
| 页脚 | 进入视口时 fade-up |
| 后台/登录 | 同样挂载 `MotionHead`；首次进入仍使用一次性 intro 与 `main` 子项入场，后续路由使用同一个原生 View Transition；原有 Tailwind transitions 保留。后台与登录的既有逻辑/表单未改动 |

## 5. 生命周期与边界

`src/scripts/site-motion.ts` 只安装一次全局监听（`pointerdown/up`、`click` 代理、`scroll`、`resize`、Astro 的 swap/page-load 事件）；每个页面根节点只在首次出现时初始化，`initPage` 通过 `currentPageRoot` 防重。`astro:before-swap` 会清理本页的观察器、ARIA 指示器监听、移动菜单计时器与文章 hydration 等待器，因此快速连续导航不会叠加监听器。页面切换本身由 ClientRouter 与原生 View Transition 管理，不再有自定义加载器等待或取消计时器。

关键实现细节：

- `MotionHead` 的内联脚本只在初始文档添加 `motion-js` 与 `motion-entering`。`initPage`/`after-swap` 重新补上 `motion-js`；`before-swap` 给新文档 `<html>` 补 `motion-js` 并复制当前主题，同时从新旧文档移除 `motion-entering`，避免 ClientRouter 替换 `<html>` 属性导致主题重置或导航后重播首屏入场。
- 跨页动画只在 `html[data-astro-transition]` 且 `prefers-reduced-motion: no-preference` 下作用于 `::view-transition-new(root)`；前进用正向 keyframes，`back` 用反向 keyframes。原有的 `data-motion-enter`、`body.is-leaving` 与 `astro:before-preparation` 加载器包装已移除。
- 主题切换仍由 `html.theme-transitioning` 限定圆形 clip 动画；与带 `data-astro-transition` 的路由切换分开，互不覆盖。
- `setupNavIndicator` 首次定位关闭 transition，避免从左侧滑入；之后使用 transform/width 过渡。
- 滚动 reveal 只写入 `data-motion-revealed` 和可选的 `--motion-reveal-delay`，动画完全由 CSS 完成；不再写入 inline `opacity/transform`，也不再有动画完成后的样式清理。
- 文章列表行 Hover 不给 `.article-item` 本体加 transform 或 box-shadow；阴影位于带 `isolation: isolate` 的 `::before` 上，只过渡伪元素的 opacity/transform。精选卡片移除了整卡阴影，仅保留精选标题下划线与封面轻缩放，确保大卡片不出现对不齐的浮层。
- 手机目录不额外安装点击监听：浏览器直接切换 `<details open>`，CSS 负责高度、透明度和内容可见性过渡；减少动态效果时关闭过渡。
- 文章内容的折叠线以下区块才加 reveal 标记；`.rich-content` 上保留 `data-motion-prepared` 防止重复，页面卸载时全部观测停止。
- 快速连续点击时由 ClientRouter 中止过期准备并跳过上一个 View Transition，最终以最后一次导航为准；自定义脚本不持有导航状态，因此不需要清理退出 class 或计时器。

## 6. 性能与可访问性

- 跨页切换只保留一个 ClientRouter 原生 View Transition：旧页快照作为底层，新页快照淡入，不存在 JS 加载器等待、整页双重淡出或额外 DOM wrapper。首次 intro 只在初始文档播放，导航后不再叠加第二层内容入场。
- 滚动揭示不再导入 `motion/mini`；站点只加载轻量 `site-motion` 控制器，揭示动画交给 CSS。Gitalk chunk 仅在文章配置完整且滚动到评论区时动态加载。
- 滚动揭示只过渡 opacity，不创建文字合成层、不移动文字；Hover 阴影使用静态伪元素并仅动画 opacity/transform，避免每帧过渡 `box-shadow`。
- 手机目录折叠时由浏览器 `content-visibility: hidden` 跳过内容渲染，展开/收起为纯 CSS，无额外常驻监听器。
- 未使用循环装饰动画、粒子、重型滤镜或大缩放；只有搜索/AI 加载中的局部 shimmer（持续约 1.5s），减少动态效果时关闭。
- Header 的 `backdrop-filter` 在移动端降为 16px 且无强过渡；Hover transform 仅在 `(hover: hover) and (pointer: fine)` 生效。
- `prefers-reduced-motion` 下：无跨页路由动画、无首次 intro/内容入场、无 reveal 隐藏、无 pressed scale、无 shimmer、无移动菜单过渡；按钮与链接仍可用。
- 不支持原生 View Transition 的浏览器使用 `fallback="swap"`：直接完成 DOM 替换和滚动恢复，不运行伪转场等待动画，也不会停在空白遮罩上。
- 手机目录动画依赖现代浏览器对 `::details-content` / `interpolate-size` 的支持；不支持的浏览器仍保留原生 `<details>` 的即时展开/收起，不使用 `hidden` 伪装，键盘与读屏语义不变。
- 保持可点击区域、`aria-expanded`、`aria-current`、`aria-hidden`、Escape/Tab 行为；搜索面板关闭后延迟卸载期间设置 `pointer-events:none`。
- 页面内容仍在 HTML 中，JS 只增强显示；`motion-js` 仅控制 reveal 的初始隐藏，禁用 JS 时这些元素默认可见（`[hidden]` 菜单仍按原方式依赖 JS 控制）。

## 7. 验证

> 以下 2026-12-29 列表是旧版“body 退出淡出 → swap → main 淡入”的历史记录；该跨页方案已于 2026-12-30 被原生 View Transition 替换。当前跨页验证见下方“2026-12-30 跨页转场重构”小节；滚动揭示与手机目录的 2026-12-30 验证仍对应当前实现。

使用系统 Chrome 159 + Playwright-core 1.66.1：

- 全站直接加载：`/`、`/articles`、`/categories`、`/tags`、`/archives`、`/about`、`/search`、`/search?q=博客`、`/posts/return-blog-to-reading`、`/404`；所有页面滚动到底后 `[data-motion-reveal]:not([data-motion-revealed])` 为 0。
- 首页 → 文章列表（ClientRouter）：页面 JS 状态保持、旧 body 收到 `is-leaving`、新 main 带 `data-motion-enter`、`motion-js` 保持、无 full reload；连续导航/返回正常。
- 主题：切换暗色后经 client navigation 到 /tags 保持 dark；再切回 light。
- 前进/后退：首页滚动 950 → 点击文章 → 浏览器后退，恢复 `scrollY=950`；文章页 1100 → 另一篇 → 后退恢复 1100 且正文存在。
- 文章正文：hydration 后 11 个折叠线以下块被准备，滚动后全部 reveal；进度条 `scaleX` 更新；目录点击滚动并更新 `aria-current`；Articles 时间轴索引点击后 URL hash 与 scrollY 同步，滚动与页面触底时当前年份/月份高亮正确。
- 搜索：打开/关闭动画状态、关闭后 DOM 卸载、结果列表、点击结果经 ClientRouter 跳转。
- 移动端 390×844：菜单打开过渡中 opacity 介于 0–1、关闭先移除 `.is-open` 再延迟隐蔽、点击链接经 ClientRouter 跳转。
- `prefers-reduced-motion`：内容全部可见、无待 reveal 元素、导航不添加退出 class。
- 后台：管理员通过 ClientRouter 从 `/admin` 到 `/admin/posts` 正常；点击编辑进入 Haklex 编辑器，`.rich-editor` 和 `[contenteditable=true]` 均存在；无页面/控制台错误。
- 最终静态检查（在同一代码版本运行）：见 [实现与验证报告](implementation-report.md) 与 README 的验证章节。

> 测试中唯一一次 scroll 断言失败来自 Playwright 点击自动滚动（预期 950，实际 569）；改用无自动滚动的 JS click 后恢复为 950，证明应用自身 scroll restoration 正确。

### 2026-12-30 跨页转场重构

仍使用系统 Chrome 159 + Playwright-core 1.66.1：

- **旧方案实测（首页 → `/articles`）**：点击后约 215ms 进入 `is-leaving`，445ms 时 `body` 透明度为 0，465ms 完成 swap；原生 View Transition 在 579ms 才释放，随后 `main` 才开始从 0 淡入，893ms 才完全可见。旧页先淡出到空白、再叠加新页淡入，是切换不自然的主要原因。
- **新方案**：删除 `astro:before-preparation` 加载器包装、`body.is-leaving` 淡出、`data-motion-enter` 与 `main` 二次淡入；跨页由 ClientRouter 原生 View Transition 完成。旧页快照作为底层，`::view-transition-new(root)` 按 `forward` / `back` 用 0.32s 从 ±10px、透明度 0 进入；旧快照不淡出。`motion-entering` 只存在于初始文档，导航后不再重播 hero/header/`main` 子项入场。
- **导航边界（独立生产预览）**：14/14 通过。覆盖初始 intro、前进/后退方向、body/main 在 swap 时即完全可见、导航后 intro 不重播、列表滚动 900 → 文章顶部 0 → 后退恢复 900、连续快速点击最终落在 `/categories`、主题圆形扩散与主题跨页保持、减少动态效果动画为 `none`、禁用原生 API 时 `fallback="swap"` 正常切换，页面/控制台 0 错误。
- **浏览器合成帧检查**：CDP screencast 捕获 115 帧（点击后 64 帧）。点击后所有帧亮度标准差最小为 15.8（没有低于 5 的接近纯色帧），最高白色像素占比 82.9%，没有任何整页空白帧；可见变化集中在点击后约 309–467ms，随后平滑收敛。
- **既有动效回归（同一预览）**：`motion-regression.mjs` 19/19、公开站 10 路由 14/14 均通过，说明滚动揭示、卡片 Hover、手机目录和 ClientRouter 控制器在转场重构后保持正常。

### 2026-12-30 滚动文字与移动目录优化

仍使用系统 Chrome 159 + Playwright-core 1.66.1，针对本次改动执行 `motion-regression.mjs`，19 项断言全部通过：

- **卡片 Hover（1440px / 700px）**：卡片与标题的矩形坐标在 Hover 前后完全一致；卡片本体 `transform: none`、`box-shadow: none`。高亮阴影位于 `::before`，1440px 下左右各外扩 14px（700px 下收窄为 10px），阴影只对伪元素做 opacity / -2px transform；没有产生水平溢出。
- **滚动揭示**：揭示前 `opacity: 0`、`transform: none`、`will-change: auto`，过渡时长 0.52s；错峰延迟结束后能在中间帧取到 0–1 之间的透明度，动画结束为 1 且不残留 inline opacity/transform。文章正文折叠线以下 10 个区块同样只读 opacity，未生成文字 transform 层。
- **手机目录（390×844，ClientRouter 导航后）**：展开高度连续经过 `96.22 → 126.53 → 138.66 → 142.78 → 144.56 → 144.92px`，收起返回 `46.8px`；展开时 `content-visibility: visible` 且 opacity 为 1，收起恢复 `hidden`；加号从旋转 90° 平滑变为水平减号。ClientRouter 导航后控制器仍保持，没有整页刷新或控制台错误。
- **减少动态效果**：所有 reveal 内容可见，目录直接展开且 `::details-content` 过渡时长为 `0s`。
- 公开站范围回归：10 个路由（含 404 状态码）滚动后所有可见 reveal 元素已显现，无残留 transform / `will-change`；Featured 卡片 Hover 几何不变；桌面文章保留 sticky 侧栏且手机目录隐藏。404 页面自身产生的 404 控制台日志按预期忽略。
- 静态检查（同一代码版本）：`typecheck` 464 files / 0 errors / 14 hints；`lint` 0 warnings / 0 errors（460 files）；Vitest 31 files / 245 tests 全部通过；`npm run build` 成功。构建产物不再包含 `motion/mini` 引用；`motion` 依赖已从 package.json / lockfile 移除。

## 8. 已知限制

- 跨页是同向/反向的根快照交叉叠化加 10px 微位移，不做整页滑屏；这是为了在方向感与克制之间平衡。若浏览器（如 Safari 的返回手势）已经提供系统级视觉转场，ClientRouter 会优先采用浏览器原生过渡，本项目不会叠加第二套动画。
- 原生 View Transition 不可用时使用 `ClientRouter fallback="swap"` 直接替换页面，不模拟旧式淡出/淡入，因此不会出现“为动画而空白等待”的行为。
- 文章正文的 reveal 只针对 hydration 时位于折叠线以下的直接子块；当前视口内区块不隐藏，因此首屏正文不会逐段淡入（这是为避免 hydration mismatch 与首屏隐藏的设计取舍）。
- 快速连续导航时，ClientRouter 会中止过期准备并跳过前一个 View Transition，最终以最后一次导航为准；自定义脚本不保存导航状态，因此不会残留退出 class、计时器或空白遮罩。
- 管理员后台的页面切换同样使用原生 View Transition，但首次加载与后续导航采用不同的内容入场范围（首次有 intro 与 `main` 子项入场，后续只做跨页快照过渡）；后台自身的 Tailwind 过渡未被替换。
- 手机目录的平滑展开收起依赖浏览器支持 `::details-content` + `interpolate-size`；不支持的环境仍可正常开关，但表现为即时展开/收起。没有引入额外 JS 只为旧浏览器模拟动画。
