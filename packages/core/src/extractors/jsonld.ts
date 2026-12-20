import { decodeHtmlEntities, type ExtractedProductCandidate } from '../schema.ts';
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
  const productNodes: Record<string, unknown>[] = [];

  for (const entity of entities) {
    const types = readTypes(entity);
    if (types.some((t) => /(?:^|\/)(?:Organization|OnlineStore|Store)$/i.test(t))) {
      if (!orgName && typeof entity.name === 'string') orgName = decodeHtmlEntities(entity.name.trim());
      if (!orgLogo) orgLogo = readImage(entity.logo, origin);
    }
    if (types.some((t) => /(?:^|\/)BreadcrumbList$/i.test(t)) && Array.isArray(entity.itemListElement)) {
      for (const crumb of entity.itemListElement) {
        if (crumb && typeof crumb === 'object') {
          const rec = crumb as Record<string, unknown>;
          const name =
            typeof rec.name === 'string'
              ? rec.name
              : rec.item && typeof rec.item === 'object' && typeof (rec.item as Record<string, unknown>).name === 'string'
                ? String((rec.item as Record<string, unknown>).name)
                : null;
          if (name && name.trim()) breadcrumbs.push(decodeHtmlEntities(name.trim()));
        }
      }
    }
    if (types.some((t) => /(?:^|\/)(?:Product|ProductGroup)$/i.test(t))) {
      productNodes.push(entity);
    }
  }

  if (productNodes.length === 0) {
    return { candidate: null, orgName, orgLogo, breadcrumbs, hasProductSchema: false };
  }

  // Score all Product/ProductGroup nodes so real PDP products beat review-widget stubs (e.g., Chumbak)
  const cleanPageUrl = pageUrl.split('?')[0]!.replace(/\/+$/, '').toLowerCase();
  let productNode = productNodes[0]!;
  let bestScore = -100;
  for (const node of productNodes) {
    let sc = 0;
    const offerObj = pickOffer(node.offers);
    const hasPrice = Boolean(offerObj && (offerObj.price !== undefined || offerObj.lowPrice !== undefined));
    if (hasPrice) sc += 50;
    if (Array.isArray(node.hasVariant) && node.hasVariant.length > 0) sc += 25;
    if (node.productID || node.sku || node.gtin || node.gtin13) sc += 15;
    const nodeName = typeof node.name === 'string' ? decodeHtmlEntities(node.name.trim()) : '';
    if (nodeName && (!orgName || nodeName.toLowerCase() !== orgName.toLowerCase())) sc += 20;
    const offerName = typeof offerObj?.name === 'string' ? offerObj.name.trim() : '';
    if (!nodeName && offerName) sc += 10;
    const nodeUrl = typeof node.url === 'string' ? node.url : typeof offerObj?.url === 'string' ? offerObj.url : '';
    if (nodeUrl) {
      const cleanNode = (resolveUrl(nodeUrl, origin) ?? nodeUrl).split('?')[0]!.replace(/\/+$/, '').toLowerCase();
      if (cleanNode === cleanPageUrl) sc += 30;
    }
    if (!hasPrice && !Array.isArray(node.hasVariant) && node.aggregateRating) sc -= 40;
    if (sc > bestScore) {
      bestScore = sc;
      productNode = node;
    }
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
    } else {
      const inStock = productNode.hasVariant.find((v) => {
        if (!v || typeof v !== 'object') return false;
        const vr = v as Record<string, unknown>;
        const vo = pickOffer(vr.offers);
        return String(vo?.availability ?? '').toLowerCase().includes('instock');
      });
      const chosen = inStock ?? productNode.hasVariant[0];
      if (typeof chosen === 'object' && chosen) {
        activeNode = { ...productNode, ...(chosen as Record<string, unknown>) };
      }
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
      ? decodeHtmlEntities(activeNode.brand.trim())
      : activeNode.brand && typeof activeNode.brand === 'object' && typeof (activeNode.brand as Record<string, unknown>).name === 'string'
        ? decodeHtmlEntities(String((activeNode.brand as Record<string, unknown>).name).trim())
        : null;

  const rawTitle =
    typeof activeNode.name === 'string' && activeNode.name.trim()
      ? activeNode.name.trim()
      : typeof offer?.name === 'string' && offer.name.trim()
        ? offer.name.trim()
        : null;
  const title = rawTitle ? decodeHtmlEntities(rawTitle) : null;

  // Recover image from sibling Product stub if winning node omits image
  const fallbackStubImage = productNodes.map((n) => readImage(n.image, origin)).find(Boolean) ?? null;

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
      title,
      brand,
      imageUrl: readImage(activeNode.image, origin) ?? fallbackStubImage,
      variantLabel: variantParts.length > 0 ? variantParts.join(' · ') : null,
      priceMinor: parsedPrice?.priceMinor ?? null,
      mrpMinor: parsedMrp && parsedPrice && parsedMrp.priceMinor > parsedPrice.priceMinor ? parsedMrp.priceMinor : null,
      currency: parsedPrice?.currency ?? offerCurrency ?? fallbackCurrency,
      quantity: 1,
      gtin,
      sku,
      schemaCategory: typeof activeNode.category === 'string' ? activeNode.category : null,
      breadcrumbs,
      description: typeof activeNode.description === 'string' ? decodeHtmlEntities(activeNode.description) : null,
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
  if (typeof image === 'string') {
    if (/no[-_]?image|blank\.gif|placeholder/i.test(image)) return null;
    return resolveUrl(image, origin);
  }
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
