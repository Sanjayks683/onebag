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

export const CART_MUTATION_URL_RE =
  /(\/cart\/(add|change|update)(\.js|\.json)?|wc-ajax=add_to_cart|\/wp-json\/wc\/store\/v1\/cart\/(items|add-item)|\/remote\/v1\/cart\/add|\/api\/storefront\/carts|checkout\/cart\/add|\/V1\/(guest-)?carts\/.*\/items|Cart-AddProduct|\/b2c-carts\/.*\/items|\/add[-_]?to[-_]?(cart|bag|basket|tote)|\/(cart|bag|basket)\/(add|add-item|items|lines)|add[-_]cart)/i;

export function isCartMutationUrl(url: string): boolean {
  return CART_MUTATION_URL_RE.test(url);
}

export function detectPlatformFromUrl(url: string): PlatformKind | null {
  if (/\/cart\/(add|change|update)(\.js)?/i.test(url)) return 'shopify';
  if (/wc-ajax=add_to_cart|\/wp-json\/wc\/store\/v1\/cart/i.test(url)) return 'woocommerce';
  if (/\/remote\/v1\/cart\/add|\/api\/storefront\/carts/i.test(url)) return 'bigcommerce';
  if (/checkout\/cart\/add|\/V1\/(guest-)?carts\/.*\/items/i.test(url)) return 'magento';
  if (/Cart-AddProduct|\/b2c-carts\/.*\/items/i.test(url)) return 'sfcc';
  return null;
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
