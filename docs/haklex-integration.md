# Haklex 编辑器与 AI Diff Review 集成

Lumia 使用已发布的 Haklex `0.76.1` + Lexical `0.54.x`，不重新实现编辑器、节点、Renderer 或 LiteXML 解析。集成模块位于 `src/modules/editor/`，与服务端 AI Core 分离：浏览器负责编辑器与 Agent 文档工具，Worker 负责模型代理和业务持久化。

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
| 组件 | `components/BlogEditor.tsx` | 编辑器组合、Agent store/provider/transport、工具栏、侧栏、保存与发布 |
| 组件 | `components/EditorAcceptanceSaver.tsx` | 人类接受 Diff 后、Haklex 物化完成时保存新修订 |
| 组件 | `components/ToolbarAiRewriteButton.tsx` | 选区 AI 改写按钮（真实 `AGENT_PIN_SELECTION_COMMAND`） |
| 组件 | `components/EditorAiContext.tsx`、`EditorSidebar.tsx`、`EditorToolbar.tsx`、`EditorPreview.tsx` | 共享上下文/版本信息/预览/保存发布 UI |

## 2. 编辑器组合（`BlogHaklexEditor`）

`BlogEditor.tsx` 使用 `BlogHaklexEditor`，并在 `children` 中挂载：

- **Surface plugins**：`SlashMenuPlugin`、`MentionMenuPlugin`、`BlockHandlePlugin`、`ImageEditModalPlugin`、`LiteXmlPastePlugin`、`FloatingToolbarPlugin`（传入 AI Rewrite 与内置 Ask AI 动作）、`FloatingLinkEditorPlugin`、`EmbedPlugin`、`TableRowColumnHandlesPlugin`、`TableCellResizerPlugin`。
- **Agent 插件**（当存在可用模型 provider 时）：`AgentPanelPlugin`、`AgentSelectionPinPlugin`、`AgentLoopBridge`（`useAgentLoop({ provider, store })`）。
- **Kernel 插件**：`DiffReviewOverlayPlugin`、`EditorAcceptanceSaver`。
- 自定义节点：`AgentDiffEditNode`（Haklex 提供的 diff 节点）。

编辑器的初始值来自服务端 `lexicalState`；`EditorPreview` 使用公开站同一 `RichRenderer` 组合，预览和正式阅读一致（`CodeBlock`/`Mermaid` 使用同步 static renderer，`lang` 传给 Renderer，图片点击通过 `lumia:image-open` 事件由宿主处理）。

媒体上传：编辑器的 `fileUpload`/`imageUpload` 都走 `POST /api/media`（multipart，带 CSRF），返回 R2 内容 URL 后由 Haklex 图片/文件节点使用。

## 3. Haklex Agent 数据流

```text
Floating toolbar "AI Rewrite" / "Ask AI"
        │  (AgentSelectionPinPlugin pins selection to AgentStore)
        ▼
BlogEditor.handleSend / runQuickPrompt
        │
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

- `/admin/posts/:id/edit` 用 `BlogEditor`；版本/状态显示在 `EditorSidebar` 底部。
- `/preview/posts/:id` 和 `/preview/pages/:id` 读取最新修订并用 `EditorPreview`/页面 renderer 渲染；预览同样通过认证（草稿不可匿名访问）。
- 公开文章 `/posts/:slug` 只读 `published_revision_id` 的 Lexical JSON，经 `RichArticleContent`（Haklex `RichRenderer` + 真实 CodeBlock/Mermaid static renderers）SSR。
- 页面 `richText` 区块在服务端把 LiteXML 经 codec 转成 Lexical，再交给 `PageSchemaRenderer`/共享 Haklex renderer；浏览器不解析模型 XML，也不使用 `dangerouslySetInnerHTML` 渲染模型文本。

## 8. 测试与验证

- `tests/document-context.test.ts`：LiteXML→Lexical→Markdown 往返能力、Schema 验证、页面 schema 渲染模型、上下文裁剪。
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
