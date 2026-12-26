import type { ExtractedProductCandidate } from '../schema.ts';
import { CURRENCY_TOKEN_SOURCE, hasCurrencyToken, inferCurrencyFromOrigin, parsePrice } from './price.ts';
import { resolveUrl } from './logo.ts';
import { safeOrigin } from './jsonld.ts';
import { wordsOf } from './cartUrls.ts';
import { getStoreQuirk } from './storeQuirks.ts';

/**
 * Query `selector` across `root` and up to `maxShadowRoots` open Shadow DOM roots safely.
 * Skips OneBag's own toast host (`#onebag-toast-host`), preserves document order, and returns `[]` on invalid selectors.
 */
export function querySelectorAllDeep(
  root: Document | Element | ShadowRoot,
  selector: string,
  maxShadowRoots = 24,
): Element[] {
  const results: Element[] = [];
  const seen = new Set<Element>();
  const budget = Math.max(0, Math.floor(maxShadowRoots));
  let shadowCount = 0;

  const collect = (scope: Document | Element | ShadowRoot): void => {
    let direct: NodeListOf<Element>;
    try {
      direct = scope.querySelectorAll(selector);
    } catch {
      return;
    }
    for (let i = 0; i < direct.length; i += 1) {
      const el = direct[i]!;
      if (!seen.has(el)) {
        seen.add(el);
        results.push(el);
      }
    }
    if (shadowCount >= budget) return;

    if ('shadowRoot' in scope && scope.shadowRoot && (scope as Element).id !== 'onebag-toast-host') {
      shadowCount += 1;
      collect(scope.shadowRoot);
      if (shadowCount >= budget) return;
    }

    const stack: Element[] = [];
    const rootChildren = scope.children;
    for (let i = rootChildren.length - 1; i >= 0; i -= 1) {
      stack.push(rootChildren[i]!);
    }
    while (stack.length > 0 && shadowCount < budget) {
      const node = stack.pop()!;
      if (node.id === 'onebag-toast-host') continue;
      const sr = (node as HTMLElement).shadowRoot;
      if (sr) {
        shadowCount += 1;
        collect(sr);
        if (shadowCount >= budget) break;
      }
      const kids = node.children;
      for (let i = kids.length - 1; i >= 0; i -= 1) {
        stack.push(kids[i]!);
      }
    }
  };

  collect(root);
  return results;
}

/** "Add to bag" in the languages stores are commonly shown in. \b only knows Latin letters, so the others go without. */
const ADD_VERBS_RE = new RegExp(
  [
    String.raw`\b(?:add|move)\s+(?:(?:this|item|items|it|all|both|set|look|selected|\d{1,2})\s+){0,3}to\s+(?:(?:my|your|the)\s+)?(?:shopping\s+)?(?:bag|cart|tote|basket|trolley|wardrobe)\b`,
    String.raw`\b(?:add\s+item|bag\s+it|add\s+bag|add\s*-?to\s*-?(?:cart|bag))\b`,
    String.raw`\bin\s+(?:den\s+(?:warenkorb|einkaufswagen)|die\s+(?:einkaufstasche|tasche))\b`,
    String.raw`\bajouter\s+(?:au|à\s+mon)\s+(?:panier|sac)\b`,
    String.raw`\b(?:a[ñn]adir|agregar)\s+(?:al?|a\s+(?:la|tu|mi))\s+(?:cesta|carrito|bolsa)\b`,
    String.raw`\badicionar\s+(?:ao|à|na)\s+(?:carrinho|sacola|cesto|saco)\b`,
    String.raw`\baggiungi\s+al(?:la)?\s+(?:carrello|borsa|shopping\s+bag)\b`,
    String.raw`\b(?:in|toevoegen\s+aan)\s+(?:de\s+|je\s+)?(?:winkelwagen|winkelmand(?:je)?|winkeltas|shopping\s+bag)\b`,
    String.raw`\bdodaj\s+do\s+(?:koszyka|torby)\b`,
    String.raw`\bl[äa]gg\s+(?:till\s+)?i\s+(?:varukorg|kundvagn|väska)`,
    String.raw`\b(?:læg|legg|tilføj|føj)\s+(?:i|til)\s+\S*(?:kurv|vogn|taske)`,
    String.raw`\bsepete\s+ekle\b`,
    String.raw`\b(?:tambah(?:kan)?|masukkan)\s+ke\s+(?:keranjang|tas)\b`,
    String.raw`thêm\s+vào\s+giỏ|(?:^|\s)в\s+корзину|(?:カート|バッグ|買い物かご)に(?:入れる|追加)|加入(?:购物车|購物車|购物袋|購物袋)|(?:장바구니|쇼핑백)에?\s*(?:담기|추가)`,
    String.raw`(?:أضف|إضافة|اضف)\s+(?:إلى|الى)\s+(?:السلة|الحقيبة|عربة)|(?:कार्ट|बैग)\s+में\s+(?:जोड़ें|डालें)|(?:เพิ่ม|หยิบ)(?:ลง|ใส่)(?:ใน)?(?:ตะกร้า|รถเข็น|ถุง)`,
  ].join('|'),
  'i',
);

