import { CornerDownLeft, FileText, Folder, Hash, LoaderCircle, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { navigate } from 'astro:transitions/client';

import { highlightSegments } from '@/lib/content/search';
import type { SearchResult, SearchResults } from '@/lib/content/types';
import { formatReadingTime, formatShortDate } from '@/lib/format';
import { DEFAULT_LOCALE, localizePath, type Locale } from '@/i18n/config';
import { getT, type Translator } from '@/i18n';

function Highlighted({ text, terms }: { text: string; terms: string[] }) {
  return (
    <>
      {highlightSegments(text, terms).map((segment, index) =>
        segment.match ? (
          <mark className="search-mark" key={`${segment.text}-${index}`}>
            {segment.text}
          </mark>
        ) : (
          <span key={`${segment.text}-${index}`}>{segment.text}</span>
        ),
      )}
    </>
  );
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT'
  );
}

function ResultMeta({ item, locale }: { item: SearchResult; locale: Locale }) {
  return (
    <div className="search-result-meta">
      {item.category && (
        <span className="search-result-category">
          <Folder aria-hidden size={12} strokeWidth={1.7} />
          {item.category.name}
        </span>
      )}
      <span>{formatShortDate(item.publishedAt, locale)}</span>
      <span>{formatReadingTime(item.readingMinutes, locale)}</span>
      <span className="search-result-fields">{item.matchedIn.join(' · ')}</span>
    </div>
  );
}

