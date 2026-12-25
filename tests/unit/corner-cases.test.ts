import { beforeEach, describe, expect, it } from 'vitest';
import {
  analyzeSkincareBag,
  buildProductGroupKey,
  buildShareText,
  buildSmartCompareLinks,
  categorizeProduct,
  convertMinor,
  createSampleData,
  decodeHtmlEntities,
  detectPlatformFromUrl,
  doesVariantLabelMatch,
  extractFromDom,
  extractFromJsonLd,
  extractFromOpenGraph,
  findAddToCartElement,
  findCartActionElement,
  findCartUrl,
  formatUnitPrice,
  getItemLineTotalMinor,
  inferCurrencyFromOrigin,
  isExplicitEmptyCartPage,
  isListingLikeUrl,
  isThankYouPath,
  normalizeGtin,
  orderKeyFromUrl,
  parseCartSyncEvent,
  parseFabric,
  parseNetworkCartEvent,
  parsePrice,
  parseUnitSize,
  readCartBadgeCount,
  sanitizeImportedItem,
  sanitizeImportedStore,
  sizesMatch,
  thumbnailUrl,
  verifyOfferMatch,
  type CartItemRecord,
} from '@onebag/core';

const sample = (id: string): CartItemRecord => createSampleData().items.find((i) => i.id === id)!;
const ld = (data: unknown) => {
  document.head.innerHTML = `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
};

beforeEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  document.title = '';
});

describe('prices', () => {
  it.each([
    ['1 299,00 €', 129900, 'EUR'],
    ['1\u00a0299,00\u00a0€', 129900, 'EUR'],
    ['1\u202f299 €', 129900, 'EUR'],
    ["CHF 1'299.00", 129900, 'CHF'],
    ['1299.000', 129900, 'INR'],
    ['20% off ₹999', 99900, 'INR'],
    ['2 for ₹1,499', 149900, 'INR'],
    ['Size 8 · ₹4,999', 499900, 'INR'],
    ['49,90 € 59,90 €', 4990, 'EUR'],
    ['C$49.99', 4999, 'CAD'],
    ['A$120', 12000, 'AUD'],
    ['S$35.50', 3550, 'SGD'],
    ['US$20', 2000, 'USD'],
    ['₩45,000', 45000, 'KRW'],
    ['KWD 1.250', 1250, 'KWD'],
    ['Rs.1,299/-', 129900, 'INR'],
  ])('reads %s', (raw, priceMinor, currency) => {
    expect(parsePrice(raw)).toMatchObject({ priceMinor, currency });
  });

  it('preserves the 3rd decimal for 3-decimal currencies (KWD) and converts accurately', () => {
    expect(parsePrice('KWD 1.255')).toMatchObject({ priceMinor: 1255, currency: 'KWD' });
    expect(convertMinor(1250, 'KWD', 'USD')).toBe(407);
    expect(convertMinor(1255, 'KWD', 'USD')).toBe(409);
    expect(formatUnitPrice(1255, 'KWD', { value: 10, unit: 'ml', packCount: 1 })).toBe('KWD 0.13/ml');
  });

  it('does not invent a price from a bare percentage', () => {
    expect(parsePrice('20% off')).toBeNull();
    expect(parsePrice('-₹500')).toBeNull();
    expect(parsePrice('-5', 'INR')).toBeNull();
    expect(parsePrice('₹999-₹1,499')).toMatchObject({ priceMinor: 99900 });
  });

  it('infers currency from the real country part of the host only', () => {
    expect(inferCurrencyFromOrigin('https://in.puma.com', 'USD')).toBe('INR');
    expect(inferCurrencyFromOrigin('https://www.lululemon.ca', 'USD')).toBe('CAD');
    expect(inferCurrencyFromOrigin('https://www.it-girl.com', 'USD')).toBe('USD');
    expect(inferCurrencyFromOrigin('https://www.retirado.com', 'USD')).toBe('USD');
  });

  it('converts store currencies that are not display currencies instead of adding them 1:1', () => {
    expect(convertMinor(10000, 'CAD', 'INR')).toBeGreaterThan(500000);
    expect(formatUnitPrice(3000, 'KRW', { value: 30, unit: 'ml', packCount: 1 })).toContain('100');
  });

  it('decodes entities once', () => {
    expect(decodeHtmlEntities('&amp;lt;b&amp;gt; Tom &amp; Jerry')).toBe('&lt;b&gt; Tom & Jerry');
  });
});

describe('sizes', () => {
  it('reads long unit names and thousands, and ignores trouser lengths', () => {
    expect(parseUnitSize('Body wash 1,000 ml')).toMatchObject({ value: 1000, unit: 'ml' });
    expect(parseUnitSize('Shampoo 1 litre')).toMatchObject({ value: 1000, unit: 'ml' });
    expect(parseUnitSize('Clay mask 100 grams')).toMatchObject({ value: 100, unit: 'g' });
    expect(parseUnitSize('Slim Jeans 32W 32L')).toBeNull();
  });

  it('matches ounces against ml and grams', () => {
    const oz = parseUnitSize('Serum 1.7 oz');
    expect(sizesMatch(oz, parseUnitSize('Serum 50 ml'))).toBe(true);
    expect(sizesMatch(oz, parseUnitSize('Serum 30 ml'))).toBe(false);
  });

  it('uses the visible quantity for a single-size line', () => {
    expect(getItemLineTotalMinor({ priceMinor: 1000, quantity: 3, variants: [{ label: 'M', quantity: 1, priceMinor: 1000 }] })).toBe(3000);
  });

  it('matches the same options in any order without confusing sizes', () => {
    expect(doesVariantLabelMatch('Black · Size M', 'Black / M')).toBe(true);
    expect(doesVariantLabelMatch('M / Black', 'Black / M')).toBe(true);
    expect(doesVariantLabelMatch('M', 'Size: M')).toBe(true);
    expect(doesVariantLabelMatch('Black / M', 'Black / L')).toBe(false);
  });
});

describe('product identity', () => {
  const key = (url: string, title?: string) => buildProductGroupKey('https://s.example', url, title);

  it('keeps products apart when the id lives in the query string or a hash route', () => {
    expect(key('https://s.example/product.php?id=1')).not.toBe(key('https://s.example/product.php?id=2'));
    expect(key('https://s.example/#/product/1')).not.toBe(key('https://s.example/#/product/2'));
    expect(key('https://s.example/product.php?id=1&size=M')).toBe(key('https://s.example/product.php?id=1&size=L&utm_source=x'));
  });

  it('keeps products apart when both were added from one listing page or without a link', () => {
    expect(key('https://s.example/collections/shirts', 'Red Shirt')).not.toBe(key('https://s.example/collections/shirts', 'Blue Shirt'));
    expect(key('https://manual.onebag.local/item', 'Scarf')).not.toBe(key('https://manual.onebag.local/item', 'Belt'));
    expect(isListingLikeUrl('https://s.example/en-in')).toBe(true);
    expect(isListingLikeUrl('https://s.example/products/red-shirt')).toBe(false);
  });

  it('treats a product opened from a collection as the same product', () => {
    expect(key('https://s.example/collections/sale/products/tee')).toBe(key('https://s.example/products/tee'));
  });
});

describe('cart payloads', () => {
  const event = (over: Partial<Parameters<typeof parseCartSyncEvent>[0]>) => ({
    url: 'https://s.example/cart.js', method: 'GET', status: 200, origin: 'https://s.example', pageUrl: 'https://s.example/', responseJson: null, ...over,
  });

  it('scales Shopify yen amounts, which arrive in hundredths', () => {
    const items = [{ product_title: 'Tee', final_price: 100000, quantity: 1, url: '/products/tee', variant_id: 5 }];
    const snap = parseCartSyncEvent(event({ responseJson: { item_count: 1, currency: 'JPY', items } }));
    expect(snap.kind === 'snapshot' && snap.items[0]?.priceMinor).toBe(1000);
    const add = parseNetworkCartEvent(event({ url: 'https://s.example/cart/add.js', method: 'POST', activeCurrency: 'JPY', responseJson: items[0] }));
    expect(add[0]).toMatchObject({ priceMinor: 1000, currency: 'JPY', sku: '5', quantityIsTotal: true });
  });

  it('reads only the added line from a WooCommerce whole-cart response', () => {
    const line = (id: number, name: string, quantity: number) => ({ id, name, quantity, prices: { price: '50000', currency_code: 'INR', currency_minor_unit: 2 }, variation: [{ attribute: 'Size', value: 'M' }] });
    const url = 'https://s.example/wp-json/wc/store/v1/cart/add-item';
    const responseJson = { items_count: 4, items: [line(1, 'Old Shirt', 3), line(2, 'New Shirt', 1)] };
    const picked = parseNetworkCartEvent(event({ url, method: 'POST', requestBody: { id: 2 }, responseJson }));
    expect(picked).toHaveLength(1);
    expect(picked[0]).toMatchObject({ title: 'New Shirt', quantity: 1, variantLabel: 'M' });
    // Variable products are requested by parent id, so nothing matches: every line comes back as an absolute total
    const all = parseNetworkCartEvent(event({ url, method: 'POST', requestBody: { id: 99 }, responseJson }));
    expect(all.every((i) => i.quantityIsTotal)).toBe(true);
  });

  it('identifies the platform behind each cart URL', () => {
    expect(detectPlatformFromUrl('https://s.example/wp-json/wc/store/v1/cart/add-item')).toBe('woocommerce');
    expect(detectPlatformFromUrl('https://s.example/checkout/cart/add/')).toBe('magento');
    expect(detectPlatformFromUrl('https://s.example/remote/v1/cart/add')).toBe('bigcommerce');
    expect(detectPlatformFromUrl('https://s.example/cart/add.js')).toBe('shopify');
    expect(detectPlatformFromUrl('https://s.example/cart')).toBeNull();
  });

  it('understands numeric ids in removal requests', () => {
    expect(parseCartSyncEvent(event({ url: 'https://s.example/api/cart/remove', method: 'POST', requestBody: { productId: 42 }, responseJson: {} }))).toMatchObject({ kind: 'remove', sku: '42' });
  });
});

describe('page reading', () => {
  it('takes the price paid, not the crossed-out one, from a combined price element', () => {
    document.body.innerHTML = `<main><h1>Linen Shirt</h1><p class="price"><del>₹2,990</del> <ins>₹1,990</ins></p></main>`;
    expect(extractFromDom(document, 'https://s.example/p/linen')).toMatchObject({ priceMinor: 199000, mrpMinor: 299000 });
  });

  it('ignores prices in the header cart and recommendations', () => {
    document.body.innerHTML = `<header><span class="price">₹10</span></header><div class="recommendations"><span class="price">₹20</span></div><main><h1>Shirt</h1><span class="price">₹1,990</span></main>`;
    expect(extractFromDom(document, 'https://s.example/p/x').priceMinor).toBe(199000);
  });

  it('keeps hyphenated names from the page title', () => {
    document.title = 'Oversized T-Shirt | Brand';
    expect(extractFromDom(document, 'https://s.example/p/x').title).toBe('Oversized T-Shirt');
  });

  it('only reacts to the add button itself, not to a click elsewhere in the product section', () => {
    document.body.innerHTML = `<div class="product"><img id="photo" alt=""><p>Long product description text</p><button id="add"><span id="label">Add to cart</span></button></div>`;
    const hit = (id: string) => {
      let found: Element | null = null;
      const on = (e: Event) => (found = findAddToCartElement(e));
      document.addEventListener('click', on, { once: true });
      document.getElementById(id)!.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
      return found as Element | null;
    };
    expect(hit('photo')).toBeNull();
    expect(hit('label')).not.toBeNull();
  });

  it('does not take a click on + for a click on −', () => {
    document.body.innerHTML = `<div class="cart-item"><div class="qty"><button id="minus" aria-label="Decrease quantity">−</button><button id="plus" aria-label="Increase quantity">+</button><span>Decrease quantity</span></div></div>`;
    const action = (id: string) => {
      let found: ReturnType<typeof findCartActionElement> = null;
      document.addEventListener('click', (e) => (found = findCartActionElement(e, '/cart')), { once: true });
      document.getElementById(id)!.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
      return found as ReturnType<typeof findCartActionElement>;
    };
    expect(action('plus')).toBeNull();
    expect(action('minus')?.action).toBe('decrement');
  });

  it('does not read "Add to bag ₹1,299" as a cart counter', () => {
    document.body.innerHTML = `<button aria-label="Add to bag">Add to bag ₹1,299</button>`;
    expect(readCartBadgeCount(document)).toBeNull();
    document.body.innerHTML = `<a aria-label="Bag, 3 items">3</a>`;
    expect(readCartBadgeCount(document)).toBe(3);
  });

  it('does not call a cart empty while it still lists products', () => {
    document.body.innerHTML = `<main class="cart"><p class="hidden-by-css">Your cart is empty</p><div class="cart-item"><a href="/products/tee">Tee</a><input name="updates[]" value="1"></div></main>`;
    expect(isExplicitEmptyCartPage(document, '/cart')).toBe(false);
  });

  it('reads brand and old price from an Amazon-style page', () => {
    document.body.innerHTML = `<main><h2 class="brand-story">From the Brand</h2><a id="bylineInfo">Visit the Symbol Store</a><span id="productTitle">Cotton Shirt</span>
      <span class="a-price"><span class="a-offscreen">₹389.00</span><span aria-hidden="true">₹389</span></span>
      <span class="a-price a-text-price" data-a-strike="true"><span class="a-offscreen">₹1,999.00</span><span aria-hidden="true">₹1,999</span></span></main>`;
    expect(extractFromDom(document, 'https://www.amazon.in/dp/B0')).toMatchObject({ brand: 'Symbol', priceMinor: 38900, mrpMinor: 199900 });
  });

  it('asks for a small photo only where the host can resize', () => {
    expect(thumbnailUrl('https://cdn.shopify.com/s/files/1/a.jpg?v=9&width=4000')).toBe('https://cdn.shopify.com/s/files/1/a.jpg?v=9&width=600');
    expect(thumbnailUrl('https://shop.example/cdn/shop/files/a.png?v=1')).toContain('width=600');
    expect(thumbnailUrl('https://images.example/a.jpg?sig=abc')).toBe('https://images.example/a.jpg?sig=abc');
    expect(thumbnailUrl('not a url')).toBe('not a url');
  });

  it('links to the cart, not to a page about bags', () => {
    document.body.innerHTML = `<a href="/bag-charms">Bag charms</a><a href="/shopping/cart?x=1">Cart</a>`;
    expect(findCartUrl(document, 'https://s.example', 'custom')).toBe('https://s.example/shopping/cart?x=1');
  });

  it('recognises order pages and tells orders apart', () => {
    expect(isThankYouPath('/checkout/order-received/1234/')).toBe(true);
    expect(isThankYouPath('/checkout/onepage/success/')).toBe(true);
    expect(isThankYouPath('/checkout/')).toBe(false);
    expect(orderKeyFromUrl('https://s.example/checkout/order-received/1234/?key=a')).toContain('1234');
    expect(orderKeyFromUrl('https://s.example/thank-you')).toBeNull();
  });

  it('does not mistake a blog reading time for a product price', () => {
    document.head.innerHTML = `<meta name="twitter:label1" content="Est. reading time"><meta name="twitter:data1" content="5 minutes"><meta property="og:type" content="article">`;
    expect(extractFromOpenGraph(document, 'https://blog.example/post')).toBeNull();
  });

  it('ignores a canonical link that points every product at the homepage', () => {
    document.head.innerHTML = `<link rel="canonical" href="https://s.example/"><meta property="og:type" content="product"><meta property="product:price:amount" content="10">`;
    expect(extractFromOpenGraph(document, 'https://s.example/products/tee')?.productUrl).toBe('https://s.example/products/tee');
  });
});

describe('structured data', () => {
  const group = {
    '@type': 'ProductGroup', name: 'Navy Shirt',
    hasVariant: ['XS', 'S', 'L'].map((size, i) => ({ '@type': 'Product', name: `Navy Shirt ${size}`, size, sku: `N-${size}`, offers: { url: `https://s.example/products/navy?variant=${i + 1}`, price: String(100 + i), priceCurrency: 'USD', availability: 'https://schema.org/InStock' } })),
  };

  it('uses the selected size, whole word only', () => {
    ld(group);
    expect(extractFromJsonLd(document, 'https://s.example/products/navy', 'S').candidate).toMatchObject({ sku: 'N-S', priceMinor: 10100, variantLabel: 'Size S' });
    expect(extractFromJsonLd(document, 'https://s.example/products/navy?variant=3').candidate).toMatchObject({ sku: 'N-L', variantLabel: 'Size L' });
  });

  it('does not claim a size nobody selected', () => {
    ld(group);
    expect(extractFromJsonLd(document, 'https://s.example/products/navy').candidate?.variantLabel).toBeNull();
  });

  it('says when the price depends on the size', () => {
    ld(group);
    expect(extractFromJsonLd(document, 'https://s.example/products/navy').candidate?.priceVaries).toBe(true);
    expect(extractFromJsonLd(document, 'https://s.example/products/navy', 'S').candidate?.priceVaries).toBe(false);
  });

  it('does not show the dearest variant as a former price', () => {
    ld({ '@type': 'Product', name: 'Serum', offers: { '@type': 'AggregateOffer', lowPrice: 599, highPrice: 999, priceCurrency: 'INR' } });
    expect(extractFromJsonLd(document, 'https://s.example/p/serum').candidate).toMatchObject({ priceMinor: 59900, mrpMinor: null });
  });

  it('reads WooCommerce priceSpecification with its list price', () => {
    ld({ '@type': 'Product', name: 'Serum', offers: [{ priceSpecification: [{ price: '499.00', priceCurrency: 'INR' }, { priceType: 'https://schema.org/ListPrice', price: '699.00', priceCurrency: 'INR' }] }] });
    expect(extractFromJsonLd(document, 'https://s.example/p/serum').candidate).toMatchObject({ priceMinor: 49900, mrpMinor: 69900, currency: 'INR' });
  });
});

