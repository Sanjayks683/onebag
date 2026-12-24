import { parseCartSyncEvent, readPageCurrency, type ExtractedProductCandidate, type PlatformKind } from '@onebag/core';

/** Where each shop system keeps the shopper's current cart, for its own pages to read. */
const CART_ADDRESS: Partial<Record<PlatformKind, string>> = {
  shopify: 'cart.js',
  woocommerce: 'wp-json/wc/store/v1/cart',
  bigcommerce: 'api/storefront/carts?include=lineItems.physicalItems.options,lineItems.digitalItems.options',
  magento: 'customer/section/load/?sections=cart&force_new_section_timestamp=false',
};
const UNAVAILABLE_KEY = 'onebag-no-cart-address';
const TIMEOUT_MS = 8000;

let unavailable = false;
let oddAnswers = 0;
try {
  unavailable = sessionStorage.getItem(UNAVAILABLE_KEY) === '1';
} catch {
  // Storage is blocked on this site: ask once per page instead of once per visit
}

export interface StoreCart {
  items: ExtractedProductCandidate[];
  totalCount: number;
  askedAt: number;
  answeredAt: number;
}

/** Firefox lets the shopper refuse this. The bag is read off the page then. */
let allowed = true;
export function allowAskingStore(yes: boolean): void {
  allowed = yes;
}

/** Requests in a row that got no answer at all. */
let unreachable = 0;

/** True when this store can be asked directly what is in the cart, which beats reading it off the page. */
export function canAskStore(platform: PlatformKind): boolean {
  return allowed && !unavailable && platform in CART_ADDRESS;
}

/** The cart as the store has it at this moment, or null when it won't say. */
export async function askStoreForCart(platform: PlatformKind, root: string, activeCurrency: string | null): Promise<StoreCart | null> {
  const address = CART_ADDRESS[platform];
  if (!address || unavailable || !allowed) return null;
  // WordPress says where its data lives, for shops in a folder
  const wpRoot = platform === 'woocommerce' ? document.querySelector('link[rel="https://api.w.org/"]')?.getAttribute('href') : null;
  const url = wpRoot ? new URL(address.replace('wp-json/', ''), wpRoot.replace(/\/?$/, '/')).href : new URL(root + address, window.location.origin).href;
  const clock = () => performance.timeOrigin + performance.now();
  const askedAt = clock();
  try {
    if (new URL(url).origin !== window.location.origin) return null;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => null);
    if (!res) {
      // No connection for a moment, or Firefox stopping requests because the page is being left. Only a page that
      // never lets a request through is read instead, and only until the next one
      unreachable += 1;
      if (unreachable >= 3) unavailable = true;
      return null;
    }
    unreachable = 0;
    // Busy or temporarily refusing: try again another time
    if (res.status === 429 || res.status >= 500) return null;
    // A "checking your browser" page instead of the cart: that passes, so don't give up after one
    if (res.ok && !/json|javascript/i.test(res.headers.get('content-type') ?? '')) {
      oddAnswers += 1;
      if (oddAnswers < 2) return null;
    }
    const cart = res.ok
      ? parseCartSyncEvent({
          url,
          method: 'GET',
          status: res.status,
          responseJson: await res.json(),
          origin: window.location.origin,
          pageUrl: window.location.href,
          activeCurrency,
          pageCurrency: readPageCurrency(document),
        })
      : null;
    if (cart?.kind === 'snapshot' && !cart.partial) return { items: cart.items, totalCount: cart.totalCount, askedAt, answeredAt: clock() };
  } catch (err) {
    if (err instanceof DOMException) return null;
  }
  unavailable = true;
  try {
    sessionStorage.setItem(UNAVAILABLE_KEY, '1');
  } catch {
    // See above
  }
  return null;
}
