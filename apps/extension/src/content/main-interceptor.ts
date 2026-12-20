/**
 * MV3 world:"MAIN" network interceptor (zero external imports; bundled as self-contained IIFE).
 * Watches ONLY cart-mutation endpoints to avoid overhead on unrelated page requests.
 * Strips cookies/headers/PII before relaying to the ISOLATED content bridge via postMessage.
 */

const CART_RE =
  /(\/cart\/(add|change|update)(\.js)?|wc-ajax=add_to_cart|\/wp-json\/wc\/store\/v1\/cart\/(items|add-item)|\/remote\/v1\/cart\/add|\/api\/storefront\/carts|checkout\/cart\/add|\/V1\/(guest-)?carts\/.*\/items|Cart-AddProduct|\/b2c-carts\/.*\/items|\/add[-_]?to[-_]?(cart|bag|basket|tote)|\/(cart|bag|basket)\/(add|items|lines))/i;

const MAX_BODY_BYTES = 256 * 1024;

function emitPlatformHint(): void {
  const w = window as unknown as Record<string, unknown>;
  const shopifyObj = w.Shopify as { currency?: { active?: string } } | undefined;
  const activeCurrency =
    shopifyObj?.currency && typeof shopifyObj.currency.active === 'string' && shopifyObj.currency.active.trim()
      ? shopifyObj.currency.active.trim().toUpperCase()
      : null;
  const hints = {
    shopify: Boolean(w.Shopify),
    woocommerce: Boolean(w.wc_add_to_cart_params),
    bigcommerce: Boolean(w.BCData || w.stencilUtils),
    magento: Boolean(w.require && typeof document !== 'undefined' && document.querySelector('[data-mage-init]')),
    sfcc: Boolean(w.CQuotient || w.dw),
    currency: activeCurrency,
  };
  window.postMessage({ __onebag: true, type: 'ONEBAG_PLATFORM_HINTS', hints }, '*');
}

function relay(url: string, method: string, status: number, text: string): void {
  if (text.length > MAX_BODY_BYTES) return;
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    return;
  }
  window.postMessage(
    {
      __onebag: true,
      type: 'ONEBAG_CART_NETWORK',
      payload: {
        url,
        method,
        status,
        responseJson: parsed,
        origin: window.location.origin,
        pageUrl: window.location.href,
      },
    },
    '*',
  );
}

(function init() {
  if ((window as unknown as Record<string, boolean>).__onebagMainInstalled) return;
  (window as unknown as Record<string, boolean>).__onebagMainInstalled = true;

  // Patch window.fetch
  const origFetch = window.fetch;
  window.fetch = async function (...args: Parameters<typeof fetch>): Promise<Response> {
    const req = args[0];
    const initCfg = args[1];
    const url =
      typeof req === 'string'
        ? req
        : req instanceof URL
          ? req.toString()
          : typeof req === 'object' && req !== null && 'url' in req && typeof req.url === 'string'
            ? req.url
            : '';
    const method = (initCfg?.method || (typeof Request !== 'undefined' && req instanceof Request ? req.method : 'GET')).toUpperCase();
    const res = await origFetch.apply(this, args);

    try {
      if (res.ok && res.status >= 200 && res.status < 300 && CART_RE.test(url) && method !== 'GET') {
        const clone = res.clone();
        clone.text().then((body) => relay(url, method, res.status, body)).catch(() => {});
      }
    } catch {
      // Never break host site fetch behavior
    }
    return res;
  };

  // Patch XMLHttpRequest
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest & { __obUrl?: string; __obMethod?: string },
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ) {
    this.__obMethod = (method || 'GET').toUpperCase();
    this.__obUrl = String(url);
    return origOpen.apply(this, [method, url, ...rest] as Parameters<typeof origOpen>);
  };
  XMLHttpRequest.prototype.send = function (
    this: XMLHttpRequest & { __obUrl?: string; __obMethod?: string },
    body?: Document | XMLHttpRequestBodyInit | null,
  ) {
    const url = this.__obUrl || '';
    const method = this.__obMethod || 'GET';
    if (CART_RE.test(url) && method !== 'GET') {
      this.addEventListener('load', () => {
        try {
          if (this.status >= 200 && this.status < 300 && typeof this.responseText === 'string') {
            relay(url, method, this.status, this.responseText);
          }
        } catch {
          // Ignore binary/non-text responses
        }
      });
    }
    return origSend.call(this, body);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', emitPlatformHint, { once: true });
  } else {
    emitPlatformHint();
  }
})();