describe('categories, fabric and routine', () => {
  it.each([
    ['Boot Cut Jeans', 'clothes'],
    ['Cap Sleeve Dress', 'clothes'],
    ['Wrap Dress with Belt', 'clothes'],
    ['Flat Front Trousers', 'clothes'],
    ['Ankle Socks 3 Pack', 'clothes'],
    ['Chain Strap Shoulder Bag', 'accessories'],
    ['Body Lotion 400 ml', 'skincare'],
    ['Face Serum with Pump', 'skincare'],
    ['Nail Polish Cherry Red', 'makeup'],
    ['Bath Towel', 'home'],
    ['Copper Tumbler 350 ml', 'home'],
    ['Cushion Foundation SPF 50', 'makeup'],
    ['Chelsea Boots', 'footwear'],
  ])('files "%s" under %s', (title, category) => {
    expect(categorizeProduct({ title }).category).toBe(category);
  });

  it('reads qualified and decimal fibers and stops at the lining', () => {
    expect(parseFabric('97.5% organic cotton, 2.5% elastane', 'Tee', 300000, 'INR')?.raw).toBe('97.5% Cotton, 2.5% Elastane');
    const lined = parseFabric('Shell: 100% cotton. Lining: 100% polyester', 'Jacket', 900000, 'INR');
    expect(lined).toMatchObject({ syntheticHeavy: false, note: null });
  });

  it('does not warn about a single product that blends two actives', () => {
    const blend = { ...sample('sample-retinol-1'), detectedActives: ['retinoid', 'aha'] };
    expect(analyzeSkincareBag([blend])).toEqual([]);
  });
});

