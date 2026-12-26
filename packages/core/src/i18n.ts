import type { LanguageSetting, SupportedLanguage } from './schema.ts';
import { HINDI } from './i18n/hi.ts';
import { SPANISH } from './i18n/es.ts';
import { FRENCH } from './i18n/fr.ts';

export type { LanguageSetting, SupportedLanguage };

export interface SupportedLanguageMeta {
  code: SupportedLanguage;
  label: string;
  nativeLabel: string;
  dateLocale: string;
}

export const SUPPORTED_LANGUAGES: readonly SupportedLanguageMeta[] = [
  { code: 'en', label: 'English', nativeLabel: 'English', dateLocale: 'en-US' },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी', dateLocale: 'hi-IN' },
  { code: 'es', label: 'Spanish', nativeLabel: 'Español', dateLocale: 'es-ES' },
  { code: 'fr', label: 'French', nativeLabel: 'Français', dateLocale: 'fr-FR' },
];

const DICTS: Record<Exclude<SupportedLanguage, 'en'>, Record<string, string>> = {
  hi: HINDI,
  es: SPANISH,
  fr: FRENCH,
};

const DATE_LOCALES: Record<Exclude<SupportedLanguage, 'en'>, string> = {
  hi: 'hi-IN',
  es: 'es-ES',
  fr: 'fr-FR',
};

let activeLang: SupportedLanguage = 'en';

/** Resolve `'auto'` against the browser locale (`hi*` → `hi`, `es*` → `es`, `fr*` → `fr`, fallback `en`). */
export function resolveLanguage(
  setting: LanguageSetting | undefined,
  browserLanguage = typeof navigator === 'undefined' ? 'en' : navigator.language,
): SupportedLanguage {
  if (setting === 'en' || setting === 'hi' || setting === 'es' || setting === 'fr') {
    return setting;
  }
  const match = /^(hi|es|fr)(?:$|[-_])/i.exec(browserLanguage || '');
  return match ? (match[1]!.toLowerCase() as SupportedLanguage) : 'en';
}

/** 'auto' follows the browser. */
export function setLanguage(
  setting: LanguageSetting | undefined,
  browserLanguage = typeof navigator === 'undefined' ? 'en' : navigator.language,
): SupportedLanguage {
  activeLang = resolveLanguage(setting, browserLanguage);
  return activeLang;
}

/** Dates and numbers in words follow the language of the text around them. */
export function dateLocale(): string | undefined {
  return activeLang === 'en' ? undefined : DATE_LOCALES[activeLang];
}

/**
 * The text in the shopper's language, with `{name}` filled in from `vars`. The English text is the key, so anything
 * not translated yet simply stays English. With `n`, "{n} item|{n} items" picks the right form.
 */
export function t(text: string, vars: Record<string, string | number> = {}): string {
  const found = (activeLang !== 'en' && DICTS[activeLang][text]) || text;
  const [one, many] = found.split('|');
  const chosen = many === undefined || vars.n === 1 ? one! : many;
  return chosen.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}
