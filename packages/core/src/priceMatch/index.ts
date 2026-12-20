import type { AlternateOffer, CartItemRecord, MatchStatus, OneBagSettings } from '../schema.ts';
import { safeHttpUrl } from '../schema.ts';
import { buildItemFingerprint, buildProductGroupKey } from '../insights/index.ts';
import { computeUnitPriceMinor, formatUnitSize, parseUnitSize, sizesMatch, totalUnits } from '../extractors/unitSize.ts';
import { parsePrice } from '../extractors/price.ts';

export interface SmartCompareLink {
  label: string;
  url: string;
  kind: 'aggregator' | 'store';
}

const SEO_NOISE_RE = /\b(men'?s|women'?s|unisex|trendy|stylish|casual|latest|best|original|authentic|new\s+arrival|free\s+shipping)\b/gi;

/** Build exact GTIN-first or cleaned title search query for cross-store comparison. */
export function buildSearchQuery(item: CartItemRecord): string {
  if (item.gtin && /^\d{8,14}$/.test(item.gtin.replace(/\D/g, ''))) {
    return item.gtin.replace(/\D/g, '');
  }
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

/** Zero-key regional compare links that work instantly for 100% of users ($0, zero anti-bot risk). */
export function buildSmartCompareLinks(
  item: CartItemRecord,
  region: OneBagSettings['region'] = 'in',
): SmartCompareLink[] {
  const q = encodeURIComponent(
    item.gtin && /^\d{8,14}$/.test(item.gtin)
      ? item.gtin
      : `${item.brand ? `${item.brand} ` : ''}${item.title}${item.unitSize ? ` ${formatUnitSize(item.unitSize)}` : ''}`.trim(),
  );
  const gl = region;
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
      const slug = decodeURIComponent(q)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      links.push(
        { label: 'Myntra', url: `https://www.myntra.com/${slug || 'clothing'}`, kind: 'store' },
        { label: 'Ajio', url: `https://www.ajio.com/search/?text=${q}`, kind: 'store' },
        { label: 'Amazon.in', url: `https://www.amazon.in/s?k=${q}`, kind: 'store' },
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
    fetchedAt?: number;
  },
): AlternateOffer {
  const fetchedAt = raw.fetchedAt ?? Date.now();
  const offerSize = parseUnitSize(raw.title);
  const unitPriceMinor = computeUnitPriceMinor(raw.priceMinor, offerSize);
  const sameCurrency = raw.currency.toUpperCase() === item.currency.toUpperCase();

  const itemBrand = item.brand?.toLowerCase().trim() ?? '';
  const offerTitleLower = raw.title.toLowerCase();
  const brandOk = !itemBrand || offerTitleLower.includes(itemBrand) || raw.merchant.toLowerCase().includes(itemBrand);

  // Reject obvious accessories/refills/minis when comparing main bottle/garment
  const isMiniMismatch =
    Boolean(item.unitSize && offerSize && !sizesMatch(item.unitSize, offerSize));

  const ratio = sameCurrency && item.priceMinor > 0 ? raw.priceMinor / item.priceMinor : 1;
  let matchStatus: MatchStatus = 'exact_match';
  let savingsMinor: number | null = null;

  if (!brandOk) {
    matchStatus = 'possible_dupe';
  } else if (isMiniMismatch) {
    const itemUnitPrice = computeUnitPriceMinor(item.priceMinor, item.unitSize);
    const offerTot = totalUnits(offerSize) ?? 0;
    const itemTot = totalUnits(item.unitSize) ?? 0;
    if (sameCurrency && itemUnitPrice && unitPriceMinor && unitPriceMinor < itemUnitPrice * 0.92 && offerTot >= itemTot) {
      matchStatus = 'better_pack';
    } else {
      matchStatus = 'different_size';
    }
  } else if (sameCurrency && ratio < 0.35) {
    matchStatus = 'possible_counterfeit';
  } else if (sameCurrency && raw.priceMinor < item.priceMinor) {
    savingsMinor = item.priceMinor - raw.priceMinor;
  }

  return {
    merchant: raw.merchant,
    title: raw.title,
    url: raw.url,
    priceMinor: raw.priceMinor,
    currency: raw.currency.toUpperCase(),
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
    .sort((a, b) => (b.savingsMinor ?? 0) - (a.savingsMinor ?? 0));
  return valid[0] ?? null;
}

/** Parse SerpApi Google Shopping JSON response cleanly into verified AlternateOffer entries. */
export function parseSerpApiShopping(item: CartItemRecord, payload: unknown): AlternateOffer[] {
  if (!payload || typeof payload !== 'object') return [];
  const list = (payload as { shopping_results?: unknown[] }).shopping_results;
  if (!Array.isArray(list)) return [];
  const itemHost = safeHost(item.origin);
  const offers: AlternateOffer[] = [];

  for (const raw of list.slice(0, 12)) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const merchant = typeof r.source === 'string' ? r.source.trim() : '';
    const title = typeof r.title === 'string' ? r.title.trim() : '';
    const url = typeof r.product_link === 'string' ? r.product_link : typeof r.link === 'string' ? r.link : '';
    const extracted = typeof r.extracted_price === 'number' ? r.extracted_price : null;
    const parsed = parsePrice(extracted ?? (typeof r.price === 'string' ? r.price : null), null, item.currency);
    if (!merchant || !title || !url || !parsed) continue;
    if (safeHost(url) === itemHost || merchant.toLowerCase() === itemHost.split('.')[0]) continue;
    offers.push(
      verifyOfferMatch(item, {
        merchant,
        title,
        url,
        priceMinor: parsed.priceMinor,
        currency: parsed.currency,
        source: 'serpapi',
      }),
    );
  }
  return offers.sort((a, b) => a.priceMinor - b.priceMinor).slice(0, 6);
}

/** Parse Serper.dev Shopping JSON response cleanly into verified AlternateOffer entries. */
export function parseSerperShopping(item: CartItemRecord, payload: unknown): AlternateOffer[] {
  if (!payload || typeof payload !== 'object') return [];
  const list = (payload as { shopping?: unknown[] }).shopping;
  if (!Array.isArray(list)) return [];
  const itemHost = safeHost(item.origin);
  const offers: AlternateOffer[] = [];

  for (const raw of list.slice(0, 12)) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const merchant = typeof r.source === 'string' ? r.source.trim() : '';
    const title = typeof r.title === 'string' ? r.title.trim() : '';
    const url = typeof r.link === 'string' ? r.link : '';
    const parsed = parsePrice(typeof r.price === 'string' ? r.price : null, null, item.currency);
    if (!merchant || !title || !url || !parsed) continue;
    if (safeHost(url) === itemHost) continue;
    offers.push(
      verifyOfferMatch(item, {
        merchant,
        title,
        url,
        priceMinor: parsed.priceMinor,
        currency: parsed.currency,
        source: 'serper',
      }),
    );
  }
  return offers.sort((a, b) => a.priceMinor - b.priceMinor).slice(0, 6);
}