/** Labels that only sometimes mean "put it in my bag". They count once the store's bag shows the item. */
const MAYBE_ADD_RE = /^\s*(?:\+\s*)?(?:add|quick\s+(?:add|buy|shop)|buy\s*(?:it\s*)?now|grab\s+(?:it|now)|order\s+now|i\s+want\s+this)\s*(?:\+)?\s*$/i;

const NEGATIVE_VERBS_RE =
  /\b(wishlist|wish\s*list|save\s+for\s+later|favou?rite|compare|notify\s+me|address|promo|coupon|voucher|review|filter|gift\s+card\s+balance|sign\s*in|subscribe|newsletter|email)\b/i;

const PRICE_TOKEN_RE = new RegExp(
  `(?:${CURRENCY_TOKEN_SOURCE})\\s*\\d[\\d.,\\s]*|\\d[\\d.,\\s]*(?:${CURRENCY_TOKEN_SOURCE})`,
  'i',
);
const NEAREST_PRICE_RE = new RegExp(
  `^(?:(?:from|buy (?:at|for|now at)|now|price|only)\\s*:?\\s+)?(?:${CURRENCY_TOKEN_SOURCE})\\s?\\d[\\d.,\\s]*$|^\\d[\\d.,\\s]*\\s?(?:${CURRENCY_TOKEN_SOURCE}|kr)$`,
  'i',
);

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

/** 'sure' for a plain "Add to bag", 'maybe' for labels like "Add" or "Buy now". */
export function addButtonKind(el: Element | null): 'sure' | 'maybe' | null {
  if (isAddToCartButton(el)) return 'sure';
  if (!el || !/^(?:button|a|input|div|span)$/i.test(el.tagName) || (el as HTMLButtonElement).disabled || !isSingleControl(el)) return null;
  return MAYBE_ADD_RE.test(el.textContent?.trim() || el.getAttribute('value') || el.getAttribute('aria-label') || '') ? 'maybe' : null;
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
  return findAddButton(event)?.el ?? null;
}

export function findAddButton(event: Event): { el: Element; kind: 'sure' | 'maybe' } | null {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  for (const node of path) {
    if (node && typeof (node as Element).tagName === 'string') {
      const el = node as Element;
      for (const candidate of [el, el.closest?.('button, a, input[type="submit"], [role="button"]')]) {
        const kind = candidate ? addButtonKind(candidate) : null;
        if (candidate && kind) return { el: candidate, kind };
      }
    }
  }
  return null;
}

/** The button itself often tells when the add worked: "Add to bag" turns into "Added" or "Go to bag". */
export function saysAdded(label: string): boolean {
  return /^\W*(?:added\b(?!\s+tax)|(?:go|proceed)\s+to\s+(?:my\s+)?(?:bag|cart|basket)|view\s+(?:my\s+)?(?:bag|cart|basket)|(?:already\s+)?in\s+(?:your\s+|my\s+)?(?:bag|cart|basket)\b)/i.test(label.trim());
}

