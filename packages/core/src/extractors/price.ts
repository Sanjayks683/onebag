export interface ParsedPrice {
  priceMinor: number;
  currency: string;
  raw: string;
}

// Ordered: prefixed dollars ("C$", "A$", "R$") must be tried before the bare "$".
const CURRENCY_TOKENS: Array<{ source: string; code: string }> = [
  { source: '₹|\\bINR\\b|\\bRs\\.?|\\bRupees?\\b', code: 'INR' },
  { source: '£|\\bGBP\\b', code: 'GBP' },
  { source: '€|\\bEUR\\b', code: 'EUR' },
  { source: '\\bAED\\b|\\bDHS?\\b|د\\.?إ', code: 'AED' },
  { source: '¥|\\bJPY\\b', code: 'JPY' },
  { source: '\\bCAD\\b|(?<![A-Z])CA?\\$', code: 'CAD' },
  { source: '\\bAUD\\b|(?<![A-Z])AU?\\$', code: 'AUD' },
  { source: '\\bNZD\\b|NZ\\$', code: 'NZD' },
  { source: '\\bSGD\\b|(?<![A-Z])S\\$', code: 'SGD' },
  { source: '\\bHKD\\b|HK\\$', code: 'HKD' },
  { source: '\\bCHF\\b', code: 'CHF' },
  { source: '₩|\\bKRW\\b', code: 'KRW' },
  { source: '\\bPLN\\b|zł', code: 'PLN' },
  { source: '\\bSEK\\b', code: 'SEK' },
  { source: '\\bNOK\\b', code: 'NOK' },
  { source: '\\bDKK\\b', code: 'DKK' },
  { source: '\\bSAR\\b', code: 'SAR' },
  { source: '\\bQAR\\b', code: 'QAR' },
  { source: '\\bKWD\\b', code: 'KWD' },
  { source: '\\bBHD\\b', code: 'BHD' },
  { source: '\\bOMR\\b', code: 'OMR' },
  { source: '\\bJOD\\b', code: 'JOD' },
  { source: '\\bTND\\b', code: 'TND' },
  { source: '\\bIDR\\b', code: 'IDR' },
  { source: '₫|\\bVND\\b', code: 'VND' },
  { source: '(?<![A-Z])R\\$|\\bBRL\\b', code: 'BRL' },
  { source: '₺', code: 'TRY' },
  { source: '\\bCLP\\b', code: 'CLP' },
  { source: '\\$|\\bUSD\\b', code: 'USD' },
];
/** Case-sensitive / digit-adjacent tokens that collide with ordinary English words ("try", "cop"). */
const CONTEXT_CURRENCY_MATCHERS: Array<{ re: RegExp; code: string }> = [
  { re: /\bTRY\s*(?=\d)|(?<=\d)\s*TRY\b/, code: 'TRY' },
  { re: /\bARS\s*(?=\d)|(?<=\d)\s*ARS\b/, code: 'ARS' },
  { re: /\bCOP\s*(?=\d)|(?<=\d)\s*COP\b/, code: 'COP' },
  { re: /\bRp\.?\s*(?=\d)/i, code: 'IDR' },
];
const CURRENCY_MATCHERS = CURRENCY_TOKENS.map(({ source, code }) => ({ re: new RegExp(source, 'i'), code }));
export const CURRENCY_TOKEN_SOURCE = CURRENCY_TOKENS.map((t) => `(?:${t.source})`).join('|');
export const CURRENCY_TOKEN_RE = new RegExp(CURRENCY_TOKEN_SOURCE, 'i');
const CURRENCY_BEFORE_RE = new RegExp(`(?:${CURRENCY_TOKEN_SOURCE}|\\b(?:TRY|ARS|COP)\\b|\\bRp\\.?)[\\s:]*$`, 'i');
/** "-₹500" is a discount or a slip of the keyboard, never what something costs. */
const NEGATIVE_RE = new RegExp(`^[-−]\\s*(?:${CURRENCY_TOKEN_SOURCE})?\\s*\\d`, 'i');
const CURRENCY_AFTER_RE = new RegExp(`^\\s*(?:${CURRENCY_TOKEN_SOURCE}|\\b(?:TRY|ARS|COP)\\b)`, 'i');

