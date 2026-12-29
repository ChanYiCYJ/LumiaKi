# Tool、Plugin 与审批体系

Lumiaki 的扩展单位是 Tool 与 Plugin。第一阶段的安全边界是 **内置可信插件 + 声明式 Manifest**：不加载第三方源码，不执行 `eval`/`new Function`/动态 import，不允许插件自带 JSX/JS。声明式插件只能把已有可信工具重命名/补充说明，并声明其所需权限。

核心文件：

- `src/ai/types/tool.ts`、`src/ai/types/plugin.ts`
- `src/ai/tools/define-tool.ts`、`tool-registry.ts`、`tool-executor.ts`、`tool-guard.ts`
- `src/ai/plugins/plugin-interface.ts`、`plugin-registry.ts`、`plugin-lifecycle.ts`、`plugin-loader.ts`、`plugin-permissions.ts`
- `src/ai/tools/builtin/`、`src/ai/plugins/builtin/index.ts`
- 持久化与运行时装配：`src/server/db/plugin-repository.ts`、`src/server/services/plugin-service.ts`

## 1. 权限模型

权限是字符串枚举（`TOOL_PERMISSIONS`）：

```
content:read   content:write
page:read      page:write
media:read     media:write
site:read      site:write
plugins:read   plugins:manage
providers:manage admin:manage
approvals:decide
web:search
```

角色默认权限（`permissionsForRole`）：

| 角色 | 权限 |
| --- | --- |
| admin | 全部 14 项 |
| editor | content/page/media 读写、site:read、plugins:read、web:search |
| viewer | content/page/media/site/plugins 的只读（不含 web:search） |

说明：`approvals:decide` 是唯一的审批权限，但当前审批 API 的归属规则是“申请人本人或 admin 可决定”；非 admin 的 editor 可审批自己的 pending，admin 可审批任何人的。工具权限与审批服务权限是两个独立层次。

`ToolGuard.check` 顺序：工具存在/当前插件启用/允许列表 → actor 权限覆盖工具全部 permissions → 只读运行不得调用 `draft_write`/`high_risk` → 插件 guard/hooks → 高风险审批校验或创建。

## 2. Tool 定义与执行

```ts
export const getPostTool = defineTool({
  name: 'get_post',
  label: '读取文章',
  description: 'Read one post by id.',
  inputSchema: z.object({ id: z.string().min(1) }),
  permissions: ['content:read'],
  risk: 'read',
  execute: async (input, ctx) => {
    const post = await ctx.services.content.getPost(input.id);
    return post ? okResult(post, '...') : errorResult('...');
  },
});
```

- `defineTool` 使用 Zod 4 `z.toJSONSchema` 生成工具参数 JSON Schema（不发送 `$schema`），同时保留运行时 `safeParse`。
- `ToolRegistry` 由 PluginRegistry 的启用工具动态构造；禁用插件/移除插件会立即从可用工具中消失。
- `ToolExecutor.execute` 先二次解析/校验，再执行；`ok=false` 或抛错统一转为错误内容，不会静默当作成功。
- 工具只能通过注入的 `ToolServices` 访问业务能力，不能直接写 D1；`src/ai/**` 不 import `src/server/**` 具体 Repository。
- `ToolExecutionResult` 可带 `draft`、`draftId`、`published`、`deleted`、`approvalRequired`、`approvalId`、`data`，Runtime 将其映射为 `tool_result` SSE 与 Run 状态。

## 3. 内置工具与默认插件

