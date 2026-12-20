import type { ExtractedProductCandidate } from '../schema.ts';
import { inferCurrencyFromOrigin, parsePrice } from './price.ts';
import { resolveUrl } from './logo.ts';

interface JsonLdResult {
  candidate: ExtractedProductCandidate | null;
  orgName: string | null;
  orgLogo: string | null;
  breadcrumbs: string[];
  hasProductSchema: boolean;
}

/**
 * Parse schema.org JSON-LD blocks handling arrays, @graph, ProductGroup/hasVariant, AggregateOffer, and GTIN/MPN.
 */
export function extractFromJsonLd(doc: Document, pageUrl: string, selectedVariantHint?: string | null): JsonLdResult {
  const origin = safeOrigin(pageUrl);
  const scripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
  const entities: Record<string, unknown>[] = [];

  for (const script of scripts) {
    const text = script.textContent?.trim();
    if (!text) continue;
    try {
      const parsed: unknown = JSON.parse(text);
      collectEntities(parsed, entities);
    } catch {
      // Ignore malformed JSON-LD blocks commonly found on retail sites
    }
  }

  let orgName: string | null = null;
  let orgLogo: string | null = null;
  const breadcrumbs: string[] = [];
  let productNode: Record<string, unknown> | null = null;

  for (const entity of entities) {
    const types = readTypes(entity);
    if (types.includes('Organization') || types.includes('OnlineStore') || types.includes('Store')) {
      if (!orgName && typeof entity.name === 'string') orgName = entity.name.trim();
      if (!orgLogo) orgLogo = readImage(entity.logo, origin);
    }
    if (types.includes('BreadcrumbList') && Array.isArray(entity.itemListElement)) {
      for (const crumb of entity.itemListElement) {
        if (crumb && typeof crumb === 'object') {
          const rec = crumb as Record<string, unknown>;
          const name =
            typeof rec.name === 'string'
              ? rec.name
              : rec.item && typeof rec.item === 'object' && typeof (rec.item as Record<string, unknown>).name === 'string'
                ? String((rec.item as Record<string, unknown>).name)
                : null;
          if (name && name.trim()) breadcrumbs.push(name.trim());
        }
      }
    }
    if (!productNode && (types.includes('Product') || types.includes('ProductGroup'))) {
      productNode = entity;
    }
  }

  if (!productNode) {
    return { candidate: null, orgName, orgLogo, breadcrumbs, hasProductSchema: false };
  }

  // If ProductGroup has variants, try matching the selected variant hint
  let activeNode = productNode;
  if (Array.isArray(productNode.hasVariant) && productNode.hasVariant.length > 0) {
    const hint = (selectedVariantHint ?? '').toLowerCase();
    const matched = productNode.hasVariant.find((v) => {
      if (!v || typeof v !== 'object') return false;
      const vr = v as Record<string, unknown>;
      const label = `${String(vr.name ?? '')} ${String(vr.size ?? '')} ${String(vr.color ?? '')}`.toLowerCase();
      return hint.length > 0 && label.includes(hint);
    });
    if (matched && typeof matched === 'object') {
      activeNode = { ...productNode, ...(matched as Record<string, unknown>) };
    } else if (typeof productNode.hasVariant[0] === 'object' && productNode.hasVariant[0]) {
      activeNode = { ...productNode, ...(productNode.hasVariant[0] as Record<string, unknown>) };
    }
  }

  const offer = pickOffer(activeNode.offers);
  const fallbackCurrency = inferCurrencyFromOrigin(origin);
  const offerCurrency = typeof offer?.priceCurrency === 'string' ? offer.priceCurrency : null;
  const parsedPrice = parsePrice(
    (offer?.price ?? offer?.lowPrice) as string | number | null | undefined,
    offerCurrency,
    fallbackCurrency,
  );

  const parsedMrp =
    offer?.highPrice !== undefined
      ? parsePrice(offer.highPrice as string | number, offerCurrency, fallbackCurrency)
      : null;

  const brand =
    typeof activeNode.brand === 'string'
      ? activeNode.brand.trim()
      : activeNode.brand && typeof activeNode.brand === 'object' && typeof (activeNode.brand as Record<string, unknown>).name === 'string'
        ? String((activeNode.brand as Record<string, unknown>).name).trim()
        : null;

  const gtin = firstString(activeNode, ['gtin13', 'gtin12', 'gtin14', 'gtin8', 'gtin', 'mpn']);
  const sku = firstString(activeNode, ['sku', 'productID']);
  const rawUrl = typeof offer?.url === 'string' ? offer.url : typeof activeNode.url === 'string' ? activeNode.url : pageUrl;
  const resolvedUrl = resolveUrl(rawUrl, origin) ?? pageUrl;

  const variantParts = [
    typeof activeNode.color === 'string' ? activeNode.color.trim() : null,
    typeof activeNode.size === 'string' ? `Size ${activeNode.size.trim()}` : null,
  ].filter(Boolean);

  return {
    orgName,
    orgLogo,
    breadcrumbs,
    hasProductSchema: true,
    candidate: {
      origin,
      productUrl: resolvedUrl,
      title: typeof activeNode.name === 'string' ? activeNode.name.trim() : null,
      brand,
      imageUrl: readImage(activeNode.image, origin),
      variantLabel: variantParts.length > 0 ? variantParts.join(' · ') : null,
      priceMinor: parsedPrice?.priceMinor ?? null,
      mrpMinor: parsedMrp && parsedPrice && parsedMrp.priceMinor > parsedPrice.priceMinor ? parsedMrp.priceMinor : null,
      currency: parsedPrice?.currency ?? offerCurrency ?? fallbackCurrency,
      quantity: 1,
      gtin,
      sku,
      schemaCategory: typeof activeNode.category === 'string' ? activeNode.category : null,
      breadcrumbs,
      description: typeof activeNode.description === 'string' ? activeNode.description : null,
      source: 'json-ld',
      confidence: parsedPrice ? 0.9 : 0.72,
    },
  };
}

