import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  cartRowsToLines,
  classifyCartRequest,
  compareCartRows,
  extractFromDom,
  extractFromJsonLd,
  extractSelectedVariant,
  findAddButton,
  findCartInJson,
  formOperation,
  graphqlOperation,
  hasOpenChoice,
  isAddRequest,
  isAddToCartButton,
  isCartPagePath,
  isRefusal,
  parseCartSyncEvent,
  parseNetworkCartEvent,
  plainProductTitle,
  readCartBadgeCount,
  readCartRows,
  readNotices,
  readPageCurrency,
  readOptionLabel,
  saysAdded,
  saysCartIsEmpty,
  scoreLifestyleStore,
  type CartItemRecord,
  type ExtractedProductCandidate,
  type NetworkCartEvent,
} from '@onebag/core';
import {
  countMissingFromBag,
  db,
  markStorePurchasedOnThankYou,
  reconcileStoreCartSnapshot,
  removeFromStoreCart,
  restoreItemRecords,
  setItemsStatus,
  softDeleteItems,
  undoCapturedItem,
  updateItemVariantQty,
  updateStoreCartItemQty,
  upsertCapturedProduct,
} from '../../apps/extension/src/db.ts';

const S = 'https://shop.example';
const PAGE = `${S}/product/shirt`;

describe('recognising cart requests', () => {
  const kind = (url: string, method = 'POST', op?: string) => classifyCartRequest(url, method, PAGE, op);

  it.each([
    ['/cart/add.js', 'POST'],
    ['cart/change', 'POST'],
    ['/?wc-ajax=add_to_cart', 'POST'],
    ['/wp-json/wc/store/v1/batch?_locale=site', 'POST'],
    ['/wp-json/wc/store/cart/update-item', 'POST'],
    ['/checkout/sidebar/removeItem/', 'POST'],
    ['/remote/v1/cart/add', 'POST'],
    ['/on/demandware.store/Sites-x-Site/en_IN/Cart-UpdateQuantity?pid=1&quantity=2', 'GET'],
    ['/gateway/v1/cart/default/add', 'POST'],
    ['/api/v2/bag/items/77', 'DELETE'],
    ['/api/addToBag', 'POST'],
    ['https://api.shop.example/shoppingBag/lines/4', 'PATCH'],
    ['/services/carts/current/entries', 'POST'],
    ['/cart/?remove_item=abc', 'GET'],
  ])('%s (%s) changes the cart', (url, method) => expect(kind(url, method)).toBe('change'));

  it.each([
    ['/cart.js', 'GET'],
    ['/en-in/cart.js?x=1', 'GET'],
    ['/customer/section/load/?sections=cart%2Cmessages', 'GET'],
    ['/api/storefront/carts?include=lineItems.physicalItems.options', 'GET'],
    ['/api/v2/bag', 'GET'],
  ])('%s (%s) only reads it', (url, method) => expect(kind(url, method)).toBe('read'));

  it.each([
    ['/api/wishlist/add', 'POST'],
    ['/cart/coupon/apply', 'POST'],
    ['/cart/shipping_rates.json', 'GET'],
    ['https://tracker.example.net/cart/add', 'POST'],
    ['/customer/section/load/?sections=wishlist', 'GET'],
    ['/products/tote-pack.js', 'GET'],
    ['/graphql', 'POST'],
  ])('%s (%s) is left alone', (url, method) => expect(kind(url, method)).toBeNull());

  it('goes by the name of a GraphQL operation', () => {
    const body = (query: string, operationName?: string) => graphqlOperation(JSON.stringify({ operationName, query, variables: { secret: 'x' } }));
    expect(kind('/graphql', 'POST', body('mutation AddToBag($i: X!) { addToBag(i: $i) { id } }')!)).toBe('change');
    expect(kind('https://x.myshopify.com/api/2024-10/graphql.json', 'POST', body('mutation($l:[Y!]!) {\n cartLinesUpdate(lines:$l) { cart { id } } }')!)).toBe('change');
    expect(kind('/graphql', 'POST', body('query Bag { cart { id } }')!)).toBe('read');
    expect(kind('/graphql', 'POST', body('query Search { products { id } }')!)).toBeNull();
    expect(graphqlOperation('{"sku":"1"}')).toBeNull();
    expect(body('mutation AddToBag { a }')).not.toContain('secret');
  });

  it('looks inside requests that share one address', () => {
    const batch = formOperation(JSON.stringify({ requests: [{ path: '/wc/store/v1/cart/add-item', body: { id: 1 } }] }));
    expect(isAddRequest('/wp-json/wc/store/v1/batch', 'POST', batch)).toBe(true);
    const form = (action: string) => formOperation(`cartFormInput=${encodeURIComponent(JSON.stringify({ action, inputs: { secret: 1 } }))}&x=1`);
    expect([form('LinesAdd'), form('LinesRemove')].map((op) => isAddRequest('/cart.data', 'POST', op))).toEqual([true, false]);
    expect(form('LinesAdd')).not.toContain('secret');
    expect(formOperation('id=1&quantity=2')).toBeNull();
  });

  it('tells adding from changing', () => {
    expect(isAddRequest('/api/bag/items', 'POST')).toBe(true);
    expect(isAddRequest('/cart/add', 'POST')).toBe(true);
    expect(isAddRequest('/api/v3/cart?platform=web', 'POST')).toBe(true);
    expect(isAddRequest('/api/cart/updatecartpincode?version=V10', 'POST')).toBe(false);
    expect(isAddRequest('/graphql', 'POST', 'mutation addToCart')).toBe(true);
    expect(isAddRequest('/graphql', 'POST', 'mutation updateCartEntry')).toBe(false);
    expect(isAddRequest('/api/bag/items/3', 'PATCH')).toBe(false);
    expect(isAddRequest('/cart/removeItem', 'POST')).toBe(false);
  });
});

