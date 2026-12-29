import { site } from '@/config/site';
import { DEFAULT_LOCALE, LOCALE_META, type Locale } from '@/i18n/config';
import { getT } from '@/i18n';

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(locale: Locale, key: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const intlLocale = LOCALE_META[locale].intlLocale;
  const cacheKey = `${intlLocale}:${key}`;
  let formatter = formatterCache.get(cacheKey);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(intlLocale, { ...options, timeZone: site.timeZone });
    formatterCache.set(cacheKey, formatter);
  }
  return formatter;
}

export function toDate(value: string | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

export function formatDate(value: string | Date, locale: Locale = DEFAULT_LOCALE): string {
  return getFormatter(locale, 'date', { year: 'numeric', month: 'long', day: 'numeric' }).format(toDate(value));
}

export function formatShortDate(value: string | Date, locale: Locale = DEFAULT_LOCALE): string {
  return getFormatter(locale, 'shortDate', { month: 'short', day: 'numeric' }).format(toDate(value));
}

export function formatArchiveMonth(value: string | Date, locale: Locale = DEFAULT_LOCALE): string {
  return getFormatter(locale, 'archiveMonth', { month: 'long' }).format(toDate(value));
}

export function archiveParts(
  value: string | Date,
  locale: Locale = DEFAULT_LOCALE,
): { year: string; month: string; monthLabel: string } {
  const date = toDate(value);
  return {
    year: getFormatter(locale, 'year', { year: 'numeric' })
      .format(date)
      .replace(/\D/g, ''),
    month: getFormatter(locale, 'month', { month: '2-digit' })
      .format(date)
      .replace(/\D/g, '')
      .padStart(2, '0'),
    monthLabel: formatArchiveMonth(date, locale),
  };
}

export function formatReadingTime(minutes: number, locale: Locale = DEFAULT_LOCALE): string {
  return getT(locale)('post.readingTime', { minutes: Math.max(1, Math.round(minutes)) });
}

export function formatIsoDate(value: string | Date): string {
  return toDate(value).toISOString();
}

export function equalsIgnoreCase(a: string, b: string): boolean {
  return a.toLocaleLowerCase() === b.toLocaleLowerCase();
}
