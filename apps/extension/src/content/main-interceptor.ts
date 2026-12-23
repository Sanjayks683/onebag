/**
 * MV3 world:"MAIN" network interceptor (zero external imports; bundled as self-contained IIFE).
 * Watches cart-mutation endpoints (add, update, change, remove, delete, clear) AND
 * authoritative GET cart snapshots (/cart.js, /wp-json/wc/store/v1/cart).
 * Strips cookies/headers/PII and forwards only a strict whitelisted requestBody summary.
 */

const CART_RE =
  /(\/cart\/(add|change|update|remove|delete|clear)(\.js|\.json)?|wc-ajax=(?:add_to_cart|remove_from_cart)|\/wp-json\/wc\/store\/v1\/cart\/(items|add-item|remove-item|update-item)|\/remote\/v1\/cart\/(add|items)|\/api\/storefront\/carts|checkout\/cart\/(add|delete|remove|update)|\/V1\/(guest-)?carts\/.*\/items|Cart-(?:AddProduct|RemoveProductLineItem|UpdateQuantity)|\/b2c-carts\/.*\/items|\/(?:add|remove|delete)[-_]?(?:to|from)[-_]?(?:cart|bag|basket|tote)|\/(?:cart|bag|basket)\/(?:add|add-item|remove|remove-item|delete|update|update-item|clear|items|lines)|add[-_]cart|remove[-_]cart)/i;

const CART_GET_SNAPSHOT_RE =
  /(\/cart\.js(\?|$)|\/cart\.json(\?|$)|\/wp-json\/wc\/store\/v1\/cart(\?|$))/i;

const MAX_BODY_BYTES = 256 * 1024;
const ALLOWED_REQ_KEYS = new Set([
  'id',
  'variant_id',
  'variantId',
  'product_id',
  'productId',
  'sku',
  'line',
  'key',
  'quantity',
  'qty',
  'title',
  'product_title',
  'productName',
  'name',
  'variant',
  'variantLabel',
  'size',
  'color',
  'url',
  'productUrl',
  'permalink',
]);

function shouldIntercept(url: string, method: string): boolean {
  if (!url) return false;
  const m = (method || 'GET').toUpperCase();
  const absolute = toAbsolute(url);
  if (m === 'GET') return CART_GET_SNAPSHOT_RE.test(absolute);
  return CART_RE.test(absolute);
}

/** Wall-clock time with sub-millisecond steps, so two quick clicks still have an order. */
const clock = (): number => performance.timeOrigin + performance.now();

/** Stores also call "cart/add.js" without the leading slash. */
function toAbsolute(url: string): string {
  try {
    return new URL(url, document.baseURI).href;
  } catch {
    return url;
  }
}

/** A cart answered from the browser's HTTP cache (typical after Back) can predate what the shopper just added. */
function servedFromCache(absoluteUrl: string): boolean {
  try {
    const entry = performance.getEntriesByName(absoluteUrl, 'resource').pop() as PerformanceResourceTiming | undefined;
    return Boolean(entry && entry.transferSize === 0 && entry.decodedBodySize > 0);
  } catch {
    return false;
  }
}

function sanitizeRequestBody(rawBody: unknown): Record<string, string | number> | null {
  if (!rawBody) return null;
  const out: Record<string, string | number> = {};
  const assignSafe = (k: string, v: unknown) => {
    if (!ALLOWED_REQ_KEYS.has(k)) return;
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'string' && v.length <= 200) {
      out[k] = /^(quantity|qty|line)$/i.test(k) && /^\d+$/.test(v.trim()) ? Number(v.trim()) : v.trim();
    }
  };
  try {
    if (typeof rawBody === 'string') {
      const trimmed = rawBody.trim();
      if (trimmed.startsWith('{')) {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
        for (const [k, v] of Object.entries(obj)) assignSafe(k, v);
      } else if (trimmed.includes('=')) {
        const params = new URLSearchParams(trimmed);
        for (const [k, v] of params.entries()) assignSafe(k, v);
      }
    } else if (typeof URLSearchParams !== 'undefined' && rawBody instanceof URLSearchParams) {
      for (const [k, v] of rawBody.entries()) assignSafe(k, v);
    } else if (typeof FormData !== 'undefined' && rawBody instanceof FormData) {
      for (const [k, v] of rawBody.entries()) {
        if (typeof v === 'string') assignSafe(k, v);
      }
    }
  } catch {
    return null;
  }
  return Object.keys(out).length > 0 ? out : null;
}

