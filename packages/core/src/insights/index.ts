import type {
  CartItemRecord,
  CategoryId,
  CurrencyCode,
  OverlapGroup,
} from '../schema.ts';
import { getItemLineTotalMinor, stableHash } from '../schema.ts';
import { minorMultiplier } from '../extractors/price.ts';
import { getBestVerifiedSaving } from '../priceMatch/index.ts';
import { t } from '../i18n.ts';

const STRIP_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'gclid',
  'fbclid',
  'msclkid',
  'ttclid',
  'epik',
  'affid',
  'irclickid',
  'ref',
  'ref_',
  'referrer',
  'keywords',
  'qid',
  'sr',
  'crid',
  'sp_csd',
  'mc_cid',
  'mc_eid',
  'igshid',
  'srsltid',
  'gad_source',
  'gbraid',
  'wbraid',
  'dclid',
  'yclid',
  '_ga',
  '_gl',
  // Shopify search / recommendation trackers
  '_pos',
  '_sid',
  '_ss',
  '_psq',
  '_fid',
  '_v',
  'pr_prod_strat',
  'pr_rec_id',
  'pr_rec_pid',
  'pr_ref_pid',
  'pr_seq',
]);

const STRIP_PARAM_PREFIXES = ['utm_', 'pd_rd_', 'pf_rd_'];

