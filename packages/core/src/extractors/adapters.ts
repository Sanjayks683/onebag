import type { ExtractedProductCandidate, PlatformKind } from '../schema.ts';
import { inferCurrencyFromOrigin, parsePrice } from './price.ts';
import { resolveUrl } from './logo.ts';

export interface NetworkCartEvent {
  url: string;
  method: string;
  status: number;
  responseJson: unknown;
  requestBody?: unknown;
  origin: string;
  pageUrl: string;
}

export type CartSyncAction =
  | { kind: 'snapshot'; platform: PlatformKind; items: ExtractedProductCandidate[]; totalCount: number }
  | { kind: 'remove'; sku?: string | null; title?: string | null; productUrl?: string | null; variantLabel?: string | null; removeAll?: boolean }
  | { kind: 'qty'; sku?: string | null; title?: string | null; productUrl?: string | null; variantLabel?: string | null; quantity: number }
  | { kind: 'none' };

export const CART_MUTATION_URL_RE =
  /(\/cart\/(add|change|update|remove|delete|clear)(\.js|\.json)?|wc-ajax=(?:add_to_cart|remove_from_cart)|\/wp-json\/wc\/store\/v1\/cart\/(items|add-item|remove-item|update-item)|\/remote\/v1\/cart\/(add|items)|\/api\/storefront\/carts|checkout\/cart\/(add|delete|remove|update)|\/V1\/(guest-)?carts\/.*\/items|Cart-(?:AddProduct|RemoveProductLineItem|UpdateQuantity)|\/b2c-carts\/.*\/items|\/(?:add|remove|delete)[-_]?(?:to|from)[-_]?(?:cart|bag|basket|tote)|\/(?:cart|bag|basket)\/(?:add|add-item|remove|remove-item|delete|update|update-item|clear|items|lines)|add[-_]cart|remove[-_]cart)/i;

export const CART_SNAPSHOT_GET_URL_RE =
  /(\/cart\.js(\?|$)|\/cart\.json(\?|$)|\/wp-json\/wc\/store\/v1\/cart(\?|$))/i;

export function isCartMutationUrl(url: string): boolean {
  return CART_MUTATION_URL_RE.test(url);
}

export function isCartSnapshotGetUrl(url: string): boolean {
  return CART_SNAPSHOT_GET_URL_RE.test(url);
}

export function detectPlatformFromUrl(url: string): PlatformKind | null {
  if (/\/cart(\/(add|change|update|remove|clear))?(\.js|\.json)?/i.test(url)) return 'shopify';
  if (/wc-ajax=(?:add_to_cart|remove_from_cart)|\/wp-json\/wc\/store\/v1\/cart/i.test(url)) return 'woocommerce';
  if (/\/remote\/v1\/cart\/|\/api\/storefront\/carts/i.test(url)) return 'bigcommerce';
  if (/checkout\/cart\/|\/V1\/(guest-)?carts\/.*\/items/i.test(url)) return 'magento';
  if (/Cart-(?:AddProduct|RemoveProductLineItem|UpdateQuantity)|\/b2c-carts\/.*\/items/i.test(url)) return 'sfcc';
  return null;
}

