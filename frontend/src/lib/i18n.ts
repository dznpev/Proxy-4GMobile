import en, { type Locale, type TranslationDictionary } from '../locales/en';
import vi from '../locales/vi';

export const CATALOGS: Record<Locale, TranslationDictionary> = { en, vi };
export const DEFAULT_LOCALE: Locale = 'en';

export function isLocale(value: unknown): value is Locale {
  return value === 'en' || value === 'vi';
}

/** Walks a nested catalog by dot path and returns a string leaf, if any. */
function lookup(source: unknown, keyPath: string): string | null {
  let node: unknown = source;
  for (const segment of keyPath.split('.')) {
    if (typeof node !== 'object' || node === null) return null;
    node = (node as Record<string, unknown>)[segment];
  }
  return typeof node === 'string' ? node : null;
}

/** Replaces `{name}` tokens; unknown placeholders are left untouched. */
function interpolate(
  template: string,
  params?: Record<string, string | number>,
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

const PLURAL_RULES: Record<Locale, Intl.PluralRules> = {
  en: new Intl.PluralRules('en'),
  vi: new Intl.PluralRules('vi'),
};

/**
 * Looks up a key for a locale, preferring `key_one` / `key_other` when the
 * caller passes a numeric `count` so English singulars read correctly.
 */
function lookupLocalized(
  locale: Locale,
  keyPath: string,
  params?: Record<string, string | number>,
): string | null {
  if (params && typeof params.count === 'number') {
    const rule = PLURAL_RULES[locale].select(params.count);
    const plural =
      lookup(CATALOGS[locale], `${keyPath}_${rule}`) ??
      lookup(CATALOGS[locale], `${keyPath}_other`);
    if (plural !== null) return plural;
  }
  return lookup(CATALOGS[locale], keyPath);
}

/** Resolves a dot-path key for a locale, falling back to English and then the key. */
export function translate(
  locale: Locale,
  keyPath: string,
  params?: Record<string, string | number>,
): string {
  const template =
    lookupLocalized(locale, keyPath, params) ??
    lookupLocalized(DEFAULT_LOCALE, keyPath, params) ??
    keyPath;
  return interpolate(template, params);
}