function collectEntities(node: unknown, out: Record<string, unknown>[]): void {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const item of node) collectEntities(item, out);
    return;
  }
  if (typeof node !== 'object') return;
  const rec = node as Record<string, unknown>;
  if (Array.isArray(rec['@graph'])) {
    collectEntities(rec['@graph'], out);
  }
  out.push(rec);
}

function readTypes(entity: Record<string, unknown>): string[] {
  const t = entity['@type'];
  if (typeof t === 'string') return [t];
  if (Array.isArray(t)) return t.filter((v): v is string => typeof v === 'string');
  return [];
}

function pickOffer(offers: unknown): Record<string, unknown> | null {
  if (!offers) return null;
  if (Array.isArray(offers)) {
    const inStock = offers.find(
      (o) =>
        o &&
        typeof o === 'object' &&
        String((o as Record<string, unknown>).availability ?? '').toLowerCase().includes('instock'),
    );
    return ((inStock ?? offers[0]) as Record<string, unknown>) ?? null;
  }
  return typeof offers === 'object' ? (offers as Record<string, unknown>) : null;
}

function readImage(image: unknown, origin: string): string | null {
  if (typeof image === 'string') return resolveUrl(image, origin);
  if (Array.isArray(image)) {
    for (const item of image) {
      const r = readImage(item, origin);
      if (r) return r;
    }
    return null;
  }
  if (image && typeof image === 'object') {
    const rec = image as Record<string, unknown>;
    if (typeof rec.url === 'string') return resolveUrl(rec.url, origin);
    if (typeof rec.contentUrl === 'string') return resolveUrl(rec.contentUrl, origin);
  }
  return null;
}

function firstString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const v = obj[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return null;
}

export function safeOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}
