import type { ExtractedProductCandidate } from '../schema.ts';
import { inferCurrencyFromOrigin, parsePrice } from './price.ts';
import { resolveUrl } from './logo.ts';
import { safeOrigin } from './jsonld.ts';

const ADD_VERBS_RE =
  /\b(add\s+to\s+(?:bag|cart|tote|basket|wardrobe|shopping\s+bag)|add\s+item|in\s+den\s+warenkorb|ajouter\s+au\s+panier|a[ñn]adir\s+a\s+la\s+(?:cesta|bolsa)|aggiungi\s+al\s+carrello|bag\s+it|add\s+bag)\b/i;

const NEGATIVE_VERBS_RE =
  /\b(wishlist|wish\s*list|save\s+for\s+later|favou?rite|compare|notify\s+me|address|promo|coupon|voucher|review|filter|gift\s+card\s+balance|sign\s*in|subscribe|newsletter|email)\b/i;

const PRICE_TOKEN_RE = /(?:₹|Rs\.?|\$|€|£|AED|¥)\s*\d[\d.,\s]*/i;

const SPECS_HEADING_RE = /(fabric|material|composition|care|ingredients?|inci|full\s+ingredients)/i;

/**
 * False for wrappers that merely CONTAIN a button. A click bubbles through every ancestor, and a product
 * section whose text includes "Add to cart" must not count as that button when its photo is clicked.
 */
function isSingleControl(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === 'button' || tag === 'input') return true;
  if (el.querySelector('button, input, select, textarea, a[href], img')) return tag === 'a' && !el.querySelector('button, input, select');
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim().length <= 60;
}

export function isAddToCartButton(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  if (!['button', 'a', 'input', 'div', 'span'].includes(tag)) return false;
  if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') {
    return false;
  }
  if (!isSingleControl(el)) return false;

  const label = [
    el.textContent?.trim() ?? '',
    el.getAttribute('value') ?? '',
    el.getAttribute('aria-label') ?? '',
    el.getAttribute('title') ?? '',
  ].join(' ');
  const attrs = [
    el.id ?? '',
    typeof el.className === 'string' ? el.className : '',
    el.getAttribute('name') ?? '',
    el.getAttribute('data-testid') ?? '',
    el.getAttribute('data-action') ?? '',
  ].join(' ');

  if (NEGATIVE_VERBS_RE.test(label) && !ADD_VERBS_RE.test(label)) return false;
  if (ADD_VERBS_RE.test(label)) return true;

  // Attribute-only match for icon buttons like quick-add bag buttons on cards
  if (/(?:add[-_]?to[-_]?(?:cart|bag|basket)|quick[-_]?add[-_]?(?:cart|bag)|atc[-_]?btn)/i.test(attrs)) {
    if (!NEGATIVE_VERBS_RE.test(attrs)) return true;
  }
  return false;
}

/** Traverse event.composedPath() so Shadow-DOM buttons are caught reliably. */
export function findAddToCartElement(event: Event): Element | null {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  for (const node of path) {
    if (node && typeof (node as Element).tagName === 'string') {
      const el = node as Element;
      if (isAddToCartButton(el)) return el;
      const closest = el.closest?.('button, a, input[type="submit"], [role="button"]');
      if (closest && isAddToCartButton(closest)) return closest;
    }
  }
  return null;
}

/** Walk up 6 ancestors / enclosing form to avoid firing on unrelated buttons (e.g. "Add item" in SaaS). */
export function passesProximityGuard(button: Element, hasProductSchema: boolean): boolean {
  if (hasProductSchema) return true;
  const form = button.closest('form');
  if (form && (PRICE_TOKEN_RE.test(form.textContent ?? '') || form.querySelector('input[name*="qty" i], input[name*="quantity" i], select[name*="size" i]'))) {
    return true;
  }
  let cur: Element | null = button;
  for (let i = 0; i < 6 && cur; i += 1) {
    cur = cur.parentElement;
    if (!cur) break;
    const text = cur.textContent ?? '';
    if (PRICE_TOKEN_RE.test(text)) return true;
    if (cur.querySelector('[data-price], [itemprop="price"], [class*="price" i], [class*="size" i], [class*="swatch" i]')) {
      return true;
    }
  }
  return false;
}