// A store that swaps pages without reloading leaves the previous product's data behind, so remember whose it was
let describedProduct: unknown;
let describedPath = '';

function emitPlatformHint(): void {
  const w = window as unknown as Record<string, unknown>;
  const shopifyObj = w.Shopify as { currency?: { active?: string } } | undefined;
  const activeCurrency =
    shopifyObj?.currency && typeof shopifyObj.currency.active === 'string' && shopifyObj.currency.active.trim()
      ? shopifyObj.currency.active.trim().toUpperCase()
      : null;
  const meta = (w.ShopifyAnalytics as { meta?: { product?: { variants?: unknown }; selectedVariantId?: unknown } } | undefined)?.meta;
  const variants = Array.isArray(meta?.product?.variants) ? (meta.product.variants as Array<Record<string, unknown> | null>) : [];
  if (meta?.product !== describedProduct) {
    describedProduct = meta?.product;
    describedPath = window.location.pathname;
  }
  const hints = {
    // Names of this product's sizes and colours, and which page they belong to
    variantPath: describedPath,
    selectedVariantId: meta?.selectedVariantId ? String(meta.selectedVariantId) : null,
    variants: variants.slice(0, 250).flatMap((v) =>
      v?.id ? [{ id: String(v.id), title: String(v.public_title ?? '').slice(0, 80), sku: String(v.sku ?? '').slice(0, 80) }] : [],
    ),
    shopify: Boolean(w.Shopify),
    woocommerce: Boolean(w.wc_add_to_cart_params),
    bigcommerce: Boolean(w.BCData || w.stencilUtils),
    magento: Boolean(w.require && typeof document !== 'undefined' && document.querySelector('[data-mage-init]')),
    sfcc: Boolean(w.CQuotient || w.dw),
    currency: activeCurrency,
  };
  window.postMessage({ __onebag: true, type: 'ONEBAG_PLATFORM_HINTS', hints }, '*');
}

function relay(
  url: string,
  method: string,
  status: number,
  text: string,
  requestBody: Record<string, string | number> | null,
  sentAt: number,
): void {
  if (text.length > MAX_BODY_BYTES) return;
  const absoluteUrl = toAbsolute(url);
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    if (method !== 'DELETE' && !/remove|clear/i.test(absoluteUrl)) return;
  }
  window.postMessage(
    {
      __onebag: true,
      type: 'ONEBAG_CART_NETWORK',
      payload: {
        url: absoluteUrl,
        method,
        status,
        sentAt,
        fromCache: method === 'GET' && servedFromCache(absoluteUrl),
        responseJson: parsed,
        requestBody,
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
    const matched = shouldIntercept(url, method);
    const directReqSummary = matched ? sanitizeRequestBody(initCfg?.body) : null;
    let requestBodyPromise: Promise<Record<string, string | number> | null> = Promise.resolve(directReqSummary);
    if (matched && !directReqSummary && typeof Request !== 'undefined' && req instanceof Request && method !== 'GET' && method !== 'HEAD') {
      try {
        requestBodyPromise = req
          .clone()
          .text()
          .then((txt) => sanitizeRequestBody(txt))
          .catch(() => null);
      } catch {
        requestBodyPromise = Promise.resolve(null);
      }
    }
    const sentAt = clock();
    const res = await origFetch.apply(this, args);

    try {
      if (res.ok && res.status >= 200 && res.status < 300 && matched) {
        const clone = res.clone();
        Promise.all([clone.text(), requestBodyPromise])
          .then(([body, reqSummary]) => relay(url, method, res.status, body, reqSummary, sentAt))
          .catch(() => {});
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
    if (shouldIntercept(url, method)) {
      const reqSummary = sanitizeRequestBody(body);
      const sentAt = clock();
      this.addEventListener(
        'load',
        () => {
          try {
            if (this.status < 200 || this.status >= 300) return;
            // Reading responseText throws when the store asked for parsed JSON
            const body = this.responseType === 'json' ? JSON.stringify(this.response) : this.responseText;
            if (typeof body === 'string') relay(url, method, this.status, body, reqSummary, sentAt);
          } catch {
            // Ignore binary/non-text responses
          }
        },
        { once: true },
      );
    }
    return origSend.call(this, body);
  };

  // The bridge script starts later than DOMContentLoaded, so it asks for the hints once it is listening
  window.addEventListener('message', (event) => {
    if (event.source === window && event.data?.__onebag === true && event.data.type === 'ONEBAG_REQUEST_HINTS') emitPlatformHint();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', emitPlatformHint, { once: true });
  } else {
    emitPlatformHint();
  }
})();
