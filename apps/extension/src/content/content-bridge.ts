/**
 * MV3 world:"ISOLATED" bridge script. Keeps OneBag in step with the store's own cart, using the best source there is:
 *  1. the store's answers to its own cart requests, passed on by the MAIN-world script;
 *  2. the store's current cart, asked for directly on shop systems that offer it;
 *  3. what the page shows: the bag's rows, its counter, and messages such as "Added to your bag".
 */
import {
  cartRowsToLines,
  compareCartRows,
  detectPlatformFromUrl,
  domainToDisplayName,
  extractCartRowHints,
  extractFreeShippingHint,
  extractFromDom,
  extractFromJsonLd,
  extractFromOpenGraph,
  extractInlineHeaderLogoSvg,
  extractLogoCandidatesFromDom,
  extractSelectedVariant,
  extractSiteNameFromMeta,
  findAddButton,
  findCartActionElement,
  findCartAreas,
  findCartUrl,
  formatMoney,
  getStoreQuirk,
  hasOpenChoice,
  inferCurrencyFromOrigin,
  isAddRequest,
  isCartPagePath,
  isExplicitEmptyCartPage,
  isRefusal,
  isSizeLabel,
  isThankYouPath,
  mergeCandidates,
  orderKeyFromUrl,
  parseCartSyncEvent,
  parseNetworkCartEvent,
  passesProximityGuard,
  readCartBadgeCount,
  readCartRows,
  readNotices,
  parseUnitSize,
  readPageCurrency,
  readReturnDays,
  readOptionLabel,
  saysAdded,
  saysCartIsEmpty,
  scoreLifestyleStore,
  setContentLanguage,
  tContent,
  type CartItemRecord,
  type CartRow,
  type CartSyncAction,
  type ExtractedProductCandidate,
  type ItemAvailability,
  type LanguageSetting,
  type PageCheck,
  type NetworkCartEvent,
  type PlatformKind,
} from '@onebag/core';
import { allowAskingStore, askStoreForCart, canAskStore } from './store-cart.ts';
import { showToast } from './toast.ts';

/** Safe postMessage targetOrigin: always same-origin unless running in an opaque ('null') origin. */
const targetOrigin = (): string => (window.location.origin && window.location.origin !== 'null' ? window.location.origin : '*');

let platformHints: {
  shopify?: boolean;
  woocommerce?: boolean;
  bigcommerce?: boolean;
  magento?: boolean;
  sfcc?: boolean;
  currency?: string | null;
  root?: string;
  variantPath?: string;
  selectedVariantId?: string | null;
  variants?: Array<{ id: string; title: string; sku: string }>;
} = {};

let detectedPlatform: PlatformKind = 'custom';
/** When the store itself last told what is in the cart. */
let lastStoreWordAt = 0;
let siteActive = false;
/** False until the shopper has agreed on the welcome page. Nothing is read or watched before that. */
let started = false;
let lastObservedHref = window.location.href;
let checkedEmptyForHref = '';
let checkedThankYouForHref = '';
let rowPriceTimers: number[] = [];
let routeFallbackTimer: number | undefined;

/**
 * Page reached with the browser's Back/Forward button (or restored from its page cache). What it shows about the
 * cart can be older than what the shopper has added since, so nothing on it may remove items from OneBag during
 * the brief history-restoration window. Hash/modal popstates on the same pathname never poison the page.
 */
const HISTORY_WINDOW_MS = 6000;
let historyPage: string | null = null;
let historyPageUntil = 0;
let lastKnownPathname = window.location.pathname;
const pageKey = () => window.location.origin + window.location.pathname;
const cameFromHistory = () => historyPage === pageKey() && Date.now() < historyPageUntil;
const markHistoryPage = () => {
  historyPage = pageKey();
  historyPageUntil = Date.now() + HISTORY_WINDOW_MS;
};
const clearHistoryPage = () => {
  historyPage = null;
  historyPageUntil = 0;
};
{
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (nav?.type === 'back_forward') markHistoryPage();
}
window.addEventListener('pageshow', (e) => {
  if (e.persisted) markHistoryPage();
});
window.addEventListener('popstate', () => {
  const nextPath = window.location.pathname;
  if (nextPath !== lastKnownPathname) {
    lastKnownPathname = nextPath;
    markHistoryPage();
  }
});

/**
 * The size/colour selected on a Shopify product page, by the store's own id and name. Page buttons are labelled any
 * which way ("color 1"), while this is exactly what the store's cart will call it.
 */
function selectedShopifyVariant(): { id: string; label: string | null; sku: string } | null {
  if (!platformHints.variants?.length || platformHints.variantPath !== window.location.pathname) return null;
  const formId = document.querySelector<HTMLInputElement | HTMLSelectElement>('form[action*="/cart/add"] [name="id"]')?.value;
  const id = formId || new URL(window.location.href).searchParams.get('variant') || platformHints.selectedVariantId;
  const variant = platformHints.variants.find((v) => v.id === id);
  if (!variant) return null;
  const label = variant.title.trim();
  const ownName = label.toLowerCase() === (document.querySelector('h1')?.textContent ?? '').trim().toLowerCase();
  return { id: variant.id, sku: variant.sku, label: !label || ownName || /^(?:default title|null)$/i.test(label) ? null : label };
}

/** Product data from every source on the page, using the size/shade the shopper has selected. */
function readJsonLd(variant = selectedShopifyVariant()): ReturnType<typeof extractFromJsonLd> {
  const url = new URL(window.location.href);
  if (variant) url.searchParams.set('variant', variant.id);
  return extractFromJsonLd(document, url.href, variant?.label ?? extractSelectedVariant(document));
}

function readPage(button?: Element): {
  jsonLd: ReturnType<typeof extractFromJsonLd>;
  candidates: ExtractedProductCandidate[];
  dom: ExtractedProductCandidate;
} {
  const variant = selectedShopifyVariant();
  const jsonLd = readJsonLd(variant);
  const og = extractFromOpenGraph(document, window.location.href);
  const dom = extractFromDom(document, window.location.href, button);
  if (variant && dom.productUrl === window.location.href) {
    for (const c of [jsonLd.candidate, og, dom]) if (c) c.variantLabel = variant.label;
    dom.sku = variant.sku || variant.id;
  }
  return { jsonLd, dom, candidates: [...(jsonLd.candidate ? [jsonLd.candidate] : []), ...(og ? [og] : []), dom] };
}

/**
 * Collect a small, bounded text sample without calling `document.body.innerText` (which triggers
 * a full-document synchronous layout reflow on every non-store site).
 */
function readLightweightTextSample(): string {
  const parts: string[] = [];
  const metaDesc =
    document.querySelector('meta[name="description"], meta[property="og:description"]')?.getAttribute('content')?.trim() ?? '';
  if (metaDesc) parts.push(metaDesc.slice(0, 400));
  const h1 = document.querySelector('h1')?.textContent?.trim();
  if (h1) parts.push(h1.slice(0, 200));
  const root = document.querySelector('main, [role="main"], #main, .main-content') ?? document.body;
  if (root) {
    let collected = '';
    try {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          const tag = parent.tagName;
          if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'SVG' || tag === 'TEMPLATE') {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      while (collected.length < 4000) {
        const node = walker.nextNode();
        if (!node) break;
        const chunk = node.nodeValue?.trim();
        if (chunk) collected += (collected ? ' ' : '') + chunk;
      }
    } catch {
      collected = (root.textContent ?? '').slice(0, 4000);
    }
    if (collected) parts.push(collected.slice(0, 4000));
  }
  return parts.join(' ').slice(0, 4000);
}