describe('finding the cart in any store answer', () => {
  const find = (json: unknown) => findCartInJson(json, { origin: S, fallbackCurrency: 'INR' });

  it('reads headless Shopify', () => {
    const node = (title: string, variant: string, quantity: number) => ({
      node: { id: 'l', quantity, merchandise: { id: 'v', title: variant, price: { amount: '1990.0', currencyCode: 'INR' }, product: { title, handle: 'shirt', vendor: 'Acme' } } },
    });
    const cart = find({ data: { cartLinesAdd: { cart: { totalQuantity: 3, lines: { edges: [node('Linen Shirt', 'M', 2), node('Glow Serum', 'Default Title', 1)] } }, userErrors: [] } } });
    expect(cart?.complete).toBe(true);
    expect(cart?.lines).toMatchObject([
      { title: 'Linen Shirt', variantLabel: 'M', quantity: 2, priceMinor: 199000, currency: 'INR', productUrl: `${S}/products/shirt`, brand: 'Acme' },
      { title: 'Glow Serum', variantLabel: null, quantity: 1 },
    ]);
  });

  it('reads Hybris, Salesforce and Magento style carts', () => {
    expect(find({ entries: [{ quantity: 2, basePrice: { value: 599, currencyIso: 'INR' }, product: { name: 'Serum', code: '77', url: '/p/77' } }], totalUnitCount: 2 })).toMatchObject({
      complete: true,
      lines: [{ title: 'Serum', quantity: 2, priceMinor: 59900, sku: '77' }],
    });
    expect(
      find({ basket: { numItems: 1, items: [{ productName: 'Shirt', quantity: 1, id: '9', price: { sales: { value: 1990, currency: 'INR' } }, variationAttributes: [{ displayName: 'Size', displayValue: 'M' }] }] } }),
    ).toMatchObject({ complete: true, lines: [{ title: 'Shirt', variantLabel: 'M', priceMinor: 199000 }] });
    expect(find({ cart: { summary_count: 1, items: [{ qty: 1, product_name: 'Shirt', product_url: `${S}/shirt.html`, product_price_value: 1990, options: [{ label: 'Size', value: 'L' }] }] } })).toMatchObject({
      complete: true,
      lines: [{ title: 'Shirt', variantLabel: 'L', productUrl: `${S}/shirt.html` }],
    });
  });

  it('leaves the currency open when the store only sends bare numbers', () => {
    const cart = { cart: { summary_count: 1, items: [{ qty: 1, product_name: 'Throw', product_price_value: 130.5 }] } };
    expect(find(cart)?.lines[0]).toMatchObject({ priceMinor: 13050, currency: null });
    expect(findCartInJson(cart, { origin: S, pageCurrency: 'EUR', fallbackCurrency: 'INR' })?.lines[0]?.currency).toBe('EUR');
    document.head.innerHTML = '';
    document.body.innerHTML = '<span class="price">€130.50</span>';
    expect(readPageCurrency(document)).toBe('EUR');
    document.body.innerHTML = '<script type="application/ld+json">{"offers":{"priceCurrency":"GBP"}}</script><span class="price">$5</span>';
    expect(readPageCurrency(document)).toBe('GBP');
  });

  it('reads a chosen size among all sizes, a name kept under "product", and a total kept apart', () => {
    const variants = ['S', 'M', 'L'].map((label) => ({ id: label, label }));
    expect(find({ groups: [{ items: [{ title: "Men's  Black Joggers", quantity: 1, color: 'Jet Black', selectedVariant: { id: '2', label: 'M' }, variants }] }], itemCount: 1 })?.lines).toMatchObject([
      { title: "Men's Black Joggers", variantLabel: 'Jet Black / M', quantity: 1 },
    ]);
    const cart = { products: { items: [{ prod_id: 1, product: 'Guardian Jersey', size: 'M', quantity: 2, price: 1299 }] }, widgets: { items: [] }, cart_count: { total_count: 2, line_count: 1 } };
    expect(find(cart)).toMatchObject({ complete: true, lines: [{ title: 'Guardian Jersey', variantLabel: 'M', quantity: 2 }] });
  });

  it('reads special prices, nested prices, line totals and slugs', () => {
    const one = (l: object, rest: object = {}) => find({ items: [{ name: 'Joggers', quantity: 1, ...l }], ...rest })?.lines[0];
    expect(one({ price: 1299, spl_price: 1199 })?.priceMinor).toBe(119900);
    expect(one({ price: 1299, spl_price: 0 })?.priceMinor).toBe(129900);
    expect(one({ price: { formatted: { withTax: '₹2,499.00' }, raw: { withTax: 2499 } }, slug: 'p/wide-joggers' })).toMatchObject({ priceMinor: 249900, productUrl: `${S}/p/wide-joggers` });
    const price = { original: '5997', selling: '3297' };
    expect(one({ quantity: 3, price }, { summary: { total: '3297' } })?.priceMinor).toBe(109900);
    expect(one({ quantity: 3, price: 1099 }, { summary: { total: 3297 } })?.priceMinor).toBe(109900);
  });

  it('never mistakes suggestions for the cart, and says when the list may be incomplete', () => {
    const tee = { name: 'Tee', quantity: 1, price: 10 };
    expect(find({ recommendations: [tee, tee], bag: { items: [{ name: 'Shirt', qty: 1 }], totalQuantity: 1 } })?.lines.map((l) => l.title)).toEqual(['Shirt']);
    expect(find({ wishlist: { items: [tee], count: 1 } })).toBeNull();
    expect(find({ items: [tee] })?.complete).toBe(false);
    expect(find({ items: [tee], itemCount: 4 })?.complete).toBe(false);
    expect(find({ cart: { items: [], itemCount: 0 } })).toMatchObject({ lines: [], complete: true });
    expect(find({ status: 'ok', name: 'Shirt' })).toBeNull();
  });

  it('notices an add that did not work', () => {
    expect(isRefusal({ success: false, message: 'Sold out' })).toBe(true);
    expect(isRefusal({ data: { cartLinesAdd: { cart: null, userErrors: [{ message: 'no' }] } } })).toBe(true);
    expect(isRefusal({ success: true, error: false, errors: [] })).toBe(false);
    expect(isRefusal([])).toBe(false);
  });

  const event = (over: Partial<NetworkCartEvent>): NetworkCartEvent => ({ url: `${S}/api/bag/items`, method: 'POST', status: 200, origin: S, pageUrl: PAGE, responseJson: {}, ...over });

  it('takes a partial list for what it names only, and one new line for an add', () => {
    const line = { items: [{ name: 'Shirt', quantity: 1, price: 1990 }] };
    expect(parseCartSyncEvent(event({ responseJson: line }))).toEqual({ kind: 'none' });
    expect(parseNetworkCartEvent(event({ url: `${S}/api/bag/add`, responseJson: line }))).toHaveLength(1);
    expect(parseCartSyncEvent(event({ url: `${S}/api/bag/update`, responseJson: line }))).toMatchObject({ kind: 'snapshot', partial: true });
    expect(parseNetworkCartEvent(event({ responseJson: { success: false, name: 'Shirt', price: 5 } }))).toEqual([]);
  });

  it('reads WooCommerce batches and BigCommerce carts', () => {
    const body = { items_count: 2, items: [{ id: 1, name: 'Shirt', quantity: 2, prices: { price: '199000', currency_code: 'INR', currency_minor_unit: 2 } }] };
    expect(parseCartSyncEvent(event({ url: `${S}/wp-json/wc/store/v1/batch`, responseJson: { responses: [{ status: 200, body }] } }))).toMatchObject({ kind: 'snapshot', platform: 'woocommerce', totalCount: 2 });
    const url = `${S}/api/storefront/carts?include=x`;
    const physicalItems = [{ name: 'Shirt', quantity: 3, salePrice: 1990, url: `${S}/shirt`, options: [{ name: 'Size', value: 'M' }] }];
    expect(parseCartSyncEvent(event({ url, method: 'GET', responseJson: [{ currency: { code: 'INR' }, lineItems: { physicalItems, digitalItems: [] } }] }))).toMatchObject({
      kind: 'snapshot',
      totalCount: 3,
      items: [{ title: 'Shirt', variantLabel: 'M', priceMinor: 199000 }],
    });
    expect(parseCartSyncEvent(event({ url, method: 'GET', responseJson: [] }))).toMatchObject({ kind: 'snapshot', items: [], totalCount: 0 });
  });
});

