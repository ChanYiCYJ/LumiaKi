import type { PageRenderSection } from '@/lib/page-schema';
import styles from './SchemaContent.module.css';

type CalloutSection = Extract<PageRenderSection, { type: 'callout' }>;
type StepsSection = Extract<PageRenderSection, { type: 'steps' }>;
type FaqSection = Extract<PageRenderSection, { type: 'faq' }>;

export function SchemaCallout({ section }: { section: CalloutSection }) {
  return (
    <div className={styles.callout} data-tone={section.tone ?? 'info'}>
      <p className={styles.calloutBody}>{section.body}</p>
    </div>
  );
}

export function SchemaSteps({ section }: { section: StepsSection }) {
  return (
    <div className={styles.listing}>
      {section.description && <p className={styles.description}>{section.description}</p>}
      <ol className={styles.steps}>
        {section.steps.map((step, index) => (
          <li className={styles.step} key={`${step.title}-${index}`}>
            <span aria-hidden="true" className={styles.stepIndex}>
              {String(index + 1).padStart(2, '0')}
            </span>
            <div className={styles.stepBody}>
              <h3>{step.title}</h3>
              <p>{step.description}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function SchemaFaq({ section }: { section: FaqSection }) {
  return (
    <div className={styles.listing}>
      {section.description && <p className={styles.description}>{section.description}</p>}
      <div className={styles.faqList}>
        {section.items.map((item, index) => (
          <details className={styles.faqItem} key={`${item.question}-${index}`}>
            <summary>{item.question}</summary>
            <p>{item.answer}</p>
          </details>
        ))}
      </div>
    </div>
  );
}
