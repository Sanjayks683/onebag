import { decodeHtmlEntities, type ExtractedProductCandidate } from '../schema.ts';
import { hasCurrencyToken, parsePrice } from './price.ts';
import { resolveUrl } from './logo.ts';

/**
 * Finds the shopper's cart inside whatever a store's server answered. Every shop names things its own way
 * ("items", "entries", "lines.edges[].node.merchandise.product.title"), but a cart is always a list of things that
 * each have a name and a quantity.
 */
export interface JsonCart {
  lines: ExtractedProductCandidate[];
  /** The answer also carried a total that agrees with the list, so what isn't listed isn't in the cart. */
  complete: boolean;
}

/** Where the answer came from, and which currency to read bare numbers in. */
export interface CartContext {
  origin: string;
  /** Currency the shopper sees on the page, when known. */
  pageCurrency?: string | null;
  fallbackCurrency: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

const NOT_CART_KEY_RE =
  /wish|saved|later|recommend|similar|related|upsell|cross|suggest|recent|trending|popular|coupon|offer|promo|gift(?!s?$)|unavailable|out_?of_?stock|removed|address|shipment|payment|filter|facet/i;
const TOTAL_KEY_RE =
  /^(?:(?:cart|bag|basket|total|num|sum|summary|products?|units?|items?|lines?)_?)+(?:count|qty|quantity|items|units)$|^(?:count|quantity_?total)$/i;

const MAX_NODES = 6000;
const MAX_DEPTH = 9;

/** Lists come plain, wrapped as {edges:[{node}]} or {nodes:[]}, or keyed by id. */
function asList(value: unknown, key: string): Obj[] | null {
  if (Array.isArray(value)) {
    if (value.length === 0) return [];
    const objects = value.filter(isObj);
    if (objects.length === 0) return null;
    if (!value.every((v) => isObj(v) || v === null || v === undefined)) return null;
    return objects.map((o) => (isObj(o.node) ? o.node : o));
  }
  if (!isObj(value)) return null;
  if (Array.isArray(value.edges)) return asList(value.edges, key);
  if (Array.isArray(value.nodes)) return asList(value.nodes, key);
  if (/^(?:items|lines|products|entries|line_?items)$/i.test(key)) {
    const values = Object.values(value);
    if (values.length > 0 && values.every((v) => isObj(v) && readQuantity(v) !== null)) return values as Obj[];
  }
  return null;
}

function readQuantity(o: Obj): number | null {
  for (const key of ['quantity', 'qty', 'count', 'units', 'itemQuantity', 'item_quantity', 'selectedQuantity', 'orderedQuantity', 'cartQuantity', 'productQuantity']) {
    const raw = isObj(o[key]) ? ((o[key] as Obj).value ?? (o[key] as Obj).selected) : o[key];
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+(?:\.0+)?$/.test(raw.trim()) ? Number(raw) : Number.NaN;
    if (Number.isInteger(n) && n >= 0 && n <= 999) return n;
  }
  return null;
}

function readText(o: Obj, keys: string[]): string | null {
  for (const key of keys) {
    const v = o[key];
    if (typeof v === 'string' && v.trim()) return v.replace(/\s+/g, ' ').trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return null;
}

const TITLE_KEYS = ['product_title', 'productTitle', 'productName', 'product_name', 'title', 'name', 'displayName', 'styleName', 'itemName', 'item_name'];
const PRODUCT_KEYS = ['product', 'item', 'details', 'productDetails', 'product_details', 'productInfo', 'productDetail', 'style', 'article', 'sku', 'variant', 'productVariant', 'merchandise'];
const PRICE_KEYS = [
  'spl_price', 'special_price', 'specialPrice', 'offer_price',
  'sellingPrice', 'selling_price', 'discountedPrice', 'discounted_price', 'finalPrice', 'final_price', 'offerPrice', 'salePrice', 'sale_price', 'product_price_value',
  'unitPrice', 'unit_price', 'price', 'basePrice', 'currentPrice', 'amount',
];

/** The objects that describe one cart line: the line itself, then the product or variant objects nested in it. */
function partsOf(line: Obj): Obj[] {
  const parts = [line];
  for (let i = 0; i < parts.length && parts.length < 8; i += 1) {
    for (const key of PRODUCT_KEYS) if (isObj(parts[i]![key])) parts.push(parts[i]![key] as Obj);
  }
  return parts;
}

function readPrice(parts: Obj[], ctx: CartContext): { priceMinor: number; currency: string | null } | null {
  for (const part of parts) {
    for (const key of PRICE_KEYS) {
      let v = part[key];
      if (isObj(v) && isObj(v.sales)) v = v.sales;
      if (isObj(v) && isObj(v.selling)) v = v.selling;
      let currency: string | null = readText(part, ['currency', 'currencyCode', 'currency_code', 'currencyIso']);
      if (isObj(v)) {
        currency = readText(v, ['currencyCode', 'currency', 'currencyIso', 'currency_code']) ?? currency;
        v = v.selling ?? v.discounted ?? v.amount ?? v.value ?? v.formatted ?? v.formattedValue ?? v.price ?? v.raw;
        if (isObj(v)) v = v.withTax ?? v.amount ?? v.value;
      }
      if (typeof v !== 'string' && typeof v !== 'number') continue;
      const parsed = parsePrice(v, currency ?? ctx.pageCurrency, ctx.fallbackCurrency);
      // A guessed currency stays open, so what the product page says can fill it in
      const hasExplicitCurrency = Boolean(currency || ctx.pageCurrency || (typeof v === 'string' && hasCurrencyToken(v)));
      if (parsed) return { priceMinor: parsed.priceMinor, currency: hasExplicitCurrency ? parsed.currency : null };
    }
  }
  return null;
}

function readImage(parts: Obj[]): string | null {
  for (const part of parts) {
    for (const key of ['image', 'imageUrl', 'image_url', 'product_image', 'thumbnail', 'img', 'picture', 'images', 'featuredImage']) {
      let v = part[key];
      if (isObj(v) && Array.isArray(v.small)) v = v.small;
      if (Array.isArray(v)) v = v[0];
      if (isObj(v)) v = v.url ?? v.src ?? v.absURL ?? v.href;
      if (typeof v === 'string' && v.length < 2048 && /[./]/.test(v)) return v;
    }
  }
  return null;
}

function readVariant(line: Obj, parts: Obj[]): string | null {
  // Chosen options as name/value pairs, however they are called
  for (const part of parts) {
    for (const key of ['selectedOptions', 'options', 'variation', 'variationAttributes', 'attributes', 'selectedAttributes', 'variantAttributes']) {
      const list = part[key];
      if (!Array.isArray(list)) continue;
      const values = list
        .filter(isObj)
        .filter((o) => !/^(?:title|quantity|qty|brand|material|gift)/i.test(readText(o, ['name', 'label', 'displayName', 'attribute']) ?? ''))
        .map((o) => readText(o, ['value', 'displayValue', 'optionValue', 'valueName']))
        .filter((v): v is string => v !== null && v.length <= 40 && !/^default title$/i.test(v));
      if (values.length > 0) return values.slice(0, 3).join(' / ');
    }
  }
  const direct = readText(line, ['variant_title', 'variantTitle', 'variantLabel', 'variantName']);
  if (direct) return /^default title$/i.test(direct) ? null : direct;
  // A variant object that names its own product: its title is the size or colour
  const variant = parts.find((p) => isObj(p.product) && readText(p, ['title', 'name']) && p !== line);
  const title = variant && readText(variant, ['title', 'name']);
  if (title) return /^default title$/i.test(title) ? null : title;
  const found: string[] = [];
  for (const keys of [['color', 'colour', 'colorName', 'shade'], ['size', 'selectedSize', 'sizeName', 'sizeLabel', 'selectedVariant']]) {
    for (const part of parts) {
      const raw = keys.map((k) => part[k]).find((v) => v !== undefined && v !== null && v !== '');
      const text = isObj(raw) ? readText(raw, ['label', 'name', 'value', 'displayName', 'size']) : typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : null;
      if (text && text.length <= 40) {
        found.push(text);
        break;
      }
    }
  }
  if (found.length > 0) return found.join(' / ');
  return typeof line.variant === 'string' && line.variant.trim().length <= 40 ? line.variant.trim() || null : null;
}

function readTitle(parts: Obj[]): string | null {
  // The product's own name wins over the line's or the variant's ("M", "Linen Shirt - M")
  const product = parts.find((p) => parts.some((q) => q.product === p));
  for (const part of product ? [product, ...parts] : parts) {
    // Some stores put the name itself under "product"
    const title = readText(part, TITLE_KEYS) ?? (typeof part.product === 'string' ? part.product.trim() : null);
    if (title && title.length >= 2 && !/^\d+$/.test(title)) return decodeHtmlEntities(title);
  }
  return null;
}

function readLine(line: Obj, ctx: CartContext): ExtractedProductCandidate | null {
  const quantity = readQuantity(line);
  if (quantity === null) return null;
  const parts = partsOf(line);
  const title = readTitle(parts);
  if (!title) return null;
  const price = readPrice(parts, ctx);
  let url: string | null = null;
  for (const part of parts) {
    url ??= readText(part, ['url', 'productUrl', 'product_url', 'permalink', 'pdpUrl', 'landingPageUrl', 'landing_page_url', 'link', 'href']);
  }
  if (!url) {
    const handle = parts.map((p) => readText(p, ['handle'])).find(Boolean);
    const slug = parts.map((p) => readText(p, ['slug'])).find((v) => v?.includes('/'));
    url = (slug && `/${slug.replace(/^\//, '')}`) ?? (handle ? `/products/${handle}` : null);
  }
  const image = readImage(parts);
  const rawBrand = parts.map((p) => (isObj(p.brand) ? readText(p.brand, ['name']) : readText(p, ['brand', 'brandName', 'brand_name', 'vendor']))).find(Boolean) ?? null;
  return {
    origin: ctx.origin,
    // Empty when the store didn't say: better no link than a link to the wrong product
    productUrl: (url && resolveUrl(url, ctx.origin)) || '',
    title,
    brand: rawBrand ? decodeHtmlEntities(rawBrand) : null,
    imageUrl: image ? resolveUrl(image, ctx.origin) : null,
    variantLabel: readVariant(line, parts),
    priceMinor: price?.priceMinor ?? null,
    currency: price?.currency ?? null,
    quantity,
    quantityIsTotal: true,
    sku: parts.map((p) => readText(p, ['sku', 'product_sku', 'variantId', 'variant_id', 'skuId', 'code', 'productId', 'product_id', 'pid', 'styleId'])).find(Boolean) ?? readText(line, ['id']),
    source: 'network',
    confidence: 0.85,
  };
}

/** Some stores quote each line for all its units together. The amounts next to the list, such as the total, tell which. */
function settleLinePrices(lines: ExtractedProductCandidate[], json: unknown, list: unknown, fallbackCurrency: string): void {
  if (!lines.some((l) => (l.quantity ?? 1) > 1) || lines.some((l) => !l.priceMinor)) return;
  const amounts = new Set<number>();
  const queue: unknown[] = [json];
  for (let i = 0; i < queue.length && i < MAX_NODES; i += 1) {
    const v = queue[i];
    if (v === list) continue;
    if (v && typeof v === 'object') queue.push(...Object.values(v));
    else if (typeof v === 'number' || (typeof v === 'string' && v.length <= 24 && /\d/.test(v))) {
      const parsed = parsePrice(v, lines[0]!.currency, fallbackCurrency);
      if (parsed) amounts.add(parsed.priceMinor);
    }
  }
  const perLine = lines.reduce((n, l) => n + l.priceMinor!, 0);
  const perUnit = lines.reduce((n, l) => n + l.priceMinor! * (l.quantity ?? 1), 0);
  if (amounts.has(perLine) && !amounts.has(perUnit)) for (const l of lines) l.priceMinor = Math.round(l.priceMinor! / (l.quantity || 1));
}

export function findCartInJson(json: unknown, ctx: CartContext): JsonCart | null {
  if (!json || typeof json !== 'object') return null;
  let best: { lines: ExtractedProductCandidate[]; owners: Obj[]; score: number; list: unknown } | null = null;
  let seen = 0;
  const queue: Array<{ value: unknown; key: string; owners: Obj[]; depth: number }> = [{ value: json, key: '', owners: [], depth: 0 }];

  while (queue.length > 0 && seen < MAX_NODES) {
    const { value, key, owners, depth } = queue.shift()!;
    seen += 1;
    if (NOT_CART_KEY_RE.test(key)) continue;

    const list = asList(value, key);
    if (list) {
      const parsed = list.map((o) => readLine(o, ctx));
      const valid = parsed.filter((l): l is ExtractedProductCandidate => l !== null);
      const listy = /item|line|product|entr|cart|bag|basket|content/i.test(key);
      // Skip non-product rows (shipping fee, gift wrap, dividers) instead of aborting the whole cart
      const usable = list.length === 0 ? listy : valid.length >= 1 && (listy || valid.length >= Math.ceil(list.length / 2));
      if (usable) {
        // The biggest list wins; an empty one only counts when nothing else looks like a cart
        const score = valid.length * 10 + (listy ? 5 : 0) - depth;
        if (!best || score > best.score) best = { lines: valid, owners, score, list: value };
        continue;
      }
    }
    if (depth >= MAX_DEPTH) continue;
    if (Array.isArray(value)) {
      for (const v of value.slice(0, 50)) queue.push({ value: v, key: '', owners, depth: depth + 1 });
    } else if (isObj(value)) {
      const chain = [value, ...owners].slice(0, 2);
      for (const [k, v] of Object.entries(value)) if (v && typeof v === 'object') queue.push({ value: v, key: k, owners: chain, depth: depth + 1 });
    }
  }
  if (!best) return null;

  const lines = best.lines.filter((l) => l.quantity !== 0);
  settleLinePrices(lines, json, best.list, ctx.fallbackCurrency);
  const units = lines.reduce((s, l) => s + (l.quantity ?? 1), 0);
  // The total stands next to the list, or in a little summary of its own: {cart_count: {total_count: 2}}
  const summaries = best.owners.flatMap((o) => Object.entries(o).flatMap(([k, v]) => (isObj(v) && /count|summary|total/i.test(k) && !NOT_CART_KEY_RE.test(k) ? [v] : [])));
  const totals = [...best.owners, ...summaries].flatMap((o) =>
    Object.entries(o).flatMap(([k, v]) => {
      const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,3}$/.test(v) ? Number(v) : Number.NaN;
      return TOTAL_KEY_RE.test(k) && Number.isInteger(n) && n >= 0 && n < 1000 ? [n] : [];
    }),
  );
  return { lines, complete: totals.some((n) => n === units || n === lines.length) && !totals.some((n) => n > units) };
}

/** Stores often answer "200 OK" to an add that didn't work, and say so in the message. */
export function isRefusal(json: unknown): boolean {
  if (!isObj(json)) return false;
  const status = typeof json.status === 'string' ? json.status.toLowerCase() : json.status;
  if (json.success === false || json.ok === false || status === 'error' || status === 'fail' || status === 'failed' || status === 'failure' || status === false) return true;
  if (typeof json.status === 'number' && json.status >= 400) return true;
  if (typeof json.statusCode === 'number' && json.statusCode >= 400) return true;
  if (json.error && json.error !== 'false' && !(Array.isArray(json.error) && json.error.length === 0)) return true;
  if (Array.isArray(json.errors) && json.errors.length > 0) return true;
  if (isObj(json.data)) {
    return Object.values(json.data).some((v) => isObj(v) && ['userErrors', 'user_errors', 'errors'].some((k) => Array.isArray(v[k]) && (v[k] as unknown[]).length > 0));
  }
  return false;
}
