/**
 * MV3 world:"ISOLATED" bridge script.
 * Runs Stage A site classification, listens for Tier 1 MAIN-world cart events,
 * handles Tier 2 Shadow-DOM-safe click/submit fallback + Tier 3 1.8s badge-delta confirmation,
 * and shows a subtle Shadow-DOM-isolated 3-second undo toast on capture.
 */
import {
  detectPlatformFromUrl,
  domainToDisplayName,
  extractCartRowHints,
  extractFromDom,
  extractFromJsonLd,
  extractFromOpenGraph,
  extractInlineHeaderLogoSvg,
  extractLogoCandidatesFromDom,
  extractSelectedVariant,
  extractSiteNameFromMeta,
  findAddToCartElement,
  findCartActionElement,
  findCartUrl,
  formatMoney,
  isCartPagePath,
  isExplicitEmptyCartPage,
  isThankYouPath,
  mergeCandidates,
  orderKeyFromUrl,
  parseCartSyncEvent,
  parseNetworkCartEvent,
  passesProximityGuard,
  readCartBadgeCount,
  scoreLifestyleStore,
  type CartItemRecord,
  type ExtractedProductCandidate,
  type PlatformKind,
} from '@onebag/core';

let platformHints: {
  shopify?: boolean;
  woocommerce?: boolean;
  bigcommerce?: boolean;
  magento?: boolean;
  sfcc?: boolean;
  currency?: string | null;
  variantPath?: string;
  selectedVariantId?: string | null;
  variants?: Array<{ id: string; title: string; sku: string }>;
} = {};

let detectedPlatform: PlatformKind = 'custom';
let lastNetworkCaptureAt = 0;
let lastNetworkSyncAt = 0;
let siteActive = false;
const TOAST_MS = 5000;
let lastObservedHref = window.location.href;
let checkedEmptyForHref = '';
let checkedThankYouForHref = '';

/**
 * Page reached with the browser's Back/Forward button (or restored from its page cache). What it shows about the
 * cart can be older than what the shopper has added since, so nothing on it may remove items from OneBag.
 */
let historyPage: string | null = null;
const pageKey = () => window.location.origin + window.location.pathname;
const cameFromHistory = () => historyPage === pageKey();
const markHistoryPage = () => {
  historyPage = pageKey();
};
{
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (nav?.type === 'back_forward') markHistoryPage();
}
window.addEventListener('pageshow', (e) => {
  if (e.persisted) markHistoryPage();
});
window.addEventListener('popstate', markHistoryPage);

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
  return { id: variant.id, sku: variant.sku, label: !label || /^(?:default title|null)$/i.test(label) ? null : label };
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