const ADDED_NOTICE_RE =
  /\b(?:added|moved)\s+(?:\w+\s+){0,2}to\s+(?:your\s+|my\s+|the\s+)?(?:shopping\s+)?(?:bag|cart|basket|trolley)\b|\b(?:item|product)s?\s+(?:successfully\s+)?added\b|zum\s+warenkorb\s+hinzugefügt|ajouté\S*\s+(?:au|à)\s+(?:votre\s+)?panier|añadid[oa]\s+al?\s|aggiunt[oa]\s+al/i;
const CHOOSE_FIRST_RE = /\b(?:please\s+)?(?:select|choose|pick)\s+(?:a|an|your|the|any)?\s*(?:size|colou?r|shade|option|variant)/i;
const NOTICE_SEL =
  '[role="status"], [role="alert"], [role="dialog"], [aria-live], [class*="toast" i], [class*="snack" i], [class*="notif" i], [class*="message" i], [class*="notice" i], [class*="added" i], [class*="success" i], [class*="error" i]';

/** Short messages the page is showing right now, to compare with what it showed before a click. */
export function readNotices(doc: Document): { added: number; chooseFirst: number } {
  let added = 0;
  let chooseFirst = 0;
  for (const el of Array.from(doc.querySelectorAll(NOTICE_SEL)).slice(0, 60)) {
    if (el.id === 'onebag-toast-host') continue;
    const text = visibleText(el).replace(/\s+/g, ' ').trim();
    if (!text || text.length > 600) continue;
    if (ADDED_NOTICE_RE.test(text)) added += 1;
    else if (CHOOSE_FIRST_RE.test(text)) chooseFirst += 1;
  }
  return { added, chooseFirst };
}

export function isSizeLabel(text: string): boolean {
  return /^(?:x{0,3}s|m|x{0,4}l|\d{1,2}xl|free\s?size|one\s?size|(?:uk|us|eu|ind?)?\s?\d{1,2}(?:\.5)?|\d{2}[a-h]{1,2}|\d{1,4}\s?(?:ml|g|gm|oz))$/i.test(text.trim());
}

