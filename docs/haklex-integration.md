# Haklex 编辑器与 AI Diff Review 集成

Lumiaki 使用已发布的 Haklex `0.76.1` + Lexical `0.54.x`，不重新实现编辑器、节点、Renderer 或 LiteXML 解析。集成模块位于 `src/modules/editor/`，与服务端 AI Core 分离：浏览器负责编辑器与 Agent 文档工具，Worker 负责模型代理和业务持久化。

## 1. 模块分层

| 层 | 文件 | 职责 |
| --- | --- | --- |
| 配置 | `schema/editor-config.ts` | 引入 Haklex CSS、空 Lexical 文档、语言/变体、provider type、类型守卫 |
| 适配器 | `adapters/haklex-editor-adapter.ts` | 组合 `composeEditor` 与宿主插件；导出 `BlogHaklexEditor` |
| 适配器 | `adapters/document-adapter.ts` | 服务端 `HaklexDocumentCodec`：LiteXML ↔ Lexical ↔ Markdown；Workerd DOMParser 适配 |
| 适配器 | `adapters/haklex-renderer-adapter.ts` | 重导出公开站共享的 Haklex `RichRenderer` 组合（`RichArticleContent`） |
| 服务 | `services/editor-document-service.ts` | `/api/posts` 草稿保存/发布/读取 |
| 服务 | `services/editor-ai-service.ts` | `/api/editor/ai/:operation` 结构化编辑请求 |
| 服务 | `services/editor-revision-service.ts` | 版本记录/差异展示数据（编辑器元数据） |
| 服务 | `src/server/services/post-page-conversion-service.ts` | 文章当前修订 → Studio 页面草稿：hero + richText；由 `POST /api/posts/:id/convert-to-page` 调用，不修改原文、不发布 |
| 组件 | `components/BlogEditor.tsx` | 编辑器组合、Agent store/provider/transport、工具栏、Studio 式 TAB 侧栏（文章/翻译/Pilot）、保存与发布 |
| 组件/服务 | `components/EditorMediaButton.tsx`、`EditorSlashMenu.tsx`、`services/editor-media-insert.ts` | 编辑器内共享全局媒体选择器（工具栏「媒体库」与 Slash Menu 条目），捕获光标后将所选素材插入为 Haklex 原生节点 |
| 组件 | `nodes/lumia-audio.tsx`、`nodes/lumia-audio-headless.ts`、`nodes/lumia-litexml.ts`、`services/browser-document-codec.ts` | 音频自定义节点（编辑器节点、Worker/headless 节点、LiteXML `<audio>` 与 Markdown 回退） |
| 组件 | `components/EditorSettingsPanel.tsx`、`EditorMediaButton.tsx` | 文章与翻译设置分组（由侧栏 TAB 切换显示）；封面/媒体字段使用共享 `MediaField`/`MediaPickerModal` |
| 组件 | `components/EditorAiDock.tsx`、`ai/article-ai-context.ts` | Pilot 侧栏面板（Studio 式 TAB 侧栏内的文章 AI 面板，复用后台 AI 工作区样式）、实时文章上下文与系统提示词、选区快捷指令与 Diff Review 摘要 |
| 组件 | `components/EditorAcceptanceSaver.tsx` | 人类接受 Diff 后、Haklex 物化完成时保存新修订 |
| 组件 | `components/ToolbarAiRewriteButton.tsx` | 选区 AI 改写按钮（真实 `AGENT_PIN_SELECTION_COMMAND`） |
| 组件 | `components/EditorAiContext.tsx`、`EditorToolbar.tsx`、`EditorPreview.tsx` | 共享上下文/版本信息/预览/保存发布 UI |

## 2. 编辑器组合（`BlogHaklexEditor`）

`BlogEditor.tsx` 使用 `BlogHaklexEditor`，并在 `children` 中挂载：

