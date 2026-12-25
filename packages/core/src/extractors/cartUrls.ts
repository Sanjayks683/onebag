/**
 * Which of a store's requests have to do with the shopper's cart. Kept free of other imports: this also runs inside
 * the store's own page, where every byte counts.
 */

/** 'change' alters the cart, 'read' only looks at it, null has nothing to do with it. */
export type CartRequestKind = 'change' | 'read' | null;

const CART_WORDS = new Set([
  'cart', 'carts', 'bag', 'basket', 'baskets', 'trolley', 'minicart', 'shoppingcart', 'shoppingbag', 'mybag', 'mycart',
  'addtocart', 'addtobag', 'addtobasket', 'cartitem', 'cartitems', 'bagitem', 'bagitems', 'cartlines', 'updatecart', 'removefromcart', 'removefrombag',
]);

const CHANGE_WORDS = new Set([
  'add', 'remove', 'delete', 'update', 'change', 'clear', 'empty', 'set', 'increase', 'decrease', 'increment', 'decrement', 'edit', 'modify', 'move',
  'addtocart', 'addtobag', 'addtobasket', 'updatecart', 'removefromcart', 'removefrombag', 'additem', 'removeitem', 'updateitem',
]);

/** Requests that mention the cart but don't touch what is in it. */
const OTHER_WORDS = new Set([
  'wishlist', 'wishlists', 'recommend', 'recommendation', 'recommendations', 'recommended', 'coupon', 'coupons', 'promo', 'promotion', 'promotions',
  'voucher', 'vouchers', 'analytics', 'track', 'tracking', 'event', 'events', 'collect', 'log', 'logs', 'metrics', 'estimate', 'shipping',
  'address', 'addresses', 'abandoned', 'giftcard', 'pincode', 'serviceability', 'delivery', 'attributes', 'note',
]);

/** Exact addresses of the common shop systems, which don't always carry a telling word. */
const KNOWN_CHANGE_RE =
  /\/checkout\/sidebar\/(?:removeItem|updateItemQty)|\/wc\/store(?:\/v1)?\/(?:batch|cart\/[a-z-]+)|wc-ajax=(?:add_to_cart|remove_from_cart)|Cart-(?:AddProduct|AddBundle|RemoveProductLineItem|UpdateQuantity|EditProductLineItem)|\/remote\/v1\/cart\/|\/V1\/(?:guest-)?carts\/.*\/items|\/b2c-carts\/.*\/items|[?&](?:add-to-cart|remove_item)=/i;
const KNOWN_READ_RE =
  /\/cart\.(?:js|json)(?:\?|$)|\/wc\/store(?:\/v1)?\/cart(?:\?|$)|\/api\/storefront\/carts?(?:\?|$)|\/customer\/section\/load\/?\?(?:.*&)?sections=(?:(?:[^&]*(?:,|%2C))?cart(?:,|%2C|&|$)|&|$)/i;

export function wordsOf(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function aboutCart(words: string[]): boolean {
  return words.some((w) => CART_WORDS.has(w)) && !words.some((w) => OTHER_WORDS.has(w));
}

const SECOND_LEVEL_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk',
  'co.in', 'net.in', 'org.in', 'gen.in', 'firm.in', 'ind.in', 'ac.in', 'gov.in',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
  'co.jp', 'ne.jp', 'or.jp', 'go.jp', 'ac.jp',
  'co.nz', 'net.nz', 'org.nz', 'govt.nz',
  'co.za', 'org.za', 'net.za', 'gov.za',
  'co.kr', 'ne.kr', 'or.kr', 'go.kr',
  'com.br', 'net.br', 'org.br', 'gov.br',
  'com.sg', 'net.sg', 'org.sg',
  'com.hk', 'org.hk', 'net.hk',
  'com.my', 'net.my', 'org.my',
  'com.mx', 'org.mx', 'gob.mx',
  'com.tr', 'net.tr', 'org.tr',
  'com.ar', 'net.ar', 'org.ar',
  'com.tw', 'net.tw', 'org.tw',
  'com.cn', 'net.cn', 'org.cn',
  'co.id', 'or.id', 'go.id', 'ac.id',
  'co.th', 'in.th', 'or.th', 'go.th',
  'com.ph', 'net.ph', 'org.ph',
  'com.vn', 'net.vn', 'org.vn',
  'com.sa', 'net.sa', 'org.sa',
  'com.ae', 'co.ae', 'net.ae',
  'com.eg', 'net.eg', 'org.eg',
  'com.ng', 'net.ng', 'org.ng',
  'co.il', 'org.il', 'net.il',
  'com.co', 'net.co', 'org.co',
  'com.pe', 'net.pe', 'org.pe',
  'com.ua', 'net.ua', 'org.ua',
  'com.pl', 'net.pl', 'org.pl',
]);

const GENERIC_SLDS = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'ne', 'or', 'go']);