export const ZERO_DECIMAL_CURRENCIES = new Set([
  'JPY', 'KRW', 'VND', 'IDR', 'CLP', 'ISK', 'PYG', 'UGX', 'XAF', 'XOF', 'XPF', 'RWF',
]);
export const THREE_DECIMAL_CURRENCIES = new Set(['KWD', 'BHD', 'OMR', 'JOD', 'TND']);
/** Currencies where "." with 3 trailing digits is a thousands grouping separator (e.g. "1.299 €", "Rp 150.000"). */
const DOT_THOUSANDS_CURRENCIES = new Set([
  'EUR', 'IDR', 'VND', 'BRL', 'TRY', 'ARS', 'CLP', 'COP', 'DKK', 'NOK', 'SEK', 'PLN',
]);
/** Currencies whose price strings never use a plain space as the thousands separator. */
const NO_SPACE_GROUPING = new Set(['INR', 'USD', 'GBP', 'JPY', 'AED', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD']);

const CURRENCY_SYMBOLS: Record<string, string> = {
  INR: '₹',
  USD: '$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
  KRW: '₩',
  CHF: 'CHF',
  AUD: 'A$',
  CAD: 'C$',
  NZD: 'NZ$',
  SGD: 'S$',
  HKD: 'HK$',
  AED: 'AED',
  SAR: 'SAR',
  QAR: 'QAR',
  KWD: 'KWD',
  BHD: 'BHD',
  OMR: 'OMR',
  JOD: 'JOD',
  TND: 'TND',
  PLN: 'PLN',
  SEK: 'SEK',
  NOK: 'NOK',
  DKK: 'DKK',
  BRL: 'R$',
  TRY: '₺',
  VND: '₫',
  IDR: 'Rp',
};

export function currencySymbol(currency: string): string {
  const code = (currency || 'INR').toUpperCase();
  return CURRENCY_SYMBOLS[code] ?? code;
}

export function hasCurrencyToken(text: string): boolean {
  return CURRENCY_TOKEN_RE.test(text) || CONTEXT_CURRENCY_MATCHERS.some((t) => t.re.test(text));
}

export function detectCurrency(text: string, fallback = 'INR'): string {
  for (const token of CURRENCY_MATCHERS) {
    if (token.re.test(text)) return token.code;
  }
  for (const token of CONTEXT_CURRENCY_MATCHERS) {
    if (token.re.test(text)) return token.code;
  }
  return fallback.toUpperCase();
}

export function minorMultiplier(currency: string): number {
  const code = currency.toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.has(code)) return 1;
  if (THREE_DECIMAL_CURRENCIES.has(code)) return 1000;
  return 100;
}

/**
 * Shopify reports every amount in hundredths, even for currencies without a subunit
 * (¥1,000 arrives as 100000), so those have to be scaled back down.
 */
export function shopifyAmountToMinor(amount: number, currency: string | null | undefined): number {
  if (!currency) return Math.round(amount);
  const mult = minorMultiplier(currency);
  return mult === 100 ? Math.round(amount) : Math.round((amount / 100) * mult);
}

/** Pick the number that sits next to a currency sign; otherwise the first number that isn't a percentage. */
function pickAmountToken(text: string): string | null {
  let first: string | null = null;
  for (const m of text.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const before = text.slice(0, m.index);
    const after = text.slice(m.index + m[0].length);
    if (/^\s*%/.test(after)) continue;
    if (CURRENCY_BEFORE_RE.test(before) || CURRENCY_AFTER_RE.test(after)) return m[0];
    first ??= m[0];
  }
  return first;
}

/** Resolve one separator kind ("." or ",") to either a decimal point or a thousands separator. */
function normalizeSingleSeparator(token: string, sep: '.' | ',', currency: string): string {
  const parts = token.split(sep);
  const head = parts[0] ?? '';
  const tail = parts[parts.length - 1] ?? '';
  if (parts.length > 2) return parts.join('');
  const looksGrouped = tail.length === 3 && head.length <= 3 && Number(head) >= 1;
  if (sep === '.') {
    const dotThousands =
      DOT_THOUSANDS_CURRENCIES.has(currency) ||
      (tail !== '000' && ZERO_DECIMAL_CURRENCIES.has(currency));
    if (looksGrouped && dotThousands) return parts.join('');
    return `${head}.${tail}`;
  }
  if (looksGrouped) return parts.join('');
  return `${head}.${tail}`;
}

/**
 * Parse locale-aware price strings into integer minor units (paise/cents/yen/fils).
 * Handles: "₹1,299", "Rs. 1,299.50", "$1,299.00", "1.299,00 €", "1 299,00 €", "CHF 1'299.00", "¥4500", "20% off ₹999".
 */
export function parsePrice(
  input: string | number | null | undefined,
  explicitCurrency?: string | null,
  fallbackCurrency = 'INR',
): ParsedPrice | null {
  if (input === null || input === undefined) return null;

  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) return null;
    const currency = (explicitCurrency?.trim() || fallbackCurrency).toUpperCase();
    const mult = minorMultiplier(currency);
    return {
      priceMinor: Math.round(input * mult),
      currency,
      raw: String(input),
    };
  }

  const raw = input.trim();
  if (!raw || NEGATIVE_RE.test(raw)) return null;

  const currency = explicitCurrency?.trim()
    ? explicitCurrency.trim().toUpperCase()
    : detectCurrency(raw, fallbackCurrency);

  // Join digit groups split by a no-break/thin space or apostrophe (and a plain space where that is the convention)
  let text = raw.replace(/(\d)[\u00a0\u202f\u2009'’](?=\d{3}(?!\d))/g, '$1');
  if (!NO_SPACE_GROUPING.has(currency)) {
    text = text.replace(/(?<![\d.,])\d{1,3}(?: \d{3})+(?!\d)/g, (g) => g.replace(/ /g, ''));
  }

  const token = pickAmountToken(text);
  if (!token) return null;

  const hasComma = token.includes(',');
  const hasDot = token.includes('.');
  let numStr = token;
  if (hasComma && hasDot) {
    numStr =
      token.lastIndexOf(',') > token.lastIndexOf('.')
        ? token.replace(/\./g, '').replace(',', '.') // European format: 1.299,50
        : token.replace(/,/g, ''); // US/IN format: 1,299.50
  } else if (hasComma) {
    numStr = normalizeSingleSeparator(token, ',', currency);
  } else if (hasDot) {
    numStr = normalizeSingleSeparator(token, '.', currency);
  }

  const value = Number(numStr);
  if (!Number.isFinite(value) || value <= 0) return null;

  const mult = minorMultiplier(currency);
  return {
    priceMinor: Math.round(value * mult),
    currency,
    raw,
  };
}

export function formatMoney(priceMinor: number, currency: string, opts?: { compact?: boolean }): string {
  const code = (currency || 'INR').toUpperCase();
  const mult = minorMultiplier(code);
  const decimals = mult === 1000 ? 3 : mult === 100 ? 2 : 0;
  const safeMinor = Number.isFinite(priceMinor) ? priceMinor : 0;
  const amount = safeMinor / mult;
  const locale = code === 'INR' ? 'en-IN' : code === 'EUR' ? 'de-DE' : 'en-US';
  const showDecimals = !opts?.compact && decimals > 0 && Math.round(Math.abs(safeMinor)) % mult !== 0;
  const digits = showDecimals ? decimals : 0;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(amount);
  } catch {
    return `${code} ${amount.toFixed(digits)}`;
  }
}