- **Surface plugins**：`SlashMenuPlugin`、`MentionMenuPlugin`、`BlockHandlePlugin`、`ImageEditModalPlugin`、`LiteXmlPastePlugin`、`FloatingToolbarPlugin`（传入 AI Rewrite 与内置 Ask AI 动作）、`FloatingLinkEditorPlugin`、`EmbedPlugin`、`TableRowColumnHandlesPlugin`、`TableCellResizerPlugin`。
- **Agent 插件**（当存在可用模型 provider 时）：`AgentPanelPlugin`、`AgentSelectionPinPlugin`、`AgentLoopBridge`（`useAgentLoop({ provider, store, messageEngine })`）。
- **实时文章上下文**：`BlogEditor` 创建 `ArticleMessagesEngine`（继承 `AgentMessagesEngine`），每次 `processWithEditor` 都从最新标题、保存状态/版本、元数据、正文与选区重建当前文章系统提示词；界面上的 Pilot 侧栏面板 `EditorAiDock` 只负责展示与交互，不直接访问 D1。
- **Kernel 插件**：`DiffReviewOverlayPlugin`、`EditorAcceptanceSaver`。
- 自定义节点：`AgentDiffEditNode`（Haklex 提供的 diff 节点）。

编辑器的初始值来自服务端 `lexicalState`；`EditorPreview` 使用公开站同一 `RichRenderer` 组合，预览和正式阅读一致（`CodeBlock`/`Mermaid` 使用同步 static renderer，`lang` 传给 Renderer，图片点击通过 `lumia:image-open` 事件由宿主处理）。

媒体集成：

- **统一入口**：`EditorMediaButton` 位于编辑器顶栏（ActiveEditorScope），`EditorSlashMenu` 在 Haklex 原生 Slash Menu 中追加可搜索的「媒体库」项；两者都先捕获当前选区，再打开共享 `MediaPickerModal`（`accept` 为图片/视频/音频/文档，支持多选、搜索/类型/分类筛选、拖放与批量上传、进度/取消/重试），不维护第二套上传 UI。
- **节点映射**（`services/editor-media-insert.ts`）：单张图片 → `ImageNode`（`altText` 取媒体 alt 或去扩展名文件名，`caption` 取描述，带库中宽高）；连续多张图片 → Haklex `GalleryNode`（`layout: grid`、`aspect: auto`、`fit: cover`，保留顺序）；视频 → Haklex `VideoNode`（库缩略图作为 `poster`）；音频 → `LumiaAudioNode`；文档 → Haklex `FileNode`。插入前恢复捕获的选区，确保落在原光标位置。
- **文章封面与设置**：`EditorSettingsPanel` 的封面及媒体字段使用共享 `MediaField`，可直接从媒体库选择或上传并写入同一媒体记录。
- **音频渲染**：`LumiaAudioNode` 由公开站 `RichArticleContent` 注册，渲染共享 `AudioPlayer`；`LumiaAudioHeadlessNode`/`lumia-litexml.ts`/`browser-document-codec.ts` 保证 LiteXML 往返与 Markdown 导出/导入兼容，编辑器预览与正式阅读一致。
- 图片/图库点击继续派发 `lumia:image-open` 事件，由宿主共享 `ImageLightbox` 打开；公开页面/首页模块的媒体区块使用 `MediaImage`/`MediaVideo`/`AudioPlayer`/`MediaGallery`，不再各自实现展示逻辑。
- 验证：`.tmp/verify-editor-media.mjs`（本地 dev + 系统 Chrome，22/22 项通过）覆盖媒体库按钮/Slash Menu 打开共享选择器、图片/图集/视频/音频/文件插入、保存草稿后 LiteXML/Markdown 持久化、封面选择，以及公开文章与编辑器预览渲染；全局媒体回归（`.tmp/verify-global-media.mjs`）另验证图片/视频/音频上传、灯箱、损坏图片占位与 Studio/Settings 集成。

## 3. Haklex Agent 数据流

```text
Floating toolbar "AI Rewrite" / "Ask AI" / Pilot 侧栏输入框或选区快捷指令
        │  (AgentSelectionPinPlugin pins selection to AgentStore；EditorAiDock 复用同一 AgentStore)
        ▼
BlogEditor.handleSend / runQuickPrompt / starter
        │  ArticleMessagesEngine 读取实时文章状态与选区并生成当前文章系统提示
        ▼
useAgentLoop_loop.run(message)
        │  createProvider -> transport = createProxyTransport({ endpoint: '/api/editor/ai/agent' })
        ▼
POST /api/editor/ai/agent  (X-CSRF-Token, OpenAI-style messages/tools/model)
        │  editorProxyBodySchema; model = "providerId::modelId"
        ▼
ProviderService.createGateway() -> ModelGateway -> OpenAICompatibleClient
        │  stream converted back to OpenAI SSE chunks
        ▼
Haklex agent loop receives text/tool-call deltas
        │  document tools are executed BY HAKLEX IN THE BROWSER
        ▼
AgentDiffEditNode + DiffReviewOverlayPlugin
        │  batch Pending -> Accept / Reject
        ▼
EditorAcceptanceSaver (accepted only, after materialization)
        │ onPersist(raw) -> BlogEditor.persistDraft(raw, 'ai')
        ▼
projectAgentDiffNodesToFactualState(raw) -> PUT /api/posts/:id
        │
        ▼
ContentService.savePostDraft -> new post_revisions row (DRAFT) -> current_revision_id 更新
```

