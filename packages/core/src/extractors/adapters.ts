import { decodeHtmlEntities, type ExtractedProductCandidate, type PlatformKind } from '../schema.ts';
import { inferCurrencyFromOrigin, minorMultiplier, parsePrice, shopifyAmountToMinor, ZERO_DECIMAL_CURRENCIES } from './price.ts';
import { resolveUrl } from './logo.ts';
import { findCartInJson, isRefusal } from './cartJson.ts';
import { isAddRequest } from './cartUrls.ts';

export interface NetworkCartEvent {
  url: string;
  method: string;
  status: number;
  responseJson: unknown;
  requestBody?: unknown;
  origin: string;
  pageUrl: string;
  /** Currency the storefront says is active; Shopify's /cart/add.js omits it. */
  activeCurrency?: string | null;
  /** Currency of the prices shown on the page, for stores whose answers only have bare numbers. */
  pageCurrency?: string | null;
  /** Names of the GraphQL operation, when the store talks GraphQL: every request then has the same address. */
  operation?: string | null;
}

export type CartSyncAction =
  | {
      kind: 'snapshot';
      platform: PlatformKind;
      items: ExtractedProductCandidate[];
      totalCount: number;
      /** True when the list may leave things out: it can update what it names, but proves nothing about the rest. */
      partial?: boolean;
    }
  | { kind: 'remove'; sku?: string | null; title?: string | null; productUrl?: string | null; variantLabel?: string | null; removeAll?: boolean }
  | { kind: 'qty'; sku?: string | null; title?: string | null; productUrl?: string | null; variantLabel?: string | null; quantity: number }
  | { kind: 'none' };

export function detectPlatformFromUrl(url: string): PlatformKind | null {
  // Specific platforms first: their cart URLs all contain "/cart/" too
  if (/wc-ajax=(?:add_to_cart|remove_from_cart)|\/wc\/store(?:\/v1)?\/(?:cart|batch)/i.test(url)) return 'woocommerce';
  if (/\/remote\/v1\/cart\/|\/api\/storefront\/carts/i.test(url)) return 'bigcommerce';
  if (/checkout\/(?:cart|sidebar)\/(?:add|delete|update|remove)|\/customer\/section\/load|\/V1\/(guest-)?carts\/.*\/items/i.test(url)) return 'magento';
  if (/Cart-(?:AddProduct|RemoveProductLineItem|UpdateQuantity)|\/b2c-carts\/.*\/items/i.test(url)) return 'sfcc';
  if (/\/cart(?:\/(?:add|change|update|clear))?\.(?:js|json)(?:\?|$)/i.test(url)) return 'shopify';
  return null;
}

const SHOPIFY_CART_KEYS = ['token', 'original_total_price', 'total_price', 'items_subtotal_price', 'requires_shipping'];
const SHOPIFY_LINE_KEYS = [
  'variant_id',
  'product_title',
  'final_price',
  'final_line_price',
  'featured_image',
  'handle',
  'requires_shipping',
];

function isShopifyCartPayload(data: Record<string, unknown>): boolean {
  if (SHOPIFY_CART_KEYS.some((k) => k in data)) return true;
  const rows = objects(data.items);
  if (rows.length > 0) {
    return rows.some((r) => SHOPIFY_LINE_KEYS.some((k) => k in r));
  }
  return typeof data.currency === 'string' && typeof data.item_count === 'number';
}