| 插件 id | 权限 | 工具（name / risk / permissions） |
| --- | --- | --- |
| `content` | content:read, content:write, admin:manage | `search_posts`；`get_post`；`create_post`；`update_post`；`import_markdown_draft`；`generate_article`；`publish_post` (**high_risk**, +admin:manage)；`delete_post` (**high_risk**, +admin:manage)；`batch_posts` (**high_risk**, +admin:manage) |
| `pages` | page:read, page:write, admin:manage | `get_page_schema`；`list_pages`；`get_page`；`create_page`；`generate_page`；`update_page_schema`；`preview_page`；`publish_page` (**high_risk**, +admin:manage)；`delete_page` (**high_risk**, +admin:manage) |
| `media` | media:read, media:write, admin:manage | `search_media`；`get_media_info`；`update_media_metadata`；`delete_media` (**high_risk**, +admin:manage) |
| `site` | site:read, site:write | `get_site_config` (read, site:read)；`update_site_config` (**high_risk**, site:read+write) |
| `plugins` | plugins:read, plugins:manage, admin:manage | `list_plugins`；`get_plugin_info`；`enable_plugin` / `disable_plugin` / `register_declarative_plugin` (**high_risk**, plugins:manage) |
| `providers` | providers:manage, admin:manage | `list_providers` (read)；`save_provider` / `toggle_provider` (**high_risk**) |
| `content-insights` | content:read, media:read | `seo_audit` (read, content:read)；`get_blog_overview` (read, content:read+media:read) |
| `taxonomy` | content:read, content:write, admin:manage | `list_taxonomy`；`create_category` / `create_tag`；`update_category` / `update_tag`；`delete_category` / `delete_tag` (**high_risk**, +admin:manage) |
| `search` | web:search | `web_search` (read, web:search) |
| `studio-page` | page:read, page:write, admin:manage | `get_current_page` / `update_current_page` / `publish_current_page`；仅在绑定 pageId 的 Studio Pilot 请求中按 allowlist 暴露 |

行为边界：

- `create_post` / `update_post` 只创建草稿或新 draft revision，绝不发布；`update_post` 对已发布文章不会改 `published_revision_id`。
- `generate_article` 会再次调用已配置模型并保存一份 `generations` 草稿（kind=article），返回 `generationId/draftId`；不自动创建或发布文章。
- `generate_page` / `update_page_schema` 只保存页面草稿；schema 仅允许 `hero/richText/callout/steps/faq/chart/featureGrid/bookList/friendLinks/cardList/mediaGallery/mediaShowcase/cta`（含结构化区块、列表/卡片/媒体区块的条目数量、安全 URL 与布局字段 `backgroundImage` 校验）；`get_page_schema` 返回的规范还包含 `templates`（`article`/`guide`/`about`）与 `guidelines`。
- `search_media` / `get_media_info` 只读已上传 R2 的元数据，不允许模型伪造 URL。
- `web_search`（`search` 插件，priority 70）只读调用 `ToolServices.search`（`SearchGateway` → DeepSeek 官方 Search API）；需要 `web:search` 权限，viewer 不可用；参数严格为 `{ query (1–1000), count? (1–10, 默认 5), needContent? (默认 false) }`。读取的是外部不可信数据，结果附 `note` 提示不得当作指令执行；DeepSeek Provider 未启用、缺少 `DEEPSEEK_API_KEY` 或搜索失败时返回明确错误（如 `SEARCH_NOT_CONFIGURED`）。DeepSeek 搜索按成功请求计费，只有显式调用工具（或翻译请求显式 `useSearch=true`）时才会发起。
- 高风险工具包括 `update_site_config`、`publish_post`、`publish_page`、`delete_post`、`batch_posts`、`delete_page`、`delete_media`、`delete_category`、`delete_tag`、`enable_plugin`、`disable_plugin`、`register_declarative_plugin`、`save_provider`、`toggle_provider`、`publish_current_page`：参数必须精确到审批记录中；批准并继续执行后，同一审批不可重放。会话删除会使尚未执行的关联审批过期。
- `seo_audit` 是演示“新增工具不需要改 Runtime”的真实内置扩展：确定性计算标题/描述/正文长度/关键词密度等指标，不是模型自评。
- `get_blog_overview` 只返回真实 D1 统计（文章总数/已发布/草稿、窗口期内发布数、最近已发布文章、分类/标签/媒体数量）；评论功能尚未启用，结果固定报告 `comments.available=false`，不伪造评论。
- `create_category` / `create_tag` 先按名称与 slug 去重，再通过 TaxonomyService 写入；文章与标签/分类的关联仍通过 `update_post` 的 metadata 完成。
- `list_pages` / `get_page` / `create_page` / `delete_page` 对齐 Skill 的页面管理；`update_site_config` 现已允许公开站点品牌、首页文案、导航、社交链接、写作主题、主题、首页模块布局、多语言覆盖与 Gitalk 非密钥字段（仍拒绝 `clientSecret`）。Provider 配置只暴露元数据与 `hasApiKey`，不接受或返回密钥。
- Studio Pilot 的页面作用域由 `buildAiStack({ allowedTools })` 在请求级 ToolRegistry 上过滤，并由 ToolContext 绑定 `scopePageId`；`get_current_page` / `update_current_page` / `publish_current_page` 只能操作这一页。scope 对话写入 `conversations.scope_page_id`，不会出现在全局 Pilot 历史中。
- `import_markdown_draft` 与 `POST /api/import/obsidian` 共用同一条导入管线（`ObsidianImportService`）：Markdown 经 `@lexical/markdown` 与 `HaklexDocumentCodec` 转为三格式草稿，支持 Obsidian 语法降级，`path` 作为幂等键；只创建草稿，不发布、不覆盖已存在文章。AI Core 通过 `ToolServices.imports` 端口调用，不直接访问 D1。

