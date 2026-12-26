import type { AlternateOffer, CartItemRecord, MatchStatus, OneBagSettings, UnitSize } from '../schema.ts';
import { safeHttpUrl } from '../schema.ts';
import {
  buildItemFingerprint,
  buildProductGroupKey,
  convertMinor,
} from '../insights/index.ts';
import { getActiveFxRates } from '../insights/fxRates.ts';
import { computeUnitPriceMinor, formatUnitSize, parseUnitSize, sizesMatch, totalUnits } from '../extractors/unitSize.ts';

export interface SmartCompareLink {
  label: string;
  url: string;
  kind: 'aggregator' | 'store';
}

const SEO_NOISE_RE = /\b(men'?s|women'?s|unisex|trendy|stylish|casual|latest|best|original|authentic|new\s+arrival|free\s+shipping)\b/gi;

const ML_PER_FL_OZ = 29.5735;
const G_PER_OZ = 28.3495;

/** Real EAN/UPC barcode: right length AND a valid check digit. A part number that happens to be all digits is not one. */
export function normalizeGtin(raw: string | null | undefined): string | null {
  const digits = (raw ?? '').replace(/[\s-]/g, '');
  if (!/^(?:\d{8}|\d{12,14})$/.test(digits)) return null;
  const body = digits.slice(0, -1).split('').reverse();
  const sum = body.reduce((s, d, i) => s + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === Number(digits.slice(-1)) ? digits : null;
}

/** encodeURIComponent throws on half an emoji, which truncated titles can end with. */
function encodeQuery(text: string): string {
  return encodeURIComponent(text.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, ''));
}