function runClassification(productNames?: string): void {
  const jsonLd = extractFromJsonLd(document, window.location.href);
  const og = extractFromOpenGraph(document, window.location.href);
  const hasCartAffordance = Boolean(
    document.querySelector('a[href*="/cart" i], a[href*="/bag" i], [aria-label*="cart" i], [aria-label*="bag" i], button[name="add"]'),
  );
  const bodySample = readLightweightTextSample();
  const hasCurrencySymbol = /(?:₹|\bRs\.?|\$|€|£|\bAED\b|¥)\s*\d/.test(bodySample);

  const result = scoreLifestyleStore({
    origin: window.location.origin,
    pathname: window.location.pathname,
    title: document.title,
    textSample: bodySample,
    productNames,
    hasProductSchema: jsonLd.hasProductSchema,
    hasOpenGraphProduct: Boolean(og),
    hasCartAffordance,
    hasCurrencySymbol,
    platformHints: {
      ...platformHints,
      shopify: platformHints.shopify || Boolean(document.querySelector('link[href*="cdn.shopify.com"], script[src*="cdn.shopify.com"]')),
      woocommerce: platformHints.woocommerce || Boolean(document.body?.className?.includes('woocommerce')),
    },
  });

  detectedPlatform = result.platform;
  siteActive = result.tier !== 'silent' || knownStore();
  if (siteActive) rememberStore();
  syncRouteFallbackTimer();
}

/** A cart page alone says little about what a store sells; the product page before it did. */
const STORE_KEY = 'onebag-store';
function knownStore(): boolean {
  try {
    return sessionStorage.getItem(STORE_KEY) === '1';
  } catch {
    return false;
  }
}
function rememberStore(): void {
  try {
    sessionStorage.setItem(STORE_KEY, '1');
  } catch {
    // Storage is blocked on this site: every page is judged by itself
  }
}

/** The product an Add button belongs to: its card on a listing page, otherwise the page itself. */
function readAddedProduct(
  button: Element,
): { candidate: ExtractedProductCandidate; orgName: string | null; orgLogo: string | null; fromCard: boolean } | null {
  const { jsonLd, dom, candidates } = readPage(button);
  const fromCard = dom.productUrl !== window.location.href;
  const candidate = fromCard ? dom : mergeCandidates(candidates);
  // Only the page knows how many the shopper chose
  if (candidate) candidate.quantity = dom.quantity;
  return candidate ? { candidate, orgName: jsonLd.orgName, orgLogo: jsonLd.orgLogo, fromCard } : null;
}

/** When the store was asked something, and when it answered: answers can overtake each other. */
interface AskTime {
  sentAt?: number;
  answeredAt?: number;
}

function describeStore(
  orgName?: string | null,
  orgLogo?: string | null,
  opts?: { includeReturnDays?: boolean },
) {
  const logoUrls = extractLogoCandidatesFromDom(document, window.location.origin, orgLogo);
  // Inline SVG is strictly a fallback behind real apple-touch-icon / Organization.logo / favicon
  const inlineLogoSvg = extractInlineHeaderLogoSvg(document);
  if (inlineLogoSvg) logoUrls.push(inlineLogoSvg);
  return {
    storeName: orgName || extractSiteNameFromMeta(document) || domainToDisplayName(window.location.origin),
    logoUrls,
    platform: detectedPlatform,
    cartUrl: findCartUrl(document, window.location.origin, detectedPlatform),
    ...(opts?.includeReturnDays
      ? {
          returnDays:
            readReturnDays((document.body?.innerText ?? '').slice(0, 60_000)) ??
            getStoreQuirk(window.location.origin)?.returnDays ??
            null,
        }
      : {}),
  };
}

function sendCapture(candidate: ExtractedProductCandidate, orgName?: string | null, orgLogo?: string | null, quiet = false, time: AskTime = {}): void {
  chrome.runtime.sendMessage(
    {
      type: 'ONEBAG_CAPTURE_ITEM',
      payload: { candidate, ...describeStore(orgName, orgLogo, { includeReturnDays: true }), quiet, ...time },
    },
    (res: {
      ok?: boolean;
      itemId?: string;
      merged?: boolean;
      previousQty?: number;
      undo?: { mode?: string; variantLabel?: string; previousQty?: number };
      showToast?: boolean;
      title?: string;
      variantLabel?: string | null;
    } | undefined) => {
      if (chrome.runtime.lastError || !started) return;
      // A newer look at the cart didn't have it: ask once more to be certain
      if (res?.ok && !res.itemId && canAskStore(detectedPlatform)) {
        lastStoreWordAt = 0;
        askSoon([700], { removing: false, details: candidate });
      }
      if (res?.ok && res.itemId && !canAskStore(detectedPlatform) && !isCartPagePath(window.location.pathname)) {
        // Many stores now slide the bag open
        sentPrices = '';
        for (const id of rowPriceTimers) window.clearTimeout(id);
        rowPriceTimers = [1200, 3000, 6000].map((wait) =>
          window.setTimeout(() => {
            if (started) sendRowPrices(readCartRows(document, window.location.href));
          }, wait),
        );
      }
      if (res?.ok && res.showToast && res.itemId) {
        const toastTitle =
          res.undo?.mode === 'remove-variant' && res.undo.variantLabel
            ? `${res.title || candidate.title || 'Item'} (+${res.undo.variantLabel})`
            : res.title || candidate.title || 'Added to OneBag';
        showUndoToast(toastTitle, res.itemId, Boolean(res.merged), res.previousQty, res.undo);
      }
    },
  );
}

function showUndoToast(
  title: string,
  itemId: string,
  merged = false,
  previousQty?: number,
  undo?: { mode?: string; variantLabel?: string; previousQty?: number },
): void {
  showToast(tContent('Added · {title}', { title }), '#C9975A', { type: 'ONEBAG_UNDO_ITEM', itemId, merged, previousQty, undo });
}

/**
 * Plain stores answer "Add to bag" by loading a new page, which ends this script before it can see whether the add
 * worked. Leave a note for the next page of the same store, which can.
 */
const PENDING_KEY = 'onebag-pending-add';
const PENDING_MAX_AGE_MS = 20_000;

interface PendingAdd {
  candidate: ExtractedProductCandidate;
  orgName: string | null;
  orgLogo: string | null;
  badge: number | null;
  at: number;
}

function setPendingAdd(pending: PendingAdd | null): void {
  try {
    if (pending) sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    else sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // Storage is blocked on this site: stores that don't reload the page still work
  }
}

/** Picked up once, as the page starts: notes written later belong to clicks on this page, not on the one before. */
function takePendingAdd(): PendingAdd | null {
  try {
    const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? 'null') as PendingAdd | null;
    setPendingAdd(null);
    return pending?.candidate?.title && Date.now() - pending.at < PENDING_MAX_AGE_MS && !cameFromHistory() ? pending : null;
  } catch {
    return null;
  }
}

let previousPageAdd: PendingAdd | null = null;

