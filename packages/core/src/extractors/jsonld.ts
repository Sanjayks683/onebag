import { decodeHtmlEntities, type ExtractedProductCandidate, type ItemAvailability } from '../schema.ts';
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

  const fallbackCurrency = inferCurrencyFromOrigin(origin);
  const parsedOfferMinor = (o: Record<string, unknown> | null | undefined): number | null => {
    if (!o || o.price === undefined) return null;
    const curr = typeof o.priceCurrency === 'string' ? o.priceCurrency : null;
    return parsePrice(o.price as string | number, curr, fallbackCurrency)?.priceMinor ?? null;
  };

  // If ProductGroup has variants, let an explicit selectedVariantHint beat a stale ?variant= URL param
  let activeNode = productNode;
  let variantIsKnown = true;
  let priceVaries = false;
  if (Array.isArray(productNode.hasVariant) && productNode.hasVariant.length > 0) {
    const variants = productNode.hasVariant.filter((v): v is Record<string, unknown> => Boolean(v) && typeof v === 'object');
    const urlVariant = readVariantParam(pageUrl);
    const matched =
      (selectedVariantHint?.trim() ? variants.find((v) => variantMatchesHint(v, selectedVariantHint)) : undefined) ||
      (urlVariant ? variants.find((v) => variantHasId(v, urlVariant)) : undefined);
    const inStock = variants.find((v) => String(pickOffer(v.offers)?.availability ?? '').toLowerCase().includes('instock'));
    const chosen = matched || inStock || variants[0];
    if (chosen) activeNode = { ...productNode, ...chosen };
    // Falling back to some in-stock size is fine for the price, but it is not the size the shopper picked
    variantIsKnown = Boolean(matched) || variants.length === 1;
    const prices = new Set(variants.map((v) => parsedOfferMinor(pickOffer(v.offers))).filter((p): p is number => p !== null));
    priceVaries = !variantIsKnown && prices.size > 1;
  }

  const offerPick = pickOfferWithHint(activeNode.offers, selectedVariantHint);
  const offer = offerPick.offer;
  if (Array.isArray(activeNode.offers) && !offerPick.matchedHint) {
    const offerPrices = new Set(
      activeNode.offers
        .map((o) => parsedOfferMinor(o && typeof o === 'object' ? (o as Record<string, unknown>) : null))
        .filter((p): p is number => p !== null),
    );
    priceVaries ||= offerPrices.size > 1;
  }
  const priceSpecs = (Array.isArray(offer?.priceSpecification) ? offer?.priceSpecification : [offer?.priceSpecification]).filter(
    (p): p is Record<string, unknown> => Boolean(p) && typeof p === 'object',
  );
  const isListPrice = (p: Record<string, unknown>) => /list|msrp|srp|strikethrough|regular/i.test(String(p.priceType ?? ''));
  const salePrice = priceSpecs.find((p) => !isListPrice(p) && p.price !== undefined);
  const listPrice = priceSpecs.find((p) => isListPrice(p) && p.price !== undefined);
  const specCurrency = [salePrice, listPrice].map((p) => p?.priceCurrency).find((c): c is string => typeof c === 'string');
  const offerCurrency = typeof offer?.priceCurrency === 'string' ? offer.priceCurrency : (specCurrency ?? null);

  if (offer?.price === undefined && offer?.lowPrice !== undefined && offer.highPrice !== undefined) {
    const low = parsePrice(offer.lowPrice as string | number, offerCurrency, fallbackCurrency);
    const high = parsePrice(offer.highPrice as string | number, offerCurrency, fallbackCurrency);
    if (low && high) {
      priceVaries ||= low.priceMinor !== high.priceMinor;
    }
  }

  const parsedPrice = parsePrice(
    (offer?.price ?? offer?.lowPrice ?? salePrice?.price) as string | number | null | undefined,
    offerCurrency,
    fallbackCurrency,
  );

  // `highPrice` is the dearest variant (the 100 ml bottle), not a former price, so it must not show as a markdown
  const parsedMrp = listPrice ? parsePrice(listPrice.price as string | number, offerCurrency, fallbackCurrency) : null;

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

  // "XL, XXL, S, M" is everything the store has, not what the shopper picked
  const chosen = (v: unknown) => (typeof v === 'string' && v.trim() && !/[,;|]/.test(v) ? v.trim() : null);
  const size = chosen(activeNode.size);
  const variantParts = [chosen(activeNode.color), size && `Size ${size}`].filter(Boolean);
  const availability = parseAvailability(offer?.availability);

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
      variantLabel: variantIsKnown && variantParts.length > 0 ? variantParts.join(' · ') : null,
      priceMinor: parsedPrice?.priceMinor ?? null,
      priceVaries,
      mrpMinor: parsedMrp && parsedPrice && parsedMrp.priceMinor > parsedPrice.priceMinor ? parsedMrp.priceMinor : null,
      currency: parsedPrice?.currency ?? offerCurrency ?? fallbackCurrency,
      quantity: 1,
      gtin,
      sku,
      schemaCategory: typeof activeNode.category === 'string' ? activeNode.category : null,
      breadcrumbs,
      description: typeof activeNode.description === 'string' ? decodeHtmlEntities(activeNode.description) : null,
      ...(availability ? { availability } : {}),
      source: 'json-ld',
      confidence: parsedPrice ? 0.9 : 0.72,
    },
  };
}