export function canonicalizeProductUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    u.hash = '';
    for (const key of Array.from(u.searchParams.keys())) {
      const lower = key.toLowerCase();
      if (STRIP_PARAMS.has(lower) || STRIP_PARAM_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
        u.searchParams.delete(key);
      }
    }
    u.searchParams.sort();
    const cleanPath = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.origin}${cleanPath}${u.search ? `?${u.searchParams.toString()}` : ''}`;
  } catch {
    return rawUrl.trim();
  }
}

/** Query params that identify WHICH product a page shows ("product.php?id=42"), unlike size or tracking params. */
const IDENTITY_PARAMS = new Set([
  'id', 'p', 'pid', 'product', 'product_id', 'productid', 'prod_id', 'prodid', 'item', 'itemid', 'item_id', 'goods_id', 'style', 'styleid', 'article',
]);

const LISTING_SEGMENT_RE =
  /^(?:|home|index(?:\.\w+)?|collections?|categor(?:y|ies)|catalog(?:ue)?|search|shop|store|sale|new|new-in|new-arrivals|all|products?|men|women|kids|cart|bag|basket|wishlist|checkout)$/i;

/** Identity-relevant query params of a URL, e.g. "id=42". Empty for ordinary path-based product pages. */
function identityQuery(u: URL): string {
  return Array.from(u.searchParams.entries())
    .filter(([k, v]) => IDENTITY_PARAMS.has(k.toLowerCase()) && v.trim())
    .map(([k, v]) => `${k.toLowerCase()}=${v.trim().toLowerCase()}`)
    .sort()
    .join('&');
}

/**
 * True when the URL cannot tell products apart: a listing, home or cart page, or the placeholder used for
 * items added by hand without a link. Two items sharing such a URL are NOT the same product.
 */
export function isListingLikeUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (/(?:^|\.)onebag\.local$/i.test(u.hostname)) return true;
    if (identityQuery(u) || /^#!?\//.test(u.hash)) return false;
    const segs = u.pathname.split('/').filter(Boolean);
    const last = segs[segs.length - 1] ?? '';
    const parent = segs[segs.length - 2] ?? '';
    if (LISTING_SEGMENT_RE.test(last)) return true;
    if (segs.slice(0, -1).some((seg) => /^(?:products?|p|dp|pd|item)$/i.test(seg))) return false;
    if (/^[a-z]{2}(?:[-_][a-z]{2})?$/i.test(last)) return true; // bare locale root such as /en-in
    return /^(?:collections?|categor(?:y|ies)|search)$/i.test(parent);
  } catch {
    return true;
  }
}

function normalizeTitleKey(title: string): string {
  return splitVariantTitleSuffix(title).baseTitle.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Group key ignoring size/variant/color query params so multiple sizes merge into ONE card.
 * Pass the title too: it separates different products captured from the same listing page.
 */
export function buildProductGroupKey(origin: string, productUrl: string, title?: string | null): string {
  const titlePart = title && isListingLikeUrl(productUrl) ? `|t:${normalizeTitleKey(title)}` : '';
  try {
    const u = new URL(productUrl);
    // "/collections/sale/products/tee" and "/products/tee" are the same product
    const cleanPath =
      u.pathname
        .replace(/\/collections\/[^/]+\/products\//i, '/products/')
        // Marketplace links put the product's name or a tracking part around its code
        .replace(/^.*\/(?:dp|gp\/product|gp\/aw\/d)\/([a-z0-9]{10})(?:\/.*)?$/i, '/dp/$1')
        .replace(/\/+$/, '') || '/';
    const query = identityQuery(u);
    const hashRoute = /^#!?\//.test(u.hash) ? u.hash.split('?')[0]!.toLowerCase() : '';
    return stableHash(
      `${origin.toLowerCase()}|${u.origin.toLowerCase()}${cleanPath.toLowerCase()}${query ? `?${query}` : ''}${hashRoute}${titlePart}`,
    );
  } catch {
    return stableHash(`${origin.toLowerCase()}|${productUrl.trim().toLowerCase()}${titlePart}`);
  }
}

/** The store's own product number in a product link: marketplaces write one product's address in many ways. */
function productNumber(rawUrl: string): string | null {
  try {
    const path = new URL(rawUrl).pathname;
    const code = path.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([a-z0-9]{10})(?:\/|$)/i)?.[1];
    if (code) return code.toUpperCase();
    const numbers = path.match(/(?<!\d)\d{6,}(?!\d)/g);
    return numbers?.[numbers.length - 1] ?? null;
  } catch {
    return null;
  }
}

export function sharesProductNumber(urlA: string, urlB: string): boolean {
  const a = productNumber(urlA);
  return a !== null && a === productNumber(urlB);
}

/** Strip trailing Shopify/D2C variant suffix from title (e.g. "Hoodie - UK 6" -> { baseTitle: "Hoodie", extractedVariant: "UK 6" }). */
export function splitVariantTitleSuffix(
  rawTitle: string,
  knownVariant?: string | null,
): { baseTitle: string; extractedVariant: string | null } {
  const title = rawTitle.trim();
  if (!title) return { baseTitle: '', extractedVariant: knownVariant ?? null };

  if (knownVariant && knownVariant.trim()) {
    const vClean = knownVariant.trim();
    const vShort = vClean.replace(/^(?:size|colour|color|shade)\s+/i, '').trim();
    for (const candidate of [vClean, vShort]) {
      if (!candidate) continue;
      const esc = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const stripped = title.replace(new RegExp(`\\s[-–—/:]\\s*${esc}$`, 'i'), '').trim();
      if (stripped.length >= 3 && stripped !== title) {
        return { baseTitle: stripped, extractedVariant: vClean };
      }
    }
  }

  // Match trailing size tokens like "- S", "- M", "- UK 6", "- XXXS", "- S / Black", "- 30 ml"
  const m = title.match(/^(.{4,}?)\s+[-–—]\s+((?:(?:size|uk|us|eu)\s+)?(?:xxxs|xxs|xs|s|m|l|xl|xxl|xxxl|\d+(?:\.\d+)?(?:\s*(?:ml|g|gm|oz))?)(?:\s*\/\s*[a-z0-9\s]+)?)$/i);
  if (m) {
    return { baseTitle: m[1]!.trim(), extractedVariant: knownVariant?.trim() || m[2]!.trim() };
  }

  return { baseTitle: title, extractedVariant: knownVariant?.trim() || null };
}

export function buildItemFingerprint(origin: string, productUrl: string, variantLabel?: string | null, sku?: string | null): string {
  const canonical = canonicalizeProductUrl(productUrl);
  const key = `${origin.toLowerCase()}|${sku?.toLowerCase().trim() || canonical.toLowerCase()}|${(variantLabel ?? '').toLowerCase().replace(/\s+/g, ' ').trim()}`;
  return stableHash(key);
}

/** Static offline fallback FX rates relative to 1 USD (updated manually when online if desired). */
export const DEFAULT_FX_RATES_PER_USD: Record<CurrencyCode, number> & Record<string, number> = {
  USD: 1,
  INR: 84.5,
  EUR: 0.92,
  GBP: 0.79,
  AED: 3.67,
  JPY: 154,
  // Store currencies that can't be picked for display but still have to add up in the totals
  CAD: 1.38,
  AUD: 1.52,
  NZD: 1.68,
  SGD: 1.33,
  HKD: 7.8,
  CHF: 0.87,
  KRW: 1370,
  PLN: 3.95,
  SEK: 10.4,
  NOK: 10.8,
  DKK: 6.87,
  SAR: 3.75,
  QAR: 3.64,
  KWD: 0.307,
  BHD: 0.376,
  OMR: 0.385,
  JOD: 0.709,
  TND: 3.12,
  IDR: 15800,
  VND: 25300,
  BRL: 5.75,
  TRY: 34.5,
  ARS: 990,
  CLP: 950,
  COP: 4350,
};

export function convertMinor(
  amountMinor: number,
  fromCurrency: string,
  toCurrency: string,
  rates: Record<string, number> = DEFAULT_FX_RATES_PER_USD,
): number {
  const from = fromCurrency.toUpperCase();
  const to = toCurrency.toUpperCase();
  if (from === to) return amountMinor;
  const fromRate = rates[from];
  const toRate = rates[to];
  if (!fromRate || !toRate) return amountMinor;
  const fromMajor = amountMinor / minorMultiplier(from);
  const usd = fromMajor / fromRate;
  const toMajor = usd * toRate;
  return Math.round(toMajor * minorMultiplier(to));
}

const COLOR_FAMILIES: Record<string, string> = {
  'washed black': 'black',
  'matte black': 'black',
  charcoal: 'black',
  onyx: 'black',
  jet: 'black',
  black: 'black',
  'off-white': 'ivory',
  'off white': 'ivory',
  ivory: 'ivory',
  cream: 'ivory',
  ecru: 'ivory',
  navy: 'navy',
  cobalt: 'navy',
  indigo: 'navy',
};

function normalizeColorFamily(color: string | undefined): string | undefined {
  if (!color) return undefined;
  const clean = color.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!clean) return undefined;
  return COLOR_FAMILIES[clean] ?? clean;
}

export function detectOverlaps(
  items: CartItemRecord[],
  displayCurrency: CurrencyCode,
  rates: Record<string, number> = DEFAULT_FX_RATES_PER_USD,
): OverlapGroup[] {
  const active = items.filter((i) => i.status === 'in_bag' && !i.deletedAt);
  const buckets = new Map<string, { label: string; category: CategoryId; items: CartItemRecord[] }>();
  const coloredKeysByType = new Map<string, string[]>();
  const uncoloredByType = new Map<string, { itemType: string; category: CategoryId; items: CartItemRecord[] }>();
  const subOnly: CartItemRecord[] = [];

  for (const item of active) {
    const itemType = item.attributes.itemType?.trim().toLowerCase();
    const color = normalizeColorFamily(item.attributes.color);
    // 1. Clothes / Footwear color + type overlap (e.g., "Black Hoodies")
    if (itemType && color) {
      const key = `attr:${color}:${itemType}`;
      const label = `${titleCase(color)} ${pluralize(itemType)}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { label, category: item.category, items: [] };
        buckets.set(key, bucket);
        const typeKey = `${item.category}:${itemType}`;
        const list = coloredKeysByType.get(typeKey) ?? [];
        list.push(key);
        coloredKeysByType.set(typeKey, list);
      }
      bucket.items.push(item);
    } else if (itemType) {
      const typeKey = `${item.category}:${itemType}`;
      const entry = uncoloredByType.get(typeKey) ?? { itemType, category: item.category, items: [] };
      entry.items.push(item);
      uncoloredByType.set(typeKey, entry);
    } else if (item.subCategory) {
      subOnly.push(item);
    }
  }

  // 2. Fold uncolored items of the same itemType into a colored group or their own type group
  for (const [typeKey, entry] of uncoloredByType) {
    const coloredKeys = coloredKeysByType.get(typeKey) ?? [];
    if (coloredKeys.length === 1) {
      buckets.get(coloredKeys[0]!)!.items.push(...entry.items);
    } else if (coloredKeys.length > 1 && entry.items.length === 1) {
      const existingOverlaps = coloredKeys
        .map((k) => buckets.get(k)!)
        .filter((b) => b.items.length >= 2)
        .sort((a, b) => b.items.length - a.items.length);
      if (existingOverlaps.length > 0) {
        existingOverlaps[0]!.items.push(...entry.items);
      } else {
        buckets.set(`type:${typeKey}`, {
          label: pluralize(entry.itemType),
          category: entry.category,
          items: [...entry.items],
        });
      }
    } else {
      buckets.set(`type:${typeKey}`, {
        label: pluralize(entry.itemType),
        category: entry.category,
        items: [...entry.items],
      });
    }
  }

  // 3. Fallback: same subCategory across >= 2 items (merging with uncolored type group if same name)
  for (const item of subOnly) {
    const subNorm = item.subCategory!.trim().toLowerCase();
    const matchingTypeKey = `type:${item.category}:${subNorm}`;
    if (buckets.has(matchingTypeKey)) {
      buckets.get(matchingTypeKey)!.items.push(item);
    } else {
      const key = `sub:${item.category}:${subNorm}`;
      const label = pluralize(item.subCategory!);
      const list = buckets.get(key) ?? { label, category: item.category, items: [] };
      list.items.push(item);
      buckets.set(key, list);
    }
  }

  const groups: OverlapGroup[] = [];
  for (const [key, bucket] of buckets) {
    if (bucket.items.length < 2) continue;
    const totalMinor = bucket.items.reduce(
      (sum, item) => sum + convertMinor(getItemLineTotalMinor(item), item.currency, displayCurrency, rates),
      0,
    );
    groups.push({
      key,
      label: bucket.label,
      category: bucket.category,
      itemIds: bucket.items.map((i) => i.id),
      totalMinor,
      currency: displayCurrency,
    });
  }
  return groups.sort((a, b) => b.totalMinor - a.totalMinor);
}