describe('reading the bag off the page', () => {
  const rows = (html: string, path = '/cart') => {
    document.body.innerHTML = html;
    return readCartRows(document, S + path);
  };
  const brief = (html: string, path?: string) => rows(html, path).map((r) => [r.title, r.variantLabel, r.quantity, r.priceMinor]);

  it('does not take a price for two as the price of one, crossed-out price or not', () => {
    const row = (q: number, now: string, was: string, total: string) =>
      brief(`<div><a href="/p/top"><img alt="Thermal Top" src="/x.jpg"></a><a href="/p/top">Thermal Top</a><button>Qty : ${q}</button><button>Remove</button><span>${now}</span><span class="line-through">${was}</span></div><p>To pay ${total}</p>`)[0]?.[3];
    expect(row(1, '₹1,049', '₹1,099', '₹1,049')).toBe(104900);
    expect(row(2, '₹2,098', '₹2,198', '₹2,098')).toBe(104900);
    // A coupon makes the total say something else: better no price than a wrong one
    expect(row(2, '₹2,098', '₹2,198', '₹1,678')).toBeNull();
  });

  it('reads rows without any telling class names', () => {
    const row = (t: string, size: string, q: number) =>
      `<div class="a1"><div class="b2"><a href="/p/${t}"><img alt="${t}" src="/x.jpg"></a></div><div class="c3"><p><a href="/p/${t}">${t}</a></p>${size && `<p>Size: ${size}</p>`}<p>₹1,990</p>
       <div><button>-</button><span>${q}</span><button>+</button></div></div><button aria-label="Remove item"><svg></svg></button></div>`;
    expect(brief(`<main><h1>Bag</h1>${row('Linen Shirt', 'M', 2)}${row('Linen Shirt', 'L', 1)}${row('Glow Serum', '', 1)}<aside>Subtotal ₹7,960 <button>Checkout</button></aside></main>`)).toEqual([
      ['Linen Shirt', 'M', 2, 199000],
      ['Linen Shirt', 'L', 1, 199000],
      ['Glow Serum', null, 1, 199000],
    ]);
    // A single row must not swallow the whole page
    expect(rows(`<main><h1>Bag</h1><p>Free delivery over ₹5,000</p>${row('Linen Shirt', 'M', 1)}<aside>Subtotal ₹1,990</aside></main>`)[0]).toMatchObject({ title: 'Linen Shirt', text: expect.not.stringContaining('Subtotal') });
  });

  it('reads tables, drop-downs and "Qty: 2" buttons', () => {
    expect(
      brief(`<main><table><tr class="cart_item"><td class="product-remove"><a class="remove" href="/cart/?remove_item=1">×</a></td><td class="product-name"><a href="/product/shirt/">Linen Shirt</a><dl><dt>Size:</dt><dd>M</dd></dl></td>
        <td class="product-price">₹1,990</td><td class="product-quantity"><input type="number" class="qty" name="cart[1][qty]" value="1"></td></tr></table><button name="update_cart">Update cart</button></main>`),
    ).toEqual([['Linen Shirt', 'M', 1, 199000]]);
    expect(brief('<main><ul><li><h3><a href="/p/1">Linen Shirt</a></h3><div>Size L</div><b>₹1,990</b><select><option>1</option><option selected>2</option><option>3</option></select></li></ul></main>')).toEqual([['Linen Shirt', 'L', 2, null]]);
    expect(
      brief('<main><table><tr><td><a href="/p/1"><svg></svg></a></td><td><p data-testid="product-title">Phone Case</p><p>Variant: Default variant</p></td><td><button><svg></svg></button><select><option disabled value="">Select...</option><option value="1" selected>1</option><option value="2">2</option></select></td><td><span>$20.00</span></td></tr></table></main>'),
    ).toEqual([['Phone Case', null, 1, 2000]]);
    expect(brief('<main><div class="x"><a href="/77"><img alt=""></a><div><a href="/77">Men Linen Shirt</a><div><span>Size: 40</span></div><div><span>Qty: 3</span></div><div>₹1,990</div></div></div></main>')).toEqual([['Men Linen Shirt', '40', 3, null]]);
  });

  it('reads bags drawn with pictures only: − 1 + and × without any names', () => {
    const icon = '<svg><path d="M0 6h12"></path></svg>';
    const btn = (t: string) => `<${t} class="p-1">${icon}</${t}>`;
    const row = (name: string, size: string, price: string, t: string) => `<div class="row"><a href="/${name.length}/buy"><img alt="Image of https://cdn.x/a.jpg" src="/x.jpg"></a><div class="col">${name.startsWith('<') ? name : `<p class="up">${name}</p>`}<s>₹ 1,749</s> <span>70%</span> <span>${price}</span>
      <div><span>SIZE : ${size}</span><button><span>Edit Size</span></button></div><div class="py">${btn(t)}<span>1</span>${btn(t)}</div></div>${btn(t)}</div>`;
    for (const t of ['button', 'div']) {
      expect(brief(`<main><h1>BAG ( 2 )</h1><p>Use code EXTRA10 to get 10% off</p>${row('Warm Brown Diamond Shirt', 'S-38', '₹ 524', t)}${row('<h1>Zig-Zag Russet Brown Shirt</h1>', 'S-43', '₹ 699', t)}</main>`)).toEqual([
        ['Warm Brown Diamond Shirt', 'S-38', 1, 52400],
        ['Zig-Zag Russet Brown Shirt', 'S-43', 1, 69900],
      ]);
      const [only] = rows(`<main><h1>BAG ( 1 )</h1>${row('Warm Brown Diamond Shirt', 'S-38', '₹ 524', t)}<div>Order summary <b>₹524</b></div></main>`);
      expect(only).toMatchObject({ title: 'Warm Brown Diamond Shirt', quantity: 1, imageUrl: `${S}/x.jpg` });
    }
    // A photo carousel is not a quantity
    expect(rows(`<main><h1>Bag</h1><p>Your favourites are waiting</p><div>${btn('button')}<span>1 / 4</span>${btn('button')}</div></main>`)).toEqual([]);
  });

  it('is not fooled by bins, trucks, points and lists of sizes', () => {
    expect(
      rows(`<main><div><img src="/truck.svg" width="24" alt="Shop ₹502 more"><p>Shop ₹502 more Unlock 30% OFF</p><span>₹219</span></div><article><div><button aria-label="Open quick view"><img alt="Heat-Code Joggers M" src="/p1.jpg"></button>
        <div><div><button>Heat-Code Joggers M</button><button aria-label="Remove item"><img alt="delete-icon" aria-hidden="true" width="16" src="/delete.svg"></button></div><button><span>Size : M</span></button><button><span>Qty : 1</span></button><span>₹2,499</span></div></div></article></main>`),
    ).toMatchObject([{ title: 'Heat-Code Joggers', variantLabel: 'M', quantity: 1, priceMinor: 249900, imageUrl: `${S}/p1.jpg` }]);
    expect(
      brief('<main><div class="r"><a href="/p/1">Kurta Set</a><b>₹1,599</b><span>Earn ₹15 points</span><ul><li>S</li><li>M</li><li>L</li></ul><button>-</button><span>1</span><button>+</button></div></main>'),
    ).toEqual([['Kurta Set', null, 1, 159900]]);
    // The theme's own hidden bag in <main>, the real one from a plug-in outside it
    expect(brief('<main><div hidden><a href="/p/1">Old</a><input name="quantity" value="1"></div></main><div id="app"><div class="r"><a href="/p/2">Polo</a><b>₹999</b><button>-</button><span>2</span><button>+</button></div></div>').map((r) => r[0])).toEqual(['Polo']);
  });

  it('does not take a list of all sizes for the chosen one', () => {
    document.head.innerHTML = '';
    document.body.innerHTML = '<script type="application/ld+json">{"@type":"Product","name":"Coat","color":"Black, Khaki","size":"XL, S, M","offers":{"price":5999,"priceCurrency":"INR"}}</script>';
    expect(extractFromJsonLd(document, PAGE).candidate?.variantLabel ?? null).toBeNull();
  });

  it('tells a unit price from a line total by the total of the bag', () => {
    const row = (id: number, q: number, price: string) => `<div class="r"><a href="/p/${id}">Linen Shirt ${id}</a><b>${price}</b><button>-</button><span>${q}</span><button>+</button></div>`;
    const prices = (total: string) => brief(`<main>${row(1, 2, '₹1,000')}${row(2, 1, '₹500')}<aside>Total ${total}</aside></main>`).map((r) => r[3]);
    expect(prices('₹2,500')).toEqual([100000, 50000]);
    expect(prices('₹1,500')).toEqual([50000, 50000]);
    expect(prices('₹999')).toEqual([null, 50000]);
  });

  it('reads cards that stack brand, name and delivery note, and a bin in place of "−"', () => {
    expect(
      brief('<main><div class="x"><a href="/p/1"><span>Bewakoof Air® 1.0</span><span>Men\'s Black Joggers</span><span>Ships in 1-2 days</span></a><button>Size : M</button><button>Qty : 2</button><b>₹1,099</b><button aria-label="Remove Product">×</button></div></main>'),
    ).toEqual([["Men's Black Joggers", 'M', 2, null]]);
    expect(
      brief('<main><div class="x"><a href="/p/1?Color=Navy&amp;Size=M"><span>LOV Navy…</span><span>LOV Navy Dress</span></a><div><button aria-label="Remove item"></button><span>1</span><button aria-label="Increase quantity"></button></div><button aria-label="Remove"></button><p>₹1,999</p></div></main>'),
    ).toEqual([['LOV Navy Dress', 'Navy / M', 1, 199900]]);
    expect(
      brief('<main><div class="x"><a href="/p/9"><img></a><div><span data-test-id="cart-product-brand">KIPRUN</span><span>|</span><span data-test-id="cart-product-name">Running T-shirt</span></div><div><span>Size</span> <button><span>M</span></button></div><div><span>Qty</span><div><button data-test-id="qty-decrease-button"></button><span>3</span><button data-test-id="qty-increase-button"></button></div></div><b>₹499</b></div></main>'),
    ).toEqual([['Running T-shirt', 'M', 3, null]]);
  });

  it('leaves out the saved list, suggestions, promo codes and the quantity still being typed', () => {
    const saved = '<div class="sc-list-item" data-quantity="1"><a href="/dp/1">Old Jacket</a><input type="submit" value="Delete"><input type="submit" value="Move to cart"></div>';
    const upsell = '<div class="card"><a href="/p/9">Socks</a><input type="number" name="quantity" value="1"><button>Add to bag</button></div>';
    expect(rows(`<main>${saved}${upsell}<form><input name="coupon"><button>Remove coupon</button></form></main>`)).toEqual([]);
    document.body.innerHTML = '<main><form><div><a href="/p/1">Linen Shirt</a><input name="updates[]" value="1"></div><button>Update cart</button></form></main>';
    document.querySelector('input')!.value = '7';
    expect(readCartRows(document, `${S}/cart`)[0]?.quantity).toBe(1);
  });

  it('finds a slide-out bag on other pages, but not the page itself', () => {
    const row = '<div class="cart-item"><a href="/p/1">Linen Shirt</a><span>₹1,990</span><input name="quantity" value="2"><button>Remove</button></div>';
    expect(rows(`<main><h1>Glow Serum</h1></main><div class="cart-drawer">${row}</div>`, '/p/2')).toHaveLength(1);
    expect(rows(`<main>${row.replace('cart-item', 'thing')}</main>`, '/p/2')).toHaveLength(0);
  });

  it('works out what changed between two looks', () => {
    const at = (t: string, v: string | null, q: number | null) => ({ title: t, variantLabel: v, quantity: q, productUrl: null, priceMinor: null, currency: null, imageUrl: null, text: '' });
    const before = [at('Shirt', 'M', 1), at('Shirt', 'L', 1), at('Serum', null, 2)];
    expect(compareCartRows(before, [at('Shirt', 'M', 3), at('Serum', null, 2)])).toMatchObject({ removed: [{ variantLabel: 'L' }], changed: [{ variantLabel: 'M', quantity: 3 }] });
    expect(compareCartRows(before, [...before].reverse())).toEqual({ removed: [], changed: [] });
    expect(compareCartRows(before, before.map((r) => ({ ...r, quantity: null })))).toEqual({ removed: [], changed: [] });
    expect(cartRowsToLines([at('Shirt', 'M', null), at('Shirt', 'L', 2)], S)).toHaveLength(1);
  });

  it('knows cart pages and empty carts in several languages', () => {
    for (const path of ['/cart', '/in/en/shop/cart', '/en_in/bag/', '/checkout/cart/', '/cart.php', '/gp/cart/view.html', '/shopping-bag', '/warenkorb', '/fr/panier', '/on/demandware.store/Sites-x/en/Cart-Show', '/default/checkout/cart/', '/en/main/cart']) {
      expect(isCartPagePath(path), path).toBe(true);
    }
    for (const path of ['/products/cart-bag', '/collections/bag/tote', '/cart/add', '/bags', '/checkout', '/products/cart', '/en/collections/basket', '/women/bag']) expect(isCartPagePath(path), path).toBe(false);
    for (const text of ['Your bag is empty', 'Your Amazon Cart is empty', 'You have no items in your shopping cart.', 'Dein Warenkorb ist leer', 'Votre panier est vide', 'You don’t have anything in your cart. Let’s change that', "Looks like you haven't added anything yet, let's get you started!", 'カートに商品がありません']) {
      expect(saysCartIsEmpty(text), text).toBe(true);
    }
    expect(saysCartIsEmpty('Free gift with your bag. Shelves never empty!')).toBe(false);
  });
});