const plain = (text: string | null | undefined): string => (text ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

/** The page after an "Add to bag" that loaded a new page: does it show that the item is in? */
function confirmPendingAdd(): void {
  const pending = previousPageAdd;
  if (!pending?.candidate.title || canAskStore(detectedPlatform)) return;
  const done = () => {
    previousPageAdd = null;
  };
  const title = plain(pending.candidate.title);
  const rows = isCartPagePath(window.location.pathname) ? readCartRows(document, window.location.href) : [];
  if (rows.some((r) => r.quantity && plain(r.title).includes(title.slice(0, 24)))) {
    // The bag shows how many there are, which is better than adding one to whatever OneBag has
    done();
    sendRows(rows, pending.candidate);
    return;
  }
  const inCart =
    isCartPagePath(window.location.pathname) &&
    !isExplicitEmptyCartPage(document, window.location.pathname) &&
    plain(document.body?.innerText).includes(title.slice(0, 24));
  const counted = (readCartBadgeCount(document) ?? 0) > (pending.badge ?? 0);
  if (!inCart && !counted && readNotices(document).added === 0) return;
  done();
  sendCapture(pending.candidate, pending.orgName, pending.orgLogo);
}

interface SyncResponse {
  ok?: boolean;
  known?: boolean;
  changedCount?: number;
  addedItems?: number;
  summary?: string | null;
  restoreRecords?: CartItemRecord[];
  createdIds?: string[];
  showToast?: boolean;
}

function handleSyncResponse(res: SyncResponse | undefined): void {
  if (chrome.runtime.lastError || !res?.ok || !res.changedCount) return;
  lastStoreWordAt = Date.now();
  const records = res.restoreRecords ?? [];
  const createdIds = res.createdIds ?? [];
  if (!res.showToast || !res.summary || records.length + createdIds.length === 0) return;
  showToast(res.summary, res.addedItems ? '#C9975A' : '#B44A2C', { type: 'ONEBAG_RESTORE_ITEMS', records, createdIds });
}

/** Bring OneBag in line with a store's cart. */
function sendCart(
  cart: { items: ExtractedProductCandidate[]; totalCount?: number; partial?: boolean },
  options: AskTime & { read?: boolean; evenDismissed?: boolean; allowRemovals: boolean; addMissing: boolean; details?: ExtractedProductCandidate | null },
  done?: (res: SyncResponse | undefined) => void,
): void {
  // Judged before its bag had loaded: what is in it says best what the store sells
  if (options.addMissing && !siteActive && cart.items.length > 0) runClassification(cart.items.map((i) => i.title).join(' '));
  if (cart.items.length > 0) scanFreeShippingHint(cart.items);
  const addMissing = options.addMissing && (siteActive || options.evenDismissed === true);
  chrome.runtime.sendMessage(
    {
      type: 'ONEBAG_SYNC_CART_SNAPSHOT',
      origin: window.location.origin,
      items: cart.items,
      totalCount: cart.partial ? undefined : cart.totalCount,
      partial: cart.partial,
      ...options,
      addMissing,
      ...(addMissing ? describeStore(undefined, undefined, { includeReturnDays: true }) : {}),
    },
    (res: SyncResponse | undefined) => {
      handleSyncResponse(res);
      done?.(res);
    },
  );
}

/** Rows on the page say what is there, but one that couldn't be read is not proof that something is gone. */
function sendRows(rows: CartRow[], details?: ExtractedProductCandidate | null, addMissing = true): void {
  const items = cartRowsToLines(rows, window.location.origin);
  if (items.length > 0) sendCart({ items, partial: true }, { read: true, allowRemovals: false, addMissing, details });
}

function addRows(rows: CartRow[], evenDismissed: boolean): void {
  sendCart({ items: cartRowsToLines(rows, window.location.origin), partial: true }, { read: true, allowRemovals: false, addMissing: true, evenDismissed });
}

/** The store's bag as last heard from the store itself, for offering to bring it over. */
let heardCart: ExtractedProductCandidate[] | null = null;
/** Throttles `ONEBAG_STORE_SHIPPING_HINT` to at most once per page visit per origin. */
let sentShippingHintOrigin = '';

function bagSubtotalMinor(
  items: ReadonlyArray<{ priceMinor?: number | null; quantity?: number | null; currency?: string | null }> | null | undefined,
  currency: string,
): number | null {
  if (!items || items.length === 0) return null;
  const target = currency.toUpperCase();
  let sum = 0;
  for (const item of items) {
    if (!item.priceMinor || !Number.isFinite(item.priceMinor) || item.priceMinor <= 0) return null;
    if (item.quantity === null) return null;
    const qty = item.quantity === undefined ? 1 : Math.round(item.quantity);
    if (!Number.isFinite(qty) || qty <= 0) return null;
    const itemCur = item.currency?.trim().toUpperCase();
    if (itemCur && itemCur !== target) return null;
    sum += Math.round(item.priceMinor) * qty;
  }
  return sum > 0 ? sum : null;
}

function readCartAreaText(): string {
  const pathname = window.location.pathname;
  const areas = findCartAreas(document, pathname, true);
  if (areas.length === 0) return '';
  const chunks: string[] = [];
  let totalLen = 0;
  for (const area of areas) {
    const text = ((area as HTMLElement).innerText ?? area.textContent ?? '').trim();
    if (!text) continue;
    const slice = text.slice(0, Math.max(0, 8000 - totalLen));
    if (slice) {
      chunks.push(slice);
      totalLen += slice.length;
    }
    if (totalLen >= 8000) break;
  }
  if (isCartPagePath(pathname) && totalLen < 8000 && areas[0] !== document.body && document.body) {
    const banner = document.querySelector('header, [role="banner"], [class*="announcement" i], [class*="shipping" i]');
    const bannerText = ((banner as HTMLElement | null)?.innerText ?? banner?.textContent ?? '').trim();
    if (bannerText) chunks.push(bannerText.slice(0, 8000 - totalLen));
  }
  return chunks.join(' ').trim();
}

/** Detect free-shipping thresholds from visible cart page or slide-out cart drawer copy (throttled once per visit per origin). */
function scanFreeShippingHint(
  knownItems?: ReadonlyArray<{ priceMinor?: number | null; quantity?: number | null; currency?: string | null }> | null,
): void {
  if (!started || (!siteActive && !isCartPagePath(window.location.pathname))) return;
  const origin = window.location.origin;
  if (!origin || origin === 'null' || sentShippingHintOrigin === origin) return;
  const cartText = readCartAreaText();
  if (!cartText) return;

  const items = knownItems && knownItems.length > 0 ? knownItems : heardCart;
  const fallbackCurrency =
    items?.find((i) => i.currency)?.currency ||
    platformHints.currency ||
    readPageCurrency(document) ||
    inferCurrencyFromOrigin(origin);
  const hint = extractFreeShippingHint(cartText, fallbackCurrency);
  if (!hint) return;

  let thresholdMinor =
    typeof hint.thresholdMinor === 'number' && Number.isFinite(hint.thresholdMinor) && hint.thresholdMinor > 0
      ? Math.round(hint.thresholdMinor)
      : null;
  if (!thresholdMinor && typeof hint.remainingMinor === 'number' && Number.isFinite(hint.remainingMinor) && hint.remainingMinor > 0) {
    const subtotal = bagSubtotalMinor(items, hint.currency);
    if (subtotal && subtotal > 0) {
      const implied = Math.round(subtotal + hint.remainingMinor);
      if (Number.isSafeInteger(implied) && implied > 0) {
        thresholdMinor = implied;
      }
    }
  }
  if (!thresholdMinor) return;

  sentShippingHintOrigin = origin;
  chrome.runtime.sendMessage(
    { type: 'ONEBAG_STORE_SHIPPING_HINT', origin, thresholdMinor, currency: hint.currency },
    () => {
      void chrome.runtime.lastError;
    },
  );
}

/** What is in this store's bag right now, from the best source there is. Null when it can't be read from this page. */
async function readWholeBag(): Promise<ExtractedProductCandidate[] | null> {
  if (canAskStore(detectedPlatform) && !heardCart) {
    const cart = await askStoreForCart(detectedPlatform, platformHints.root ?? '/', platformHints.currency ?? null);
    if (cart) heardCart = cart.items;
  }
  const rows = cartRowsToLines(readCartRows(document, window.location.href), window.location.origin);
  // An open bag is never older than what the store said before
  const bag = heardCart && (heardCart.length >= rows.length || canAskStore(detectedPlatform)) ? heardCart : rows.length > 0 ? rows : heardCart;
  scanFreeShippingHint(bag);
  return bag;
}

const OFFERED_KEY = 'onebag-offered';

/** Someone who already had a full bag here before OneBag should not have to open it to get it over. Asked once per visit. */
async function offerWholeBag(): Promise<void> {
  try {
    if (!siteActive || isCartPagePath(window.location.pathname) || isThankYouPath(window.location.pathname) || sessionStorage.getItem(OFFERED_KEY)) return;
    const items = await readWholeBag();
    if (!items || items.length === 0) return;
    sessionStorage.setItem(OFFERED_KEY, '1');
    const res = (await chrome.runtime.sendMessage({ type: 'ONEBAG_COUNT_MISSING', origin: window.location.origin, items })) as { missing?: number } | undefined;
    const n = res?.missing ?? 0;
    // One that was just added is on its way in already
    if (n === 0 || waitingAdds.length > 0) return;
    showToast(tContent("{n} item in your bag here isn't in OneBag yet|{n} items in your bag here aren't in OneBag yet", { n }), '#C9975A', undefined, {
      label: tContent('Add all'),
      run: () => sendCart({ items, partial: true }, { read: true, allowRemovals: false, addMissing: true, evenDismissed: true }),
    });
  } catch {
    // Storage blocked, or OneBag was just updated: the side panel offers the same
  }
}

function sendRemoval(target: Record<string, unknown>): void {
  chrome.runtime.sendMessage({ type: 'ONEBAG_REMOVE_FROM_CART', origin: window.location.origin, target }, handleSyncResponse);
}

// ---------------------------------------------------------------------------------------------------------------
// Asking the store for its cart
// ---------------------------------------------------------------------------------------------------------------

let askTimers: number[] = [];
/** A removal still waiting to be looked up; a later add must not make us forget it. */
let askRemoving = false;

/**
 * Ask the store for its cart a moment after something changed. Later tries are for slow stores, and are dropped as
 * soon as the store has told us by itself or an earlier try showed the change.
 */
function askSoon(delays: number[], options: { removing: boolean; details?: ExtractedProductCandidate | null }): void {
  const since = Date.now();
  askTimers.forEach((t) => window.clearTimeout(t));
  askRemoving ||= options.removing;
  askTimers = delays.map((delay, i) =>
    window.setTimeout(async () => {
      if (lastStoreWordAt >= since || isThankYouPath(window.location.pathname)) return;
      const cart = await askStoreForCart(detectedPlatform, platformHints.root ?? '/', platformHints.currency ?? null);
      if (!cart) {
        // It has no such address after all: go by what the page shows
        if (!canAskStore(detectedPlatform)) {
          if (previousPageAdd) confirmPendingAdd();
          rowsUntil = Date.now() + ROWS_WAIT_MS;
          watchPage();
        }
        return;
      }
      heardCart = cart.items;
      sendCart(cart, {
        read: true,
        sentAt: cart.askedAt,
        answeredAt: cart.answeredAt,
        // Adding something is no reason to take other things away: a cart that expired would empty the bag
        allowRemovals: askRemoving || isCartPagePath(window.location.pathname),
        addMissing: true,
        details: options.details ?? null,
      }, (res) => {
        if (res?.changedCount) finishAdds();
      });
      if (i === delays.length - 1) askRemoving = false;
    }, delay),
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Watching the page after a click, for stores that can't be asked
// ---------------------------------------------------------------------------------------------------------------

interface WaitingAdd extends PendingAdd {
  button: Element;
  path: string;
  label: string;
  notices: ReturnType<typeof readNotices>;
  windows: number;
  /** Product page without a counter to watch: assume it worked unless the page asks for something first. */
  assume: boolean;
  /** The store answered an add request with "OK". */
  answered?: boolean;
  /** First sign that it worked: when, and how many units. Messages come and go, so once is enough. */
  seen?: { at: number; units: number };
}

const LOOK_EVERY_MS = 400;
const ADD_WAIT_MS = 20_000;
const ROWS_WAIT_MS = 12_000;
const ROWS_KEY = 'onebag-bag-rows';

let waitingAdds: WaitingAdd[] = [];
let rowsUntil = 0;
/** The bag's rows as last settled, to notice what the shopper changes. */
let bagRows: CartRow[] = [];
let bagRowsPath = '';
/** The store's counter before the change. */
let bagBadge = 0;
let removePressedAt = 0;
/** Since when the bag shows no rows at all. */
let noRowsSince = 0;
let actedAt = 0;
let lastDifference = '';
let sentRowsFor = '';
let lastLook = '';
let lookTimer: number | undefined;

const openWindows = (): number =>
  Array.from(document.querySelectorAll('[role="dialog"], dialog[open], [class*="modal" i], [class*="popup" i], [class*="bottom-sheet" i]')).filter((el) =>
    (el as HTMLElement).checkVisibility?.(),
  ).length;

function watchPage(): void {
  lookTimer ??= window.setInterval(() => {
    const now = Date.now();
    if (waitingAdds.length > 0) lookForAdds(now);
    if (now < rowsUntil) lookAtRows();
    if (waitingAdds.length === 0 && now >= rowsUntil) {
      window.clearInterval(lookTimer);
      lookTimer = undefined;
    }
  }, LOOK_EVERY_MS);
}

function finishAdds(): void {
  waitingAdds = [];
  setPendingAdd(null);
}

/** Has the page given any sign that the oldest waiting add worked? Returns how many units it seems to be, or 0. */
function signOfAdd(add: WaitingAdd, now: number): number {
  const units = add.candidate.quantity ?? 1;
  const badge = readCartBadgeCount(document);
  // Many stores only render the counter once the bag has something in it
  const gained = badge === null ? 0 : badge - (add.badge ?? 0);
  if (gained > 0) return add.badge !== null && waitingAdds.length === 1 && gained <= 10 ? Math.max(gained, units) : units;
  if (add.answered) return units;
  if (add.button.isConnected && !saysAdded(add.label) && saysAdded(add.button.textContent ?? '')) return units;
  const notices = readNotices(document);
  if (notices.added > add.notices.added) return units;
  // The message from an earlier add went away; the next one is ours
  add.notices.added = notices.added;
  const asked = notices.chooseFirst > add.notices.chooseFirst || openWindows() > add.windows;
  return add.assume && !asked && now - add.at > 1800 ? units : 0;
}

function lookForAdds(now: number): void {
  waitingAdds = waitingAdds.filter((a) => now - a.at < ADD_WAIT_MS);
  const add = waitingAdds[0];
  // The store's own cart says it better
  if (!add || canAskStore(detectedPlatform)) return;
  if (!add.seen) {
    const units = signOfAdd(add, now);
    // The store's answer to the add may be a moment behind the counter, and is more exact: act on the next look
    if (units > 0) add.seen = { at: now, units };
    return;
  }
  const { units } = add.seen;

  waitingAdds.shift();
  if (waitingAdds.length === 0) setPendingAdd(null);
  for (const next of waitingAdds) {
    next.badge = (next.badge ?? 0) + (add.candidate.quantity ?? 1);
    next.notices = { ...next.notices, added: next.notices.added + 1 };
  }
  // A size picked after the click is still selected on the page
  const samePage = add.path === window.location.pathname && add.button.isConnected;
  const variantLabel = add.candidate.variantLabel ?? (samePage ? readAddedProduct(add.button)?.candidate.variantLabel : null) ?? null;
  sendCapture({ ...add.candidate, quantity: units, variantLabel }, add.orgName, add.orgLogo);
}

function rememberRows(rows: CartRow[]): void {
  try {
    if (rows.length > 0) sessionStorage.setItem(ROWS_KEY, JSON.stringify({ rows, at: Date.now() }));
    else sessionStorage.removeItem(ROWS_KEY);
  } catch {
    // Only stores that reload the page after a change need this
  }
}

/** The bag as it was before a change that loaded this page. */
function recallRows(): CartRow[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(ROWS_KEY) ?? 'null') as { rows: CartRow[]; at: number } | null;
    sessionStorage.removeItem(ROWS_KEY);
    return saved && Date.now() - saved.at < 30_000 && Array.isArray(saved.rows) && !cameFromHistory() ? saved.rows : [];
  } catch {
    return [];
  }
}

function bagLooksEmpty(): boolean {
  if (isExplicitEmptyCartPage(document, window.location.pathname)) return true;
  if (bagBadge > 0 && (readCartBadgeCount(document) ?? 0) === 0) return true;
  // "Subtotal ₹0" says the same without words
  if (isCartPagePath(window.location.pathname) && /\b(?:sub\s?total|total)\b[^₹$€£\d]{0,60}(?:₹|Rs\.?|\$|€|£)\s?0(?:[.,]0+)?(?![\d.,])/i.test(document.body.innerText)) return true;
  return findCartAreas(document, window.location.pathname, true).some((el) => saysCartIsEmpty((el as HTMLElement).innerText ?? ''));
}

let sentPrices = '';

/** A slide-out bag shows what the shopper really pays, which can differ from the product page. */
function sendRowPrices(rows: CartRow[]): void {
  const priced = rows.filter((r) => r.priceMinor !== null && r.currency);
  const key = JSON.stringify(priced.map((r) => [r.title, r.variantLabel, r.priceMinor]));
  if (priced.length === 0 || key === sentPrices) return;
  sentPrices = key;
  chrome.runtime.sendMessage({
    type: 'ONEBAG_BAG_PRICES',
    origin: window.location.origin,
    rows: priced.map((r) => ({
      target: { title: r.title, productUrl: r.productUrl, variantLabel: r.variantLabel, text: r.text, onlyRow: rows.filter((o) => o.title === r.title).length === 1 },
      priceMinor: r.priceMinor,
      currency: r.currency,
    })),
  });
}

function lookAtRows(): void {
  const { pathname } = window.location;
  const rows = readCartRows(document, window.location.href);
  const look = JSON.stringify(rows.map((r) => [r.title, r.variantLabel, r.quantity]));
  const steady = look === lastLook;
  if (rows.length > 0) noRowsSince = 0;
  lastLook = look;
  const settle = () => {
    lastDifference = '';
    if (rows.length === 0) return;
    bagRows = rows;
    bagRowsPath = pathname;
    if (steady) scanFreeShippingHint(heardCart ?? rows);
    if (steady && !isCartPagePath(pathname)) sendRowPrices(rows);
    // Once per visit to the cart page: pick up quantities, and anything OneBag missed
    if (steady && isCartPagePath(pathname) && sentRowsFor !== window.location.href && !cameFromHistory()) {
      sentRowsFor = window.location.href;
      // Even when the store has told what is in the bag, the page may know the link and photo
      sendRows(rows, previousPageAdd?.candidate, lastStoreWordAt < pageStartedAt);
    }
  };
  // The store has already told what changed
  if (bagRows.length === 0 || lastStoreWordAt > actedAt) return settle();

  const { removed, changed } = compareCartRows(bagRows, rows);
  if (removed.length + changed.length === 0) return settle();
  // A list being redrawn is briefly incomplete: only believe what two looks in a row agree on
  const difference = JSON.stringify([removed.map((r) => [r.title, r.variantLabel]), changed.map((r) => [r.title, r.variantLabel, r.quantity])]);
  if (difference !== lastDifference) {
    lastDifference = difference;
    return;
  }
  // A row nobody has seen before while an old one seems gone: usually a question in front of it ("Remove … from bag?")
  const inTheWay = removed.length > 0 && rows.some((r) => !bagRows.some((b) => b.title === r.title));
  if (inTheWay && removed.some((r) => plain(document.body.innerText).includes(plain(r.title)))) return;
  if (removed.length === bagRows.length) {
    if (rows.length === 0) {
      // Closed, or really empty? Not every store says so: the last item gone for good after "Remove" is just as clear
      const now = Date.now();
      noRowsSince ||= now;
      const pressed = removePressedAt > now - ROWS_WAIT_MS && isCartPagePath(pathname) && bagRowsPath === pathname;
      // With more than one row gone (a free gift leaves too), none of them may be named anywhere, and nothing still loading
      const allGone = () => {
        const text = plain(document.body.innerText);
        const loading = Array.from(document.querySelectorAll('[class*="skeleton" i], [class*="shimmer" i], [class*="spinner" i], [class*="loader" i], [aria-busy="true"]')).some((el) => (el as HTMLElement).checkVisibility?.());
        return text.length > 40 && !loading && !bagRows.some((r) => text.includes(plain(r.title)));
      };
      const lastOneRemoved = pressed && (bagRows.length === 1 ? now - noRowsSince > 2500 : now - noRowsSince > 4500 && allGone());
      if (!bagLooksEmpty() && !lastOneRemoved) return;
      bagRows = [];
      lastDifference = '';
      sendRemoval({ removeAll: true });
      return;
    }
    // Something else altogether is on screen now
    if (!isCartPagePath(pathname) || bagRowsPath !== pathname) return settle();
  }
  const bagBefore = bagRows;
  const targetOf = (row: CartRow) => ({
    title: row.title,
    productUrl: row.productUrl,
    variantLabel: row.variantLabel,
    text: row.text,
    onlyRow: bagRows.filter((r) => r.title === row.title).length === 1,
  });
  for (const row of removed) sendRemoval(targetOf(row));
  for (const row of changed) {
    chrome.runtime.sendMessage(
      {
        type: 'ONEBAG_UPDATE_CART_QTY',
        origin: window.location.origin,
        target: targetOf(row),
        quantity: row.quantity,
      },
      (res: SyncResponse | undefined) => {
        handleSyncResponse(res);
        // Not in OneBag yet: changing how many you want is a good moment to pick it up
        const was = bagBefore.find((r) => r.title === row.title && r.variantLabel === row.variantLabel);
        if (res?.known === false) addRows([{ ...row, priceMinor: row.priceMinor ?? was?.priceMinor ?? null, currency: row.currency ?? was?.currency ?? null }], (row.quantity ?? 0) > (was?.quantity ?? 0));
      },
    );
  }
  bagRows = rows;
  settle();
}

/** The shopper used something in the bag: a button, a quantity field, a "Remove?" question. */
function noteCartAction(certain: boolean, removing = false): void {
  const now = Date.now();
  if (removing) removePressedAt = now;
  if (canAskStore(detectedPlatform)) {
    const rows = readCartRows(document, window.location.href);
    // A size chart or the "−" on a product page is not the bag. If the store has meanwhile forgotten the cart, looking
    // it up because of such a click would empty OneBag.
    if (rows.length === 0 && !removing && !isCartPagePath(window.location.pathname)) return;
    rememberRows(rows);
    askSoon(certain ? [800, 2500, 6000] : [900], { removing: true });
    return;
  }
  // Runs before the store's own code, so this is still the bag from before the change
  if (now >= rowsUntil || bagRows.length === 0) {
    const rows = readCartRows(document, window.location.href);
    if (rows.length > 0) {
      bagRows = rows;
      bagRowsPath = window.location.pathname;
      lastDifference = '';
    }
  }
  bagBadge = readCartBadgeCount(document) || bagBadge;
  actedAt = now;
  rememberRows(bagRows);
  rowsUntil = now + ROWS_WAIT_MS;
  watchPage();
}

const pageStartedAt = Date.now();
/** The size last pressed on this product: many stores mark the choice with nothing but a colour. */
let pickedOption: { path: string; label: string } | null = null;

function withPickedOption(candidate: ExtractedProductCandidate): ExtractedProductCandidate {
  if (pickedOption?.path !== window.location.pathname) return candidate;
  const { label } = pickedOption;
  const parts = (candidate.variantLabel ?? '').split(/[/·,|]/).map((s) => s.replace(/^\s*size\s+/i, '').trim());
  // The page already says which size it is, whether that is this one or a later choice
  if (parts.some((part) => part && (part.toLowerCase() === label.toLowerCase() || isSizeLabel(part)))) return candidate;
  return { ...candidate, variantLabel: [candidate.variantLabel, label].filter(Boolean).join(' · ') };
}

let openedCartFor = '';

/** On the cart page: make OneBag match it, whatever happened before. */
function openCartPage(): void {
  if (!isCartPagePath(window.location.pathname) || openedCartFor === window.location.href) return;
  openedCartFor = window.location.href;
  scanFreeShippingHint(heardCart);
  if (canAskStore(detectedPlatform)) {
    askSoon([0, 3000], { removing: false, details: previousPageAdd?.candidate });
    return;
  }
  rowsUntil = Date.now() + ROWS_WAIT_MS;
  watchPage();
}

/** Runs once per order page, and never for one reopened with Back: newer items are not part of that order. */
function markPurchased(): void {
  if (checkedThankYouForHref === window.location.href) return;
  checkedThankYouForHref = window.location.href;
  if (cameFromHistory()) return;
  chrome.runtime.sendMessage(
    { type: 'ONEBAG_MARK_PURCHASED', origin: window.location.origin, orderKey: orderKeyFromUrl(window.location.href) },
    handleSyncResponse,
  );
}

function readMetaAvailability(): ItemAvailability | undefined {
  const raw =
    document.querySelector('meta[property="product:availability"], meta[property="og:availability"]')?.getAttribute('content')?.trim().toLowerCase() ?? '';
  if (!raw) return undefined;
  if (/(?:out[-_\s]?of[-_\s]?stock|sold[-_\s]?out|discontinued|unavailable|^oos$)/i.test(raw)) return 'out_of_stock';
  if (/(?:in[-_\s]?stock|instock|available|pre[-_\s]?order|limited[-_\s]?availability|online[-_\s]?only)/i.test(raw)) return 'in_stock';
  return 'unknown';
}

/** On a product the shopper already has in OneBag (or matching another store's item), pass on today's price & metadata. */
function checkSeenPrice(): void {
  if (!started || !siteActive || cameFromHistory()) return;
  const { candidate: ldCandidate, orgName } = readJsonLd();
  const ogCandidate = !ldCandidate?.priceMinor ? extractFromOpenGraph(document, window.location.href) : null;
  const candidate = ldCandidate?.priceMinor
    ? ldCandidate
    : ldCandidate || (ogCandidate?.priceMinor && ogCandidate.title ? ogCandidate : null);
  if (!candidate) return;
  const availability = candidate.availability ?? readMetaAvailability();
  if (!candidate.priceMinor && !availability) return;
  const enriched: ExtractedProductCandidate = availability ? { ...candidate, availability } : candidate;
  const storeName = orgName || extractSiteNameFromMeta(document) || domainToDisplayName(window.location.origin);
  const unitSize = parseUnitSize(`${enriched.title ?? ''} ${enriched.variantLabel ?? ''}`);
  chrome.runtime.sendMessage(
    {
      type: 'ONEBAG_PRICE_SEEN',
      origin: window.location.origin,
      storeOrigin: window.location.origin,
      storeName,
      candidate: enriched,
      title: enriched.title ?? null,
      brand: enriched.brand ?? null,
      gtin: enriched.gtin ?? null,
      unitSize,
      priceMinor: enriched.priceMinor ?? null,
      currency: enriched.currency ?? null,
      productUrl: enriched.productUrl,
      availability,
    },
    (res: { ok?: boolean; drop?: { title: string; dropMinor: number; currency: string } | null } | undefined) => {
      if (chrome.runtime.lastError || !started || !res?.drop) return;
      showToast(tContent('{amount} cheaper than when you added it', { amount: formatMoney(res.drop.dropMinor, res.drop.currency) }), '#4FB58E');
    },
  );
}

/** Before choosing a size: remind the shopper which one they usually take here. Once per kind of product and visit. */
function hintUsualSize(): void {
  if (!started || !siteActive || cameFromHistory() || isCartPagePath(window.location.pathname) || !hasOpenChoice(document)) return;
  const title = document.querySelector('h1')?.textContent?.trim();
  if (!title || (document.getElementById('onebag-toast-host')?.isConnected ?? false)) return;
  chrome.runtime.sendMessage(
    { type: 'ONEBAG_USUAL_SIZE', origin: window.location.origin, title, productUrl: window.location.href },
    (res: { size?: string | null } | undefined) => {
      if (chrome.runtime.lastError || !started || !res?.size) return;
      try {
        const key = `onebag-size-${res.size}`;
        if (sessionStorage.getItem(key)) return;
        sessionStorage.setItem(key, '1');
      } catch {
        return;
      }
      showToast(tContent('You usually take {size} here', { size: res.size }), '#C9975A');
    },
  );
}

let emptyCartTimer: number | undefined;

function checkCartLifecyclePages(): void {
  const path = window.location.pathname;
  const href = window.location.href;

  if (isThankYouPath(path) && checkedThankYouForHref !== href) {
    markPurchased();
    return;
  }

  if (isCartPagePath(path) && !isThankYouPath(path) && checkedEmptyForHref !== href) {
    window.clearTimeout(emptyCartTimer);
    emptyCartTimer = window.setTimeout(() => {
      emptyCartTimer = undefined;
      if (!started || checkedEmptyForHref === href || cameFromHistory() || isThankYouPath(window.location.pathname)) return;
      if (isExplicitEmptyCartPage(document, window.location.pathname)) {
        checkedEmptyForHref = href;
        chrome.runtime.sendMessage(
          { type: 'ONEBAG_REMOVE_FROM_CART', origin: window.location.origin, target: { removeAll: true } },
          handleSyncResponse,
        );
      }
    }, 1800);
  }
}

// Listen for MAIN-world messages
window.addEventListener('message', (event) => {
  if (!started) return;
  // Same-site frames pass on what they see too: some stores keep the bag in one
  if (event.origin !== window.location.origin || !event.data || event.data.__onebag !== true) return;

  if (event.data.type === 'ONEBAG_PLATFORM_HINTS') {
    platformHints = event.data.hints || {};
    runClassification();
    return;
  }

  if (event.data.type === 'ONEBAG_ROUTE_CHANGE') {
    clearHistoryPage();
    lastKnownPathname = window.location.pathname;
    recheckRoute(true);
    return;
  }

  if (event.data.type === 'ONEBAG_CART_NETWORK') onCartRequest(event.data.payload);
});

type CartRequestMessage = NetworkCartEvent & { kind?: 'change' | 'read'; fromCache?: boolean } & AskTime;

function onCartRequest(net: CartRequestMessage | null | undefined): void {
  if (!net || typeof net.url !== 'string' || net.url.length > 2048 || net.origin !== window.location.origin) return;
  const plat = detectPlatformFromUrl(net.url);
  if (plat) detectedPlatform = plat;
  net.activeCurrency = platformHints.currency ?? null;
  net.pageCurrency = readPageCurrency(document);
  // Answers can overtake each other; when the request was sent tells which one is the latest word
  const recent = (t: unknown) => (typeof t === 'number' && Math.abs(Date.now() - t) < 120_000 ? t : undefined);
  const time: AskTime = { sentAt: recent(net.sentAt), answeredAt: recent(net.answeredAt) };

  // A read only looks at the cart. After Back, or when answered from the HTTP cache, it can be out of date.
  const reading = net.kind === 'read';
  if (reading && (net.fromCache === true || cameFromHistory())) return;
  const adding = !reading && isAddRequest(net.url, net.method, net.operation);
  if (net.status >= 400 || isRefusal(net.responseJson)) {
    // Sold out, or a size still to choose: don't take silence for success
    if (!reading) for (const add of waitingAdds) add.assume = false;
    return;
  }

  const action = parseCartSyncEvent(net);
  if (action.kind !== 'none') {
    if (isThankYouPath(window.location.pathname)) {
      markPurchased();
      return;
    }
    applyCartAnswer(action, { reading, adding, time });
    if (action.kind === 'snapshot' && !action.partial) return;
  }
  if (reading) return;

  if (adding) {
    const parsed = parseNetworkCartEvent(net);
    // Other stores' answers are guesswork: only trust one that names a product and its price, or that follows a click
    const known = parsed.length > 0 && parsed.every((p) => p.confidence >= 0.9);
    const told = parsed.length > 0 && parsed.every((p) => p.title && p.priceMinor) && /add/i.test(net.url);
    if (known || (told && waitingAdds.length === 0)) {
      captureAnswer(parsed, time);
      return;
    }
  }
  // It worked, but the answer doesn't say what is in the cart now
  if (adding) {
    const add = waitingAdds.find((w) => !w.answered && w.at <= (time.sentAt ?? Date.now()) + 100);
    if (add) add.answered = true;
  }
  if (canAskStore(detectedPlatform)) {
    askSoon([200, 1500], { removing: !adding, details: waitingAdds[0]?.candidate });
  } else if (!adding) {
    rowsUntil = Math.max(rowsUntil, Date.now() + ROWS_WAIT_MS / 2);
    watchPage();
  }
}

function applyCartAnswer(
  action: Exclude<CartSyncAction, { kind: 'none' }>,
  { reading, adding, time }: { reading: boolean; adding: boolean; time: AskTime },
): void {
  const onCartPage = isCartPagePath(window.location.pathname);
  if (action.kind === 'snapshot') {
    if (!action.partial) heardCart = action.items;
    if (!action.partial && (!reading || onCartPage)) lastStoreWordAt = Date.now();
    const details = adding ? (waitingAdds[0]?.candidate ?? mergeCandidates(readPage().candidates)) : null;
    if (adding && !action.partial) finishAdds();
    sendCart(action, {
      ...time,
      read: reading,
      // Items go away when the shopper changes the cart, or opens the cart page and they are not in it.
      // A theme re-reading the cart on some other page is not a reason to remove anything.
      allowRemovals: reading || adding ? onCartPage : true,
      // Changing anything in the bag brings along what OneBag didn't have yet
      addMissing: !reading || onCartPage,
      details,
    });
  } else if (action.kind === 'remove') {
    sendRemoval({ ...action });
  } else {
    chrome.runtime.sendMessage(
      { type: 'ONEBAG_UPDATE_CART_QTY', origin: window.location.origin, target: action, quantity: action.quantity, ...time },
      handleSyncResponse,
    );
  }
}

/** The store's answer to an add names what was added. */
function captureAnswer(parsed: ExtractedProductCandidate[], time: AskTime): void {
  lastStoreWordAt = Date.now();
  // Only names the new line: ask again before offering the whole bag
  heardCart = null;
  finishAdds();
  const { jsonLd, candidates } = readPage();
  const bare = (url: string) => url.split('?')[0]!.replace(/\/+$/, '');
  for (const netItem of parsed) {
    const withCurrency = { ...netItem, currency: netItem.currency || platformHints.currency || null };
    const merged = bare(netItem.productUrl) === bare(window.location.href) ? mergeCandidates([withCurrency, ...candidates]) : withCurrency;
    if (merged) sendCapture(merged, jsonLd.orgName, jsonLd.orgLogo, parsed.length > 1, time);
  }
}

/** The bag icon or "View bag", which slides the bag in on many stores. */
function opensBag(target: Element): boolean {
  if (isCartPagePath(window.location.pathname)) return false;
  const control = target.closest('a, button, [role="button"], [class*="cart" i], [class*="bag" i]');
  if (!control || control.querySelectorAll('*').length > 40) return false;
  const words = `${control.getAttribute('href') ?? ''} ${control.getAttribute('aria-label') ?? ''} ${(control.textContent ?? '').slice(0, 40)} ${typeof control.className === 'string' ? control.className : ''} ${control.id}`;
  return /cart|\bbag\b|basket/i.test(words);
}

/** A slide-out bag is as good as the bag page: pick up what OneBag hasn't got. */
function readOpenedBag(): void {
  if (!started) return;
  const rows = readCartRows(document, window.location.href);
  scanFreeShippingHint(heardCart ?? rows);
  if (rows.length === 0) return;
  if (canAskStore(detectedPlatform)) askSoon([0], { removing: false });
  else sendRows(rows);
}

/** For a report the shopper asked for: how well this page can be read, without what is on it. */
function checkPage(): PageCheck {
  const rows = readCartRows(document, window.location.href);
  const { jsonLd, candidates } = readPage();
  const product = mergeCandidates(candidates);
  const onCartPage = isCartPagePath(window.location.pathname);
  // Only a page that says it is a product: its address is included in the report
  const isProduct = !onCartPage && Boolean(jsonLd.hasProductSchema || document.querySelector('meta[property="og:type"][content*="product" i]')) && !isThankYouPath(window.location.pathname);
  return {
    kind: onCartPage ? 'bag' : isProduct ? 'product' : 'other',
    recognised: siteActive,
    platform: detectedPlatform,
    rows: rows.length,
    rowsWithQuantity: rows.filter((r) => r.quantity !== null).length,
    rowsWithPrice: rows.filter((r) => r.priceMinor !== null).length,
    heard: heardCart?.length ?? null,
    counter: readCartBadgeCount(document),
    found: { name: Boolean(product?.title), price: Boolean(product?.priceMinor), size: Boolean(product?.variantLabel) },
  };
}

/** A bare ×, bin or − : any of them can take the last one out. */
function isPictureButton(target: Element): boolean {
  const control = target.closest('button, [role="button"], a, svg, i') ?? target;
  return !(control.textContent ?? '').trim();
}

/** True for a control inside the bag: the cart page, or a slide-out bag on any other page. */
function isInBag(target: Element): boolean {
  // Questions and quantity pickers often open outside the page's main part
  if (isCartPagePath(window.location.pathname)) return !target.closest('header, footer');
  return findCartAreas(document, window.location.pathname).some((area) => area.contains(target));
}

// Capture phase, so this sees the page as it was before the store reacts
document.addEventListener(
  'click',
  (event) => {
    if (!started || (!siteActive && !isCartPagePath(window.location.pathname))) return;
    const target = event.composedPath()[0];
    if (!(target instanceof Element) || target.closest('#onebag-toast-host')) return;

    const cartAction = findCartActionElement(event, window.location.pathname);
    const add = cartAction ? null : findAddButton(event);
    if (!add) {
      // "Add" first asks for a size on many stores; the choice is what adds it
      const option = readOptionLabel(target);
      if (option) pickedOption = { path: window.location.pathname, label: option };
      const last = waitingAdds[waitingAdds.length - 1];
      if (option && last) {
        last.candidate = { ...last.candidate, variantLabel: option };
        last.at = Date.now();
        if (canAskStore(detectedPlatform)) askSoon([1200, 3000, 7000], { removing: false, details: last.candidate });
      }
      if (!cartAction && opensBag(target)) window.setTimeout(readOpenedBag, 1500);
      if (cartAction || isInBag(target)) {
        noteCartAction(Boolean(cartAction) || /^[-+−–]$/.test(target.textContent?.trim() ?? ''), cartAction?.action === 'remove' || isPictureButton(target));
      }
      if (cartAction && bagRows.length === 0 && !canAskStore(detectedPlatform)) watchUnreadableRow(cartAction);
      return;
    }
    if (siteActive) noteAddClick(add.el, add.kind === 'sure');
  },
  true,
);

document.addEventListener(
  'change',
  (event) => {
    if (!started) return;
    const target = event.composedPath()[0];
    if (!(target instanceof Element) || !/^(?:select|input)$/i.test(target.tagName)) return;
    if ((siteActive || isCartPagePath(window.location.pathname)) && isInBag(target)) noteCartAction(true);
  },
  true,
);

function noteAddClick(button: Element, sure: boolean): void {
  const jsonLd = extractFromJsonLd(document, window.location.href);
  if (!passesProximityGuard(button, sure && jsonLd.hasProductSchema)) return;
  const product = readAddedProduct(button);
  if (!product || (!product.candidate.title && !product.candidate.priceMinor)) return;
  if (!product.fromCard) product.candidate = withPickedOption(product.candidate);

  const badge = readCartBadgeCount(document);
  const add: WaitingAdd = {
    ...product,
    badge: waitingAdds.length > 0 ? waitingAdds[0]!.badge : badge,
    at: Date.now(),
    button,
    path: window.location.pathname,
    label: button.textContent ?? '',
    notices: readNotices(document),
    windows: openWindows(),
    assume: sure && jsonLd.hasProductSchema && badge === null && !hasOpenChoice(document),
  };
  waitingAdds.push(add);
  const { candidate, orgName, orgLogo, at } = add;
  setPendingAdd({ candidate, orgName, orgLogo, badge, at });
  if (canAskStore(detectedPlatform)) askSoon([1500, 3500, 8000, 15_000], { removing: false, details: candidate });
  watchPage();
}

/** Bags whose rows can't be read: go by what the button says, and only once something visibly changed. */
function watchUnreadableRow(cartAction: { el: Element; action: 'remove' | 'decrement' }): void {
  const hints = extractCartRowHints(cartAction.el, window.location.href);
  const before = readCartBadgeCount(document);
  const clickedAt = Date.now();
  const row = cartAction.el.closest('li, tr, [class*="cart-item" i], [class*="cart__item" i], [class*="line-item" i], [class*="bag-item" i]');
  window.setTimeout(() => {
    if (!started || lastStoreWordAt >= clickedAt) return;
    const after = readCartBadgeCount(document);
    const dropped = before !== null && after !== null && after < before;
    const rowGone = Boolean(row && !document.contains(row));
    const becameEmpty = isExplicitEmptyCartPage(document, window.location.pathname);
    // "Clear cart" often asks for confirmation: with a readable counter that didn't move, the shopper said no
    if (!dropped && !rowGone && !becameEmpty && !(hints.removeAll && before === null)) return;
    if (hints.removeAll || becameEmpty) sendRemoval({ removeAll: true });
    else if (hints.sku || hints.productUrl || hints.title) sendRemoval({ ...hints, removeAll: undefined, decrementOnly: cartAction.action === 'decrement' });
  }, 1800);
}

// Support manual "Add current page" from Side Panel, lifecycle stop, and live language updates
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'ONEBAG_START') {
    allowAskingStore(msg.askStore !== false);
    start();
    return false;
  }
  if (msg?.type === 'ONEBAG_STOP') {
    stop();
    sendResponse({ ok: true });
    return false;
  }
  if (msg?.type === 'ONEBAG_SET_LANG') {
    setContentLanguage(msg.language as LanguageSetting | undefined);
    sendResponse({ ok: true });
    return false;
  }
  if (msg?.type === 'ONEBAG_BAG_STATUS' && started) {
    void readWholeBag().then(
      (items) => {
        const isStore = siteActive || (items?.length ?? 0) > 0;
        sendResponse(
          isStore
            ? {
                origin: window.location.origin,
                items,
                counter: readCartBadgeCount(document),
                onCartPage: isCartPagePath(window.location.pathname),
                ...describeStore(),
              }
            : { notAStore: true },
        );
      },
      () => sendResponse(null),
    );
    return true;
  }
  if (msg?.type === 'ONEBAG_PAGE_CHECK' && started) {
    sendResponse(checkPage());
    return false;
  }
  if (msg?.type === 'ONEBAG_EXTRACT_CURRENT_PAGE' && started) {
    const { jsonLd, candidates } = readPage();
    sendResponse({ candidate: mergeCandidates(candidates), ...describeStore(jsonLd.orgName, jsonLd.orgLogo, { includeReturnDays: true }) });
    return false;
  }
  return false;
});