describe('price comparison', () => {
  const serum = sample('sample-niacinamide-1');
  const offer = (over: object) => verifyOfferMatch(serum, { merchant: 'Shop', title: serum.title, url: 'https://x.example/p', priceMinor: 49900, currency: 'INR', source: 'serper', ...over });

  it('never calls a different product from the same brand an exact match', () => {
    expect(offer({ title: 'Dewfield Sunscreen Aqua Gel' }).matchStatus).toBe('possible_dupe');
    expect(offer({ title: 'Dewfield Niacinamide 30 ml' }).matchStatus).toBe('exact_match');
  });

  it('does not find a brand inside another word', () => {
    const cos = { ...serum, brand: 'COS', title: 'Wool Coat', unitSize: null };
    expect(verifyOfferMatch(cos, { merchant: 'Cosmetics Hub', title: 'Wool Coat', url: 'https://x.example', priceMinor: 1, currency: 'INR', source: 'serper' }).matchStatus).toBe('possible_dupe');
  });

  it('accepts only real barcodes', () => {
    expect(normalizeGtin('8906128100184')).toBe('8906128100184');
    expect(normalizeGtin('8906128100185')).toBeNull();
    expect(normalizeGtin('MPN-12345678')).toBeNull();
  });

  it('builds links for each region and survives half an emoji', () => {
    expect(buildSmartCompareLinks(serum, 'gb').some((l) => l.url.includes('amazon.co.uk'))).toBe(true);
    expect(buildSmartCompareLinks(serum, 'eu')[0]!.url).toContain('gl=ie');
    expect(() => buildSmartCompareLinks({ ...serum, gtin: null, title: 'Tee \ud83d' })).not.toThrow();
  });
});

