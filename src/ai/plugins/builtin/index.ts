import { z } from 'zod';
import type { AgentPlugin } from '../../types/plugin';
import {
  createContentTools,
  createInsightsTools,
  createMediaTools,
  createPageTools,
  createPluginTools,
  createSiteTools,
  createTaxonomyTools,
} from '../../tools/builtin';

const contentPlugin: AgentPlugin = {
  id: 'content',
  name: 'Content',
  version: '1.0.0',
  description:
    'Search, read, create, update, publish and delete blog posts. High-risk publish/delete actions require human approval.',
  priority: 10,
  builtin: true,
  permissions: ['content:read', 'content:write'],
  settingsSchema: z.object({
    defaultStatus: z.literal('draft').default('draft'),
  }),
  tools: createContentTools(),
  promptLines: () =>
    [
      '- Use search_posts/get_post before update_post and never invent a post id.',
      '- create_post and update_post accept LiteXML, not Markdown. Rich text tooling validates the XML before saving.',
      '- update_post on a published post creates a draft revision; it does not change the live post.',
      '- generate_article uses the configured model and saves a generation draft with an id; it does not publish.',
      '- publish_post and delete_post are high-risk: they must go through the human approval flow and never report success before a tool result confirms it.',
    ].join('\n'),
  systemSection: () => ({
    id: 'content-workflow',
    title: 'Content Workflow',
    priority: 60,
    content:
      'A blog post is stored as Lexical JSON with LiteXML as the editing exchange format and Markdown as an export. Drafts are reversible; human publishing is a separate action.',
  }),
};

const pagesPlugin: AgentPlugin = {
  id: 'pages',
  name: 'Pages',
  version: '1.0.0',
  description: 'Schema-driven page generation and draft page editing.',
  priority: 20,
  builtin: true,
  permissions: ['page:read', 'page:write'],
  tools: createPageTools(),
  promptLines: () =>
    [
      '- Call get_page_schema before generating or updating a page. Only hero/richText/featureGrid/cta sections are allowed.',
      '- publish_page is high-risk and requires explicit human approval; never claim it succeeded without a confirming tool result.',
    ].join('\n'),
};

const mediaPlugin: AgentPlugin = {
  id: 'media',
  name: 'Media',
  version: '1.0.0',
  description: 'Search uploaded images/files and read media metadata.',
  priority: 30,
  builtin: true,
  permissions: ['media:read'],
  tools: createMediaTools(),
  promptLines: () => '- Use search_media/get_media_info for uploaded assets; never invent media URLs.',
};

const sitePlugin: AgentPlugin = {
  id: 'site',
  name: 'Site',
  version: '1.0.0',
  description: 'Read site configuration and request high-risk site configuration changes.',
  priority: 40,
  builtin: true,
  permissions: ['site:read', 'site:write'],
  tools: createSiteTools(),
  promptLines: () =>
    '- update_site_config is high-risk: the guard must create/verify a human approval. If blocked, explain the exact pending patch; do not claim it was applied.',
};

const pluginsPlugin: AgentPlugin = {
  id: 'plugins',
  name: 'Plugins',
  version: '1.0.0',
  description: 'Inspect registered agent plugins, tools and permissions.',
  priority: 50,
  builtin: true,
  permissions: ['plugins:read'],
  tools: createPluginTools(),
  promptLines: () => '- Use list_plugins/get_plugin_info to explain what capabilities are installed and enabled.',
};

const insightsPlugin: AgentPlugin = {
  id: 'content-insights',
  name: 'Content Insights',
  version: '1.0.0',
  description:
    'Deterministic SEO/readability audit and read-only blog overview statistics.',
  priority: 60,
  builtin: true,
  permissions: ['content:read', 'media:read'],
  tools: createInsightsTools(),
  promptLines: () =>
    [
      '- When asked for SEO or readability feedback, run seo_audit on the relevant post first and report its real metrics.',
      '- For site status, recent publishing counts or content statistics, call get_blog_overview. If it reports comments unavailable, relay that limitation honestly.',
    ].join('\n'),
};

const taxonomyPlugin: AgentPlugin = {
  id: 'taxonomy',
  name: 'Taxonomy',
  version: '1.0.0',
  description: 'List and create categories and tags for blog organization.',
  priority: 65,
  builtin: true,
  permissions: ['content:read', 'content:write'],
  tools: createTaxonomyTools(),
  promptLines: () =>
    '- Use list_taxonomy before assigning categories/tags through update_post metadata; create_category/create_tag create real taxonomy rows.',
};

export function createBuiltinPlugins(): AgentPlugin[] {
  return [
    contentPlugin,
    pagesPlugin,
    mediaPlugin,
    sitePlugin,
    pluginsPlugin,
    insightsPlugin,
    taxonomyPlugin,
  ];
}