function parseAvailability(raw: unknown): ItemAvailability | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const lower = raw.trim().toLowerCase();
  if (/(?:out[-_\s]?of[-_\s]?stock|sold[-_\s]?out|discontinued|unavailable|^oos$)/i.test(lower)) return 'out_of_stock';
  if (/(?:in[-_\s]?stock|instock|available|pre[-_\s]?order|limited[-_\s]?availability|online[-_\s]?only)/i.test(lower)) return 'in_stock';
  return 'unknown';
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

function readVariantParam(pageUrl: string): string | null {
  try {
    const params = new URL(pageUrl).searchParams;
    return params.get('variant') ?? params.get('variant_id') ?? params.get('sku');
  } catch {
    return null;
  }
}

function variantHasId(v: Record<string, unknown>, id: string): boolean {
  const offerUrl = pickOffer(v.offers)?.url;
  return [v.sku, v.productID, v['@id'], v.url, offerUrl].some((ref) => {
    const text = String(ref ?? '');
    return text === id || new RegExp(`[=/#]${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[&#/?])`).test(text);
  });
}

/** Whole-option match: hint "S" must not match "XS" or the "s" in "Navy Shirt". */
function variantMatchesHint(v: Record<string, unknown>, hint: string): boolean {
  const clean = (x: unknown) => String(x ?? '').toLowerCase().replace(/^(?:size|colou?r|shade)\s*:?\s*/, '').replace(/\s+/g, ' ').trim();
  const options = [clean(v.size), clean(v.color)].filter(Boolean);
  const wanted = hint.split(/[/·,|]/).map(clean).filter(Boolean);
  if (wanted.length === 0) return false;
  if (options.length > 0) return wanted.every((w) => options.includes(w));
  const name = ` ${clean(v.name).replace(/[^\p{L}\p{N}.]+/gu, ' ')} `;
  return wanted.every((w) => name.includes(` ${w.replace(/[^\p{L}\p{N}.]+/gu, ' ').trim()} `));
}

function readTypes(entity: Record<string, unknown>): string[] {
  const t = entity['@type'];
  if (typeof t === 'string') return [t];
  if (Array.isArray(t)) return t.filter((v): v is string => typeof v === 'string');
  return [];
}

function pickOffer(offers: unknown): Record<string, unknown> | null {
  return pickOfferWithHint(offers).offer;
}