关键保证：

- **浏览器不直连模型厂商**。`/api/editor/ai/agent` 校验登录/CSRF，解析模型引用，调用 `streamEditorCompletion`；API Key 只在 Worker env。
- **文档工具由 Haklex 浏览器端执行**（`insert_node`/`replace_node`/`delete_node`/`search_document`），不是服务端 Tool Registry。因此它们不会直接写 D1；编辑内容先成为 `agent-diff` 节点。
- `BlogEditor` 的 `persistDraft` 在手动保存和 AI 接受时都将 `projectAgentDiffNodesToFactualState(raw)` 的结果作为 `lexicalState` 发往服务端；服务端再次用 Haklex codec 校验/投影，绝不以未接受的 AI 预览节点作为正式文档。
- 保存队列用 `saveChainRef` 串行化，避免并发接受多个 diff 时覆盖；保存成功后更新版本号、状态和“已发布内容保持”的提示。

## 4. AI 接受/拒绝与版本语义

`EditorAcceptanceSaver` 监听 AgentStore 与编辑器更新：

1. 每当 review batch 的 entry 状态变为 `accepted`，记录 `batchId:entryId`，设置待保存标记。
2. 如果编辑器 JSON 中仍含与 accepted entries 对应的 `agent-diff` 节点，说明 Haklex 尚未把 diff 物化为事实节点 → 等待下一次编辑器更新。
3. 物化后取 `editor.getEditorState().toJSON()`，用 `projectAgentDiffNodesToFactualState` 得到事实态签名；与上次保存签名相同则跳过；否则调用 `onPersist(raw)`。
4. 保存成功才标记 dirty 清除；失败最多重试 2 次（1.5s、3s）。只接受不会改变版本号；拒绝的 batch 永不进入 accepted 集合，因此不触发保存。
5. `savePostDraft` 只调用 `PUT /api/posts/:id`，不会自动发布。

已实测（真实 Chrome）：

- 选中正文 → 点击 AI Rewrite → 本地测试上游返回一次 `replace_node` → Diff Review 出现 Reject/Accept → 点击 Accept → 版本 `v2 → v3`，正文变为第 1 次改写结果。
- 再次改写 → 点击 Reject → 版本保持 `v3`，正文仍是第 1 次改写结果。
- 页面错误/console error 为 0（补上 favicon 后）。

服务端版本语义仍为：`current_revision_id` 是最新管理员修订（可含草稿），`published_revision_id` 是公开唯一可读修订。已发布文章保存草稿修订不会改变公开内容。

## 5. 服务端结构化编辑（`/api/editor/ai/:operation`）

`rewrite`、`continue`、`summarize`、`expand` 四个端点：

- 请求（严格/受校验字段）：`litexml`（必需）、`instruction?`、`tone?`、`selection?`、`providerId?`、`modelId?`。
- `EditorAiTransformer` 先规范化 LiteXML，组装操作指令，调用 Model Gateway（文本模型，不是浏览器 provider），从响应提取 `<doc>`/归一化；服务端再次通过 `HaklexDocumentCodec` 验证 LiteXML 并返回规范化结果 + `warnings` + `usage`。
- 返回 `{ operation, litexml, blockId?, warnings, usage, providerId, modelId }`；失败映射为 AppError/AiCoreError。
- 这些端点不会修改文档；调用方（如结构化编辑 UI）必须把建议放入 Diff Review/审阅 UI 后再手动应用，不能直接保存模型输出。
- 该路径与上面浏览器 Agent 的主要区别：它不运行 pi-agent-core 工具循环，不涉及 D1 run/tool call；它是一次受 Schema 约束的模型补全。两者都经过 Model Gateway、Provider Secret 解析与审计。

## 6. LiteXML 与 Markdown 编解码（`document-adapter.ts`）

`HaklexDocumentCodec` 实现 `DocumentCodecPort`：

