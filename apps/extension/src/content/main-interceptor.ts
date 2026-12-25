/**
 * MV3 world:"MAIN" network interceptor (bundled as one self-contained IIFE).
 * Watches the store's own requests that change or read the shopper's cart, whatever shop system it runs on.
 * Strips cookies/headers/PII and forwards only a strict whitelisted requestBody summary.
 */
import { classifyCartRequest, formOperation, graphqlOperation, type CartRequestKind } from '../../../../packages/core/src/extractors/cartUrls.ts';

const MAX_BODY_BYTES = 256 * 1024;
const MAX_REQ_INSPECT_BYTES = 16 * 1024;
const SKIP_CONTENT_TYPE_RE = /^(?:image|video|audio|font)\/|octet-stream|event-stream|pdf|zip|gzip|wasm/i;
const MAYBE_BODY_ROUTED_URL_RE = /graphql|gql|\.data(?:\?|$)|\/cart|\/bag|\/batch/i;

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

/** Safe postMessage targetOrigin: always same-origin unless running in an opaque ('null') origin. */
const targetOrigin = (): string => (window.location.origin && window.location.origin !== 'null' ? window.location.origin : '*');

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

/** Synchronously extract a bounded text view of common fetch/XHR request body types (including FormData for Hydrogen). */
function readRequestBodySync(body: unknown): string {
  if (!body) return '';
  try {
    if (typeof body === 'string') return body.slice(0, MAX_REQ_INSPECT_BYTES);
    if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
      return body.toString().slice(0, MAX_REQ_INSPECT_BYTES);
    }
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      const parts: string[] = [];
      let total = 0;
      for (const [k, v] of body.entries()) {
        if (typeof v !== 'string') continue;
        const pair = `${encodeURIComponent(k)}=${encodeURIComponent(v.slice(0, 4096))}`;
        parts.push(pair);
        total += pair.length + 1;
        if (total >= MAX_REQ_INSPECT_BYTES) break;
      }
      return parts.join('&');
    }
    if (body instanceof ArrayBuffer) {
      if (body.byteLength > MAX_BODY_BYTES) return '';
      return new TextDecoder().decode(new Uint8Array(body, 0, Math.min(body.byteLength, MAX_REQ_INSPECT_BYTES)));
    }
    if (ArrayBuffer.isView(body)) {
      if (body.byteLength > MAX_BODY_BYTES) return '';
      return new TextDecoder().decode(new Uint8Array(body.buffer, body.byteOffset, Math.min(body.byteLength, MAX_REQ_INSPECT_BYTES)));
    }
  } catch {
    return '';
  }
  return '';
}

function cartRequest(url: string, method: string, body: unknown): CartRequest | null {
  if (!url) return null;
  const text = typeof body === 'string' ? body : readRequestBodySync(body);
  const operation = /graphql|gql/i.test(url) ? graphqlOperation(text) : formOperation(text);
  const kind = classifyCartRequest(url, method, document.baseURI, operation);
  return kind ? { kind, operation } : null;
}