function pickOfferWithHint(
  offers: unknown,
  selectedVariantHint?: string | null,
): { offer: Record<string, unknown> | null; matchedHint: boolean } {
  if (!offers) return { offer: null, matchedHint: false };
  if (Array.isArray(offers)) {
    const valid = offers.filter((o): o is Record<string, unknown> => Boolean(o) && typeof o === 'object');
    if (selectedVariantHint?.trim()) {
      const matched = valid.find((o) => variantMatchesHint(o, selectedVariantHint));
      if (matched) return { offer: matched, matchedHint: true };
    }
    const inStock = valid.find((o) => String(o.availability ?? '').toLowerCase().includes('instock'));
    return { offer: inStock ?? valid[0] ?? null, matchedHint: false };
  }
  return { offer: typeof offers === 'object' ? (offers as Record<string, unknown>) : null, matchedHint: false };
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
    if (typeof rec.url === 'string') return readImage(rec.url, origin);
    if (typeof rec.contentUrl === 'string') return readImage(rec.contentUrl, origin);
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

function readHtmlMeta(html: string, names: string[]): string | null {
  const wanted = new Set(names.map((n) => n.toLowerCase()));
  for (const tagMatch of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = tagMatch[0];
    const keyMatch = tag.match(/\b(?:property|name)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
    const key = (keyMatch?.[1] ?? keyMatch?.[2] ?? keyMatch?.[3] ?? '').trim().toLowerCase();
    if (!key || !wanted.has(key)) continue;
    const contentMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const val = (contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3] ?? '').trim();
    if (val) return decodeHtmlEntities(val);
  }
  return null;
}

/** Product data from a page's source text, for looking at a page without opening it. */
export function extractFromHtml(html: string, pageUrl: string, variantHint?: string | null): ExtractedProductCandidate | null {
  const scripts = Array.from(html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi), (m) => ({ textContent: m[1] }));
  const ldCandidate =
    scripts.length > 0
      ? extractFromJsonLd({ querySelectorAll: () => scripts } as unknown as Document, pageUrl, variantHint).candidate
      : null;

  const metaAvailability = parseAvailability(readHtmlMeta(html, ['product:availability', 'og:availability']));
  if (ldCandidate?.priceMinor) {
    return !ldCandidate.availability && metaAvailability ? { ...ldCandidate, availability: metaAvailability } : ldCandidate;
  }

  // Fallback to OpenGraph / product meta tags when JSON-LD is missing or lacks price
  const origin = safeOrigin(pageUrl);
  const fallbackCurrency = inferCurrencyFromOrigin(origin);
  const priceAmount = readHtmlMeta(html, ['product:price:amount', 'og:price:amount']);
  const priceCurrency = readHtmlMeta(html, ['product:price:currency', 'og:price:currency']);
  const parsedPrice = priceAmount ? parsePrice(priceAmount, priceCurrency, fallbackCurrency) : null;
  const ogTitle = readHtmlMeta(html, ['og:title', 'twitter:title']);
  const ogType = readHtmlMeta(html, ['og:type'])?.toLowerCase() ?? '';
  const ogImage = readHtmlMeta(html, ['og:image:secure_url', 'og:image']);
  const ogBrand = readHtmlMeta(html, ['product:brand', 'og:brand']);

  if (ldCandidate) {
    return {
      ...ldCandidate,
      priceMinor: parsedPrice?.priceMinor ?? ldCandidate.priceMinor,
      currency: parsedPrice?.currency ?? priceCurrency ?? ldCandidate.currency,
      title: ldCandidate.title ?? ogTitle,
      availability: ldCandidate.availability ?? metaAvailability,
    };
  }

  if (!parsedPrice && !(ogType.includes('product') && ogTitle)) {
    return null;
  }

  return {
    origin,
    productUrl: pageUrl,
    title: ogTitle,
    brand: ogBrand,
    imageUrl: ogImage ? readImage(ogImage, origin) : null,
    priceMinor: parsedPrice?.priceMinor ?? null,
    currency: parsedPrice?.currency ?? priceCurrency ?? fallbackCurrency,
    quantity: 1,
    ...(metaAvailability ? { availability: metaAvailability } : {}),
    source: 'opengraph',
    confidence: parsedPrice ? 0.78 : 0.55,
  };
}
