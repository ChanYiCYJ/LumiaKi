const TOOL_LABELS: Record<string, string> = {
  insert_node: '插入内容',
  replace_node: '修改段落',
  delete_node: '删除内容',
  search_document: '检索正文',
  search_posts: '检索文章',
  get_post: '读取文章',
  create_post: '创建文章草稿',
  update_post: '修改文章',
  generate_article: '撰写文章',
  import_markdown_draft: '导入 Markdown 草稿',
  publish_post: '发布文章',
  delete_post: '删除文章',
  batch_posts: '批量处理文章',
  list_pages: '列出页面',
  get_page: '读取页面',
  get_current_page: '读取当前页面',
  create_page: '创建页面草稿',
  update_current_page: '修改当前页面',
  publish_current_page: '发布当前页面',
  get_page_schema: '读取页面结构',
  generate_page: '生成页面',
  update_page_schema: '修改页面',
  preview_page: '预览页面',
  publish_page: '发布页面',
  delete_page: '删除页面',
  search_media: '检索媒体',
  get_media_info: '读取媒体',
  update_media_metadata: '修改媒体信息',
  delete_media: '删除媒体',
  get_site_config: '读取站点配置',
  update_site_config: '修改站点配置',
  list_plugins: '检查插件',
  get_plugin_info: '读取插件',
  enable_plugin: '启用插件',
  disable_plugin: '停用插件',
  register_declarative_plugin: '注册声明式插件',
  list_providers: '读取模型 Provider',
  save_provider: '保存模型 Provider',
  toggle_provider: '启停模型 Provider',
  web_search: '搜索网页',
  seo_audit: '分析 SEO',
  get_blog_overview: '统计博客数据',
  list_taxonomy: '读取分类与标签',
  create_category: '创建分类',
  create_tag: '创建标签',
  update_category: '修改分类',
  update_tag: '修改标签',
  delete_category: '删除分类',
  delete_tag: '删除标签',
};

export function toolDisplayName(toolName: string): string {
  return TOOL_LABELS[toolName] ?? '处理请求';
}

export function toolRunningLabel(toolName: string): string {
  return `正在${toolDisplayName(toolName)}`;
}

export function formatRelativeTime(iso: string, now = Date.now()): string {
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return '';
  const diff = Math.max(now - time, 0);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return '刚刚';
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 2 * day) return '昨天';
  if (diff < 7 * day) return `${Math.floor(diff / day)} 天前`;
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' }).format(
    new Date(time),
  );
}

export function formatAbsoluteTime(iso: string): string {
  const time = new Date(iso);
  if (Number.isNaN(time.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(time);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