/** One Shopify line item (from /cart.js, /cart/change.js or /cart/add.js). */
function parseShopifyLine(
  r: Record<string, unknown>,
  ctx: { origin: string; pageUrl: string; currency: string | null; confidence: number },
): ExtractedProductCandidate | null {
  const title = typeof r.product_title === 'string' ? r.product_title : typeof r.title === 'string' ? r.title : null;
  const cents = typeof r.final_price === 'number' ? r.final_price : typeof r.price === 'number' ? r.price : null;
  if (!title && cents === null) return null;
  const featured = r.featured_image && typeof r.featured_image === 'object' ? (r.featured_image as Record<string, unknown>).url : null;
  const rawImg = typeof r.image === 'string' ? r.image : typeof featured === 'string' ? featured : null;
  const qty = typeof r.quantity === 'number' && Number.isFinite(r.quantity) ? Math.max(0, Math.round(r.quantity)) : 1;
  return {
    origin: ctx.origin,
    productUrl: resolveUrl(typeof r.url === 'string' ? r.url : ctx.pageUrl, ctx.origin) ?? ctx.pageUrl,
    title,
    brand: typeof r.vendor === 'string' ? r.vendor : null,
    imageUrl: rawImg && !/no[-_]?image/i.test(rawImg) ? resolveUrl(rawImg, ctx.origin) : null,
    // Products without choices are called "Default Title", or repeat their own name
    variantLabel: typeof r.variant_title === 'string' && r.variant_title !== 'Default Title' && r.variant_title !== title ? r.variant_title : null,
    priceMinor: cents !== null && cents > 0 ? shopifyAmountToMinor(cents, ctx.currency) : null,
    priceInHundredths: cents !== null && cents > 0 && ctx.currency === null ? true : undefined,
    currency: ctx.currency,
    quantity: qty,
    // Shopify answers an add with the line's new total, not with the amount just added
    quantityIsTotal: true,
    sku: typeof r.sku === 'string' && r.sku.trim() ? r.sku.trim() : r.variant_id ? String(r.variant_id) : null,
    schemaCategory: typeof r.product_type === 'string' ? r.product_type : null,
    source: 'network',
    confidence: ctx.confidence,
  };
}

/** One WooCommerce Store API cart line. */
function parseWooLine(
  r: Record<string, unknown>,
  ctx: { origin: string; pageUrl: string; fallbackCurrency: string; confidence: number },
): ExtractedProductCandidate | null {
  const name = typeof r.name === 'string' ? r.name : null;
  if (!name) return null;
  const prices = r.prices && typeof r.prices === 'object' ? (r.prices as Record<string, unknown>) : null;
  const minorUnit = typeof prices?.currency_minor_unit === 'number' ? prices.currency_minor_unit : 2;
  const currency = typeof prices?.currency_code === 'string' ? prices.currency_code : ctx.fallbackCurrency;
  const numeric = typeof prices?.price === 'string' || typeof prices?.price === 'number' ? Number(prices.price) : Number.NaN;
  // Woo stores can be set to 0 decimals in any currency, so go through the major amount
  const priceMinor =
    Number.isFinite(numeric) && numeric > 0 ? Math.round((numeric / 10 ** minorUnit) * minorMultiplier(currency)) : null;
  const firstImage = Array.isArray(r.images) && r.images[0] && typeof r.images[0] === 'object' ? (r.images[0] as Record<string, unknown>).src : null;
  const variation = (Array.isArray(r.variation) ? r.variation : [])
    .map((v) => (v && typeof v === 'object' ? (v as Record<string, unknown>).value : null))
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  return {
    origin: ctx.origin,
    productUrl: typeof r.permalink === 'string' ? r.permalink : ctx.pageUrl,
    title: decodeHtmlEntities(name),
    imageUrl: typeof firstImage === 'string' ? resolveUrl(firstImage, ctx.origin) : null,
    variantLabel: variation.length > 0 ? variation.join(' / ') : null,
    priceMinor,
    currency,
    quantity: typeof r.quantity === 'number' && Number.isFinite(r.quantity) ? Math.max(0, Math.round(r.quantity)) : 1,
    quantityIsTotal: true,
    sku: typeof r.sku === 'string' && r.sku.trim() ? r.sku.trim() : r.id ? String(r.id) : null,
    source: 'network',
    confidence: ctx.confidence,
  };
}

function objects(list: unknown): Record<string, unknown>[] {
  return Array.isArray(list) ? list.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object') : [];
}

const countUnits = (items: ExtractedProductCandidate[]): number => items.reduce((sum, i) => sum + (i.quantity ?? 1), 0);

/** The cart in a WooCommerce answer. Its cart blocks send changes in batches, answered one by one: the last is current. */
function wooCartOf(data: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!data) return null;
  if (Array.isArray(data.items)) return data;
  const bodies = objects(data.responses).flatMap((r) => (r.body && typeof r.body === 'object' && Array.isArray((r.body as Record<string, unknown>).items) ? [r.body as Record<string, unknown>] : []));
  return bodies[bodies.length - 1] ?? null;
}