export default function SearchDialog({ locale = DEFAULT_LOCALE }: { locale?: Locale }) {
  const t: Translator = getT(locale);
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [query, setQuery] = useState('');
  const [data, setData] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [shortcut, setShortcut] = useState('⌘K');
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const items = data?.items ?? [];
  const terms = data?.terms ?? [];
  const queryIsEmpty = query.trim().length === 0;

  useEffect(() => {
    const isMac = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);
    setShortcut(isMac ? '⌘K' : 'Ctrl K');
  }, []);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    function onGlobalKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (open) {
          closeDialog();
        } else {
          openDialog();
        }
        return;
      }
      if (event.key === '/' && !open && !isEditableTarget(event.target)) {
        event.preventDefault();
        openDialog();
      }
    }
    function onOpenSearchRequest() {
      openDialog();
    }
    window.addEventListener('keydown', onGlobalKeyDown);
    window.addEventListener('lumia:open-search', onOpenSearchRequest);
    return () => {
      window.removeEventListener('keydown', onGlobalKeyDown);
      window.removeEventListener('lumia:open-search', onOpenSearchRequest);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeDialog();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', onKeyDown);
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const term = query.trim();
    if (!term) {
      setData(null);
      setHasSearched(false);
      setError(false);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(false);
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(
          `/api/blog/search?q=${encodeURIComponent(term)}&locale=${encodeURIComponent(locale)}`,
          {
            headers: { Accept: 'application/json' },
            signal: controller.signal,
          },
        );
        if (!response.ok) throw new Error('Search request failed');
        const payload = (await response.json()) as SearchResults;
        if (controller.signal.aborted) return;
        setData(payload);
        setHasSearched(true);
        setLoading(false);
      } catch {
        if (controller.signal.aborted) return;
        setError(true);
        setHasSearched(false);
        setLoading(false);
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, locale]);

  useEffect(() => {
    setActiveIndex(items.length > 0 ? 0 : -1);
  }, [data]);

  function openDialog() {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setClosing(false);
    setOpen(true);
  }

  function closeDialog() {
    if (!open) return;
    setOpen(false);
    setClosing(true);
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const delay = reduceMotion ? 0 : 180;
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setClosing(false);
      setQuery('');
      setData(null);
      setHasSearched(false);
      setError(false);
      restoreFocusRef.current?.focus();
    }, delay);
  }

  function navigateTo(index: number) {
    const item = items[index];
    if (!item) return;
    closeDialog();
    void navigate(localizePath(`/posts/${item.slug}`, locale));
  }

  function handleInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' && items.length > 0) {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % items.length);
    } else if (event.key === 'ArrowUp' && items.length > 0) {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + items.length) % items.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (items.length > 0 && activeIndex >= 0) {
        navigateTo(activeIndex);
      } else if (!queryIsEmpty) {
        closeDialog();
        void navigate(localizePath(`/search?q=${encodeURIComponent(query.trim())}`, locale));
      }
    }
  }

  const activeOptionId = activeIndex >= 0 ? `search-option-${activeIndex}` : undefined;

  return (
    <>
      <button
        aria-haspopup="dialog"
        aria-label={t('search.open', { shortcut })}
        className="icon-button search-trigger"
        data-tooltip={t('search.tooltip', { shortcut })}
        onClick={openDialog}
        type="button"
      >
        <Search aria-hidden size={17} strokeWidth={1.7} />
      </button>

      {(open || closing) &&
        createPortal(
          <div className={closing ? 'search-layer is-closing' : 'search-layer'}>
            <button aria-label={t('search.close')} className="search-scrim" onClick={closeDialog} type="button" />
            <section
              aria-labelledby="search-dialog-title"
              aria-modal="true"
              className="search-dialog"
              ref={dialogRef}
              role="dialog"
            >
              <h2 className="sr-only" id="search-dialog-title">
                {t('search.title')}
              </h2>
              <div className="search-dialog-head">
                <Search aria-hidden className="search-dialog-icon" size={18} strokeWidth={1.7} />
                <input
                  aria-activedescendant={activeOptionId}
                  aria-autocomplete="list"
                  aria-controls="search-results"
                  aria-expanded={items.length > 0}
                  autoComplete="off"
                  className="search-dialog-input"
                  enterKeyHint="search"
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={handleInputKeyDown}
                  placeholder={t('search.placeholder')}
                  ref={inputRef}
                  role="combobox"
                  spellCheck={false}
                  type="text"
                  value={query}
                />
                {loading && <LoaderCircle aria-hidden className="search-spinner" size={17} />}
                <button aria-label={t('search.close')} className="search-dialog-close" onClick={closeDialog} type="button">
                  <X aria-hidden size={17} strokeWidth={1.7} />
                </button>
              </div>

              <div className="search-dialog-body">
                {queryIsEmpty && (
                  <div className="search-state search-state-idle">
                    <p className="search-state-title">{t('search.idleTitle')}</p>
                    <p>{t('search.idleDescription')}</p>
                    <div className="search-quick-links">
                      <a href={localizePath('/articles', locale)}>
                        <FileText aria-hidden size={14} />
                        {t('search.allArticles')}
                      </a>
                      <a href={localizePath('/categories', locale)}>
                        <Folder aria-hidden size={14} />
                        {t('search.categories')}
                      </a>
                      <a href={localizePath('/tags', locale)}>
                        <Hash aria-hidden size={14} />
                        {t('search.tags')}
                      </a>
                    </div>
                  </div>
                )}

                {!queryIsEmpty && error && (
                  <div className="search-state" role="alert">
                    <p className="search-state-title">{t('search.errorTitle')}</p>
                    <p>{t('search.errorDescription')}</p>
                  </div>
                )}

                {!queryIsEmpty && loading && (
                  <div className="search-state search-state-loading" aria-live="polite">
                    <p className="sr-only">{t('search.loading', { query: query.trim() })}</p>
                    <div aria-hidden="true" className="search-skeleton">
                      <div className="search-skeleton-row">
                        <span className="search-skeleton-bar" />
                        <span className="search-skeleton-bar" />
                        <span className="search-skeleton-bar" />
                      </div>
                      <div className="search-skeleton-row">
                        <span className="search-skeleton-bar" />
                        <span className="search-skeleton-bar" />
                        <span className="search-skeleton-bar" />
                      </div>
                    </div>
                  </div>
                )}

                {!queryIsEmpty && !loading && !error && hasSearched && items.length === 0 && (
                  <div className="search-state" role="status">
                    <p className="search-state-title">{t('search.noResultsTitle')}</p>
                    <p>
                      {t('search.noResultsPrefix', { query: query.trim() })}
                      <a href={localizePath('/articles', locale)}>{t('search.browseAll')}</a>。
                    </p>
                  </div>
                )}

                {!queryIsEmpty && !error && items.length > 0 && (
                  <div aria-label={t('search.resultsLabel')} className="search-results" id="search-results" role="listbox">
                    {items.map((item, index) => (
                      <a
                        aria-selected={index === activeIndex}
                        className={`search-result${index === activeIndex ? ' is-active' : ''}`}
                        href={localizePath(`/posts/${item.slug}`, locale)}
                        id={`search-option-${index}`}
                        key={item.id}
                        onClick={() => closeDialog()}
                        onMouseEnter={() => setActiveIndex(index)}
                        role="option"
                      >
                        <span className="search-result-main">
                          <span className="search-result-title">
                            <Highlighted terms={terms} text={item.title} />
                          </span>
                          <span className="search-result-excerpt">
                            <Highlighted terms={terms} text={item.excerpt || item.summary} />
                          </span>
                          <ResultMeta item={item} locale={locale} />
                        </span>
                        <CornerDownLeft
                          aria-hidden
                          className="search-result-enter"
                          size={14}
                          strokeWidth={1.7}
                        />
                      </a>
                    ))}
                  </div>
                )}
              </div>

              <div className="search-dialog-foot">
                <span>
                  <kbd>↑</kbd>
                  <kbd>↓</kbd> {t('search.footerSelect')}
                </span>
                <span>
                  <kbd>↵</kbd> {t('search.footerOpen')}
                </span>
                <span>
                  <kbd>Esc</kbd> {t('search.footerClose')}
                </span>
                {!queryIsEmpty && hasSearched && (
                  <a
                    className="search-all-link"
                    href={localizePath(`/search?q=${encodeURIComponent(query.trim())}`, locale)}
                  >
                    {t('search.viewAll')}
                  </a>
                )}
              </div>
            </section>
          </div>,
          document.body,
        )}
    </>
  );
}