/** A size or colour picked in the little window that opens after "Add". */
export function readOptionLabel(el: Element | null): string | null {
  const option = el?.closest('button, li, label, a, [role="option"], [role="radio"], [role="button"]');
  const label = (e: Element) => (e.textContent || e.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
  if (option && isSingleControl(option) && isSizeLabel(label(option))) return label(option);
  // Some stores make sizes out of plain boxes. A bare number there could be anything, so only "M", "XL", "UK 7"
  return el && el.childElementCount <= 1 && /[a-z]/i.test(label(el)) && isSizeLabel(label(el)) ? label(el) : null;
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
    if (cur.querySelector('[data-price], [itemprop="price"], [class*="price" i], [data-testid*="price" i], [class*="size" i], [class*="swatch" i]')) {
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
  const selects = Array.from(root.querySelectorAll('select')).filter((s) => !s.closest('header, nav, footer'));
  for (const select of selects.slice(0, 12)) {
    const names = `${select.name} ${select.id} ${typeof select.className === 'string' ? select.className : ''} ${select.getAttribute('aria-label') ?? ''}`;
    if (!/size|colou?r|shade|variant|variation|attribute/i.test(names)) continue;
    const text = (select.selectedOptions[0]?.textContent ?? '').trim().replace(/\s+/g, ' ');
    if (select.value && text && text.length <= 28 && !/^(?:-|choose|select|pick|please)/i.test(text) && !parts.includes(text)) parts.push(text);
  }
  const activeSelectors = [
    'input[type="radio"]:checked + label',
    'label:has(> input[type="radio"]:checked)',
    '.size-btn.selected, .swatch.selected, .variant.active, .is-selected',
    '[aria-checked="true"]',
    '[aria-pressed="true"]',
    '[aria-selected="true"]',
    '[data-selected="true"]',
  ];
  const VARIANT_EXCLUDE_SEL =
    'header, nav, footer, [role="tablist"], [role="menu"], [class*="carousel" i], [class*="slider" i], [class*="dots" i], [class*="pagination" i], [class*="recommend" i], [class*="upsell" i], [class*="accordion" i], [class*="vjs-" i], [class*="video-js" i], [class*="video-player" i], [class*="player" i], [class*="caption" i], [class*="subtitle" i], [class*="media-control" i]';
  for (const sel of parts.length >= 2 ? [] : activeSelectors) {
    const nodes = Array.from(root.querySelectorAll(sel)).filter(
      (node) => !isScreenReaderOnly(node) && !node.closest(VARIANT_EXCLUDE_SEL),
    );
    for (const node of nodes.slice(0, 12)) {
      const rawTxt = (node.getAttribute('aria-label') || node.textContent || '').trim().replace(/\s+/g, ' ');
      const cleaned = rawTxt
        .replace(/^(?:select|choose|pick)\s+/i, '')
        .replace(/^(?:size|colou?r|shade)\s*[:\-]?\s+(?=\S)/i, '')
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
  if (parts.length === 0 && root.nodeType === 9) {
    // Some stores only keep the choice in the address: "?Color=Turquoise&Size=M"
    for (const [key, value] of new URLSearchParams((root as Document).location?.search ?? '')) {
      if (/^(?:colou?r|size|shade)$/i.test(key) && value.trim() && value.length <= 28 && !/^\d{5,}$/.test(value)) parts.push(value.trim());
    }
  }
  return parts.length > 0 ? parts.slice(0, 2).join(' · ') : null;
}

/** Page titles are written for search engines: "Buy Men's Black Joggers Online at Bewakoof". */
export function plainProductTitle(title: string, heading?: string | null): string {
  const text = title.replace(/\s+/g, ' ').trim();
  const h1 = heading?.replace(/\s+/g, ' ').trim() ?? '';
  if (h1.length >= 4 && h1.length < text.length && text.toLowerCase().includes(h1.toLowerCase())) return h1;
  const inner = text.match(/^(?:buy|shop|order)\s+(.{4,}?)\s+(?:online\b.*|(?:from|at|on|only\s+at)\s+\S.{0,40})$/i)?.[1];
  return inner ?? text;
}

function extractBestTitle(scope: Document | Element, doc: Document, isCard: boolean): string | null {
  const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  const candidates = isCard
    ? querySelectorAllDeep(scope, 'h2, h3, h4, [class*="title" i], [class*="name" i]')
    : querySelectorAllDeep(
        scope,
        '#productTitle, [itemprop="name"], [data-testid*="product-title" i], [class*="product-title" i], [class*="product__title" i], h1',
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
  const fallback = plainProductTitle(clean(doc.title.split(/\s*\|\s*|\s+[-–—]\s+/)[0]));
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

  const priceCandidates = querySelectorAllDeep(
    scope,
    '[itemprop="price"], [class*="price" i], [data-testid*="price" i], [data-test*="price" i], [class*="mrp" i], [data-price], del, s',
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
      /strike|line-through|mrp|original|compare[-_]?at|was[-_]?price|old[-_]?price/i.test(cls) ||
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

  if (!priceMinor) {
    // No element calls itself a price: take the amount written nearest to the button, or to the product's name
    const near = readNearestPrice(clickedButton ?? scope.querySelector('h1'), fallbackCurrency);
    if (near) ({ priceMinor, currency } = near);
  }

  // Image — pick highest-res real product photo (supports srcset, picture>source, data-zoom-image, lazy attrs)
  const imgCandidates: Array<{ url: string; score: number }> = [];
  const pictureSources = querySelectorAllDeep(scope, 'picture source[srcset]').filter(
    (source) => !source.closest('header, nav, footer'),
  );
  for (const source of pictureSources.slice(0, 12)) {
    const best = pickLargestFromSrcset(source.getAttribute('srcset'));
    const normalized = best ? normalizeTemplateImageUrl(best.url) : null;
    const resolved = normalized ? resolveUrl(normalized, origin) : null;
    if (resolved && !/logo|icon|badge|sprite|payment|avatar|placeholder|lqip|no[-_]?image|blank\.gif/i.test(resolved)) {
      imgCandidates.push({ url: resolved, score: 42 + Math.min(best?.width ?? 0, 1200) / 30 });
    }
  }

  const imgs = querySelectorAllDeep(scope, 'img').filter((img) => !img.closest('header, nav, footer')) as HTMLImageElement[];
  for (const img of imgs.slice(0, 30)) {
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

  // The product's own quantity field, not one belonging to an item in a slide-out bag on the same page
  const QTY_SEL = 'input[name*="qty" i], input[name*="quantity" i], select[name*="qty" i], select[name*="quantity" i]';
  const quantityInput =
    clickedButton?.closest('form')?.querySelector<HTMLInputElement | HTMLSelectElement>(QTY_SEL) ??
    Array.from(scope.querySelectorAll<HTMLInputElement | HTMLSelectElement>(QTY_SEL)).find(
      (el) => !el.closest(`${OUTSIDE_PRODUCT_SEL}, [role="dialog"], [class*="drawer" i], [class*="cart-item" i], [class*="line-item" i]`),
    );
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

/** Currency of the prices on the page: what the store declares, otherwise the sign in front of its first prices. */
export function readPageCurrency(doc: Document): string | null {
  const declared = doc
    .querySelector('meta[property="product:price:currency"], meta[property="og:price:currency"], [itemprop="priceCurrency"]')
    ?.getAttribute('content')
    ?.trim();
  if (declared && /^[a-z]{3}$/i.test(declared)) return declared.toUpperCase();
  const inData = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'), (s) => s.textContent?.match(/"priceCurrency"\s*:\s*"([A-Z]{3})"/)?.[1]).find(Boolean);
  if (inData) return inData;
  const fallback = inferCurrencyFromOrigin(doc.location?.origin ?? '');
  for (const el of Array.from(doc.querySelectorAll('[class*="price" i], [data-testid*="price" i], [data-price]')).slice(0, 12)) {
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text.length > 0 && text.length <= 40 && PRICE_TOKEN_RE.test(text)) return parsePrice(text, null, fallback)?.currency ?? null;
  }
  return null;
}

/** Brand name shown with the product, skipping section headings such as "From the Brand". */
function extractBrand(scope: Document | Element): string | null {
  const nodes = Array.from(scope.querySelectorAll('[itemprop="brand"], #bylineInfo, [class*="brand" i]')).filter(
    (el) => !el.closest('header, nav, footer'),
  );
  for (const el of nodes.slice(0, 12)) {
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
  'del, s, strike, [data-a-strike="true"], [class*="strike" i], [class*="compare" i], [class*="original" i], [class*="was-price" i], [class*="old-price" i], [class*="mrp" i], [class*="line-through" i]';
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

function readNearestPrice(start: Element | null, fallbackCurrency: string): { priceMinor: number; currency: string } | null {
  let cur = start?.parentElement ?? null;
  for (let i = 0; i < 6 && cur && cur !== cur.ownerDocument.body; i += 1, cur = cur.parentElement) {
    for (const el of Array.from(cur.querySelectorAll('span, p, div, b, strong, bdi, h2, h3, h4')).slice(0, 200)) {
      if (el.childElementCount > 0 || el.closest(`${STRUCK_PRICE_SEL}, ${OUTSIDE_PRODUCT_SEL}`)) continue;
      const text = (el.textContent ?? '').trim();
      if (text.length > 26 || !/^(?:(?:from|buy (?:at|for|now at)|now|price|only)\s*:?\s+)?(?:₹|Rs\.?|INR|\$|€|£|AED|¥)\s?\d[\d.,\s]*$|^\d[\d.,\s]*\s?(?:€|₹|zł|kr)$/i.test(text)) continue;
      const parsed = parsePrice(text, null, fallbackCurrency);
      if (parsed) return parsed;
    }
  }
  return null;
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
    '[class*="cartcount" i], [class*="cart_count" i], [class*="bagcount" i], [class*="cart-qty" i], [class*="cart-bubble" i], [data-cart-count]',
    'a[href*="/cart" i] [class*="count" i], a[href*="/cart" i] [class*="badge" i], a[href*="/bag" i] [class*="count" i], a[href*="/bag" i] [class*="badge" i]',
    '[aria-label*="bag" i]',
    '[aria-label*="cart" i]',
    'header a[href*="/cart" i], header a[href*="/bag" i], header a[href*="/basket" i]',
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
  // "0 items in cart, view bag", "Cart (2)": a button without any telling name
  for (const node of Array.from(doc.querySelectorAll('header button, header a, nav button, nav a, header [role="button"]')).slice(0, 80)) {
    const txt = `${node.getAttribute('aria-label') ?? ''} ${node.textContent ?? ''}`.replace(/\s+/g, ' ').trim();
    if (txt.length > 60 || ADD_VERBS_RE.test(txt) || PRICE_TOKEN_RE.test(txt)) continue;
    const m = txt.match(/\b(\d{1,2})\s+items?\s+in\s+(?:your\s+)?(?:shopping\s+)?(?:cart|bag|basket)\b|\b(?:cart|bag|basket)\s*\(?\s*(\d{1,2})\s*\)?(?:\s*items?)?$/i);
    if (m) return Number(m[1] ?? m[2]);
  }
  return null;
}

/** True when the product still asks for a size or colour: pressing "Add to bag" can't have worked then. */
export function hasOpenChoice(doc: Document): boolean {
  if (extractSelectedVariant(doc)) return false;
  const options = Array.from(doc.querySelectorAll('main button, main label, main [role="radio"], form button, form label')).filter(
    (el) => !el.closest(OUTSIDE_PRODUCT_SEL) && readOptionLabel(el) !== null,
  );
  const openSelect = Array.from(doc.querySelectorAll('select')).some(
    (s) => !s.value && /size|colou?r|shade|variant|variation|attribute/i.test(`${s.name} ${s.id} ${s.getAttribute('aria-label') ?? ''}`) && !s.closest('header, footer'),
  );
  return openSelect || options.length >= 2;
}

export function findCartUrl(doc: Document, origin: string, platform: string): string | null {
  if (platform === 'shopify') return `${origin}/cart`;
  const links = querySelectorAllDeep(doc, 'a[href]');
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
  const quirkPath = getStoreQuirk(origin)?.cartPath;
  if (quirkPath) return `${origin}${quirkPath}`;
  return `${origin}/cart`;
}

const REMOVE_WORDS = new Set(['remove', 'removeitem', 'delete', 'deleteitem', 'trash', 'discard']);
const REMOVE_OTHER_LANGUAGES_RE =
  /\b(?:entfernen|löschen|supprimer|retirer|eliminar|quitar|rimuovi|elimina|verwijder(?:en)?|remover|excluir|kaldır|usuń|ta\s+bort|fjern|hapus)\b|удалить|削除|删除|刪除|移除|삭제|إزالة|حذف|हटाएं|निकालें/i;
const CLEAR_CART_RE = /\b(?:clear|empty)\s+(?:(?:my|your|the)\s+)?(?:shopping\s+)?(?:cart|bag|basket)\b|\bremove\s+all\b/i;
const NOT_AN_ITEM_RE = /coupon|promo|voucher|code|discount|filter|address|gift|note|wishlist/i;

/** A button or link that takes one item out of a list, wherever it is on the page. */
export function isRemoveControl(el: Element): boolean {
  if (!isSingleControl(el)) return false;
  const label = `${el.textContent?.trim() ?? ''} ${['aria-label', 'title', 'value', 'data-testid', 'data-test-id', 'data-test', 'data-action'].map((a) => el.getAttribute(a) ?? '').join(' ')}`;
  const names = `${typeof el.className === 'string' ? el.className : ''} ${el.id} ${el.getAttribute('name') ?? ''} ${el.getAttribute('href') ?? ''}`;
  if (NOT_AN_ITEM_RE.test(`${label} ${names}`)) return false;
  if (CLEAR_CART_RE.test(label)) return false;
  return wordsOf(label).some((w) => REMOVE_WORDS.has(w)) || REMOVE_OTHER_LANGUAGES_RE.test(label) || wordsOf(names).some((w) => REMOVE_WORDS.has(w)) || /[?&]quantity=0\b/i.test(names);
}

const CART_CONTAINER_SEL =
  '[class*="cart" i], [class*="bag" i], [class*="basket" i], [class*="drawer" i], [class*="mini-cart" i], [role="dialog"]';

const CART_PAGE_RE = new RegExp(
  '^(?:/[a-z]{2}(?:[-_][a-z]{2,4})?){0,2}(?:/(?:shop|store|checkout|gp|web|app))*/(?:' +
    'cart|bag|basket|trolley|(?:shopping|my|view)[-_]?(?:cart|bag|basket)|(?:cart|bag|basket)[-_/](?:view|show|page|index)|' +
    'warenkorb|einkaufswagen|panier|mon-panier|carrito|cesta|carrello|winkelwagen|winkelmand|sepet(?:im)?|koszyk|varukorg|kundvagn|carrinho|sacola|handlekurv|kurv' +
    ')(?:\\.(?:html?|php|aspx?|jsp))?/?$|/Cart-Show$',
  'i',
);

/** Shops with several storefronts put the storefront's name in front: "/default/checkout/cart", "/en/main/cart". */
const STOREFRONT_CART_RE =
  /^(?:\/[a-z]{2}(?:[-_][a-z]{2,4})?)?\/(?!(?:products?|collections?|categor\w+|catalog\w*|c|p|dp|items?|search|tags?|blogs?|news|pages?|help)\/)[\w-]+\/(?:checkout\/)?(?:cart|basket|shopping[-_]?(?:cart|bag))\/?$/i;

export function isCartPagePath(pathname: string): boolean {
  return CART_PAGE_RE.test(pathname) || STOREFRONT_CART_RE.test(pathname);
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
  return saysCartIsEmpty(visibleText(area));
}

const EMPTY_CART_RE =
  /\byour\s+(?:\w+\s+){0,2}(?:cart|bag|basket|trolley)\s+(?:is|looks|seems)\s+(?:\w+\s+){0,2}empty|\b(?:no|0)\s+(?:items?|products?)\s+in\s+your\s+(?:shopping\s+)?(?:cart|bag|basket)|\bnothing\s+in\s+your\s+(?:shopping\s+)?(?:cart|bag|basket)|\b(?:haven|don)[’']?t\s+(?:added|have)\s+anything\s+(?:yet|(?:to|in)\s+your\s+(?:shopping\s+)?(?:cart|bag|basket))|\b(?:cart|bag|basket)\s+is\s+(?:currently\s+)?empty|warenkorb\s+ist\s+(?:\S+\s+)?leer|panier\s+est\s+(?:\S+\s+)?vide|(?:carrito|cesta|bolsa)\s+est[áa]\s+vac[íi][oa]|carrello\s+è\s+vuoto|winkel\S+\s+is\s+(?:nog\s+)?leeg|sepet\S*\s+boş|koszyk\s+jest\s+pusty|(?:carrinho|sacola)\s+est[áa]\s+vazi[oa]|(?:カート|バッグ)(?:は|に).{0,6}(?:空|ありません)|(?:购物车|購物車|购物袋|購物袋).{0,4}空|장바구니.{0,6}(?:비어|없습니다)/i;

export function saysCartIsEmpty(text: string): boolean {
  return EMPTY_CART_RE.test(text.replace(/\s+/g, ' ').slice(0, 6000));
}

export function isRemoveFromCartButton(el: Element | null, pathname: string): boolean {
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  const role = el.getAttribute('role')?.toLowerCase();
  if (!['button', 'a', 'input', 'span'].includes(tag) && role !== 'button') return false;
  const inCartContext = isCartPagePath(pathname) || Boolean(el.closest(CART_CONTAINER_SEL));
  if (!inCartContext) return false;
  return isRemoveControl(el) || (isSingleControl(el) && CLEAR_CART_RE.test(`${el.textContent ?? ''} ${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('value') ?? ''}`));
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
  if (CLEAR_CART_RE.test(fullLabel)) {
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