export async function runPriceMatch(
  item: CartItemRecord,
  settings: OneBagSettings,
): Promise<AlternateOffer[]> {
  const query = buildSearchQuery(item);
  if (settings.priceMatchProvider === 'serpapi' && settings.serpApiKey.trim()) {
    const params = new URLSearchParams({
      engine: 'google_shopping',
      q: query,
      gl: settings.region,
      hl: 'en',
      api_key: settings.serpApiKey.trim(),
    });
    const res = await fetch(`https://serpapi.com/search.json?${params.toString()}`);
    if (!res.ok) throw new Error(`SerpApi error (${res.status})`);
    return parseSerpApiShopping(item, await res.json());
  }
  if (settings.priceMatchProvider === 'serper' && settings.serperApiKey.trim()) {
    const res = await fetch('https://google.serper.dev/shopping', {
      method: 'POST',
      headers: {
        'X-API-KEY': settings.serperApiKey.trim(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ q: query, gl: settings.region, hl: 'en' }),
    });
    if (!res.ok) throw new Error(`Serper error (${res.status})`);
    return parseSerperShopping(item, await res.json());
  }
  if (settings.priceMatchProvider === 'searxng' && settings.searxngUrl.trim()) {
    const base = settings.searxngUrl.trim().replace(/\/+$/, '');
    const res = await fetch(`${base}/search?q=${encodeURIComponent(query)}&format=json`);
    if (!res.ok) throw new Error(`SearXNG error (${res.status})`);
    const data = (await res.json()) as { results?: Array<{ title?: string; url?: string }> };
    return (data.results ?? [])
      .filter((r) => Boolean(safeHttpUrl(r.url)))
      .slice(0, 5)
      .map((r) => ({
        merchant: safeHost(r.url ?? '').replace(/\..*$/, '') || 'Store',
        title: r.title ?? query,
        url: safeHttpUrl(r.url)!,
        priceMinor: 0,
        currency: item.currency,
        matchStatus: 'unverified' as const,
        unitPriceMinor: null,
        savingsMinor: null,
        source: 'searxng' as const,
        fetchedAt: Date.now(),
      }));
  }
  return [];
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
  const nextGroupKey = buildProductGroupKey(nextOrigin, safeOfferUrl);
  const nextFingerprint = buildItemFingerprint(nextOrigin, safeOfferUrl, item.variantLabel, null);
  const nextVariants =
    item.variants && item.variants.length > 0
      ? item.variants.map((v) => ({
          ...v,
          priceMinor: nextPrice,
          sku: null,
        }))
      : undefined;

  return {
    origin: nextOrigin,
    productUrl: safeOfferUrl,
    productGroupKey: nextGroupKey,
    fingerprint: nextFingerprint,
    priceMinor: nextPrice,
    mrpMinor: item.mrpMinor && item.currency.toUpperCase() === nextCurrency && item.mrpMinor > nextPrice ? item.mrpMinor : null,
    currency: nextCurrency,
    variants: nextVariants,
    alternateOffers: item.alternateOffers.filter((o) => o.url !== offer.url),
    updatedAt: now,
  };
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}
