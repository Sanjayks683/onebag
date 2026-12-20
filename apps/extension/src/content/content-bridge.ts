/**
 * MV3 world:"ISOLATED" bridge script.
 * Runs Stage A site classification, listens for Tier 1 MAIN-world cart events,
 * handles Tier 2 Shadow-DOM-safe click/submit fallback + Tier 3 1.8s badge-delta confirmation,
 * and shows a subtle Shadow-DOM-isolated 3-second undo toast on capture.
 */
import {
  detectPlatformFromUrl,
  domainToDisplayName,
  extractFromDom,
  extractFromJsonLd,
  extractFromOpenGraph,
  extractInlineHeaderLogoSvg,
  extractLogoCandidatesFromDom,
  extractSiteNameFromMeta,
  findAddToCartElement,
  findCartUrl,
  mergeCandidates,
  parseNetworkCartEvent,
  passesProximityGuard,
  readCartBadgeCount,
  scoreLifestyleStore,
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
} = {};

let detectedPlatform: PlatformKind = 'custom';
let lastNetworkCaptureAt = 0;
let siteActive = false;
let lastObservedHref = window.location.href;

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

function sendCapture(candidate: ExtractedProductCandidate, orgName?: string | null, orgLogo?: string | null): void {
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
  const existing = document.getElementById('onebag-toast-host');
  if (existing) existing.remove();

  const host = document.createElement('div');
  host.id = 'onebag-toast-host';
  const shadow = host.attachShadow({ mode: 'open' });
  const shortTitle = title.length > 34 ? `${title.slice(0, 33)}…` : title;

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
      padding: 10px 14px;
      border-radius: 999px;
      background: #1F1B16;
      color: #FFFDF9;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 12.5px;
      font-weight: 500;
      box-shadow: 0 12px 32px rgba(31,27,22,0.28);
      border: 1px solid rgba(255,253,249,0.12);
    }
    .dot { width: 7px; height: 7px; border-radius: 999px; background: #C9975A; flex-shrink: 0; }
    button {
      border: 0;
      background: rgba(255,253,249,0.16);
      color: #FFFDF9;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: rgba(255,253,249,0.26); }
  `;
  const toastEl = document.createElement('div');
  toastEl.className = 'toast';
  toastEl.setAttribute('role', 'status');
  const dot = document.createElement('span');
  dot.className = 'dot';
  const label = document.createElement('span');
  label.textContent = `Added · ${shortTitle}`;
  const undoBtn = document.createElement('button');
  undoBtn.textContent = 'Undo';
  undoBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'ONEBAG_UNDO_ITEM', itemId, merged, previousQty, undo });
    host.remove();
  });
  toastEl.append(dot, label, undoBtn);
  shadow.append(style, toastEl);

  document.documentElement.appendChild(host);
  window.setTimeout(() => host.remove(), 3400);
}

// Listen for MAIN-world messages
window.addEventListener('message', (event) => {
  if (event.source !== window || !event.data || event.data.__onebag !== true) return;

  if (event.data.type === 'ONEBAG_PLATFORM_HINTS') {
    platformHints = event.data.hints || {};
    // Re-classify automatically on SPA route changes (Next.js / React storefronts like Snitch, Palmonas, Nykaa)
const recheckRoute = () => {
  if (window.location.href !== lastObservedHref) {
    lastObservedHref = window.location.href;
    window.setTimeout(runClassification, 500);
  }
};
window.addEventListener('popstate', recheckRoute);
window.setInterval(recheckRoute, 1200);

runClassification();
    return;
  }

  if (event.data.type === 'ONEBAG_CART_NETWORK') {
    const net = event.data.payload;
    if (!net || typeof net.url !== 'string' || net.url.length > 2048) return;
    if (net.origin !== window.location.origin) return;
    const plat = detectPlatformFromUrl(net.url);
    if (plat) detectedPlatform = plat;
    const parsed = parseNetworkCartEvent(net);
    if (parsed.length === 0) return;

    lastNetworkCaptureAt = Date.now();
    const jsonLd = extractFromJsonLd(document, window.location.href);
    const og = extractFromOpenGraph(document, window.location.href);
    const dom = extractFromDom(document, window.location.href);

    const cleanCurrent = window.location.href.split('?')[0]!.replace(/\/+$/, '');
    for (const rawNetItem of parsed) {
      const netItem: ExtractedProductCandidate = {
        ...rawNetItem,
        currency: rawNetItem.currency || platformHints.currency || null,
      };
      const cleanNetUrl = netItem.productUrl.split('?')[0]!.replace(/\/+$/, '');
      const sameProductPage = cleanNetUrl === cleanCurrent;
      const merged = sameProductPage
        ? mergeCandidates([
            netItem,
            ...(jsonLd.candidate ? [jsonLd.candidate] : []),
            ...(og ? [og] : []),
            dom,
          ])
        : netItem;
      if (merged) sendCapture(merged, jsonLd.orgName, jsonLd.orgLogo);
    }
  }
});

// Tier 2: Shadow-DOM-safe capture click fallback + Tier 3 badge-delta confirmation
document.addEventListener(
  'click',
  (event) => {
    if (!siteActive) return;
    const btn = findAddToCartElement(event);
    if (!btn) return;

    const jsonLd = extractFromJsonLd(document, window.location.href);
    if (!passesProximityGuard(btn, jsonLd.hasProductSchema)) return;

    const preBadge = readCartBadgeCount(document);
    const clickTime = Date.now();

    window.setTimeout(() => {
      // Tier 1 server AJAX response always wins if it fired within 1.8s
      if (lastNetworkCaptureAt >= clickTime - 100) return;

      const postBadge = readCartBadgeCount(document);
      const badgeConfirmed = preBadge !== null && postBadge !== null && postBadge > preBadge;
      const confidentPdp = jsonLd.hasProductSchema && preBadge === null;

      if (!badgeConfirmed && !confidentPdp) return;

      const og = extractFromOpenGraph(document, window.location.href);
      const dom = extractFromDom(document, window.location.href, btn);
      const isCardQuickAdd = dom.productUrl !== window.location.href;
      const merged = isCardQuickAdd
        ? dom
        : mergeCandidates([
            ...(jsonLd.candidate ? [jsonLd.candidate] : []),
            ...(og ? [og] : []),
            dom,
          ]);
      if (merged && (merged.title || merged.priceMinor)) {
        sendCapture(merged, jsonLd.orgName, jsonLd.orgLogo);
      }
    }, 1800);
  },
  true,
);

// Support manual "Add current page" from Side Panel
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'ONEBAG_EXTRACT_CURRENT_PAGE') {
    const jsonLd = extractFromJsonLd(document, window.location.href);
    const og = extractFromOpenGraph(document, window.location.href);
    const dom = extractFromDom(document, window.location.href);
    const merged = mergeCandidates([
      ...(jsonLd.candidate ? [jsonLd.candidate] : []),
      ...(og ? [og] : []),
      dom,
    ]);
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
    window.setTimeout(runClassification, 500);
  }
};
window.addEventListener('popstate', recheckRoute);
window.setInterval(recheckRoute, 1200);

runClassification();
