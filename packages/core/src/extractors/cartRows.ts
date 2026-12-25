import type { ExtractedProductCandidate } from '../schema.ts';
import { doesVariantLabelMatch } from './adapters.ts';
import { isCartPagePath, isRemoveControl } from './domHeuristics.ts';
import { CURRENCY_TOKEN_RE, CURRENCY_TOKEN_SOURCE, hasCurrencyToken, inferCurrencyFromOrigin, parsePrice } from './price.ts';
import { resolveUrl } from './logo.ts';

/**
 * Reads the bag the way the shopper sees it: the rows on a store's cart page or slide-out bag. This is what keeps
 * OneBag in step on stores whose own requests can't be understood.
 */
export interface CartRow {
  title: string;
  productUrl: string | null;
  variantLabel: string | null;
  /** Null when the row doesn't show a readable quantity. */
  quantity: number | null;
  /** Price of one unit, or null when the row only shows an amount for several. */
  priceMinor: number | null;
  currency: string | null;
  imageUrl: string | null;
  /** Everything written in the row, to tell which of several sizes it is when the size isn't labelled. */
  text: string;
}

const QTY_WORD = '(?:qty|quantity|quantité|quantità|cantidad|quantidade|anzahl|menge|aantal|antal|ilość|adet|jumlah|数量|數量|수량)';
const QTY_NAME_RE = new RegExp(`${QTY_WORD}|^updates\\b`, 'i');
const QTY_TEXT_RE = new RegExp(`${QTY_WORD}\\s*[:.,\\-]?\\s*(\\d{1,2})(?!\\d)`, 'i');
const QTY_ONLY_RE = new RegExp(`^${QTY_WORD}\\s*[:.\\-]?\\s*\\d{1,2}$`, 'i');
const MINUS_RE = /\b(?:decrease|decrement|minus|reduce|less|subtract)\b|(?:^|[-_])(?:minus|decrease|decrement)(?:[-_]|$)/i;
const PLUS_RE = /\b(?:increase|increment|plus)\b|(?:^|[-_])(?:plus|increase|increment)(?:[-_]|$)/i;
const SAVED_ROW_RE = /\bmove\s+(?:back\s+)?to\s+(?:my\s+)?(?:bag|cart|basket)\b|\badd\s+to\s+(?:bag|cart|basket)\b/i;
const SUMMARY_RE = /\b(?:sub\s?total|order\s+(?:summary|total)|grand\s+total|proceed\s+to\s+checkout)\b/i;
const ACTION_TEXT_RE =
  /^(?:edit\b.*|remove|delete|update|change|wishlist|save(?:\s+for\s+later)?|move\s+to\b.*|add\s+to\b.*|view\b.*|see\b.*|share|details?|compare\b.*|×|x|\+|-|−|qty.*|size\s+guide.*|in\s+stock.*|free\s.*)$/i;
const SIZE_LABEL_RE = /^(?:size|colou?r|shade|variant|option|style|taille|größe|farbe|talla|taglia|maat)\s*[:\-–]?\s+?(\S.{0,38})$/i;
const BARE_SIZE_RE = /^(?:x{0,3}s|m|x{0,4}l|\d{1,2}xl|free\s?size|one\s?size|(?:uk|us|eu)\s?\d{1,2}(?:\.5)?|\d{1,4}\s?(?:ml|g|gm|oz))$/i;
const ASIDE_SEL =
  '[class*="recommend" i], [class*="upsell" i], [class*="related" i], [class*="recently" i], [class*="wishlist" i], [class*="saved" i], [id*="saved" i], [class*="cross-sell" i]';

const TITLE_SEL =
  '[class*="title" i], [class*="name" i], [data-testid*="title" i], [data-testid*="name" i], [data-test-id*="title" i], [data-test-id*="name" i], [data-test*="title" i], [data-test*="name" i], h1, h2, h3, h4, h5';
/** The page's own heading ("Bag (7)") and photo descriptions that are really file addresses. */
const NOT_A_PRODUCT_RE = /^(?:(?:my|your|the|shopping)\s+)*(?:bag|cart|basket|trolley)\b[^\p{L}]*(?:\d+\s*items?\W*)?$|https?:|\.(?:jpe?g|png|webp|avif)\b|^image\s+of\b/iu;
const NOT_A_NAME_RE = /(?:\.\.\.|…)$|^(?:ships?|deliver\w*|arriv\w*|only\s+\d|sold\s+by|by\s|save\s|mrp|you\s+save)/i;