/** Parse authoritative full-cart snapshots, removals, clear-cart, and qty updates from intercepted network events. */
export function parseCartSyncEvent(event: NetworkCartEvent): CartSyncAction {
  const { url, method, origin, pageUrl, responseJson, requestBody } = event;
  const upperMethod = (method || 'GET').toUpperCase();
  const data = responseJson && typeof responseJson === 'object' ? (responseJson as Record<string, unknown>) : null;
  const req = requestBody && typeof requestBody === 'object' ? (requestBody as Record<string, unknown>) : null;
  const fallbackCurrency = inferCurrencyFromOrigin(origin);

  // 1. Shopify full-cart endpoints: /cart.js, /cart/change.js, /cart/update.js, /cart/clear.js
  if (/\/cart(?:\/(change|update|clear))?(\.js|\.json)?(\?|$)/i.test(url) && !/\/cart\/add/i.test(url)) {
    if (/\/cart\/clear/i.test(url)) {
      return { kind: 'snapshot', platform: 'shopify', items: [], totalCount: 0 };
    }
    if (data && Array.isArray(data.items) && typeof data.item_count === 'number') {
      const curr = typeof data.currency === 'string' && data.currency.trim() ? data.currency.trim().toUpperCase() : null;
      const items: ExtractedProductCandidate[] = [];
      for (const raw of data.items) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        const title = typeof r.product_title === 'string' ? r.product_title : typeof r.title === 'string' ? r.title : null;
        const cents = typeof r.final_price === 'number' ? r.final_price : typeof r.price === 'number' ? r.price : null;
        if (!title && cents === null) continue;
        const rawUrl = typeof r.url === 'string' ? r.url : pageUrl;
        const rawImg =
          typeof r.image === 'string'
            ? r.image
            : r.featured_image && typeof r.featured_image === 'object' && typeof (r.featured_image as Record<string, unknown>).url === 'string'
              ? String((r.featured_image as Record<string, unknown>).url)
              : null;
        const variant =
          typeof r.variant_title === 'string' && r.variant_title !== 'Default Title' ? r.variant_title : null;
        const qty = typeof r.quantity === 'number' && Number.isFinite(r.quantity) ? Math.max(0, Math.round(r.quantity)) : 1;
        if (qty === 0) continue;
        items.push({
          origin,
          productUrl: resolveUrl(rawUrl, origin) ?? pageUrl,
          title,
          brand: typeof r.vendor === 'string' ? r.vendor : null,
          imageUrl: rawImg && !/no[-_]?image/i.test(rawImg) ? resolveUrl(rawImg, origin) : null,
          variantLabel: variant,
          priceMinor: cents !== null && cents > 0 ? Math.round(cents) : null,
          currency: curr,
          quantity: qty,
          sku: typeof r.sku === 'string' && r.sku.trim() ? r.sku.trim() : r.variant_id ? String(r.variant_id) : null,
          schemaCategory: typeof r.product_type === 'string' ? r.product_type : null,
          source: 'network',
          confidence: 0.98,
        });
      }
      return { kind: 'snapshot', platform: 'shopify', items, totalCount: Math.max(0, Math.round(data.item_count)) };
    }
    // Shopify /cart/change.js fallback from sanitized requestBody if response shape omits items[]
    if (req && (req.quantity === 0 || req.quantity === '0')) {
      const sku = readFirstString(req, ['sku', 'variant_id', 'id', 'key']);
      if (sku) return { kind: 'remove', sku };
    }
  }

  // 2. WooCommerce Store API authoritative cart snapshot
  if (/\/wp-json\/wc\/store\/v1\/cart(\/(?:remove-item|update-item|items))?/i.test(url) && !/add-item/i.test(url)) {
    if (data && Array.isArray(data.items)) {
      const items: ExtractedProductCandidate[] = [];
      for (const raw of data.items) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        const name = typeof r.name === 'string' ? r.name : null;
        if (!name) continue;
        const prices = r.prices && typeof r.prices === 'object' ? (r.prices as Record<string, unknown>) : null;
        const priceStr = prices?.price;
        const minorUnit = typeof prices?.currency_minor_unit === 'number' ? prices.currency_minor_unit : 2;
        const currency = typeof prices?.currency_code === 'string' ? prices.currency_code : fallbackCurrency;
        const numeric = typeof priceStr === 'string' ? Number(priceStr) : typeof priceStr === 'number' ? priceStr : null;
        const priceMinor =
          numeric !== null && Number.isFinite(numeric) && numeric > 0
            ? Math.round(numeric * (minorUnit === 0 || minorUnit === 2 ? 1 : 100 / Math.pow(10, minorUnit)))
            : null;
        const images = Array.isArray(r.images) ? r.images : [];
        const firstImg = images[0] && typeof images[0] === 'object' ? (images[0] as Record<string, unknown>).src : null;
        const qty = typeof r.quantity === 'number' ? Math.max(0, Math.round(r.quantity)) : 1;
        if (qty === 0) continue;
        items.push({
          origin,
          productUrl: typeof r.permalink === 'string' ? r.permalink : pageUrl,
          title: name,
          imageUrl: typeof firstImg === 'string' ? resolveUrl(firstImg, origin) : null,
          priceMinor,
          currency,
          quantity: qty,
          sku: typeof r.sku === 'string' && r.sku.trim() ? r.sku.trim() : r.key ? String(r.key) : r.id ? String(r.id) : null,
          source: 'network',
          confidence: 0.96,
        });
      }
      const totalCount =
        typeof data.items_count === 'number'
          ? Math.max(0, Math.round(data.items_count))
          : items.reduce((s, i) => s + (i.quantity ?? 1), 0);
      return { kind: 'snapshot', platform: 'woocommerce', items, totalCount };
    }
  }

  // 3. Explicit clear-cart endpoints
  if (/\/(?:cart|bag|basket)\/clear\b/i.test(url)) {
    return { kind: 'remove', removeAll: true };
  }

  // 4. Generic DELETE or remove-from-cart endpoints using sanitized requestBody / URL hints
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

  // 5. Generic quantity update (PATCH/PUT or /update endpoint with explicit quantity)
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
  const fallbackCurrency = inferCurrencyFromOrigin(origin);
  if (!responseJson || typeof responseJson !== 'object') return [];
  const data = responseJson as Record<string, unknown>;

  // Shopify /cart/add.js (single item or { items: [...] }) — guard against non-Shopify major-unit APIs
  if (/\/cart\/add(\.js|\.json)?/i.test(url)) {
    const rawItems = Array.isArray(data.items) ? data.items : [data];
    const parsed: ExtractedProductCandidate[] = [];
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const looksLikeShopify =
        'variant_id' in r ||
        'product_title' in r ||
        'final_price' in r ||
        'featured_image' in r ||
        'handle' in r;
      if (!looksLikeShopify) continue;
      const title = typeof r.product_title === 'string' ? r.product_title : typeof r.title === 'string' ? r.title : null;
      const cents = typeof r.final_price === 'number' ? r.final_price : typeof r.price === 'number' ? r.price : null;
      if (!title && cents === null) continue;
      const rawUrl = typeof r.url === 'string' ? r.url : pageUrl;
      const rawImg =
        typeof r.image === 'string'
          ? r.image
          : r.featured_image && typeof r.featured_image === 'object' && typeof (r.featured_image as Record<string, unknown>).url === 'string'
            ? String((r.featured_image as Record<string, unknown>).url)
            : null;
      const variant =
        typeof r.variant_title === 'string' && r.variant_title !== 'Default Title' ? r.variant_title : null;
      parsed.push({
        origin,
        productUrl: resolveUrl(rawUrl, origin) ?? pageUrl,
        title,
        brand: typeof r.vendor === 'string' ? r.vendor : null,
        imageUrl: rawImg && !/no[-_]?image/i.test(rawImg) ? resolveUrl(rawImg, origin) : null,
        variantLabel: variant,
        priceMinor: cents !== null && cents > 0 ? Math.round(cents) : null,
        // Leave currency null if Shopify payload omits it so JSON-LD/Shopify.currency.active wins in mergeCandidates
        currency: typeof data.currency === 'string' && data.currency.trim() ? data.currency.trim().toUpperCase() : null,
        quantity: typeof r.quantity === 'number' && r.quantity > 0 ? r.quantity : 1,
        sku: typeof r.sku === 'string' ? r.sku : r.variant_id ? String(r.variant_id) : null,
        schemaCategory: typeof r.product_type === 'string' ? r.product_type : null,
        source: 'network',
        confidence: 0.96,
      });
    }
    if (parsed.length > 0) return parsed;
  }

  // WooCommerce Store API (/wp-json/wc/store/v1/cart/items or add-item)
  if (/\/wp-json\/wc\/store\/v1\/cart/i.test(url)) {
    const rawItems = Array.isArray(data.items) ? data.items : [data];
    const parsed: ExtractedProductCandidate[] = [];
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const name = typeof r.name === 'string' ? r.name : null;
      const prices = r.prices && typeof r.prices === 'object' ? (r.prices as Record<string, unknown>) : null;
      const priceStr = prices?.price;
      const minorUnit = typeof prices?.currency_minor_unit === 'number' ? prices.currency_minor_unit : 2;
      const currency = typeof prices?.currency_code === 'string' ? prices.currency_code : fallbackCurrency;
      const numeric = typeof priceStr === 'string' ? Number(priceStr) : typeof priceStr === 'number' ? priceStr : null;
      const priceMinor =
        numeric !== null && Number.isFinite(numeric) && numeric > 0
          ? Math.round(numeric * (minorUnit === 0 ? 1 : minorUnit === 2 ? 1 : 100 / Math.pow(10, minorUnit)))
          : null;
      const images = Array.isArray(r.images) ? r.images : [];
      const firstImg =
        images[0] && typeof images[0] === 'object' ? (images[0] as Record<string, unknown>).src : null;
      if (!name) continue;
      parsed.push({
        origin,
        productUrl: typeof r.permalink === 'string' ? r.permalink : pageUrl,
        title: name,
        imageUrl: typeof firstImg === 'string' ? resolveUrl(firstImg, origin) : null,
        priceMinor,
        currency,
        quantity: typeof r.quantity === 'number' && r.quantity > 0 ? r.quantity : 1,
        sku: typeof r.sku === 'string' ? r.sku : r.id ? String(r.id) : null,
        source: 'network',
        confidence: 0.94,
      });
    }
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
          sku: readFirstString(c, ['sku', 'productId', 'id']),
          source: 'network',
          confidence: title && parsedPrice ? 0.85 : 0.62,
        },
      ];
    }
  }

  return [];
}