describe('sharing the bag', () => {
  it('lists products by store with clean links and leaves private notes out', () => {
    const hoodie = { ...sample('sample-retinol-1'), quantity: 2, note: 'surprise for Sam', productUrl: 'https://www.nykaa.com/retinol?utm_source=x&id=7' };
    const byHand = { ...hoodie, id: 'h', origin: 'https://manual.onebag.local', productUrl: 'https://manual.onebag.local/item', title: 'Scarf', priceMinor: 0 };
    const text = buildShareText([hoodie, byHand], 'INR');
    expect(text).toContain('My bag: 4 items');
    expect(text).toContain('×2');
    expect(text).toContain('https://www.nykaa.com/retinol?id=7');
    expect(text).toContain('• Scarf');
    expect(text).not.toMatch(/surprise|utm_|onebag\.local|₹0/);
  });
});

describe('backup import', () => {
  it('repairs incomplete items and drops hopeless ones', () => {
    const item = sanitizeImportedItem({ title: 'Black Hoodie', origin: 'https://s.example/path', priceMinor: '12', quantity: 500, variants: [{ label: 'M', quantity: 'x' }, null], imageUrl: 'javascript:alert(1)' })!;
    expect(item).toMatchObject({ origin: 'https://s.example', priceMinor: 0, quantity: 99, category: 'clothes', status: 'in_bag', imageUrl: null, detectedActives: [], alternateOffers: [] });
    expect(item.id).toBeTruthy();
    expect(sanitizeImportedItem({ id: 'x' })).toBeNull();
    expect(sanitizeImportedItem(null)).toBeNull();
    expect(sanitizeImportedStore({ origin: 'nope' })).toBeNull();
  });

  it('keeps a complete item unchanged where it matters', () => {
    const original = sample('sample-retinol-1');
    const round = sanitizeImportedItem(JSON.parse(JSON.stringify(original)))!;
    expect(round).toMatchObject({ id: original.id, priceMinor: original.priceMinor, detectedActives: original.detectedActives, attributes: original.attributes });
  });
});