const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

/** Text with a space between elements: "Linen Shirt" and "Remove" next to each other are not "Linen ShirtRemove". */
function spacedText(el: Element): string {
  const walker = el.ownerDocument.createTreeWalker(el, 4 /* text nodes */);
  const parts: string[] = [];
  while (walker.nextNode()) {
    if (!/^(?:SCRIPT|STYLE|OPTION)$/.test(walker.currentNode.parentElement?.tagName ?? '')) parts.push(walker.currentNode.textContent ?? '');
  }
  return clean(parts.join(' '));
}

/** Themes ship the phone and desktop version of a row side by side and hide one of them. */
function isShown(el: Element): boolean {
  const check = (el as Element & { checkVisibility?: (o?: object) => boolean }).checkVisibility;
  return typeof check === 'function' ? check.call(el) : !el.closest('[hidden], [aria-hidden="true"]');
}

const namesOf = (el: Element): string =>
  [...['aria-label', 'name', 'title', 'data-testid', 'data-test-id', 'data-test', 'data-qa', 'data-cy'].map((a) => el.getAttribute(a)), el.id, typeof el.className === 'string' ? el.className : '']
    .filter(Boolean)
    .join(' ');

type MarkerKind = 'field' | 'minus' | 'plus' | 'remove';
interface Marker {
  el: Element;
  kind: MarkerKind;
}

function markerKind(el: Element): MarkerKind | null {
  const tag = el.tagName.toLowerCase();
  // "Qty: 2", which opens a list of numbers when pressed
  if (/^(?:div|span|p|button)$/.test(tag) && el.childElementCount <= 2 && (el.textContent ?? '').length <= 24 && QTY_ONLY_RE.test(clean(el.textContent))) return 'field';
  if (tag === 'select') {
    // 1, 2, 3 … possibly after "Select…" or with "Remove" and "10+" among them
    const options = Array.from((el as HTMLSelectElement).options).filter((o) => o.value !== '' && !o.disabled);
    const labels = options.map((o) => clean(o.textContent)).filter(Boolean);
    const counting = labels.length > 0 && /^[01]$|remove|delete/i.test(labels[0]!) && labels.every((l) => /^\d{1,2}\+?$|remove|delete/i.test(l));
    return counting || QTY_NAME_RE.test(namesOf(el)) ? 'field' : null;
  }
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    if (/^(?:text|number|tel)$/.test(type)) {
      return (type === 'number' || QTY_NAME_RE.test(namesOf(el))) && /^\d{0,3}$/.test((el as HTMLInputElement).value.trim()) ? 'field' : null;
    }
    if (type === 'hidden' || type === 'checkbox' || type === 'radio') return null;
  }
  if (isRemoveControl(el)) return 'remove';
  const text = clean(el.textContent);
  if (/^[-−–]$/.test(text) || (MINUS_RE.test(namesOf(el)) && text.length <= 24)) return 'minus';
  if (/^[+＋]$/.test(text) || (PLUS_RE.test(namesOf(el)) && text.length <= 24)) return 'plus';
  return null;
}

/** Number shown between the − and + buttons. */
function stepperNumber(button: Element, row: Element): number | null {
  let cur: Element | null = button.parentElement;
  for (let i = 0; i < 4 && cur && row.contains(cur); i += 1, cur = cur.parentElement) {
    for (const leaf of Array.from(cur.querySelectorAll('*'))) {
      if (leaf.childElementCount === 0 && !leaf.closest('option') && /^\d{1,2}$/.test(clean(leaf.textContent))) return Number(clean(leaf.textContent));
    }
    const own = clean(Array.from(cur.childNodes, (n) => (n.nodeType === 3 ? n.textContent : ' ')).join(' '));
    if (/^\d{1,2}$/.test(own)) return Number(own);
  }
  return null;
}

/** On pages with an "Update bag" button, a typed number means nothing until that button is pressed. */
function waitsForUpdate(field: HTMLInputElement): boolean {
  return Array.from(field.form?.querySelectorAll('button, input[type="submit"]') ?? []).some((b) =>
    /\b(?:update|refresh|recalculate|aktualisieren|actualiser|actualizar|aggiorna)\b/i.test(`${b.textContent ?? ''} ${b.getAttribute('value') ?? ''} ${b.getAttribute('name') ?? ''}`),
  );
}

