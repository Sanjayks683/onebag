import {
  CATEGORY_META,
  makeId,
  safeHttpUrl,
  type AlternateOffer,
  type CartItemRecord,
  type CategoryId,
  type ItemVariantLine,
  type StoreRecord,
} from './schema.ts';
import { categorizeProduct } from './classifier.ts';
import { detectActives } from './beauty/skincare.ts';
import { domainToDisplayName, pickMonogramColor } from './extractors/logo.ts';
import { buildItemFingerprint, buildProductGroupKey } from './insights/index.ts';

const STATUSES = new Set(['in_bag', 'saved', 'purchased']);
const SOURCES = new Set(['network', 'json-ld', 'opengraph', 'dom', 'manual', 'llm', 'sample']);
const FALLBACK_URL = 'https://onebag.local/';

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const money = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
const quantity = (v: unknown): number => Math.min(99, Math.max(1, Math.round(Number(v) || 1)));
const time = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback);
const imageUrl = (v: unknown): string | null => {
  const raw = text(v);
  return raw?.startsWith('data:image/') ? raw : safeHttpUrl(raw);
};
const originOf = (v: unknown): string | null => {
  const url = safeHttpUrl(text(v));
  return url ? new URL(url).origin : null;
};

/**
 * Rebuild one backup entry into a record the app can always render. Backups get hand-edited, truncated or written by
 * other versions, and one missing list used to be enough to blank the whole screen. Null means it can't be salvaged.
 */
export function sanitizeImportedItem(raw: unknown): CartItemRecord | null {
  if (!isObject(raw)) return null;
  const title = text(raw.title);
  if (!title) return null;
  const now = Date.now();
  const productUrl = safeHttpUrl(text(raw.productUrl)) ?? FALLBACK_URL;
  const origin = originOf(raw.origin) ?? new URL(productUrl).origin;
  const variantLabel = text(raw.variantLabel);
  const guess = categorizeProduct({ title, variantLabel, productUrl });

  const variants: ItemVariantLine[] = (Array.isArray(raw.variants) ? raw.variants : []).filter(isObject).flatMap((v) => {
    const label = text(v.label);
    return label
      ? [{ label, quantity: quantity(v.quantity), priceMinor: money(v.priceMinor), sku: text(v.sku), inStoreCart: v.inStoreCart === true, addedPriceMinor: money(v.addedPriceMinor) || undefined }]
      : [];
  });

  const offers = (Array.isArray(raw.alternateOffers) ? raw.alternateOffers : []).filter(isObject).flatMap((o) => {
    const url = safeHttpUrl(text(o.url));
    const merchant = text(o.merchant);
    return url && merchant && typeof o.matchStatus === 'string'
      ? [
          {
            ...(o as unknown as AlternateOffer),
            merchant,
            url,
            title: text(o.title) ?? merchant,
            priceMinor: money(o.priceMinor),
            currency: text(o.currency)?.toUpperCase() ?? 'INR',
            savingsMinor: money(o.savingsMinor) || null,
          },
        ]
      : [];
  });

  const fabric = isObject(raw.fabric) && Array.isArray(raw.fabric.fibers) ? (raw.fabric as unknown as CartItemRecord['fabric']) : null;
  const unitSize =
    isObject(raw.unitSize) && typeof raw.unitSize.value === 'number' && typeof raw.unitSize.unit === 'string'
      ? ({ packCount: 1, ...raw.unitSize } as unknown as CartItemRecord['unitSize'])
      : null;

  return {
    id: text(raw.id) ?? makeId(),
    fingerprint: text(raw.fingerprint) ?? buildItemFingerprint(origin, productUrl, variantLabel),
    productGroupKey: buildProductGroupKey(origin, productUrl, title),
    origin,
    productUrl,
    title,
    brand: text(raw.brand),
    imageUrl: imageUrl(raw.imageUrl),
    variantLabel,
    variants: variants.length > 0 ? variants : undefined,
    sku: text(raw.sku),
    inStoreCart: typeof raw.inStoreCart === 'boolean' ? raw.inStoreCart : undefined,
    priceMinor: money(raw.priceMinor),
    addedPriceMinor: money(raw.addedPriceMinor) || undefined,
    mrpMinor: money(raw.mrpMinor) || null,
    currency: text(raw.currency)?.toUpperCase() ?? 'INR',
    quantity: variants.length > 1 ? variants.reduce((s, v) => s + v.quantity, 0) : quantity(raw.quantity),
    category: typeof raw.category === 'string' && raw.category in CATEGORY_META ? (raw.category as CategoryId) : guess.category,
    subCategory: text(raw.subCategory),
    gtin: text(raw.gtin),
    unitSize,
    fabric,
    ingredientsRaw: text(raw.ingredientsRaw),
    detectedActives: Array.isArray(raw.detectedActives)
      ? raw.detectedActives.filter((a): a is string => typeof a === 'string')
      : detectActives(title),
    attributes: isObject(raw.attributes) ? (raw.attributes as CartItemRecord['attributes']) : guess.attributes,
    alternateOffers: offers,
    offersCheckedAt: typeof raw.offersCheckedAt === 'number' ? raw.offersCheckedAt : null,
    estimatedWears: Math.max(1, Math.round(Number(raw.estimatedWears) || 30)),
    note: text(raw.note),
    status: STATUSES.has(raw.status as string) ? (raw.status as CartItemRecord['status']) : 'in_bag',
    captureSource: SOURCES.has(raw.captureSource as string) ? (raw.captureSource as CartItemRecord['captureSource']) : 'manual',
    confidence: typeof raw.confidence === 'number' && Number.isFinite(raw.confidence) ? raw.confidence : 1,
    isSample: raw.isSample === true ? true : undefined,
    boughtAt: money(raw.boughtAt) || undefined,
    returnBy: raw.returnBy === null ? null : money(raw.returnBy) || undefined,
    returnReminded: raw.returnReminded === true ? true : undefined,
    createdAt: time(raw.createdAt, now),
    updatedAt: time(raw.updatedAt, now),
    deletedAt: typeof raw.deletedAt === 'number' ? raw.deletedAt : null,
    deviceId: text(raw.deviceId) ?? 'imported',
  };
}

export function sanitizeImportedStore(raw: unknown): StoreRecord | null {
  if (!isObject(raw)) return null;
  const origin = originOf(raw.origin);
  if (!origin) return null;
  return {
    origin,
    displayName: text(raw.displayName) ?? domainToDisplayName(origin),
    logoDataUrl: imageUrl(raw.logoDataUrl),
    monogramColor: /^#[0-9a-f]{3,8}$/i.test(text(raw.monogramColor) ?? '') ? text(raw.monogramColor)! : pickMonogramColor(origin),
    platform: (['shopify', 'woocommerce', 'bigcommerce', 'magento', 'sfcc'] as const).find((p) => p === raw.platform) ?? 'custom',
    syncMode: raw.syncMode === 'live-api' ? 'live-api' : 'capture-only',
    cartUrl: safeHttpUrl(text(raw.cartUrl)),
    allowlisted: raw.allowlisted === true ? true : undefined,
    ignored: raw.ignored === true ? true : undefined,
    lastOrderKey: text(raw.lastOrderKey),
    returnDays: money(raw.returnDays) || undefined,
    dismissed: Array.isArray(raw.dismissed) ? raw.dismissed.filter((d): d is string => typeof d === 'string' && d.length < 400).slice(-200) : undefined,
    updatedAt: time(raw.updatedAt, Date.now()),
  };
}