function runClassification(): void {
  const jsonLd = extractFromJsonLd(document, window.location.href);
  const og = extractFromOpenGraph(document, window.location.href);
  const hasCartAffordance = Boolean(
    document.querySelector('a[href*="/cart" i], a[href*="/bag" i], [aria-label*="cart" i], [aria-label*="bag" i], button[name="add"]'),
  );
  const bodySample = (document.body?.innerText || '').slice(0, 2000);
  const hasCurrencySymbol = /(?:₹|\bRs\.?|\$|€|£|\bAED\b|¥)\s*\d/.test(bodySample);

  const result = scoreLifestyleStore({
    origin: window.location.origin,
    pathname: window.location.pathname,
    title: document.title,
    textSample: bodySample,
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
  siteActive = result.tier !== 'silent';
}

/** The product an Add button belongs to: its card on a listing page, otherwise the page itself. */
function readAddedProduct(button: Element): { candidate: ExtractedProductCandidate; orgName: string | null; orgLogo: string | null } | null {
  const { jsonLd, dom, candidates } = readPage(button);
  const candidate = dom.productUrl !== window.location.href ? dom : mergeCandidates(candidates);
  return candidate ? { candidate, orgName: jsonLd.orgName, orgLogo: jsonLd.orgLogo } : null;
}

function sendCapture(candidate: ExtractedProductCandidate, orgName?: string | null, orgLogo?: string | null, quiet = false, sentAt?: number): void {
  const storeName = orgName || extractSiteNameFromMeta(document) || domainToDisplayName(window.location.origin);
  const logoCandidates = extractLogoCandidatesFromDom(document, window.location.origin, orgLogo);
  const inlineLogoSvg = extractInlineHeaderLogoSvg(document);
  // Inline SVG is strictly a fallback behind real apple-touch-icon / Organization.logo / favicon
  if (inlineLogoSvg) logoCandidates.push(inlineLogoSvg);
  const cartUrl = findCartUrl(document, window.location.origin, detectedPlatform);

  chrome.runtime.sendMessage(
    {
      type: 'ONEBAG_CAPTURE_ITEM',
      payload: {
        candidate,
        storeName,
        logoUrls: logoCandidates,
        platform: detectedPlatform,
        cartUrl,
        quiet,
        sentAt,
      },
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
      if (chrome.runtime.lastError) return;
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
  showToast(`Added · ${title}`, '#C9975A', { type: 'ONEBAG_UNDO_ITEM', itemId, merged, previousQty, undo });
}

function showBatchUndoToast(summary: string, restoreRecords: CartItemRecord[], createdIds: string[] = []): void {
  showToast(summary, '#B44A2C', { type: 'ONEBAG_RESTORE_ITEMS', records: restoreRecords, createdIds });
}

/** Small Shadow-DOM-isolated toast, with an Undo button when there is an `undoMessage` to send. Stays while hovered or focused. */
function showToast(text: string, dotColor: string, undoMessage?: Record<string, unknown>): void {
  document.getElementById('onebag-toast-host')?.remove();

  const host = document.createElement('div');
  host.id = 'onebag-toast-host';
  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = `
    .toast {
      position: fixed;
      bottom: 22px;
      right: 22px;
      z-index: 2147483647;
      display: flex;
      align-items: center;
      gap: 12px;
      max-width: min(420px, calc(100vw - 44px));
      box-sizing: border-box;
      padding: 10px 14px;
      border-radius: 999px;
      background: #1F1B16;
      color: #FFFDF9;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 13px;
      line-height: 1.3;
      font-weight: 500;
      box-shadow: 0 12px 32px rgba(31,27,22,0.28);
      border: 1px solid rgba(255,253,249,0.12);
    }
    .dot { width: 7px; height: 7px; border-radius: 999px; flex-shrink: 0; }
    .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    button {
      flex-shrink: 0;
      border: 0;
      background: rgba(255,253,249,0.16);
      color: #FFFDF9;
      padding: 5px 11px;
      border-radius: 999px;
      font: inherit;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: rgba(255,253,249,0.26); }
    button:focus-visible { outline: 2px solid #FFFDF9; outline-offset: 2px; }
  `;
  const toastEl = document.createElement('div');
  toastEl.className = 'toast';
  toastEl.setAttribute('role', 'status');
  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.style.background = dotColor;
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = text;
  const undoBtn = document.createElement('button');
  undoBtn.textContent = undoMessage ? 'Undo' : 'OK';
  undoBtn.addEventListener('click', () => {
    if (undoMessage) void chrome.runtime.sendMessage(undoMessage).catch(() => {});
    host.remove();
  });
  toastEl.append(dot, label, undoBtn);
  shadow.append(style, toastEl);
  document.documentElement.appendChild(host);

  let timer = window.setTimeout(() => host.remove(), TOAST_MS);
  const hold = () => window.clearTimeout(timer);
  const release = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => host.remove(), TOAST_MS / 2);
  };
  toastEl.addEventListener('mouseenter', hold);
  toastEl.addEventListener('mouseleave', release);
  undoBtn.addEventListener('focus', hold);
  undoBtn.addEventListener('blur', release);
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

function confirmPendingAdd(): void {
  const pending = previousPageAdd;
  if (!pending?.candidate.title) return;
  const title = pending.candidate.title.toLowerCase().replace(/\s+/g, ' ').slice(0, 24);
  const pageText = (document.body?.innerText ?? '').toLowerCase().replace(/\s+/g, ' ');
  const inCart = isCartPagePath(window.location.pathname) && !isExplicitEmptyCartPage(document, window.location.pathname) && pageText.includes(title);
  const counted = (readCartBadgeCount(document) ?? 0) > (pending.badge ?? 0);
  if (!inCart && !counted) return;
  previousPageAdd = null;
  sendCapture(pending.candidate, pending.orgName, pending.orgLogo);
}

function handleSyncResponse(
  res: { ok?: boolean; changedCount?: number; summary?: string | null; restoreRecords?: CartItemRecord[]; createdIds?: string[]; showToast?: boolean } | undefined,
): void {
  if (chrome.runtime.lastError || !res?.ok) return;
  if (
    res.changedCount &&
    res.changedCount > 0 &&
    res.showToast &&
    res.summary &&
    Array.isArray(res.restoreRecords) &&
    res.restoreRecords.length > 0
  ) {
    showBatchUndoToast(res.summary, res.restoreRecords, res.createdIds);
  }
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

/** On a product the shopper already has in OneBag, pass on today's price so they hear about a drop. */
function checkSeenPrice(): void {
  if (!siteActive || cameFromHistory()) return;
  const { candidate } = readJsonLd();
  if (!candidate?.priceMinor) return;
  chrome.runtime.sendMessage(
    { type: 'ONEBAG_PRICE_SEEN', origin: window.location.origin, candidate },
    (res: { ok?: boolean; drop?: { title: string; dropMinor: number; currency: string } | null } | undefined) => {
      if (chrome.runtime.lastError || !res?.drop) return;
      showToast(`${formatMoney(res.drop.dropMinor, res.drop.currency)} cheaper than when you added it`, '#4FB58E');
    },
  );
}

function checkCartLifecyclePages(): void {
  const path = window.location.pathname;
  const href = window.location.href;

  if (isThankYouPath(path) && checkedThankYouForHref !== href) {
    markPurchased();
    return;
  }

  if (isCartPagePath(path) && !isThankYouPath(path) && checkedEmptyForHref !== href) {
    window.setTimeout(() => {
      if (checkedEmptyForHref === href || cameFromHistory() || isThankYouPath(window.location.pathname)) return;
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
  if (event.source !== window || !event.data || event.data.__onebag !== true) return;

  if (event.data.type === 'ONEBAG_PLATFORM_HINTS') {
    platformHints = event.data.hints || {};
    runClassification();
    return;
  }

  if (event.data.type === 'ONEBAG_CART_NETWORK') {
    const net = event.data.payload;
    if (!net || typeof net.url !== 'string' || net.url.length > 2048) return;
    if (net.origin !== window.location.origin) return;
    const plat = detectPlatformFromUrl(net.url);
    if (plat) detectedPlatform = plat;
    net.activeCurrency = platformHints.currency ?? null;
    // Answers can overtake each other; when the request was sent tells which one is the latest word
    const sentAt = typeof net.sentAt === 'number' && Math.abs(Date.now() - net.sentAt) < 120_000 ? net.sentAt : undefined;

    // A GET only re-reads the cart. After Back, or when answered from the HTTP cache, it can be out of date.
    const isReread = String(net.method).toUpperCase() === 'GET';
    if (isReread && (net.fromCache === true || cameFromHistory())) return;

    const syncAction = parseCartSyncEvent(net);
    if (syncAction.kind !== 'none') {
      if (isThankYouPath(window.location.pathname)) {
        markPurchased();
        return;
      }
      if (!isReread) lastNetworkSyncAt = Date.now();
      if (syncAction.kind === 'snapshot') {
        chrome.runtime.sendMessage(
          {
            type: 'ONEBAG_SYNC_CART_SNAPSHOT',
            origin: window.location.origin,
            items: syncAction.items,
            totalCount: syncAction.totalCount,
            sentAt,
            // Items go away when the shopper changes the cart, or opens the cart page and they are not in it.
            // A theme re-reading the cart on some other page is not a reason to remove anything.
            allowRemovals: !isReread || isCartPagePath(window.location.pathname),
          },
          handleSyncResponse,
        );
      } else if (syncAction.kind === 'remove') {
        chrome.runtime.sendMessage(
          { type: 'ONEBAG_REMOVE_FROM_CART', origin: window.location.origin, target: syncAction },
          handleSyncResponse,
        );
      } else if (syncAction.kind === 'qty') {
        chrome.runtime.sendMessage(
          { type: 'ONEBAG_UPDATE_CART_QTY', origin: window.location.origin, target: syncAction, quantity: syncAction.quantity, sentAt },
          handleSyncResponse,
        );
      }
      return;
    }

    if (!/add|create|items|lines/i.test(net.url)) return;
    const parsed = parseNetworkCartEvent(net);
    if (parsed.length === 0) return;

    lastNetworkCaptureAt = Date.now();
    setPendingAdd(null);
    const { jsonLd, candidates } = readPage();
    const cleanCurrent = window.location.href.split('?')[0]!.replace(/\/+$/, '');
    for (const netItem of parsed) {
      const cleanNetUrl = netItem.productUrl.split('?')[0]!.replace(/\/+$/, '');
      const withCurrency = { ...netItem, currency: netItem.currency || platformHints.currency || null };
      const merged = cleanNetUrl === cleanCurrent ? mergeCandidates([withCurrency, ...candidates]) : withCurrency;
      if (merged) sendCapture(merged, jsonLd.orgName, jsonLd.orgLogo, parsed.length > 1, sentAt);
    }
  }
});

// Tier 2: Shadow-DOM-safe capture click fallback (Add-to-Bag AND Remove/Decrement inside Cart!)
document.addEventListener(
  'click',
  (event) => {
    if (!siteActive && !isCartPagePath(window.location.pathname)) return;

    const cartAction = findCartActionElement(event, window.location.pathname);
    if (cartAction) {
      const hints = extractCartRowHints(cartAction.el, window.location.href);
      const preBadge = readCartBadgeCount(document);
      const clickTime = Date.now();
      const targetRow = cartAction.el.closest(
        'li, tr, [class*="cart-item" i], [class*="cart__item" i], [class*="line-item" i], [class*="bag-item" i]',
      );

      window.setTimeout(() => {
        if (lastNetworkSyncAt >= clickTime - 100) return;
        const postBadge = readCartBadgeCount(document);
        const badgeDropped = preBadge !== null && postBadge !== null && postBadge < preBadge;
        const rowGone = Boolean(targetRow && !document.contains(targetRow));
        const becameEmpty = isExplicitEmptyCartPage(document, window.location.pathname);
        // "Clear cart" often asks for confirmation: with a readable badge that didn't move, the shopper said no
        const clearedUnseen = hints.removeAll && preBadge === null;
        if (!badgeDropped && !rowGone && !becameEmpty && !clearedUnseen) return;

        if (hints.removeAll || becameEmpty) {
          chrome.runtime.sendMessage(
            { type: 'ONEBAG_REMOVE_FROM_CART', origin: window.location.origin, target: { removeAll: true } },
            handleSyncResponse,
          );
        } else if (hints.sku || hints.productUrl || hints.title) {
          chrome.runtime.sendMessage(
            {
              type: 'ONEBAG_REMOVE_FROM_CART',
              origin: window.location.origin,
              target: {
                sku: hints.sku,
                productUrl: hints.productUrl,
                title: hints.title,
                variantLabel: hints.variantLabel,
                decrementOnly: cartAction.action === 'decrement',
              },
            },
            handleSyncResponse,
          );
        }
      }, 1800);
      return;
    }

    if (!siteActive) return;
    const btn = findAddToCartElement(event);
    if (!btn) return;

    const jsonLd = extractFromJsonLd(document, window.location.href);
    if (!passesProximityGuard(btn, jsonLd.hasProductSchema)) return;

    const preBadge = readCartBadgeCount(document);
    const clickTime = Date.now();
    const atClick = readAddedProduct(btn);
    if (atClick?.candidate.title) setPendingAdd({ ...atClick, badge: preBadge, at: clickTime });

    window.setTimeout(() => {
      // Still on the same page, so there is no next page to leave a note for
      setPendingAdd(null);
      // Tier 1 server AJAX response always wins if it fired within 1.8s
      if (lastNetworkCaptureAt >= clickTime - 100) return;

      const postBadge = readCartBadgeCount(document);
      // Many stores only render the badge once the cart has something in it
      const badgeConfirmed = postBadge !== null && postBadge > (preBadge ?? 0);
      const confidentPdp = jsonLd.hasProductSchema && preBadge === null;

      if (!badgeConfirmed && !confidentPdp) return;

      const added = readAddedProduct(btn);
      if (added && (added.candidate.title || added.candidate.priceMinor)) sendCapture(added.candidate, added.orgName, added.orgLogo);
    }, 1800);
  },
  true,
);

// Support manual "Add current page" from Side Panel
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'ONEBAG_EXTRACT_CURRENT_PAGE') {
    const { jsonLd, candidates } = readPage();
    const merged = mergeCandidates(candidates);
    const logoCandidates = extractLogoCandidatesFromDom(document, window.location.origin, jsonLd.orgLogo);
    const inlineLogoSvg = extractInlineHeaderLogoSvg(document);
    if (inlineLogoSvg) logoCandidates.push(inlineLogoSvg);
    sendResponse({
      candidate: merged,
      storeName: jsonLd.orgName || extractSiteNameFromMeta(document) || domainToDisplayName(window.location.origin),
      logoUrls: logoCandidates,
      platform: detectedPlatform,
      cartUrl: findCartUrl(document, window.location.origin, detectedPlatform),
    });
    return true;
  }
  return false;
});

// Re-classify automatically on SPA route changes (Next.js / React storefronts like Snitch, Palmonas, Nykaa)
const recheckRoute = () => {
  if (window.location.href !== lastObservedHref) {
    lastObservedHref = window.location.href;
    window.postMessage({ __onebag: true, type: 'ONEBAG_REQUEST_HINTS' }, '*');
    window.setTimeout(() => {
      runClassification();
      checkCartLifecyclePages();
      checkSeenPrice();
    }, 500);
  }
};
window.addEventListener('popstate', recheckRoute);
window.setInterval(recheckRoute, 1200);

runClassification();
checkCartLifecyclePages();
// A moment later, once the store's own size names have arrived
window.setTimeout(checkSeenPrice, 800);
previousPageAdd = takePendingAdd();
window.setTimeout(confirmPendingAdd, 500);
// Some cart pages fill in their list a little later
window.setTimeout(confirmPendingAdd, 2200);
// The MAIN-world script announces platform and currency before this one is listening, so ask for a repeat
window.postMessage({ __onebag: true, type: 'ONEBAG_REQUEST_HINTS' }, '*');