/**
 * Strict variant-label equality helper: prevents short labels like "S" or "M" from
 * accidentally substring-matching "XS", "XL", or "Medium", and prevents "Rose" matching "Rosewater".
 */
export function doesVariantLabelMatch(storedLabel: string | null | undefined, targetLabel: string | null | undefined): boolean {
  const a = (storedLabel ?? '').toLowerCase().replace(/^size\s+/i, '').replace(/\s+/g, ' ').trim();
  const b = (targetLabel ?? '').toLowerCase().replace(/^size\s+/i, '').replace(/\s+/g, ' ').trim();
  if (!a || !b) return false;
  if (a === b) return true;
  // Allow word-boundary match when target contains extra context like "Black / M" vs "M",
  // but reject bare single-letter partial collisions and require a separator/boundary.
  if (b.includes('/') || b.includes('·') || b.includes(',')) {
    const tokens = b.split(/[/·,]/).map((t) => t.replace(/^size\s+/i, '').trim()).filter(Boolean);
    if (tokens.includes(a)) return true;
  }
  return false;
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

function readFirstString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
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

  const finalPrice = pick('priceMinor');
  const rawMrp = pick('mrpMinor');
  const safeMrp = rawMrp && finalPrice && rawMrp > finalPrice ? rawMrp : null;

  return {
    origin: base.origin,
    productUrl: pick('productUrl'),
    title: pick('title'),
    brand: pick('brand'),
    imageUrl: pick('imageUrl'),
    variantLabel: pick('variantLabel'),
    priceMinor: finalPrice,
    mrpMinor: safeMrp,
    currency: pick('currency'),
    quantity: pick('quantity') ?? 1,
    gtin: pick('gtin'),
    sku: pick('sku'),
    schemaCategory: pick('schemaCategory'),
    breadcrumbs: pick('breadcrumbs') ?? [],
    description: pick('description'),
    specsText: pick('specsText'),
    ingredientsRaw: pick('ingredientsRaw'),
    source: base.source,
    confidence: Math.max(...sorted.map((c) => c.confidence)),
  };
}
