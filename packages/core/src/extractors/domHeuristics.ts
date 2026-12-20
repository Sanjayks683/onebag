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

export function isAddToCartButton(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  if (!['button', 'a', 'input', 'div', 'span'].includes(tag)) return false;
  if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') {
    return false;
  }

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

export function extractSelectedVariant(root: Element | Document): string | null {
  const parts: string[] = [];
  const activeSelectors = [
    '[aria-pressed="true"]',
    '[aria-checked="true"]',
    '[aria-selected="true"]',
    'input[type="radio"]:checked + label',
    '[data-selected="true"]',
    '.size-btn.selected, .swatch.selected, .variant.active, .is-selected',
  ];
  for (const sel of activeSelectors) {
    const nodes = Array.from(root.querySelectorAll(sel));
    for (const node of nodes.slice(0, 4)) {
      const txt = (node.getAttribute('aria-label') || node.textContent || '').trim().replace(/\s+/g, ' ');
      if (txt && txt.length <= 28 && !parts.includes(txt) && !/tab|menu|home|bag|cart/i.test(txt)) {
        parts.push(txt);
      }
    }
    if (parts.length >= 2) break;
  }
  return parts.length > 0 ? parts.slice(0, 2).join(' · ') : null;
}

export function extractFromDom(
  doc: Document,
  pageUrl: string,
  clickedButton?: Element | null,
): ExtractedProductCandidate {
  const origin = safeOrigin(pageUrl);
  const card = clickedButton ? findCardScope(clickedButton) : null;
  const scope: Document | Element = card ?? doc;

  // Title
  const titleEl = card
    ? scope.querySelector('h2, h3, h4, [class*="title" i], [class*="name" i]')
    : scope.querySelector('h1, [data-testid*="product-title" i], [class*="product-title" i]');
  const title = titleEl?.textContent?.trim() || doc.title.split(/[|\-–—]/)[0]?.trim() || null;

  // Product URL (prefer card link for quick-add)
  let productUrl = pageUrl;
  if (card) {
    const cardLink = card.querySelector('a[href]')?.getAttribute('href');
    if (cardLink) productUrl = resolveUrl(cardLink, origin) ?? pageUrl;
  }

  // Price (skip <del>/<s>/line-through MRP nodes!)
  const fallbackCurrency = inferCurrencyFromOrigin(origin);
  let priceMinor: number | null = null;
  let mrpMinor: number | null = null;
  let currency = fallbackCurrency;

  const priceCandidates = Array.from(
    scope.querySelectorAll('[data-price], [itemprop="price"], [class*="price" i], [class*="mrp" i], del, s'),
  );
  for (const node of priceCandidates.slice(0, 24)) {
    const txt = (node.getAttribute('data-price') || node.getAttribute('content') || node.textContent || '').trim();
    if (!txt || txt.length > 36) continue;
    const tag = node.tagName.toLowerCase();
    const cls = typeof node.className === 'string' ? node.className : '';
    const isStrike =
      tag === 'del' ||
      tag === 's' ||
      /strike|mrp|original|compare[-_]?at|was[-_]?price|old[-_]?price/i.test(cls) ||
      Boolean(node.closest('del, s'));
    const parsed = parsePrice(txt, null, fallbackCurrency);
    if (!parsed) continue;
    if (isStrike) {
      if (!mrpMinor || parsed.priceMinor > mrpMinor) mrpMinor = parsed.priceMinor;
    } else if (!priceMinor) {
      priceMinor = parsed.priceMinor;
      currency = parsed.currency;
    }
  }

  // Image
  const imgs = Array.from(scope.querySelectorAll('img'));
  let bestImg: string | null = null;
  let bestScore = 0;
  for (const img of imgs.slice(0, 25)) {
    const src = img.currentSrc || img.getAttribute('src') || img.getAttribute('data-src') || '';
    if (!src || src.startsWith('data:image/svg')) continue;
    const w = img.naturalWidth || Number(img.getAttribute('width')) || 0;
    const h = img.naturalHeight || Number(img.getAttribute('height')) || 0;
    const alt = img.getAttribute('alt') ?? '';
    let score = 0;
    if (w >= 200 || h >= 200) score += 40;
    if (w > 0 && h >= w * 0.9) score += 15; // Portrait fashion photo bonus
    if (title && alt && alt.toLowerCase().includes(title.toLowerCase().slice(0, 12))) score += 30;
    if (/logo|icon|badge|sprite|payment|banner/i.test(`${src} ${alt}`)) score -= 60;
    if (score > bestScore) {
      bestScore = score;
      bestImg = resolveUrl(src, origin);
    }
  }

  const quantityInput = scope.querySelector('input[name*="qty" i], input[name*="quantity" i]') as HTMLInputElement | null;
  const qtyVal = quantityInput ? parseInt(quantityInput.value, 10) : 1;
  const quantity = Number.isFinite(qtyVal) && qtyVal >= 1 && qtyVal <= 20 ? qtyVal : 1;

  const { specsText, ingredientsRaw } = card ? { specsText: null, ingredientsRaw: null } : extractSpecsAndInci(doc);

  return {
    origin,
    productUrl,
    title,
    brand: scope.querySelector('[class*="brand" i], [itemprop="brand"]')?.textContent?.trim() ?? null,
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

export function extractSpecsAndInci(doc: Document): { specsText: string | null; ingredientsRaw: string | null } {
  const sections = Array.from(doc.querySelectorAll('section, details, dl, ul, p, div[class*="detail" i], div[class*="spec" i], div[class*="ingredient" i], div[class*="material" i], div[class*="composition" i]'));
  const specsChunks: string[] = [];
  let ingredientsRaw: string | null = null;

  for (const el of sections.slice(0, 120)) {
    const text = el.textContent?.trim().replace(/\s+/g, ' ') ?? '';
    if (!text || text.length < 10 || text.length > 2500) continue;
    if (!ingredientsRaw && /\b(aqua|water|glycerin|niacinamide|retinol|salicylic\s+acid|glycolic\s+acid|tocopherol)\b/i.test(text) && /,/.test(text) && text.length >= 25) {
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
    if (/\/(cart|bag|basket|checkout)(\b|\/|\?|$)/i.test(href) && !/add/i.test(href)) {
      return resolveUrl(href, origin);
    }
    if (/\b(view\s+bag|view\s+cart|shopping\s+bag|my\s+bag|my\s+cart)\b/i.test(label) && href && href !== '#') {
      return resolveUrl(href, origin);
    }
  }
  return `${origin}/cart`;
}
