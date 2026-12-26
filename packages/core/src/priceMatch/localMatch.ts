import type { AlternateOffer, CartItemRecord, UnitSize } from '../schema.ts';
import { safeHttpUrl } from '../schema.ts';
import { domainToDisplayName, isPlaceholderOrigin } from '../extractors/logo.ts';
import { computeUnitPriceMinor, parseUnitSize, sizesMatch } from '../extractors/unitSize.ts';
import { convertMinor } from '../insights/index.ts';
import { getActiveFxRates } from '../insights/fxRates.ts';
import { normalizeGtin, verifyOfferMatch } from './index.ts';

export interface ObservedProductInput {
  origin: string;
  productUrl: string;
  title: string;
  brand?: string | null;
  priceMinor: number;
  currency: string;
  gtin?: string | null;
  unitSize?: UnitSize | null;
  merchant?: string | null;
  fetchedAt?: number;
}

const wordsOf = (text: string): string =>
  ` ${text.toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

function normalizedStoreHost(origin: string): string {
  try {
    return new URL(origin).hostname.replace(/^(?:www|m|shop|store)\./i, '').toLowerCase();
  } catch {
    return origin.trim().toLowerCase();
  }
}

function buildVerifiedLocalOffer(
  item: CartItemRecord,
  candidate: ObservedProductInput,
  source: 'in_bag' | 'observed',
): AlternateOffer | null {
  if (item.deletedAt || (item.status !== 'in_bag' && item.status !== 'saved')) return null;
  if (item.priceMinor <= 0 || !Number.isFinite(candidate.priceMinor) || candidate.priceMinor <= 0) return null;
  if (isPlaceholderOrigin(candidate.origin) || isPlaceholderOrigin(candidate.productUrl)) return null;

  const safeUrl = safeHttpUrl(candidate.productUrl);
  if (!safeUrl) return null;
  if (normalizedStoreHost(item.origin) === normalizedStoreHost(candidate.origin)) return null;

  const offerCurrency = candidate.currency.toUpperCase();
  const itemCurrency = item.currency.toUpperCase();
  const sameCurrency = offerCurrency === itemCurrency;
  const activeRates = getActiveFxRates();
  const comparableCurrency =
    sameCurrency || (offerCurrency in activeRates && itemCurrency in activeRates);
  if (!comparableCurrency) return null;

  const candPrice = Math.round(candidate.priceMinor);
  const candInItemCurrency = sameCurrency ? candPrice : convertMinor(candPrice, offerCurrency, itemCurrency);
  if (candInItemCurrency >= item.priceMinor) return null;
  if (candInItemCurrency / item.priceMinor < 0.35) return null;

  const merchant = candidate.merchant?.trim() || domainToDisplayName(candidate.origin);
  const candidateSize = candidate.unitSize ?? parseUnitSize(candidate.title);
  const fetchedAt = candidate.fetchedAt ?? Date.now();

  // 1. Exact normalized GTIN barcode match across stores
  const itemGtin = normalizeGtin(item.gtin);
  const candGtin = normalizeGtin(candidate.gtin);
  if (itemGtin && candGtin && itemGtin === candGtin) {
    if (item.unitSize && candidateSize && !sizesMatch(item.unitSize, candidateSize)) {
      return null;
    }
    const itemInOfferCurrency = sameCurrency ? item.priceMinor : convertMinor(item.priceMinor, itemCurrency, offerCurrency);
    const savingsMinor = itemInOfferCurrency - candPrice;
    if (savingsMinor <= 0) return null;
    return {
      merchant,
      title: candidate.title,
      url: safeUrl,
      priceMinor: candPrice,
      currency: offerCurrency,
      matchStatus: 'exact_match',
      unitSize: candidateSize,
      unitPriceMinor: computeUnitPriceMinor(candPrice, candidateSize),
      savingsMinor,
      source,
      fetchedAt,
    };
  }

  // 2. Verified brand + title + unitSize match
  // If the item had no extracted brand but the candidate does, verify the brand appears in the item's title/origin
  if (!item.brand && candidate.brand) {
    const candBrand = wordsOf(candidate.brand);
    if (
      candBrand.trim() &&
      !wordsOf(item.title).includes(candBrand) &&
      !wordsOf(domainToDisplayName(item.origin)).includes(candBrand)
    ) {
      return null;
    }
  }

  const verified = verifyOfferMatch(item, {
    merchant,
    title: candidate.title,
    url: safeUrl,
    priceMinor: candPrice,
    currency: offerCurrency,
    brand: candidate.brand,
    unitSize: candidateSize,
    source,
    fetchedAt,
  });

  if (verified.matchStatus !== 'exact_match' || !verified.savingsMinor || verified.savingsMinor <= 0) {
    return null;
  }
  return verified;
}

/**
 * 100% local cross-store price matching across active (`in_bag` / `saved`) items from different stores.
 * Uses exact normalized GTIN matching or verified brand + title + unitSize matching to attach
 * strictly-cheaper `source: 'in_bag'` offers onto pricier items.
 */
export function findCrossStoreMatches(items: CartItemRecord[]): Record<string, AlternateOffer[]> {
  const active = items.filter(
    (i) => !i.deletedAt && (i.status === 'in_bag' || i.status === 'saved') && i.priceMinor > 0,
  );
  const matches: Record<string, AlternateOffer[]> = {};

  for (const item of active) {
    const byStore = new Map<string, AlternateOffer>();
    for (const other of active) {
      if (other.id === item.id) continue;
      const offer = buildVerifiedLocalOffer(
        item,
        {
          origin: other.origin,
          productUrl: other.productUrl,
          title: other.title,
          brand: other.brand,
          priceMinor: other.priceMinor,
          currency: other.currency,
          gtin: other.gtin,
          unitSize: other.unitSize,
          fetchedAt: other.updatedAt || Date.now(),
        },
        'in_bag',
      );
      if (!offer) continue;
      const storeKey = normalizedStoreHost(other.origin);
      const prev = byStore.get(storeKey);
      if (
        !prev ||
        convertMinor(offer.savingsMinor ?? 0, offer.currency, item.currency) >
          convertMinor(prev.savingsMinor ?? 0, prev.currency, item.currency)
      ) {
        byStore.set(storeKey, offer);
      }
    }
    if (byStore.size > 0) {
      matches[item.id] = Array.from(byStore.values()).sort(
        (a, b) =>
          convertMinor(b.savingsMinor ?? 0, b.currency, item.currency) -
          convertMinor(a.savingsMinor ?? 0, a.currency, item.currency),
      );
    }
  }

  return matches;
}

/**
 * Match a product page the shopper is currently viewing in their browser against items already
 * sitting in their bag/saved at OTHER stores, returning strictly-cheaper `source: 'observed'` offers.
 */
export function matchObservedProductToBag(
  observed: ObservedProductInput,
  bagItems: CartItemRecord[],
): Array<{ itemId: string; offer: AlternateOffer }> {
  const results: Array<{ itemId: string; offer: AlternateOffer }> = [];

  for (const item of bagItems) {
    const offer = buildVerifiedLocalOffer(item, observed, 'observed');
    if (offer) {
      results.push({ itemId: item.id, offer });
    }
  }

  return results.sort((a, b) => (b.offer.savingsMinor ?? 0) - (a.offer.savingsMinor ?? 0));
}