const wordsOf = (text: string): string => ` ${text.toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/** Words that say nothing about which product it is. */
const GENERIC_WORDS = new Set(['the', 'and', 'for', 'with', 'of', 'in', 'by', 'a', 'men', 'mens', 'women', 'womens', 'unisex', 'size', 'pack', 'new', 'ml', 'gm']);

/**
 * How much two titles talk about the same product, 0 to 1. Measured against the shorter title, since shops
 * abbreviate ("Minimalist Niacinamide 30 ml"), with brand and size left out because those match anyway.
 */
function titleOverlap(item: CartItemRecord, offerTitle: string): number {
  const brand = new Set(wordsOf(item.brand ?? '').trim().split(' ').filter(Boolean));
  const keywords = (title: string) =>
    new Set(
      wordsOf(title)
        .trim()
        .split(' ')
        .filter((w) => w.length > 1 && !GENERIC_WORDS.has(w) && !brand.has(w) && !/^\d+(?:ml|g|gm|l|oz)?$/.test(w))
        .map((w) => (w.length > 3 ? w.replace(/s$/, '') : w)),
    );
  const a = keywords(item.title);
  const b = keywords(offerTitle);
  if (a.size === 0 || b.size === 0) return 0;
  return Array.from(a).filter((w) => b.has(w)).length / Math.min(a.size, b.size);
}

/** Clean product title query with SEO noise stripped and non-duplicated brand/size. */
function buildTitleSearchQuery(item: CartItemRecord): string {
  const cleanTitle = item.title
    .replace(SEO_NOISE_RE, ' ')
    .replace(/[|•·–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const brandPrefix =
    item.brand && !cleanTitle.toLowerCase().includes(item.brand.toLowerCase()) ? `${item.brand} ` : '';
  const sizeSuffix =
    item.unitSize && !cleanTitle.toLowerCase().includes(String(item.unitSize.value))
      ? ` ${formatUnitSize(item.unitSize) ?? ''}`
      : '';
  return `${brandPrefix}${cleanTitle}${sizeSuffix}`.trim().slice(0, 90);
}

/** Build exact GTIN-first or cleaned title search query for cross-store comparison. */
export function buildSearchQuery(item: CartItemRecord): string {
  const gtin = normalizeGtin(item.gtin);
  if (gtin) return gtin;
  return buildTitleSearchQuery(item);
}

/**
 * Normalize two UnitSizes onto a shared base unit (ml, g, oz, or count) so unit-cost and
 * pack-size comparisons never pit raw ounces against millilitres/grams.
 */
function comparableBaseUnits(
  itemSize: UnitSize | null | undefined,
  offerSize: UnitSize | null | undefined,
): { itemBase: number; offerBase: number } | null {
  if (!itemSize || !offerSize) return null;
  const itemRaw = totalUnits(itemSize);
  const offerRaw = totalUnits(offerSize);
  if (!itemRaw || !offerRaw || itemRaw <= 0 || offerRaw <= 0) return null;
  if (itemSize.unit === offerSize.unit) {
    return { itemBase: itemRaw, offerBase: offerRaw };
  }
  if (itemSize.unit === 'oz' && offerSize.unit === 'ml') {
    return { itemBase: itemRaw * ML_PER_FL_OZ, offerBase: offerRaw };
  }
  if (itemSize.unit === 'ml' && offerSize.unit === 'oz') {
    return { itemBase: itemRaw, offerBase: offerRaw * ML_PER_FL_OZ };
  }
  if (itemSize.unit === 'oz' && offerSize.unit === 'g') {
    return { itemBase: itemRaw * G_PER_OZ, offerBase: offerRaw };
  }
  if (itemSize.unit === 'g' && offerSize.unit === 'oz') {
    return { itemBase: itemRaw, offerBase: offerRaw * G_PER_OZ };
  }
  return null;
}

/** Zero-key regional compare links that work instantly for 100% of users ($0, zero anti-bot risk). */
export function buildSmartCompareLinks(
  item: CartItemRecord,
  region: OneBagSettings['region'] = 'in',
): SmartCompareLink[] {
  const q = encodeQuery(buildSearchQuery(item));
  // Google has no "eu" storefront; Ireland is its English-language euro one
  const gl = region === 'eu' ? 'ie' : region;
  const links: SmartCompareLink[] = [
    {
      label: 'Google Shopping',
      url: `https://www.google.com/search?tbm=shop&gl=${gl}&hl=en&q=${q}`,
      kind: 'aggregator',
    },
  ];

  const isBeauty = ['skincare', 'makeup', 'haircare', 'fragrance'].includes(item.category);
  if (region === 'in') {
    if (isBeauty) {
      links.push(
        { label: 'Tira', url: `https://www.tirabeauty.com/products/?q=${q}`, kind: 'store' },
        { label: 'Nykaa', url: `https://www.nykaa.com/search/result/?q=${q}`, kind: 'store' },
        { label: 'Amazon.in', url: `https://www.amazon.in/s?k=${q}`, kind: 'store' },
      );
    } else {
      // Never put raw GTIN barcodes into Myntra's path-slug search URL
      const slug = buildTitleSearchQuery(item)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      links.push(
        { label: 'Myntra', url: `https://www.myntra.com/${slug || 'clothing'}`, kind: 'store' },
        { label: 'Ajio', url: `https://www.ajio.com/search/?text=${q}`, kind: 'store' },
        { label: 'Amazon.in', url: `https://www.amazon.in/s?k=${q}`, kind: 'store' },
      );
    }
  } else if (region === 'gb') {
    if (isBeauty) {
      links.push(
        { label: 'Boots', url: `https://www.boots.com/sitesearch?searchTerm=${q}`, kind: 'store' },
        { label: 'Selfridges', url: `https://www.selfridges.com/GB/en/cat/?freeText=${q}`, kind: 'store' },
        { label: 'John Lewis', url: `https://www.johnlewis.com/search?search-term=${q}`, kind: 'store' },
        { label: 'Amazon.co.uk', url: `https://www.amazon.co.uk/s?k=${q}`, kind: 'store' },
      );
    } else {
      links.push(
        { label: 'ASOS', url: `https://www.asos.com/search/?q=${q}`, kind: 'store' },
        { label: 'John Lewis', url: `https://www.johnlewis.com/search?search-term=${q}`, kind: 'store' },
        { label: 'Selfridges', url: `https://www.selfridges.com/GB/en/cat/?freeText=${q}`, kind: 'store' },
        { label: 'Amazon.co.uk', url: `https://www.amazon.co.uk/s?k=${q}`, kind: 'store' },
      );
    }
  } else if (region === 'eu') {
    if (isBeauty) {
      links.push(
        { label: 'Douglas', url: `https://www.douglas.de/de/search?q=${q}`, kind: 'store' },
        { label: 'Sephora EU', url: `https://www.sephora.fr/recherche?q=${q}`, kind: 'store' },
        { label: 'Amazon.de', url: `https://www.amazon.de/s?k=${q}`, kind: 'store' },
      );
    } else {
      links.push(
        { label: 'Zalando', url: `https://www.zalando.de/katalog/?q=${q}`, kind: 'store' },
        { label: 'ASOS', url: `https://www.asos.com/search/?q=${q}`, kind: 'store' },
        { label: 'Amazon.de', url: `https://www.amazon.de/s?k=${q}`, kind: 'store' },
      );
    }
  } else {
    if (isBeauty) {
      links.push(
        { label: 'Sephora', url: `https://www.sephora.com/search?keyword=${q}`, kind: 'store' },
        { label: 'Ulta', url: `https://www.ulta.com/search?search=${q}`, kind: 'store' },
        { label: 'Amazon', url: `https://www.amazon.com/s?k=${q}`, kind: 'store' },
      );
    } else {
      links.push(
        { label: 'ASOS', url: `https://www.asos.com/search/?q=${q}`, kind: 'store' },
        { label: 'Nordstrom', url: `https://www.nordstrom.com/sr?keyword=${q}`, kind: 'store' },
        { label: 'Amazon', url: `https://www.amazon.com/s?k=${q}`, kind: 'store' },
      );
    }
  }
  return links;
}

