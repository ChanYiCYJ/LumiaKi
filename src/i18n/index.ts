import { createInstance, type i18n, type TFunction } from 'i18next';

import { DEFAULT_LOCALE, isLocale, type Locale } from './config';
import RESOURCES, { type TranslationKey } from './resources';

export type Translator = (key: TranslationKey, params?: Record<string, string | number>) => string;

const instances = new Map<Locale, i18n>();

function createI18n(locale: Locale): i18n {
  const instance = createInstance();
  void instance.init({
    lng: locale,
    fallbackLng: DEFAULT_LOCALE,
    resources: RESOURCES,
    initAsync: false,
    keySeparator: false,
    nsSeparator: false,
    interpolation: { escapeValue: false },
    returnNull: false,
    returnEmptyString: false,
  });
  return instance;
}

function getInstance(locale: Locale): i18n {
  let instance = instances.get(locale);
  if (!instance) {
    instance = createI18n(locale);
    instances.set(locale, instance);
  }
  return instance;
}

/**
 * Per-locale i18next instances instead of the global singleton, so concurrent
 * SSR requests in the same isolate never share a mutable language.
 */
export function getT(locale: Locale): Translator {
  const instance = getInstance(locale);
  const t: TFunction = instance.getFixedT(locale);
  return (key, params) => String(t(key, params ?? {}));
}

/** Accepts unknown values (e.g. `Astro.locals.locale`) with safe fallback. */
export function getTFor(value: unknown): Translator {
  return getT(isLocale(value) ? value : DEFAULT_LOCALE);
}
