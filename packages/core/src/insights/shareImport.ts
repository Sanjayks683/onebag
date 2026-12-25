import { safeHttpUrl } from '../schema.ts';
import { domainToDisplayName, isPlaceholderOrigin, PLACEHOLDER_ORIGIN } from '../extractors/logo.ts';
import { CURRENCY_TOKEN_SOURCE, hasCurrencyToken, inferCurrencyFromOrigin, parsePrice } from '../extractors/price.ts';
import { canonicalizeProductUrl } from './index.ts';

export interface ParsedShareItem {
  title: string;
  productUrl: string | null;
  storeOrigin: string;
  storeName: string;
  variantLabel: string | null;
  quantity: number;
  priceMinor: number;
  currency: string;
}

const SUMMARY_HEADER_RE = /^(?:my\s+bag|मेरा\s+बैग)\s*:/i;
const BULLET_PREFIX_RE = /^(?:[•·●▪◦\-*–—]+|\d+[.)])\s+/;
const ANY_URL_RE = /(?:https?:\/\/[^\s<>)"']+|(?:javascript|data|vbscript):[^\s<>"']+|file:\/\/[^\s<>"']+)/gi;
const STANDALONE_URL_RE = /^(?:https?:\/\/[^\s<>)"']+|(?:javascript|data|vbscript):[^\s<>"']+|file:\/\/[^\s<>"']+)$/i;
const NUM_GROUP = '\\d+(?:[.,\'’\\u00a0\\u202f\\u2009 ]\\d{3})*(?:[.,]\\d{1,3})?';
const PREFIX_PRICE_RE = new RegExp(
  `(?:${CURRENCY_TOKEN_SOURCE}|\\b(?:TRY|ARS|COP)\\b|\\bRp\\.?)\\s*${NUM_GROUP}(?:\\/-)?`,
  'i',
);
const SUFFIX_PRICE_RE = new RegExp(
  `(?<![×xX\\d.,])${NUM_GROUP}\\s*(?:${CURRENCY_TOKEN_SOURCE}|\\b(?:TRY|ARS|COP)\\b)(?!\\s*\\d)`,
  'i',
);

function cleanUrlToken(raw: string): string {
  return raw.replace(/[.,;:!?)\]]+$/, '');
}

function titleFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const segs = u.pathname
      .split('/')
      .filter(Boolean)
      .filter((s) => !/^(?:products?|p|dp|pd|item|items|shop|store|en|in|us|uk|gb|eu|collections?)$/i.test(s));
    const slug = segs[segs.length - 1] ?? '';
    const words = decodeURIComponent(slug)
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .replace(/[-_+]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (words.length >= 2 && !/^[a-z0-9]{10}$/i.test(words)) {
      return words.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 120);
    }
    return domainToDisplayName(u.origin);
  } catch {
    return 'Item';
  }
}

function isLikelyStoreHeading(line: string, nextNonEmpty: string | null): boolean {
  if (!nextNonEmpty) return false;
  if (!BULLET_PREFIX_RE.test(nextNonEmpty)) return false;
  if (BULLET_PREFIX_RE.test(line)) return false;
  if (line.length > 60) return false;
  if (ANY_URL_RE.test(line)) {
    ANY_URL_RE.lastIndex = 0;
    return false;
  }
  ANY_URL_RE.lastIndex = 0;
  if (hasCurrencyToken(line)) return false;
  return true;
}

/**
 * Parse plain-text shopping lists produced by `buildShareText()` OR arbitrary pasted lines
 * containing product URLs, titles, variants, quantities, and prices.
 * Sanitizes all URLs via `safeHttpUrl()`, derives store info via `domainToDisplayName`, and
 * deduplicates items by canonical URL.
 */