describe('recognising "Add to bag"', () => {
  const button = (label: string, attrs = '') => {
    document.body.innerHTML = `<div>₹999 <button ${attrs}>${label}</button></div>`;
    return document.querySelector('button')!;
  };
  const kindOf = (label: string) => {
    const el = button(label);
    let kind: string | null = null;
    document.addEventListener('click', (e) => (kind = findAddButton(e)?.kind ?? null), { once: true });
    el.click();
    return kind;
  };

  it.each(['Add to Bag', 'ADD TO CART · ₹1,299', 'Add 2 items to cart', 'Move to bag', 'In den Warenkorb', 'Ajouter au panier', 'Añadir al carrito', 'Adicionar à sacola', 'カートに入れる', '加入购物车', 'कार्ट में जोड़ें', 'أضف إلى السلة', 'Добавить в корзину', '장바구니 담기'])(
    '%s',
    (label) => expect(isAddToCartButton(button(label))).toBe(true),
  );

  it('waits for proof with vague labels, and ignores the rest', () => {
    expect(['ADD', '+ Add', 'Buy now', 'Quick add'].map(kindOf)).toEqual(['maybe', 'maybe', 'maybe', 'maybe']);
    expect(['Add to wishlist', 'Add address', 'Added', 'Buy now, pay later', 'View bag'].map(kindOf)).toEqual([null, null, null, null, null]);
  });

  it('reads the signs that it worked, or that a size is missing', () => {
    expect(['Added', '✓ Added to bag', 'Go to bag', 'VIEW CART'].every(saysAdded)).toBe(true);
    expect(['Add to bag', 'Go to shop'].some(saysAdded)).toBe(false);
    document.body.innerHTML = '<div class="toast">1 item added to your bag</div><p class="error">Please select a size</p>';
    expect(readNotices(document)).toEqual({ added: 1, chooseFirst: 1 });
    document.body.innerHTML = '<div role="dialog"><button>XL</button><button>UK 7</button><button>Close</button></div>';
    expect(Array.from(document.querySelectorAll('button'), readOptionLabel)).toEqual(['XL', 'UK 7', null]);
    document.body.innerHTML = '<div><div><span>M</span></div><div><span>3</span></div></div>';
    expect(Array.from(document.querySelectorAll('span'), readOptionLabel)).toEqual(['M', null]);
  });

  it('reads counters without telling names, and knows when a size is still to be chosen', () => {
    const count = (html: string) => {
      document.body.innerHTML = `<header>${html}</header>`;
      return readCartBadgeCount(document);
    };
    expect(count('<button><span>0 items in cart, view bag</span></button>')).toBe(0);
    expect(count('<button>Cart (3)</button>')).toBe(3);
    expect(count('<a href="/x">Bag</a><a href="/y">Top 10 bags</a>')).toBeNull();
    document.body.innerHTML = '<main><button>S</button><button>M</button><button>Add to bag</button></main>';
    expect(hasOpenChoice(document)).toBe(true);
    document.body.innerHTML = '<main><button aria-pressed="true">S</button><button>M</button><button>Add to bag</button></main>';
    expect(hasOpenChoice(document)).toBe(false);
    document.body.innerHTML = '<main><select name="size"><option value="">Choose a size</option><option value="m">M</option></select></main>';
    expect(hasOpenChoice(document)).toBe(true);
    document.body.innerHTML = '<main><button>Add to bag</button></main>';
    expect(hasOpenChoice(document)).toBe(false);
  });

  it('finds the price even when nothing on the page is called one', () => {
    const price = (html: string) => {
      document.head.innerHTML = '';
      document.body.innerHTML = html;
      const { priceMinor, currency } = extractFromDom(document, PAGE, document.querySelector('button'));
      return [priceMinor, currency];
    };
    expect(price('<div><h1>Cap</h1><span><span data-testid="product-price">$20.00</span></span><button>Add to bag</button></div>')).toEqual([2000, 'USD']);
    expect(price('<div><h1>Cap</h1><p>Free delivery over ₹999</p><div><s>₹2,990</s> <span>₹1,990</span></div><button>Add to bag</button></div>')).toEqual([199000, 'INR']);
    expect(price('<div><h1>Cap</h1><p>Only 3 left</p><button>Add to bag</button></div>')[0]).toBeNull();
  });

  it('reads sizes from drop-downs and nested radios, and the right quantity field', () => {
    document.body.innerHTML = '<select name="attribute_pa_size"><option value="">Choose an option</option><option value="m" selected>Medium</option></select><select name="sort"><option value="x" selected>Newest</option></select>';
    expect(extractSelectedVariant(document)).toBe('Medium');
    document.body.innerHTML = '<label><input type="radio" name="s" checked>34</label><label><input type="radio" name="s">36</label>';
    expect(extractSelectedVariant(document)).toBe('34');
    document.body.innerHTML = '<div class="cart-drawer"><input name="quantity" value="9"></div><h1>Linen Shirt</h1><form><select name="qty"><option>1</option><option selected>3</option></select><button>Add to bag</button></form>';
    expect(extractFromDom(document, PAGE, document.querySelector('button')).quantity).toBe(3);
  });
});