function readQuantity(row: Element, markers: Marker[]): number | null {
  const toCount = (raw: string | null | undefined): number | null => (/^\d{1,3}$/.test(clean(raw)) ? Number(clean(raw)) : null);
  const inside = markers.filter((m) => row.contains(m.el));
  const field = inside.find((m) => m.kind === 'field')?.el;
  if (field) {
    if (field.tagName.toLowerCase() === 'select') {
      const select = field as HTMLSelectElement;
      return toCount(select.selectedOptions[0]?.textContent) ?? toCount(select.value);
    }
    if (field.tagName.toLowerCase() !== 'input') return toCount(clean(field.textContent).match(QTY_TEXT_RE)?.[1]);
    const input = field as HTMLInputElement;
    return toCount(waitsForUpdate(input) ? input.defaultValue : input.value);
  }
  const step = inside.find((m) => m.kind === 'minus' || m.kind === 'plus')?.el;
  const holder = row.matches('[data-quantity], [data-qty]') ? row : row.querySelector('[data-quantity], [data-qty]');
  return (
    (step ? stepperNumber(step, row) : null) ??
    toCount(holder?.getAttribute('data-quantity') ?? holder?.getAttribute('data-qty')) ??
    toCount(spacedText(row).match(QTY_TEXT_RE)?.[1]) ??
    toCount(spacedText(row).match(/(?:^|\s)[x×]\s?(\d{1,2})(?!\S)/i)?.[1])
  );
}

function productLinks(row: Element): HTMLAnchorElement[] {
  return Array.from(row.querySelectorAll<HTMLAnchorElement>('a[href]')).filter((a) => {
    const href = a.getAttribute('href') ?? '';
    return href.length > 1 && !/^(?:#|javascript:|mailto:|tel:)/i.test(href) && !/remove|delete|wishlist|cart\/change|\/cart\b|\/bag\b|[?&]action=/i.test(href);
  });
}

/** A link around a whole card holds the brand, the name and a delivery note: the longest proper part is the name. */
function nameWithin(el: Element, usable: (raw: string | null | undefined) => string | null): string | null {
  const ownText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && clean(n.textContent));
  if (ownText || el.childElementCount < 2) return el.textContent;
  const parts = Array.from(el.querySelectorAll('*'))
    .filter((e) => e.childElementCount === 0)
    .flatMap((e) => usable(e.textContent) ?? [])
    .filter((t) => !NOT_A_NAME_RE.test(t) && !SIZE_LABEL_RE.test(t));
  return parts.length > 0 ? parts.reduce((a, b) => (b.length > a.length ? b : a)) : el.textContent;
}