let routeRecheckTimer: number | undefined;
let startupTimers: number[] = [];

// Re-classify automatically on SPA route changes (Next.js / React storefronts like Snitch, Palmonas, Nykaa)
const recheckRoute = (fromPushState = false) => {
  if (!started) return;
  if (window.location.href !== lastObservedHref) {
    const prevPath = lastKnownPathname;
    lastObservedHref = window.location.href;
    lastKnownPathname = window.location.pathname;
    if (fromPushState || window.location.pathname !== prevPath) {
      if (fromPushState) clearHistoryPage();
    }
    window.postMessage({ __onebag: true, type: 'ONEBAG_REQUEST_HINTS' }, targetOrigin());
    window.clearTimeout(routeRecheckTimer);
    routeRecheckTimer = window.setTimeout(() => {
      routeRecheckTimer = undefined;
      if (!started) return;
      runClassification();
      checkCartLifecyclePages();
      checkSeenPrice();
      hintUsualSize();
      openCartPage();
    }, 500);
  }
};

const onPopState = () => recheckRoute(false);

const onPageShowStarted = (e: PageTransitionEvent) => {
  if (!started || !e.persisted) return;
  openedCartFor = '';
  waitingAdds = [];
  heardCart = null;
  if (canAskStore(detectedPlatform)) openCartPage();
};

