import { DEFAULT_LOCALE, LOCALES, type Locale } from '@/i18n/config';

export interface LocalizedDocSummary {
  id: string;
  title: string;
  status: 'draft' | 'published';
  updatedAt: string;
  locale?: Locale;
  translationGroupId?: string | null;
}

/**
 * Finds documents in other languages that are not part of the current
 * translation group. They stay independent, but editors can open them from
 * the language-version panel instead of only through the global document list.
 */
export function selectOtherLanguageDocs<T extends LocalizedDocSummary>(
  docs: T[],
  input: {
    currentId: string;
    currentLocale: Locale;
    currentGroupId: string | null;
  },
): T[] {
  return docs
    .filter((doc) => {
      if (doc.id === input.currentId) return false;
      const locale = doc.locale ?? DEFAULT_LOCALE;
      if (locale === input.currentLocale) return false;
      const groupId = doc.translationGroupId ?? doc.id;
      return !input.currentGroupId || groupId !== input.currentGroupId;
    })
    .sort((left, right) => {
      const localeDelta =
        LOCALES.indexOf(left.locale ?? DEFAULT_LOCALE) -
        LOCALES.indexOf(right.locale ?? DEFAULT_LOCALE);
      return localeDelta !== 0 ? localeDelta : right.updatedAt.localeCompare(left.updatedAt);
    });
}