- `litexmlToLexical(litexml)`：`normalizeLiteXml` 去除 code fence，接受 `<doc>` / `<root>` / 根块片段，再交给 `deserializeFromXml(..., createDefaultRegistry())`。
- `lexicalToLitexml(state)`：`serializeToXml`。
- `lexicalToMarkdown(state)`：用 `@lexical/headless` 的 `createHeadlessEditor` + `@haklex/rich-headless` 的 `allHeadlessNodes`/$toMarkdown。
- `validateLitexml`：解析后必须是非空 root children，否则 `DocumentCodecError`。
- `normalizeLiteXml` 只做 wrapper/fence 归一化，**不实现第二套 XML 解析器**；真正解析/校验在 Haklex。

用途：`POST/PUT /api/posts`、`POST/PUT /api/pages`、`/api/ai/generate/*`、编辑器 AI 服务、页面 richText schema→Lexical 渲染、文章生成器的 LiteXML 验证。

### Workerd `DOMParser` 适配（必须保留）

`@haklex/rich-litexml` 的 `package.json` exports 在 Worker 打包时选择 `browser.mjs`；该入口注册 `(html) => new DOMParser().parseFromString(html, 'text/html')`，而 Workerd 没有全局 `DOMParser`。结果：开发/E2E 创建文章返回 `Invalid LiteXML: DOMParser is not defined`。

修复在 `document-adapter.ts` 顶部：

- 仅在 `globalThis.DOMParser` 不存在时，把 `linkedom/worker` 的 `DOMParser` 安装到全局；浏览器保持原生实现。
- `linkedom` 直接声明为依赖（`^0.18.15`，lockfile 已同步，原为传递依赖）。
- Haklex 包本身未修改；没有复制或重写其 parser。

证据：修复后 `npm run db:migrate:local` + 本地 E2E 的 posts/pages/生成器/编辑代理全部通过；`npm run build` 与 `npm run typecheck` 通过。

## 7. 预览与公开渲染

- `/admin/posts/:id/edit` 用 `BlogEditor`；顶栏已移除旧的编辑器品牌标题；右侧 320px 侧边栏按 Studio 属性面板的固定顶部分段 TAB 版式分为「文章 / 翻译 / Pilot」（30px 标签、5px 圆角、中性填充激活态、hairline 分区），可收起/展开（`lumia-editor-rail` 记住展开偏好，`lumia-editor-rail-tab` 在 `sessionStorage` 记住 TAB）；标题区已移除，正文画布无外边距/卡片边框并铺满顶栏与侧栏之间的工作区；当前文章标题在 64px Studio 风格顶栏内直接编辑，标题下方仅保留点状发布状态、未发布修改提示与保存错误（界面不再常驻显示版本号，版本仅用于内部保存/AI 上下文）。「文章」TAB 承载摘要/归档/封面/展示，「翻译」TAB 承载语言版本与翻译设置：头部显示已关联数量，同译文组文章可点击，未关联当前组的其他语言文章列在「其他语言文章」中（最多读取最近 200 条，最多 220px 滚动）并可直接打开；独立（单成员组）且语言未占用时可点击「关联」并入当前翻译组；有未保存修改时切换/关联被阻止并提示先保存。「文章」设置底部的「转为页面」按钮先保存当前修订，再调用 `POST /api/posts/:id/convert-to-page` 生成 Studio 页面草稿（标题/摘要/安全封面 → hero，正文 LiteXML → richText 模块），独立编辑页跳转 `/admin/studio?page=…`，Studio 文章浮层通过回调无刷新载入新页面；原文章保留，转换不发布新页面。该入口只对可进入 Studio 的 admin 显示。
- 文章编辑助手更名为 **Pilot**，入口只保留侧栏 Pilot TAB；编辑器格式工具栏的 Pilot 按钮已移除（仅剩 Haklex 格式工具与媒体库入口）。选区浮动工具栏的 AI Rewrite / Ask AI 与快捷指令/发送会自动展开侧栏并切到 Pilot TAB。Pilot 面板 `EditorAiDock` 以全高 flex 布局填充侧栏（上下文头部 / 可滚动消息流 / 底部输入区），不再有覆盖画布的 420px 卡片、圆角阴影、独立关闭按钮或工具条；上下文头部左侧直接显示实时文章标题（12px、500、单行省略），右侧为 24px 新建对话图标按钮，下方保留状态/未保存提示/字数与分类标签（不显示版本号），已移除「当前文章」范围标签。空状态不再渲染标题与说明段落，只保留随「正文为空 / 有正文 / 有选区」变化的 hairline 快捷指令行；选区 chip、模型选择、执行轨迹、错误重试与 Diff Review 接受/拒绝卡片都留在同一面板内。思考块默认折叠（摘要保留运行状态与步骤数），展开后正文限制高度并内部滚动，保持文档流，不遮挡输入区或后续消息。底部输入栏与 Studio Pilot 共用 `.ai-composer*` 规则，移除编辑器遗留的 `/` 装饰与尺寸覆盖（选区 chip 也复用共享 `.ai-pending-*` 样式）。无可用模型时显示 Provider 配置入口。待审核修改未处理完时禁止新建对话，避免丢失 Diff Review 状态；Studio 的文章 overlay 中侧栏位于 Studio 壳层内，不再有高于壳层的浮层。Haklex 浏览器执行器单次硬编码 20 回合，`BlogEditor.runAgent` 在其以工具组结束（命中回合上限）时，基于同一消息历史自动续跑最多两段；该续跑只使用公开的 `useAgentLoop.run()` API，不修改依赖，且仍通过 Diff Review 接受后才写库。
- `/preview/posts/:id` 和 `/preview/pages/:id` 读取最新修订并用 `EditorPreview`/页面 renderer 渲染；预览同样通过认证（草稿不可匿名访问）。
- 公开文章 `/posts/:slug` 只读 `published_revision_id` 的 Lexical JSON，经 `RichArticleContent`（Haklex `RichRenderer` + 真实 CodeBlock/Mermaid static renderers）SSR；图片/图库点击通过 `lumia:image-open` 由宿主打开共享 `ImageLightbox`，自定义 `LumiaAudioNode` 渲染 `AudioPlayer`。
- 页面 `richText` 区块在服务端把 LiteXML 经 codec 转成 Lexical，再交给 `PageSchemaRenderer`/共享 Haklex renderer；浏览器不解析模型 XML，也不使用 `dangerouslySetInnerHTML` 渲染模型文本。页面与首页模块的 `mediaGallery`/`mediaShowcase`、hero 与布局背景图统一使用 `src/components/media/` 的公开展示组件。

