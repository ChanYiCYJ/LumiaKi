import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Code2,
  Copy,
  ExternalLink,
  FilePlus2,
  GripVertical,
  Monitor,
  Plus,
  Redo2,
  Smartphone,
  Tablet,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import '@/styles/admin.css';
import '@/styles/studio.css';
import '@/styles/media.css';
import BlogEditor from '@/modules/editor/components/BlogEditor';
import type { EditorAvailableModel, EditorPostData } from '@/modules/editor/types';
import type { WebSearchAvailability } from '@/ai/types/search';
import { apiJson, ApiClientError } from '@/lib/sse-client';
import type {
  AdminFocusItem,
  AdminNavigationItem,
  AdminSiteSettings,
  AdminSocialLink,
} from '@/server/services/site-settings-service';
import { FOCUS_ICON_OPTIONS } from '@/config/site';
import {
  HOME_DEFAULT_MODULE_IDS,
  HOME_DEFAULT_MODULES,
  normalizeHomeModuleOrder,
  orderHomeComponents,
  type HomeComponentEntry,
  type HomeDefaultModuleId,
  type HomeModuleOrderItem,
} from '@/config/home-modules';
import { DEFAULT_LOCALE, LOCALES, LOCALE_META, localizePath, type Locale } from '@/i18n/config';
import { LOCALIZED_SITE_DEFAULTS } from '@/i18n/site-defaults';
import type { PageSchema } from '@/lib/page-schema';
import { mediaIdFromUrl, type MediaKind } from '@/lib/media';
import MediaField from '@/components/media/MediaField';
import AdminThemeToggle from '@/components/admin/AdminThemeToggle';
import { readThemeModeFromRoot, THEME_EVENT } from '@/lib/theme-preference';
import {
  countTranslationGroups,
  selectOtherLanguageDocs,
  translationGroupKey,
} from '@/lib/multilingual-docs';
import StudioSectionEditor from './StudioSectionEditor';
import StudioPilotPanel from './StudioPilotPanel';

const HOME_MODULES_SLUG = 'home-modules';
const HOME_MODULES_TITLE = 'Homepage content';

type PanelTab = 'page' | 'site' | 'components' | 'pilot';
const PANEL_TABS: ReadonlyArray<{ id: PanelTab; label: string }> = [
  { id: 'page', label: '页面' },
  { id: 'site', label: '站点' },
  { id: 'components', label: '组件' },
  { id: 'pilot', label: 'Pilot' },
];
const STUDIO_PANEL_TAB_KEY = 'lumia-studio-panel-tab-v1';
const STUDIO_VIEW_MEMORY_KEY = 'lumia-studio-view-v1';

interface StudioViewMemory {
  pageId: string | null;
  windowX: number;
  windowY: number;
  bodyTop: number;
  panelTop: number;
  canvasTop: number;
  canvasLeft: number;
  iframeX: number;
  iframeY: number;
}

function readStudioViewMemory(): StudioViewMemory | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(STUDIO_VIEW_MEMORY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StudioViewMemory>;
    const number = (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
    return {
      pageId: typeof parsed.pageId === 'string' ? parsed.pageId : null,
      windowX: number(parsed.windowX),
      windowY: number(parsed.windowY),
      bodyTop: number(parsed.bodyTop),
      panelTop: number(parsed.panelTop),
      canvasTop: number(parsed.canvasTop),
      canvasLeft: number(parsed.canvasLeft),
      iframeX: number(parsed.iframeX),
      iframeY: number(parsed.iframeY),
    };
  } catch {
    return null;
  }
}

const SETTING_KEYS = [
  'siteName',
  'description',
  'homeBio',
  'tagline',
  'footerNote',
  'logoUrl',
  'faviconUrl',
  'authorAvatar',
  'homeHeroImage',
  'homeBackgroundImage',
  'shareImage',
  'homeHiddenModules',
  'homeModuleLayout',
  'socialLinks',
  'navigation',
  'focus',
  'localeSettings',
] as const;

type SettingKey = (typeof SETTING_KEYS)[number];
type FieldKey =
  | 'siteName'
  | 'description'
  | 'homeBio'
  | 'tagline'
  | 'footerNote'
  | 'logoUrl'
  | 'faviconUrl'
  | 'authorAvatar'
  | 'homeHeroImage'
  | 'homeBackgroundImage'
  | 'shareImage';
type LocaleCopyField = 'siteName' | 'description' | 'homeBio' | 'tagline' | 'footerNote';
const LOCALE_COPY_FIELDS: readonly LocaleCopyField[] = ['siteName', 'description', 'homeBio', 'tagline', 'footerNote'];
type Device = 'desktop' | 'tablet' | 'mobile';

type HeroSection = Extract<PageSchema['sections'][number], { type: 'hero' }>;
type RichSection = Extract<PageSchema['sections'][number], { type: 'richText' }>;
type ChartSection = Extract<PageSchema['sections'][number], { type: 'chart' }>;
type FeatureGridSection = Extract<PageSchema['sections'][number], { type: 'featureGrid' }>;
type CalloutSection = Extract<PageSchema['sections'][number], { type: 'callout' }>;
type StepsSection = Extract<PageSchema['sections'][number], { type: 'steps' }>;
type FaqSection = Extract<PageSchema['sections'][number], { type: 'faq' }>;
type BookListSection = Extract<PageSchema['sections'][number], { type: 'bookList' }>;
type FriendLinksSection = Extract<PageSchema['sections'][number], { type: 'friendLinks' }>;
type CardListSection = Extract<PageSchema['sections'][number], { type: 'cardList' }>;
type MediaGallerySection = Extract<PageSchema['sections'][number], { type: 'mediaGallery' }>;
type MediaShowcaseSection = Extract<PageSchema['sections'][number], { type: 'mediaShowcase' }>;
type CommentsSection = Extract<PageSchema['sections'][number], { type: 'comments' }>;
type ListSection = BookListSection | FriendLinksSection | CardListSection;
type ResizableSection =
  | RichSection
  | ChartSection
  | FeatureGridSection
  | CalloutSection
  | StepsSection
  | FaqSection
  | ListSection
  | MediaGallerySection
  | MediaShowcaseSection
  | CommentsSection;
type PageSection = PageSchema['sections'][number];
type LayoutWidth = NonNullable<RichSection['width']>;

/** Shared presentation fields for sections rendered inside the page column. */
interface SectionLayoutPatch {
  width?: LayoutWidth;
  widthPercent?: number;
  align?: 'left' | 'center';
  background?: 'none' | 'subtle' | 'contrast';
  /** Optional decorative/cover image behind the section content. */
  backgroundImage?: string;
  spacing?: 'compact' | 'normal' | 'spacious';
  visible?: boolean;
}

type Selection =
  | { kind: 'blank' }
  | { kind: 'field'; field: string }
  | { kind: 'social'; index: number }
  | { kind: 'focus' }
  | { kind: 'navigation'; index?: number }
  | { kind: 'module'; index: number }
  | { kind: 'post'; postId: string }
  | { kind: 'page' }
  | { kind: 'schema' };

interface Snapshot {
  settings: AdminSiteSettings | null;
  schema: PageSchema;
}

interface PageSummary {
  id: string;
  title: string;
  slug: string;
  status: 'draft' | 'published';
  updatedAt: string;
  hasUnpublishedChanges?: boolean;
  locale?: Locale;
  translationGroupId?: string | null;
}

interface PageApi {
  id: string;
  title: string;
  slug: string;
  status: 'draft' | 'published';
  schema: PageSchema;
  version: number;
  updatedAt: string;
  hasUnpublishedChanges?: boolean;
  currentRevisionId?: string | null;
  publishedRevisionId?: string | null;
  publishedAt?: string | null;
  locale?: Locale;
  translationGroupId?: string | null;
}

interface PageTranslationJobView {
  id: string;
  targetLocale: Locale;
  targetPostId?: string | null;
  status: 'queued' | 'running' | 'completed' | 'failed';
  errorMessage?: string | null;
}

function pageSummaryFromApi(page: PageApi, fallback?: PageSummary): PageSummary {
  return {
    id: page.id,
    title: page.title,
    slug: page.slug,
    status: page.status,
    updatedAt: page.updatedAt,
    hasUnpublishedChanges: page.hasUnpublishedChanges,
    locale: page.locale ?? fallback?.locale ?? DEFAULT_LOCALE,
    translationGroupId: page.translationGroupId ?? fallback?.translationGroupId ?? page.id,
  };
}

interface EditorPostApi {
  id: string;
  title: string;
  slug: string;
  locale?: Locale;
  translationGroupId?: string | null;
  status: 'draft' | 'published';
  lexicalState: unknown;
  litexml: string;
  markdown: string;
  metadata: Record<string, unknown>;
  version: number;
  updatedAt: string;
  publishedAt: string | null;
  hasUnpublishedChanges: boolean;
  currentRevisionId: string | null;
  publishedRevisionId: string | null;
  taxonomy: EditorPostData['taxonomy'];
  translations?: EditorPostData['translations'];
}

function toTranslateModelKey(model: Pick<EditorAvailableModel, 'providerId' | 'modelId'>): string {
  return `${model.providerId}::${model.modelId}`;
}

interface FieldDefinition {
  label: string;
  help: string;
  multiline?: boolean;
  rows?: number;
  maxLength: number;
  placeholder?: string;
}

const FIELD_DEFINITIONS: Record<FieldKey, FieldDefinition> = {
  siteName: {
    label: '站点标题',
    help: '浏览器标题、首页大标题与页脚品牌',
    maxLength: 80,
    placeholder: 'Lumiaki',
  },
  homeBio: {
    label: '首页简介',
    help: '首页大标题下方的介绍文字',
    multiline: true,
    rows: 5,
    maxLength: 1_000,
  },
  tagline: {
    label: '标签语',
    help: '首页顶部小字与移动菜单底部',
    maxLength: 200,
    placeholder: 'Personal Blog & Knowledge Space',
  },
  description: {
    label: 'SEO 描述',
    help: 'meta description、Open Graph 与 RSS',
    multiline: true,
    rows: 4,
    maxLength: 500,
  },
  footerNote: {
    label: '页脚文案',
    help: '页脚版权信息后的说明文字',
    maxLength: 500,
    placeholder: '写作、代码与长期主义。',
  },
  logoUrl: {
    label: 'Logo 地址',
    help: '留空使用默认标记',
    maxLength: 2_000,
    placeholder: '留空使用默认标记',
  },
  faviconUrl: {
    label: '网站图标',
    help: '留空使用 /favicon.svg',
    maxLength: 2_000,
    placeholder: '/favicon.svg',
  },
  authorAvatar: {
    label: '作者头像',
    help: '首页个人资料头像；留空则不显示头像。可从媒体库选择或上传。',
    maxLength: 2_000,
    placeholder: '留空或从媒体库选择',
  },
  homeHeroImage: {
    label: '首页主视觉',
    help: '首页个人资料右侧的封面图片；留空则保持纯文字排版。',
    maxLength: 2_000,
    placeholder: '留空或从媒体库选择',
  },
  homeBackgroundImage: {
    label: '首页背景图',
    help: '首页顶部的低透明度装饰背景；留空使用纯色背景。',
    maxLength: 2_000,
    placeholder: '留空或从媒体库选择',
  },
  shareImage: {
    label: '默认分享图',
    help: 'Open Graph / Twitter 默认分享图；文章或页面自身有封面时优先使用自身封面。',
    maxLength: 2_000,
    placeholder: '留空或从媒体库选择',
  },
};

const FIELD_KEYS = Object.keys(FIELD_DEFINITIONS) as FieldKey[];

const MODULE_TYPES = [
  { id: 'text', label: '普通文字', title: '文字模块' },
  { id: 'markdown', label: 'Markdown 文章', title: 'Markdown 文章' },
  { id: 'note', label: '技术笔记', title: '技术笔记' },
  { id: 'image', label: '图片', title: '图片模块' },
  { id: 'chart', label: '数据图表', title: '数据图表' },
  { id: 'featureGrid', label: '功能网格', title: '功能网格' },
  { id: 'callout', label: '提示块', title: '提示块' },
  { id: 'steps', label: '步骤列表', title: '步骤列表' },
  { id: 'faq', label: '常见问题', title: '常见问题' },
  { id: 'bookList', label: '书籍列表', title: '书籍列表' },
  { id: 'friendLinks', label: '友情链接', title: '友情链接' },
  { id: 'cardList', label: '卡片列表', title: '卡片列表' },
  { id: 'mediaGallery', label: '媒体图集', title: '媒体图集' },
  { id: 'mediaShowcase', label: '媒体展示', title: '作品展示' },
  { id: 'comments', label: '评论区', title: '评论区' },
  { id: 'mixed', label: '图文混排', title: '图文混排' },
  { id: 'code', label: '代码展示', title: '代码展示' },
  { id: 'quote', label: '引用内容', title: '引用内容' },
  { id: 'link', label: '外部链接', title: '外部链接' },
  { id: 'custom', label: '自定义组合内容', title: '自定义模块' },
] as const;

const PAGE_TEMPLATE_OPTIONS = [
  { id: 'blank', label: '空白页面' },
  { id: 'article', label: '标准文章页' },
  { id: 'guide', label: '指南 / 教程' },
  { id: 'about', label: '关于页面' },
] as const;

type PageTemplateOption = (typeof PAGE_TEMPLATE_OPTIONS)[number]['id'];

const CALLOUT_TONES = [
  { id: 'info', label: '信息' },
  { id: 'tip', label: '提示' },
  { id: 'warning', label: '注意' },
  { id: 'success', label: '完成' },
] as const;

const WIDTH_OPTIONS = [
  { id: 'narrow', label: '窄' },
  { id: 'standard', label: '标准' },
  { id: 'full', label: '全宽' },
] as const;

/** Default column share for each preset; the canvas resize handle overrides it. */
const WIDTH_PERCENT: Record<LayoutWidth, number> = { narrow: 62, standard: 82, full: 100 };

const DEFAULT_SECTION_LAYOUT = {
  background: 'none',
  spacing: 'normal',
  width: 'standard',
  align: 'left',
  visible: true,
} as const;

const CHART_TYPES = [
  { id: 'bar', label: '柱状' },
  { id: 'line', label: '折线' },
  { id: 'pie', label: '饼图' },
] as const;

const ALIGN_OPTIONS = [
  { id: 'left', label: '左对齐' },
  { id: 'center', label: '居中' },
] as const;

const GALLERY_LAYOUT_OPTIONS = [
  { id: 'grid', label: '网格' },
  { id: 'masonry', label: '瀑布流' },
  { id: 'strip', label: '横向条带' },
] as const;

const GALLERY_ASPECT_OPTIONS = [
  { id: 'landscape', label: '横向 4:3' },
  { id: 'video', label: '视频 16:9' },
  { id: 'square', label: '方形 1:1' },
  { id: 'portrait', label: '纵向 3:4' },
  { id: 'auto', label: '保持原始比例' },
] as const;

const MEDIA_TYPE_OPTIONS = [
  { id: 'image', label: '图片' },
  { id: 'video', label: '视频' },
  { id: 'audio', label: '音频' },
] as const;

function mediaAcceptFor(type: string | undefined): MediaKind[] {
  if (type === 'video') return ['video'];
  if (type === 'audio') return ['audio'];
  return ['image'];
}

const DEVICE_LABELS: Record<Device, string> = {
  desktop: '桌面',
  tablet: '平板',
  mobile: '手机',
};

function messageOf(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error) return error.message;
  return '操作失败，请稍后重试。';
}

function splitBrand(name: string): { shortName: string; brandSuffix: string } {
  const trimmed = name.trim() || 'Lumiaki';
  const match = /^(.*?)\s+Blog$/i.exec(trimmed);
  return match?.[1] ? { shortName: match[1], brandSuffix: 'Blog' } : { shortName: trimmed, brandSuffix: '' };
}

function emptySchema(): PageSchema {
  return { version: 1, title: HOME_MODULES_TITLE, sections: [] } as PageSchema;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function patchAt<T>(items: T[], index: number, patch: Partial<T>): T[] {
  return items.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item));
}

function moveAt<T>(items: T[], index: number, direction: -1 | 1): T[] | null {
  const target = index + direction;
  if (target < 0 || target >= items.length) return null;
  const next = [...items];
  const [item] = next.splice(index, 1);
  if (!item) return null;
  next.splice(target, 0, item);
  return next;
}

function isResizableSection(section: PageSection): section is ResizableSection {
  return (
    section.type === 'richText' ||
    section.type === 'chart' ||
    section.type === 'featureGrid' ||
    section.type === 'callout' ||
    section.type === 'steps' ||
    section.type === 'faq' ||
    section.type === 'bookList' ||
    section.type === 'friendLinks' ||
    section.type === 'cardList' ||
    section.type === 'mediaGallery' ||
    section.type === 'mediaShowcase' ||
    section.type === 'comments'
  );
}

function settingsPatch(saved: AdminSiteSettings, draft: AdminSiteSettings): Partial<AdminSiteSettings> {
  const patch: Record<string, unknown> = {};
  for (const key of SETTING_KEYS) {
    if (JSON.stringify(saved[key]) !== JSON.stringify(draft[key])) patch[key] = draft[key];
  }
  return patch as Partial<AdminSiteSettings>;
}

function sectionKind(section: PageSection): string {
  if (section.type === 'richText') return section.moduleType ?? 'richText';
  return section.type;
}

function sectionLabel(section: PageSection): string {
  switch (section.type) {
    case 'richText':
      return section.title?.trim() || '未命名模块';
    case 'chart':
      return section.title?.trim() || '数据图表';
    case 'bookList':
      return section.title?.trim() || '书籍列表';
    case 'friendLinks':
      return section.title?.trim() || '友情链接';
    case 'cardList':
      return section.title?.trim() || '卡片列表';
    case 'mediaGallery':
      return section.title?.trim() || '媒体图集';
    case 'mediaShowcase':
      return section.title?.trim() || '作品展示';
    case 'comments':
      return section.title?.trim() || '评论区';
    case 'callout':
      return section.title?.trim() || '提示块';
    case 'steps':
      return section.title?.trim() || '步骤列表';
    case 'faq':
      return section.title?.trim() || '常见问题';
    case 'hero':
      return section.heading || 'Hero 首屏';
    case 'featureGrid':
      return section.title?.trim() || '功能网格';
    case 'cta':
      return section.heading || '行动号召';
    default:
      return '未命名模块';
  }
}

function homeDefaultLabel(id: HomeDefaultModuleId): string {
  return HOME_DEFAULT_MODULES.find((item) => item.id === id)?.label ?? id;
}

function effectiveWidthPercent(section: { width?: LayoutWidth; widthPercent?: number }): number {
  return Math.min(100, Math.max(50, section.widthPercent ?? WIDTH_PERCENT[section.width ?? 'standard']));
}

function widthLabel(section: { width?: LayoutWidth; widthPercent?: number }): string {
  return `${effectiveWidthPercent(section)}%`;
}

/**
 * Tiny wireframe preview per module type. It is decoration only: the real
 * rendering always comes from the public site inside the canvas iframe.
 */
