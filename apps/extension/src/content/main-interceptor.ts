/**
 * MV3 world:"MAIN" network interceptor (bundled as one self-contained IIFE).
 * Watches the store's own requests that change or read the shopper's cart, whatever shop system it runs on.
 * Strips cookies/headers/PII and forwards only a strict whitelisted requestBody summary.
 */
import { classifyCartRequest, formOperation, graphqlOperation, type CartRequestKind } from '../../../../packages/core/src/extractors/cartUrls.ts';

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

/** Stores with their bag in a frame of its own: the script that keeps OneBag in step runs in the page around it. */
function findHost(): Window | null {
  if (window === window.top) return window;
  try {
    // Throws for frames of other sites (ads, payment), which are none of our business
    return window.top && window.top.location.origin === window.location.origin ? window.top : null;
  } catch {
    return null;
  }
}
const host = findHost();

interface CartRequest {
  kind: Exclude<CartRequestKind, null>;
  operation: string | null;
}

function cartRequest(url: string, method: string, body: unknown): CartRequest | null {
  if (!url) return null;
  const text = typeof body === 'string' ? body : body instanceof URLSearchParams ? body.toString() : '';
  const operation = /graphql|gql/i.test(url) ? graphqlOperation(text) : formOperation(text);
  const kind = classifyCartRequest(url, method, document.baseURI, operation);
  return kind ? { kind, operation } : null;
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

/** Where the shop starts: "/" for most, "/en-in/" for some regions, "/shop/" when it lives in a folder. */
function storeRoot(w: Record<string, unknown>): string {
  const shopifyRoot = (w.Shopify as { routes?: { root?: unknown } } | undefined)?.routes?.root;
  const raw = typeof shopifyRoot === 'string' ? shopifyRoot : typeof w.BASE_URL === 'string' ? w.BASE_URL : '/';
  try {
    const u = new URL(raw, window.location.origin);
    return u.origin === window.location.origin ? u.pathname.replace(/\/*$/, '/') : '/';
  } catch {
    return '/';
  }
}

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
    magento: Boolean(
      (w.require && document.querySelector('[data-mage-init]')) ||
        w.hyva ||
        document.querySelector('script[type="text/x-magento-init"], script[src*="/static/version"][src*="/frontend/"]'),
    ),
    sfcc: Boolean(w.CQuotient || w.dw),
    currency: activeCurrency,
    root: storeRoot(w),
  };
  window.postMessage({ __onebag: true, type: 'ONEBAG_PLATFORM_HINTS', hints }, '*');
}

/** Set on the page itself, so its frames see it too, once OneBag is allowed to run and asks for the first time. */
const LISTENING = '__onebagListening';
function isListening(): boolean {
  return Boolean((host as unknown as Record<string, boolean> | null)?.[LISTENING]);
}

function relay(
  url: string,
  method: string,
  status: number,
  text: string,
  requestBody: Record<string, string | number> | null,
  sentAt: number,
  { kind, operation }: CartRequest,
): void {
  if (!isListening()) return;
  const absoluteUrl = toAbsolute(url);
  let parsed: unknown = null;
  try {
    parsed = text.length > MAX_BODY_BYTES ? null : JSON.parse(text);
  } catch {
    // Many stores answer a change with a piece of page. That it worked is still worth knowing.
  }
  if (kind === 'read' && (!parsed || typeof parsed !== 'object')) return;
  host?.postMessage(
    {
      __onebag: true,
      type: 'ONEBAG_CART_NETWORK',
      payload: {
        url: absoluteUrl,
        method,
        status,
        kind,
        operation,
        sentAt,
        answeredAt: clock(),
        fromCache: method === 'GET' && servedFromCache(absoluteUrl),
        responseJson: parsed,
        requestBody,
        origin: window.location.origin,
        pageUrl: (host ?? window).location.href,
      },
    },
    window.location.origin,
  );
}

(function init() {
  if (!host) return;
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
    let matched: CartRequest | null = null;
    try {
      matched = cartRequest(url, method, initCfg?.body);
      // GraphQL sent as a Request object: its name has to be read from a copy first
      if (!matched && req instanceof Request && method === 'POST' && /graphql|gql/i.test(url)) {
        matched = cartRequest(url, method, await req.clone().text());
      }
    } catch {
      // Never break host site fetch behavior
    }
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
      if (matched && !res.ok) relay(url, method, res.status, '', null, sentAt, matched);
      if (res.ok && matched) {
        const request = matched;
        const clone = res.clone();
        Promise.all([clone.text(), requestBodyPromise])
          .then(([body, reqSummary]) => relay(url, method, res.status, body, reqSummary, sentAt, request))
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
    const request = cartRequest(url, method, body);
    if (request) {
      const reqSummary = sanitizeRequestBody(body);
      const sentAt = clock();
      this.addEventListener(
        'load',
        () => {
          try {
            if (this.status < 200 || this.status >= 300) return relay(url, method, this.status, '', null, sentAt, request);
            // Reading responseText throws when the store asked for parsed JSON
            const body = this.responseType === 'json' ? JSON.stringify(this.response) : this.responseText;
            if (typeof body === 'string') relay(url, method, this.status, body, reqSummary, sentAt, request);
          } catch {
            // Ignore binary/non-text responses
          }
        },
        { once: true },
      );
    }
    return origSend.call(this, body);
  };

  if (window !== host) return;

  // Silent until the bridge script asks, which it only does once the shopper has agreed on the welcome page
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.__onebag !== true || event.data.type !== 'ONEBAG_REQUEST_HINTS') return;
    (window as unknown as Record<string, boolean>)[LISTENING] = true;
    emitPlatformHint();
  });
})();
