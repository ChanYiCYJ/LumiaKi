# Changelog

All notable changes to Lumia Blog are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-12-29

### Added

- 首次公开发布 Lumia Blog：基于 Astro 7 SSR、React 19、TypeScript 与 Cloudflare Worker 的 AI-Native 个人博客平台，D1/KV/R2 均通过单 Worker 访问。
- 公开站点能力：首页、文章、归档、分类、标签、搜索、关于、RSS、sitemap、可选 Gitalk 评论与全站动效系统。
- Haklex 富文本编辑与渲染：RichEditor、Slash Menu、Block Handle、图片/表格/Embed、LiteXML 粘贴，以及 AI Rewrite 的 Diff Review；接受 AI 修改后生成新的不可变修订版本。
- 服务端 AI Core：pi-agent-core Agent Runtime、Model Gateway、统一 SSE 事件协议、工具注册/权限守卫、预算与中止、高风险操作审批、会话与执行轨迹持久化。
- 管理后台：统一 AI 工作台、文章/页面/分类/标签/媒体管理、Provider 与插件管理、生成草稿管理、审批中心和站点设置。
- Cloudflare 一键部署按钮（README）与通用 `wrangler.jsonc`；部署脚本自动构建、应用 D1 迁移并发布 Worker。
- 语义化版本管理：`package.json` 为版本唯一来源，`CHANGELOG.md` 记录变更，`npm run release` 自动提升版本、提交并打标签，GitHub Actions 校验标签并创建 GitHub Release。
- 版本可观测性：`/api/version`、`X-Lumia-Version` 响应头、公开页脚与后台顶栏的版本入口。
