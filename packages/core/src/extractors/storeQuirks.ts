export interface StoreQuirk {
  hostPattern: RegExp;
  displayName: string;
  cartPath?: string;
  returnDays?: number;
  variantParams?: string[];
}

/**
 * Declarative metadata for major lifestyle, fashion, footwear, and beauty stores.
 * Anchored host patterns avoid matching unrelated domains.
 */
export const STORE_QUIRKS: readonly StoreQuirk[] = [
  {
    hostPattern: /(?:^|\.)myntra\.com$/i,
    displayName: 'Myntra',
    cartPath: '/checkout/cart',
    returnDays: 14,
    variantParams: ['size', 'color'],
  },
  {
    hostPattern: /(?:^|\.)ajio\.com$/i,
    displayName: 'AJIO',
    cartPath: '/cart',
    returnDays: 15,
    variantParams: ['size', 'color'],
  },
  {
    hostPattern: /(?:^|\.)nykaa(?:fashion|man)?\.com$/i,
    displayName: 'Nykaa',
    cartPath: '/checkout',
    returnDays: 15,
    variantParams: ['skuId', 'shade', 'size'],
  },
  {
    hostPattern: /(?:^|\.)tirabeauty\.com$/i,
    displayName: 'Tira',
    cartPath: '/cart',
    returnDays: 15,
    variantParams: ['shade', 'size', 'variant'],
  },
  {
    hostPattern: /(?:^|\.)zara\.com$/i,
    displayName: 'Zara',
    cartPath: '/shop/cart',
    returnDays: 30,
    variantParams: ['v1', 'v2', 'color'],
  },
  {
    hostPattern: /(?:^|\.)hm\.com$/i,
    displayName: 'H&M',
    cartPath: '/cart',
    returnDays: 30,
    variantParams: ['size', 'color'],
  },
  {
    hostPattern: /(?:^|\.)uniqlo\.com$/i,
    displayName: 'UNIQLO',
    cartPath: '/cart',
    returnDays: 30,
    variantParams: ['colorDisplayCode', 'sizeDisplayCode'],
  },
  {
    hostPattern: /(?:^|\.)sephora\.(?:com|co\.uk|fr|es|de|it|in|ca|ae|com\.au)$/i,
    displayName: 'Sephora',
    cartPath: '/basket',
    returnDays: 30,
    variantParams: ['skuId'],
  },
  {
    hostPattern: /(?:^|\.)amazon\.(?:com|in|co\.uk|de|fr|es|it|nl|se|pl|ca|ae|sa|co\.jp|com\.au|sg)$/i,
    displayName: 'Amazon',
    cartPath: '/gp/cart/view.html',
    returnDays: 30,
    variantParams: ['th', 'psc'],
  },
  {
    hostPattern: /(?:^|\.)asos\.com$/i,
    displayName: 'ASOS',
    cartPath: '/bag',
    returnDays: 28,
    variantParams: ['clr', 'colourWayId'],
  },
  {
    hostPattern: /(?:^|\.)nike\.com$/i,
    displayName: 'Nike',
    cartPath: '/cart',
    returnDays: 30,
    variantParams: ['size', 'color'],
  },
  {
    hostPattern: /(?:^|\.)snitch\.(?:co\.in|com)$/i,
    displayName: 'Snitch',
    cartPath: '/cart',
    returnDays: 14,
    variantParams: ['variant'],
  },
  {
    hostPattern: /(?:^|\.)bewakoof\.com$/i,
    displayName: 'Bewakoof',
    cartPath: '/cart',
    returnDays: 15,
    variantParams: ['size', 'color'],
  },
  {
    hostPattern: /(?:^|\.)thesouledstore\.com$/i,
    displayName: 'The Souled Store',
    cartPath: '/cart',
    returnDays: 30,
    variantParams: ['size'],
  },
  {
    hostPattern: /(?:^|\.)westside\.com$/i,
    displayName: 'Westside',
    cartPath: '/cart',
    returnDays: 30,
    variantParams: ['variant'],
  },
  {
    hostPattern: /(?:^|\.)decathlon\.(?:in|com|co\.uk|fr|es|de|it|nl|ca|com\.au|sg)$/i,
    displayName: 'Decathlon',
    cartPath: '/checkout/cart',
    returnDays: 30,
    variantParams: ['mc', 'c'],
  },
  {
    hostPattern: /(?:^|\.)mango\.com$/i,
    displayName: 'Mango',
    cartPath: '/cart',
    returnDays: 30,
    variantParams: ['c', 'size'],
  },
  {
    hostPattern: /(?:^|\.)cos(?:stores)?\.com$/i,
    displayName: 'COS',
    cartPath: '/cart',
    returnDays: 30,
    variantParams: ['color', 'size'],
  },
  {
    hostPattern: /(?:^|\.)lululemon\.(?:com|co\.uk|eu|ca|com\.au|com\.hk)$/i,
    displayName: 'lululemon',
    cartPath: '/shop/mybag',
    returnDays: 30,
    variantParams: ['color', 'sz'],
  },
  {
    hostPattern: /(?:^|\.)ulta\.com$/i,
    displayName: 'Ulta Beauty',
    cartPath: '/bag',
    returnDays: 60,
    variantParams: ['sku'],
  },
  {
    hostPattern: /(?:^|\.)boots\.(?:com|ie)$/i,
    displayName: 'Boots',
    cartPath: '/OrderItemDisplay',
    returnDays: 35,
    variantParams: ['sku', 'shade'],
  },
  {
    hostPattern: /(?:^|\.)zalando\.(?:co\.uk|de|fr|es|it|nl|be|at|ch|se|dk|no|fi|pl|ie|com)$/i,
    displayName: 'Zalando',
    cartPath: '/cart',
    returnDays: 30,
    variantParams: ['size'],
  },
];

function extractHost(originOrHost: string): string {
  const trimmed = originOrHost.trim();
  if (!trimmed) return '';
  try {
    const withProto = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return new URL(withProto).hostname.toLowerCase();
  } catch {
    return trimmed.toLowerCase().replace(/\/.*$/, '').replace(/:\d+$/, '');
  }
}

/** Look up declarative store quirks (cart path, typical return window, variant query params) by origin, URL, or hostname. */
export function getStoreQuirk(originOrHost: string): StoreQuirk | null {
  if (!originOrHost || typeof originOrHost !== 'string') return null;
  const host = extractHost(originOrHost);
  if (!host) return null;
  for (const quirk of STORE_QUIRKS) {
    if (quirk.hostPattern.test(host)) return quirk;
  }
  return null;
}
