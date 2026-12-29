# 全站页面转场与微交互动效系统

本系统只补全动效，不改变既有页面结构、配色、排版、内容与业务逻辑。实现建立在 Astro 7.5.3 的多页应用（MPA）和官方 `ClientRouter` 之上，用 `motion` 15 驱动滚动揭示，用统一 CSS 变量与关键帧处理页面进入、Hover、搜索/弹层和移动端菜单。

## 1. 快速决策

- **路由**：`MotionHead.astro` 在公开站、管理后台、登录页的 `<head>` 中挂载 `ClientRouter`。它接管同源链接/表单导航、历史记录和滚动恢复，不引入独立 SPA 路由框架。
- **旧页离开**：在 `astro:before-preparation` 中包装加载器：目标文档抓取完成后，给当前 `body` 加 `.is-leaving`（200ms opacity 淡出），再执行 swap。导航取消时移除 class。
- **新页进入**：`astro:before-swap` 给新文档的 `<main data-page-transition>` 加 `data-motion-enter`，只对新文档播放短暂的页面淡入；首屏直接加载不套这层 opacity，避免拖慢 LCP。
- **内容错峰**：首屏元素用 CSS `[data-motion-intro]` 的 `opacity + translateY` 分层进入；折叠线以下的内容用 `[data-motion-reveal]`，由 `IntersectionObserver` + Motion `animate` 以组内顺序错峰显现。
- **React 岛屿安全**：文章正文是 `ArticleRenderer` 的 SSR + hydration 内容。动效脚本等待 `astro:hydrate` 并让 React 19 的 hydration 提交稳定 250ms 后才给折叠线以下的直接子块加 `data-motion-*`；可见区块保持原样，避免 SSR 内容被隐藏或被 React 判定为 hydration mismatch。文章正文 SSR 内容因此不会被动效拖慢首屏。
- **减少动态效果**：CSS `prefers-reduced-motion` 关闭所有关键帧/过渡；JS 在减少动态效果模式下跳过退出淡入、reveal 动画和按压缩放，所有内容直接可见。

## 2. 统一配置

`src/config/motion.ts` 是计时相关的唯一 JS 配置，包含：

| 类别 | 值 |
| --- | --- |
| 页面退出 / 进入 | 200ms / 400ms |
| 首屏 intro / Hero 标题 / 折叠线 reveal | 560ms / 640ms / 520ms |
| 微交互 / 按下 / 模态 | 220ms / 160ms / 320ms |
| 位移 | intro 12px、卡片 12px、Hero 18px、退出 6px |
| 错峰 | 60ms / 70ms，最多 8 个索引 |
| 缓动 | `cubic-bezier(0.22,1,0.36,1)`、`(0.16,1,0.3,1)`、`(0.4,0,1,1)` |

`motionRootStyle()` 把同一组值输出为 `--motion-*` CSS 变量，由 `MotionHead.astro` 内联到页面 `<head>`。`src/styles/motion.css` 使用这些变量；不要在页面里各自写一套时长/缓动。

## 3. 可复用组件

组件位于 `src/components/motion/`：

| 组件 | 用途 |
| --- | --- |
| `MotionHead.astro` | 挂载 ClientRouter、注入变量、启动 `initSiteMotion()` |
| `PageTransition.astro` | 生成带 `data-page-transition` / `.motion-page` 的 `<main>`，统一新页效果 |
| `FadeIn.astro` | 动态标签（`as`）、`mode="intro" | "reveal"`、`order`、`delay`、`rise`、`group`；其余属性透传 |
| `StaggerContainer.astro` | 设置 `data-motion-group` 与 `data-motion-stagger`（毫秒）及 CSS `--motion-stagger` |
| `AnimatedCard.astro` | 卡片容器：`as`、`order`、`rise`、`group`、label/href，添加 `.motion-card` 与 reveal 标记 |

页面使用方式见 `src/pages/index.astro`、`src/components/blog/ArticleList.astro`、`src/components/blog/ArticleItem.astro`、`src/components/blog/FeaturedArticle.astro`。没有使用这些组件的旧页面仍会通过 `PageTransition` 的页面淡入/退出与 `<main>` 内容中的标记获得统一过渡。

## 4. 覆盖范围

