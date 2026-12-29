import type { PageRenderModel } from '@/lib/page-schema';
import { safePageHref } from '@/lib/page-schema';
import { RichArticleContent } from '@/components/article/RichArticleContent';
import styles from './PageSchemaRenderer.module.css';

/**
 * Schema-driven public page renderer. Only the four known section types are
 * rendered; every string is escaped by React and richText sections use Haklex's
 * RichRenderer. No raw HTML from a model is ever injected.
 */
export function PageSchemaRenderer({ model }: { model: PageRenderModel }) {
  return (
    <div className={styles.page}>
      {model.sections.map((section, index) => {
        if (section.type === 'hero') {
          return (
            <section className={styles.hero} data-motion-intro key={`hero-${index}`}>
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
                  <img alt={section.heading} loading="eager" src={safePageHref(section.imageUrl)} />
                </div>
              )}
            </section>
          );
        }
        if (section.type === 'richText') {
          return (
            <section
              className={styles.richSection}
              data-motion-group="page-sections"
              data-motion-reveal
              key={`rich-${index}`}
            >
              {section.title && <h2 className={styles.sectionTitle}>{section.title}</h2>}
              <div className={styles.richBody}>
                <RichArticleContent
                  lang="zh-CN"
                  theme="light"
                  value={section.lexicalState}
                  variant="article"
                />
              </div>
            </section>
          );
        }
        if (section.type === 'featureGrid') {
          return (
            <section
              className={styles.featureSection}
              data-motion-group="page-features"
              data-motion-stagger="55"
              key={`features-${index}`}
            >
              {section.title && <h2 className={styles.sectionTitle}>{section.title}</h2>}
              <div className={styles.featureGrid}>
                {section.features.map((feature, featureIndex) => (
                  <article
                    className={styles.featureCard}
                    data-motion-group="page-features"
                    data-motion-reveal
                    key={`${feature.title}-${featureIndex}`}
                  >
                    <span className={styles.featureIndex}>{String(featureIndex + 1).padStart(2, '0')}</span>
                    <h3>{feature.title}</h3>
                    <p>{feature.description}</p>
                  </article>
                ))}
              </div>
            </section>
          );
        }
        return (
          <section
            className={styles.ctaSection}
            data-motion-group="page-sections"
            data-motion-reveal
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
    </div>
  );
}