const TLD_CURRENCY: Record<string, string> = {
  in: 'INR', uk: 'GBP', us: 'USD', ae: 'AED', jp: 'JPY', ca: 'CAD', au: 'AUD', nz: 'NZD', sg: 'SGD', hk: 'HKD',
  ch: 'CHF', se: 'SEK', no: 'NOK', dk: 'DKK', pl: 'PLN', kr: 'KRW', sa: 'SAR', qa: 'QAR', kw: 'KWD',
  bh: 'BHD', om: 'OMR', jo: 'JOD', tn: 'TND', id: 'IDR', vn: 'VND', br: 'BRL', tr: 'TRY', ar: 'ARS', cl: 'CLP', co: 'COP',
  eu: 'EUR', de: 'EUR', fr: 'EUR', es: 'EUR', it: 'EUR', nl: 'EUR', be: 'EUR', at: 'EUR', ie: 'EUR', pt: 'EUR',
  fi: 'EUR', gr: 'EUR', lu: 'EUR', sk: 'EUR', si: 'EUR', ee: 'EUR', lv: 'EUR', lt: 'EUR', hr: 'EUR',
};
/** Country subdomains stores really use ("in.puma.com"); kept short because "my." or "no." are not countries. */
const COUNTRY_SUBDOMAINS = new Set(['in', 'uk', 'us', 'eu', 'ae', 'ca', 'au', 'de', 'fr', 'sg', 'jp']);
const INDIAN_STORE_RE =
  /(?:^|\.)(?:nykaa|myntra|ajio|flipkart|meesho|tira(?:beauty)?\.|tatacliq|snitch|bewakoof|sugarcosmetics|beminimalist)/;

export function inferCurrencyFromOrigin(origin: string, fallback = 'INR'): string {
  let host = origin.toLowerCase();
  try {
    host = new URL(origin).hostname.toLowerCase();
  } catch {
    // Accept a bare hostname as-is
  }
  if (INDIAN_STORE_RE.test(host)) return 'INR';
  const labels = host.split('.');
  const byTld = TLD_CURRENCY[labels[labels.length - 1] ?? ''];
  if (byTld) return byTld;
  const sub = labels[0] ?? '';
  if (labels.length >= 3 && COUNTRY_SUBDOMAINS.has(sub)) return TLD_CURRENCY[sub] ?? fallback;
  return fallback;
}