| 区域 | 实现 |
| --- | --- |
| 首页 | Header、Logo、Hero eyebrow/标题词/句点/bio/meta 分层进入；Featured/Latest/Browse 区块与标题/卡片/分类标签组 reveal；卡片 Hover 上浮、阴影、封面缩放、标题颜色过渡 |
| 文章详情 | 标题、meta、日期、标签、封面分层进入（cover 仅淡入不位移）；正文直接子块在 hydration 后对折叠线以下做逐块 reveal；图片 Hover 轻缩放；代码块 Hover 阴影；目录平滑滚动与 `aria-current` 平滑高亮；阅读进度条使用 rAF + 140ms 线性插值；上一篇/下一篇与 Related 标题/文章 cards 错峰 |
| 列表/分类/标签/归档/搜索/关于 | PageIntro 分层 intro；搜索表单 intro；Block 与文章 cards 滚动 reveal；空状态、搜索结果项 reveal；Articles 时间轴年份/月份索引平滑跳转与 `aria-current` 高亮（触底高亮最后月份）；列表数据/排序/链接不变 |
| 导航栏 | sticky header 在滚动超过 12px 时加 `data-scrolled`，背景透明度、阴影与 backdrop blur 平滑变化；导航区 JS 指示器在 Hover/Focus/当前路由之间滑动（无当前项时隐藏）；Logo 按压缩放 + 品牌标记微旋转反馈 |
| 移动菜单 | 改用 `.is-open` + 过渡（opacity/translateY），关闭时延迟 340ms 再设置 `hidden`；菜单项依次进入；Escape/断点/点击链接关闭；减少动态效果时立即切换 |
| 搜索面板 | 遮罩层、数据面板 340ms 淡入与轻微下滑；关闭时加 `.is-closing` 播放 180ms 退出后卸载；无结果/报错状态保持原逻辑；加载时显示轻量骨架条 |
| 图片 Lightbox | 背景从 blur(0) 到 blur(6px) 淡入；figure 轻微淡入；无新循环动画 |
| 全局 | 链接颜色/下划线过渡；按钮/图标按钮按下使用 WAAPI 的独立 `scale` 属性（不覆盖原有 transform，因此 lightbox 箭头保持 `translateY(-50%)`）；输入框 focus 时边框与 ring 过渡；主题切换按钮与搜索按钮使用延迟 360ms 的 CSS tooltip |
| 页脚 | 进入视口时 fade-up |
| 后台/登录 | 同样挂载 `MotionHead`；`main` 使用页面进入/退出；原有 Tailwind transitions 保留。后台与登录的既有逻辑/表单未改动 |

## 5. 生命周期与边界

`src/scripts/site-motion.ts` 只安装一次全局监听（`pointerdown/up`、`click` 代理、`scroll`、`resize`、Astro 路由事件）；每个页面根节点只在首次出现时初始化，`initPage` 通过 `currentPageRoot` 防重。`astro:before-swap` 会清理本页的观察器、ARIA 指示器监听、移动菜单计时器、reveal 动画与文章 hydration 等待器，因此快速连续导航不会叠加监听器。

关键实现细节：

- `initPage` 重新补上 `motion-js` class；`before-swap` 也会给新文档 `<html>` 补上 class 并复制当前主题，避免 ClientRouter 替换 `<html>` 属性导致未样式闪动或主题重置。
- `astro:before-preparation` 对同 pathname + search 的 hash/同页导航跳过退出淡出；取消的导航会清理 `.is-leaving`。
- 只在 `astro:before-swap` 给新 `<main>` 加 `data-motion-enter`，初始加载不加。
- `setupNavIndicator` 首次定位关闭 transition，避免从左侧滑入；之后使用 transform/width 过渡。
- Motion 动画完成后手动移除 inline `opacity/transform`，保证 `.article-item:hover` 等 CSS Hover transform 不被 inline style 永久覆盖。
- 文章内容的折叠线以下区块才加 reveal 标记；`.rich-content` 上保留 `data-motion-prepared` 防止重复，页面卸载时全部观测停止。

## 6. 性能与可访问性

- 客户端只加载一个 Motion 入口与站内脚本；Motion 15 作为依赖进入构建，文章评论区 Gitalk chunk 仅在文章配置完整且滚动到评论区时动态加载。
- 未使用循环装饰动画、粒子、重型滤镜或大缩放；只有搜索/AI 加载中的局部 shimmer（持续约 1.5s），减少动态效果时关闭。
- Header 的 `backdrop-filter` 在移动端降为 16px 且无强过渡；Hover transform 仅在 `(hover: hover) and (pointer: fine)` 生效。
- `prefers-reduced-motion` 下：无页面退出/进入动画、无 reveal 隐藏、无 pressed scale、无 shimmer、无移动菜单过渡；按钮与链接仍可用。
- 保持可点击区域、`aria-expanded`、`aria-current`、`aria-hidden`、Escape/Tab 行为；搜索面板关闭后延迟卸载期间设置 `pointer-events:none`。
- 页面内容仍在 HTML 中，JS 只增强显示；`motion-js` 仅控制 reveal 的初始隐藏，禁用 JS 时这些元素默认可见（`[hidden]` 菜单仍按原方式依赖 JS 控制）。

## 7. 验证（2026-12-29）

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

## 8. 已知限制

- 没有自定义转场方向（前进/后退共用同一 fade），以避免过度的空间位移；浏览器原生前进/后退由 ClientRouter 处理。
- 浏览器原生的跨文档 View Transition API 能力未用作视觉层；ClientRouter 的 View Transition 动画被显式关闭，由本系统控制跨页淡出/进入，因此旧版不支持 View Transitions 的浏览器行为一致。
- 文章正文的 reveal 只针对 hydration 时位于折叠线以下的直接子块；当前视口内区块不隐藏，因此首屏正文不会逐段淡入（这是为避免 hydration mismatch 与首屏隐藏的设计取舍）。
- 快速连续导航时，旧页面的 200ms 退出淡出可能被新导航覆盖，最终以 ClientRouter 的取消/重试结果为准；不会留下残留监听器。
- 管理员后台的页面切换沿用同一 fade；后台自身的 Tailwind 过渡未被替换。