describe('knowing what is sold', () => {
  const signals = (title: string, pathname: string) => ({
    origin: S, pathname, title, textSample: '', hasProductSchema: false, hasOpenGraphProduct: false, hasCartAffordance: true, hasCurrencySymbol: true, platformHints: {},
  });

  it('recognises a clothing page by any product OneBag can sort', () => {
    expect(scoreLifestyleStore(signals("Buy Men's Black Joggers Online", '/p/mens-black-solid-jogger')).tier).not.toBe('silent');
    expect(scoreLifestyleStore({ ...signals('Your bag', '/cart'), hasCartAffordance: false, productNames: 'Classic Joggers' }).tier).not.toBe('silent');
    expect(scoreLifestyleStore(signals('Power drill 500W', '/p/power-drill')).tier).toBe('silent');
  });

  it('takes the product name out of a page title written for search engines', () => {
    expect(plainProductTitle("Buy Men's Black Joggers Online at Bewakoof")).toBe("Men's Black Joggers");
    expect(plainProductTitle('Buy LOV Navy A-Line Dress from Westside')).toBe('LOV Navy A-Line Dress');
    expect(plainProductTitle('Buy Tibetan Tales: Guardian Men Oversized Jerseys Online', 'Tibetan Tales: Guardian')).toBe('Tibetan Tales: Guardian');
    expect(plainProductTitle('Shop Coat in Wool')).toBe('Shop Coat in Wool');
    expect(plainProductTitle('Linen Shirt', 'Sale')).toBe('Linen Shirt');
  });
});