/** The product's photo, not the bin, the truck or the close button drawn next to it. */
function productPhoto(row: Element): HTMLImageElement | null {
  return (
    Array.from(row.querySelectorAll('img')).find((img) => {
      if (img.getAttribute('aria-hidden') === 'true') return false;
      const control = img.closest('button, a, [role="button"]');
      if (control && isRemoveControl(control)) return false;
      const width = Number(img.getAttribute('width')) || img.getBoundingClientRect().width;
      if (width > 0 && width <= 36) return false;
      const file = (img.getAttribute('src') ?? '').split(/[?#]/)[0]!.split('/').pop() ?? '';
      return !/(?:^|[-_.])(?:icon|delete|remove|close|trash|bin|truck|delivery|offer|coupon|cross|edit|wishlist|heart)s?(?:[-_.]|$)/i.test(file);
    }) ?? null
  );
}

const PRICE_LEADING_RE = new RegExp(`^(?:${CURRENCY_TOKEN_SOURCE})\\s?\\d`, 'i');
const AMOUNT_IN_TEXT_RE = new RegExp(
  `(?:${CURRENCY_TOKEN_SOURCE})\\s?\\d[\\d.,]*|\\d[\\d.,]*\\s?(?:${CURRENCY_TOKEN_SOURCE})`,
  'gi',
);

function readTitle(row: Element, plainText = false): string | null {
  const usable = (raw: string | null | undefined) => {
    const text = clean(raw);
    return text.length >= 3 && text.length <= 200 && !ACTION_TEXT_RE.test(text) && !NOT_A_PRODUCT_RE.test(text) && /\p{L}{2}/u.test(text) && !PRICE_LEADING_RE.test(text) ? text : null;
  };
  const links = productLinks(row);
  const named = Array.from(row.querySelectorAll(TITLE_SEL)).filter((el) => !el.closest('label, select, button'));
  for (const el of named) {
    // A cell called "product-name" often holds the size as well: the link or innermost name is the name itself
    if (named.some((inner) => inner !== el && el.contains(inner) && usable(inner.textContent))) continue;
    const link = links.find((a) => el.contains(a) && usable(a.textContent));
    const text = usable(nameWithin(link ?? el, usable));
    if (text && !SIZE_LABEL_RE.test(text)) return text;
  }
  for (const a of links) {
    const text = usable(nameWithin(a, usable));
    if (text) return text;
  }
  const alt = usable(productPhoto(row)?.getAttribute('alt'));
  if (alt) return alt;
  if (!plainText) return null;
  // Nothing says "this is the name": take the longest piece of text that isn't a price, a size, a discount or a button
  const texts = Array.from(row.querySelectorAll('*'))
    .filter((el) => el.childElementCount === 0 && !el.closest('button, label, select, svg, script, style, [role="button"]') && !isRowNoise(el))
    .flatMap((el) => usable(el.textContent) ?? [])
    .filter((t) => t.length >= 6 && !NOT_A_NAME_RE.test(t) && !SIZE_LABEL_RE.test(t) && !BARE_SIZE_RE.test(t) && !/%|\boff\b|\d{3,}/i.test(t) && !CURRENCY_TOKEN_RE.test(t));
  return texts.length > 0 ? texts.reduce((a, b) => (b.length > a.length ? b : a)) : null;
}

/** "[icon] 1 [icon]": many stores draw − and + as bare pictures. The number between them gives them away. */
function pictureSteppers(area: Element): Marker[] {
  const isPicture = (el: Element | null | undefined): el is Element =>
    Boolean(el) && !clean(el!.textContent) && (/^(?:svg|img|i|button)$/i.test(el!.tagName) || el!.getAttribute('role') === 'button' || el!.querySelector('svg, img, i') !== null) && !el!.querySelector('input, a[href], picture');
  return Array.from(area.querySelectorAll('span, div, p, b, input')).flatMap((el) => {
    const value = el.tagName === 'INPUT' ? (el as HTMLInputElement).value : el.childElementCount === 0 ? clean(el.textContent) : '';
    if (!/^\d{1,2}$/.test(value)) return [];
    let box: Element | null = el;
    for (let i = 0; i < 3 && box && box !== area; i += 1, box = box.parentElement) {
      const [before, after]: Array<Element | null> = [box.previousElementSibling, box.nextElementSibling];
      if (isPicture(before) && isPicture(after)) return [{ el: before, kind: 'minus' as const }, { el: after, kind: 'plus' as const }];
      if (before || after) break;
    }
    return [];
  });
}

function readVariant(row: Element, title: string): string | null {
  const found: string[] = [];
  const push = (raw: string | null | undefined) => {
    const text = clean(raw).replace(/^(?:size|colou?r|shade|variant|option)\s*[:\-–]?\s+/i, '').replace(/[,;|]$/, '');
    if (text && text.length <= 40 && !/^default(?:\s+(?:title|variant))?$/i.test(text) && text.toLowerCase() !== title.toLowerCase() && !found.some((f) => f.toLowerCase() === text.toLowerCase())) found.push(text);
  };
  for (const dd of Array.from(row.querySelectorAll('dl dd'))) {
    const label = clean(dd.previousElementSibling?.textContent);
    if (!label || !/price|total|qty|quantity|sku|delivery|seller|sold/i.test(label)) push(dd.textContent);
  }
  if (found.length === 0) {
    const bare: string[] = [];
    for (const el of Array.from(row.querySelectorAll('*'))) {
      if (el.closest('select, option, script, style, svg') || isRowNoise(el) || (el.textContent ?? '').length > 60) continue;
      const text = spacedText(el);
      const labelled = text.match(SIZE_LABEL_RE);
      if (labelled && !/guide|chart/i.test(text)) push(labelled[1]);
      else if (el.childElementCount === 0 && !el.closest('button') && BARE_SIZE_RE.test(text) && !bare.includes(text)) bare.push(text);
    }
    // "S M L XL" is the choice on offer, not what was chosen
    if (found.length === 0 && bare.length <= 2) bare.forEach(push);
  }
  if (found.length === 0) {
    const el = row.querySelector('[class*="variant" i], [class*="variation" i], [class*="option" i]');
    if (el && !el.querySelector('button, input, select, a')) push(el.textContent);
  }
  if (found.length === 0) {
    const href = productLinks(row)[0]?.getAttribute('href') ?? '';
    for (const [key, value] of new URLSearchParams(href.split('?')[1] ?? '')) if (/^(?:colou?r|size|shade)$/i.test(key)) push(value);
  }
  // An outer "Size: M Colour: Red" repeats what its parts already said
  const parts = found.filter((f) => !found.some((g) => g !== f && f.toLowerCase().includes(g.toLowerCase()) && f.length > g.length + 3));
  return parts.length > 0 ? parts.slice(0, 3).join(' / ') : null;
}

const isRowNoise = (el: Element): boolean => /price|total|amount|qty|quantity|delivery|seller/i.test(typeof el.className === 'string' ? el.className : '');

const NOT_THE_PRICE_RE = /save|\boff\b|%|earn|points?\b|coins?\b|cashback|month|\/mo\b|\bemi\b|extra|more\b/i;

/** `sure` is false when the only amount shown may be for all units together. */
function readUnitPrice(row: Element, quantity: number | null, fallbackCurrency: string): { priceMinor: number; currency: string; sure: boolean } | null {
  const prices: Array<{ priceMinor: number; currency: string }> = [];
  for (const el of Array.from(row.querySelectorAll('*'))) {
    if (el.childElementCount > 1 || el.closest('del, s, strike, option, [class*="strike" i], [class*="compare" i], [class*="mrp" i], [class*="original" i]')) continue;
    // "70% ₹524": the discount stands in front of the price
    const text = spacedText(el).replace(/^[-−–(]*\d{1,2}\s?%\s*\)?\s*(?:off)?\s*/i, '');
    if (text.length > 24 || !/\d/.test(text) || !hasCurrencyToken(text) || NOT_THE_PRICE_RE.test(text) || (spacedText(el.parentElement ?? el).length <= 40 && NOT_THE_PRICE_RE.test(spacedText(el.parentElement ?? el).replace(/\d+\s?%(?:\s*off)?/gi, '')))) continue;
    const parsed = parsePrice(text, null, fallbackCurrency);
    if (parsed) prices.push(parsed);
  }
  if (prices.length === 0) return null;
  const lowest = prices.reduce((a, b) => (b.priceMinor < a.priceMinor ? b : a));
  // With several units the amount may be for all of them. A higher one next to it only settles that when it is the
  // total: it can just as well be the crossed-out price, also for all of them.
  const total = lowest.priceMinor * (quantity ?? 1);
  const sure = quantity === null ? prices.some((p) => p.priceMinor > lowest.priceMinor) : quantity === 1 || prices.some((p) => p.priceMinor === total);
  return { ...lowest, sure };
}

/** Everything that could be showing the bag right now: the cart page itself, or slide-out bags on any other page. */
export function findCartAreas(doc: Document, pathname: string, evenEmpty = false): Element[] {
  if (isCartPagePath(pathname)) {
    const page = doc.querySelector('main, [role="main"]') ?? doc.body;
    // Some stores keep the list outside <main>
    return page ? [page.querySelector('button, input, a') ? page : doc.body] : [];
  }
  const areas = Array.from(
    doc.querySelectorAll(
      '[role="dialog"], dialog, [class*="cart" i], [class*="basket" i], [class*="drawer" i], [class*="bag" i], [id*="cart" i], [id*="bag" i]',
    ),
  ).filter((el) => el !== doc.body && isShown(el) && (evenEmpty || el.querySelector('button, input, select, a')));
  // Only the outermost of nested matches
  return areas.filter((el) => !areas.some((other) => other !== el && other.contains(el))).slice(0, 6);
}

/** Is "₹1,048" next to "2" for one or for both? The bag's own total tells; without a match the price stays open. */
function settlePrices(rows: CartRow[], unsure: Set<CartRow>, doc: Document): void {
  // Only amounts outside the rows can be the total
  const around = rows.reduce((text, r) => text.replace(r.text, ' '), spacedText(doc.body));
  const amounts = new Set(
    Array.from(around.matchAll(AMOUNT_IN_TEXT_RE), (m) => parsePrice(m[0], null, rows[0]?.currency ?? 'INR')?.priceMinor),
  );
  const known = rows.every((r) => r.priceMinor !== null && r.quantity !== null);
  const sum = (each: (r: CartRow) => number) => rows.reduce((n, r) => n + each(r), 0);
  const perUnit = known && amounts.has(sum((r) => r.priceMinor! * r.quantity!));
  const perLine = known && amounts.has(sum((r) => (unsure.has(r) ? r.priceMinor! : r.priceMinor! * r.quantity!)));
  for (const row of unsure) {
    if (perUnit === perLine) row.priceMinor = null;
    else if (perLine) row.priceMinor = Math.round(row.priceMinor! / row.quantity!);
  }
}

export function readCartRows(doc: Document, pageUrl: string): CartRow[] {
  const areas = findCartAreas(doc, new URL(pageUrl).pathname);
  const rows = readRowsIn(areas, doc, pageUrl);
  // Bags added by a shop's plug-in often sit outside <main>, which then only holds the theme's own hidden one
  return rows.length === 0 && isCartPagePath(new URL(pageUrl).pathname) && areas[0] !== doc.body ? readRowsIn([doc.body], doc, pageUrl) : rows;
}

function readRowsIn(areas: Element[], doc: Document, pageUrl: string): CartRow[] {
  const page = new URL(pageUrl);
  const fallbackCurrency = inferCurrencyFromOrigin(page.origin);
  const rows: CartRow[] = [];
  const unsure = new Set<CartRow>();
  for (const area of areas) {
    const markers = Array.from(
      area.querySelectorAll('button, a, input, select, div, span, p, [role="button"], [class*="remove" i], [class*="delete" i], [class*="trash" i], [class*="minus" i], [class*="decre" i], [class*="plus" i], [class*="incre" i]'),
    ).flatMap((el) => {
      if (/^(?:DIV|SPAN|P)$/.test(el.tagName) && (el.textContent ?? '').length > 60) return [];
      const kind = markerKind(el);
      if (!kind || !isShown(el) || el.closest(`footer, nav, ${ASIDE_SEL}`)) return [];
      // "Remove this from your bag?" is a question about a row, not a row
      const question = el.closest('[role="dialog"], [role="alertdialog"], dialog');
      return question && question !== area && area.contains(question) ? [] : [{ el, kind }];
    });
    for (const m of pictureSteppers(area)) {
      if (isShown(m.el) && !m.el.closest(`footer, nav, ${ASIDE_SEL}`) && !markers.some((o) => o.el.contains(m.el) || m.el.contains(o.el))) markers.push(m);
    }
    // An icon inside its own button is one control, not two
    const single = markers.filter((m) => !markers.some((o) => o !== m && o.kind === m.kind && o.el.contains(m.el)));
    const crowded = (el: Element) => {
      const count = (kind: MarkerKind) => single.filter((m) => m.kind === kind && el.contains(m.el)).length;
      if (count('field') > 1 || count('minus') > 1 || count('plus') > 1) return true;
      if (count('remove') <= 1) return false;
      // At quantity 1 many stores turn "−" into a second bin: still one row, as long as it is about one product
      const steps = count('field') + count('minus') + count('plus');
      return steps === 0 || new Set(productLinks(el).map((a) => a.pathname)).size > 1;
    };

    const found: Element[] = [];
    const looseRows = new Set<Element>();
    for (const { el } of single) {
      if (found.some((r) => r.contains(el))) continue;
      let row: Element | null = null;
      let plain = false;
      for (const loose of [false, true]) {
        for (let cur = el.parentElement; cur && cur !== area && !crowded(cur); cur = cur.parentElement) {
          const summary = SUMMARY_RE.test(spacedText(cur));
          if (!readTitle(cur, loose)) {
            if (summary) break;
            continue;
          }
          row = cur;
          plain = loose;
          // The name and the quantity often sit in neighbouring columns
          for (let up: Element | null = cur, i = 0; up && up !== area && i < 5 && !crowded(up) && !SUMMARY_RE.test(spacedText(up)); up = up.parentElement, i += 1) {
            if (single.some((m) => m.kind !== 'remove' && up!.contains(m.el)) || readQuantity(up, single) !== null) {
              row = up;
              break;
            }
          }
          break;
        }
        if (row) break;
      }
      // The photo and link are often in a column of their own
      const pictured = (e: Element) => productLinks(e).length > 0 || productPhoto(e) !== null;
      for (let up: Element | null = row, i = 0; row && up && up !== area && i < 5 && !crowded(up) && !SUMMARY_RE.test(spacedText(up)); up = up.parentElement, i += 1) {
        if (pictured(up)) {
          row = up;
          break;
        }
      }
      if (row && plain) looseRows.add(row);
      if (row && !isOfferedRow(row)) found.push(row);
    }
    for (const el of found.filter((r) => !found.some((o) => o !== r && o.contains(r)))) {
      const written = readTitle(el, looseRows.has(el));
      if (!written) continue;
      const variantLabel = readVariant(el, written);
      // "Heat-Code Joggers M" next to "Size: M"
      const title = variantLabel && written.length > variantLabel.length + 6 && written.endsWith(` ${variantLabel}`) ? written.slice(0, -variantLabel.length - 1) : written;
      const quantity = readQuantity(el, single);
      const price = readUnitPrice(el, quantity, fallbackCurrency);
      const href = productLinks(el)[0]?.getAttribute('href');
      const img = productPhoto(el);
      const src = img?.currentSrc || img?.getAttribute('src') || img?.getAttribute('data-src');
      const read: CartRow = {
        title,
        productUrl: href ? resolveUrl(href, page.href) : null,
        variantLabel,
        quantity,
        priceMinor: price?.priceMinor ?? null,
        currency: price?.currency ?? null,
        imageUrl: src && !src.startsWith('data:') ? resolveUrl(src, page.href) : null,
        text: spacedText(el).slice(0, 300),
      };
      rows.push(read);
      if (price && !price.sure) unsure.add(read);
    }
  }
  if (unsure.size > 0) settlePrices(rows, unsure, doc);
  return rows;
}

/** Not in the bag but offered next to it: the saved-for-later list, suggestions. */
function isOfferedRow(row: Element): boolean {
  return SAVED_ROW_RE.test(spacedText(row)) || Array.from(row.querySelectorAll('input[value]')).some((i) => SAVED_ROW_RE.test(i.getAttribute('value') ?? ''));
}

const sameRow = (a: CartRow, b: CartRow): boolean =>
  a.title.toLowerCase() === b.title.toLowerCase() &&
  (a.variantLabel === b.variantLabel || (Boolean(a.variantLabel) && doesVariantLabelMatch(a.variantLabel, b.variantLabel)));

export interface CartRowChanges {
  removed: CartRow[];
  changed: CartRow[];
}

/** What the shopper changed between two looks at the same bag. */
export function compareCartRows(before: CartRow[], after: CartRow[]): CartRowChanges {
  const left = [...after];
  const removed: CartRow[] = [];
  const changed: CartRow[] = [];
  for (const row of before) {
    const i = left.findIndex((r) => sameRow(row, r));
    if (i < 0) {
      removed.push(row);
      continue;
    }
    const [now] = left.splice(i, 1);
    if (now!.quantity !== null && now!.quantity !== row.quantity) (now!.quantity === 0 ? removed : changed).push(now!);
  }
  return { removed, changed };
}

/** Rows as cart lines, leaving out any whose quantity can't be read. */
export function cartRowsToLines(rows: CartRow[], origin: string): ExtractedProductCandidate[] {
  return rows.flatMap((r) =>
    r.quantity
      ? [
          {
            origin,
            productUrl: r.productUrl ?? '',
            title: r.title,
            variantLabel: r.variantLabel,
            priceMinor: r.priceMinor,
            currency: r.currency,
            imageUrl: r.imageUrl,
            quantity: r.quantity,
            quantityIsTotal: true,
            rowText: r.text,
            source: 'dom' as const,
            confidence: 0.6,
          },
        ]
      : [],
  );
}
