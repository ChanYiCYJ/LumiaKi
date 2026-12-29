import { ArrowUpRight, BookOpen } from 'lucide-react';
import type { ReactNode } from 'react';
import AudioPlayer from '@/components/media/AudioPlayer';
import MediaImage from '@/components/media/MediaImage';
import MediaVideo from '@/components/media/MediaVideo';
import { DEFAULT_LOCALE, type Locale } from '@/i18n/config';
import { getT } from '@/i18n';
import { safePageHref, type PageRenderSection } from '@/lib/page-schema';
import styles from './SchemaLists.module.css';

type FeatureGridSection = Extract<PageRenderSection, { type: 'featureGrid' }>;
type BookListSection = Extract<PageRenderSection, { type: 'bookList' }>;
type FriendLinksSection = Extract<PageRenderSection, { type: 'friendLinks' }>;
type CardListSection = Extract<PageRenderSection, { type: 'cardList' }>;
type MediaShowcaseSection = Extract<PageRenderSection, { type: 'mediaShowcase' }>;

function linkAttrs(href: string) {
  const safe = safePageHref(href);
  return /^https?:\/\//i.test(safe)
    ? { href: safe, rel: 'noopener noreferrer', target: '_blank' as const }
    : { href: safe };
}

function imageSrc(value: string | undefined): string | null {
  if (!value) return null;
  const safe = safePageHref(value);
  return safe === '#' ? null : safe;
}

function initialOf(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() ?? '?';
}

export function SchemaFeatureGrid({ section }: { section: FeatureGridSection }) {
  return (
    <div className={styles.featureGrid}>
      {section.features.map((feature, index) => (
        <article
          className={styles.featureCard}
          data-motion-group="page-features"
          data-motion-reveal
          key={`${feature.title}-${index}`}
        >
          <span className={styles.featureIndex}>{String(index + 1).padStart(2, '0')}</span>
          <h3>{feature.title}</h3>
          <p>{feature.description}</p>
        </article>
      ))}
    </div>
  );
}

export function SchemaBookList({
  section,
  locale = DEFAULT_LOCALE,
}: {
  section: BookListSection;
  locale?: Locale;
}) {
  const t = getT(locale);
  return (
    <div className={styles.listing}>
      {section.description && <p className={styles.description}>{section.description}</p>}
      <div className={styles.bookGrid}>
        {section.books.map((book, index) => {
          const cover = imageSrc(book.coverUrl);
          const body = (
            <>
              <div className={styles.bookCover}>
                {cover ? (
                  <img alt="" data-media-fallback="true" decoding="async" loading="lazy" src={cover} />
                ) : (
                  <BookOpen aria-hidden="true" size={22} strokeWidth={1.5} />
                )}
              </div>
              <div className={styles.bookBody}>
                <div className={styles.bookHeader}>
                  <h3 className={styles.bookTitle}>{book.title}</h3>
                  {book.tag && <span className={styles.bookBadge}>{book.tag}</span>}
                </div>
                {(book.author || (typeof book.rating === 'number' && book.rating > 0)) && (
                  <p className={styles.bookMeta}>
                    {book.author && <span>{book.author}</span>}
                    {typeof book.rating === 'number' && book.rating > 0 && (
                      <span aria-label={t('page.rating', { n: book.rating })} className={styles.bookRating}>
                        {'★'.repeat(book.rating)}
                        {'☆'.repeat(Math.max(0, 5 - book.rating))}
                      </span>
                    )}
                  </p>
                )}
                {book.description && <p className={styles.bookDescription}>{book.description}</p>}
                {book.url && (
                  <span className={styles.bookMore}>
                    {t('page.view')}
                    <ArrowUpRight aria-hidden="true" size={12} strokeWidth={1.8} />
                  </span>
                )}
              </div>
            </>
          );
          const key = `${book.title}-${index}`;
          return book.url ? (
            <a className={styles.bookCard} key={key} {...linkAttrs(book.url)}>
              {body}
            </a>
          ) : (
            <article className={styles.bookCard} key={key}>
              {body}
            </article>
          );
        })}
      </div>
    </div>
  );
}