export function parseSharedList(text: string, defaultCurrency = 'INR'): ParsedShareItem[] {
  if (!text || typeof text !== 'string') return [];
  const fallbackCurrency = (defaultCurrency || 'INR').toUpperCase();
  const rawLines = text.replace(/\r\n?/g, '\n').split('\n');

  const items: ParsedShareItem[] = [];
  let currentStoreHeading: string | null = null;
  let lastItem: ParsedShareItem | null = null;

  const findNextNonEmpty = (startIdx: number): string | null => {
    for (let j = startIdx + 1; j < rawLines.length; j += 1) {
      const candidate = rawLines[j]!.trim();
      if (candidate) return candidate;
    }
    return null;
  };

  for (let i = 0; i < rawLines.length; i += 1) {
    const trimmed = rawLines[i]!.trim();
    if (!trimmed) {
      currentStoreHeading = null;
      lastItem = null;
      continue;
    }

    if (SUMMARY_HEADER_RE.test(trimmed)) {
      continue;
    }

    // Standalone URL line (indented URL under a bullet from buildShareText, or bare pasted URL)
    if (STANDALONE_URL_RE.test(trimmed)) {
      const safe = safeHttpUrl(cleanUrlToken(trimmed));
      if (!safe || isPlaceholderOrigin(safe)) {
        continue;
      }
      const cleanUrl = canonicalizeProductUrl(safe);
      const origin = new URL(cleanUrl).origin;
      const storeName = domainToDisplayName(origin);
      if (lastItem && lastItem.productUrl === null) {
        lastItem.productUrl = cleanUrl;
        lastItem.storeOrigin = origin;
        lastItem.storeName = storeName;
        if (lastItem.priceMinor === 0) {
          lastItem.currency = inferCurrencyFromOrigin(origin, fallbackCurrency);
        }
        continue;
      }
      const created: ParsedShareItem = {
        title: titleFromUrl(cleanUrl),
        productUrl: cleanUrl,
        storeOrigin: origin,
        storeName,
        variantLabel: null,
        quantity: 1,
        priceMinor: 0,
        currency: inferCurrencyFromOrigin(origin, fallbackCurrency),
      };
      items.push(created);
      lastItem = created;
      continue;
    }

    if (isLikelyStoreHeading(trimmed, findNextNonEmpty(i))) {
      currentStoreHeading = trimmed;
      lastItem = null;
      continue;
    }

    const isBullet = BULLET_PREFIX_RE.test(trimmed);
    let body = trimmed.replace(BULLET_PREFIX_RE, '').trim();

    // Extract and sanitize any inline URLs (stripping unsafe protocols completely)
    let inlineUrl: string | null = null;
    ANY_URL_RE.lastIndex = 0;
    body = body
      .replace(ANY_URL_RE, (match) => {
        const cleaned = cleanUrlToken(match);
        const safe = safeHttpUrl(cleaned);
        if (safe && !isPlaceholderOrigin(safe) && !inlineUrl) {
          inlineUrl = canonicalizeProductUrl(safe);
        }
        return ' ';
      })
      .replace(/\s+/g, ' ')
      .trim();

    // Extract price: prefer trailing parenthesized price "(₹1,298)" from buildShareText
    let parsedPrice: { priceMinor: number; currency: string } | null = null;
    let isParenthesizedPrice = false;
    const parenPriceMatch = body.match(/\(([^()]{1,32})\)\s*$/);
    if (parenPriceMatch && hasCurrencyToken(parenPriceMatch[1]!)) {
      const p = parsePrice(parenPriceMatch[1]!, null, fallbackCurrency);
      if (p) {
        parsedPrice = p;
        isParenthesizedPrice = true;
        body = body.slice(0, parenPriceMatch.index).trim();
      }
    }

    if (!parsedPrice) {
      const inlinePriceMatch = body.match(PREFIX_PRICE_RE) ?? body.match(SUFFIX_PRICE_RE);
      if (inlinePriceMatch) {
        const p = parsePrice(inlinePriceMatch[0], null, fallbackCurrency);
        if (p) {
          parsedPrice = p;
          body = `${body.slice(0, inlinePriceMatch.index)} ${body.slice((inlinePriceMatch.index ?? 0) + inlinePriceMatch[0].length)}`
            .replace(/\s*[-–—|:]\s*$/, '')
            .replace(/\s+/g, ' ')
            .trim();
        }
      }
    }

    // Extract quantity ("×2", "× 2", "x2", "qty: 2"), avoiding pack sizes like "2 x 30 ml"
    let qty = 1;
    const qtyPatterns = [
      /(?:^|[,\s(])(?:×|x)\s*(\d{1,2})(?!\s*(?:ml|g|gm|gms|l|kg|oz|fl))\b\)?/i,
      /\bqty[:\s]+(\d{1,2})\b/i,
    ];
    for (const re of qtyPatterns) {
      const qm = body.match(re);
      if (qm) {
        const n = Number(qm[1]);
        if (Number.isFinite(n) && n >= 1) {
          qty = Math.min(99, Math.max(1, Math.round(n)));
          body = `${body.slice(0, qm.index)} ${body.slice((qm.index ?? 0) + qm[0].length)}`
            .replace(/,\s*$/, '')
            .replace(/\s+/g, ' ')
            .trim();
          break;
        }
      }
    }

    // Extract variant: "(Size M)" or buildShareText's trailing ", Size L · Black"
    let variantLabel: string | null = null;
    const parenVariantMatch = body.match(/\(([^()]{1,48})\)\s*$/);
    if (parenVariantMatch && body.slice(0, parenVariantMatch.index).trim().length >= 2) {
      variantLabel = parenVariantMatch[1]!.trim();
      body = body.slice(0, parenVariantMatch.index).trim();
    } else if (isBullet && body.includes(', ')) {
      const lastComma = body.lastIndexOf(', ');
      const candidateTitle = body.slice(0, lastComma).trim();
      const candidateVariant = body.slice(lastComma + 2).trim();
      if (candidateTitle.length >= 2 && candidateVariant.length >= 1 && candidateVariant.length <= 48) {
        body = candidateTitle;
        variantLabel = candidateVariant;
      }
    }

    const cleanTitle = body
      .replace(/^[-–—|:,/.\s]+|[-–—|:,/.\s]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const usableTitle = /[\p{L}\p{N}]/u.test(cleanTitle) ? cleanTitle : '';

    const finalTitle = usableTitle || (inlineUrl ? titleFromUrl(inlineUrl) : '');
    if (!finalTitle) continue;

    const storeOrigin = inlineUrl ? new URL(inlineUrl).origin : PLACEHOLDER_ORIGIN;
    const storeName = inlineUrl
      ? domainToDisplayName(storeOrigin)
      : currentStoreHeading || domainToDisplayName(PLACEHOLDER_ORIGIN);

    const priceMinor = parsedPrice
      ? isParenthesizedPrice && qty > 1
        ? Math.round(parsedPrice.priceMinor / qty)
        : parsedPrice.priceMinor
      : 0;
    const currency = parsedPrice
      ? parsedPrice.currency
      : inlineUrl
        ? inferCurrencyFromOrigin(storeOrigin, fallbackCurrency)
        : fallbackCurrency;

    const created: ParsedShareItem = {
      title: finalTitle.slice(0, 200),
      productUrl: inlineUrl,
      storeOrigin,
      storeName,
      variantLabel,
      quantity: qty,
      priceMinor,
      currency,
    };
    items.push(created);
    lastItem = created;
  }

  // Deduplicate items with product URLs by canonical URL
  const seenUrls = new Set<string>();
  const deduped: ParsedShareItem[] = [];
  for (const item of items) {
    if (item.productUrl) {
      const canonical = canonicalizeProductUrl(item.productUrl).toLowerCase();
      if (seenUrls.has(canonical)) continue;
      seenUrls.add(canonical);
    }
    deduped.push(item);
  }

  return deduped;
}

