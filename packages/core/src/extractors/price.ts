import type { CurrencyCode } from '../schema.ts';

export interface ParsedPrice {
  priceMinor: number;
  currency: string;
  raw: string;
}

const CURRENCY_TOKENS: Array<{ pattern: RegExp; code: CurrencyCode }> = [
  { pattern: /(?:₹|\bINR\b|\bRs\.?|\bRupees?\b)/i, code: 'INR' },
  { pattern: /(?:£|\bGBP\b)/i, code: 'GBP' },
  { pattern: /(?:€|\bEUR\b)/i, code: 'EUR' },
  { pattern: /(?:\bAED\b|\bDHS?\b)/i, code: 'AED' },
  { pattern: /(?:¥|\bJPY\b)/i, code: 'JPY' },
  { pattern: /(?:\$|\bUSD\b|\bUS\$)/i, code: 'USD' },
];

export const ZERO_DECIMAL_CURRENCIES = new Set(['JPY']);

export function detectCurrency(text: string, fallback = 'INR'): string {
  for (const token of CURRENCY_TOKENS) {
    if (token.pattern.test(text)) return token.code;
  }
  return fallback.toUpperCase();
}

export function minorMultiplier(currency: string): number {
  return ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? 1 : 100;
}

/**
 * Parse locale-aware price strings into integer minor units (paise/cents/yen).
 * Handles: "₹1,299", "Rs. 1,299.50", "$1,299.00", "1.299,00 €", "¥4500", "AED 240".
 */
export function parsePrice(
  input: string | number | null | undefined,
  explicitCurrency?: string | null,
  fallbackCurrency = 'INR',
): ParsedPrice | null {
  if (input === null || input === undefined) return null;

  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) return null;
    const currency = (explicitCurrency || fallbackCurrency).toUpperCase();
    const mult = minorMultiplier(currency);
    return {
      priceMinor: Math.round(input * mult),
      currency,
      raw: String(input),
    };
  }

  const raw = input.trim();
  if (!raw) return null;

  const currency = explicitCurrency
    ? explicitCurrency.trim().toUpperCase()
    : detectCurrency(raw, fallbackCurrency);

  // Extract full first numeric token (handles Indian 1,25,000.50, EU 1.299,50, and plain 4500)
  const match = raw.match(/\d+(?:[.,]\d+)*/);
  if (!match) return null;

  let numStr = match[0].replace(/\s/g, '');
  const hasComma = numStr.includes(',');
  const hasDot = numStr.includes('.');

  if (hasComma && hasDot) {
    const lastComma = numStr.lastIndexOf(',');
    const lastDot = numStr.lastIndexOf('.');
    if (lastComma > lastDot) {
      // European format: 1.299,50
      numStr = numStr.replace(/\./g, '').replace(',', '.');
    } else {
      // US/IN format: 1,299.50
      numStr = numStr.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = numStr.split(',');
    const tail = parts[parts.length - 1] ?? '';
    if (parts.length === 2 && tail.length <= 2) {
      // Decimal comma: 49,90
      numStr = `${parts[0]}.${tail}`;
    } else {
      // Thousands comma: 1,299 or 1,25,000
      numStr = numStr.replace(/,/g, '');
    }
  } else if (hasDot) {
    const parts = numStr.split('.');
    const tail = parts[parts.length - 1] ?? '';
    if (parts.length > 2 || (parts.length === 2 && tail.length === 3 && Number(parts[0]) >= 1)) {
      // Thousands dot: 1.299
      numStr = numStr.replace(/\./g, '');
    }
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
  const code = currency.toUpperCase();
  const mult = minorMultiplier(code);
  const safeMinor = Number.isFinite(priceMinor) ? priceMinor : 0;
  const amount = safeMinor / mult;
  const locale = code === 'INR' ? 'en-IN' : code === 'EUR' ? 'de-DE' : 'en-US';
  const showDecimals = !opts?.compact && mult > 1 && Math.abs(amount % 1) > 0.001;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      minimumFractionDigits: showDecimals ? 2 : 0,
      maximumFractionDigits: showDecimals ? 2 : 0,
    }).format(amount);
  } catch {
    return `${code} ${amount.toFixed(showDecimals ? 2 : 0)}`;
  }
}

export function inferCurrencyFromOrigin(origin: string, fallback = 'INR'): string {
  const host = origin.toLowerCase();
  if (/\.in\b|nykaa|myntra|ajio|flipkart|meesho|tira|tatacliq|snitch|bewakoof|sugarcosmetics|beminimalist/.test(host)) {
    return 'INR';
  }
  if (/\.co\.uk\b|\.uk\b/.test(host)) return 'GBP';
  if (/\.de\b|\.fr\b|\.es\b|\.it\b|\.nl\b|\.eu\b/.test(host)) return 'EUR';
  if (/\.ae\b/.test(host)) return 'AED';
  if (/\.jp\b/.test(host)) return 'JPY';
  if (/\.com\b/.test(host)) return fallback;
  return fallback;
}
