import { DEFAULT_LOCALE, LOCALE_META, type Locale } from '@/i18n/config';
import { getT } from '@/i18n';
import type { PageRenderModel } from '@/lib/page-schema';
import { safePageHref } from '@/lib/page-schema';
import type { CSSProperties } from 'react';
import { RichArticleContent } from '@/components/article/RichArticleContent';
import MediaGallery from '@/components/media/MediaGallery';
import MediaImage from '@/components/media/MediaImage';
import { MediaLightboxHost } from '@/components/media/ImageLightbox';
import GitalkComments from '@/components/comments/GitalkComments';
import type { GitalkConfig } from '@/config/gitalk';
import { SchemaChart } from './SchemaChart';
import {
  SchemaBookList,
  SchemaCardList,
  SchemaFeatureGrid,
  SchemaFriendLinks,
  SchemaMediaShowcase,
} from './SchemaLists';
import { SchemaCallout, SchemaFaq, SchemaSteps } from './SchemaContent';
import styles from './PageSchemaRenderer.module.css';

type LayoutSection = {
  align?: 'left' | 'center';
  background?: 'none' | 'subtle' | 'contrast';
  backgroundImage?: string;
  spacing?: 'compact' | 'normal' | 'spacious';
  width?: 'narrow' | 'standard' | 'full';
  widthPercent?: number;
};

function backgroundVar(url: string): CSSProperties {
  return { ['--section-bg-image' as string]: `url(${JSON.stringify(url)})` } as CSSProperties;
}

function layoutSectionProps(section: LayoutSection) {
  const style: CSSProperties = {
    ...(section.widthPercent ? { maxWidth: `${section.widthPercent}%` } : {}),
    ...(section.backgroundImage ? backgroundVar(section.backgroundImage) : {}),
  };
  return {
    'data-align': section.align ?? 'left',
    'data-background': section.background ?? 'none',
    ...(section.backgroundImage ? { 'data-background-image': 'true' } : {}),
    'data-spacing': section.spacing ?? 'normal',
    'data-width': section.width ?? 'standard',
    ...(Object.keys(style).length > 0 ? { style } : {}),
  };
}

/**
 * Schema-driven public page renderer. Only known section types are rendered;
 * every string is escaped by React and richText sections use Haklex's
 * RichRenderer. No raw HTML from a model is ever injected.
 */