const onVisibilityChange = () => {
  if (!started) return;
  if (document.visibilityState === 'visible') {
    // Invalidate cached cart snapshot when returning to this tab so multi-tab shopping stays fresh
    heardCart = null;
  }
};

/** Run a light fallback route check ONLY on active store origins (never on general non-store sites). */
function syncRouteFallbackTimer(): void {
  const shouldPoll = started && (siteActive || isCartPagePath(window.location.pathname));
  if (shouldPoll && routeFallbackTimer === undefined) {
    routeFallbackTimer = window.setInterval(() => recheckRoute(false), 4000);
  } else if (!shouldPoll && routeFallbackTimer !== undefined) {
    window.clearInterval(routeFallbackTimer);
    routeFallbackTimer = undefined;
  }
}

function stop(): void {
  started = false;
  siteActive = false;
  waitingAdds = [];
  heardCart = null;
  sentShippingHintOrigin = '';
  window.clearInterval(lookTimer);
  lookTimer = undefined;
  window.clearInterval(routeFallbackTimer);
  routeFallbackTimer = undefined;
  window.clearTimeout(routeRecheckTimer);
  routeRecheckTimer = undefined;
  window.clearTimeout(emptyCartTimer);
  emptyCartTimer = undefined;
  for (const id of startupTimers) window.clearTimeout(id);
  startupTimers = [];
  for (const id of askTimers) window.clearTimeout(id);
  askTimers = [];
  for (const id of rowPriceTimers) window.clearTimeout(id);
  rowPriceTimers = [];
  window.removeEventListener('popstate', onPopState);
  window.removeEventListener('pageshow', onPageShowStarted);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  window.postMessage({ __onebag: true, type: 'ONEBAG_STOP_LISTENING' }, targetOrigin());
}