describe('answers that overtake each other', () => {
  const T = 1_700_000_000_000;
  const item = (quantity = 1): ExtractedProductCandidate => ({
    origin: S, productUrl: `${S}/products/shirt`, title: 'Linen Shirt', variantLabel: 'M', priceMinor: 199000, currency: 'INR', quantity, quantityIsTotal: true, sku: null, source: 'network', confidence: 0.96,
  });
  const quantities = async () => (await db.items.toArray()).filter((i) => !i.deletedAt).map((i) => i.quantity);
  // Every test gets its own stretch of time: the order of answers is remembered per store
  let t = T;
  beforeEach(async () => {
    await Promise.all([db.items.clear(), db.stores.clear(), db.settings.clear()]);
    t += 100_000;
  });

  it('keeps an add when the cart was looked at before the slow store had handled it', async () => {
    await reconcileStoreCartSnapshot(S, [], 0, { read: true, sentAt: t + 300, answeredAt: t + 500 });
    await upsertCapturedProduct({ candidate: item(), inStoreCart: true, sentAt: t, answeredAt: t + 900 });
    expect(await quantities()).toEqual([1]);
    // The same look, arriving after the add instead of before it
    await reconcileStoreCartSnapshot(S, [], 0, { read: true, sentAt: t + 600, answeredAt: t + 950 });
    expect(await quantities()).toEqual([1]);
    await reconcileStoreCartSnapshot(S, [], 0, { read: true, sentAt: t + 1500, answeredAt: t + 1700 });
    expect(await quantities()).toEqual([]);
  });

  it('still lets a later change win over an earlier add that answered late', async () => {
    await reconcileStoreCartSnapshot(S, [], 0, { sentAt: t + 600, answeredAt: t + 700 });
    await upsertCapturedProduct({ candidate: item(), inStoreCart: true, sentAt: t, answeredAt: t + 900 });
    expect(await quantities()).toEqual([]);
  });

  it('does not let a look from before a change undo that change', async () => {
    await upsertCapturedProduct({ candidate: item(), inStoreCart: true, sentAt: t, answeredAt: t + 100 });
    await updateStoreCartItemQty(S, { title: 'Linen Shirt', variantLabel: 'M' }, 4, t + 1000, t + 2000);
    await reconcileStoreCartSnapshot(S, [item(1)], 1, { read: true, sentAt: t + 1500, answeredAt: t + 2100 });
    expect(await quantities()).toEqual([4]);
  });
});