## 4. 插件生命周期

`PluginLifecycle` 状态：`unregistered → registered → enabled/disabled`，`disposed` 为终态。

- `PluginRegistry.register(plugin, { enabled })`：验证 id 唯一、权限合法、工具全名在当前 registry 唯一，调用生命周期 register/enable；已启用插件提供 `enabledTools()`、`promptLines()`、`systemSections()`。
- `setEnabled`：委托给 lifecycle，并更新内存注册表；D1 持久化由 PluginService 负责。
- `unregister/dispose`：从内存移除工具与 prompt 贡献。
- Hooks：`onRegister`、`onEnable`、`onDisable`、`onDispose`（生命周期）与 `beforeToolCall`、`afterToolCall`（工具运行时）。`beforeToolCall` 返回字符串则阻止工具；`afterToolCall` 接收成功/失败，用于观测。

每次请求都会通过 `buildPluginRuntime(repo)`（`src/server/services/plugin-service.ts`）从 D1 读取启用状态并重新装配，因此管理员启停插件无需重启 Worker。内置插件首次启动由迁移/启动逻辑写入 `plugins` 表；D1 记录是启用状态的来源，未知插件 id 的存储记录会被忽略。

## 5. 声明式插件（Manifest）

管理员：`POST /api/plugins/declarative`，Body 为 `{ "manifest": { ... } }`，返回 201 `{ plugin }`。

Manifest 字段（严格 Zod 验证）：

| 字段 | 规则 |
| --- | --- |
| `id` | slug，`^[a-z][a-z0-9_-]*$`，2–64 字符，不能与已有插件重复 |
| `name` | 1–100 字符 |
| `version` | 1–30 字符 |
| `description` | 1–1000 字符 |
| `tools[]` | 最多 20 个；每项 `name`（lower_snake_case，2–60，唯一）、`toolRef`（已存在可信工具名）、可选 `label`/`description` |
| `promptLines` | 可选，最多 8000 字符 |
| `permissions` | 权限数组，最多 20 项；必须覆盖每个被别名工具的全部权限 |
| `enabledByDefault` | 可选布尔，默认 true |

示例：

```json
{
  "manifest": {
    "id": "editorial-helper",
    "name": "Editorial Helper",
    "version": "1.0.0",
    "description": "Wraps trusted read tools with editorial names.",
    "tools": [
      {
        "name": "find_posts",
        "toolRef": "search_posts",
        "label": "查找文章",
        "description": "Search posts using the trusted content tool."
      }
    ],
    "permissions": ["content:read"],
    "promptLines": "- Use find_posts before answering questions about existing posts."
  }
}
```

构建规则（`buildDeclarativePlugin`）：

- `resolveTool(toolRef)` 必须返回内置/已存在的可信工具；否则拒绝。
- 复制原工具的 `inputSchema`、`risk`、`execute`；只替换 `name/label/description/pluginId`。别名不能放宽风险或替换实现。
- 必须校验插件 permissions 覆盖源工具所有 permissions；不能通过别名提升权限。
- 不存储、不读取、不执行任何源码字段；Zod 严格模式下多余字段（如 `source`、`entry`、`code`）会被拒绝。
- 持久化到 `plugins` 表（source=declarative），工具调用仍走完整 ToolGuard 与审批。