## 8. 测试与验证

- `tests/document-context.test.ts`：LiteXML→Lexical→Markdown 往返能力（含 `audio` 节点）、Schema 验证（含 `mediaGallery`/`mediaShowcase` 与 `backgroundImage`）、页面 schema 渲染模型、上下文裁剪。
- `tests/media-service.test.ts`：媒体上传 MIME/扩展名归一、内容签名校验（拒绝伪装 PNG/视频/音频与缩略图）、SVG 净化、去重、替换保持 ID/URL、引用保护删除（`MEDIA_IN_USE`）与引用扫描。
- `tests/ai-core.test.ts`：脚本化模型 transport 驱动真实 pi-agent-core；审批/重放/Abort/权限/插件。
- `scripts/e2e-local.mjs`：
  - `Haklex AI Agent proxy streams a replace_node tool call and final turn`
  - `editor AI endpoints rewrite/continue/summarize/expand return validated LiteXML suggestions`
  - 文章/页面草稿修订与发布隔离
- Chrome/Playwright-core 实测（`.tmp/ui-rewrite.mjs`、`ui-chat.mjs` 等为 ignored 的本地验证脚本）：编辑器加载、手动保存、选区 AI Rewrite 的 Accept/Reject 版本语义、聊天工具调用和审批卡片。

## 9. 已知限制

- 浏览器 Agent 的文档工具与模型调用不写入 `agent_runs`/`agent_tool_calls`（那是服务端 pi Runtime 的表）；只写模型调用审计。若需要完整浏览器 Agent 运行审计，需要新增专用事件上报/运行表设计。
- `EditorAcceptanceSaver` 只处理“接受”后的保存；手动编辑仍需用户点击保存草稿（有意设计，避免意外写入）。
- 未实现基于 `ToolViewDescriptor` 的通用插件卡片渲染；对话中的页面 Schema 生成 UI 与工具状态文本是两套现有展示。
- 没有富文本协同编辑/多人并发冲突合并；保存队列只在单个浏览器会话内串行，服务端版本以最新 draft revision 为准。
- 未在真实第三方模型上验证 Haklex 工具调用表现；E2E 的模型输出明确来自本地测试替身。