/** "shop.example.co.in" and "api.example.co.in" belong together; an analytics service does not. */
function siteOf(hostname: string): string {
  const host = hostname.toLowerCase();
  const parts = host.split('.');
  if (parts.length <= 2 || /^[\d.]+$/.test(host)) return host;
  const lastTwo = parts.slice(-2).join('.');
  const tld = parts[parts.length - 1]!;
  const sld = parts[parts.length - 2]!;
  const keep = SECOND_LEVEL_SUFFIXES.has(lastTwo) || (tld.length === 2 && GENERIC_SLDS.has(sld)) ? 3 : 2;
  return parts.slice(-keep).join('.');
}

/**
 * Name of a GraphQL operation, e.g. "mutation cartLinesAdd addToCart", or null when the body isn't GraphQL.
 * Only names are read, never the values sent along.
 */
export function graphqlOperation(body: string): string | null {
  if (!/"(?:query|operationName|mutation)"\s*:/.test(body)) return null;
  const kind = /\bmutation\b/.test(body) ? 'mutation' : 'query';
  const name = body.match(/"operationName"\s*:\s*"(\w{1,80})"/)?.[1] ?? '';
  const inline = Array.from(body.matchAll(/\b(?:mutation|query)\s+(\w{1,80})/g), (m) => m[1]).slice(0, 3);
  // The first field after the opening brace is what actually runs: "mutation($l:[X!]!) { cartLinesAdd(...) {"
  const field = body.match(/\{(?:\\[nrt]|\s)*(\w{1,80})\s*[({]/)?.[1] ?? '';
  return [kind, name, ...inline, field].filter(Boolean).join(' ');
}

/**
 * Some shops send every cart change to one address and say inside which one it is: Shopify's headless kit in a form
 * field, WooCommerce's cart blocks as the paths of a batch.
 */
export function formOperation(body: string): string | null {
  const fullPaths = /"requests"\s*:/.test(body)
    ? Array.from(body.matchAll(/"path"\s*:\s*"([^"]{1,200})"/g), (m) => m[1]!)
    : [];
  const cartPaths = fullPaths.filter((p) => /cart|bag|basket|checkout/i.test(p));
  if (cartPaths.length > 0) {
    const names = cartPaths.map((p) => p.split('/').pop()).filter(Boolean);
    if (names.length > 0) return `mutation cart ${names.slice(0, 5).join(' ')}`;
  }
  const field = body.match(/(?:^|&)cartFormInput=([^&]{1,4000})/)?.[1];
  if (!field) return null;
  try {
    const action = (JSON.parse(decodeURIComponent(field.replace(/\+/g, ' '))) as { action?: unknown }).action;
    return typeof action === 'string' ? `mutation cart ${action.slice(0, 80)}` : null;
  } catch {
    return null;
  }
}

export function classifyCartRequest(url: string, method: string, pageUrl: string, operation?: string | null): CartRequestKind {
  let u: URL;
  try {
    u = new URL(url, pageUrl);
  } catch {
    return null;
  }
  const isGet = /^(?:GET|HEAD)$/i.test(method || 'GET');
  if (KNOWN_CHANGE_RE.test(u.href)) return isGet && /\/wc\/store/i.test(u.pathname) ? 'read' : 'change';
  if (isGet && KNOWN_READ_RE.test(u.href)) return 'read';

  const ours = siteOf(u.hostname) === siteOf(new URL(pageUrl).hostname) || /\.myshopify\.com$/i.test(u.hostname);
  if (!ours) return null;

  if (operation) {
    const words = wordsOf(operation);
    if (!aboutCart(words)) return null;
    return words[0] === 'mutation' || words.some((w) => CHANGE_WORDS.has(w)) ? 'change' : 'read';
  }

  const words = wordsOf(`${u.pathname} ${u.searchParams.get('action') ?? ''}`);
  if (!aboutCart(words)) return null;
  if (!isGet) return 'change';
  return words.some((w) => CHANGE_WORDS.has(w)) ? 'change' : 'read';
}

/** True for a change that puts something in the cart, as opposed to editing or emptying it. */
export function isAddRequest(url: string, method: string, operation?: string | null): boolean {
  const words = wordsOf(operation || url.replace(/^[a-z]+:\/\/[^/]+/i, '').split('?')[0]!.concat(' ', url.match(/wc-ajax=\w+|add-to-cart=/i)?.[0] ?? ''));
  if (words.some((w) => /^(?:remove|delete|update|change|clear|empty|edit|set|decrease|removefrom\w+|removeitem|updateitem|updatecart)$/.test(w))) return false;
  if (words.some((w) => /^(?:add|addto\w+|additem)$/.test(w))) return true;
  // Without a verb, posting to the list itself adds to it: "/api/bag/items", not "/api/cart/pincode"
  return !operation && /^POST$/i.test(method) && /^(?:carts?|bag|baskets?|items?|lines?|entries|products?|current|default|mine)$/.test(words.filter((w) => !/^\d+$|^js(?:on)?$/.test(w)).pop() ?? '');
}
