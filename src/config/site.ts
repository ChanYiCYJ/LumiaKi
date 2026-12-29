export interface SiteLink {
  label: string;
  href: string;
}

export interface SiteConfig {
  name: string;
  shortName: string;
  description: string;
  tagline: string;
  author: string;
  bio: string;
  focus: string[];
  github: string;
  email: string;
  locale: string;
  timeZone: string;
}

const env = import.meta.env as Record<string, string | undefined>;

/**
 * Site identity lives in configuration, not in the content database.
 * Articles, categories and tags always come from D1.
 */
export const site: SiteConfig = {
  name: env.PUBLIC_SITE_NAME || 'Lumia Blog',
  shortName: 'Lumia',
  description:
    env.PUBLIC_SITE_DESCRIPTION ||
    'Lumia 的个人博客与知识空间，记录 AI 工程、Web 开发与长期主义的思考。',
  tagline: 'Personal Blog & Knowledge Space',
  author: env.PUBLIC_SITE_AUTHOR || 'Lumia',
  bio: '写代码，也写关于代码的思考。这里存放一些可以被反复阅读的长文，关于智能系统、网页与知识的组织方式。',
  focus: ['AI Engineering', 'Web Development', 'Knowledge Systems'],
  github: env.PUBLIC_SITE_GITHUB || 'https://github.com/ChanYiCYJ',
  email: env.PUBLIC_SITE_EMAIL || '',
  locale: 'zh-CN',
  timeZone: 'Asia/Shanghai',
};

export const navItems: SiteLink[] = [
  { label: 'Home', href: '/' },
  { label: 'Articles', href: '/articles' },
  { label: 'Categories', href: '/categories' },
  { label: 'Tags', href: '/tags' },
  { label: 'About', href: '/about' },
];

export function socialLinks(): SiteLink[] {
  const links: SiteLink[] = [{ label: 'GitHub', href: site.github }];
  if (site.email) links.push({ label: 'Email', href: `mailto:${site.email}` });
  links.push({ label: 'RSS', href: '/rss.xml' });
  return links;
}