export function SchemaFriendLinks({ section }: { section: FriendLinksSection }) {
  return (
    <div className={styles.listing}>
      {section.description && <p className={styles.description}>{section.description}</p>}
      <div className={styles.friendGrid}>
        {section.links.map((link, index) => {
          const avatar = imageSrc(link.avatarUrl);
          return (
            <a
              className={styles.friendCard}
              key={`${link.name}-${index}`}
              {...linkAttrs(link.url)}
            >
              <span className={styles.friendAvatar}>
                {avatar ? (
                  <img alt="" data-media-fallback="true" decoding="async" loading="lazy" src={avatar} />
                ) : (
                  <span aria-hidden="true">{initialOf(link.name)}</span>
                )}
              </span>
              <span className={styles.friendBody}>
                <span className={styles.friendHead}>
                  <strong className={styles.friendName}>{link.name}</strong>
                  <ArrowUpRight
                    aria-hidden="true"
                    className={styles.friendArrow}
                    size={13}
                    strokeWidth={1.8}
                  />
                </span>
                {link.description && (
                  <span className={styles.friendDescription}>{link.description}</span>
                )}
              </span>
            </a>
          );
        })}
      </div>
    </div>
  );
}

export function SchemaCardList({
  section,
  locale = DEFAULT_LOCALE,
}: {
  section: CardListSection;
  locale?: Locale;
}) {
  const t = getT(locale);
  return (
    <div className={styles.listing}>
      {section.description && <p className={styles.description}>{section.description}</p>}
      <div className={styles.cardGrid}>
        {section.items.map((item, index) => {
          const image = imageSrc(item.imageUrl);
          const body = (
            <>
              {image && (
                <MediaImage
                  alt={item.title}
                  aspect="video"
                  className={styles.cardImage}
                  src={image}
                />
              )}
              <div className={styles.cardBody}>
                {(item.badge || item.meta) && (
                  <div className={styles.cardTop}>
                    {item.badge && <span className={styles.cardBadge}>{item.badge}</span>}
                    {item.meta && <span className={styles.cardMeta}>{item.meta}</span>}
                  </div>
                )}
                <h3 className={styles.cardTitle}>{item.title}</h3>
                {item.description && <p className={styles.cardDescription}>{item.description}</p>}
                {item.href && (
                  <span className={styles.cardMore}>
                    {t('page.view')}
                    <ArrowUpRight aria-hidden="true" size={12} strokeWidth={1.8} />
                  </span>
                )}
              </div>
            </>
          );
          const key = `${item.title}-${index}`;
          return item.href ? (
            <a className={styles.cardItem} key={key} {...linkAttrs(item.href)}>
              {body}
            </a>
          ) : (
            <article className={styles.cardItem} key={key}>
              {body}
            </article>
          );
        })}
      </div>
    </div>
  );
}


export function SchemaMediaShowcase({
  section,
  locale = DEFAULT_LOCALE,
}: {
  section: MediaShowcaseSection;
  locale?: Locale;
}) {
  return (
    <div className={styles.listing}>
      {section.description && <p className={styles.description}>{section.description}</p>}
      <div className={styles.showcaseGrid}>
        {section.items.map((item, index) => {
          const kind = item.mediaType ?? (item.src ? 'image' : 'none');
          const src = item.src ? imageSrc(item.src) : null;
          const poster = item.posterUrl ? imageSrc(item.posterUrl) : null;
          let media: ReactNode = null;
          if (src && kind === 'video') {
            media = <MediaVideo aspect="video" poster={poster} src={src} />;
          } else if (src && kind === 'audio') {
            media = <AudioPlayer poster={poster ?? undefined} src={src} title={item.title} />;
          } else if (src && kind === 'image') {
            media = (
              <MediaImage
                alt={item.alt || item.title}
                aspect="landscape"
                height={item.height}
                src={src}
                width={item.width}
              />
            );
          }
          const interactiveMedia = kind === 'video' || kind === 'audio';
          const body = (
            <>
              {media && <div className={styles.showcaseMedia}>{media}</div>}
              <div className={styles.showcaseBody}>
                {(item.badge || item.meta) && (
                  <div className={styles.cardTop}>
                    {item.badge && <span className={styles.cardBadge}>{item.badge}</span>}
                    {item.meta && <span className={styles.cardMeta}>{item.meta}</span>}
                  </div>
                )}
                <h3 className={styles.cardTitle}>{item.title}</h3>
                {item.description && <p className={styles.cardDescription}>{item.description}</p>}
                {item.href && (
                  <span className={styles.cardMore}>
                    {getT(locale)('page.view')}
                    <ArrowUpRight aria-hidden="true" size={12} strokeWidth={1.8} />
                  </span>
                )}
              </div>
            </>
          );
          const key = `${item.title}-${index}`;
          return item.href && !interactiveMedia ? (
            <a className={styles.showcaseCard} key={key} {...linkAttrs(item.href)}>
              {body}
            </a>
          ) : (
            <article className={styles.showcaseCard} key={key}>
              {body}
            </article>
          );
        })}
      </div>
    </div>
  );
}