/**
 * Verify candidate offers against the cart item so mini/travel sizes or accessories
 * NEVER falsely show up as "cheaper".
 */
export function verifyOfferMatch(
  item: CartItemRecord,
  raw: {
    merchant: string;
    title: string;
    url: string;
    priceMinor: number;
    currency: string;
    source: AlternateOffer['source'];
    brand?: string | null;
    unitSize?: UnitSize | null;
    fetchedAt?: number;
  },
): AlternateOffer {
  const fetchedAt = raw.fetchedAt ?? Date.now();
  const safeUrl = safeHttpUrl(raw.url) ?? '';
  const safePriceMinor = Number.isFinite(raw.priceMinor) && raw.priceMinor > 0 ? Math.round(raw.priceMinor) : 0;
  const offerSize = raw.unitSize ?? parseUnitSize(raw.title);
  const unitPriceMinor = computeUnitPriceMinor(safePriceMinor, offerSize);
  const offerCurrency = raw.currency.toUpperCase();
  const itemCurrency = item.currency.toUpperCase();
  const sameCurrency = offerCurrency === itemCurrency;
  const activeRates = getActiveFxRates();
  const comparableCurrency =
    sameCurrency || (offerCurrency in activeRates && itemCurrency in activeRates);

  const offerInItemCurrency = sameCurrency
    ? safePriceMinor
    : comparableCurrency
      ? convertMinor(safePriceMinor, offerCurrency, itemCurrency)
      : safePriceMinor;

  // Whole words, so brand "COS" isn't found inside "cosmetics"
  const itemBrand = wordsOf(item.brand ?? '');
  const offerBrand = wordsOf(raw.brand ?? '');
  const brandOk = !itemBrand.trim()
    ? true
    : offerBrand.trim()
      ? offerBrand.includes(itemBrand) || itemBrand.includes(offerBrand)
      : wordsOf(raw.title).includes(itemBrand) || wordsOf(raw.merchant).includes(itemBrand);
  const sameProduct = titleOverlap(item, raw.title) >= 0.5;

  // Reject obvious accessories/refills/minis when comparing main bottle/garment
  const isMiniMismatch =
    Boolean(item.unitSize && offerSize && !sizesMatch(item.unitSize, offerSize));

  const ratio = comparableCurrency && item.priceMinor > 0 ? offerInItemCurrency / item.priceMinor : 1;
  let matchStatus: MatchStatus = 'exact_match';
  let savingsMinor: number | null = null;

  if (!safeUrl || safePriceMinor <= 0) {
    matchStatus = 'unverified';
  } else if (!brandOk || !sameProduct) {
    matchStatus = 'possible_dupe';
  } else if (isMiniMismatch) {
    const base = comparableBaseUnits(item.unitSize, offerSize);
    if (comparableCurrency && base && item.priceMinor > 0) {
      const itemPerBase = item.priceMinor / base.itemBase;
      const offerPerBase = offerInItemCurrency / base.offerBase;
      if (offerPerBase < itemPerBase * 0.92 && base.offerBase >= base.itemBase) {
        matchStatus = 'better_pack';
      } else {
        matchStatus = 'different_size';
      }
    } else {
      matchStatus = 'different_size';
    }
  } else if (comparableCurrency && item.priceMinor > 0 && ratio < 0.35) {
    matchStatus = 'possible_counterfeit';
  } else if (comparableCurrency && item.priceMinor > 0 && offerInItemCurrency < item.priceMinor) {
    const itemInOfferCurrency = sameCurrency
      ? item.priceMinor
      : convertMinor(item.priceMinor, itemCurrency, offerCurrency);
    const diff = itemInOfferCurrency - safePriceMinor;
    if (diff > 0) savingsMinor = diff;
  }

  return {
    merchant: raw.merchant,
    title: raw.title,
    url: safeUrl,
    priceMinor: safePriceMinor,
    currency: offerCurrency,
    matchStatus,
    unitSize: offerSize,
    unitPriceMinor,
    savingsMinor,
    source: raw.source,
    fetchedAt,
  };
}