describe('picking up what the store has and OneBag missed', () => {
  const line = (over: Partial<ExtractedProductCandidate> = {}): ExtractedProductCandidate => ({
    origin: S, productUrl: `${S}/products/shirt`, title: 'Linen Shirt', variantLabel: 'M', priceMinor: 199000, currency: 'INR', quantity: 1, sku: null, source: 'network', confidence: 0.95, ...over,
  });
  const serum = line({ title: 'Glow Serum', productUrl: `${S}/products/serum`, variantLabel: null, priceMinor: 59900 });
  const sync = (items: ExtractedProductCandidate[], over: Parameters<typeof reconcileStoreCartSnapshot>[3] = {}) =>
    reconcileStoreCartSnapshot(S, items, over.partial ? undefined : items.reduce((n, i) => n + (i.quantity ?? 1), 0), { addMissing: true, ...over });
  const live = async (): Promise<CartItemRecord[]> => (await db.items.toArray()).filter((i) => !i.deletedAt && i.status === 'in_bag');
  const bag = async () => (await live()).flatMap((i) => (i.variants ?? [{ label: '-', quantity: i.quantity }]).map((v) => `${i.title} ${v.label} x${v.quantity}`)).sort();

  beforeEach(async () => {
    await Promise.all([db.items.clear(), db.stores.clear(), db.settings.clear()]);
    await sync([]);
  });

  it('adds missing lines once, with what the product page knew', async () => {
    const details = line({ title: 'Linen Shirt', brand: 'Acme', description: '100% linen', source: 'json-ld' });
    const res = await sync([line({ quantity: 2 }), serum], { details });
    expect(res).toMatchObject({ addedItems: 2, summary: 'Added 2 items from your Example bag' });
    expect((await live()).find((i) => i.title === 'Linen Shirt')).toMatchObject({ brand: 'Acme', inStoreCart: true, priceMinor: 199000 });
    expect((await sync([line({ quantity: 2 }), serum])).changedCount).toBe(0);
    expect(await bag()).toEqual(['Glow Serum - x1', 'Linen Shirt M x2']);
  });

  it('leaves out memberships, and learns the link and photo from the page', async () => {
    await sync([line({ productUrl: '', imageUrl: null }), line({ title: 'Store Membership', variantLabel: null, productUrl: '' })]);
    expect(await bag()).toEqual(['Linen Shirt M x1']);
    await sync([line({ imageUrl: `${S}/a.jpg`, source: 'dom', confidence: 0.6 })], { partial: true, addMissing: false });
    expect((await live())[0]).toMatchObject({ productUrl: `${S}/products/shirt`, imageUrl: `${S}/a.jpg` });
  });

  it('counts what is missing without changing anything', async () => {
    await sync([serum]);
    const before = JSON.stringify([await db.items.toArray(), await db.stores.toArray()]);
    expect(await countMissingFromBag(S, [line({ quantity: 2 }), serum])).toBe(2);
    expect(await countMissingFromBag(S, [serum])).toBe(0);
    expect(JSON.stringify([await db.items.toArray(), await db.stores.toArray()])).toBe(before);
    expect((await sync([line({ quantity: 2 }), serum])).addedUnits).toBe(2);
  });

  it('brings back something taken out earlier when asked, or when the shopper raises its quantity', async () => {
    await sync([line(), serum]);
    await softDeleteItems((await live()).map((i) => i.id));
    await sync([line(), serum]);
    expect(await bag()).toEqual([]);
    expect(await countMissingFromBag(S, [line(), serum])).toBe(0);
    expect(await countMissingFromBag(S, [line(), serum], true)).toBe(2);
    await sync([line({ quantity: 2 }), serum]);
    expect(await bag()).toEqual(['Linen Shirt M x2']);
    await sync([serum], { partial: true, evenDismissed: true });
    expect(await bag()).toEqual(['Glow Serum - x1', 'Linen Shirt M x2']);
  });

  it('says when a quantity change was about something it has not got', async () => {
    expect((await updateStoreCartItemQty(S, { title: 'Linen Shirt', variantLabel: 'M' }, 3)).known).toBe(false);
    await sync([line()]);
    expect((await updateStoreCartItemQty(S, { title: 'Linen Shirt', variantLabel: 'M' }, 1)).known).toBe(true);
  });

  it('only adds when asked to, and never for a paused store', async () => {
    await sync([line()], { addMissing: false });
    expect(await bag()).toEqual([]);
    await db.stores.put({ origin: S, displayName: 'S', logoDataUrl: null, monogramColor: '#000', platform: 'custom', syncMode: 'capture-only', cartUrl: null, ignored: true, updatedAt: 1 });
    await sync([line()]);
    expect(await bag()).toEqual([]);
  });

  it('respects what was taken out of OneBag until it leaves the store cart', async () => {
    await sync([line(), line({ variantLabel: 'L' }), serum]);
    const [shirt, glow] = ['Linen Shirt', 'Glow Serum'].map((t) => live().then((l) => l.find((i) => i.title === t)!));
    await updateItemVariantQty((await shirt!).id, 'L', 0);
    await softDeleteItems([(await glow!).id]);
    await sync([line(), line({ variantLabel: 'L' }), serum]);
    expect(await bag()).toEqual(['Linen Shirt M x1']);
    // Gone from the store too, then added again: that is a new decision
    await sync([line()]);
    await sync([line(), serum]);
    expect(await bag()).toEqual(['Glow Serum - x1', 'Linen Shirt M x1']);
  });

  it('does not bring back what was undone, saved for later or bought', async () => {
    const first = await sync([line()]);
    await restoreItemRecords(first.restoreRecords, first.createdIds);
    await sync([line()]);
    expect(await bag()).toEqual([]);

    const cap = await upsertCapturedProduct({ candidate: serum, inStoreCart: true });
    await undoCapturedItem(cap.item!.id, cap.undo);
    await sync([line(), serum]);
    expect(await bag()).toEqual([]);

    await upsertCapturedProduct({ candidate: serum, inStoreCart: true });
    expect(await bag()).toEqual(['Glow Serum - x1']);
    await setItemsStatus((await live()).map((i) => i.id), 'saved');
    await sync([serum]);
    expect(await bag()).toEqual([]);

    await upsertCapturedProduct({ candidate: line({ variantLabel: 'XL' }), inStoreCart: true });
    await markStorePurchasedOnThankYou(S, null);
    await sync([line({ variantLabel: 'XL' })]);
    expect(await bag()).toEqual([]);
  });

  it('undoes a size that was added to an existing card', async () => {
    await sync([line()]);
    const res = await sync([line(), line({ variantLabel: 'L' })]);
    expect(await bag()).toEqual(['Linen Shirt L x1', 'Linen Shirt M x1']);
    await restoreItemRecords(res.restoreRecords, res.createdIds);
    await sync([line(), line({ variantLabel: 'L' })]);
    expect(await bag()).toEqual(['Linen Shirt M x1']);
  });

  it('never removes anything because of a list that may be incomplete', async () => {
    await sync([line(), serum]);
    await sync([line({ quantity: 4 })], { partial: true });
    expect(await bag()).toEqual(['Glow Serum - x1', 'Linen Shirt M x4']);
  });

  it('keeps the known price when a cart row or unknown store quotes another', async () => {
    await sync([line({ quantity: 2 })]);
    await sync([line({ quantity: 3, priceMinor: 597000, source: 'dom', confidence: 0.6 })], { partial: true });
    expect((await live())[0]).toMatchObject({ quantity: 3, priceMinor: 199000 });
  });

  it('matches rows that name things a little differently', async () => {
    await upsertCapturedProduct({ candidate: line({ brand: 'Acme', variantLabel: 'Black · M', productUrl: `${S}/shirt/acme/1234567/buy` }), inStoreCart: true });
    await sync([line({ title: 'Acme Linen Shirt', variantLabel: 'M', quantity: 2, productUrl: `${S}/1234567`, source: 'dom', confidence: 0.6 })], { partial: true });
    expect(await bag()).toEqual(['Linen Shirt Black · M x2']);
    await upsertCapturedProduct({ candidate: line({ brand: 'Acme', variantLabel: 'Black · L', productUrl: `${S}/shirt/acme/1234567/buy` }), inStoreCart: true });
    // The row doesn't label its size, but only one of the two is written in it
    await updateStoreCartItemQty(S, { title: 'Linen Shirt', text: 'Linen Shirt Black L ₹1,990' }, 5);
    expect(await bag()).toEqual(['Linen Shirt Black · L x5', 'Linen Shirt Black · M x2']);
    expect((await removeFromStoreCart(S, { title: 'Linen Shirt', text: 'Linen Shirt ₹1,990' })).changedCount).toBe(0);
  });

  it('finds an item whose name is only part of what the row says, but never a longer-named sibling', async () => {
    await upsertCapturedProduct({ candidate: line({ title: 'Classic Hoodie', variantLabel: null, productUrl: `${S}/p/hoodie` }), inStoreCart: true });
    await upsertCapturedProduct({ candidate: line({ title: 'Classic Hoodie Zip', variantLabel: null, productUrl: `${S}/p/hoodie-zip` }), inStoreCart: true });
    await updateStoreCartItemQty(S, { title: 'Acme Studio', text: 'Acme Studio Classic Hoodie Zip Ships soon Qty 3' }, 3);
    expect(await bag()).toEqual(['Classic Hoodie - x1', 'Classic Hoodie Zip - x3']);
    await sync([line({ title: 'Acme Studio', rowText: 'Acme Studio Classic Hoodie Zip ₹1,990', variantLabel: null, productUrl: '', quantity: 5, source: 'dom', confidence: 0.6 })], { partial: true });
    expect(await bag()).toEqual(['Classic Hoodie - x1', 'Classic Hoodie Zip - x5']);
  });

  it('follows the only size in the cart even when it is called something else, but not one saved by hand', async () => {
    const row = { title: 'Linen Shirt', variantLabel: 'M', text: 'Linen Shirt M', onlyRow: true };
    await upsertCapturedProduct({ candidate: line({ variantLabel: 'Navy' }), inStoreCart: true });
    await updateStoreCartItemQty(S, row, 2);
    expect(await bag()).toEqual(['Linen Shirt Navy x2']);
    await db.items.clear();
    await upsertCapturedProduct({ candidate: line({ variantLabel: 'L' }), inStoreCart: false });
    await updateStoreCartItemQty(S, row, 2);
    expect(await bag()).toEqual(['Linen Shirt L x1']);
  });

  it('does not double a line whose size the page and the cart call differently', async () => {
    await upsertCapturedProduct({ candidate: line({ variantLabel: 'Rose' }), inStoreCart: true });
    await sync([line({ variantLabel: '01 Petal', source: 'dom', confidence: 0.6 })], { partial: true });
    expect(await bag()).toEqual(['Linen Shirt Rose x1']);
  });
});