function canInspectResponse(res: Response): boolean {
  const len = Number(res.headers.get('content-length') ?? 0);
  if (Number.isFinite(len) && len > MAX_BODY_BYTES * 2) return false;
  const ct = res.headers.get('content-type') ?? '';
  if (ct && SKIP_CONTENT_TYPE_RE.test(ct)) return false;
  return true;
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
    if (typeof URLSearchParams !== 'undefined' && rawBody instanceof URLSearchParams) {
      for (const [k, v] of rawBody.entries()) assignSafe(k, v);
    } else if (typeof FormData !== 'undefined' && rawBody instanceof FormData) {
      for (const [k, v] of rawBody.entries()) {
        if (typeof v === 'string') assignSafe(k, v);
      }
    } else {
      const text = typeof rawBody === 'string' ? rawBody : readRequestBodySync(rawBody);
      const trimmed = text.trim();
      if (trimmed.startsWith('{')) {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
        for (const [k, v] of Object.entries(obj)) assignSafe(k, v);
      } else if (trimmed.includes('=')) {
        const params = new URLSearchParams(trimmed);
        for (const [k, v] of params.entries()) assignSafe(k, v);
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
  window.postMessage({ __onebag: true, type: 'ONEBAG_PLATFORM_HINTS', hints }, targetOrigin());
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
    targetOrigin(),
  );
}

(function init() {
  if (!host) return;
  if ((window as unknown as Record<string, boolean>).__onebagMainInstalled) return;
  (window as unknown as Record<string, boolean>).__onebagMainInstalled = true;

  // Patch window.fetch
  const origFetch = window.fetch;
  async function interceptedFetch(this: unknown, ...args: Parameters<typeof fetch>): Promise<Response> {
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
    const directBody = initCfg?.body;
    const syncText = readRequestBodySync(directBody);
    let matched: CartRequest | null = null;
    try {
      matched = cartRequest(url, method, syncText);
    } catch {
      // Never break host site fetch behavior
    }

    const directReqSummary = matched ? sanitizeRequestBody(directBody ?? syncText) : null;
    // Clone Request or slice small text Blob ONCE, in parallel with origFetch (never blocks network dispatch)
    let pendingReqText: Promise<string | null> | null = null;
    const isMutating = method !== 'GET' && method !== 'HEAD';
    if (isMutating) {
      const needForMatch = !matched && MAYBE_BODY_ROUTED_URL_RE.test(url);
      const needForSummary = Boolean(matched && !directReqSummary);
      if (needForMatch || needForSummary) {
        try {
          if (typeof Blob !== 'undefined' && directBody instanceof Blob && directBody.size > 0 && directBody.size <= 32 * 1024 && (!directBody.type || /json|text|form|graphql/i.test(directBody.type))) {
            pendingReqText = directBody.slice(0, MAX_REQ_INSPECT_BYTES).text().catch(() => null);
          } else if (typeof Request !== 'undefined' && req instanceof Request && directBody === undefined) {
            pendingReqText = req.clone().text().catch(() => null);
          }
        } catch {
          pendingReqText = null;
        }
      }
    }

    const sentAt = clock();
    const res = await origFetch.apply(this, args);
    if (!matched && !pendingReqText) return res;

    let resClone: Response | null = null;
    try {
      if (res.ok && canInspectResponse(res)) resClone = res.clone();
    } catch {
      resClone = null;
    }

    void (async () => {
      try {
        const asyncText = pendingReqText ? await pendingReqText : null;
        const request = matched ?? (asyncText ? cartRequest(url, method, asyncText) : null);
        if (!request) {
          void resClone?.body?.cancel().catch(() => {});
          return;
        }
        if (!res.ok) {
          void resClone?.body?.cancel().catch(() => {});
          relay(url, method, res.status, '', null, sentAt, request);
          return;
        }
        const reqSummary = directReqSummary ?? sanitizeRequestBody(asyncText ?? directBody);
        const body = resClone ? await resClone.text().catch(() => '') : '';
        relay(url, method, res.status, body, reqSummary, sentAt, request);
      } catch {
        void resClone?.body?.cancel().catch(() => {});
      }
    })();

    return res;
  }

  window.fetch = function (...args: Parameters<typeof fetch>): Promise<Response> {
    if (!isListening()) return origFetch.apply(this, args);
    return interceptedFetch.apply(this, args);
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
    if (!isListening()) return origSend.call(this, body);
    const url = this.__obUrl || '';
    const method = this.__obMethod || 'GET';
    let request: CartRequest | null = null;
    try {
      request = cartRequest(url, method, body);
    } catch {
      request = null;
    }
    const isBlobBody =
      !request &&
      typeof Blob !== 'undefined' &&
      body instanceof Blob &&
      method !== 'GET' &&
      method !== 'HEAD' &&
      body.size > 0 &&
      body.size <= 32 * 1024 &&
      MAYBE_BODY_ROUTED_URL_RE.test(url);

    if (request || isBlobBody) {
      const reqSummary = request ? sanitizeRequestBody(body) : null;
      const blobTextPromise = isBlobBody ? (body as Blob).slice(0, MAX_REQ_INSPECT_BYTES).text().catch(() => '') : null;
      const sentAt = clock();
      this.addEventListener(
        'load',
        () => {
          const finish = (resolvedReq: CartRequest | null, summary: Record<string, string | number> | null) => {
            if (!resolvedReq) return;
            try {
              if (this.status < 200 || this.status >= 300) {
                relay(url, method, this.status, '', null, sentAt, resolvedReq);
                return;
              }
              const len = Number(this.getResponseHeader('content-length') ?? 0);
              const ct = this.getResponseHeader('content-type') ?? '';
              if ((Number.isFinite(len) && len > MAX_BODY_BYTES * 2) || (ct && SKIP_CONTENT_TYPE_RE.test(ct))) {
                relay(url, method, this.status, '', summary, sentAt, resolvedReq);
                return;
              }
              let resText = '';
              if (this.responseType === '' || this.responseType === 'text') {
                resText = typeof this.responseText === 'string' ? this.responseText : '';
              } else if (this.responseType === 'json' && this.response != null) {
                resText = JSON.stringify(this.response);
              }
              relay(url, method, this.status, resText, summary, sentAt, resolvedReq);
            } catch {
              // Ignore binary/non-text responses
            }
          };
          if (request) {
            finish(request, reqSummary);
          } else if (blobTextPromise) {
            void blobTextPromise.then((txt) => {
              const resolved = txt ? cartRequest(url, method, txt) : null;
              finish(resolved, resolved ? sanitizeRequestBody(txt) : null);
            });
          }
        },
        { once: true },
      );
    }
    return origSend.call(this, body);
  };

  if (window !== host) return;

  // Hook SPA history transitions so content-bridge doesn't need to poll every website every 1200ms
  const notifyRoute = (kind: 'push' | 'replace') => {
    if (!isListening()) return;
    window.postMessage({ __onebag: true, type: 'ONEBAG_ROUTE_CHANGE', url: window.location.href, kind }, targetOrigin());
  };
  const origPushState = history.pushState;
  const origReplaceState = history.replaceState;
  history.pushState = function (...args: Parameters<History['pushState']>) {
    const ret = origPushState.apply(this, args);
    try {
      notifyRoute('push');
    } catch {}
    return ret;
  };
  history.replaceState = function (...args: Parameters<History['replaceState']>) {
    const ret = origReplaceState.apply(this, args);
    try {
      notifyRoute('replace');
    } catch {}
    return ret;
  };

  // Silent until the bridge script asks, which it only does once the shopper has agreed on the welcome page
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.__onebag !== true) return;
    if (event.data.type === 'ONEBAG_STOP_LISTENING') {
      (window as unknown as Record<string, boolean>)[LISTENING] = false;
      return;
    }
    if (event.data.type === 'ONEBAG_REQUEST_HINTS') {
      (window as unknown as Record<string, boolean>)[LISTENING] = true;
      emitPlatformHint();
    }
  });
})();
