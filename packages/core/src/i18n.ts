import { HINDI } from './i18n/hi.ts';

export type LanguageSetting = 'auto' | 'en' | 'hi';

let hindi = false;

/** 'auto' follows the browser. */
export function setLanguage(setting: LanguageSetting | undefined, browserLanguage = typeof navigator === 'undefined' ? 'en' : navigator.language): 'en' | 'hi' {
  hindi = setting === 'hi' || ((setting ?? 'auto') === 'auto' && /^hi\b/i.test(browserLanguage));
  return hindi ? 'hi' : 'en';
}

/** Dates and numbers in words follow the language of the text around them. */
export function dateLocale(): string | undefined {
  return hindi ? 'hi-IN' : undefined;
}

/**
 * The text in the shopper's language, with `{name}` filled in from `vars`. The English text is the key, so anything
 * not translated yet simply stays English. With `n`, "{n} item|{n} items" picks the right form.
 */
export function t(text: string, vars: Record<string, string | number> = {}): string {
  const found = (hindi && HINDI[text]) || text;
  const [one, many] = found.split('|');
  const chosen = many === undefined || vars.n === 1 ? one! : many;
  return chosen.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}