/** Detect if a clicked button sits inside a product listing card (Quick-Add) rather than a PDP. */
export function findCardScope(button: Element): Element | null {
  let cur: Element | null = button.parentElement;
  for (let i = 0; i < 6 && cur; i += 1) {
    // Some themes wrap the whole product page in <article>; its h1 gives it away
    if (cur.querySelector('h1')) return null;
    const tag = cur.tagName.toLowerCase();
    const cls = typeof cur.className === 'string' ? cur.className : '';
    const testId = cur.getAttribute('data-testid') ?? '';
    if (
      tag === 'article' ||
      tag === 'li' ||
      /(product[-_]?card|product[-_]?tile|grid[-_]?item|item[-_]?card|plp[-_]?card)/i.test(`${cls} ${testId}`)
    ) {
      const linkCount = cur.querySelectorAll('a[href]').length;
      if (linkCount > 0 && linkCount <= 6) return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}

const VARIANT_NOISE_RE =
  /^(go\s+to|slide|item\s+\d|image\s+\d|\d+\s*(?:of|\/)\s*\d+|pairs?\s+well|you\s+may\s+also|details?|description|reviews?|shipping|returns?|faq|ingredients?|how\s+to\s+use|benefits?|overview|features?|tabs?|menu|home|bag|cart|search|account|wishlist|close|next|prev|previous|play|pause|mute|unmute|fullscreen|off|on)$/i;

const VARIANT_NOISE_SUBSTR_RE =
  /(?:captions?|subtitles?|descriptions?|audio\s+desc)\s+(?:off|on)|keyboard\s+shortcut|playback\s+speed|go\s+to\s+item|slide\s+\d|\d+\s+of\s+\d+/i;

const TITLE_NOISE_RE =
  /^(?:product\s+summary\s+presents|keyboard\s+shortcut|skip\s+to\b|main\s+content\b|search\s+results?\b)/i;

function isScreenReaderOnly(el: Element): boolean {
  const cls = typeof el.className === 'string' ? el.className : '';
  if (/(?:^|\s)(?:sr-only|visually-hidden|a-offscreen|screen-reader-text|skip-link)(?:\s|$)/i.test(cls)) {
    return true;
  }
  if (el.getAttribute('aria-hidden') === 'true') return true;
  const style = (el.getAttribute('style') || '').toLowerCase();
  if (/display\s*:\s*none|visibility\s*:\s*hidden/.test(style)) return true;
  return false;
}

export function extractSelectedVariant(root: Element | Document): string | null {
  const parts: string[] = [];
  const activeSelectors = [
    'input[type="radio"]:checked + label',
    '.size-btn.selected, .swatch.selected, .variant.active, .is-selected',
    '[aria-checked="true"]',
    '[aria-pressed="true"]',
    '[aria-selected="true"]',
    '[data-selected="true"]',
  ];
  for (const sel of activeSelectors) {
    const nodes = Array.from(root.querySelectorAll(sel));
    for (const node of nodes.slice(0, 12)) {
      if (isScreenReaderOnly(node)) continue;
      if (
        node.closest(
          'header, nav, footer, [role="tablist"], [role="menu"], [class*="carousel" i], [class*="slider" i], [class*="dots" i], [class*="pagination" i], [class*="recommend" i], [class*="upsell" i], [class*="accordion" i], [class*="vjs-" i], [class*="video-js" i], [class*="video-player" i], [class*="player" i], [class*="caption" i], [class*="subtitle" i], [class*="media-control" i]',
        )
      ) {
        continue;
      }
      const rawTxt = (node.getAttribute('aria-label') || node.textContent || '').trim().replace(/\s+/g, ' ');
      const cleaned = rawTxt
        .replace(/^(?:select|choose|pick)\s+/i, '')
        .replace(/\s+(?:color|colour|shade|size)\s*$/i, '')
        .replace(/,\s*selected$/i, '')
        .trim();
      if (
        cleaned &&
        cleaned.length <= 28 &&
        !VARIANT_NOISE_RE.test(cleaned) &&
        !VARIANT_NOISE_SUBSTR_RE.test(cleaned) &&
        !parts.some((p) => p.toLowerCase() === cleaned.toLowerCase())
      ) {
        parts.push(cleaned);
      }
    }
    if (parts.length >= 2) break;
  }
  return parts.length > 0 ? parts.slice(0, 2).join(' · ') : null;
}

function extractBestTitle(scope: Document | Element, doc: Document, isCard: boolean): string | null {
  const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  const candidates = isCard
    ? Array.from(scope.querySelectorAll('h2, h3, h4, [class*="title" i], [class*="name" i]'))
    : Array.from(
        scope.querySelectorAll(
          '#productTitle, [itemprop="name"], [data-testid*="product-title" i], [class*="product-title" i], [class*="product__title" i], h1',
        ),
      );
  for (const el of candidates) {
    if (isScreenReaderOnly(el)) continue;
    if (!isCard && el.closest('header, nav, footer, [role="dialog"], [class*="a11y" i], [class*="skip" i]')) {
      continue;
    }
    const txt = clean(el.textContent);
    if (!txt || txt.length < 3) continue;
    if (TITLE_NOISE_RE.test(txt)) continue;
    return txt;
  }
  // Split only on separators with spaces around them, so "T-Shirt | Brand" doesn't become "T"
  const fallback = clean(doc.title.split(/\s*\|\s*|\s+[-–—]\s+/)[0]);
  return fallback && !TITLE_NOISE_RE.test(fallback) ? fallback : null;
}

export function extractFromDom(
  doc: Document,
  pageUrl: string,
  clickedButton?: Element | null,
): ExtractedProductCandidate {
  const origin = safeOrigin(pageUrl);
  const card = clickedButton ? findCardScope(clickedButton) : null;
  const scope: Document | Element = card ?? doc;

  // Title (skip screen-reader-only / accessibility shortcut headings like Amazon's hidden h1)
  const title = extractBestTitle(scope, doc, Boolean(card));

  // Product URL (prefer card image/product link for quick-add)
  let productUrl = pageUrl;
  if (card) {
    const anchors = Array.from(card.querySelectorAll('a[href]'));
    const preferred =
      anchors.find((a) => /\/(products?|p|dp)\//i.test(a.getAttribute('href') ?? '')) ??
      anchors.find((a) => Boolean(a.querySelector('img'))) ??
      anchors[0];
    const cardLink = preferred?.getAttribute('href');
    if (cardLink) productUrl = resolveUrl(cardLink, origin) ?? pageUrl;
  }

  // Price (skip <del>/<s>/line-through MRP nodes and promo/cashback/EMI text!)
  const fallbackCurrency = inferCurrencyFromOrigin(origin);
  let priceMinor: number | null = null;
  let mrpMinor: number | null = null;
  let currency = fallbackCurrency;

  const NON_PRICE_RE = /\b(save|off|cashback|earn|emi|\/mo|per\s*month|free\s*shipping|above|minimum|min\.?\s*order|with\s*code|coupon|discount)\b/i;

  const priceCandidates = Array.from(
    scope.querySelectorAll('[itemprop="price"], [class*="price" i], [class*="mrp" i], [data-price], del, s'),
  );
  const mainPrices = card ? priceCandidates : priceCandidates.filter((n) => !n.closest(OUTSIDE_PRODUCT_SEL));
  for (const node of mainPrices.slice(0, 24)) {
    const formattedTxt = (node.getAttribute('content') || readPriceText(node)).trim();
    const dataPriceAttr = node.getAttribute('data-price')?.trim() || '';
    const txt = formattedTxt && /(?:₹|Rs\.?|\$|€|£|AED|¥|\d)/i.test(formattedTxt) ? formattedTxt : dataPriceAttr;
    if (!txt || txt.length > 36 || NON_PRICE_RE.test(txt)) continue;
    const tag = node.tagName.toLowerCase();
    const cls = typeof node.className === 'string' ? node.className : '';
    const isStrike =
      tag === 'del' ||
      tag === 's' ||
      /strike|mrp|original|compare[-_]?at|was[-_]?price|old[-_]?price/i.test(cls) ||
      Boolean(node.closest('del, s, [data-a-strike="true"]'));
    const parsed = parsePrice(txt, null, fallbackCurrency);
    if (!parsed) continue;
    if (isStrike) {
      if (!mrpMinor || parsed.priceMinor > mrpMinor) mrpMinor = parsed.priceMinor;
    } else if (!priceMinor) {
      priceMinor = parsed.priceMinor;
      currency = parsed.currency;
    }
  }

  // Image — pick highest-res real product photo (supports srcset, picture>source, data-zoom-image, lazy attrs)
  const imgCandidates: Array<{ url: string; score: number }> = [];
  const pictureSources = Array.from(scope.querySelectorAll('picture source[srcset]'));
  for (const source of pictureSources.slice(0, 12)) {
    if (source.closest('header, nav, footer')) continue;
    const best = pickLargestFromSrcset(source.getAttribute('srcset'));
    const normalized = best ? normalizeTemplateImageUrl(best.url) : null;
    const resolved = normalized ? resolveUrl(normalized, origin) : null;
    if (resolved && !/logo|icon|badge|sprite|payment|avatar|placeholder|lqip|no[-_]?image|blank\.gif/i.test(resolved)) {
      imgCandidates.push({ url: resolved, score: 42 + Math.min(best?.width ?? 0, 1200) / 30 });
    }
  }

  const imgs = Array.from(scope.querySelectorAll('img'));
  for (const img of imgs.slice(0, 30)) {
    if (img.closest('header, nav, footer')) continue;
    const srcsetBest = pickLargestFromSrcset(img.getAttribute('srcset') || img.getAttribute('data-srcset'));
    const rawCandidate =
      img.getAttribute('data-zoom-image') ||
      img.getAttribute('data-large_image') ||
      img.getAttribute('data-original') ||
      srcsetBest?.url ||
      img.currentSrc ||
      img.getAttribute('src') ||
      img.getAttribute('data-src') ||
      '';
    const rawSrc = normalizeTemplateImageUrl(rawCandidate) ?? '';
    if (!rawSrc || rawSrc.startsWith('data:image/svg') || /^data:image\/gif/i.test(rawSrc)) continue;
    const alt = img.getAttribute('alt') ?? '';
    if (/logo|icon|badge|sprite|payment|avatar|banner|trust|seal|star|placeholder|lqip|no[-_]?image|blank\.gif/i.test(`${rawSrc} ${alt}`)) {
      continue;
    }
    const w = srcsetBest?.width || img.naturalWidth || Number(img.getAttribute('width')) || 0;
    const h = img.naturalHeight || Number(img.getAttribute('height')) || 0;
    if (w > 0 && w < 80 && h > 0 && h < 80) continue;

    let score = 0;
    if (w >= 400 || h >= 400) score += 55;
    else if (w >= 180 || h >= 180) score += 38;
    else score += 15;
    if (w > 0 && h >= w * 0.85) score += 15; // Portrait / square fashion product photo
    if (title && alt && alt.toLowerCase().includes(title.toLowerCase().slice(0, 12))) score += 35;
    if (img.getAttribute('data-zoom-image') || img.getAttribute('data-large_image')) score += 25;
    if (img.closest('[class*="gallery" i], [class*="carousel" i], [class*="product-media" i], [class*="product-image" i]')) {
      score += 20;
    }
    const resolved = resolveUrl(rawSrc, origin);
    if (resolved) imgCandidates.push({ url: resolved, score });
  }

  imgCandidates.sort((a, b) => b.score - a.score);
  const bestImg = imgCandidates[0]?.url ?? null;

  const quantityInput = scope.querySelector('input[name*="qty" i], input[name*="quantity" i]') as HTMLInputElement | null;
  const qtyVal = quantityInput ? parseInt(quantityInput.value, 10) : 1;
  const quantity = Number.isFinite(qtyVal) && qtyVal >= 1 && qtyVal <= 20 ? qtyVal : 1;

  const { specsText, ingredientsRaw } = card ? { specsText: null, ingredientsRaw: null } : extractSpecsAndInci(doc);

  return {
    origin,
    productUrl,
    title,
    brand: extractBrand(scope),
    imageUrl: bestImg,
    variantLabel: extractSelectedVariant(scope),
    priceMinor,
    mrpMinor: mrpMinor && priceMinor && mrpMinor > priceMinor ? mrpMinor : null,
    currency,
    quantity,
    specsText,
    ingredientsRaw,
    source: 'dom',
    confidence: priceMinor && title ? 0.68 : 0.45,
  };
}

/** Brand name shown with the product, skipping section headings such as "From the Brand". */
function extractBrand(scope: Document | Element): string | null {
  for (const el of Array.from(scope.querySelectorAll('[itemprop="brand"], #bylineInfo, [class*="brand" i]')).slice(0, 12)) {
    if (el.closest('header, nav, footer')) continue;
    const text = (el.getAttribute('content') || el.textContent || '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^(?:brand\s*:?\s+|visit\s+the\s+)/i, '')
      .replace(/\s+store$/i, '')
      .trim();
    if (!text || text.length > 40 || /^(?:from|about|more|shop|explore|see|view|our|all)\b/i.test(text) || /^brands?$/i.test(text)) continue;
    return text;
  }
  return null;
}

const OUTSIDE_PRODUCT_SEL =
  'header, nav, footer, [class*="recommend" i], [class*="upsell" i], [class*="related" i], [class*="recently" i], [class*="mini-cart" i], [class*="cart-drawer" i]';
const STRUCK_PRICE_SEL =
  'del, s, strike, [data-a-strike="true"], [class*="strike" i], [class*="compare" i], [class*="original" i], [class*="was-price" i], [class*="old-price" i], [class*="mrp" i]';
const SR_ONLY_SEL = '.sr-only, .visually-hidden, .screen-reader-text';

/**
 * Text of a price element without the crossed-out price nested inside it. In "<p class=price><del>₹2,990</del>
 * <ins>₹1,990</ins></p>" the first number is the old price, not what the shopper pays.
 */
function readPriceText(node: Element): string {
  if (!node.querySelector(`${STRUCK_PRICE_SEL}, ${SR_ONLY_SEL}`)) return node.textContent ?? '';
  const copy = node.cloneNode(true) as Element;
  copy.querySelectorAll(STRUCK_PRICE_SEL).forEach((n) => n.remove());
  const withLabels = copy.textContent ?? '';
  copy.querySelectorAll(SR_ONLY_SEL).forEach((n) => n.remove());
  const visible = copy.textContent ?? '';
  return /\d/.test(visible) ? visible : withLabels;
}

function normalizeTemplateImageUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let url = raw.trim();
  if (/\{width\}/i.test(url)) url = url.replace(/\{width\}/gi, '800');
  if (/\{height\}/i.test(url) || /\{[a-z_]+\}/i.test(url)) return null;
  return url;
}

export function pickLargestFromSrcset(srcset: string | null | undefined): { url: string; width: number } | null {
  if (!srcset) return null;
  let best: { url: string; width: number } | null = null;
  for (const part of srcset.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const pieces = trimmed.split(/\s+/);
    const url = pieces[0];
    if (!url || url.startsWith('data:')) continue;
    const desc = pieces[1] ?? '';
    const wMatch = desc.match(/^(\d+)w$/i);
    const xMatch = desc.match(/^(\d+(?:\.\d+)?)x$/i);
    const width = wMatch ? Number(wMatch[1]) : xMatch ? Number(xMatch[1]) * 400 : 100;
    if (!best || width > best.width) best = { url, width };
  }
  return best;
}

export function extractSpecsAndInci(doc: Document): { specsText: string | null; ingredientsRaw: string | null } {
  const sections = Array.from(doc.querySelectorAll('section, details, dl, ul, p, div[class*="detail" i], div[class*="spec" i], div[class*="ingredient" i], div[class*="material" i], div[class*="composition" i]'));
  const specsChunks: string[] = [];
  let ingredientsRaw: string | null = null;

  for (const el of sections.slice(0, 120)) {
    const text = el.textContent?.trim().replace(/\s+/g, ' ') ?? '';
    if (!text || text.length < 10 || text.length > 2500) continue;
    if (!ingredientsRaw && (text.match(/,/g)?.length ?? 0) >= 2 && !/\b(?:machine|hand)\s+wash|\bbleach\b|\btumble\b/i.test(text) && /\b(aqua|water|glycerin|niacinamide|retinol|salicylic\s+acid|glycolic\s+acid|tocopherol)\b/i.test(text) && /,/.test(text) && text.length >= 25) {
      ingredientsRaw = text.slice(0, 1800);
    }
    if (SPECS_HEADING_RE.test(text) && /\d{1,3}\s*%|\b(cotton|polyester|linen|silk|wool|nylon|viscose|elastane)\b/i.test(text)) {
      specsChunks.push(text.slice(0, 500));
    }
    if (specsChunks.length >= 3 && ingredientsRaw) break;
  }

  return {
    specsText: specsChunks.length > 0 ? specsChunks.join(' | ') : null,
    ingredientsRaw,
  };
}

/** Read current cart badge count from header icons for Tier-3 confirmation. */
export function readCartBadgeCount(doc: Document): number | null {
  const selectors = [
    '[data-testid*="cart-count" i]',
    '[data-testid*="bag-count" i]',
    '[class*="cart-count" i]',
    '[class*="bag-count" i]',
    '[class*="cart-badge" i]',
    '[aria-label*="bag" i]',
    '[aria-label*="cart" i]',
  ];
  for (const sel of selectors) {
    const nodes = Array.from(doc.querySelectorAll(sel));
    for (const node of nodes.slice(0, 8)) {
      const txt = `${node.getAttribute('aria-label') ?? ''} ${node.textContent ?? ''}`.trim();
      // "Add to bag · ₹1,299" is a button, not a counter
      if (ADD_VERBS_RE.test(txt) || PRICE_TOKEN_RE.test(txt)) continue;
      const m = txt.match(/(?:^|\D)(\d{1,3})(?:\D|$)/);
      if (m) {
        const n = Number(m[1]);
        if (n >= 0 && n <= 99) return n;
      }
    }
  }
  return null;
}

export function findCartUrl(doc: Document, origin: string, platform: string): string | null {
  if (platform === 'shopify') return `${origin}/cart`;
  const links = Array.from(doc.querySelectorAll('a[href]'));
  for (const link of links) {
    const href = link.getAttribute('href') ?? '';
    const label = `${link.textContent ?? ''} ${link.getAttribute('aria-label') ?? ''}`;
    if (/\/(cart|bag|basket|checkout)(\/|\?|#|$)/i.test(href) && !/add|remove|change/i.test(href)) {
      return resolveUrl(href, origin);
    }
    if (/\b(view\s+bag|view\s+cart|shopping\s+bag|my\s+bag|my\s+cart)\b/i.test(label) && href && href !== '#') {
      return resolveUrl(href, origin);
    }
  }
  return `${origin}/cart`;
}

const REMOVE_VERBS_RE = /\b(remove|delete|discard|clear\s+cart|empty\s+bag|empty\s+cart)\b/i;
const CART_CONTAINER_SEL =
  '[class*="cart" i], [class*="bag" i], [class*="basket" i], [class*="drawer" i], [class*="mini-cart" i], [role="dialog"]';

export function isCartPagePath(pathname: string): boolean {
  return /^(?:\/[a-z]{2}(?:[-_][a-z]{2})?){0,2}(?:\/shop)?\/(?:cart|bag|basket|shopping[-_]?bag|checkout\/cart)\/?$/i.test(pathname);
}

export function isThankYouPath(pathname: string): boolean {
  if (/\/(?:products?|p|collections?|shop)\//i.test(pathname)) return false;
  // WooCommerce appends the order number (/checkout/order-received/1234/), Magento nests under /onepage/
  return /\/(?:thank[-_]?you|order[-_]?(?:confirm(?:ed|ation)?|success|complete|received)|checkout\/(?:onepage\/)?success)(?:\/[\w-]*\d[\w-]*)?\/?$/i.test(
    pathname,
  );
}

/**
 * Stable id of an order page, or null when its URL carries none (plain "/thank-you"): without an id, two orders
 * can't be told apart and skipping the second one would be wrong.
 */
export function orderKeyFromUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const id = `${u.pathname}${u.search}`.toLowerCase();
    return /\d{3,}|[0-9a-f]{12,}/.test(id) ? id : null;
  } catch {
    return null;
  }
}

const CART_LINE_SEL =
  'input[name^="updates" i], input[name*="quantity" i], [class*="cart-item" i] a[href], [class*="cart__item" i] a[href], [class*="line-item" i] a[href], [data-cart-item]';

/** Rendered text only. `innerText` skips CSS-hidden content; the fallback covers DOMs without layout. */
function visibleText(el: Element | null): string {
  if (!el) return '';
  const rendered = (el as HTMLElement).innerText;
  if (typeof rendered === 'string') return rendered;
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('[hidden], [aria-hidden="true"], template, script, style').forEach((n) => n.remove());
  return copy.textContent ?? '';
}

/** True only when a dedicated /cart page clearly renders an empty-cart message with no positive badge. */
export function isExplicitEmptyCartPage(doc: Document, pathname: string): boolean {
  if (!isCartPagePath(pathname)) return false;
  const badge = readCartBadgeCount(doc);
  if (badge !== null && badge > 0) return false;
  const area = doc.querySelector('main, [class*="cart" i], [class*="bag" i]') ?? doc.body;
  // Many themes always ship the "cart is empty" text and hide it with CSS while there are items
  if (area?.querySelector(CART_LINE_SEL)) return false;
  const text = visibleText(area).replace(/\s+/g, ' ').slice(0, 6000);
  if (
    /\b(?:your\s+(?:cart|bag|basket|shopping\s+bag)\s+is\s+(?:currently\s+)?empty|no\s+items\s+in\s+your\s+(?:cart|bag|basket)|0\s+items?\s+in\s+your\s+(?:cart|bag)|nothing\s+in\s+your\s+bag)\b/i.test(
      text,
    )
  ) {
    return true;
  }
  return false;
}

export function isRemoveFromCartButton(el: Element | null, pathname: string): boolean {
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  if (!['button', 'a', 'input', 'span'].includes(tag)) return false;
  const inCartContext = isCartPagePath(pathname) || Boolean(el.closest(CART_CONTAINER_SEL));
  if (!inCartContext) return false;

  const label = [
    el.textContent?.trim() ?? '',
    el.getAttribute('aria-label') ?? '',
    el.getAttribute('title') ?? '',
    el.getAttribute('data-testid') ?? '',
    typeof el.className === 'string' ? el.className : '',
    el.getAttribute('href') ?? '',
  ].join(' ');

  if (
    REMOVE_VERBS_RE.test(label) &&
    !/remove[\s_-]?(?:coupon|promo|voucher|code|discount|filter|address|gift|note)/i.test(label)
  ) {
    return true;
  }
  return /\/cart\/change.*quantity=0|cart-remove|remove-item/i.test(label);
}

export function isCartDecrementButton(el: Element | null, pathname: string): boolean {
  if (!el) return false;
  // A row holding both − and + also contains "Decrease quantity": only the button itself counts
  if (!isSingleControl(el)) return false;
  const inCartContext = isCartPagePath(pathname) || Boolean(el.closest(CART_CONTAINER_SEL));
  if (!inCartContext) return false;
  const label = [
    el.textContent?.trim() ?? '',
    el.getAttribute('aria-label') ?? '',
    el.getAttribute('title') ?? '',
    el.getAttribute('name') ?? '',
  ].join(' ').trim();
  return /^(?:-|−|–)$/.test(el.textContent?.trim() ?? '') || /\b(decrease|minus|decrement)\s*(?:qty|quantity)?\b/i.test(label);
}

export function findCartActionElement(
  event: Event,
  pathname: string,
): { el: Element; action: 'remove' | 'decrement' } | null {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  for (const node of path) {
    if (!node || typeof (node as Element).tagName !== 'string') continue;
    const el = node as Element;
    if (isRemoveFromCartButton(el, pathname)) return { el, action: 'remove' };
    if (isCartDecrementButton(el, pathname)) return { el, action: 'decrement' };
    const closest = el.closest?.('button, a, [role="button"]');
    if (closest) {
      if (isRemoveFromCartButton(closest, pathname)) return { el: closest, action: 'remove' };
      if (isCartDecrementButton(closest, pathname)) return { el: closest, action: 'decrement' };
    }
  }
  return null;
}

export function extractCartRowHints(
  el: Element,
  pageUrl: string,
): { title: string | null; variantLabel: string | null; productUrl: string | null; sku: string | null; removeAll: boolean } {
  const origin = safeOrigin(pageUrl);
  const fullLabel = `${el.textContent ?? ''} ${el.getAttribute('aria-label') ?? ''}`;
  if (/\b(clear\s+cart|empty\s+(?:bag|cart)|remove\s+all)\b/i.test(fullLabel)) {
    return { title: null, variantLabel: null, productUrl: null, sku: null, removeAll: true };
  }

  const row = el.closest(
    'li, tr, [class*="cart-item" i], [class*="cart__item" i], [class*="line-item" i], [class*="bag-item" i], [class*="mini-cart-item" i], [data-cart-item], [data-key], [data-line-item-key]',
  );
  if (!row) return { title: null, variantLabel: null, productUrl: null, sku: null, removeAll: false };

  const productAnchor = Array.from(row.querySelectorAll('a[href]')).find(
    (a) => !/remove|delete|cart\/change/i.test(a.getAttribute('href') ?? '') && (a.textContent?.trim().length ?? 0) >= 3,
  );
  const rawHref = productAnchor?.getAttribute('href') ?? null;
  const titleEl =
    row.querySelector('[class*="title" i], [class*="name" i], h3, h4') ?? productAnchor ?? null;
  const variantEl = row.querySelector('[class*="variant" i], [class*="size" i], [class*="option" i], dd');
  const sku =
    row.getAttribute('data-variant-id') ||
    row.getAttribute('data-sku') ||
    row.getAttribute('data-key') ||
    el.getAttribute('data-variant-id') ||
    el.getAttribute('data-key') ||
    null;

  return {
    title: titleEl?.textContent?.trim().replace(/\s+/g, ' ').slice(0, 120) || null,
    variantLabel: variantEl?.textContent?.trim().replace(/\s+/g, ' ').slice(0, 48) || null,
    productUrl: rawHref ? resolveUrl(rawHref, origin) : null,
    sku: sku?.trim() || null,
    removeAll: false,
  };
}