function start(): void {
  if (started) return;
  started = true;
  lastObservedHref = window.location.href;
  lastKnownPathname = window.location.pathname;
  window.addEventListener('popstate', onPopState);
  window.addEventListener('pageshow', onPageShowStarted);
  document.addEventListener('visibilitychange', onVisibilityChange);

  runClassification();
  checkCartLifecyclePages();
  // A moment later, once the store's own size names have arrived
  startupTimers.push(window.setTimeout(checkSeenPrice, 800));
  startupTimers.push(window.setTimeout(hintUsualSize, 1800));
  previousPageAdd = takePendingAdd();
  if (isCartPagePath(window.location.pathname)) bagRows = recallRows();
  bagRowsPath = window.location.pathname;
  // The MAIN-world script announces platform and currency before this one is listening, so ask for a repeat
  window.postMessage({ __onebag: true, type: 'ONEBAG_REQUEST_HINTS' }, targetOrigin());
  startupTimers.push(
    window.setTimeout(() => {
      if (!started) return;
      if (previousPageAdd && canAskStore(detectedPlatform)) askSoon([0, 2000], { removing: false, details: previousPageAdd.candidate });
      else confirmPendingAdd();
      openCartPage();
    }, 400),
  );
  // Some cart pages fill in their list a little later
  startupTimers.push(
    window.setTimeout(() => {
      if (started) confirmPendingAdd();
    }, 2200),
  );
  startupTimers.push(
    window.setTimeout(() => {
      if (started) void offerWholeBag();
    }, 3000),
  );
}

chrome.runtime.sendMessage({ type: 'ONEBAG_MAY_START' }, (res: { allowed?: boolean; language?: LanguageSetting; askStore?: boolean } | undefined) => {
  if (!chrome.runtime.lastError) setContentLanguage(res?.language);
  if (!chrome.runtime.lastError && res?.allowed) {
    allowAskingStore(res.askStore !== false);
    start();
  }
});
