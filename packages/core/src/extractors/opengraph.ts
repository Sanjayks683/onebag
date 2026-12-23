import { decodeHtmlEntities, type ExtractedProductCandidate } from '../schema.ts';
import { hasCurrencyToken, inferCurrencyFromOrigin, parsePrice } from './price.ts';
import { resolveUrl } from './logo.ts';
import { safeOrigin } from './jsonld.ts';
import { plainProductTitle } from './domHeuristics.ts';

function readMeta(doc: Document, selectors: string[]): string | null {
  for (const sel of selectors) {
    const el = doc.querySelector(sel);
    const val = el?.getAttribute('content')?.trim();
    if (val) return decodeHtmlEntities(val);
  }
  return null;
}

export function extractSiteNameFromMeta(doc: Document): string | null {
  return readMeta(doc, ['meta[property="og:site_name"]', 'meta[name="application-name"]']);
}

export function extractFromOpenGraph(doc: Document, pageUrl: string): ExtractedProductCandidate | null {
  const origin = safeOrigin(pageUrl);
  const ogType = readMeta(doc, ['meta[property="og:type"]'])?.toLowerCase() ?? '';
  // twitter:data1 is free text: blogs put "5 minutes" (reading time) there, which is not a ₹5 product
  const twitterData = readMeta(doc, ['meta[name="twitter:data1"]']);
  const priceRaw =
    readMeta(doc, ['meta[property="product:price:amount"]', 'meta[property="og:price:amount"]']) ??
    (twitterData && hasCurrencyToken(twitterData) ? twitterData : null);
  const currencyRaw = readMeta(doc, [
    'meta[property="product:price:currency"]',
    'meta[property="og:price:currency"]',
  ]);

  const rawTitle = readMeta(doc, ['meta[property="og:title"]', 'meta[name="twitter:title"]']);
  const title = rawTitle && plainProductTitle(rawTitle, doc.querySelector('h1')?.textContent);
  const imageRaw = readMeta(doc, ['meta[property="og:image:secure_url"]', 'meta[property="og:image"]', 'meta[name="twitter:image"]']);
  const brand = readMeta(doc, ['meta[property="product:brand"]', 'meta[property="og:brand"]']);
  const description = readMeta(doc, ['meta[property="og:description"]', 'meta[name="description"]']);
  const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute('href');

  const isProductMeta = ogType.includes('product') || Boolean(priceRaw);
  if (!isProductMeta && !doc.querySelector('[itemtype*="schema.org/Product" i]')) {
    return null;
  }

  const microPrice =
    doc.querySelector('[itemprop="price"]')?.getAttribute('content') ??
    doc.querySelector('[itemprop="price"]')?.textContent ??
    null;
  const microCurr = doc.querySelector('[itemprop="priceCurrency"]')?.getAttribute('content') ?? null;

  const fallbackCurrency = inferCurrencyFromOrigin(origin);
  const parsedPrice = parsePrice(
    priceRaw ?? microPrice,
    currencyRaw ?? microCurr,
    fallbackCurrency,
  );

  return {
    origin,
    productUrl: pickProductUrl(canonical ? resolveUrl(canonical, origin) : null, pageUrl),
    title: title ?? doc.querySelector('[itemprop="name"]')?.textContent?.trim() ?? null,
    brand: brand ?? doc.querySelector('[itemprop="brand"]')?.textContent?.trim() ?? null,
    imageUrl: imageRaw && !/no[-_]?image|blank\.gif|placeholder/i.test(imageRaw) ? resolveUrl(imageRaw, origin) : null,
    priceMinor: parsedPrice?.priceMinor ?? null,
    currency: parsedPrice?.currency ?? currencyRaw ?? microCurr ?? fallbackCurrency,
    quantity: 1,
    description,
    source: 'opengraph',
    confidence: parsedPrice ? 0.78 : 0.55,
  };
}

/** Misconfigured stores point every page's canonical link at the homepage, which would make all products one. */
function pickProductUrl(canonical: string | null, pageUrl: string): string {
  if (!canonical) return pageUrl;
  try {
    return new URL(canonical).pathname === '/' && new URL(pageUrl).pathname !== '/' ? pageUrl : canonical;
  } catch {
    return pageUrl;
  }
}
