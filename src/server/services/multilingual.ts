import { DEFAULT_LOCALE, type Locale } from '@/i18n/config';
import { AppError } from '../http/errors';
import { isMultilingualEnabled } from './public-site-config';

export { isMultilingualEnabled };

export const MULTILINGUAL_DISABLED_MESSAGE =
  '多语言已在后台设置中关闭；如需英文或日文内容，请先启用多语言。';

export function multilingualDisabledError(): AppError {
  return new AppError(409, 'MULTILINGUAL_DISABLED', MULTILINGUAL_DISABLED_MESSAGE);
}

/** Rejects writes that target a non-default locale while multilingual is off. */
export async function assertLocaleWriteAllowed(
  env: { DB: D1Database },
  locale: Locale | null | undefined,
): Promise<void> {
  if (!locale || locale === DEFAULT_LOCALE) return;
  if (await isMultilingualEnabled(env)) return;
  throw multilingualDisabledError();
}

/** Rejects translation creation / retranslation while multilingual is off. */
export async function requireMultilingual(env: { DB: D1Database }): Promise<void> {
  if (await isMultilingualEnabled(env)) return;
  throw multilingualDisabledError();
}

/**
 * Locale for public APIs: a disabled site always answers with the default
 * locale, regardless of the requested `?locale=` value.
 */
export async function resolvePublicLocale(
  env: { DB: D1Database },
  requested: Locale | null | undefined,
): Promise<Locale> {
  const locale = requested ?? DEFAULT_LOCALE;
  if (locale === DEFAULT_LOCALE) return DEFAULT_LOCALE;
  return (await isMultilingualEnabled(env)) ? locale : DEFAULT_LOCALE;
}