export interface RecentPurchaseOverlap {
  bagItemId: string;
  purchasedItemId: string;
  purchasedTitle: string;
  label: string;
  daysAgo: number;
  boughtAt: number;
  message: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Calmly flag items in the bag that closely resemble something the shopper already bought recently
 * (same category & `itemType`, and compatible color family within `withinDays`).
 */
export function detectRecentPurchaseOverlaps(
  bagItems: CartItemRecord[],
  purchasedItems: CartItemRecord[],
  withinDays = 45,
  now = Date.now(),
): RecentPurchaseOverlap[] {
  const activeBag = bagItems.filter((i) => i.status === 'in_bag' && !i.deletedAt);
  const recentPurchased = purchasedItems
    .filter((i) => i.status === 'purchased' && !i.deletedAt)
    .map((item) => {
      const boughtAt = item.boughtAt ?? item.updatedAt;
      return { item, boughtAt };
    })
    .filter(({ boughtAt }) => Number.isFinite(boughtAt) && boughtAt > 0 && boughtAt <= now + DAY_MS)
    .map(({ item, boughtAt }) => ({
      item,
      boughtAt,
      daysAgo: Math.max(0, Math.round((now - boughtAt) / DAY_MS)),
    }))
    .filter(({ daysAgo }) => daysAgo <= withinDays)
    .sort((a, b) => a.daysAgo - b.daysAgo);

  if (activeBag.length === 0 || recentPurchased.length === 0) return [];

  const overlaps: RecentPurchaseOverlap[] = [];
  for (const bagItem of activeBag) {
    const bagType = bagItem.attributes.itemType?.trim().toLowerCase();
    if (!bagType) continue;
    const bagColor = normalizeColorFamily(bagItem.attributes.color);

    const match = recentPurchased.find(({ item: bought }) => {
      if (bought.id === bagItem.id) return false;
      if (bought.category !== bagItem.category) return false;
      const boughtType = bought.attributes.itemType?.trim().toLowerCase();
      if (!boughtType || boughtType !== bagType) return false;
      const boughtColor = normalizeColorFamily(bought.attributes.color);
      if (bagColor && boughtColor && bagColor !== boughtColor) return false;
      return true;
    });

    if (!match) continue;
    const matchColor = normalizeColorFamily(match.item.attributes.color) ?? bagColor;
    const label = matchColor ? `${titleCase(matchColor)} ${titleCase(bagType)}` : titleCase(bagType);
    const message =
      match.daysAgo === 0
        ? `Bought similar ${label} today`
        : `Bought similar ${label} ${match.daysAgo} ${match.daysAgo === 1 ? 'day' : 'days'} ago`;

    overlaps.push({
      bagItemId: bagItem.id,
      purchasedItemId: match.item.id,
      purchasedTitle: match.item.title,
      label,
      daysAgo: match.daysAgo,
      boughtAt: match.boughtAt,
      message,
    });
  }

  return overlaps.sort((a, b) => a.daysAgo - b.daysAgo);
}

export function computeCostPerWear(priceMinor: number, wears: number): number {
  const safeWears = Number.isFinite(wears) ? Math.max(1, Math.round(wears)) : 1;
  return Math.round(priceMinor / safeWears);
}

export interface TrimSuggestion {
  kind: 'switch-store' | 'drop-duplicate' | 'drop-highest';
  itemId: string;
  title: string;
  savingsMinor: number;
  note: string;
}

export function computeBudgetTrimPlan(
  items: CartItemRecord[],
  budgetMinor: number | null,
  displayCurrency: CurrencyCode,
  spentThisMonthMinor = 0,
  rates: Record<string, number> = DEFAULT_FX_RATES_PER_USD,
): { overByMinor: number; suggestions: TrimSuggestion[]; projectedTotalMinor: number } {
  const active = items.filter((i) => i.status === 'in_bag' && !i.deletedAt);
  const bagTotal = active.reduce(
    (sum, i) => sum + convertMinor(getItemLineTotalMinor(i), i.currency, displayCurrency, rates),
    0,
  );
  const safeSpent = Number.isFinite(spentThisMonthMinor) && spentThisMonthMinor > 0 ? Math.round(spentThisMonthMinor) : 0;
  const combinedTotal = bagTotal + safeSpent;

  if (!budgetMinor || budgetMinor <= 0 || active.length === 0 || combinedTotal <= budgetMinor) {
    return { overByMinor: 0, suggestions: [], projectedTotalMinor: bagTotal };
  }

  let remaining = combinedTotal - budgetMinor;
  const suggestions: TrimSuggestion[] = [];
  const dropped = new Set<string>();

  // 1. Always take verified cheaper-store swaps first (zero lifestyle loss!)
  for (const item of active) {
    const best = getBestVerifiedSaving(item);
    if (!best || !best.savingsMinor) continue;
    const saved = convertMinor(best.savingsMinor * item.quantity, best.currency, displayCurrency, rates);
    if (saved > 0) {
      suggestions.push({
        kind: 'switch-store',
        itemId: item.id,
        title: item.title,
        savingsMinor: saved,
        note: t('Switch to {store} (exact match)', { store: best.merchant }),
      });
      remaining -= saved;
    }
  }

  // 2. Suggest dropping higher-priced items inside duplicate overlaps (sorted by full line total)
  if (remaining > 0) {
    const overlaps = detectOverlaps(active, displayCurrency, rates);
    for (const group of overlaps) {
      if (remaining <= 0) break;
      const members = group.itemIds
        .map((id) => active.find((i) => i.id === id))
        .filter((x): x is CartItemRecord => Boolean(x))
        .sort(
          (a, b) =>
            convertMinor(getItemLineTotalMinor(b), b.currency, displayCurrency, rates) -
            convertMinor(getItemLineTotalMinor(a), a.currency, displayCurrency, rates),
        );
      for (const candidate of members.slice(0, members.length - 1)) {
        if (remaining <= 0 || dropped.has(candidate.id)) continue;
        // Avoid double-counting if this item already had a switch-store saving applied
        const prevSwitchIdx = suggestions.findIndex((s) => s.kind === 'switch-store' && s.itemId === candidate.id);
        let switchCredit = 0;
        if (prevSwitchIdx >= 0) {
          switchCredit = suggestions[prevSwitchIdx]!.savingsMinor;
          suggestions.splice(prevSwitchIdx, 1);
          remaining += switchCredit;
        }
        const val = convertMinor(getItemLineTotalMinor(candidate), candidate.currency, displayCurrency, rates);
        dropped.add(candidate.id);
        suggestions.push({
          kind: 'drop-duplicate',
          itemId: candidate.id,
          title: candidate.title,
          savingsMinor: val,
          note: t('Duplicate in {label}', { label: group.label }),
        });
        remaining -= val;
      }
    }
  }

  // 3. Final fallback: suggest saving highest non-dropped item for later
  if (remaining > 0) {
    const byPrice = [...active]
      .filter((i) => !dropped.has(i.id))
      .sort(
        (a, b) =>
          convertMinor(getItemLineTotalMinor(b), b.currency, displayCurrency, rates) -
          convertMinor(getItemLineTotalMinor(a), a.currency, displayCurrency, rates),
      );
    for (const item of byPrice) {
      if (remaining <= 0) break;
      const prevSwitchIdx = suggestions.findIndex((s) => s.kind === 'switch-store' && s.itemId === item.id);
      if (prevSwitchIdx >= 0) {
        remaining += suggestions[prevSwitchIdx]!.savingsMinor;
        suggestions.splice(prevSwitchIdx, 1);
      }
      const val = convertMinor(getItemLineTotalMinor(item), item.currency, displayCurrency, rates);
      suggestions.push({
        kind: 'drop-highest',
        itemId: item.id,
        title: item.title,
        savingsMinor: val,
        note: t('Move to Saved for later'),
      });
      remaining -= val;
    }
  }

  const totalSaved = suggestions.reduce((s, x) => s + x.savingsMinor, 0);
  return {
    overByMinor: combinedTotal - budgetMinor,
    suggestions,
    projectedTotalMinor: Math.max(0, bagTotal - totalSaved),
  };
}

function titleCase(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

function pluralize(word: string): string {
  const clean = word.trim();
  if (!clean) return '';
  if (/scarf$/i.test(clean)) return titleCase(`${clean.slice(0, -1)}ves`);
  if (/(?:ss|ch|sh|x|z)$/i.test(clean)) return titleCase(`${clean}es`);
  if (/s$/i.test(clean)) return titleCase(clean);
  if (/[^aeiou]y$/i.test(clean)) return titleCase(`${clean.slice(0, -1)}ies`);
  return titleCase(`${clean}s`);
}