function ModuleThumb({ kind }: { kind: string }) {
  const common = {
    width: 26,
    height: 18,
    viewBox: '0 0 26 18',
    fill: 'none' as const,
    stroke: 'currentColor',
    strokeWidth: 1,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  switch (kind) {
    case 'image':
      return (
        <svg {...common}>
          <rect height="17" rx="2" width="25" x=".5" y=".5" opacity=".4" />
          <circle cx="8" cy="6" r="1.4" opacity=".65" />
          <path d="M2.5 14l6-6 4.5 4.5 3.5-3 5.5 5" opacity=".65" />
        </svg>
      );
    case 'code':
      return (
        <svg {...common}>
          <path d="M7 4.5L3 9l4 4.5M19 4.5L23 9l-4 4.5M15 3.5l-4 11" opacity=".65" />
        </svg>
      );
    case 'quote':
      return (
        <svg {...common}>
          <path d="M2.5 6.5h7v3a3 3 0 0 1-3 3h-1M16.5 6.5h7v3a3 3 0 0 1-3 3h-1" opacity=".65" />
        </svg>
      );
    case 'link':
      return (
        <svg {...common}>
          <path d="M10 8.5l6-4M4 14.5h8" opacity=".65" />
          <path d="M14 3.5h8.5V12" opacity=".4" />
        </svg>
      );
    case 'markdown':
    case 'note':
      return (
        <svg {...common}>
          <rect height="17" rx="2" width="25" x=".5" y=".5" opacity=".4" />
          <path d="M4 5.5h18M4 9h18M4 12.5h12" opacity=".65" />
        </svg>
      );
    case 'mixed':
      return (
        <svg {...common}>
          <rect height="17" rx="2" width="11" x=".5" y=".5" opacity=".4" />
          <path d="M15 5h8M15 8.5h8M15 12h5" opacity=".65" />
        </svg>
      );
    case 'hero':
      return (
        <svg {...common}>
          <path d="M2.5 3.5h21M2.5 7h15" opacity=".65" />
          <rect height="6" rx="1.5" width="9" x="2.5" y="9.5" opacity=".4" />
        </svg>
      );
    case 'featureGrid':
      return (
        <svg {...common}>
          <rect height="6.5" rx="1.5" width="6.5" x="1.5" y="1.5" opacity=".55" />
          <rect height="6.5" rx="1.5" width="6.5" x="10" y="1.5" opacity=".4" />
          <rect height="6.5" rx="1.5" width="6.5" x="18.5" y="1.5" opacity=".4" />
          <rect height="6.5" rx="1.5" width="6.5" x="1.5" y="10" opacity=".4" />
          <rect height="6.5" rx="1.5" width="6.5" x="10" y="10" opacity=".25" />
        </svg>
      );
    case 'callout':
      return (
        <svg {...common}>
          <rect height="14" rx="2" width="23" x="1.5" y="2" opacity=".35" />
          <path d="M5 4.5v9" opacity=".65" />
          <path d="M9 6h11M9 9h9M9 12h7" opacity=".65" />
        </svg>
      );
    case 'steps':
      return (
        <svg {...common}>
          <circle cx="4" cy="4.5" r="1.6" opacity=".65" />
          <path d="M8 4.5h14" opacity=".65" />
          <circle cx="4" cy="9" r="1.6" opacity=".45" />
          <path d="M8 9h12" opacity=".45" />
          <circle cx="4" cy="13.5" r="1.6" opacity=".35" />
          <path d="M8 13.5h10" opacity=".35" />
        </svg>
      );
    case 'faq':
      return (
        <svg {...common}>
          <rect height="4" rx="1" width="23" x="1.5" y="1.5" opacity=".55" />
          <rect height="4" rx="1" width="23" x="1.5" y="7" opacity=".4" />
          <rect height="4" rx="1" width="23" x="1.5" y="12.5" opacity=".3" />
        </svg>
      );
    case 'cta':
      return (
        <svg {...common}>
          <rect height="12" rx="3" width="21" x="2.5" y="3" opacity=".45" />
          <path d="M6 9h8" opacity=".7" />
        </svg>
      );
    case 'chart':
      return (
        <svg {...common}>
          <path d="M4.5 14.5V9M10 14.5V5M15.5 14.5v-4M21 14.5V7" opacity=".65" />
          <path d="M2.5 16.5h21" opacity=".35" />
        </svg>
      );
    case 'bookList':
      return (
        <svg {...common}>
          <rect height="14" rx="1.5" width="7" x="1.5" y="2" opacity=".45" />
          <path d="M11 4.5h12M11 8h9M11 11.5h11" opacity=".65" />
        </svg>
      );
    case 'friendLinks':
      return (
        <svg {...common}>
          <circle cx="5" cy="5" r="2.2" opacity=".55" />
          <path d="M9.5 4h14M9.5 7h10" opacity=".65" />
          <circle cx="5" cy="13" r="2.2" opacity=".35" />
          <path d="M9.5 12h14M9.5 15h8" opacity=".4" />
        </svg>
      );
    case 'cardList':
      return (
        <svg {...common}>
          <rect height="6.5" rx="1.5" width="10.5" x="1.5" y="1.5" opacity=".5" />
          <rect height="6.5" rx="1.5" width="10.5" x="14" y="1.5" opacity=".35" />
          <rect height="6.5" rx="1.5" width="10.5" x="1.5" y="10" opacity=".35" />
          <rect height="6.5" rx="1.5" width="10.5" x="14" y="10" opacity=".25" />
        </svg>
      );
    case 'mediaGallery':
      return (
        <svg {...common}>
          <rect height="7" rx="1.5" width="7" x="1.5" y="1.5" opacity=".55" />
          <rect height="7" rx="1.5" width="7" x="9.5" y="1.5" opacity=".4" />
          <rect height="7" rx="1.5" width="7" x="17.5" y="1.5" opacity=".4" />
          <rect height="7" rx="1.5" width="7" x="1.5" y="10" opacity=".35" />
          <rect height="7" rx="1.5" width="7" x="9.5" y="10" opacity=".3" />
          <path d="M20 11.5l3 2.5-3 2.5z" opacity=".55" />
        </svg>
      );
    case 'mediaShowcase':
      return (
        <svg {...common}>
          <rect height="10" rx="2" width="10.5" x="1.5" y="1.5" opacity=".5" />
          <path d="M14 3.5h10M14 6.5h8" opacity=".65" />
          <rect height="10" rx="2" width="10.5" x="14" y="6.5" opacity=".3" />
          <path d="M2.5 8.5h7M2.5 11h5" opacity=".55" />
        </svg>
      );
    case 'comments':
      return (
        <svg {...common}>
          <rect height="12" rx="2.5" width="22" x="2" y="1.5" opacity=".45" />
          <path d="M7 13.5l-2.5 3v-3" opacity=".5" />
          <circle cx="7.5" cy="7.5" r="1" fill="currentColor" opacity=".65" stroke="none" />
          <circle cx="13" cy="7.5" r="1" fill="currentColor" opacity=".65" stroke="none" />
          <circle cx="18.5" cy="7.5" r="1" fill="currentColor" opacity=".65" stroke="none" />
        </svg>
      );
    case 'custom':
      return (
        <svg {...common}>
          <rect height="6.5" rx="1.5" width="23" x="1.5" y="1.5" opacity=".45" />
          <rect height="8.5" rx="1.5" width="23" x="1.5" y="10" opacity=".3" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <path d="M2.5 4h21M2.5 8.5h21M2.5 13h14" opacity=".65" />
        </svg>
      );
  }
}

/**
 * Width / alignment / spacing controls shared by the resizable module types.
 * The canvas resize handle writes the same `widthPercent` these presets reset.
 */
function ModuleLayoutFields({
  section,
  csrfToken,
  onPatch,
}: {
  section: SectionLayoutPatch;
  csrfToken?: string;
  onPatch: (patch: SectionLayoutPatch) => void;
}) {
  return (
    <>
      <div className="studio-field">
        <span>容器宽度</span>
        <div aria-label="容器宽度" className="studio-segment studio-segment-block" role="group">
          {WIDTH_OPTIONS.map((option) => (
            <button
              aria-pressed={(section.width ?? 'standard') === option.id && section.widthPercent === undefined}
              key={option.id}
              onClick={() => onPatch({ width: option.id, widthPercent: undefined })}
              type="button"
            >
              {option.label}
            </button>
          ))}
        </div>
        <small>
          {widthLabel(section)} · 拖动画布右侧手柄连续缩放
        </small>
      </div>
      <div className="studio-field">
        <span>对齐</span>
        <div aria-label="对齐" className="studio-segment studio-segment-block" role="group">
          {ALIGN_OPTIONS.map((option) => (
            <button
              aria-pressed={(section.align ?? 'left') === option.id}
              key={option.id}
              onClick={() => onPatch({ align: option.id })}
              type="button"
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <div className="studio-field-row">
        <label className="studio-field">
          <span>背景</span>
          <select
            onChange={(event) => onPatch({ background: event.target.value as SectionLayoutPatch['background'] })}
            value={section.background ?? 'none'}
          >
            <option value="none">默认</option>
            <option value="subtle">轻背景</option>
            <option value="contrast">高对比卡片</option>
          </select>
        </label>
        <label className="studio-field">
          <span>间距</span>
          <select
            onChange={(event) => onPatch({ spacing: event.target.value as SectionLayoutPatch['spacing'] })}
            value={section.spacing ?? 'normal'}
          >
            <option value="compact">紧凑</option>
            <option value="normal">标准</option>
            <option value="spacious">宽松</option>
          </select>
        </label>
      </div>
      {csrfToken && (
        <div className="studio-field">
          <span>背景图片（可选）</span>
          <MediaField
            accept={['image']}
            ariaLabel="区块背景图片地址"
            canWrite
            csrfToken={csrfToken}
            onChange={(value) => onPatch({ backgroundImage: value || undefined })}
            pickerTitle="选择区块背景图"
            placeholder="留空使用纯色背景，或从媒体库选择"
            value={section.backgroundImage ?? ''}
            variant="compact"
          />
          <small>作为区块底色铺满显示，文字区域会自动保持可读性。</small>
        </div>
      )}
      <label className="studio-checkbox">
        <input
          checked={section.visible !== false}
          onChange={(event) => onPatch({ visible: event.target.checked })}
          type="checkbox"
        />
        在前台显示
      </label>
    </>
  );
}

function ModuleDetailActions({
  index,
  total,
  onMove,
  onDuplicate,
  onRemove,
}: {
  index: number;
  total: number;
  onMove: (direction: -1 | 1) => void;
  onDuplicate?: () => void;
  onRemove: () => void;
}) {
  return (
    <div className="studio-inline-actions studio-inline-actions-wide">
      <button
        aria-label="上移模块"
        className="studio-btn"
        disabled={index === 0}
        onClick={() => onMove(-1)}
        type="button"
      >
        <ArrowUp size={12} />
        上移
      </button>
      <button
        aria-label="下移模块"
        className="studio-btn"
        disabled={index === total - 1}
        onClick={() => onMove(1)}
        type="button"
      >
        <ArrowDown size={12} />
        下移
      </button>
      {onDuplicate && (
        <button aria-label="复制模块" className="studio-btn" onClick={onDuplicate} type="button">
          复制
        </button>
      )}
      <button
        aria-label="删除模块"
        className="studio-btn studio-btn-danger"
        onClick={onRemove}
        type="button"
      >
        <Trash2 size={12} />
        删除
      </button>
    </div>
  );
}

function homeComponentKey(entry: HomeComponentEntry): string {
  return entry.kind === 'default' ? `default:${entry.id}` : `section:${entry.index}`;
}

/** Visible components for the current page, default blocks included on the home page. */
function studioHomeComponents(
  schema: PageSchema,
  settings: AdminSiteSettings | null,
  isHome: boolean,
): HomeComponentEntry[] {
  if (!isHome) return schema.sections.map((_, index) => ({ kind: 'section', index }));
  const order = normalizeHomeModuleOrder(
    schema.homeOrder,
    schema.sections.length,
    settings?.homeModuleLayout,
  );
  return orderHomeComponents(
    schema.sections.length,
    order,
    schema.homeHidden ?? settings?.homeHiddenModules ?? [],
  );
}

/**
 * Older empty home pages have neither schema sections nor homeOrder, which
 * fails the "at least one module" schema rule even though default components
 * still render. Materialize the fallback order in the in-memory draft so those
 * pages can be saved/published and edited without adding a placeholder module.
 */
function normalizeStudioHomeSchema(
  schema: PageSchema,
  slug: string | undefined,
  settings: AdminSiteSettings | null,
): PageSchema {
  if (
    slug !== HOME_MODULES_SLUG ||
    schema.sections.length > 0 ||
    (Array.isArray(schema.homeOrder) && schema.homeOrder.length > 0)
  ) {
    return schema;
  }
  return {
    ...schema,
    homeOrder: normalizeHomeModuleOrder(undefined, 0, settings?.homeModuleLayout),
  };
}

function moveHomeComponentEntries(
  entries: HomeComponentEntry[],
  draggedKey: string,
  targetKey: string,
  after: boolean,
): { entries: HomeComponentEntry[]; dragged: HomeComponentEntry } | null {
  if (draggedKey === targetKey) return null;
  const draggedIndex = entries.findIndex((entry) => homeComponentKey(entry) === draggedKey);
  if (draggedIndex < 0) return null;
  const dragged = entries[draggedIndex];
  if (!dragged) return null;
  const next = entries.filter((_, index) => index !== draggedIndex);
  const targetIndex = next.findIndex((entry) => homeComponentKey(entry) === targetKey);
  if (targetIndex < 0) return null;
  next.splice(after ? targetIndex + 1 : targetIndex, 0, dragged);
  return { entries: next, dragged };
}

function StudioApp({ csrfToken }: { csrfToken: string }) {
  const [savedSettings, setSavedSettings] = useState<AdminSiteSettings | null>(null);
  const [draftSettings, setDraftSettings] = useState<AdminSiteSettings | null>(null);
  const [savedSchema, setSavedSchema] = useState<PageSchema>(() => emptySchema());
  const [draftSchema, setDraftSchema] = useState<PageSchema>(() => emptySchema());
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [activePage, setActivePage] = useState<PageApi | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageLoading, setPageLoading] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection>({ kind: 'blank' });
  const [focusTick, setFocusTick] = useState(0);
  const [device, setDevice] = useState<Device>('desktop');
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');
  const [reloadToken, setReloadToken] = useState(0);
  const [iframeReady, setIframeReady] = useState(false);
  const [historyTick, setHistoryTick] = useState(0);
  const [addModuleOpen, setAddModuleOpen] = useState(false);
  const [moduleEditor, setModuleEditor] = useState<{ index: number; isNew: boolean } | null>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [panelTab, setPanelTab] = useState<PanelTab>(() => {
    if (typeof window === 'undefined') return 'page';
    try {
      const stored = window.sessionStorage.getItem(STUDIO_PANEL_TAB_KEY);
      return stored === 'page' || stored === 'site' || stored === 'components' || stored === 'pilot'
        ? stored
        : 'page';
    } catch {
      return 'page';
    }
  });
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [newLocale, setNewLocale] = useState<Locale>(DEFAULT_LOCALE);
  const [newTemplate, setNewTemplate] = useState<PageTemplateOption>('blank');
  const [createBusy, setCreateBusy] = useState(false);
  const [translateModels, setTranslateModels] = useState<EditorAvailableModel[]>([]);
  const [searchAvailability, setSearchAvailability] = useState<WebSearchAvailability>({
    available: false,
  });
  const [translateModelKey, setTranslateModelKey] = useState('');
  const [translateOptimize, setTranslateOptimize] = useState(true);
  const [translateSearch, setTranslateSearch] = useState(false);
  const [translateInstructions, setTranslateInstructions] = useState('');
  const [pageTranslateBusy, setPageTranslateBusy] = useState<{
    locale: Locale;
    mode: 'copy' | 'ai';
  } | null>(null);
  const [attachBusyId, setAttachBusyId] = useState<string | null>(null);
  const [pageTitle, setPageTitle] = useState('');
  const [pageSlug, setPageSlug] = useState('');
  const [pageDescription, setPageDescription] = useState('');
  const [jsonText, setJsonText] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [layoutView, setLayoutView] = useState<'cards' | 'json'>('cards');
  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const [pageMenuPosition, setPageMenuPosition] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const [autoSaving, setAutoSaving] = useState(false);
  const [postEditor, setPostEditor] = useState<{
    post: EditorPostData;
    models: EditorAvailableModel[];
  } | null>(null);
  const [postLoading, setPostLoading] = useState<string | null>(null);
  const [postError, setPostError] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLElement>(null);
  const iframeScrollRef = useRef({ x: 0, y: 0 });
  const pendingIframeScrollRef = useRef<{ x: number; y: number } | null>(null);
  const iframeScrollCleanupRef = useRef<(() => void) | null>(null);
  const viewRestoredRef = useRef(false);
  const scrollPersistFrameRef = useRef<number | null>(null);
  const headerRef = useRef<HTMLElement>(null);
  const pageSwitchRef = useRef<HTMLDivElement>(null);
  const openCreateOnLoadRef = useRef(false);
  const historyRef = useRef<{ items: Snapshot[]; index: number }>({ items: [], index: -1 });
  const draftSettingsRef = useRef<AdminSiteSettings | null>(null);
  const savedSettingsRef = useRef<AdminSiteSettings | null>(null);
  const draftSchemaRef = useRef<PageSchema>(emptySchema());
  const savedSchemaRef = useRef<PageSchema>(emptySchema());
  const activePageRef = useRef<PageApi | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);
  const autoSaveImmediateRef = useRef(false);
  const autoSaveErrorRef = useRef<string | null>(null);
  const draftSaveWorkerRef = useRef<{ promise: Promise<PageApi | null> } | null>(null);
  const draftSaveChainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    draftSettingsRef.current = draftSettings;
  }, [draftSettings]);

  useEffect(() => {
    savedSettingsRef.current = savedSettings;
  }, [savedSettings]);

  useEffect(() => {
    draftSchemaRef.current = draftSchema;
  }, [draftSchema]);

  useEffect(() => {
    savedSchemaRef.current = savedSchema;
  }, [savedSchema]);

  useEffect(() => {
    activePageRef.current = activePage;
  }, [activePage]);

  useEffect(
    () => () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
      iframeScrollCleanupRef.current?.();
      if (scrollPersistFrameRef.current !== null) {
        window.cancelAnimationFrame(scrollPersistFrameRef.current);
      }
    },
    [],
  );

  /** Removes the static server shell once real Studio data is ready. */
  useEffect(() => {
    if (!loading) document.getElementById('studio-boot')?.remove();
  }, [loading]);

  const persistStudioView = useCallback(
    (pageIdOverride?: string | null) => {
      if (typeof window === 'undefined') return;
      try {
        const iframeWindow = iframeRef.current?.contentWindow;
        if (iframeWindow) {
          iframeScrollRef.current = {
            x: Number.isFinite(iframeWindow.scrollX) ? Math.max(0, iframeWindow.scrollX) : 0,
            y: Number.isFinite(iframeWindow.scrollY) ? Math.max(0, iframeWindow.scrollY) : 0,
          };
        }
      } catch {
        // Cross-document access can throw briefly while the preview navigates.
      }
      const memory: StudioViewMemory = {
        pageId: pageIdOverride ?? activePageRef.current?.id ?? null,
        windowX: window.scrollX,
        windowY: window.scrollY,
        bodyTop: bodyRef.current?.scrollTop ?? 0,
        panelTop: panelRef.current?.scrollTop ?? 0,
        canvasTop: canvasRef.current?.scrollTop ?? 0,
        canvasLeft: canvasRef.current?.scrollLeft ?? 0,
        iframeX: iframeScrollRef.current.x,
        iframeY: iframeScrollRef.current.y,
      };
      window.sessionStorage.setItem(STUDIO_VIEW_MEMORY_KEY, JSON.stringify(memory));
    },
    [],
  );

  const schedulePersistStudioView = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (scrollPersistFrameRef.current !== null) return;
    scrollPersistFrameRef.current = window.requestAnimationFrame(() => {
      scrollPersistFrameRef.current = null;
      persistStudioView();
    });
  }, [persistStudioView]);

  const resetStudioViewForPage = useCallback((pageId: string) => {
    if (panelRef.current) panelRef.current.scrollTop = 0;
    if (canvasRef.current) {
      canvasRef.current.scrollTop = 0;
      canvasRef.current.scrollLeft = 0;
    }
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    iframeScrollRef.current = { x: 0, y: 0 };
    pendingIframeScrollRef.current = { x: 0, y: 0 };
    window.scrollTo(0, 0);
    try {
      window.sessionStorage.setItem(
        STUDIO_VIEW_MEMORY_KEY,
        JSON.stringify({
          pageId,
          windowX: 0,
          windowY: 0,
          bodyTop: 0,
          panelTop: 0,
          canvasTop: 0,
          canvasLeft: 0,
          iframeX: 0,
          iframeY: 0,
        } satisfies StudioViewMemory),
      );
    } catch {
      // Session storage is optional.
    }
  }, []);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(STUDIO_PANEL_TAB_KEY, panelTab);
    } catch {
      // Session storage is optional.
    }
  }, [panelTab]);

  useEffect(() => {
    if (selection.kind === 'module') setPanelTab('components');
    else if (
      selection.kind === 'field' ||
      selection.kind === 'social' ||
      selection.kind === 'focus' ||
      selection.kind === 'navigation'
    ) {
      setPanelTab('site');
    } else if (selection.kind === 'page') {
      setPanelTab('page');
    }
  }, [selection]);

  useEffect(() => {
    if (panelTab !== 'page' || loading || !activePage) return;
    setSelection((current) => (current.kind === 'blank' ? { kind: 'page' } : current));
  }, [activePage, loading, panelTab]);

  const activeLocale = activePage ? activePage.locale ?? DEFAULT_LOCALE : DEFAULT_LOCALE;
  const activeLocaleKey = activeLocale === 'en' || activeLocale === 'ja' ? activeLocale : null;
  const activeLocaleCopy =
    draftSettings && activeLocaleKey ? draftSettings.localeSettings[activeLocaleKey] : null;
  const activeLocaleDefaults = activeLocaleKey ? LOCALIZED_SITE_DEFAULTS[activeLocaleKey] : null;

  const isLocaleCopyField = useCallback(
    (field: FieldKey): field is LocaleCopyField =>
      activeLocaleKey !== null && LOCALE_COPY_FIELDS.includes(field as LocaleCopyField),
    [activeLocaleKey],
  );

  const localeFieldFallback = useCallback(
    (field: LocaleCopyField): string => {
      if (!draftSettings) return '';
      if (field === 'siteName') return draftSettings.siteName;
      if (!activeLocaleDefaults) return String(draftSettings[field] ?? '');
      if (field === 'description') return activeLocaleDefaults.description;
      if (field === 'homeBio') return activeLocaleDefaults.bio;
      if (field === 'tagline') return activeLocaleDefaults.tagline;
      return activeLocaleDefaults.footerNote;
    },
    [activeLocaleDefaults, draftSettings],
  );

  const fieldRawValue = useCallback(
    (field: FieldKey): string => {
      if (!draftSettings) return '';
      if (isLocaleCopyField(field)) return String(activeLocaleCopy?.[field] ?? '');
      return String(draftSettings[field] ?? '');
    },
    [activeLocaleCopy, draftSettings, isLocaleCopyField],
  );

  const fieldDisplayValue = useCallback(
    (field: FieldKey): string => {
      const raw = fieldRawValue(field).trim();
      if (raw) return raw;
      return isLocaleCopyField(field) ? localeFieldFallback(field).trim() : '';
    },
    [fieldRawValue, isLocaleCopyField, localeFieldFallback],
  );

  const effectiveFocus: AdminFocusItem[] =
    draftSettings === null
      ? []
      : activeLocaleKey
        ? activeLocaleCopy && activeLocaleCopy.focus.length > 0
          ? activeLocaleCopy.focus
          : (activeLocaleDefaults?.focus ?? []).map((label) => ({ label }))
        : draftSettings.focus;

  const effectiveNavigation: AdminNavigationItem[] =
    draftSettings === null
      ? []
      : activeLocaleKey
        ? activeLocaleCopy && activeLocaleCopy.navigation.length > 0
          ? activeLocaleCopy.navigation
          : (activeLocaleDefaults?.navigation ?? []).map((item) => ({ label: item.label, href: item.href }))
        : draftSettings.navigation;

  const canvasPath = activePage
    ? activePage.slug === HOME_MODULES_SLUG
      ? localizePath('/', activeLocale)
      : `/preview/pages/${encodeURIComponent(activePage.id)}`
    : '/';
  const iframeSrc = `${canvasPath}${canvasPath.includes('?') ? '&' : '?'}studio=1&r=${reloadToken}`;

  useEffect(() => {
    setIframeReady(false);
  }, [canvasPath, reloadToken]);

  const loadPage = useCallback(async (id: string): Promise<PageApi | null> => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    autoSaveErrorRef.current = null;
    setPageLoading(id);
    setError(null);
    try {
      const result = await apiJson<{ page: PageApi }>(`/api/pages/${encodeURIComponent(id)}`);
      const schema = normalizeStudioHomeSchema(
        clone(result.page.schema),
        result.page.slug,
        draftSettingsRef.current,
      );
      const page = { ...result.page, schema };
      activePageRef.current = page;
      savedSchemaRef.current = schema;
      draftSchemaRef.current = clone(schema);
      setActivePage(page);
      setModuleEditor(null);
      setLayoutView('cards');
      setPageMenuOpen(false);
      setJsonError(null);
      setSavedSchema(schema);
      setDraftSchema(clone(schema));
      historyRef.current = {
        items: [{ settings: draftSettingsRef.current, schema }],
        index: 0,
      };
      setHistoryTick((tick) => tick + 1);
      setSelection({ kind: 'blank' });
      setReloadToken((token) => token + 1);
      window.history.replaceState(null, '', `/admin/studio?page=${encodeURIComponent(id)}`);
      resetStudioViewForPage(page.id);
      return page;
    } catch (caught) {
      setError(messageOf(caught));
      return null;
    } finally {
      setPageLoading(null);
    }
  }, [resetStudioViewForPage]);

  const refreshAfterPilotChange = useCallback(async () => {
    const current = activePageRef.current;
    if (!current) return;
    await loadPage(current.id);
    try {
      const pagesResult = await apiJson<{ pages: PageSummary[] }>('/api/pages?limit=100');
      setPages(pagesResult.pages);
    } catch {
      // The Studio page reload is still useful even if the page list refresh fails.
    }
  }, [loadPage]);

  const openConvertedPage = useCallback(
    async (pageId: string) => {
      setPostEditor(null);
      setPostError(null);
      const page = await loadPage(pageId);
      if (!page) {
        window.location.assign(`/admin/studio?page=${encodeURIComponent(pageId)}`);
        return;
      }
      try {
        const pagesResult = await apiJson<{ pages: PageSummary[] }>('/api/pages?limit=100');
        setPages(pagesResult.pages);
      } catch {
        // The converted page is already open; refreshing the page list is optional.
      }
    },
    [loadPage],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await apiJson<{
          models: EditorAvailableModel[];
          search?: WebSearchAvailability;
        }>('/api/ai/models');
        if (cancelled) return;
        setTranslateModels(result.models ?? []);
        if (result.search) setSearchAvailability(result.search);
      } catch {
        if (!cancelled) {
          setSearchAvailability({ available: false, reason: '无法读取 AI 配置' });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        const searchParams = new URLSearchParams(window.location.search);
        const requested = searchParams.get('page');
        const wantsCreate = searchParams.get('new') === '1';
        if (wantsCreate) {
          openCreateOnLoadRef.current = true;
          searchParams.delete('new');
          const nextSearch = searchParams.toString();
          window.history.replaceState(
            null,
            '',
            `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`,
          );
        }
        const [settingsResult, pagesResult] = await Promise.all([
          apiJson<{ settings: AdminSiteSettings }>('/api/admin/settings'),
          apiJson<{ pages: PageSummary[] }>('/api/pages?limit=100'),
        ]);
        if (cancelled) return;
        savedSettingsRef.current = settingsResult.settings;
        draftSettingsRef.current = settingsResult.settings;
        setSavedSettings(settingsResult.settings);
        setDraftSettings(settingsResult.settings);
        setPages(pagesResult.pages);
        const requestedPage = requested
          ? pagesResult.pages.find((page) => page.id === requested)
          : null;
        let homeModulesPage =
          pagesResult.pages.find(
            (page) =>
              page.slug === HOME_MODULES_SLUG &&
              (page.locale ?? DEFAULT_LOCALE) === DEFAULT_LOCALE,
          ) ??
          pagesResult.pages.find((page) => page.slug === HOME_MODULES_SLUG) ??
          null;
        if (!homeModulesPage && !requestedPage && !wantsCreate) {
          // Fresh deployments have no reserved homepage page yet. Create an
          // empty draft on first open so Studio always lands on homepage editing.
          try {
            const created = await apiJson<{ page: PageApi }>('/api/pages', {
              method: 'POST',
              csrfToken,
              body: JSON.stringify({
                title: HOME_MODULES_TITLE,
                slug: HOME_MODULES_SLUG,
                locale: DEFAULT_LOCALE,
              }),
            });
            if (cancelled) return;
            const createdSummary = pageSummaryFromApi(created.page);
            homeModulesPage = createdSummary;
            setPages((list) => [createdSummary, ...list]);
            setNotice('已自动创建首页内容页草稿，发布后首页才会读取其中的模块。');
          } catch (caught) {
            if (!cancelled) setNotice(`首页内容页自动创建失败：${messageOf(caught)}`);
          }
        }
        const target = requestedPage ?? homeModulesPage ?? pagesResult.pages[0];
        if (!target) {
          historyRef.current = { items: [{ settings: settingsResult.settings, schema: emptySchema() }], index: 0 };
          setHistoryTick((tick) => tick + 1);
          setLoading(false);
          return;
        }
        const detail = await apiJson<{ page: PageApi }>(`/api/pages/${encodeURIComponent(target.id)}`);
        if (cancelled) return;
        const schema = normalizeStudioHomeSchema(
          clone(detail.page.schema),
          detail.page.slug,
          settingsResult.settings,
        );
        const page = { ...detail.page, schema };
        activePageRef.current = page;
        savedSchemaRef.current = schema;
        draftSchemaRef.current = clone(schema);
        setActivePage(page);
        setSavedSchema(schema);
        setDraftSchema(clone(schema));
        historyRef.current = { items: [{ settings: settingsResult.settings, schema }], index: 0 };
        setHistoryTick((tick) => tick + 1);
        if (requested !== detail.page.id) {
          window.history.replaceState(null, '', `/admin/studio?page=${encodeURIComponent(detail.page.id)}`);
        }
      } catch (caught) {
        if (!cancelled) setError(messageOf(caught));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [csrfToken]);

  /**
   * A Studio refresh used to land at the top of the panel, canvas and preview
   * iframe. Restore the last positions for the page being reopened, then keep
   * writing positions as the user scrolls (including preview iframe reloads
   * triggered by autosave).
   */
  useLayoutEffect(() => {
    if (loading || viewRestoredRef.current) return;
    viewRestoredRef.current = true;
    const memory = readStudioViewMemory();
    if (!memory) return;
    if (memory.pageId !== (activePageRef.current?.id ?? null)) return;
    if (panelRef.current) panelRef.current.scrollTop = memory.panelTop;
    if (canvasRef.current) {
      canvasRef.current.scrollTop = memory.canvasTop;
      canvasRef.current.scrollLeft = memory.canvasLeft;
    }
    if (bodyRef.current) bodyRef.current.scrollTop = memory.bodyTop;
    window.scrollTo(memory.windowX, memory.windowY);
    iframeScrollRef.current = { x: memory.iframeX, y: memory.iframeY };
    pendingIframeScrollRef.current = { x: memory.iframeX, y: memory.iframeY };
  }, [loading]);

  useEffect(() => {
    if (loading) return;
    const onChange = () => schedulePersistStudioView();
    const onPageHide = () => persistStudioView();
    window.addEventListener('scroll', onChange, { passive: true });
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
    const body = bodyRef.current;
    const panel = panelRef.current;
    const canvas = canvasRef.current;
    body?.addEventListener('scroll', onChange, { passive: true });
    panel?.addEventListener('scroll', onChange, { passive: true });
    canvas?.addEventListener('scroll', onChange, { passive: true });
    return () => {
      window.removeEventListener('scroll', onChange);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
      body?.removeEventListener('scroll', onChange);
      panel?.removeEventListener('scroll', onChange);
      canvas?.removeEventListener('scroll', onChange);
    };
  }, [loading, persistStudioView, schedulePersistStudioView]);

  const dirtySettings = useMemo(
    () => (savedSettings && draftSettings ? Object.keys(settingsPatch(savedSettings, draftSettings)).length > 0 : false),
    [savedSettings, draftSettings],
  );
  const dirtySchema = useMemo(
    () => JSON.stringify(savedSchema) !== JSON.stringify(draftSchema),
    [savedSchema, draftSchema],
  );
  const dirty = dirtySettings || dirtySchema;

  useEffect(() => {
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const pushHistory = useCallback((snapshot: Snapshot) => {
    const history = historyRef.current;
    const items = history.items.slice(0, history.index + 1);
    items.push(snapshot);
    if (items.length > 60) items.shift();
    historyRef.current = { items, index: items.length - 1 };
    setHistoryTick((tick) => tick + 1);
  }, []);

  const commitSettings = useCallback(
    (nextSettings: AdminSiteSettings, nextSchema: PageSchema = draftSchema) => {
      draftSettingsRef.current = nextSettings;
      draftSchemaRef.current = nextSchema;
      setDraftSettings(nextSettings);
      setDraftSchema(nextSchema);
      pushHistory({ settings: nextSettings, schema: nextSchema });
    },
    [draftSchema, pushHistory],
  );

  const commitSchema = useCallback(
    (nextSchema: PageSchema, options?: { immediate?: boolean }) => {
      if (!draftSettings) return;
      draftSchemaRef.current = nextSchema;
      setDraftSchema(nextSchema);
      setNotice(null);
      pushHistory({ settings: draftSettings, schema: nextSchema });
      if (options?.immediate) autoSaveImmediateRef.current = true;
    },
    [draftSettings, pushHistory],
  );

  const applyPageResult = useCallback((page: PageApi) => {
    const schema = normalizeStudioHomeSchema(
      clone(page.schema),
      page.slug,
      draftSettingsRef.current,
    );
    const nextPage = { ...page, schema };
    activePageRef.current = nextPage;
    savedSchemaRef.current = schema;
    draftSchemaRef.current = clone(schema);
    setActivePage(nextPage);
    setSavedSchema(schema);
    setDraftSchema(clone(schema));
    setPages((list) =>
      list.map((item) => (item.id === page.id ? pageSummaryFromApi(page, item) : item)),
    );
  }, []);

  const saveSettingsIfDirty = useCallback(async (): Promise<boolean> => {
    const saved = savedSettingsRef.current;
    const draft = draftSettingsRef.current;
    if (!saved || !draft) throw new Error('设置尚未加载。');
    const draftSnapshot = clone(draft);
    const patch = settingsPatch(saved, draft);
    if (Object.keys(patch).length === 0) return false;
    const latest = await apiJson<{ settings: AdminSiteSettings }>('/api/admin/settings');
    for (const key of Object.keys(patch) as SettingKey[]) {
      if (JSON.stringify(latest.settings[key]) !== JSON.stringify(saved[key])) {
        throw new Error(`设置项「${key}」已被原后台或其他会话更新，请刷新 Studio 后再保存（当前草稿已保留）。`);
      }
    }
    const result = await apiJson<{ settings: AdminSiteSettings }>('/api/admin/settings', {
      method: 'PUT',
      csrfToken,
      body: JSON.stringify(patch),
    });
    savedSettingsRef.current = result.settings;
    setSavedSettings(result.settings);
    if (JSON.stringify(draftSettingsRef.current) === JSON.stringify(draftSnapshot)) {
      draftSettingsRef.current = result.settings;
      setDraftSettings(result.settings);
    }
    return true;
  }, [csrfToken]);

  const saveSchemaSnapshot = useCallback(
    (schemaSnapshot: PageSchema, options: { title?: string; adopt?: boolean } = {}): Promise<PageApi> => {
      const targetId = activePageRef.current?.id;
      if (!targetId) return Promise.reject(new Error('请先创建或选择一个页面。'));
      const task = draftSaveChainRef.current.then(async () => {
        const currentActive = activePageRef.current;
        if (!currentActive || currentActive.id !== targetId) {
          throw new Error('页面已切换，本次草稿未保存到新页面。');
        }
        if (!options.adopt && JSON.stringify(schemaSnapshot) === JSON.stringify(savedSchemaRef.current)) {
          return currentActive;
        }
        const latest = await apiJson<{ page: PageApi }>(`/api/pages/${encodeURIComponent(targetId)}`);
        if (
          currentActive.currentRevisionId &&
          latest.page.currentRevisionId &&
          latest.page.currentRevisionId !== currentActive.currentRevisionId
        ) {
          throw new Error('该页面已在原后台或其他会话更新，请重新打开 Studio 后再保存（当前草稿已保留）。');
        }
        const result = await apiJson<{ page: PageApi }>(`/api/pages/${encodeURIComponent(targetId)}`, {
          method: 'PUT',
          csrfToken,
          body: JSON.stringify({ title: options.title ?? currentActive.title, schema: schemaSnapshot }),
        });
        const serverSchema = clone(result.page.schema);
        activePageRef.current = result.page;
        savedSchemaRef.current = serverSchema;
        setActivePage(result.page);
        setSavedSchema(serverSchema);
        setPages((list) =>
          list.map((item) => (item.id === result.page.id ? pageSummaryFromApi(result.page, item) : item)),
        );
        if (options.adopt || JSON.stringify(draftSchemaRef.current) === JSON.stringify(schemaSnapshot)) {
          const next = clone(serverSchema);
          draftSchemaRef.current = next;
          setDraftSchema(next);
        }
        return result.page;
      });
      draftSaveChainRef.current = task.then(
        () => undefined,
        () => undefined,
      );
      return task;
    },
    [csrfToken],
  );

  const persistDraft = useCallback((): Promise<PageApi | null> => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (draftSaveWorkerRef.current) {
      return draftSaveWorkerRef.current.promise;
    }
    const currentPage = activePageRef.current;
    if (!currentPage) return Promise.resolve(null);
    if (JSON.stringify(draftSchemaRef.current) === JSON.stringify(savedSchemaRef.current)) {
      if (autoSaveErrorRef.current) {
        autoSaveErrorRef.current = null;
        setError(null);
      }
      return Promise.resolve(currentPage);
    }
    const run = (async () => {
      setAutoSaving(true);
      try {
        let lastPage: PageApi | null = null;
        let savedAny = false;
        for (;;) {
          const page = activePageRef.current;
          if (!page) return lastPage;
          const snapshot = clone(draftSchemaRef.current);
          if (JSON.stringify(snapshot) === JSON.stringify(savedSchemaRef.current)) {
            if (autoSaveErrorRef.current) {
              autoSaveErrorRef.current = null;
              setError(null);
            }
            if (savedAny) setReloadToken((token) => token + 1);
            return lastPage ?? page;
          }
          const result = await saveSchemaSnapshot(snapshot);
          lastPage = result;
          savedAny = true;
          if (JSON.stringify(draftSchemaRef.current) === JSON.stringify(snapshot)) {
            if (autoSaveErrorRef.current) {
              autoSaveErrorRef.current = null;
              setError(null);
            }
            setReloadToken((token) => token + 1);
            return result;
          }
        }
      } catch (caught) {
        const message = messageOf(caught);
        autoSaveErrorRef.current = message;
        setError(message);
        throw caught;
      } finally {
        setAutoSaving(false);
        draftSaveWorkerRef.current = null;
      }
    })();
    draftSaveWorkerRef.current = { promise: run };
    return run;
  }, [saveSchemaSnapshot]);

  const scheduleAutoSave = useCallback(
    (delay = 550) => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
      autoSaveTimerRef.current = window.setTimeout(() => {
        autoSaveTimerRef.current = null;
        void persistDraft().catch(() => {});
      }, delay);
    },
    [persistDraft],
  );

  const flushPendingDraft = useCallback(() => persistDraft(), [persistDraft]);

  const flushPendingDraftQuiet = useCallback(() => {
    if (!activePageRef.current) return;
    if (JSON.stringify(draftSchemaRef.current) === JSON.stringify(savedSchemaRef.current)) return;
    void flushPendingDraft().catch(() => {});
  }, [flushPendingDraft]);

  const selectComponent = useCallback(
    (nextSelection: Selection) => {
      setSelection(nextSelection);
      flushPendingDraftQuiet();
    },
    [flushPendingDraftQuiet],
  );

  useEffect(() => {
    if (!activePage || !dirtySchema) return;
    const delay = autoSaveImmediateRef.current ? 0 : 550;
    autoSaveImmediateRef.current = false;
    scheduleAutoSave(delay);
  }, [activePage, dirtySchema, draftSchema, scheduleAutoSave]);

  const setSetting = useCallback(
    (key: FieldKey, value: string) => {
      if (!draftSettings) return;
      if (activeLocaleKey && isLocaleCopyField(key)) {
        const localeCopy = {
          ...draftSettings.localeSettings[activeLocaleKey],
          [key]: value,
        };
        commitSettings({
          ...draftSettings,
          localeSettings: {
            ...draftSettings.localeSettings,
            [activeLocaleKey]: localeCopy,
          },
        });
        return;
      }
      commitSettings({ ...draftSettings, [key]: value });
    },
    [activeLocaleKey, commitSettings, draftSettings, isLocaleCopyField],
  );

  const updateSocial = useCallback(
    (index: number, patch: Partial<AdminSocialLink>) => {
      if (!draftSettings) return;
      const socialLinks = draftSettings.socialLinks.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item,
      );
      commitSettings({ ...draftSettings, socialLinks });
    },
    [commitSettings, draftSettings],
  );

  const toggleHomeDefaultModule = useCallback(
    (id: HomeDefaultModuleId) => {
      if (!draftSettings) return;
      const isHome = activePage?.slug === HOME_MODULES_SLUG;
      const hidden = new Set(
        isHome ? (draftSchema.homeHidden ?? draftSettings.homeHiddenModules) : draftSettings.homeHiddenModules,
      );
      const willHide = !hidden.has(id);
      if (willHide && isHome) {
        const otherVisibleDefaults = HOME_DEFAULT_MODULE_IDS.filter(
          (item) => item !== id && !hidden.has(item),
        ).length;
        if (draftSchema.sections.length + otherVisibleDefaults === 0) {
          setError('至少保留一个组件。');
          return;
        }
      }
      if (willHide) hidden.add(id);
      else hidden.delete(id);
      const nextHidden = HOME_DEFAULT_MODULE_IDS.filter((item) => hidden.has(item));
      if (isHome) {
        commitSchema({ ...draftSchema, homeHidden: nextHidden }, { immediate: true });
      } else {
        commitSettings({ ...draftSettings, homeHiddenModules: nextHidden });
      }
    },
    [
      activePage?.slug,
      commitSchema,
      commitSettings,
      draftSchema,
      draftSettings,
    ],
  );

  const applyHomeComponentOrder = useCallback(
    (entries: HomeComponentEntry[]) => {
      if (!draftSettings) return;
      const isHome = activePage?.slug === HOME_MODULES_SLUG;
      const nextSections = entries
        .filter((entry): entry is Extract<HomeComponentEntry, { kind: 'section' }> => entry.kind === 'section')
        .map((entry) => draftSchema.sections[entry.index])
        .filter((section): section is PageSchema['sections'][number] => Boolean(section));
      if (nextSections.length !== draftSchema.sections.length) return;
      const nextSchema: PageSchema = { ...draftSchema, sections: nextSections };
      if (isHome) {
        const currentOrder = normalizeHomeModuleOrder(
          draftSchema.homeOrder,
          draftSchema.sections.length,
          draftSettings.homeModuleLayout,
        );
        const nextOrder: HomeModuleOrderItem[] = [];
        const included = new Set<HomeDefaultModuleId>();
        let sectionsSeen = 0;
        for (const entry of entries) {
          if (entry.kind === 'section') {
            sectionsSeen += 1;
            continue;
          }
          nextOrder.push({ id: entry.id, afterSection: sectionsSeen });
          included.add(entry.id);
        }
        for (const item of currentOrder) {
          if (included.has(item.id)) continue;
          nextOrder.push({
            id: item.id,
            afterSection: Math.min(item.afterSection, nextSections.length),
          });
        }
        nextSchema.homeOrder = nextOrder;
      }
      commitSchema(nextSchema);
      setSelection((current) => {
        if (current.kind !== 'module') return current;
        const section = draftSchema.sections[current.index];
        if (!section) return current;
        const nextIndex = nextSections.indexOf(section);
        return nextIndex >= 0 ? { kind: 'module', index: nextIndex } : { kind: 'blank' };
      });
    },
    [activePage?.slug, commitSchema, draftSchema, draftSettings],
  );

  const moveHomeComponent = useCallback(
    (entry: HomeComponentEntry, direction: -1 | 1) => {
      if (!draftSettings) return;
      const entries = studioHomeComponents(
        draftSchema,
        draftSettings,
        activePage?.slug === HOME_MODULES_SLUG,
      );
      const fromIndex = entries.findIndex(
        (item) => homeComponentKey(item) === homeComponentKey(entry),
      );
      const targetIndex = fromIndex + direction;
      if (fromIndex < 0 || targetIndex < 0 || targetIndex >= entries.length) return;
      const next = [...entries];
      const [current] = next.splice(fromIndex, 1);
      if (!current) return;
      next.splice(targetIndex, 0, current);
      applyHomeComponentOrder(next);
    },
    [activePage?.slug, applyHomeComponentOrder, draftSchema, draftSettings],
  );

  const reorderHomeComponent = useCallback(
    (draggedKey: string, targetKey: string, after: boolean): HomeComponentEntry | null => {
      if (!draftSettings) return null;
      const entries = studioHomeComponents(
        draftSchema,
        draftSettings,
        activePage?.slug === HOME_MODULES_SLUG,
      );
      const moved = moveHomeComponentEntries(entries, draggedKey, targetKey, after);
      if (!moved) return null;
      applyHomeComponentOrder(moved.entries);
      const dragged = moved.dragged;
      if (dragged.kind === 'default') return dragged;
      const nextIndex = moved.entries
        .filter((entry) => entry.kind === 'section')
        .findIndex((entry) => entry.index === dragged.index);
      return nextIndex >= 0 ? { kind: 'section', index: nextIndex } : dragged;
    },
    [activePage?.slug, applyHomeComponentOrder, draftSchema, draftSettings],
  );

  const addSocial = useCallback(() => {
    if (!draftSettings || draftSettings.socialLinks.length >= 24) return;
    commitSettings({
      ...draftSettings,
      socialLinks: [
        ...draftSettings.socialLinks,
        { label: 'New link', url: 'https://example.com', icon: 'mail', visible: true },
      ],
    });
  }, [commitSettings, draftSettings]);

  const moveSocial = useCallback(
    (index: number, direction: -1 | 1) => {
      if (!draftSettings) return;
      const next = [...draftSettings.socialLinks];
      const target = index + direction;
      if (target < 0 || target >= next.length) return;
      const [item] = next.splice(index, 1);
      if (!item) return;
      next.splice(target, 0, item);
      commitSettings({ ...draftSettings, socialLinks: next });
    },
    [commitSettings, draftSettings],
  );

  const removeSocial = useCallback(
    (index: number) => {
      if (!draftSettings) return;
      commitSettings({
        ...draftSettings,
        socialLinks: draftSettings.socialLinks.filter((_, itemIndex) => itemIndex !== index),
      });
    },
    [commitSettings, draftSettings],
  );

  const commitFocus = useCallback(
    (focus: AdminFocusItem[]) => {
      if (!draftSettings) return;
      if (activeLocaleKey) {
        commitSettings({
          ...draftSettings,
          localeSettings: {
            ...draftSettings.localeSettings,
            [activeLocaleKey]: { ...draftSettings.localeSettings[activeLocaleKey], focus },
          },
        });
        return;
      }
      commitSettings({ ...draftSettings, focus });
    },
    [activeLocaleKey, commitSettings, draftSettings],
  );

  const updateFocus = useCallback(
    (index: number, patch: Partial<AdminFocusItem>) => {
      commitFocus(effectiveFocus.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)));
    },
    [commitFocus, effectiveFocus],
  );

  const addFocus = useCallback(() => {
    if (!draftSettings || effectiveFocus.length >= 12) return;
    commitFocus([...effectiveFocus, { label: '新主题' }]);
  }, [commitFocus, draftSettings, effectiveFocus]);

  const moveFocus = useCallback(
    (index: number, direction: -1 | 1) => {
      const next = [...effectiveFocus];
      const target = index + direction;
      if (target < 0 || target >= next.length) return;
      const [item] = next.splice(index, 1);
      if (!item) return;
      next.splice(target, 0, item);
      commitFocus(next);
    },
    [commitFocus, effectiveFocus],
  );

  const removeFocus = useCallback(
    (index: number) => {
      if (activeLocaleKey && effectiveFocus.length <= 1) return;
      commitFocus(effectiveFocus.filter((_, itemIndex) => itemIndex !== index));
    },
    [activeLocaleKey, commitFocus, effectiveFocus],
  );

  const commitNavigation = useCallback(
    (navigation: AdminNavigationItem[]) => {
      if (!draftSettings) return;
      if (activeLocaleKey) {
        commitSettings({
          ...draftSettings,
          localeSettings: {
            ...draftSettings.localeSettings,
            [activeLocaleKey]: { ...draftSettings.localeSettings[activeLocaleKey], navigation },
          },
        });
        return;
      }
      commitSettings({ ...draftSettings, navigation });
    },
    [activeLocaleKey, commitSettings, draftSettings],
  );

  const updateNavigation = useCallback(
    (index: number, patch: Partial<AdminNavigationItem>) => {
      commitNavigation(
        effectiveNavigation.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
      );
    },
    [commitNavigation, effectiveNavigation],
  );

  const addNavigation = useCallback(() => {
    if (!draftSettings || effectiveNavigation.length >= 20) return;
    commitNavigation([...effectiveNavigation, { label: 'New item', href: '/' }]);
  }, [commitNavigation, draftSettings, effectiveNavigation]);

  const moveNavigation = useCallback(
    (index: number, direction: -1 | 1) => {
      const next = [...effectiveNavigation];
      const target = index + direction;
      if (target < 0 || target >= next.length) return;
      const [item] = next.splice(index, 1);
      if (!item) return;
      next.splice(target, 0, item);
      commitNavigation(next);
    },
    [commitNavigation, effectiveNavigation],
  );

  const removeNavigation = useCallback(
    (index: number) => {
      if (activeLocaleKey && effectiveNavigation.length <= 1) return;
      commitNavigation(effectiveNavigation.filter((_, itemIndex) => itemIndex !== index));
    },
    [activeLocaleKey, commitNavigation, effectiveNavigation],
  );

  const updateSection = useCallback(
    (
      index: number,
      patch:
        | Partial<HeroSection>
        | Partial<RichSection>
        | Partial<ChartSection>
        | Partial<FeatureGridSection>
        | Partial<CalloutSection>
        | Partial<StepsSection>
        | Partial<FaqSection>
        | Partial<BookListSection>
        | Partial<FriendLinksSection>
        | Partial<CardListSection>
        | Partial<MediaGallerySection>
        | Partial<MediaShowcaseSection>
        | Partial<CommentsSection>
        | SectionLayoutPatch,
      options?: { immediate?: boolean },
    ) => {
      if (!draftSchema.sections[index]) return;
      const sections = draftSchema.sections.map((section, sectionIndex) =>
        sectionIndex === index
          ? ({ ...section, ...patch } as unknown as PageSchema['sections'][number])
          : section,
      );
      commitSchema({ ...draftSchema, sections }, options);
    },
    [commitSchema, draftSchema],
  );

  const updateChartRow = useCallback(
    (index: number, rowIndex: number, patch: Partial<ChartSection['data'][number]>) => {
      const section = draftSchema.sections[index];
      if (!section || section.type !== 'chart') return;
      const data = section.data.map((row, itemIndex) =>
        itemIndex === rowIndex ? { ...row, ...patch } : row,
      );
      updateSection(index, { data });
    },
    [draftSchema, updateSection],
  );

  const addChartRow = useCallback(
    (index: number) => {
      const section = draftSchema.sections[index];
      if (!section || section.type !== 'chart' || section.data.length >= 12) return;
      updateSection(index, {
        data: [...section.data, { label: `项目 ${section.data.length + 1}`, value: 0 }],
      });
    },
    [draftSchema, updateSection],
  );

  const removeChartRow = useCallback(
    (index: number, rowIndex: number) => {
      const section = draftSchema.sections[index];
      if (!section || section.type !== 'chart' || section.data.length <= 1) return;
      updateSection(index, { data: section.data.filter((_, itemIndex) => itemIndex !== rowIndex) });
    },
    [draftSchema, updateSection],
  );

  const removeModule = useCallback(
    (index: number) => {
      const isHome = activePage?.slug === HOME_MODULES_SLUG;
      const sectionCount = draftSchema.sections.length;
      const hidden = new Set(
        draftSchema.homeHidden ?? draftSettings?.homeHiddenModules ?? [],
      );
      const visibleDefaultCount = isHome
        ? HOME_DEFAULT_MODULE_IDS.filter((id) => !hidden.has(id)).length
        : 0;
      if (sectionCount + visibleDefaultCount <= 1) {
        setError('至少保留一个组件。');
        return;
      }
      const nextSections = draftSchema.sections.filter(
        (_, sectionIndex) => sectionIndex !== index,
      );
      const nextSchema: PageSchema = { ...draftSchema, sections: nextSections };
      if (isHome) {
        const order = normalizeHomeModuleOrder(
          draftSchema.homeOrder,
          sectionCount,
          draftSettings?.homeModuleLayout,
        );
        nextSchema.homeOrder = order.map((item) => ({
          id: item.id,
          afterSection: Math.min(
            item.afterSection > index ? item.afterSection - 1 : item.afterSection,
            nextSections.length,
          ),
        }));
      }
      commitSchema(nextSchema, { immediate: true });
      setSelection({ kind: 'blank' });
      setError(null);
    },
    [activePage?.slug, commitSchema, draftSchema, draftSettings],
  );

  const duplicateModule = useCallback(
    (index: number) => {
      const section = draftSchema.sections[index];
      if (!section || !isResizableSection(section)) return;
      if (section.type === 'comments') {
        setError('每个页面只能有一个评论区，不能复制。');
        return;
      }
      if (draftSchema.sections.length >= 20) {
        setError('页面最多支持 20 个模块。');
        return;
      }
      const copy = {
        ...clone(section),
        title: `${section.title ?? '模块'}（副本）`,
      } as PageSection;
      const insertion = index + 1;
      const sections = [
        ...draftSchema.sections.slice(0, insertion),
        copy,
        ...draftSchema.sections.slice(insertion),
      ];
      const nextSchema: PageSchema = { ...draftSchema, sections };
      if (activePage?.slug === HOME_MODULES_SLUG) {
        const order = normalizeHomeModuleOrder(
          draftSchema.homeOrder,
          draftSchema.sections.length,
          draftSettings?.homeModuleLayout,
        );
        nextSchema.homeOrder = order.map((item) => ({
          id: item.id,
          afterSection: Math.min(
            item.afterSection >= insertion ? item.afterSection + 1 : item.afterSection,
            sections.length,
          ),
        }));
      }
      commitSchema(nextSchema, { immediate: true });
      setSelection({ kind: 'module', index: index + 1 });
    },
    [activePage?.slug, commitSchema, draftSchema, draftSettings],
  );

  const moveModule = useCallback(
    (index: number, direction: -1 | 1) => {
      moveHomeComponent({ kind: 'section', index }, direction);
    },
    [moveHomeComponent],
  );

  const addModule = useCallback(
    (typeId: (typeof MODULE_TYPES)[number]['id']) => {
      if (draftSchema.sections.length >= 20) {
        setError('页面最多支持 20 个模块。');
        return;
      }
      if (typeId === 'comments') {
        if (draftSchema.sections.some((section) => section.type === 'comments')) {
          setError('每个页面只能添加一个评论区。');
          return;
        }
        if (!draftSettings?.gitalk.configured || !draftSettings.gitalk.enabled) {
          setError('请先在后台 Settings → 评论 中配置并启用 Gitalk，再添加评论区。');
          return;
        }
      }
      const definition = MODULE_TYPES.find((item) => item.id === typeId) ?? MODULE_TYPES[0];
      const index = draftSchema.sections.length;
      let structured:
        | ChartSection
        | FeatureGridSection
        | CalloutSection
        | StepsSection
        | FaqSection
        | BookListSection
        | FriendLinksSection
        | CardListSection
        | MediaGallerySection
        | MediaShowcaseSection
        | CommentsSection
        | null = null;
      if (definition.id === 'chart') {
        structured = {
          type: 'chart',
          title: definition.title,
          chartType: 'bar',
          data: [
            { label: '一月', value: 12 },
            { label: '二月', value: 18 },
            { label: '三月', value: 9 },
            { label: '四月', value: 24 },
          ],
          ...DEFAULT_SECTION_LAYOUT,
        };
      } else if (definition.id === 'featureGrid') {
        structured = {
          type: 'featureGrid',
          title: definition.title,
          features: [{ title: '功能 1', description: '在这里描述这个功能的用途。' }],
          ...DEFAULT_SECTION_LAYOUT,
        };
      } else if (definition.id === 'callout') {
        structured = {
          type: 'callout',
          title: definition.title,
          tone: 'info',
          body: '在这里填写提示内容。',
          ...DEFAULT_SECTION_LAYOUT,
        };
      } else if (definition.id === 'steps') {
        structured = {
          type: 'steps',
          title: definition.title,
          steps: [{ title: '步骤 1', description: '说明这一步要做什么。' }],
          ...DEFAULT_SECTION_LAYOUT,
        };
      } else if (definition.id === 'faq') {
        structured = {
          type: 'faq',
          title: definition.title,
          items: [{ question: '常见问题是什么？', answer: '在这里填写回答。' }],
          ...DEFAULT_SECTION_LAYOUT,
        };
      } else if (definition.id === 'bookList') {
        structured = {
          type: 'bookList',
          title: definition.title,
          books: [{ title: '新书 1' }],
          ...DEFAULT_SECTION_LAYOUT,
        };
      } else if (definition.id === 'friendLinks') {
        structured = {
          type: 'friendLinks',
          title: definition.title,
          links: [{ name: '新友链', url: 'https://example.com' }],
          ...DEFAULT_SECTION_LAYOUT,
        };
      } else if (definition.id === 'cardList') {
        structured = {
          type: 'cardList',
          title: definition.title,
          items: [{ title: '新卡片 1' }],
          ...DEFAULT_SECTION_LAYOUT,
        };
      } else if (definition.id === 'mediaGallery') {
        structured = {
          type: 'mediaGallery',
          title: definition.title,
          layout: 'grid',
          columns: 3,
          aspect: 'landscape',
          items: [{ type: 'image', src: '/favicon.svg', alt: '示例图片' }],
          ...DEFAULT_SECTION_LAYOUT,
        };
      } else if (definition.id === 'mediaShowcase') {
        structured = {
          type: 'mediaShowcase',
          title: definition.title,
          items: [
            {
              title: '新项目 1',
              description: '在这里填写项目或作品说明。',
              mediaType: 'image',
              src: '/favicon.svg',
              alt: '示例图片',
            },
          ],
          ...DEFAULT_SECTION_LAYOUT,
        };
      } else if (definition.id === 'comments') {
        // Title/description stay unset so the site renders the localized
        // default heading and note until the admin customizes them.
        structured = {
          type: 'comments',
          ...DEFAULT_SECTION_LAYOUT,
        };
      }
      if (structured) {
        commitSchema(
          {
            ...draftSchema,
            sections: [...draftSchema.sections, structured] as PageSchema['sections'],
          },
          { immediate: true },
        );
        setSelection({ kind: 'module', index });
        setError(null);
        setNotice(null);
        return;
      }
      const section: RichSection = {
        type: 'richText',
        title: definition.title,
        litexml: '<doc><p></p></doc>',
        moduleType: definition.id,
        ...DEFAULT_SECTION_LAYOUT,
      };
      commitSchema(
        {
          ...draftSchema,
          sections: [...draftSchema.sections, section] as PageSchema['sections'],
        },
        { immediate: true },
      );
      setSelection({ kind: 'module', index });
      setModuleEditor({ index, isNew: true });
      setError(null);
      setNotice(null);
    },
    [commitSchema, draftSchema, draftSettings],
  );

  const sendToFrame = useCallback((message: Record<string, unknown>) => {
    iframeRef.current?.contentWindow?.postMessage(
      { source: 'lumia-studio-parent', ...message },
      window.location.origin,
    );
  }, []);

  const restoreIframeScroll = useCallback(() => {
    const target = pendingIframeScrollRef.current ?? iframeScrollRef.current;
    if (!target) return;
    iframeScrollRef.current = { x: target.x, y: target.y };
    sendToFrame({ type: 'studio:scroll-to', x: target.x, y: target.y });
    pendingIframeScrollRef.current = null;
  }, [sendToFrame]);

  const attachIframeScroll = useCallback(
    (iframe: HTMLIFrameElement) => {
      iframeScrollCleanupRef.current?.();
      iframeScrollCleanupRef.current = null;
      let frameWindow: Window | null = null;
      try {
        frameWindow = iframe.contentWindow;
      } catch {
        return;
      }
      if (!frameWindow) return;
      const onScroll = () => {
        try {
          iframeScrollRef.current = {
            x: Math.max(0, frameWindow?.scrollX ?? 0),
            y: Math.max(0, frameWindow?.scrollY ?? 0),
          };
        } catch {
          return;
        }
        schedulePersistStudioView();
      };
      frameWindow.addEventListener('scroll', onScroll, { passive: true });
      iframeScrollCleanupRef.current = () => {
        try {
          frameWindow?.removeEventListener('scroll', onScroll);
        } catch {
          // The previous preview document may already be gone.
        }
      };
    },
    [schedulePersistStudioView],
  );

  const sendThemeToFrame = useCallback(() => {
    sendToFrame({ type: 'studio:set-theme', mode: readThemeModeFromRoot() });
  }, [sendToFrame]);

  useEffect(() => {
    window.addEventListener(THEME_EVENT, sendThemeToFrame);
    return () => window.removeEventListener(THEME_EVENT, sendThemeToFrame);
  }, [sendThemeToFrame]);

  const previewSettings = useMemo(() => {
    if (!draftSettings) return null;
    const name = fieldDisplayValue('siteName') || draftSettings.siteName;
    const brand = splitBrand(name);
    return {
      name,
      shortName: brand.shortName,
      brandSuffix: brand.brandSuffix,
      tagline: fieldDisplayValue('tagline'),
      bio: fieldDisplayValue('homeBio'),
      footerNote: fieldDisplayValue('footerNote'),
    };
  }, [draftSettings, fieldDisplayValue]);

  /** Resizable modules keep the canvas in sync with panel presets and undo. */
  const layoutModules = useMemo(
    () =>
      draftSchema.sections.flatMap((section, index) =>
        isResizableSection(section)
          ? [{ index, widthPercent: effectiveWidthPercent(section) }]
          : [],
      ),
    [draftSchema],
  );

  useEffect(() => {
    if (!previewSettings) return;
    const timer = window.setTimeout(() => {
      sendToFrame({ type: 'studio:preview-settings', settings: previewSettings });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [previewSettings, reloadToken, sendToFrame]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      sendToFrame({ type: 'studio:apply-layout', modules: layoutModules });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [layoutModules, reloadToken, sendToFrame]);

  const resizeModule = useCallback(
    (index: number, widthPercent: number) => {
      const section = draftSchema.sections[index];
      if (!section || !isResizableSection(section)) return;
      const percent = Math.min(100, Math.max(50, Math.round(widthPercent)));
      if (section.widthPercent === percent) return;
      updateSection(index, { widthPercent: percent }, { immediate: true });
    },
    [draftSchema, updateSection],
  );

  useEffect(() => {
    sendToFrame({ type: 'studio:set-mode', editing: mode === 'edit' });
  }, [mode, reloadToken, sendToFrame]);

  useEffect(() => {
    if (focusTick === 0 || selection.kind !== 'field') return;
    const element = document.getElementById('studio-field-input');
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      element.focus();
      element.select();
    }
  }, [focusTick, selection]);

  useEffect(() => {
    if (selection.kind !== 'page' || !activePage) return;
    setPageTitle(activePage.title);
    setPageSlug(activePage.slug);
    setPageDescription(draftSchema.description ?? '');
  }, [selection.kind, activePage, draftSchema.description]);

  const openPost = useCallback(
    async (postId: string) => {
      setPostLoading(postId);
      setPostError(null);
      try {
        const [postResult, modelsResult] = await Promise.all([
          apiJson<{ post: EditorPostApi }>(`/api/posts/${encodeURIComponent(postId)}`),
          apiJson<{ models: EditorAvailableModel[]; search?: WebSearchAvailability }>(
            '/api/ai/models',
          ),
        ]);
        const post = postResult.post;
        setTranslateModels(modelsResult.models ?? []);
        if (modelsResult.search) setSearchAvailability(modelsResult.search);
        setPostEditor({
          post: {
            id: post.id,
            title: post.title,
            slug: post.slug,
            locale: post.locale,
            translationGroupId: post.translationGroupId,
            status: post.status,
            lexicalState: post.lexicalState,
            litexml: post.litexml,
            markdown: post.markdown,
            metadata: post.metadata,
            version: post.version,
            updatedAt: post.updatedAt,
            publishedAt: post.publishedAt,
            hasUnpublishedChanges: post.hasUnpublishedChanges,
            currentRevisionId: post.currentRevisionId,
            publishedRevisionId: post.publishedRevisionId,
            taxonomy: post.taxonomy ?? { category: null, tags: [] },
            translations: post.translations ?? [],
          },
          models: modelsResult.models ?? [],
        });
      } catch (caught) {
        setPostError(messageOf(caught));
      } finally {
        setPostLoading(null);
      }
    },
    [],
  );

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data as
        | {
            source?: string;
            type?: string;
            target?: Selection;
            edit?: boolean;
            index?: number;
            postId?: string;
            widthPercent?: number;
          }
        | null;
      if (!data || data.source !== 'lumia-studio-frame') return;
      if (data.type === 'studio:select' && data.target) {
        selectComponent(
          data.target.kind === 'field' && data.target.field === 'focus'
            ? { kind: 'focus' }
            : data.target,
        );
        if (data.edit) setFocusTick((tick) => tick + 1);
      } else if (data.type === 'studio:resize-module' && typeof data.index === 'number' && typeof data.widthPercent === 'number') {
        resizeModule(data.index, data.widthPercent);
      } else if (data.type === 'studio:open-module' && typeof data.index === 'number') {
        if (draftSchemaRef.current.sections[data.index]?.type === 'richText') {
          setModuleEditor({ index: data.index, isNew: false });
        }
        selectComponent({ kind: 'module', index: data.index });
      } else if (data.type === 'studio:open-post' && data.postId) {
        void openPost(data.postId);
      } else if (data.type === 'studio:ready') {
        sendToFrame({ type: 'studio:set-mode', editing: mode === 'edit' });
        sendToFrame({ type: 'studio:apply-layout', modules: layoutModules });
        if (previewSettings) sendToFrame({ type: 'studio:preview-settings', settings: previewSettings });
        sendThemeToFrame();
        restoreIframeScroll();
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [
    layoutModules,
    mode,
    openPost,
    previewSettings,
    resizeModule,
    restoreIframeScroll,
    selectComponent,
    sendThemeToFrame,
    sendToFrame,
  ]);

  const handleSave = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    const hadDirtySchema =
      Boolean(activePageRef.current) &&
      JSON.stringify(draftSchemaRef.current) !== JSON.stringify(savedSchemaRef.current);
    try {
      await flushPendingDraft();
      const settingsSaved = await saveSettingsIfDirty();
      if (!hadDirtySchema || settingsSaved) setReloadToken((token) => token + 1);
      const page = activePageRef.current;
      if (hadDirtySchema && page) {
        setNotice(`已保存页面草稿（v${page.version}），点击发布后才会公开。`);
      } else if (settingsSaved) {
        setNotice('全局设置已保存并立即生效。');
      } else {
        setNotice('已保存。');
      }
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };

  const handlePublish = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await flushPendingDraft();
      await saveSettingsIfDirty();
      const page = activePageRef.current;
      if (!page) {
        setReloadToken((token) => token + 1);
        setNotice('全局设置已保存并立即生效；当前没有可发布的页面。');
        return;
      }
      const result = await apiJson<{ page: PageApi }>(
        `/api/pages/${encodeURIComponent(page.id)}/publish`,
        { method: 'POST', csrfToken },
      );
      applyPageResult(result.page);
      setReloadToken((token) => token + 1);
      setNotice(`已发布 v${result.page.version}，前台页面现在读取这份内容。`);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };

  const openPage = useCallback(
    async (id: string) => {
      if (id === activePageRef.current?.id) return;
      setNotice(null);
      try {
        await flushPendingDraft();
      } catch {
        return;
      }
      await loadPage(id);
    },
    [flushPendingDraft, loadPage],
  );

  const createPage = async () => {
    const title = newTitle.trim();
    if (!title) {
      setError('请输入页面名称。');
      return;
    }
    setCreateBusy(true);
    setError(null);
    setNotice(null);
    try {
      await flushPendingDraft();
      const result = await apiJson<{ page: PageApi }>('/api/pages', {
        method: 'POST',
        csrfToken,
        body: JSON.stringify({
          title,
          locale: savedSettings?.multilingualEnabled === false ? DEFAULT_LOCALE : newLocale,
          ...(newSlug.trim() ? { slug: newSlug.trim().toLowerCase() } : {}),
          ...(newTemplate !== 'blank' ? { template: newTemplate } : {}),
        }),
      });
      setPages((list) => [pageSummaryFromApi(result.page), ...list]);
      setNewTitle('');
      setNewSlug('');
      setNewLocale(DEFAULT_LOCALE);
      setNewTemplate('blank');
      setCreateOpen(false);
      await loadPage(result.page.id);
      const createdLocale = result.page.locale ?? newLocale;
      const createdPath = localizePath(`/pages/${result.page.slug}`, createdLocale);
      setNotice(`已创建页面草稿：${result.page.title}（${createdPath}，${LOCALE_META[createdLocale].label}）。`);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setCreateBusy(false);
    }
  };

  const savePageMeta = async () => {
    const current = activePageRef.current;
    if (!current) return;
    const title = pageTitle.trim();
    if (!title) {
      setError('页面名称不能为空。');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await flushPendingDraft();
      const pageNow = activePageRef.current;
      if (!pageNow) return;
      const schema: PageSchema = { ...clone(draftSchemaRef.current), title };
      if (pageDescription.trim()) schema.description = pageDescription.trim();
      else delete schema.description;
      const slug = pageSlug.trim().toLowerCase();
      const result = await apiJson<{ page: PageApi }>(`/api/pages/${encodeURIComponent(pageNow.id)}`, {
        method: 'PUT',
        csrfToken,
        body: JSON.stringify({
          title,
          schema,
          ...(slug && slug !== pageNow.slug && pageNow.slug !== HOME_MODULES_SLUG ? { slug } : {}),
        }),
      });
      applyPageResult(result.page);
      setReloadToken((token) => token + 1);
      setNotice(`页面信息已保存，当前修订 v${result.page.version}。`);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };

  const duplicatePage = async () => {
    if (!activePageRef.current) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await flushPendingDraft();
      const pageNow = activePageRef.current;
      if (!pageNow) return;
      const copyTitle = `${pageNow.title} (copy)`;
      const result = await apiJson<{ page: PageApi }>('/api/pages', {
        method: 'POST',
        csrfToken,
        body: JSON.stringify({
          title: copyTitle,
          locale: pageNow.locale ?? activeLocale,
          schema: { ...clone(draftSchemaRef.current), title: copyTitle },
        }),
      });
      setPages((list) => [pageSummaryFromApi(result.page), ...list]);
      await loadPage(result.page.id);
      setNotice(`已复制为：${result.page.title}。`);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };

  const availableTranslateModels = translateModels.filter((model) => model.available);
  const selectedTranslateModel =
    availableTranslateModels.find((model) => toTranslateModelKey(model) === translateModelKey) ??
    availableTranslateModels[0] ??
    null;
  const searchAvailable = searchAvailability.available === true;

  const waitForPageTranslationJob = async (
    pageId: string,
    jobId: string,
  ): Promise<PageTranslationJobView> => {
    const deadline = Date.now() + 5 * 60_000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => window.setTimeout(resolve, 1200));
      let result: { jobs: PageTranslationJobView[] };
      try {
        result = await apiJson<{ jobs: PageTranslationJobView[] }>(
          `/api/pages/${encodeURIComponent(pageId)}/translate`,
        );
      } catch (caught) {
        if (Date.now() < deadline) continue;
        throw caught;
      }
      const job = (result.jobs ?? []).find((entry) => entry.id === jobId);
      if (!job) throw new Error('翻译任务未找到，请稍后在语言版本区重试。');
      if (job.status === 'completed') return job;
      if (job.status === 'failed') throw new Error(job.errorMessage || 'AI 翻译失败。');
    }
    throw new Error('翻译仍在后台进行，请稍后返回本页查看语言版本。');
  };

  const createPageTranslation = async (targetLocale: Locale, mode: 'copy' | 'ai' = 'copy') => {
    const current = activePageRef.current;
    if (!current) return;
    if (mode === 'ai' && !selectedTranslateModel) {
      setError('当前没有可用 AI 模型，请先在 AI 设置中配置 Provider 与密钥。');
      return;
    }
    setBusy(true);
    setPageTranslateBusy({ locale: targetLocale, mode });
    setError(null);
    setNotice(null);
    try {
      await flushPendingDraft();
      const source = activePageRef.current ?? current;
      if (mode === 'copy') {
        const result = await apiJson<{ page: PageApi; created: boolean }>(
          `/api/pages/${encodeURIComponent(source.id)}/translations`,
          {
            method: 'POST',
            csrfToken,
            body: JSON.stringify({ locale: targetLocale }),
          },
        );
        setPages((list) => {
          const summary = pageSummaryFromApi(result.page);
          const exists = list.some((item) => item.id === summary.id);
          return exists
            ? list.map((item) => (item.id === summary.id ? summary : item))
            : [summary, ...list];
        });
        const loaded = await loadPage(result.page.id);
        if (loaded) {
          setNotice(
            result.created
              ? `已创建 ${LOCALE_META[targetLocale].label} 译文草稿（${localizePath(`/pages/${result.page.slug}`, targetLocale)}）。`
              : `已打开现有的 ${LOCALE_META[targetLocale].label} 译文。`,
          );
        }
        return;
      }
      if (!selectedTranslateModel) return;

      // Enqueue a durable background job and poll its status. The model call
      // never blocks this HTTP request, so the editor stays responsive even
      // while a long page translation is running.
      const queued = await apiJson<{ job: PageTranslationJobView }>(
        `/api/pages/${encodeURIComponent(source.id)}/translate`,
        {
          method: 'POST',
          csrfToken,
          body: JSON.stringify({
            locale: targetLocale,
            providerId: selectedTranslateModel.providerId,
            modelId: selectedTranslateModel.modelId,
            optimize: translateOptimize,
            useSearch: searchAvailable && translateSearch,
            ...(translateInstructions.trim()
              ? { instructions: translateInstructions.trim() }
              : {}),
          }),
        },
      );
      setNotice(
        `AI 翻译已开始（${LOCALE_META[targetLocale].label}），完成后会自动打开译文。`,
      );
      const finished = await waitForPageTranslationJob(source.id, queued.job.id);
      if (!finished.targetPostId) throw new Error('翻译完成但未找到译文页面。');
      try {
        const pagesResult = await apiJson<{ pages: PageSummary[] }>('/api/pages?limit=100');
        setPages(pagesResult.pages);
      } catch {
        // Opening the finished translation is still useful without the list refresh.
      }
      const loaded = await loadPage(finished.targetPostId);
      if (loaded) {
        setNotice(
          `已生成 ${LOCALE_META[targetLocale].label} AI 译文草稿。`,
        );
      }
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
      setPageTranslateBusy(null);
    }
  };

  const attachOtherPage = async (target: PageSummary) => {
    const current = activePageRef.current;
    if (!current || busy || attachBusyId) return;
    setBusy(true);
    setAttachBusyId(target.id);
    setError(null);
    setNotice(null);
    try {
      await flushPendingDraft();
      await apiJson(`/api/pages/${encodeURIComponent(current.id)}/translation-attach`, {
        method: 'POST',
        csrfToken,
        body: JSON.stringify({ targetId: target.id }),
      });
      await refreshAfterPilotChange();
      setNotice(
        `已将「${target.title || '未命名页面'}」关联为当前翻译组的${
          LOCALE_META[target.locale ?? DEFAULT_LOCALE].label
        }译文。`,
      );
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
      setAttachBusyId(null);
    }
  };

  const deleteActivePage = async () => {
    const current = activePageRef.current;
    if (!current) return;
    const warning =
      current.slug === HOME_MODULES_SLUG
        ? '这是首页内容页。删除后首页模块内容将消失，且不会自动恢复。确定删除吗？'
        : `确定删除页面「${current.title}」吗？此操作不可撤销。`;
    if (!window.confirm(warning)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      if (draftSaveWorkerRef.current) {
        await draftSaveWorkerRef.current.promise.catch(() => undefined);
      }
      await apiJson<{ deleted: boolean }>(`/api/pages/${encodeURIComponent(current.id)}`, {
        method: 'DELETE',
        csrfToken,
      });
      const remaining = pages.filter((page) => page.id !== current.id);
      setPages(remaining);
      activePageRef.current = null;
      savedSchemaRef.current = emptySchema();
      draftSchemaRef.current = emptySchema();
      autoSaveErrorRef.current = null;
      setActivePage(null);
      setSavedSchema(emptySchema());
      setDraftSchema(emptySchema());
      setModuleEditor(null);
      historyRef.current = {
        items: [{ settings: draftSettingsRef.current, schema: emptySchema() }],
        index: 0,
      };
      setHistoryTick((tick) => tick + 1);
      setSelection({ kind: 'blank' });
      setNotice('页面已删除。');
      const next = remaining[0];
      if (next) await loadPage(next.id);
      else {
        window.history.replaceState(null, '', '/admin/studio');
        setReloadToken((token) => token + 1);
      }
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };

  const openJsonView = () => {
    setJsonText(JSON.stringify(draftSchema, null, 2));
    setJsonError(null);
    setLayoutView('json');
    setSelection({ kind: 'blank' });
  };

  const applyJson = (persist: boolean) => {
    let parsed: PageSchema;
    try {
      const value = JSON.parse(jsonText) as unknown;
      if (!value || typeof value !== 'object' || !Array.isArray((value as { sections?: unknown }).sections)) {
        throw new Error('Schema 必须是包含 sections 数组的对象。');
      }
      parsed = value as PageSchema;
    } catch (caught) {
      setJsonError(messageOf(caught));
      return;
    }
    setJsonError(null);
    setJsonText(JSON.stringify(parsed, null, 2));
    commitSchema(parsed, { immediate: persist });
    if (!persist) {
      setNotice('JSON 已应用到草稿，正在自动保存。');
      return;
    }
    void (async () => {
      setBusy(true);
      try {
        const page = await flushPendingDraft();
        const saved = page ?? activePageRef.current;
        setJsonText(JSON.stringify(saved?.schema ?? draftSchemaRef.current, null, 2));
        setNotice(`JSON 已保存为草稿 v${saved?.version ?? 1}。`);
      } catch (caught) {
        setJsonError(messageOf(caught));
      } finally {
        setBusy(false);
      }
    })();
  };

  const undo = () => {
    const history = historyRef.current;
    if (history.index <= 0) return;
    history.index -= 1;
    const snapshot = history.items[history.index];
    if (!snapshot) return;
    if (snapshot.settings) {
      draftSettingsRef.current = snapshot.settings;
      setDraftSettings(snapshot.settings);
    }
    const nextSchema = clone(snapshot.schema);
    draftSchemaRef.current = nextSchema;
    setDraftSchema(nextSchema);
    autoSaveImmediateRef.current = true;
    setHistoryTick((tick) => tick + 1);
    setNotice(null);
  };

  const redo = () => {
    const history = historyRef.current;
    if (history.index >= history.items.length - 1) return;
    history.index += 1;
    const snapshot = history.items[history.index];
    if (!snapshot) return;
    if (snapshot.settings) {
      draftSettingsRef.current = snapshot.settings;
      setDraftSettings(snapshot.settings);
    }
    const nextSchema = clone(snapshot.schema);
    draftSchemaRef.current = nextSchema;
    setDraftSchema(nextSchema);
    autoSaveImmediateRef.current = true;
    setHistoryTick((tick) => tick + 1);
    setNotice(null);
  };

  const currentModule =
    moduleEditor && draftSchema.sections[moduleEditor.index]?.type === 'richText'
      ? (draftSchema.sections[moduleEditor.index] as RichSection)
      : null;

  const saveSelectedModule = async (litexml: string) => {
    if (!moduleEditor || !draftSettingsRef.current) return;
    const base = draftSchemaRef.current;
    const current = base.sections[moduleEditor.index];
    if (!current || current.type !== 'richText') return;
    const nextSchema: PageSchema = {
      ...base,
      sections: base.sections.map((section, index) =>
        index === moduleEditor.index ? ({ ...current, litexml } as RichSection) : section,
      ) as PageSchema['sections'],
    };
    const editorIndex = moduleEditor.index;
    try {
      commitSchema(nextSchema, { immediate: true });
      const page = await flushPendingDraft();
      const saved = page ?? activePageRef.current;
      setModuleEditor(null);
      setSelection({ kind: 'module', index: editorIndex });
      setNotice(`模块草稿已保存（v${saved?.version ?? 1}）；点击发布后公开。`);
      setError(null);
    } catch (caught) {
      throw new Error(messageOf(caught));
    }
  };

  const cancelModuleEditor = () => {
    if (moduleEditor?.isNew) {
      const base = draftSchemaRef.current;
      const sections = base.sections.filter((_, index) => index !== moduleEditor.index);
      if (sections.length > 0) {
        commitSchema({ ...base, sections } as PageSchema, { immediate: true });
      } else {
        const restored = clone(savedSchemaRef.current);
        draftSchemaRef.current = restored;
        setDraftSchema(restored);
      }
      setSelection({ kind: 'blank' });
    }
    setModuleEditor(null);
  };

  const updatePageMenuPosition = useCallback(() => {
    const trigger = pageSwitchRef.current;
    const header = headerRef.current;
    if (!trigger || !header) return;
    const triggerRect = trigger.getBoundingClientRect();
    const headerRect = header.getBoundingClientRect();
    const margin = 12;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const width = Math.min(viewportWidth <= 640 ? 420 : 340, viewportWidth - margin * 2);
    const top = Math.max(0, Math.max(headerRect.bottom, triggerRect.bottom) + 6);
    const maxHeight = Math.max(140, Math.min(560, viewportHeight - top - margin));
    const left = Math.min(
      Math.max(margin, triggerRect.left),
      Math.max(margin, viewportWidth - margin - width),
    );
    setPageMenuPosition({ top, left, width, maxHeight });
  }, []);

  useLayoutEffect(() => {
    if (!pageMenuOpen) return;
    updatePageMenuPosition();
    const reposition = () => updatePageMenuPosition();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPageMenuOpen(false);
    };
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [pageMenuOpen, updatePageMenuPosition]);
  useEffect(() => {
    if (loading || !openCreateOnLoadRef.current) return;
    openCreateOnLoadRef.current = false;
    setCreateOpen(true);
    setPageMenuOpen(true);
  }, [loading]);

  const history = historyRef.current;
  const canUndo = history.index > 0;
  const canRedo = history.index < history.items.length - 1;
  void historyTick;

  if (loading) {
    return (
      <div className="studio-loading-page">
        <p className="studio-kicker">Lumiaki Studio</p>
        <h1>正在连接现有后台数据…</h1>
      </div>
    );
  }
  if (!savedSettings || !draftSettings) {
    return (
      <div className="studio-loading-page">
        <p className="studio-kicker">Lumiaki Studio</p>
        <h1>无法加载 Studio</h1>
        <p className="studio-hint">{error ?? '设置接口不可用。'}</p>
        <button className="studio-btn" onClick={() => window.location.reload()} type="button">
          重试
        </button>
      </div>
    );
  }

  const backToOverview = () => setSelection({ kind: 'blank' });
  const multilingualEnabled = savedSettings.multilingualEnabled !== false;
  const publishedPages = pages.filter((page) => page.status === 'published');
  const draftPages = pages.filter((page) => page.status !== 'published');

  const pageMenuLayer =
    pageMenuOpen && pageMenuPosition && typeof document !== 'undefined'
      ? createPortal(
          <>
            <button
              aria-label="关闭页面列表"
              className="studio-menu-scrim"
              onClick={() => setPageMenuOpen(false)}
              type="button"
            />
            <div
              className="studio-page-menu"
              role="menu"
              style={{
                top: pageMenuPosition.top,
                left: pageMenuPosition.left,
                width: pageMenuPosition.width,
                maxHeight: pageMenuPosition.maxHeight,
              }}
            >
              <div className="studio-page-menu-head">
                <p className="studio-label">页面</p>
                <div className="studio-head-tools">
                  <button className="studio-text-btn" onClick={() => setCreateOpen((open) => !open)} type="button">
                    {createOpen ? '收起' : '+ 新建'}
                  </button>
                </div>
              </div>

              {createOpen && (
                <form
                  className="studio-create"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void createPage();
                  }}
                >
                  <input
                    aria-label="页面名称"
                    maxLength={160}
                    onChange={(event) => setNewTitle(event.target.value)}
                    placeholder="页面名称，例如 Projects"
                    value={newTitle}
                  />
                  <input
                    aria-label="页面路径（可选）"
                    autoComplete="off"
                    maxLength={80}
                    onChange={(event) => setNewSlug(event.target.value.toLowerCase())}
                    placeholder="路径，例如 projects"
                    spellCheck={false}
                    value={newSlug}
                  />
                  {multilingualEnabled && (
                    <select
                      aria-label="页面语言"
                      onChange={(event) => setNewLocale(event.target.value as Locale)}
                      value={newLocale}
                    >
                      {LOCALES.map((locale) => (
                        <option key={locale} value={locale}>
                          {LOCALE_META[locale].label}
                        </option>
                      ))}
                    </select>
                  )}
                  <select
                    aria-label="页面模板"
                    onChange={(event) => setNewTemplate(event.target.value as PageTemplateOption)}
                    value={newTemplate}
                  >
                    {PAGE_TEMPLATE_OPTIONS.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <div className="studio-inline-actions">
                    <button
                      className="studio-btn studio-btn-primary"
                      disabled={createBusy || !newTitle.trim()}
                      type="submit"
                    >
                      <FilePlus2 size={13} />
                      {createBusy ? '创建中…' : '创建页面'}
                    </button>
                    <button className="studio-btn studio-btn-quiet" onClick={() => setCreateOpen(false)} type="button">
                      取消
                    </button>
                  </div>
                </form>
              )}

              {pages.length === 0 && <p className="studio-empty">还没有页面。创建空白页或选择模板开始。</p>}

              {publishedPages.length > 0 && (
                <div className="studio-page-menu-group">
                  <p className="studio-page-menu-label">已发布</p>
                  {publishedPages.map((page) => {
                    const pageLocale = page.locale ?? DEFAULT_LOCALE;
                    return (
                      <button
                        className={`studio-page-menu-item${page.id === activePage?.id ? ' is-active' : ''}`}
                        key={page.id}
                        onClick={() => {
                          setPageMenuOpen(false);
                          void openPage(page.id);
                        }}
                        type="button"
                      >
                        <span className="studio-page-menu-main">
                          <span className="studio-locale-badge" title={LOCALE_META[pageLocale].label}>
                            {LOCALE_META[pageLocale].shortLabel}
                          </span>
                          <span className="studio-page-menu-title">{page.title}</span>
                        </span>
                        <span className={`studio-row-flag${page.hasUnpublishedChanges ? ' is-draft' : ' is-published'}`}>
                          {page.hasUnpublishedChanges ? '有修改' : '已发布'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {draftPages.length > 0 && (
                <div className="studio-page-menu-group">
                  <p className="studio-page-menu-label">草稿</p>
                  {draftPages.map((page) => {
                    const pageLocale = page.locale ?? DEFAULT_LOCALE;
                    return (
                      <button
                        className={`studio-page-menu-item${page.id === activePage?.id ? ' is-active' : ''}`}
                        key={page.id}
                        onClick={() => {
                          setPageMenuOpen(false);
                          void openPage(page.id);
                        }}
                        type="button"
                      >
                        <span className="studio-page-menu-main">
                          <span className="studio-locale-badge" title={LOCALE_META[pageLocale].label}>
                            {LOCALE_META[pageLocale].shortLabel}
                          </span>
                          <span className="studio-page-menu-title">{page.title}</span>
                        </span>
                        <span className="studio-row-flag is-draft">草稿</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>,
          document.body,
        )
      : null;

  const fieldValue = (field: FieldKey): string => fieldDisplayValue(field);
  const sections = draftSchema.sections;
  const commentsReady = Boolean(
    draftSettings?.gitalk.configured && draftSettings.gitalk.enabled,
  );
  const hasCommentsSection = sections.some((section) => section.type === 'comments');
  const homePageActive = activePage?.slug === HOME_MODULES_SLUG;
  const homeDefaultOrder = homePageActive
    ? normalizeHomeModuleOrder(
        draftSchema.homeOrder,
        sections.length,
        draftSettings?.homeModuleLayout,
      )
    : [];
  const hiddenHomeDefaultIds = new Set(
    homePageActive
      ? (draftSchema.homeHidden ?? draftSettings?.homeHiddenModules ?? [])
      : (draftSettings?.homeHiddenModules ?? []),
  );
  const hiddenHomeDefaultLayout = homeDefaultOrder.filter((item) =>
    hiddenHomeDefaultIds.has(item.id),
  );
  const studioComponents = studioHomeComponents(draftSchema, draftSettings, homePageActive);
  const pagePathLabel = activePage
    ? activePage.slug === HOME_MODULES_SLUG
      ? localizePath('/', activeLocale)
      : localizePath(`/pages/${activePage.slug}`, activeLocale)
    : '未选择页面';
  const activeGroupId = activePage ? activePage.translationGroupId ?? activePage.id : null;
  const activeTranslationMap = new Map<Locale, PageSummary>();
  if (activeGroupId) {
    for (const page of pages) {
      if ((page.translationGroupId ?? page.id) === activeGroupId) {
        activeTranslationMap.set(page.locale ?? DEFAULT_LOCALE, page);
      }
    }
  }
  if (activePage) {
    const ownLocale = activePage.locale ?? DEFAULT_LOCALE;
    activeTranslationMap.set(ownLocale, {
      ...(activeTranslationMap.get(ownLocale) ?? pageSummaryFromApi(activePage)),
      title: activePage.title,
      slug: activePage.slug,
      status: activePage.status,
      updatedAt: activePage.updatedAt,
      hasUnpublishedChanges: activePage.hasUnpublishedChanges,
      locale: ownLocale,
    });
  }
  const missingPageLocales = activePage
    ? LOCALES.filter((item) => !activeTranslationMap.has(item))
    : [];
  const otherLanguagePages = activePage
    ? selectOtherLanguageDocs(pages, {
        currentId: activePage.id,
        currentLocale: activeLocale,
        currentGroupId: activeGroupId,
      })
    : [];
  const pageTranslationGroupSizes = countTranslationGroups(pages);

  return (
    <div className="studio-app">
      <header className="studio-header" ref={headerRef}>
        <div className="studio-header-main">
          <div className="studio-page-switch" ref={pageSwitchRef}>
            <button
              aria-expanded={pageMenuOpen}
              aria-haspopup="menu"
              className="studio-page-switch-btn"
              onClick={() => {
                if (pageMenuOpen) {
                  setPageMenuOpen(false);
                  return;
                }
                updatePageMenuPosition();
                setPageMenuOpen(true);
              }}
              type="button"
            >
            <span className="studio-page-switch-title">{activePage ? activePage.title : '选择页面'}</span>
            <span className="studio-locale-badge" title={`${LOCALE_META[activeLocale].label}页面`}>
              {LOCALE_META[activeLocale].shortLabel}
            </span>
            <span
              className={`studio-row-flag${
                activePage?.status === 'published' && !activePage.hasUnpublishedChanges
                  ? ' is-published'
                  : ' is-draft'
              }`}
            >
              {!activePage
                ? '—'
                : activePage.status !== 'published'
                  ? '草稿'
                  : activePage.hasUnpublishedChanges
                    ? '有未发布修改'
                    : '已发布'}
            </span>
            <ChevronDown size={13} />
          </button>

          </div>

          <span className="studio-header-path">{pagePathLabel}</span>
          <span className={`studio-header-state${busy || autoSaving ? ' is-saving' : dirty ? ' is-dirty' : ''}`} role="status">
            {busy || autoSaving ? '正在保存…' : dirty ? '有未保存更改' : '已保存'}
          </span>
        </div>

        <div className="studio-header-actions">
          <div aria-label="编辑模式" className="studio-segment" role="group">
            <button aria-pressed={mode === 'edit'} onClick={() => setMode('edit')} type="button">
              编辑
            </button>
            <button aria-pressed={mode === 'preview'} onClick={() => setMode('preview')} type="button">
              预览
            </button>
          </div>
          <div aria-label="设备预览" className="studio-device-group" role="group">
            {(['desktop', 'tablet', 'mobile'] as Device[]).map((item) => (
              <button
                aria-label={`${DEVICE_LABELS[item]}预览`}
                aria-pressed={device === item}
                className="studio-icon-btn"
                key={item}
                onClick={() => setDevice(item)}
                title={`${DEVICE_LABELS[item]}预览`}
                type="button"
              >
                {item === 'desktop' ? <Monitor size={14} /> : item === 'tablet' ? <Tablet size={14} /> : <Smartphone size={14} />}
              </button>
            ))}
          </div>
          <AdminThemeToggle className="studio-theme-toggle" variant="studio" />
          <button
            aria-label="撤销"
            className="studio-icon-btn"
            disabled={!canUndo}
            onClick={undo}
            title="撤销"
            type="button"
          >
            <Undo2 size={14} />
          </button>
          <button
            aria-label="重做"
            className="studio-icon-btn"
            disabled={!canRedo}
            onClick={redo}
            title="重做"
            type="button"
          >
            <Redo2 size={14} />
          </button>
          <button
            className="studio-btn"
            disabled={busy || autoSaving || !dirty}
            onClick={() => void handleSave()}
            type="button"
          >
            保存草稿
          </button>
          <button
            className="studio-btn studio-btn-primary"
            disabled={busy || autoSaving}
            onClick={() => void handlePublish()}
            type="button"
          >
            发布
          </button>
        </div>
      </header>
      {pageMenuLayer}

      {(error || notice || postError) && (
        <div
          className={`studio-banner${error || postError ? ' is-error' : ''}`}
          role={error || postError ? 'alert' : 'status'}
        >
          {error || postError || notice}
        </div>
      )}

      <div className="studio-body" ref={bodyRef}>
        <main className="studio-canvas-area" ref={canvasRef}>
          <div className={`studio-device studio-device-${device}`}>
            <iframe
              key={`${canvasPath}-${reloadToken}`}
              onLoad={(event) => {
                setIframeReady(true);
                attachIframeScroll(event.currentTarget);
                sendToFrame({ type: 'studio:set-mode', editing: mode === 'edit' });
                if (previewSettings) {
                  sendToFrame({ type: 'studio:preview-settings', settings: previewSettings });
                }
                sendThemeToFrame();
                restoreIframeScroll();
              }}
              ref={iframeRef}
              src={iframeSrc}
              title="Lumiaki Studio 真实前台预览"
            />
          </div>
          {(!iframeReady || pageLoading) && (
            <div className="studio-canvas-loading" role="status">
              {pageLoading ? '正在加载页面…' : '正在加载预览…'}
            </div>
          )}
        </main>

        <aside
          aria-label="属性面板"
          className={`studio-panel${panelTab === 'pilot' ? ' is-pilot' : ''}`}
          ref={panelRef}
        >
          <div aria-label="属性面板分组" className="studio-panel-tabs" role="tablist">
            {PANEL_TABS.map((tab) => (
              <button
                aria-selected={panelTab === tab.id}
                className={`studio-panel-tab${panelTab === tab.id ? ' is-active' : ''}`}
                key={tab.id}
                onClick={() => {
                  setPanelTab(tab.id);
                  setSelection(
                    tab.id === 'page' && activePage ? { kind: 'page' } : { kind: 'blank' },
                  );
                  panelRef.current?.scrollTo({ top: 0 });
                  if (tab.id === 'pilot') {
                    void flushPendingDraft().catch(() => undefined);
                  }
                }}
                role="tab"
                type="button"
              >
                {tab.label}
              </button>
            ))}
          </div>
          {activePage ? (
            <div className="studio-pilot-wrap" hidden={panelTab !== 'pilot'}>
              <StudioPilotPanel
                csrfToken={csrfToken}
                key={activePage.id}
                onPageChanged={() => {
                  void refreshAfterPilotChange();
                }}
                pageId={activePage.id}
                pageTitle={activePage.title}
              />
            </div>
          ) : panelTab === 'pilot' ? (
            <p className="studio-pilot-unavailable">请先选择或新建一个页面，再使用 Pilot。</p>
          ) : null}
          {selection.kind === 'blank' && (
            <>
              {panelTab === 'page' && (
                <section className="studio-panel-section">
                  <div className="studio-section-head">
                    <p className="studio-label">页面</p>
                  </div>
                  {!activePage ? <p className="studio-empty">还没有页面。</p> : null}
                </section>
              )}

              {panelTab === 'site' && (
                <>
              <section className="studio-panel-section">
                <div className="studio-section-head">
                  <p className="studio-label">站点</p>
                  <span className="studio-row-flag">
                    {activeLocaleKey ? `${LOCALE_META[activeLocaleKey].shortLabel} · ` : ''}
                    {dirtySettings ? '未保存' : '已同步'}
                  </span>
                </div>
                <ul className="studio-row-list">
                  {FIELD_KEYS.map((field) => (
                    <li className="studio-row-item" key={field}>
                      <button
                        className="studio-row-main"
                        onClick={() => {
                          setSelection({ kind: 'field', field });
                          setFocusTick((tick) => tick + 1);
                        }}
                        type="button"
                      >
                        <span className="studio-row-label">{FIELD_DEFINITIONS[field].label}</span>
                        <span className="studio-row-value">{fieldValue(field) || '—'}</span>
                      </button>
                    </li>
                  ))}
                  <li className="studio-row-item">
                    <button
                      className="studio-row-main"
                      onClick={() => setSelection({ kind: 'focus' })}
                      type="button"
                    >
                      <span className="studio-row-label">写作主题</span>
                      <span className="studio-row-value">
                        {effectiveFocus.length > 0
                          ? effectiveFocus.map((item) => item.label).join(' · ')
                          : '—'}
                      </span>
                    </button>
                  </li>
                </ul>
              </section>
              <section className="studio-panel-section">
                <div className="studio-section-head">
                  <p className="studio-label">导航</p>
                </div>
                <ul className="studio-row-list">
                  <li className="studio-row-item">
                    <button className="studio-row-main" onClick={() => setSelection({ kind: 'social', index: 0 })} type="button">
                      <span className="studio-row-label">社交链接</span>
                      <span className="studio-row-value">{draftSettings.socialLinks.length} 项</span>
                    </button>
                  </li>
                  <li className="studio-row-item">
                    <button className="studio-row-main" onClick={() => setSelection({ kind: 'navigation' })} type="button">
                      <span className="studio-row-label">导航菜单</span>
                      <span className="studio-row-value">{effectiveNavigation.length} 项</span>
                    </button>
                  </li>
                </ul>
              </section>
                </>
              )}

              {panelTab === 'components' && (
                <>
              <section className="studio-panel-section">
                <div className="studio-section-head">
                  <p className="studio-label">布局</p>
                  <div className="studio-head-tools">
                    <button
                      className="studio-text-btn"
                      disabled={!activePage}
                      onClick={() => setLayoutView(layoutView === 'cards' ? 'json' : 'cards')}
                      type="button"
                    >
                      {layoutView === 'cards' ? 'JSON' : '卡片'}
                    </button>
                    <button
                      className="studio-text-btn"
                      disabled={!activePage || layoutView === 'json'}
                      onClick={() => setAddModuleOpen((open) => !open)}
                      type="button"
                    >
                      {addModuleOpen ? '收起' : '+ 添加'}
                    </button>
                  </div>
                </div>

                {!activePage ? (
                  <p className="studio-empty">选择或新建页面后即可编辑布局。</p>
                ) : layoutView === 'json' ? (
                  <>
                    <textarea
                      aria-label="页面 Schema JSON"
                      className="studio-json"
                      onChange={(event) => setJsonText(event.target.value)}
                      rows={16}
                      spellCheck={false}
                      value={jsonText}
                    />
                    {jsonError && (
                      <p className="studio-json-error" role="alert">
                        {jsonError}
                      </p>
                    )}
                    <div className="studio-inline-actions studio-inline-actions-wide">
                      <button className="studio-btn" onClick={() => applyJson(false)} type="button">
                        应用到草稿
                      </button>
                      <button
                        className="studio-btn studio-btn-primary"
                        disabled={busy}
                        onClick={() => applyJson(true)}
                        type="button"
                      >
                        应用并保存
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    {addModuleOpen && (
                      <>
                        <div className="studio-type-list">
                          {MODULE_TYPES.map((item) => {
                            const commentsBlocked =
                              item.id === 'comments' && (!commentsReady || hasCommentsSection);
                            const blockedReason =
                              item.id !== 'comments'
                                ? undefined
                                : !commentsReady
                                  ? '需先在后台 Settings → 评论 配置并启用 Gitalk'
                                  : hasCommentsSection
                                    ? '每个页面只能添加一个评论区'
                                    : undefined;
                            return (
                              <button
                                className="studio-type-btn"
                                disabled={commentsBlocked}
                                key={item.id}
                                onClick={() => {
                                  setAddModuleOpen(false);
                                  addModule(item.id);
                                }}
                                title={blockedReason}
                                type="button"
                              >
                                <ModuleThumb kind={item.id} />
                                <span>{item.label}</span>
                              </button>
                            );
                          })}
                        </div>
                        {!commentsReady && (
                          <p className="studio-note">
                            「评论区」需先在后台{' '}
                            <a href="/admin/settings" rel="noreferrer" target="_blank">
                              Settings → 评论
                            </a>{' '}
                            配置并启用 Gitalk 后才能添加；未配置时公开页面不会显示评论。
                          </p>
                        )}
                        {homePageActive && hiddenHomeDefaultLayout.length > 0 && (
                            <div className="studio-default-restore">
                              <p className="studio-label">已删除的默认组件</p>
                              <div className="studio-type-list">
                                {hiddenHomeDefaultLayout.map((item) => (
                                  <button
                                    className="studio-type-btn"
                                    key={item.id}
                                    onClick={() => {
                                      setAddModuleOpen(false);
                                      toggleHomeDefaultModule(item.id);
                                    }}
                                    type="button"
                                  >
                                    <ModuleThumb kind={item.id} />
                                    <span>{homeDefaultLabel(item.id)}</span>
                                  </button>
                                ))}
                              </div>
                            </div>
                        )}
                      </>
                    )}
                    {studioComponents.length === 0 ? (
                      <p className="studio-empty">还没有组件。点击下方「添加模块」开始。</p>
                    ) : (
                      <ol className="studio-card-list">
                        {studioComponents.map((entry, position) => {
                          const key = homeComponentKey(entry);
                          const isDefault = entry.kind === 'default';
                          const section = entry.kind === 'section' ? sections[entry.index] : null;
                          if (!isDefault && !section) return null;
                          const label = isDefault
                            ? homeDefaultLabel(entry.id)
                            : section
                              ? sectionLabel(section)
                              : '模块';
                          const kind = isDefault ? entry.id : section ? sectionKind(section) : 'richText';
                          const meta = `${String(position + 1).padStart(2, '0')} · ${
                            isDefault
                              ? '站点默认'
                              : section && isResizableSection(section)
                                ? `${widthLabel(section)} · ${section.visible === false ? '已隐藏' : '显示'}`
                                : section?.type ?? ''
                          }`;
                          return (
                            <li
                              className={`studio-layout-card${dragKey === key ? ' is-dragging' : ''}`}
                              draggable
                              key={key}
                              onDragEnd={() => setDragKey(null)}
                              onDragOver={(event) => {
                                if (dragKey === null || dragKey === key) return;
                                event.preventDefault();
                                event.stopPropagation();
                                event.dataTransfer.dropEffect = 'move';
                                const rect = event.currentTarget.getBoundingClientRect();
                                const after = event.clientY > rect.top + rect.height / 2;
                                const moved = reorderHomeComponent(dragKey, key, after);
                                if (moved) setDragKey(homeComponentKey(moved));
                              }}
                              onDragStart={(event) => {
                                setDragKey(key);
                                event.dataTransfer.effectAllowed = 'move';
                                event.dataTransfer.setData('text/plain', key);
                              }}
                              onDrop={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                setDragKey(null);
                              }}
                            >
                              {isDefault ? (
                                <div className="studio-layout-main">
                                  <span aria-hidden="true" className="studio-drag-handle">
                                    <GripVertical size={12} />
                                  </span>
                                  <span aria-hidden="true" className="studio-layout-thumb">
                                    <ModuleThumb kind={kind} />
                                  </span>
                                  <span className="studio-layout-copy">
                                    <span className="studio-layout-title">{label}</span>
                                    <span className="studio-layout-meta">{meta}</span>
                                  </span>
                                </div>
                              ) : (
                                <button
                                  className="studio-layout-main"
                                  onClick={() =>
                                    selectComponent({ kind: 'module', index: entry.index })
                                  }
                                  type="button"
                                >
                                  <span aria-hidden="true" className="studio-drag-handle">
                                    <GripVertical size={12} />
                                  </span>
                                  <span aria-hidden="true" className="studio-layout-thumb">
                                    <ModuleThumb kind={kind} />
                                  </span>
                                  <span className="studio-layout-copy">
                                    <span className="studio-layout-title">{label}</span>
                                    <span className="studio-layout-meta">{meta}</span>
                                  </span>
                                </button>
                              )}
                              <div className="studio-row-actions">
                                <button
                                  aria-label={`上移${label}`}
                                  disabled={position === 0}
                                  onClick={() => moveHomeComponent(entry, -1)}
                                  title="上移"
                                  type="button"
                                >
                                  <ArrowUp size={12} />
                                </button>
                                <button
                                  aria-label={`下移${label}`}
                                  disabled={position === studioComponents.length - 1}
                                  onClick={() => moveHomeComponent(entry, 1)}
                                  title="下移"
                                  type="button"
                                >
                                  <ArrowDown size={12} />
                                </button>
                                <button
                                  aria-label={`删除${label}`}
                                  onClick={() => {
                                    if (entry.kind === 'default') toggleHomeDefaultModule(entry.id);
                                    else removeModule(entry.index);
                                  }}
                                  title="删除"
                                  type="button"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    )}
                    <button
                      className="studio-add-card"
                      onClick={() => setAddModuleOpen(true)}
                      type="button"
                    >
                      <Plus size={13} />
                      添加模块
                    </button>
                    <p className="studio-hint">
                      拖动排序；至少保留一个组件。
                    </p>
                  </>
                )}
              </section>
                </>
              )}

              <footer className="studio-panel-foot">
                <button onClick={() => setSelection({ kind: 'page' })} type="button">
                  页面设置
                </button>
                <a href="/admin/posts">文章</a>
                <a href="/admin/media">媒体</a>
                <a href="/admin/settings">设置</a>
              </footer>
            </>
          )}

          {selection.kind === 'field' && FIELD_KEYS.includes(selection.field as FieldKey) && (
            <div className="studio-detail studio-view-enter">
              {(() => {
                const field = selection.field as FieldKey;
                const definition = FIELD_DEFINITIONS[field];
                const localizedField = isLocaleCopyField(field);
                const placeholder = localizedField
                  ? localeFieldFallback(field) || definition.placeholder
                  : definition.placeholder;
                const help = localizedField
                  ? `${LOCALE_META[activeLocale].label} 页面独立文案；留空使用默认值。${definition.help}`
                  : definition.help;
                const isMediaField =
                  field === 'logoUrl' ||
                  field === 'faviconUrl' ||
                  field === 'authorAvatar' ||
                  field === 'homeHeroImage' ||
                  field === 'homeBackgroundImage' ||
                  field === 'shareImage';
                const mediaPickerTitles: Record<string, string> = {
                  logoUrl: '选择站点 Logo',
                  faviconUrl: '选择网站图标',
                  authorAvatar: '选择作者头像',
                  homeHeroImage: '选择首页主视觉',
                  homeBackgroundImage: '选择首页背景图',
                  shareImage: '选择默认分享图',
                };
                return (
                  <>
                    <div className="studio-section-head">
                      <p className="studio-label">站点</p>
                      <button className="studio-back" onClick={backToOverview} type="button">
                        返回
                      </button>
                    </div>
                    {isMediaField ? (
                      <div className="studio-field">
                        <span>
                          {definition.label}
                          {localizedField && (
                            <span className="studio-locale-inline">
                              {LOCALE_META[activeLocale].shortLabel}
                            </span>
                          )}
                        </span>
                        <MediaField
                          accept={['image']}
                          ariaLabel={definition.label}
                          canWrite
                          csrfToken={csrfToken}
                          onChange={(value) => setSetting(field, value)}
                          pickerTitle={mediaPickerTitles[field] ?? '选择图片'}
                          placeholder={placeholder}
                          value={fieldRawValue(field)}
                          variant="compact"
                        />
                        <small>{help}</small>
                      </div>
                    ) : (
                      <label className="studio-field" htmlFor="studio-field-input">
                        <span>
                          {definition.label}
                          {localizedField && (
                            <span className="studio-locale-inline">
                              {LOCALE_META[activeLocale].shortLabel}
                            </span>
                          )}
                        </span>
                        {definition.multiline ? (
                          <textarea
                            id="studio-field-input"
                            maxLength={definition.maxLength}
                            onChange={(event) => setSetting(field, event.target.value)}
                            placeholder={placeholder}
                            rows={definition.rows ?? 4}
                            value={fieldRawValue(field)}
                          />
                        ) : (
                          <input
                            id="studio-field-input"
                            maxLength={definition.maxLength}
                            onChange={(event) => setSetting(field, event.target.value)}
                            placeholder={placeholder}
                            value={fieldRawValue(field)}
                          />
                        )}
                        <small>{help}</small>
                      </label>
                    )}
                  </>
                );
              })()}
            </div>
          )}

          {selection.kind === 'social' && (
            <div className="studio-detail studio-view-enter">
              <div className="studio-section-head">
                <p className="studio-label">社交链接</p>
                <button className="studio-back" onClick={backToOverview} type="button">
                  返回
                </button>
              </div>
              <div className="studio-list">
                {draftSettings.socialLinks.map((link, index) => (
                  <div className="studio-list-item" key={index}>
                    <div className="studio-list-item-head">
                      <strong>{link.label || '未命名链接'}</strong>
                      <div className="studio-row-actions is-visible">
                        <button aria-label="上移社交链接" disabled={index === 0} onClick={() => moveSocial(index, -1)} type="button">
                          <ArrowUp size={12} />
                        </button>
                        <button
                          aria-label="下移社交链接"
                          disabled={index === draftSettings.socialLinks.length - 1}
                          onClick={() => moveSocial(index, 1)}
                          type="button"
                        >
                          <ArrowDown size={12} />
                        </button>
                        <button aria-label="删除社交链接" onClick={() => removeSocial(index)} type="button">
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    <input
                      aria-label="显示名称"
                      onChange={(event) => updateSocial(index, { label: event.target.value })}
                      placeholder="显示名称"
                      value={link.label}
                    />
                    <input
                      aria-label="链接地址"
                      onChange={(event) => updateSocial(index, { url: event.target.value })}
                      placeholder="https://"
                      spellCheck={false}
                      value={link.url}
                    />
                    <div className="studio-field-row">
                      <select
                        aria-label="图标"
                        onChange={(event) =>
                          updateSocial(index, { icon: event.target.value || undefined })
                        }
                        value={link.icon ?? ''}
                      >
                        <option value="">按名称推断</option>
                        <option value="github">GitHub</option>
                        <option value="rss">RSS</option>
                        <option value="mail">Mail</option>
                      </select>
                      <label className="studio-checkbox">
                        <input
                          checked={link.visible !== false}
                          onChange={(event) => updateSocial(index, { visible: event.target.checked })}
                          type="checkbox"
                        />
                        前台显示
                      </label>
                    </div>
                  </div>
                ))}
              </div>
              <button
                className="studio-btn studio-btn-full"
                disabled={draftSettings.socialLinks.length >= 24}
                onClick={addSocial}
                type="button"
              >
                <Plus size={13} />
                添加链接
              </button>
            </div>
          )}

          {selection.kind === 'focus' && (
            <div className="studio-detail studio-view-enter">
              <div className="studio-section-head">
                <p className="studio-label">写作主题</p>
                <button className="studio-back" onClick={backToOverview} type="button">
                  返回
                </button>
              </div>
              <p className="studio-hint">
                首页「Writing about」区块；可设置内置图标或自定义 Logo 图片地址（站内路径或
                http(s)），Logo 优先显示。
                {activeLocaleKey
                  ? ` 当前编辑 ${LOCALE_META[activeLocaleKey].label} 站点的独立主题列表。`
                  : ''}
              </p>
              <div className="studio-list">
                {effectiveFocus.map((item, index) => (
                  <div className="studio-list-item" key={index}>
                    <div className="studio-list-item-head">
                      <strong>{item.label || '未命名主题'}</strong>
                      <div className="studio-row-actions is-visible">
                        <button
                          aria-label="上移写作主题"
                          disabled={index === 0}
                          onClick={() => moveFocus(index, -1)}
                          type="button"
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          aria-label="下移写作主题"
                          disabled={index === effectiveFocus.length - 1}
                          onClick={() => moveFocus(index, 1)}
                          type="button"
                        >
                          <ArrowDown size={12} />
                        </button>
                        <button
                          aria-label="删除写作主题"
                          disabled={activeLocaleKey !== null && effectiveFocus.length <= 1}
                          onClick={() => removeFocus(index)}
                          type="button"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    <input
                      aria-label="主题文字"
                      maxLength={40}
                      onChange={(event) => updateFocus(index, { label: event.target.value })}
                      placeholder="例如：AI Engineering"
                      value={item.label}
                    />
                    <div className="studio-field-row">
                      <select
                        aria-label="图标"
                        onChange={(event) =>
                          updateFocus(index, {
                            icon: (event.target.value || undefined) as AdminFocusItem['icon'],
                          })
                        }
                        value={item.icon ?? ''}
                      >
                        <option value="">无内置图标</option>
                        {FOCUS_ICON_OPTIONS.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                      <MediaField
                        accept={['image']}
                        ariaLabel="Logo 地址"
                        canWrite
                        csrfToken={csrfToken}
                        onChange={(value) =>
                          updateFocus(index, { iconUrl: value || undefined })
                        }
                        pickerTitle="选择主题 Logo"
                        placeholder="Logo 地址（可选）"
                        value={item.iconUrl ?? ''}
                        variant="compact"
                      />
                    </div>
                  </div>
                ))}
              </div>
              <button
                className="studio-btn studio-btn-full"
                disabled={effectiveFocus.length >= 12}
                onClick={addFocus}
                type="button"
              >
                <Plus size={13} />
                添加主题
              </button>
            </div>
          )}

          {selection.kind === 'navigation' && (
            <div className="studio-detail studio-view-enter">
              <div className="studio-section-head">
                <p className="studio-label">导航菜单</p>
                <button className="studio-back" onClick={backToOverview} type="button">
                  返回
                </button>
              </div>
              <p className="studio-hint">
                {activeLocaleKey
                  ? `当前编辑 ${LOCALE_META[activeLocaleKey].label} 站点的独立导航；未自定义时使用内置多语言导航。`
                  : '当前编辑全站默认导航；其他语言可在「设置 → 多语言」中维护独立导航。'}
              </p>
              <div className="studio-list">
                {effectiveNavigation.map((item, index) => (
                  <div className="studio-list-item" key={index}>
                    <div className="studio-list-item-head">
                      <strong>{item.label || '未命名导航'}</strong>
                      <div className="studio-row-actions is-visible">
                        <button aria-label="上移导航项" disabled={index === 0} onClick={() => moveNavigation(index, -1)} type="button">
                          <ArrowUp size={12} />
                        </button>
                        <button
                          aria-label="下移导航项"
                          disabled={index === effectiveNavigation.length - 1}
                          onClick={() => moveNavigation(index, 1)}
                          type="button"
                        >
                          <ArrowDown size={12} />
                        </button>
                        <button
                          aria-label="删除导航项"
                          disabled={activeLocaleKey !== null && effectiveNavigation.length <= 1}
                          onClick={() => removeNavigation(index)}
                          type="button"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    <input
                      aria-label="标签"
                      onChange={(event) => updateNavigation(index, { label: event.target.value })}
                      placeholder="标签"
                      value={item.label}
                    />
                    <input
                      aria-label="链接"
                      onChange={(event) => updateNavigation(index, { href: event.target.value })}
                      placeholder="/"
                      spellCheck={false}
                      value={item.href}
                    />
                  </div>
                ))}
              </div>
              <button
                className="studio-btn studio-btn-full"
                disabled={effectiveNavigation.length >= 20}
                onClick={addNavigation}
                type="button"
              >
                <Plus size={13} />
                添加导航项
              </button>
            </div>
          )}

          {selection.kind === 'module' && draftSchema.sections[selection.index] && (
            <div className="studio-detail studio-view-enter">
              <div className="studio-section-head">
                <p className="studio-label">内容模块</p>
                <button className="studio-back" onClick={backToOverview} type="button">
                  返回
                </button>
              </div>
              {(() => {
                const section = draftSchema.sections[selection.index];
                if (!section) return null;
                const index = selection.index;
                if (section.type === 'hero') {
                  return (
                    <>
                      <label className="studio-field">
                        <span>主标题</span>
                        <input
                          maxLength={160}
                          onChange={(event) => updateSection(index, { heading: event.target.value })}
                          placeholder="主标题"
                          value={section.heading}
                        />
                      </label>
                      <label className="studio-field">
                        <span>引导标签（Eyebrow）</span>
                        <input
                          maxLength={80}
                          onChange={(event) =>
                            updateSection(index, { eyebrow: event.target.value || undefined })
                          }
                          placeholder="可选，显示在主标题上方"
                          value={section.eyebrow ?? ''}
                        />
                      </label>
                      <label className="studio-field">
                        <span>副标题</span>
                        <textarea
                          maxLength={600}
                          onChange={(event) =>
                            updateSection(index, { subheading: event.target.value || undefined })
                          }
                          placeholder="可选，显示在主标题下方"
                          rows={3}
                          value={section.subheading ?? ''}
                        />
                      </label>
                      <div className="studio-field">
                        <span>首屏配图（可选）</span>
                        <MediaField
                          accept={['image']}
                          ariaLabel="首屏配图地址"
                          canWrite
                          csrfToken={csrfToken}
                          onChange={(value) =>
                            updateSection(index, { imageUrl: value || undefined })
                          }
                          pickerTitle="选择首屏配图"
                          placeholder="留空使用纯文字首屏，或从媒体库选择"
                          value={section.imageUrl ?? ''}
                          variant="compact"
                        />
                      </div>
                      <div className="studio-field">
                        <span>首屏背景图（可选）</span>
                        <MediaField
                          accept={['image']}
                          ariaLabel="首屏背景图地址"
                          canWrite
                          csrfToken={csrfToken}
                          onChange={(value) =>
                            updateSection(index, { backgroundImage: value || undefined })
                          }
                          pickerTitle="选择首屏背景图"
                          placeholder="留空使用纯色背景，或从媒体库选择"
                          value={section.backgroundImage ?? ''}
                          variant="compact"
                        />
                        <small>作为首屏底色铺满，文字区域会自动保持可读性。</small>
                      </div>
                      {section.primaryCta && (
                        <div className="studio-field-row">
                          <label className="studio-field">
                            <span>主按钮文字</span>
                            <input
                              maxLength={60}
                              onChange={(event) =>
                                updateSection(index, {
                                  primaryCta: section.primaryCta
                                    ? { ...section.primaryCta, label: event.target.value }
                                    : undefined,
                                })
                              }
                              placeholder="按钮文字"
                              value={section.primaryCta.label}
                            />
                          </label>
                          <label className="studio-field">
                            <span>主按钮链接</span>
                            <input
                              maxLength={2_000}
                              onChange={(event) =>
                                updateSection(index, {
                                  primaryCta: section.primaryCta
                                    ? { ...section.primaryCta, href: event.target.value }
                                    : undefined,
                                })
                              }
                              placeholder="/pages/… 或 https://…"
                              spellCheck={false}
                              value={section.primaryCta.href}
                            />
                          </label>
                        </div>
                      )}
                      <div className="studio-detail-actions">
                        <ModuleDetailActions
                          index={index}
                          onDuplicate={() => duplicateModule(index)}
                          onMove={(direction) => moveModule(index, direction)}
                          onRemove={() => removeModule(index)}
                          total={draftSchema.sections.length}
                        />
                      </div>
                    </>
                  );
                }
                if (section.type === 'chart') {
                  return (
                    <>
                      <label className="studio-field">
                        <span>图表标题</span>
                        <input
                          maxLength={160}
                          onChange={(event) => updateSection(index, { title: event.target.value })}
                          value={section.title ?? ''}
                        />
                      </label>
                      <div className="studio-field">
                        <span>图表类型</span>
                        <div aria-label="图表类型" className="studio-segment studio-segment-block" role="group">
                          {CHART_TYPES.map((option) => (
                            <button
                              aria-pressed={section.chartType === option.id}
                              key={option.id}
                              onClick={() => updateSection(index, { chartType: option.id })}
                              type="button"
                            >
                              {option.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="studio-field">
                        <span>数据</span>
                        <div className="studio-chart-rows">
                          {section.data.map((row, rowIndex) => (
                            <div className="studio-chart-row" key={rowIndex}>
                              <input
                                aria-label={`第 ${rowIndex + 1} 项标签`}
                                maxLength={40}
                                onChange={(event) => updateChartRow(index, rowIndex, { label: event.target.value })}
                                placeholder="标签"
                                value={row.label}
                              />
                              <input
                                aria-label={`第 ${rowIndex + 1} 项数值`}
                                onChange={(event) =>
                                  updateChartRow(index, rowIndex, { value: Number(event.target.value) || 0 })
                                }
                                step="any"
                                type="number"
                                value={row.value}
                              />
                              <button
                                aria-label="删除数据行"
                                className="studio-chart-remove"
                                disabled={section.data.length <= 1}
                                onClick={() => removeChartRow(index, rowIndex)}
                                type="button"
                              >
                                <X size={11} />
                              </button>
                            </div>
                          ))}
                        </div>
                        <button
                          className="studio-btn studio-btn-full"
                          disabled={section.data.length >= 12}
                          onClick={() => addChartRow(index)}
                          type="button"
                        >
                          <Plus size={12} />
                          添加数据行
                        </button>
                      </div>
                      <div className="studio-field-row">
                        <label className="studio-field">
                          <span>单位</span>
                          <input
                            maxLength={20}
                            onChange={(event) => updateSection(index, { unit: event.target.value || undefined })}
                            value={section.unit ?? ''}
                          />
                        </label>
                        <label className="studio-field">
                          <span>说明</span>
                          <input
                            maxLength={300}
                            onChange={(event) => updateSection(index, { caption: event.target.value || undefined })}
                            value={section.caption ?? ''}
                          />
                        </label>
                      </div>
                      <ModuleLayoutFields
                        csrfToken={csrfToken}
                        onPatch={(patch) => updateSection(index, patch)}
                        section={section}
                      />
                      <div className="studio-detail-actions">
                        <div className="studio-inline-actions studio-inline-actions-wide">
                          <button
                            aria-label="上移模块"
                            className="studio-btn"
                            disabled={index === 0}
                            onClick={() => moveModule(index, -1)}
                            type="button"
                          >
                            <ArrowUp size={12} />
                            上移
                          </button>
                          <button
                            aria-label="下移模块"
                            className="studio-btn"
                            disabled={index === draftSchema.sections.length - 1}
                            onClick={() => moveModule(index, 1)}
                            type="button"
                          >
                            <ArrowDown size={12} />
                            下移
                          </button>
                          <button
                            aria-label="复制模块"
                            className="studio-btn"
                            onClick={() => duplicateModule(index)}
                            type="button"
                          >
                            复制
                          </button>
                          <button
                            aria-label="删除模块"
                            className="studio-btn studio-btn-danger"
                            onClick={() => removeModule(index)}
                            type="button"
                          >
                            <Trash2 size={12} />
                            删除
                          </button>
                        </div>
                      </div>
                    </>
                  );
                }
                if (section.type === 'bookList') {
                  const updateBook = (
                    bookIndex: number,
                    patch: Partial<BookListSection['books'][number]>,
                  ) => updateSection(index, { books: patchAt(section.books, bookIndex, patch) });
                  return (
                    <>
                      <label className="studio-field">
                        <span>模块标题</span>
                        <input
                          maxLength={160}
                          onChange={(event) =>
                            updateSection(index, { title: event.target.value || undefined })
                          }
                          value={section.title ?? ''}
                        />
                      </label>
                      <label className="studio-field">
                        <span>模块描述</span>
                        <textarea
                          maxLength={400}
                          onChange={(event) =>
                            updateSection(index, { description: event.target.value || undefined })
                          }
                          placeholder="列表上方的简短说明（可选）"
                          rows={2}
                          value={section.description ?? ''}
                        />
                      </label>
                      <div className="studio-field">
                        <span>
                          书籍（{section.books.length}/{24}）
                        </span>
                        <div className="studio-list">
                          {section.books.map((book, bookIndex) => (
                            <div className="studio-list-item" key={bookIndex}>
                              <div className="studio-list-item-head">
                                <strong>{book.title || '未命名书籍'}</strong>
                                <div className="studio-row-actions is-visible">
                                  <button
                                    aria-label={`上移第 ${bookIndex + 1} 本书`}
                                    disabled={bookIndex === 0}
                                    onClick={() => {
                                      const books = moveAt(section.books, bookIndex, -1);
                                      if (books) updateSection(index, { books });
                                    }}
                                    title="上移"
                                    type="button"
                                  >
                                    <ArrowUp size={12} />
                                  </button>
                                  <button
                                    aria-label={`下移第 ${bookIndex + 1} 本书`}
                                    disabled={bookIndex === section.books.length - 1}
                                    onClick={() => {
                                      const books = moveAt(section.books, bookIndex, 1);
                                      if (books) updateSection(index, { books });
                                    }}
                                    title="下移"
                                    type="button"
                                  >
                                    <ArrowDown size={12} />
                                  </button>
                                  <button
                                    aria-label={`删除第 ${bookIndex + 1} 本书`}
                                    disabled={section.books.length <= 1}
                                    onClick={() =>
                                      updateSection(index, {
                                        books: section.books.filter(
                                          (_, itemIndex) => itemIndex !== bookIndex,
                                        ),
                                      })
                                    }
                                    title="删除"
                                    type="button"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              </div>
                              <input
                                aria-label="书名"
                                maxLength={160}
                                onChange={(event) =>
                                  updateBook(bookIndex, { title: event.target.value })
                                }
                                placeholder="书名"
                                value={book.title}
                              />
                              <div className="studio-field-row">
                                <input
                                  aria-label="作者"
                                  maxLength={120}
                                  onChange={(event) =>
                                    updateBook(bookIndex, {
                                      author: event.target.value || undefined,
                                    })
                                  }
                                  placeholder="作者（可选）"
                                  value={book.author ?? ''}
                                />
                                <input
                                  aria-label="标签"
                                  maxLength={40}
                                  onChange={(event) =>
                                    updateBook(bookIndex, { tag: event.target.value || undefined })
                                  }
                                  placeholder="标签，如 已读"
                                  value={book.tag ?? ''}
                                />
                              </div>
                              <div className="studio-field-row">
                                <input
                                  aria-label="评分"
                                  max={5}
                                  min={0}
                                  onChange={(event) => {
                                    const raw = event.target.value;
                                    const parsed = Number(raw);
                                    updateBook(bookIndex, {
                                      rating:
                                        raw === '' || !Number.isFinite(parsed)
                                          ? undefined
                                          : Math.min(5, Math.max(0, Math.round(parsed))),
                                    });
                                  }}
                                  placeholder="评分 0-5"
                                  step={1}
                                  type="number"
                                  value={book.rating ?? ''}
                                />
                                <input
                                  aria-label="购书或详情链接"
                                  maxLength={2_000}
                                  onChange={(event) =>
                                    updateBook(bookIndex, {
                                      url: event.target.value || undefined,
                                    })
                                  }
                                  placeholder="链接地址（可选）"
                                  spellCheck={false}
                                  value={book.url ?? ''}
                                />
                              </div>
                              <MediaField
                                accept={['image']}
                                ariaLabel="封面图片地址"
                                canWrite
                                csrfToken={csrfToken}
                                onChange={(value) =>
                                  updateBook(bookIndex, { coverUrl: value || undefined })
                                }
                                pickerTitle="选择书籍封面"
                                placeholder="封面图片地址（可选）"
                                value={book.coverUrl ?? ''}
                                variant="compact"
                              />
                              <textarea
                                aria-label="书籍简介"
                                maxLength={600}
                                onChange={(event) =>
                                  updateBook(bookIndex, {
                                    description: event.target.value || undefined,
                                  })
                                }
                                placeholder="简介（可选）"
                                rows={2}
                                value={book.description ?? ''}
                              />
                            </div>
                          ))}
                        </div>
                        <button
                          className="studio-btn studio-btn-full"
                          disabled={section.books.length >= 24}
                          onClick={() =>
                            updateSection(index, {
                              books: [
                                ...section.books,
                                { title: `新书 ${section.books.length + 1}` },
                              ],
                            })
                          }
                          type="button"
                        >
                          <Plus size={12} />
                          添加书籍
                        </button>
                      </div>
                      <ModuleLayoutFields
                        csrfToken={csrfToken}
                        onPatch={(patch) => updateSection(index, patch)}
                        section={section}
                      />
                      <div className="studio-detail-actions">
                        <ModuleDetailActions
                          index={index}
                          onDuplicate={() => duplicateModule(index)}
                          onMove={(direction) => moveModule(index, direction)}
                          onRemove={() => removeModule(index)}
                          total={draftSchema.sections.length}
                        />
                      </div>
                    </>
                  );
                }
                if (section.type === 'friendLinks') {
                  const updateLink = (
                    linkIndex: number,
                    patch: Partial<FriendLinksSection['links'][number]>,
                  ) => updateSection(index, { links: patchAt(section.links, linkIndex, patch) });
                  return (
                    <>
                      <label className="studio-field">
                        <span>模块标题</span>
                        <input
                          maxLength={160}
                          onChange={(event) =>
                            updateSection(index, { title: event.target.value || undefined })
                          }
                          value={section.title ?? ''}
                        />
                      </label>
                      <label className="studio-field">
                        <span>模块描述</span>
                        <textarea
                          maxLength={400}
                          onChange={(event) =>
                            updateSection(index, { description: event.target.value || undefined })
                          }
                          placeholder="列表上方的简短说明（可选）"
                          rows={2}
                          value={section.description ?? ''}
                        />
                      </label>
                      <div className="studio-field">
                        <span>
                          友链（{section.links.length}/{32}）
                        </span>
                        <div className="studio-list">
                          {section.links.map((link, linkIndex) => (
                            <div className="studio-list-item" key={linkIndex}>
                              <div className="studio-list-item-head">
                                <strong>{link.name || '未命名友链'}</strong>
                                <div className="studio-row-actions is-visible">
                                  <button
                                    aria-label={`上移第 ${linkIndex + 1} 个友链`}
                                    disabled={linkIndex === 0}
                                    onClick={() => {
                                      const links = moveAt(section.links, linkIndex, -1);
                                      if (links) updateSection(index, { links });
                                    }}
                                    title="上移"
                                    type="button"
                                  >
                                    <ArrowUp size={12} />
                                  </button>
                                  <button
                                    aria-label={`下移第 ${linkIndex + 1} 个友链`}
                                    disabled={linkIndex === section.links.length - 1}
                                    onClick={() => {
                                      const links = moveAt(section.links, linkIndex, 1);
                                      if (links) updateSection(index, { links });
                                    }}
                                    title="下移"
                                    type="button"
                                  >
                                    <ArrowDown size={12} />
                                  </button>
                                  <button
                                    aria-label={`删除第 ${linkIndex + 1} 个友链`}
                                    disabled={section.links.length <= 1}
                                    onClick={() =>
                                      updateSection(index, {
                                        links: section.links.filter(
                                          (_, itemIndex) => itemIndex !== linkIndex,
                                        ),
                                      })
                                    }
                                    title="删除"
                                    type="button"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              </div>
                              <input
                                aria-label="友链名称"
                                maxLength={100}
                                onChange={(event) =>
                                  updateLink(linkIndex, { name: event.target.value })
                                }
                                placeholder="名称"
                                value={link.name}
                              />
                              <input
                                aria-label="友链地址"
                                maxLength={2_000}
                                onChange={(event) =>
                                  updateLink(linkIndex, { url: event.target.value })
                                }
                                placeholder="https://"
                                spellCheck={false}
                                value={link.url}
                              />
                              <MediaField
                                accept={['image']}
                                ariaLabel="头像或 Logo 地址"
                                canWrite
                                csrfToken={csrfToken}
                                onChange={(value) =>
                                  updateLink(linkIndex, { avatarUrl: value || undefined })
                                }
                                pickerTitle="选择友链头像"
                                placeholder="头像/Logo 地址（可选）"
                                value={link.avatarUrl ?? ''}
                                variant="compact"
                              />
                              <textarea
                                aria-label="友链简介"
                                maxLength={300}
                                onChange={(event) =>
                                  updateLink(linkIndex, {
                                    description: event.target.value || undefined,
                                  })
                                }
                                placeholder="简介（可选）"
                                rows={2}
                                value={link.description ?? ''}
                              />
                            </div>
                          ))}
                        </div>
                        <button
                          className="studio-btn studio-btn-full"
                          disabled={section.links.length >= 32}
                          onClick={() =>
                            updateSection(index, {
                              links: [
                                ...section.links,
                                {
                                  name: `新友链 ${section.links.length + 1}`,
                                  url: 'https://example.com',
                                },
                              ],
                            })
                          }
                          type="button"
                        >
                          <Plus size={12} />
                          添加友链
                        </button>
                      </div>
                      <ModuleLayoutFields
                        csrfToken={csrfToken}
                        onPatch={(patch) => updateSection(index, patch)}
                        section={section}
                      />
                      <div className="studio-detail-actions">
                        <ModuleDetailActions
                          index={index}
                          onDuplicate={() => duplicateModule(index)}
                          onMove={(direction) => moveModule(index, direction)}
                          onRemove={() => removeModule(index)}
                          total={draftSchema.sections.length}
                        />
                      </div>
                    </>
                  );
                }
                if (section.type === 'cardList') {
                  const updateCard = (
                    cardIndex: number,
                    patch: Partial<CardListSection['items'][number]>,
                  ) => updateSection(index, { items: patchAt(section.items, cardIndex, patch) });
                  return (
                    <>
                      <label className="studio-field">
                        <span>模块标题</span>
                        <input
                          maxLength={160}
                          onChange={(event) =>
                            updateSection(index, { title: event.target.value || undefined })
                          }
                          value={section.title ?? ''}
                        />
                      </label>
                      <label className="studio-field">
                        <span>模块描述</span>
                        <textarea
                          maxLength={400}
                          onChange={(event) =>
                            updateSection(index, { description: event.target.value || undefined })
                          }
                          placeholder="列表上方的简短说明（可选）"
                          rows={2}
                          value={section.description ?? ''}
                        />
                      </label>
                      <div className="studio-field">
                        <span>
                          卡片（{section.items.length}/{24}）
                        </span>
                        <div className="studio-list">
                          {section.items.map((item, cardIndex) => (
                            <div className="studio-list-item" key={cardIndex}>
                              <div className="studio-list-item-head">
                                <strong>{item.title || '未命名卡片'}</strong>
                                <div className="studio-row-actions is-visible">
                                  <button
                                    aria-label={`上移第 ${cardIndex + 1} 张卡片`}
                                    disabled={cardIndex === 0}
                                    onClick={() => {
                                      const items = moveAt(section.items, cardIndex, -1);
                                      if (items) updateSection(index, { items });
                                    }}
                                    title="上移"
                                    type="button"
                                  >
                                    <ArrowUp size={12} />
                                  </button>
                                  <button
                                    aria-label={`下移第 ${cardIndex + 1} 张卡片`}
                                    disabled={cardIndex === section.items.length - 1}
                                    onClick={() => {
                                      const items = moveAt(section.items, cardIndex, 1);
                                      if (items) updateSection(index, { items });
                                    }}
                                    title="下移"
                                    type="button"
                                  >
                                    <ArrowDown size={12} />
                                  </button>
                                  <button
                                    aria-label={`删除第 ${cardIndex + 1} 张卡片`}
                                    disabled={section.items.length <= 1}
                                    onClick={() =>
                                      updateSection(index, {
                                        items: section.items.filter(
                                          (_, itemIndex) => itemIndex !== cardIndex,
                                        ),
                                      })
                                    }
                                    title="删除"
                                    type="button"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              </div>
                              <input
                                aria-label="卡片标题"
                                maxLength={120}
                                onChange={(event) =>
                                  updateCard(cardIndex, { title: event.target.value })
                                }
                                placeholder="标题"
                                value={item.title}
                              />
                              <div className="studio-field-row">
                                <input
                                  aria-label="徽标"
                                  maxLength={40}
                                  onChange={(event) =>
                                    updateCard(cardIndex, {
                                      badge: event.target.value || undefined,
                                    })
                                  }
                                  placeholder="徽标，如 推荐"
                                  value={item.badge ?? ''}
                                />
                                <input
                                  aria-label="辅助信息"
                                  maxLength={80}
                                  onChange={(event) =>
                                    updateCard(cardIndex, { meta: event.target.value || undefined })
                                  }
                                  placeholder="辅助信息（可选）"
                                  value={item.meta ?? ''}
                                />
                              </div>
                              <input
                                aria-label="卡片链接"
                                maxLength={2_000}
                                onChange={(event) =>
                                  updateCard(cardIndex, { href: event.target.value || undefined })
                                }
                                placeholder="链接地址（可选）"
                                spellCheck={false}
                                value={item.href ?? ''}
                              />
                              <MediaField
                                accept={['image']}
                                ariaLabel="卡片图片地址"
                                canWrite
                                csrfToken={csrfToken}
                                onChange={(value) =>
                                  updateCard(cardIndex, { imageUrl: value || undefined })
                                }
                                pickerTitle="选择卡片封面"
                                placeholder="封面图片地址（可选）"
                                value={item.imageUrl ?? ''}
                                variant="compact"
                              />
                              <textarea
                                aria-label="卡片描述"
                                maxLength={400}
                                onChange={(event) =>
                                  updateCard(cardIndex, {
                                    description: event.target.value || undefined,
                                  })
                                }
                                placeholder="描述（可选）"
                                rows={2}
                                value={item.description ?? ''}
                              />
                            </div>
                          ))}
                        </div>
                        <button
                          className="studio-btn studio-btn-full"
                          disabled={section.items.length >= 24}
                          onClick={() =>
                            updateSection(index, {
                              items: [
                                ...section.items,
                                { title: `新卡片 ${section.items.length + 1}` },
                              ],
                            })
                          }
                          type="button"
                        >
                          <Plus size={12} />
                          添加卡片
                        </button>
                      </div>
                      <ModuleLayoutFields
                        csrfToken={csrfToken}
                        onPatch={(patch) => updateSection(index, patch)}
                        section={section}
                      />
                      <div className="studio-detail-actions">
                        <ModuleDetailActions
                          index={index}
                          onDuplicate={() => duplicateModule(index)}
                          onMove={(direction) => moveModule(index, direction)}
                          onRemove={() => removeModule(index)}
                          total={draftSchema.sections.length}
                        />
                      </div>
                    </>
                  );
                }
                if (section.type === 'featureGrid') {
                  const updateFeature = (
                    featureIndex: number,
                    patch: Partial<FeatureGridSection['features'][number]>,
                  ) => updateSection(index, { features: patchAt(section.features, featureIndex, patch) });
                  return (
                    <>
                      <label className="studio-field">
                        <span>模块标题</span>
                        <input
                          maxLength={160}
                          onChange={(event) =>
                            updateSection(index, { title: event.target.value || undefined })
                          }
                          value={section.title ?? ''}
                        />
                      </label>
                      <div className="studio-field">
                        <span>
                          功能项（{section.features.length}/{12}）
                        </span>
                        <div className="studio-list">
                          {section.features.map((feature, featureIndex) => (
                            <div className="studio-list-item" key={featureIndex}>
                              <div className="studio-list-item-head">
                                <strong>{feature.title || '未命名功能'}</strong>
                                <div className="studio-row-actions is-visible">
                                  <button
                                    aria-label={`上移第 ${featureIndex + 1} 个功能`}
                                    disabled={featureIndex === 0}
                                    onClick={() => {
                                      const features = moveAt(section.features, featureIndex, -1);
                                      if (features) updateSection(index, { features });
                                    }}
                                    title="上移"
                                    type="button"
                                  >
                                    <ArrowUp size={12} />
                                  </button>
                                  <button
                                    aria-label={`下移第 ${featureIndex + 1} 个功能`}
                                    disabled={featureIndex === section.features.length - 1}
                                    onClick={() => {
                                      const features = moveAt(section.features, featureIndex, 1);
                                      if (features) updateSection(index, { features });
                                    }}
                                    title="下移"
                                    type="button"
                                  >
                                    <ArrowDown size={12} />
                                  </button>
                                  <button
                                    aria-label={`删除第 ${featureIndex + 1} 个功能`}
                                    disabled={section.features.length <= 1}
                                    onClick={() =>
                                      updateSection(index, {
                                        features: section.features.filter(
                                          (_, itemIndex) => itemIndex !== featureIndex,
                                        ),
                                      })
                                    }
                                    title="删除"
                                    type="button"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              </div>
                              <input
                                aria-label="功能标题"
                                maxLength={100}
                                onChange={(event) =>
                                  updateFeature(featureIndex, { title: event.target.value })
                                }
                                placeholder="功能标题"
                                value={feature.title}
                              />
                              <textarea
                                aria-label="功能描述"
                                maxLength={600}
                                onChange={(event) =>
                                  updateFeature(featureIndex, { description: event.target.value })
                                }
                                placeholder="功能描述"
                                rows={2}
                                value={feature.description}
                              />
                              <input
                                aria-label="图标名称"
                                maxLength={40}
                                onChange={(event) =>
                                  updateFeature(featureIndex, {
                                    icon: event.target.value || undefined,
                                  })
                                }
                                placeholder="图标名称（可选）"
                                value={feature.icon ?? ''}
                              />
                            </div>
                          ))}
                        </div>
                        <button
                          className="studio-btn studio-btn-full"
                          disabled={section.features.length >= 12}
                          onClick={() =>
                            updateSection(index, {
                              features: [
                                ...section.features,
                                {
                                  title: `功能 ${section.features.length + 1}`,
                                  description: '在这里描述这个功能的用途。',
                                },
                              ],
                            })
                          }
                          type="button"
                        >
                          <Plus size={12} />
                          添加功能
                        </button>
                      </div>
                      <ModuleLayoutFields
                        csrfToken={csrfToken}
                        onPatch={(patch) => updateSection(index, patch)}
                        section={section}
                      />
                      <div className="studio-detail-actions">
                        <ModuleDetailActions
                          index={index}
                          onDuplicate={() => duplicateModule(index)}
                          onMove={(direction) => moveModule(index, direction)}
                          onRemove={() => removeModule(index)}
                          total={draftSchema.sections.length}
                        />
                      </div>
                    </>
                  );
                }
                if (section.type === 'callout') {
                  return (
                    <>
                      <label className="studio-field">
                        <span>模块标题</span>
                        <input
                          maxLength={160}
                          onChange={(event) =>
                            updateSection(index, { title: event.target.value || undefined })
                          }
                          value={section.title ?? ''}
                        />
                      </label>
                      <div className="studio-field">
                        <span>提示类型</span>
                        <div aria-label="提示类型" className="studio-segment studio-segment-block" role="group">
                          {CALLOUT_TONES.map((option) => (
                            <button
                              aria-pressed={(section.tone ?? 'info') === option.id}
                              key={option.id}
                              onClick={() => updateSection(index, { tone: option.id })}
                              type="button"
                            >
                              {option.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <label className="studio-field">
                        <span>提示内容</span>
                        <textarea
                          maxLength={2_000}
                          onChange={(event) => updateSection(index, { body: event.target.value })}
                          placeholder="填写提示内容"
                          rows={5}
                          value={section.body}
                        />
                      </label>
                      <ModuleLayoutFields
                        csrfToken={csrfToken}
                        onPatch={(patch) => updateSection(index, patch)}
                        section={section}
                      />
                      <div className="studio-detail-actions">
                        <ModuleDetailActions
                          index={index}
                          onDuplicate={() => duplicateModule(index)}
                          onMove={(direction) => moveModule(index, direction)}
                          onRemove={() => removeModule(index)}
                          total={draftSchema.sections.length}
                        />
                      </div>
                    </>
                  );
                }
                if (section.type === 'steps') {
                  const updateStep = (
                    stepIndex: number,
                    patch: Partial<StepsSection['steps'][number]>,
                  ) => updateSection(index, { steps: patchAt(section.steps, stepIndex, patch) });
                  return (
                    <>
                      <label className="studio-field">
                        <span>模块标题</span>
                        <input
                          maxLength={160}
                          onChange={(event) =>
                            updateSection(index, { title: event.target.value || undefined })
                          }
                          value={section.title ?? ''}
                        />
                      </label>
                      <label className="studio-field">
                        <span>模块描述</span>
                        <textarea
                          maxLength={400}
                          onChange={(event) =>
                            updateSection(index, { description: event.target.value || undefined })
                          }
                          placeholder="步骤上方的简短说明（可选）"
                          rows={2}
                          value={section.description ?? ''}
                        />
                      </label>
                      <div className="studio-field">
                        <span>
                          步骤（{section.steps.length}/{12}）
                        </span>
                        <div className="studio-list">
                          {section.steps.map((step, stepIndex) => (
                            <div className="studio-list-item" key={stepIndex}>
                              <div className="studio-list-item-head">
                                <strong>步骤 {stepIndex + 1}</strong>
                                <div className="studio-row-actions is-visible">
                                  <button
                                    aria-label={`上移第 ${stepIndex + 1} 步`}
                                    disabled={stepIndex === 0}
                                    onClick={() => {
                                      const steps = moveAt(section.steps, stepIndex, -1);
                                      if (steps) updateSection(index, { steps });
                                    }}
                                    title="上移"
                                    type="button"
                                  >
                                    <ArrowUp size={12} />
                                  </button>
                                  <button
                                    aria-label={`下移第 ${stepIndex + 1} 步`}
                                    disabled={stepIndex === section.steps.length - 1}
                                    onClick={() => {
                                      const steps = moveAt(section.steps, stepIndex, 1);
                                      if (steps) updateSection(index, { steps });
                                    }}
                                    title="下移"
                                    type="button"
                                  >
                                    <ArrowDown size={12} />
                                  </button>
                                  <button
                                    aria-label={`删除第 ${stepIndex + 1} 步`}
                                    disabled={section.steps.length <= 1}
                                    onClick={() =>
                                      updateSection(index, {
                                        steps: section.steps.filter(
                                          (_, itemIndex) => itemIndex !== stepIndex,
                                        ),
                                      })
                                    }
                                    title="删除"
                                    type="button"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              </div>
                              <input
                                aria-label="步骤标题"
                                maxLength={120}
                                onChange={(event) =>
                                  updateStep(stepIndex, { title: event.target.value })
                                }
                                placeholder="步骤标题"
                                value={step.title}
                              />
                              <textarea
                                aria-label="步骤说明"
                                maxLength={600}
                                onChange={(event) =>
                                  updateStep(stepIndex, { description: event.target.value })
                                }
                                placeholder="步骤说明"
                                rows={2}
                                value={step.description}
                              />
                            </div>
                          ))}
                        </div>
                        <button
                          className="studio-btn studio-btn-full"
                          disabled={section.steps.length >= 12}
                          onClick={() =>
                            updateSection(index, {
                              steps: [
                                ...section.steps,
                                {
                                  title: `步骤 ${section.steps.length + 1}`,
                                  description: '说明这一步要做什么。',
                                },
                              ],
                            })
                          }
                          type="button"
                        >
                          <Plus size={12} />
                          添加步骤
                        </button>
                      </div>
                      <ModuleLayoutFields
                        csrfToken={csrfToken}
                        onPatch={(patch) => updateSection(index, patch)}
                        section={section}
                      />
                      <div className="studio-detail-actions">
                        <ModuleDetailActions
                          index={index}
                          onDuplicate={() => duplicateModule(index)}
                          onMove={(direction) => moveModule(index, direction)}
                          onRemove={() => removeModule(index)}
                          total={draftSchema.sections.length}
                        />
                      </div>
                    </>
                  );
                }
                if (section.type === 'faq') {
                  const updateFaq = (
                    itemIndex: number,
                    patch: Partial<FaqSection['items'][number]>,
                  ) => updateSection(index, { items: patchAt(section.items, itemIndex, patch) });
                  return (
                    <>
                      <label className="studio-field">
                        <span>模块标题</span>
                        <input
                          maxLength={160}
                          onChange={(event) =>
                            updateSection(index, { title: event.target.value || undefined })
                          }
                          value={section.title ?? ''}
                        />
                      </label>
                      <label className="studio-field">
                        <span>模块描述</span>
                        <textarea
                          maxLength={400}
                          onChange={(event) =>
                            updateSection(index, { description: event.target.value || undefined })
                          }
                          placeholder="问答上方的简短说明（可选）"
                          rows={2}
                          value={section.description ?? ''}
                        />
                      </label>
                      <div className="studio-field">
                        <span>
                          问答（{section.items.length}/{20}）
                        </span>
                        <div className="studio-list">
                          {section.items.map((item, itemIndex) => (
                            <div className="studio-list-item" key={itemIndex}>
                              <div className="studio-list-item-head">
                                <strong>{item.question || '未命名问题'}</strong>
                                <div className="studio-row-actions is-visible">
                                  <button
                                    aria-label={`上移第 ${itemIndex + 1} 个问题`}
                                    disabled={itemIndex === 0}
                                    onClick={() => {
                                      const items = moveAt(section.items, itemIndex, -1);
                                      if (items) updateSection(index, { items });
                                    }}
                                    title="上移"
                                    type="button"
                                  >
                                    <ArrowUp size={12} />
                                  </button>
                                  <button
                                    aria-label={`下移第 ${itemIndex + 1} 个问题`}
                                    disabled={itemIndex === section.items.length - 1}
                                    onClick={() => {
                                      const items = moveAt(section.items, itemIndex, 1);
                                      if (items) updateSection(index, { items });
                                    }}
                                    title="下移"
                                    type="button"
                                  >
                                    <ArrowDown size={12} />
                                  </button>
                                  <button
                                    aria-label={`删除第 ${itemIndex + 1} 个问题`}
                                    disabled={section.items.length <= 1}
                                    onClick={() =>
                                      updateSection(index, {
                                        items: section.items.filter(
                                          (_, questionIndex) => questionIndex !== itemIndex,
                                        ),
                                      })
                                    }
                                    title="删除"
                                    type="button"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              </div>
                              <input
                                aria-label="问题"
                                maxLength={200}
                                onChange={(event) =>
                                  updateFaq(itemIndex, { question: event.target.value })
                                }
                                placeholder="问题"
                                value={item.question}
                              />
                              <textarea
                                aria-label="回答"
                                maxLength={1_200}
                                onChange={(event) =>
                                  updateFaq(itemIndex, { answer: event.target.value })
                                }
                                placeholder="回答"
                                rows={3}
                                value={item.answer}
                              />
                            </div>
                          ))}
                        </div>
                        <button
                          className="studio-btn studio-btn-full"
                          disabled={section.items.length >= 20}
                          onClick={() =>
                            updateSection(index, {
                              items: [
                                ...section.items,
                                {
                                  question: `常见问题 ${section.items.length + 1}`,
                                  answer: '在这里填写回答。',
                                },
                              ],
                            })
                          }
                          type="button"
                        >
                          <Plus size={12} />
                          添加问答
                        </button>
                      </div>
                      <ModuleLayoutFields
                        csrfToken={csrfToken}
                        onPatch={(patch) => updateSection(index, patch)}
                        section={section}
                      />
                      <div className="studio-detail-actions">
                        <ModuleDetailActions
                          index={index}
                          onDuplicate={() => duplicateModule(index)}
                          onMove={(direction) => moveModule(index, direction)}
                          onRemove={() => removeModule(index)}
                          total={draftSchema.sections.length}
                        />
                      </div>
                    </>
                  );
                }
                if (section.type === 'mediaGallery') {
                  const updateItem = (
                    itemIndex: number,
                    patch: Partial<MediaGallerySection['items'][number]>,
                  ) => updateSection(index, { items: patchAt(section.items, itemIndex, patch) });
                  return (
                    <>
                      <label className="studio-field">
                        <span>模块标题</span>
                        <input
                          maxLength={160}
                          onChange={(event) =>
                            updateSection(index, { title: event.target.value || undefined })
                          }
                          value={section.title ?? ''}
                        />
                      </label>
                      <label className="studio-field">
                        <span>模块描述</span>
                        <textarea
                          maxLength={400}
                          onChange={(event) =>
                            updateSection(index, { description: event.target.value || undefined })
                          }
                          placeholder="图集上方的简短说明（可选）"
                          rows={2}
                          value={section.description ?? ''}
                        />
                      </label>
                      <div className="studio-field-row">
                        <label className="studio-field">
                          <span>布局</span>
                          <select
                            onChange={(event) =>
                              updateSection(index, {
                                layout: event.target.value as MediaGallerySection['layout'],
                              })
                            }
                            value={section.layout ?? 'grid'}
                          >
                            {GALLERY_LAYOUT_OPTIONS.map((option) => (
                              <option key={option.id} value={option.id}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="studio-field">
                          <span>列数</span>
                          <select
                            onChange={(event) =>
                              updateSection(index, { columns: Number(event.target.value) })
                            }
                            value={section.columns ?? 3}
                          >
                            {[2, 3, 4].map((option) => (
                              <option key={option} value={option}>
                                {option} 列
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <label className="studio-field">
                        <span>画面比例</span>
                        <select
                          onChange={(event) =>
                            updateSection(index, {
                              aspect: event.target.value as MediaGallerySection['aspect'],
                            })
                          }
                          value={section.aspect ?? 'landscape'}
                        >
                          {GALLERY_ASPECT_OPTIONS.map((option) => (
                            <option key={option.id} value={option.id}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <div className="studio-field">
                        <span>
                          媒体条目（{section.items.length}/{24}）
                        </span>
                        <div className="studio-list">
                          {section.items.map((item, itemIndex) => {
                            const kind = item.type ?? 'image';
                            const accepts = mediaAcceptFor(kind);
                            return (
                              <div className="studio-list-item" key={itemIndex}>
                                <div className="studio-list-item-head">
                                  <strong>
                                    {item.title?.trim() ||
                                      `${
                                        MEDIA_TYPE_OPTIONS.find((option) => option.id === kind)?.label ??
                                        '图片'
                                      } ${itemIndex + 1}`}
                                  </strong>
                                  <div className="studio-row-actions is-visible">
                                    <button
                                      aria-label={`上移第 ${itemIndex + 1} 个媒体`}
                                      disabled={itemIndex === 0}
                                      onClick={() => {
                                        const items = moveAt(section.items, itemIndex, -1);
                                        if (items) updateSection(index, { items });
                                      }}
                                      title="上移"
                                      type="button"
                                    >
                                      <ArrowUp size={12} />
                                    </button>
                                    <button
                                      aria-label={`下移第 ${itemIndex + 1} 个媒体`}
                                      disabled={itemIndex === section.items.length - 1}
                                      onClick={() => {
                                        const items = moveAt(section.items, itemIndex, 1);
                                        if (items) updateSection(index, { items });
                                      }}
                                      title="下移"
                                      type="button"
                                    >
                                      <ArrowDown size={12} />
                                    </button>
                                    <button
                                      aria-label={`删除第 ${itemIndex + 1} 个媒体`}
                                      disabled={section.items.length <= 1}
                                      onClick={() =>
                                        updateSection(index, {
                                          items: section.items.filter(
                                            (_, mediaIndex) => mediaIndex !== itemIndex,
                                          ),
                                        })
                                      }
                                      title="删除"
                                      type="button"
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  </div>
                                </div>
                                <div className="studio-field-row">
                                  <select
                                    aria-label="媒体类型"
                                    onChange={(event) =>
                                      updateItem(itemIndex, {
                                        type: event.target.value as 'image' | 'video' | 'audio',
                                      })
                                    }
                                    value={kind}
                                  >
                                    {MEDIA_TYPE_OPTIONS.map((option) => (
                                      <option key={option.id} value={option.id}>
                                        {option.label}
                                      </option>
                                    ))}
                                  </select>
                                  <input
                                    aria-label="标题"
                                    maxLength={120}
                                    onChange={(event) =>
                                      updateItem(itemIndex, {
                                        title: event.target.value || undefined,
                                      })
                                    }
                                    placeholder="标题（可选）"
                                    value={item.title ?? ''}
                                  />
                                </div>
                                <MediaField
                                  accept={accepts}
                                  ariaLabel={
                                    kind === 'video' ? '视频地址' : kind === 'audio' ? '音频地址' : '图片地址'
                                  }
                                  canWrite
                                  clearable={false}
                                  csrfToken={csrfToken}
                                  onChange={(value) => {
                                    const next = value.trim();
                                    if (!next) return;
                                    updateItem(itemIndex, {
                                      src: next,
                                      mediaId: mediaIdFromUrl(next) ?? undefined,
                                    });
                                  }}
                                  pickerTitle={`选择${
                                    MEDIA_TYPE_OPTIONS.find((option) => option.id === kind)?.label ?? '媒体'
                                  }`}
                                  placeholder="从媒体库选择或填写地址"
                                  value={item.src}
                                  variant="compact"
                                />
                                {kind !== 'image' && (
                                  <MediaField
                                    accept={['image']}
                                    ariaLabel="封面图地址"
                                    canWrite
                                    csrfToken={csrfToken}
                                    onChange={(value) =>
                                      updateItem(itemIndex, { posterUrl: value || undefined })
                                    }
                                    pickerTitle={kind === 'video' ? '选择视频封面' : '选择音频封面'}
                                    placeholder="封面图（可选）"
                                    value={item.posterUrl ?? ''}
                                    variant="compact"
                                  />
                                )}
                                {kind === 'image' && (
                                  <input
                                    aria-label="替代文本"
                                    maxLength={200}
                                    onChange={(event) =>
                                      updateItem(itemIndex, {
                                        alt: event.target.value || undefined,
                                      })
                                    }
                                    placeholder="替代文本 alt（可选）"
                                    value={item.alt ?? ''}
                                  />
                                )}
                                <textarea
                                  aria-label="说明文字"
                                  maxLength={300}
                                  onChange={(event) =>
                                    updateItem(itemIndex, { caption: event.target.value || undefined })
                                  }
                                  placeholder="说明文字（可选）"
                                  rows={2}
                                  value={item.caption ?? ''}
                                />
                                <input
                                  aria-label="链接地址"
                                  maxLength={2_000}
                                  onChange={(event) =>
                                    updateItem(itemIndex, { href: event.target.value || undefined })
                                  }
                                  placeholder="点击说明跳转的链接（可选）"
                                  spellCheck={false}
                                  value={item.href ?? ''}
                                />
                              </div>
                            );
                          })}
                        </div>
                        <button
                          className="studio-btn studio-btn-full"
                          disabled={section.items.length >= 24}
                          onClick={() =>
                            updateSection(index, {
                              items: [
                                ...section.items,
                                {
                                  type: 'image',
                                  src: '/favicon.svg',
                                  alt: `图片 ${section.items.length + 1}`,
                                },
                              ],
                            })
                          }
                          type="button"
                        >
                          <Plus size={12} />
                          添加媒体
                        </button>
                      </div>
                      <ModuleLayoutFields
                        csrfToken={csrfToken}
                        onPatch={(patch) => updateSection(index, patch)}
                        section={section}
                      />
                      <div className="studio-detail-actions">
                        <ModuleDetailActions
                          index={index}
                          onDuplicate={() => duplicateModule(index)}
                          onMove={(direction) => moveModule(index, direction)}
                          onRemove={() => removeModule(index)}
                          total={draftSchema.sections.length}
                        />
                      </div>
                    </>
                  );
                }
                if (section.type === 'mediaShowcase') {
                  const updateItem = (
                    itemIndex: number,
                    patch: Partial<MediaShowcaseSection['items'][number]>,
                  ) => updateSection(index, { items: patchAt(section.items, itemIndex, patch) });
                  return (
                    <>
                      <label className="studio-field">
                        <span>模块标题</span>
                        <input
                          maxLength={160}
                          onChange={(event) =>
                            updateSection(index, { title: event.target.value || undefined })
                          }
                          value={section.title ?? ''}
                        />
                      </label>
                      <label className="studio-field">
                        <span>模块描述</span>
                        <textarea
                          maxLength={400}
                          onChange={(event) =>
                            updateSection(index, { description: event.target.value || undefined })
                          }
                          placeholder="展示区上方的简短说明（可选）"
                          rows={2}
                          value={section.description ?? ''}
                        />
                      </label>
                      <div className="studio-field">
                        <span>
                          展示项（{section.items.length}/{24}）
                        </span>
                        <div className="studio-list">
                          {section.items.map((item, itemIndex) => {
                            const kind = item.mediaType ?? 'image';
                            return (
                              <div className="studio-list-item" key={itemIndex}>
                                <div className="studio-list-item-head">
                                  <strong>{item.title?.trim() || `展示项 ${itemIndex + 1}`}</strong>
                                  <div className="studio-row-actions is-visible">
                                    <button
                                      aria-label={`上移第 ${itemIndex + 1} 个展示项`}
                                      disabled={itemIndex === 0}
                                      onClick={() => {
                                        const items = moveAt(section.items, itemIndex, -1);
                                        if (items) updateSection(index, { items });
                                      }}
                                      title="上移"
                                      type="button"
                                    >
                                      <ArrowUp size={12} />
                                    </button>
                                    <button
                                      aria-label={`下移第 ${itemIndex + 1} 个展示项`}
                                      disabled={itemIndex === section.items.length - 1}
                                      onClick={() => {
                                        const items = moveAt(section.items, itemIndex, 1);
                                        if (items) updateSection(index, { items });
                                      }}
                                      title="下移"
                                      type="button"
                                    >
                                      <ArrowDown size={12} />
                                    </button>
                                    <button
                                      aria-label={`删除第 ${itemIndex + 1} 个展示项`}
                                      disabled={section.items.length <= 1}
                                      onClick={() =>
                                        updateSection(index, {
                                          items: section.items.filter(
                                            (_, showcaseIndex) => showcaseIndex !== itemIndex,
                                          ),
                                        })
                                      }
                                      title="删除"
                                      type="button"
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  </div>
                                </div>
                                <input
                                  aria-label="标题"
                                  maxLength={120}
                                  onChange={(event) =>
                                    updateItem(itemIndex, { title: event.target.value })
                                  }
                                  placeholder="标题"
                                  value={item.title}
                                />
                                <div className="studio-field-row">
                                  <select
                                    aria-label="展示媒体类型"
                                    onChange={(event) =>
                                      updateItem(itemIndex, {
                                        mediaType: event.target.value as
                                          | 'image'
                                          | 'video'
                                          | 'audio',
                                      })
                                    }
                                    value={kind}
                                  >
                                    {MEDIA_TYPE_OPTIONS.map((option) => (
                                      <option key={option.id} value={option.id}>
                                        {option.label}
                                      </option>
                                    ))}
                                  </select>
                                  <MediaField
                                    accept={mediaAcceptFor(kind)}
                                    ariaLabel="展示媒体地址"
                                    canWrite
                                    csrfToken={csrfToken}
                                    onChange={(value) =>
                                      updateItem(itemIndex, { src: value || undefined })
                                    }
                                    pickerTitle={`选择展示${
                                      MEDIA_TYPE_OPTIONS.find((option) => option.id === kind)?.label ??
                                      '媒体'
                                    }`}
                                    placeholder="媒体地址（可选）"
                                    value={item.src ?? ''}
                                    variant="compact"
                                  />
                                </div>
                                {kind !== 'image' && (
                                  <MediaField
                                    accept={['image']}
                                    ariaLabel="封面图地址"
                                    canWrite
                                    csrfToken={csrfToken}
                                    onChange={(value) =>
                                      updateItem(itemIndex, { posterUrl: value || undefined })
                                    }
                                    pickerTitle={kind === 'video' ? '选择视频封面' : '选择音频封面'}
                                    placeholder="封面图（可选）"
                                    value={item.posterUrl ?? ''}
                                    variant="compact"
                                  />
                                )}
                                <textarea
                                  aria-label="描述"
                                  maxLength={400}
                                  onChange={(event) =>
                                    updateItem(itemIndex, {
                                      description: event.target.value || undefined,
                                    })
                                  }
                                  placeholder="描述（可选）"
                                  rows={2}
                                  value={item.description ?? ''}
                                />
                                <div className="studio-field-row">
                                  <input
                                    aria-label="标签"
                                    maxLength={40}
                                    onChange={(event) =>
                                      updateItem(itemIndex, {
                                        badge: event.target.value || undefined,
                                      })
                                    }
                                    placeholder="标签（可选）"
                                    value={item.badge ?? ''}
                                  />
                                  <input
                                    aria-label="元信息"
                                    maxLength={80}
                                    onChange={(event) =>
                                      updateItem(itemIndex, {
                                        meta: event.target.value || undefined,
                                      })
                                    }
                                    placeholder="元信息（可选）"
                                    value={item.meta ?? ''}
                                  />
                                </div>
                                <input
                                  aria-label="链接地址"
                                  maxLength={2_000}
                                  onChange={(event) =>
                                    updateItem(itemIndex, { href: event.target.value || undefined })
                                  }
                                  placeholder="详情链接（可选）"
                                  spellCheck={false}
                                  value={item.href ?? ''}
                                />
                              </div>
                            );
                          })}
                        </div>
                        <button
                          className="studio-btn studio-btn-full"
                          disabled={section.items.length >= 24}
                          onClick={() =>
                            updateSection(index, {
                              items: [
                                ...section.items,
                                {
                                  title: `新项目 ${section.items.length + 1}`,
                                  description: '在这里填写项目或作品说明。',
                                  mediaType: 'image',
                                  src: '/favicon.svg',
                                  alt: `项目 ${section.items.length + 1}`,
                                },
                              ],
                            })
                          }
                          type="button"
                        >
                          <Plus size={12} />
                          添加展示项
                        </button>
                      </div>
                      <ModuleLayoutFields
                        csrfToken={csrfToken}
                        onPatch={(patch) => updateSection(index, patch)}
                        section={section}
                      />
                      <div className="studio-detail-actions">
                        <ModuleDetailActions
                          index={index}
                          onDuplicate={() => duplicateModule(index)}
                          onMove={(direction) => moveModule(index, direction)}
                          onRemove={() => removeModule(index)}
                          total={draftSchema.sections.length}
                        />
                      </div>
                    </>
                  );
                }
                if (section.type === 'comments') {
                  return (
                    <>
                      <label className="studio-field">
                        <span>模块标题</span>
                        <input
                          maxLength={160}
                          onChange={(event) =>
                            updateSection(index, { title: event.target.value || undefined })
                          }
                          placeholder="留空使用当前语言的默认标题"
                          value={section.title ?? ''}
                        />
                      </label>
                      <label className="studio-field">
                        <span>模块描述</span>
                        <textarea
                          maxLength={400}
                          onChange={(event) =>
                            updateSection(index, { description: event.target.value || undefined })
                          }
                          placeholder="留空使用默认说明"
                          rows={2}
                          value={section.description ?? ''}
                        />
                      </label>
                      <p className="studio-note">
                        {commentsReady ? (
                          <>
                            评论区已就绪：复用后台 Gitalk 配置，留言保存在 GitHub Issues。每个页面最多一个；文章页是否显示由文章编辑器的「启用评论区」单独控制。
                          </>
                        ) : (
                          <>
                            评论区尚未配置或未启用，前台不会渲染该模块。请先到后台{' '}
                            <a href="/admin/settings" rel="noreferrer" target="_blank">
                              Settings → 评论
                            </a>{' '}
                            完成 Gitalk 配置并启用。
                          </>
                        )}
                      </p>
                      <ModuleLayoutFields
                        csrfToken={csrfToken}
                        onPatch={(patch) => updateSection(index, patch)}
                        section={section}
                      />
                      <div className="studio-detail-actions">
                        <ModuleDetailActions
                          index={index}
                          onMove={(direction) => moveModule(index, direction)}
                          onRemove={() => removeModule(index)}
                          total={draftSchema.sections.length}
                        />
                      </div>
                    </>
                  );
                }
                if (section.type !== 'richText') {
                  return (
                    <>
                      <p className="studio-note">
                        {section.type} 区块由 AI 生成或 JSON 编辑维护，暂不支持可视化修改。
                      </p>
                      <div className="studio-inline-actions studio-inline-actions-wide">
                        <button
                          className="studio-btn"
                          disabled={index === 0}
                          onClick={() => moveModule(index, -1)}
                          type="button"
                        >
                          <ArrowUp size={12} />
                          上移
                        </button>
                        <button
                          className="studio-btn"
                          disabled={index === draftSchema.sections.length - 1}
                          onClick={() => moveModule(index, 1)}
                          type="button"
                        >
                          <ArrowDown size={12} />
                          下移
                        </button>
                        <button
                          className="studio-btn studio-btn-danger"
                          onClick={() => removeModule(index)}
                          type="button"
                        >
                          <Trash2 size={12} />
                          删除
                        </button>
                      </div>
                      <button className="studio-btn studio-btn-full" onClick={openJsonView} type="button">
                        <Code2 size={13} />
                        在 JSON 中编辑
                      </button>
                    </>
                  );
                }
                return (
                  <>
                    <label className="studio-field">
                      <span>模块名称</span>
                      <input
                        maxLength={160}
                        onChange={(event) => updateSection(index, { title: event.target.value })}
                        value={section.title ?? ''}
                      />
                    </label>
                    <ModuleLayoutFields
                      csrfToken={csrfToken}
                      onPatch={(patch) => updateSection(index, patch)}
                      section={section}
                    />
                    <div className="studio-detail-actions">
                      <button
                        className="studio-btn studio-btn-primary studio-btn-full"
                        onClick={() => setModuleEditor({ index, isNew: false })}
                        type="button"
                      >
                        编辑内容
                      </button>
                      <div className="studio-inline-actions studio-inline-actions-wide">
                        <button
                          aria-label="上移模块"
                          className="studio-btn"
                          disabled={index === 0}
                          onClick={() => moveModule(index, -1)}
                          type="button"
                        >
                          <ArrowUp size={12} />
                          上移
                        </button>
                        <button
                          aria-label="下移模块"
                          className="studio-btn"
                          disabled={index === draftSchema.sections.length - 1}
                          onClick={() => moveModule(index, 1)}
                          type="button"
                        >
                          <ArrowDown size={12} />
                          下移
                        </button>
                        <button aria-label="复制模块" className="studio-btn" onClick={() => duplicateModule(index)} type="button">
                          复制
                        </button>
                        <button
                          aria-label="删除模块"
                          className="studio-btn studio-btn-danger"
                          onClick={() => removeModule(index)}
                          type="button"
                        >
                          <Trash2 size={12} />
                          删除
                        </button>
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>
          )}

          {selection.kind === 'page' && activePage && (
            <div className="studio-detail studio-view-enter">
              <div className="studio-section-head">
                <p className="studio-label">页面设置</p>
                {panelTab !== 'page' && (
                  <button className="studio-back" onClick={backToOverview} type="button">
                    返回
                  </button>
                )}
              </div>
              <label className="studio-field">
                <span>页面名称</span>
                <input maxLength={160} onChange={(event) => setPageTitle(event.target.value)} value={pageTitle} />
              </label>
              <label className="studio-field">
                <span>页面路径</span>
                <input
                  autoComplete="off"
                  disabled={activePage.slug === HOME_MODULES_SLUG}
                  maxLength={80}
                  onChange={(event) => setPageSlug(event.target.value.toLowerCase())}
                  spellCheck={false}
                  value={pageSlug}
                />
                <small>
                  {activePage.slug === HOME_MODULES_SLUG
                    ? `首页内容页使用保留路径 home-modules，不能修改；当前语言首页地址：${localizePath('/', activeLocale)}`
                    : `公开地址：${localizePath(`/pages/${pageSlug || activePage.slug}`, activeLocale)}`}
                </small>
              </label>
              <label className="studio-field">
                <span>SEO 描述</span>
                <textarea
                  maxLength={600}
                  onChange={(event) => setPageDescription(event.target.value)}
                  rows={4}
                  value={pageDescription}
                />
              </label>
              <button
                className="studio-btn studio-btn-primary studio-btn-full"
                disabled={busy}
                onClick={() => void savePageMeta()}
                type="button"
              >
                保存页面信息
              </button>
              {multilingualEnabled && (
              <div className="studio-translations">
                <div className="studio-section-head">
                  <p className="studio-label">语言版本</p>
                  <span className="studio-row-flag">
                    {LOCALE_META[activeLocale].label} · {activeTranslationMap.size}/{LOCALES.length}
                  </span>
                </div>
                {missingPageLocales.length > 0 && selectedTranslateModel && (
                  <details className="studio-translate-box">
                    <summary>翻译设置</summary>
                    <label className="studio-field">
                      <span>AI 模型</span>
                      <select
                        aria-label="翻译模型"
                        disabled={busy}
                        onChange={(event) => setTranslateModelKey(event.target.value)}
                        value={toTranslateModelKey(selectedTranslateModel)}
                      >
                        {availableTranslateModels.map((model) => (
                          <option
                            key={toTranslateModelKey(model)}
                            value={toTranslateModelKey(model)}
                          >
                            {model.label} · {model.providerName}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="studio-translate-options">
                      <label className="studio-checkbox">
                        <input
                          checked={translateOptimize}
                          disabled={busy}
                          onChange={(event) => setTranslateOptimize(event.target.checked)}
                          type="checkbox"
                        />
                        优化润色
                      </label>
                      {searchAvailable && (
                        <label
                          className="studio-checkbox"
                          title={`使用 ${searchAvailability.providerName ?? 'DeepSeek'} 官方搜索辅助翻译`}
                        >
                          <input
                            checked={translateSearch}
                            disabled={busy}
                            onChange={(event) => setTranslateSearch(event.target.checked)}
                            type="checkbox"
                          />
                          DeepSeek 搜索
                        </label>
                      )}
                    </div>
                    <label className="studio-field">
                      <span>翻译要求（可选）</span>
                      <input
                        aria-label="翻译要求"
                        disabled={busy}
                        maxLength={2000}
                        onChange={(event) => setTranslateInstructions(event.target.value)}
                        placeholder="术语、语气或格式偏好"
                        value={translateInstructions}
                      />
                    </label>
                  </details>
                )}
                {missingPageLocales.length > 0 && !selectedTranslateModel && (
                  <p className="studio-hint">
                    当前没有可用 AI 模型，将复制当前版本作为草稿；配置 Provider 与密钥后即可自动检测语言并翻译。
                  </p>
                )}
                <ul className="studio-translation-list">
                  {LOCALES.map((targetLocale) => {
                    const translation = activeTranslationMap.get(targetLocale);
                    const isCurrent = targetLocale === activeLocale;
                    if (translation) {
                      return (
                        <li key={targetLocale}>
                          <button
                            className={`studio-translation-item${isCurrent ? ' is-active' : ''}`}
                            disabled={busy || isCurrent}
                            onClick={() => {
                              if (!isCurrent) void openPage(translation.id);
                            }}
                            title={translation.title}
                            type="button"
                          >
                            <span className="studio-locale-badge">{LOCALE_META[targetLocale].shortLabel}</span>
                            <span className="studio-translation-title">{translation.title || '未命名页面'}</span>
                            <span
                              className={`studio-row-flag${
                                translation.status === 'published' ? ' is-published' : ' is-draft'
                              }`}
                            >
                              {isCurrent
                                ? '当前'
                                : translation.status === 'published'
                                  ? translation.hasUnpublishedChanges
                                    ? '有修改'
                                    : '已发布'
                                  : '草稿'}
                            </span>
                          </button>
                        </li>
                      );
                    }
                    const aiBusy =
                      pageTranslateBusy?.locale === targetLocale && pageTranslateBusy.mode === 'ai';
                    const copyBusy =
                      pageTranslateBusy?.locale === targetLocale &&
                      pageTranslateBusy.mode === 'copy';
                    return (
                      <li key={targetLocale}>
                        <div className="studio-translation-missing">
                          <span className="studio-translation-missing-label">
                            <span className="studio-locale-badge">
                              {LOCALE_META[targetLocale].shortLabel}
                            </span>
                            {LOCALE_META[targetLocale].label}
                          </span>
                          <span className="studio-translation-missing-actions">
                            {selectedTranslateModel ? (
                              <button
                                className="studio-btn studio-btn-xs"
                                disabled={busy || autoSaving}
                                onClick={() => void createPageTranslation(targetLocale, 'ai')}
                                title={`AI 自动识别语言并生成${LOCALE_META[targetLocale].label}草稿`}
                                type="button"
                              >
                                {aiBusy ? '翻译中…' : 'AI 翻译'}
                              </button>
                            ) : (
                              <button
                                className="studio-btn studio-btn-xs"
                                disabled={busy || autoSaving}
                                onClick={() => void createPageTranslation(targetLocale, 'copy')}
                                title={`复制当前已保存版本为${LOCALE_META[targetLocale].label}草稿`}
                                type="button"
                              >
                                {copyBusy ? '复制中…' : '复制'}
                              </button>
                            )}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {otherLanguagePages.length > 0 && (
                  <div className="studio-other-pages">
                    <div className="studio-section-head">
                      <p className="studio-label">其他语言页面</p>
                      <span className="studio-row-flag">{otherLanguagePages.length}</span>
                    </div>
                    <p className="studio-hint">
                      可直接打开；独立页面可关联为当前翻译组的译文，关联只调整翻译组归属，不修改内容或发布状态。
                    </p>
                    <ul className="studio-translation-list">
                      {otherLanguagePages.map((page) => {
                        const pageLocale = page.locale ?? DEFAULT_LOCALE;
                        const groupSize =
                          pageTranslationGroupSizes.get(translationGroupKey(page)) ?? 1;
                        const independent = groupSize === 1;
                        const localeOccupied = activeTranslationMap.has(pageLocale);
                        const attachable = independent && !localeOccupied;
                        const attaching = attachBusyId === page.id;
                        return (
                          <li className="studio-other-page-row" key={page.id}>
                            <button
                              className="studio-translation-item studio-translation-item--other"
                              disabled={busy}
                              onClick={() => {
                                void openPage(page.id);
                              }}
                              title={page.title}
                              type="button"
                            >
                              <span className="studio-locale-badge" title={LOCALE_META[pageLocale].label}>
                                {LOCALE_META[pageLocale].shortLabel}
                              </span>
                              <span className="studio-translation-title">
                                {page.title || '未命名页面'}
                              </span>
                              <span
                                className={`studio-row-flag${
                                  page.status === 'published' ? ' is-published' : ' is-draft'
                                }`}
                              >
                                {page.status !== 'published'
                                  ? '草稿'
                                  : page.hasUnpublishedChanges
                                    ? '有修改'
                                    : '已发布'}
                              </span>
                            </button>
                            <button
                              className="studio-btn studio-btn-xs studio-translation-attach"
                              disabled={!attachable || busy || autoSaving || attachBusyId !== null}
                              onClick={() => void attachOtherPage(page)}
                              title={
                                localeOccupied
                                  ? `当前翻译组已存在${LOCALE_META[pageLocale].label}版本。`
                                  : !independent
                                    ? '该页面已属于其他翻译组，不能直接关联。'
                                    : autoSaving
                                      ? '请等待自动保存完成。'
                                      : '关联为当前翻译组的译文；不会修改内容或发布状态。'
                              }
                              type="button"
                            >
                              {attaching ? '关联中…' : '关联'}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
              )}
              <div className="studio-inline-actions studio-inline-actions-wide">
              <button className="studio-btn" disabled={busy || autoSaving} onClick={() => void handlePublish()} type="button">
                发布
              </button>
                <button className="studio-btn" disabled={busy} onClick={() => void duplicatePage()} type="button">
                  <Copy size={13} />
                  复制
                </button>
                <button
                  className="studio-btn studio-btn-danger"
                  disabled={busy}
                  onClick={() => void deleteActivePage()}
                  type="button"
                >
                  <Trash2 size={13} />
                  删除
                </button>
              </div>
              {activePage.status === 'published' && (
                <a
                  className="studio-btn studio-btn-full"
                  href={
                    activePage.slug === HOME_MODULES_SLUG
                      ? localizePath('/', activeLocale)
                      : localizePath(`/pages/${activePage.slug}`, activeLocale)
                  }
                  rel="noreferrer"
                  target="_blank"
                >
                  <ExternalLink size={13} />
                  {activePage.slug === HOME_MODULES_SLUG ? '查看公开首页' : '查看公开页面'}
                </a>
              )}
              <p className="studio-hint">
                v{activePage.version}
                {activePage.hasUnpublishedChanges ? ' · 有未发布修改' : ''}
                {activePage.status === 'published' ? ' · 已发布' : ' · 尚未发布'}
              </p>
            </div>
          )}

          {selection.kind === 'post' && (
            <div className="studio-detail studio-view-enter">
              <div className="studio-section-head">
                <p className="studio-label">文章</p>
                <button className="studio-back" onClick={backToOverview} type="button">
                  返回
                </button>
              </div>
              <p className="studio-note">已在 Haklex 编辑器中打开；保存与发布使用原有 posts API。</p>
            </div>
          )}
        </aside>
      </div>

      {moduleEditor && currentModule && (
        <StudioSectionEditor
          csrfToken={csrfToken}
          initialLitexml={currentModule.litexml}
          onCancel={cancelModuleEditor}
          onSave={saveSelectedModule}
          title={currentModule.title ?? '页面内容模块'}
        />
      )}

      {postLoading && (
        <div className="studio-overlay studio-loading-overlay" role="status">
          <p>正在打开 Haklex Editor…</p>
        </div>
      )}

      {postEditor && (
        <div className="studio-post-overlay" role="dialog" aria-modal="true" aria-label="编辑文章">
          <BlogEditor
            backHref="/admin/studio"
            backLabel="Studio"
            canConvertToPage
            canPublish
            commentsAvailable={commentsReady}
            csrfToken={csrfToken}
            models={postEditor.models}
            onConvertedToPage={openConvertedPage}
            post={postEditor.post}
            searchAvailability={searchAvailability}
          />
        </div>
      )}

    </div>
  );
}

export default StudioApp;