/** Parse authoritative full-cart snapshots, removals, clear-cart, and qty updates from intercepted network events. */
export function parseCartSyncEvent(event: NetworkCartEvent): CartSyncAction {
  const { url, method, origin, pageUrl, responseJson, requestBody } = event;
  const upperMethod = (method || 'GET').toUpperCase();
  const data = responseJson && typeof responseJson === 'object' ? (responseJson as Record<string, unknown>) : null;
  const req = requestBody && typeof requestBody === 'object' ? (requestBody as Record<string, unknown>) : null;
  const fallbackCurrency = currencyCode(event.pageCurrency) ?? inferCurrencyFromOrigin(origin);

  // 1. Shopify full-cart endpoints: /cart.js, /cart/change.js, /cart/update.js, /cart/clear.js
  if (/\/cart(?:\/(change|update|clear))?(\.js|\.json)?(\?|$)/i.test(url) && !/\/cart\/add/i.test(url)) {
    const isShopifyExt = /\/cart(?:\/(change|update|clear))?\.(?:js|json)(?:\?|$)/i.test(url);
    if (/\/cart\/clear/i.test(url) && (isShopifyExt || (data && isShopifyCartPayload(data)))) {
      return { kind: 'snapshot', platform: 'shopify', items: [], totalCount: 0 };
    }
    if (data && Array.isArray(data.items) && typeof data.item_count === 'number' && isShopifyCartPayload(data)) {
      const currency = currencyCode(data.currency) ?? currencyCode(event.activeCurrency);
      const items = objects(data.items)
        .map((r) => parseShopifyLine(r, { origin, pageUrl, currency, confidence: 0.98 }))
        .filter((x): x is ExtractedProductCandidate => x !== null && x.quantity !== 0);
      return { kind: 'snapshot', platform: 'shopify', items, totalCount: Math.max(0, Math.round(data.item_count)) };
    }
    // Shopify /cart/change.js fallback from sanitized requestBody if response shape omits items[]
    if (req && (req.quantity === 0 || req.quantity === '0')) {
      const sku = readFirstString(req, ['sku', 'variant_id', 'id', 'key']);
      if (sku) return { kind: 'remove', sku };
    }
  }

  // 2. WooCommerce Store API authoritative cart snapshot
  if (/\/wc\/store(?:\/v1)?\/(?:cart|batch)/i.test(url) && !/add-item/i.test(url)) {
    const woo = wooCartOf(data);
    if (woo) {
      const items = objects(woo.items)
        .map((r) => parseWooLine(r, { origin, pageUrl, fallbackCurrency, confidence: 0.96 }))
        .filter((x): x is ExtractedProductCandidate => x !== null && x.quantity !== 0);
      const totalCount =
        typeof woo.items_count === 'number'
          ? Math.max(0, Math.round(woo.items_count))
          : items.reduce((s, i) => s + (i.quantity ?? 1), 0);
      return { kind: 'snapshot', platform: 'woocommerce', items, totalCount };
    }
  }

  // 3. BigCommerce lists its carts without a total, but always in full
  if (/\/api\/storefront\/carts/i.test(url) && Array.isArray(responseJson)) {
    const cart = objects(responseJson)[0];
    const lineItems = cart?.lineItems && typeof cart.lineItems === 'object' ? (cart.lineItems as Record<string, unknown>) : {};
    const code = currencyCode((cart?.currency as Record<string, unknown> | undefined)?.code) ?? fallbackCurrency;
    const rows = ['physicalItems', 'digitalItems', 'customItems'].flatMap((k) => objects(lineItems[k])).map((r) => ({ ...r, parentId: undefined }));
    const items = findCartInJson({ items: rows }, { origin, fallbackCurrency: code })?.lines ?? [];
    if (items.length === rows.length) return { kind: 'snapshot', platform: 'bigcommerce', items, totalCount: countUnits(items) };
  }

  // 4. Any other store whose answer contains the cart
  if (data && !isRefusal(data) && !/\/cart\/(?:add|clear)(?:\.js|\.json)/i.test(url) && !/\/wc\/store/i.test(url)) {
    const cart = findCartInJson(data, { origin, pageCurrency: currencyCode(event.activeCurrency) ?? currencyCode(event.pageCurrency), fallbackCurrency });
    if (cart && (cart.complete || cart.lines.length > 0)) {
      const adding = upperMethod !== 'GET' && isAddRequest(url, upperMethod, event.operation);
      // An add is often answered with just the new line and its own quantity: only a list with a matching total is the cart
      if (cart.complete || !adding) {
        return {
          kind: 'snapshot',
          platform: detectPlatformFromUrl(url) ?? 'custom',
          items: cart.lines,
          totalCount: countUnits(cart.lines),
          partial: !cart.complete,
        };
      }
    }
  }

  // 5. Explicit clear-cart endpoints
  if (/\/(?:cart|bag|basket)\/clear\b/i.test(url)) {
    return { kind: 'remove', removeAll: true };
  }

  // 6. Generic DELETE or remove-from-cart endpoints using sanitized requestBody / URL hints
  const isRemoveUrl =
    upperMethod === 'DELETE' ||
    /(?:remove[-_]?from[-_]?(?:cart|bag|basket)|\/(?:remove|delete)[-_]?(?:item|line)?\b|Cart-RemoveProductLineItem|wc-ajax=remove_from_cart)/i.test(url);
  if (isRemoveUrl) {
    const idFromUrl = url.match(/\/(?:items|lines)\/([^/?#]+)$/i)?.[1] ?? null;
    const sku = readFirstString(req ?? {}, ['sku', 'variant_id', 'variantId', 'product_id', 'productId', 'id', 'key']) ?? idFromUrl;
    const title = readFirstString(req ?? {}, ['title', 'product_title', 'productName', 'name']);
    const productUrl = readFirstString(req ?? {}, ['url', 'productUrl', 'permalink']);
    const variantLabel = readFirstString(req ?? {}, ['variant', 'variantLabel', 'size', 'color']);
    if (sku || title || productUrl) {
      return { kind: 'remove', sku, title, productUrl: productUrl ? resolveUrl(productUrl, origin) : null, variantLabel };
    }
  }

  // 7. Generic quantity update (PATCH/PUT or /update endpoint with explicit quantity)
  if ((upperMethod === 'PATCH' || upperMethod === 'PUT' || /\/(?:update|change|UpdateQuantity)/i.test(url)) && req) {
    const rawQty = req.quantity ?? req.qty;
    const parsedQty = typeof rawQty === 'number' ? rawQty : typeof rawQty === 'string' && rawQty.trim() !== '' ? Number(rawQty) : Number.NaN;
    if (Number.isFinite(parsedQty) && parsedQty >= 0 && parsedQty <= 99) {
      const sku = readFirstString(req, ['sku', 'variant_id', 'variantId', 'product_id', 'productId', 'id', 'key']);
      const title = readFirstString(req, ['title', 'product_title', 'productName', 'name']);
      const productUrl = readFirstString(req, ['url', 'productUrl', 'permalink']);
      const variantLabel = readFirstString(req, ['variant', 'variantLabel', 'size', 'color']);
      if (sku || title || productUrl) {
        if (Math.round(parsedQty) === 0) {
          return { kind: 'remove', sku, title, productUrl: productUrl ? resolveUrl(productUrl, origin) : null, variantLabel };
        }
        return { kind: 'qty', sku, title, productUrl: productUrl ? resolveUrl(productUrl, origin) : null, variantLabel, quantity: Math.round(parsedQty) };
      }
    }
  }

  return { kind: 'none' };
}

/**
 * Normalize server AJAX responses from Shopify, WooCommerce, BigCommerce, Magento, SFCC, or generic SPAs.
 */
export function parseNetworkCartEvent(event: NetworkCartEvent): ExtractedProductCandidate[] {
  const { url, origin, pageUrl, responseJson } = event;
  const fallbackCurrency = currencyCode(event.pageCurrency) ?? inferCurrencyFromOrigin(origin);
  if (!responseJson || typeof responseJson !== 'object') return [];
  const data = responseJson as Record<string, unknown>;
  if (isRefusal(data)) return [];

  // Shopify /cart/add.js (single item or { items: [...] }) — guard against non-Shopify major-unit APIs
  if (/\/cart\/add(\.js|\.json)?/i.test(url)) {
    const currency = currencyCode(data.currency) ?? currencyCode(event.activeCurrency);
    const parsed = (Array.isArray(data.items) ? objects(data.items) : [data])
      .filter((r) => SHOPIFY_LINE_KEYS.some((k) => k in r))
      // Currency stays null if neither source has it, so JSON-LD wins in mergeCandidates
      .map((r) => parseShopifyLine(r, { origin, pageUrl, currency, confidence: 0.96 }))
      .filter((x): x is ExtractedProductCandidate => x !== null)
      .map((x) => ({ ...x, quantity: x.quantity || 1 }));
    if (parsed.length > 0) return parsed;
  }

  // WooCommerce Store API (/wp-json/wc/store/v1/cart/items or add-item)
  if (/\/wc\/store(?:\/v1)?\/cart/i.test(url)) {
    // add-item answers with the WHOLE cart: pick the line that was added, or take every line's total quantity
    const lines = Array.isArray(data.items) ? objects(data.items) : [data];
    const addedId = (event.requestBody as Record<string, unknown> | null | undefined)?.id;
    const added = addedId !== undefined ? lines.filter((r) => String(r.id) === String(addedId)) : [];
    const parsed = (added.length > 0 ? added : lines)
      .map((r) => parseWooLine(r, { origin, pageUrl, fallbackCurrency, confidence: 0.94 }))
      .filter((x): x is ExtractedProductCandidate => x !== null && x.quantity !== 0);
    if (parsed.length > 0) return parsed;
  }

  // Generic SPA / SFCC / BigCommerce / Magento heuristic extractor
  const candidateNode =
    (data.item && typeof data.item === 'object' ? data.item : null) ??
    (data.product && typeof data.product === 'object' ? data.product : null) ??
    (Array.isArray(data.items) && data.items[data.items.length - 1] && typeof data.items[data.items.length - 1] === 'object'
      ? data.items[data.items.length - 1]
      : null) ??
    data;

  if (candidateNode && typeof candidateNode === 'object') {
    const c = candidateNode as Record<string, unknown>;
    const title = readFirstString(c, ['product_title', 'productName', 'title', 'name']);
    const rawPrice = c.price ?? c.salePrice ?? c.sellingPrice ?? c.selling_price ?? c.discounted_price ?? c.offerPrice ?? c.unitPrice ?? c.amount;
    const explicitCurr = readFirstString(c, ['currency', 'currencyCode', 'currency_code']);
    const parsedPrice = parsePrice(
      typeof rawPrice === 'string' || typeof rawPrice === 'number' ? rawPrice : null,
      explicitCurr,
      fallbackCurrency,
    );
    if (title || parsedPrice) {
      const img = readFirstString(c, ['image', 'imageUrl', 'thumbnail', 'img']);
      return [
        {
          origin,
          productUrl: readFirstString(c, ['url', 'productUrl', 'permalink'])
            ? resolveUrl(readFirstString(c, ['url', 'productUrl', 'permalink'])!, origin) ?? pageUrl
            : pageUrl,
          title,
          brand: readFirstString(c, ['brand', 'vendor', 'brandName']),
          imageUrl: img && !/no[-_]?image/i.test(img) ? resolveUrl(img, origin) : null,
          variantLabel: readFirstString(c, ['variant', 'variantName', 'size', 'color', 'shade']),
          priceMinor: parsedPrice?.priceMinor ?? null,
          currency: explicitCurr ?? parsedPrice?.currency ?? null,
          quantity: typeof c.quantity === 'number' && c.quantity > 0 ? c.quantity : typeof c.qty === 'number' && c.qty > 0 ? c.qty : 1,
          // A line taken out of a cart listing carries its running total
          quantityIsTotal: candidateNode !== data && Array.isArray(data.items) && data.items.includes(candidateNode),
          sku: readFirstString(c, ['sku', 'productId', 'id']),
          source: 'network',
          confidence: title && parsedPrice ? 0.85 : 0.62,
        },
      ];
    }
  }

  return [];
}

function normalizeVariantToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^(?:size|colou?r|shade)\s*[:\-]?\s+|^(?:size|colou?r|shade)\s*:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function variantTokens(label: string | null | undefined): string[] {
  return (label ?? '').split(/[/·,|]/).map(normalizeVariantToken).filter(Boolean);
}

/**
 * Strict symmetric variant-label equality helper: prevents short labels like "S" or "M" from
 * accidentally substring-matching "XS", "XL", or "Medium", and prevents "Rose" matching "Rosewater".
 * Option order and separators don't matter: "Black · Size M" equals "M / Black", and "M" matches "Black / M" in either direction.
 */
export function doesVariantLabelMatch(storedLabel: string | null | undefined, targetLabel: string | null | undefined): boolean {
  const a = variantTokens(storedLabel);
  const b = variantTokens(targetLabel);
  if (a.length === 0 || b.length === 0) return false;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  return shorter.every((t) => longer.includes(t));
}

/** True when two labels have at least one option in common ("M" and "M / Slim"), so they may be the same variant. */
export function variantLabelsOverlap(a: string | null | undefined, b: string | null | undefined): boolean {
  const tb = variantTokens(b);
  return variantTokens(a).some((t) => tb.includes(t));
}

/**
 * Guard against wiping items on partial or paginated cart snapshots where the API reports
 * more total units (`expectedTotalCount`) than the returned `items[]` actually account for.
 */
export function isAuthoritativeFullSnapshot(
  snapshotItems: ReadonlyArray<{ quantity?: number | null }>,
  expectedTotalCount?: number | null,
): boolean {
  if (expectedTotalCount === undefined || expectedTotalCount === null) return true;
  if (!Number.isFinite(expectedTotalCount) || expectedTotalCount < 0) return false;
  const sumQty = snapshotItems.reduce((sum, i) => sum + Math.max(0, Math.round(i.quantity ?? 1)), 0);
  if (expectedTotalCount === 0) return sumQty === 0;
  return sumQty >= expectedTotalCount;
}

function currencyCode(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim().toUpperCase() : null;
}

function readFirstString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    // Variant and product ids are usually sent as numbers
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return null;
}

/** Merge extracted candidates from highest-priority source (network) down to DOM fallbacks. */
export function mergeCandidates(candidates: ExtractedProductCandidate[]): ExtractedProductCandidate | null {
  if (candidates.length === 0) return null;
  const rank: Record<string, number> = {
    network: 5,
    'json-ld': 4,
    opengraph: 3,
    dom: 2,
    llm: 1,
    manual: 6,
    sample: 0,
  };
  const sorted = [...candidates].sort((a, b) => (rank[b.source] ?? 0) - (rank[a.source] ?? 0));
  const base = sorted[0]!;
  const pick = <K extends keyof ExtractedProductCandidate>(key: K): ExtractedProductCandidate[K] => {
    for (const c of sorted) {
      const val = c[key];
      if (val !== undefined && val !== null && val !== '' && (!Array.isArray(val) || val.length > 0)) {
        return val;
      }
    }
    return base[key];
  };

  const priceSource = sorted.find((c) => c.priceMinor !== undefined && c.priceMinor !== null && c.priceMinor > 0);
  let finalPrice = pick('priceMinor');
  const finalCurrency = pick('currency');

  // Rescale currency-less Shopify hundredths (e.g. ¥1,000 sent as 100000) once JSON-LD/DOM supplies JPY/KRW
  if (
    finalPrice &&
    finalCurrency &&
    ZERO_DECIMAL_CURRENCIES.has(finalCurrency.toUpperCase()) &&
    priceSource &&
    !priceSource.currency
  ) {
    if (priceSource.priceInHundredths) {
      finalPrice = Math.round(finalPrice / 100);
    } else if (priceSource.source === 'network') {
      const scaled = Math.round(finalPrice / 100);
      const corroborates = sorted.some(
        (c) =>
          c !== priceSource &&
          c.currency?.toUpperCase() === finalCurrency.toUpperCase() &&
          typeof c.priceMinor === 'number' &&
          c.priceMinor > 0 &&
          Math.abs(scaled - c.priceMinor) <= Math.max(1, c.priceMinor * 0.05),
      );
      if (corroborates) finalPrice = scaled;
    }
  }

  const rawMrp = pick('mrpMinor');
  const safeMrp = rawMrp && finalPrice && rawMrp > finalPrice ? rawMrp : null;
  const priceVaries = priceSource ? priceSource.priceVaries : pick('priceVaries');

  return {
    origin: base.origin,
    productUrl: pick('productUrl'),
    title: pick('title'),
    brand: pick('brand'),
    imageUrl: pick('imageUrl'),
    variantLabel: pick('variantLabel'),
    priceMinor: finalPrice,
    priceVaries,
    mrpMinor: safeMrp,
    currency: finalCurrency,
    quantity: pick('quantity') ?? 1,
    rowText: pick('rowText'),
    quantityIsTotal: base.quantityIsTotal,
    gtin: pick('gtin'),
    sku: pick('sku'),
    category: pick('category'),
    schemaCategory: pick('schemaCategory'),
    breadcrumbs: pick('breadcrumbs') ?? [],
    description: pick('description'),
    specsText: pick('specsText'),
    ingredientsRaw: pick('ingredientsRaw'),
    availability: pick('availability'),
    source: base.source,
    confidence: Math.max(...sorted.map((c) => c.confidence)),
  };
}