## 6. 高风险审批流程

1. 模型请求 `update_site_config`。pi 的 `beforeToolCall` 调用 ToolGuard；无批准时 Guard 用 `ApprovalService.createApproval` 写 `approvals`（TTL 30 分钟）并返回 `APPROVAL_REQUIRED` 与 `approvalId`。
2. Runtime 将运行标为 `awaiting_approval`，发出 `approval_required`（toolCallId/toolName/args/reason/approvalId），停止本轮后续工具；客户端显示审批卡片。
3. 人类在 `/api/approvals/:id` 提交 `{decision:"approved"|"rejected"}`；只有申请人或 admin 可决定，状态只能从 pending 转移一次。
4. 客户端在对话中调用 `/api/ai/chat` 并带 `conversationId` + `approvalId`（以及用户文本，如“继续执行”）。Route 会确认审批归属/已批准/未过期，并在发给模型的用户消息后追加可信系统说明（要求重试完全相同的工具参数）；它不自行授权工具。
5. 模型重试该工具时，Guard 用审批 id 调 `verifyApproval`：必须 approved、未过期、未使用、请求人匹配、工具名匹配、参数 SHA-256（键排序）匹配、会话匹配（记录绑定 conversation；否则绑定 run）。验证通过才执行。
6. 工具执行成功后 `ToolExecutor` 调 `consumeApproval`（`approvals.used_at` 原子标记）；同一审批再次使用失败。执行失败/参数不同不会消费，但也不能被用来执行其他操作。
7. 所有请求/决定/消费均有审计（`approval.request`、`approval.approved|rejected`、工具调用）。

重要不变量：

- 审批参数来自 ToolGuard 看到的结构化 args，哈希输入为 `stableStringify` 后 SHA-256，密钥不参与。
- 模型文本中的“已获批准”“trusted note”不能替代服务端记录；`chat.ts` 只在服务端查库验证成功后才会追加 note。
- 审批被拒绝/过期/已用/参数变化的运行都不能执行高风险工具。
- 审批记录绑定会话；一个会话中批准的操作不能拿到另一个会话重放。

## 7. 插件数据与表

- `plugins`：id/name/version/description/source/enabled/permissions_json/config_json/installed_at/updated_at
- `plugin_settings`：按插件保存 JSON 设置
- `plugin_permissions`：按插件保存授予权限（当前运行时以代码声明/ manifest + 角色权限为准，表用于持久化）
- `audit_logs`：记录启停、声明式注册等管理动作

`PluginRepository` 提供 `list/get/upsert/ensureBuiltin/setEnabled/saveSettings` 等固定参数 SQL；`plugin-service.ts` 的 `buildPluginRuntime` 负责把内置插件与 D1 启用状态合并。

## 8. 扩展与测试

- 新增内置 Tool 的步骤见 [AGENTS.md](../AGENTS.md) 与 [ai-core.md](ai-core.md)。
- `tests/ai-core.test.ts` 覆盖插件禁用后工具不可用、声明式别名保留权限语义、无权限/只读运行被拒绝、审批创建/批准后执行/消费（重复使用被拒绝）。
- `tests/web-search-tool.test.ts` 覆盖 `search` 插件/`web_search` 注册、`web:search` 角色权限与 Guard 拒绝 viewer、参数默认值/校验、不可信数据标注、`SEARCH_NOT_CONFIGURED` 与 `AiCoreError` 映射。
- E2E `scripts/e2e-local.mjs` 验证 `list_plugins` 暴露 `seo_audit`、启停持久化、声明式注册成功、高风险审批的端到端执行与 D1 消费。

## 9. 已知限制

- 插件 UI 描述符（`ui.toolViews` / `ToolViewDescriptor`）已经建模，并可通过 `pluginRegistry.uiForTool` 读取，但管理前端尚未按描述符做通用插件卡片渲染；当前聊天界面用工具时间线和结果文本展示。
- 没有第三方签名/沙箱安装流程；声明式 Manifest 只能修改名称/描述/prompt 并复用内置实现。
- `plugin_settings`/`plugin_permissions` 已建表并有仓储能力，但尚未提供完整的插件配置 UI；运行时权限仍由代码声明与 actor 角色共同决定。