/** Pick the single best verified cheaper offer (strictly exact_match only). */
export function getBestVerifiedSaving(item: CartItemRecord): AlternateOffer | null {
  const valid = item.alternateOffers
    .filter((o) => o.matchStatus === 'exact_match' && o.savingsMinor !== null && o.savingsMinor > 0)
    .sort(
      (a, b) =>
        convertMinor(b.savingsMinor ?? 0, b.currency, item.currency) -
        convertMinor(a.savingsMinor ?? 0, a.currency, item.currency),
    );
  return valid[0] ?? null;
}

/**
 * Compute a consistent item update when switching a product (including multi-size lines)
 * to a verified cheaper offer on another store.
 */
export function buildOfferSwitchPatch(
  item: CartItemRecord,
  offer: AlternateOffer,
  nextOrigin: string,
  safeOfferUrl: string,
  now = Date.now(),
): Partial<CartItemRecord> {
  const nextPrice = Math.max(0, Math.round(offer.priceMinor));
  const nextCurrency = offer.currency.toUpperCase();
  const nextGroupKey = buildProductGroupKey(nextOrigin, safeOfferUrl, item.title);
  const nextFingerprint = buildItemFingerprint(nextOrigin, safeOfferUrl, item.variantLabel, null);
  const nextVariants =
    item.variants && item.variants.length > 0
      ? item.variants.map((v) => ({
          ...v,
          priceMinor: nextPrice,
          addedPriceMinor: nextPrice,
          sku: null,
          inStoreCart: false,
        }))
      : undefined;

  return {
    origin: nextOrigin,
    productUrl: safeOfferUrl,
    productGroupKey: nextGroupKey,
    fingerprint: nextFingerprint,
    priceMinor: nextPrice,
    addedPriceMinor: nextPrice,
    mrpMinor: item.mrpMinor && item.currency.toUpperCase() === nextCurrency && item.mrpMinor > nextPrice ? item.mrpMinor : null,
    currency: nextCurrency,
    variants: nextVariants,
    // Not in the new store's cart yet, so that store's cart sync must not remove it
    sku: null,
    inStoreCart: false,
    alternateOffers: item.alternateOffers.filter((o) => o.url !== offer.url),
    updatedAt: now,
  };
}