export function PageSchemaRenderer({
  model,
  locale = DEFAULT_LOCALE,
  commentsConfig = null,
  studio = false,
  initialTheme = 'light',
}: {
  model: PageRenderModel;
  locale?: Locale;
  /** Shared Gitalk config resolved server-side for this page's public path. */
  commentsConfig?: GitalkConfig | null;
  /** Studio preview: show a placeholder when comments are not configured yet. */
  studio?: boolean;
  /** Request-time resolved theme, used for the first paint of rich content. */
  initialTheme?: 'light' | 'dark';
}) {
  const t = getT(locale);
  return (
    <div className={styles.page}>
      {model.sections.map((section, index) => {
        if ('visible' in section && section.visible === false) return null;
        if (section.type === 'hero') {
          return (
            <section
              className={styles.hero}
              data-background-image={section.backgroundImage ? 'true' : undefined}
              data-motion-intro
              data-studio-module={index}
              key={`hero-${index}`}
              style={section.backgroundImage ? backgroundVar(section.backgroundImage) : undefined}
            >
              <div className={styles.heroCopy}>
                {section.eyebrow && <p className={styles.eyebrow}>{section.eyebrow}</p>}
                <h1>{section.heading}</h1>
                {section.subheading && <p className={styles.lede}>{section.subheading}</p>}
                {section.primaryCta && (
                  <a className={styles.primaryCta} href={safePageHref(section.primaryCta.href)}>
                    {section.primaryCta.label}
                  </a>
                )}
              </div>
              {section.imageUrl && (
                <div className={styles.heroImage}>
                  <MediaImage
                    alt={section.heading}
                    aspect="landscape"
                    fetchPriority="high"
                    loading="eager"
                    src={safePageHref(section.imageUrl) === '#' ? null : safePageHref(section.imageUrl)}
                  />
                </div>
              )}
            </section>
          );
        }
        if (section.type === 'richText') {
          return (
            <section
              className={`${styles.layoutSection} ${styles.richSection}`}
              {...layoutSectionProps(section)}
              data-motion-group="page-sections"
              data-motion-reveal
              data-studio-module={index}
              data-studio-module-type={section.moduleType ?? 'richText'}
              data-studio-resizable
              key={`rich-${index}`}
            >
              {section.title && <h2 className={styles.sectionTitle}>{section.title}</h2>}
              <div className={styles.richBody}>
                <RichArticleContent
                  followDocumentTheme
                  lang={LOCALE_META[locale].htmlLang}
                  theme={initialTheme}
                  value={section.lexicalState}
                  variant="article"
                />
              </div>
            </section>
          );
        }
        if (section.type === 'chart') {
          return (
            <section
              className={styles.layoutSection}
              {...layoutSectionProps(section)}
              data-motion-group="page-sections"
              data-motion-reveal
              data-studio-module={index}
              data-studio-module-type="chart"
              data-studio-resizable
              key={`chart-${index}`}
            >
              {section.title && <h2 className={styles.sectionTitle}>{section.title}</h2>}
              <div className={styles.chartBody}>
                <SchemaChart chartType={section.chartType} data={section.data} unit={section.unit} />
              </div>
              {section.caption && <p className={styles.chartCaption}>{section.caption}</p>}
            </section>
          );
        }
        if (section.type === 'featureGrid') {
          return (
            <section
              className={styles.layoutSection}
              {...layoutSectionProps(section)}
              data-motion-group="page-features"
              data-motion-stagger="55"
              data-studio-module={index}
              data-studio-module-type="featureGrid"
              data-studio-resizable
              key={`features-${index}`}
            >
              {section.title && <h2 className={styles.sectionTitle}>{section.title}</h2>}
              <SchemaFeatureGrid section={section} />
            </section>
          );
        }
        if (section.type === 'mediaGallery') {
          return (
            <section
              className={styles.layoutSection}
              {...layoutSectionProps(section)}
              data-motion-group="page-sections"
              data-motion-reveal
              data-studio-module={index}
              data-studio-module-type="mediaGallery"
              data-studio-resizable
              key={`media-gallery-${index}`}
            >
              {section.title && <h2 className={styles.sectionTitle}>{section.title}</h2>}
              {section.description && <p className={styles.sectionDescription}>{section.description}</p>}
              <MediaGallery
                aspect={section.aspect ?? 'landscape'}
                columns={section.columns ?? 3}
                items={section.items}
                layout={section.layout ?? 'grid'}
                locale={locale}
              />
            </section>
          );
        }
        if (section.type === 'mediaShowcase') {
          return (
            <section
              className={styles.layoutSection}
              {...layoutSectionProps(section)}
              data-motion-group="page-sections"
              data-motion-reveal
              data-studio-module={index}
              data-studio-module-type="mediaShowcase"
              data-studio-resizable
              key={`media-showcase-${index}`}
            >
              {section.title && <h2 className={styles.sectionTitle}>{section.title}</h2>}
              <SchemaMediaShowcase locale={locale} section={section} />
            </section>
          );
        }
        if (section.type === 'comments') {
          // Public pages stay untouched when Gitalk is unconfigured/disabled.
          // Studio still shows the module so editors can see and remove it.
          if (!commentsConfig && !studio) return null;
          const title = section.title?.trim() || t('post.commentsTitle');
          const description = section.description?.trim() || t('post.commentsNote');
          return (
            <section
              className={`${styles.layoutSection} ${styles.commentsSection}`}
              {...layoutSectionProps(section)}
              data-motion-group="page-sections"
              data-motion-reveal
              data-studio-module={index}
              data-studio-module-type="comments"
              data-studio-resizable
              key={`comments-${index}`}
            >
              <h2 className={styles.sectionTitle}>{title}</h2>
              {description && <p className={styles.sectionDescription}>{description}</p>}
              {commentsConfig ? (
                <GitalkComments config={commentsConfig} locale={locale} />
              ) : (
                <p className={styles.commentsPlaceholder} role="note">
                  评论区尚未配置或未启用。请在后台 Settings → 评论 中完成 Gitalk 配置并启用，公开页面才会显示评论。
                </p>
              )}
            </section>
          );
        }
        if (
          section.type === 'bookList' ||
          section.type === 'friendLinks' ||
          section.type === 'cardList'
        ) {
          return (
            <section
              className={styles.layoutSection}
              {...layoutSectionProps(section)}
              data-motion-group="page-sections"
              data-motion-reveal
              data-studio-module={index}
              data-studio-module-type={section.type}
              data-studio-resizable
              key={`${section.type}-${index}`}
            >
              {section.title && <h2 className={styles.sectionTitle}>{section.title}</h2>}
              {section.type === 'bookList' && <SchemaBookList locale={locale} section={section} />}
              {section.type === 'friendLinks' && <SchemaFriendLinks section={section} />}
              {section.type === 'cardList' && <SchemaCardList locale={locale} section={section} />}
            </section>
          );
        }
        if (
          section.type === 'callout' ||
          section.type === 'steps' ||
          section.type === 'faq'
        ) {
          return (
            <section
              className={styles.layoutSection}
              {...layoutSectionProps(section)}
              data-motion-group="page-sections"
              data-motion-reveal
              data-studio-module={index}
              data-studio-module-type={section.type}
              data-studio-resizable
              key={`${section.type}-${index}`}
            >
              {section.title && <h2 className={styles.sectionTitle}>{section.title}</h2>}
              {section.type === 'callout' && <SchemaCallout section={section} />}
              {section.type === 'steps' && <SchemaSteps section={section} />}
              {section.type === 'faq' && <SchemaFaq section={section} />}
            </section>
          );
        }
        if (section.type !== 'cta') return null;
        return (
          <section
            className={styles.ctaSection}
            data-motion-group="page-sections"
            data-motion-reveal
            data-studio-module={index}
            key={`cta-${index}`}
          >
            <div className={styles.ctaCopy}>
              <h2>{section.heading}</h2>
              {section.description && <p>{section.description}</p>}
            </div>
            <a className={styles.primaryCta} href={safePageHref(section.buttonHref)}>
              {section.buttonLabel}
            </a>
          </section>
        );
      })}
      <MediaLightboxHost locale={locale} />
    </div>
  );
}
