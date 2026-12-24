import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildStoreReport, describeBrowser, daysToReturn, extractFromHtml, findPriceSpots, isReturnDue, readPriceSpots, readReturnDays, returnDeadline, setLanguage, t, type CartItemRecord, type ExtractedProductCandidate } from '@onebag/core';
import { HINDI } from '../../packages/core/src/i18n/hi.ts';
import { db, noteBagPrices, markStorePurchasedOnThankYou, setItemsStatus, setReturnBy, takeReturnReminders, upsertCapturedProduct, usualSize } from '../../apps/extension/src/db.ts';
import { checkOne, isSameProduct, pickForCheck } from '../../apps/extension/src/priceWatch.ts';

const S = 'https://shop.example';
const DAY = 86_400_000;
const add = async (title: string, size: string, over: Partial<ExtractedProductCandidate> = {}, returnDays?: number) => {
  const slug = title.toLowerCase().replace(/ /g, '-');
  const { item } = await upsertCapturedProduct({
    candidate: { origin: S, productUrl: `${S}/products/${slug}`, title, variantLabel: size, priceMinor: 100000, currency: 'INR', quantity: 1, source: 'network', confidence: 0.95, ...over },
    inStoreCart: true,
    returnDays,
  });
  return item!;
};

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.stores.clear(), db.settings.clear()]);
});

describe('return reminders', () => {
  it('reads how long a store takes things back', () => {
    expect(['Free returns within 14 days', '7 day easy returns', '30-day return & exchange', 'Items can be returned up to 10 days after delivery', '15 days free exchange'].map(readReturnDays)).toEqual([14, 7, 30, 10, 15]);
    expect(['Ships in 3 days', 'No returns', 'Sale ends in 2 days. Shop now', 'Returns accepted'].map(readReturnDays)).toEqual([null, null, null, null]);
  });

  it('never sets a reminder by itself, and mentions one that was set only once', async () => {
    const shirt = await add('Linen Shirt', 'M', {}, 7);
    await markStorePurchasedOnThankYou(S, null);
    expect((await db.stores.get(S))?.returnDays).toBe(7);
    expect(daysToReturn((await db.items.get(shirt.id))!)).toBeNull();
    expect(await takeReturnReminders(Date.now() + 5 * DAY)).toEqual([]);
    await setReturnBy(shirt.id, returnDeadline(Date.now(), 7));
    const bought = (await db.items.get(shirt.id))!;
    expect(daysToReturn(bought)).toBe(7);
    expect(isReturnDue(bought)).toBe(false);
    expect(await takeReturnReminders()).toEqual([]);
    const later = Date.now() + 5 * DAY;
    expect(isReturnDue(bought, later)).toBe(true);
    expect((await takeReturnReminders(later)).map((i) => i.id)).toEqual([shirt.id]);
    expect(await takeReturnReminders(later)).toEqual([]);
    expect(isReturnDue(bought, Date.now() + 9 * DAY)).toBe(false);
  });

  it('can be removed again', async () => {
    const shirt = await add('Linen Shirt', 'M');
    await setItemsStatus([shirt.id], 'purchased');
    expect(daysToReturn((await db.items.get(shirt.id))!)).toBeNull();
    await setReturnBy(shirt.id, Date.now() + DAY);
    expect(await takeReturnReminders()).toHaveLength(1);
    await setReturnBy(shirt.id, null);
    expect(await takeReturnReminders()).toEqual([]);
  });
});

describe('usual size', () => {
  it('needs a clear favourite at that store, for that kind of thing', async () => {
    await add('Linen Shirt', 'M');
    expect(await usualSize(S, 'clothes')).toBeNull();
    await add('Cotton Shirt', 'Black / M');
    expect(await usualSize(S, 'clothes')).toBe('M');
    expect(await usualSize(S, 'footwear')).toBeNull();
    expect(await usualSize('https://other.example', 'clothes')).toBeNull();
    await add('Denim Shirt', 'L');
    await add('Polo Shirt', 'L');
    expect(await usualSize(S, 'clothes')).toBeNull();
  });
});

describe('price watch', () => {
  const item = (id: string, over: Partial<CartItemRecord> = {}) =>
    ({ id, origin: `https://${id}.example`, productUrl: `https://${id}.example/products/a`, status: 'in_bag', priceMinor: 100, createdAt: 0, deletedAt: null, ...over }) as CartItemRecord;

  it('looks at a few products, one per store, never too soon or where it is unwelcome', () => {
    const now = 100 * DAY;
    const items = [
      item('a', { priceCheckedAt: now - 3 * DAY }), item('a2', { origin: 'https://a.example', priceCheckedAt: now - 2 * DAY }), item('b'), item('c', { priceCheckedAt: now - DAY / 2 }), item('d', { status: 'purchased' }),
      item('e', { createdAt: now }), item('f'), item('g', { productUrl: 'https://g.example/' }), item('h', { isSample: true }), item('i', { priceCheckedAt: 1 }),
    ];
    expect(pickForCheck(items, new Set(['https://f.example']), now).map((i) => i.id)).toEqual(['b', 'i', 'a']);
  });

  it('knows when a page shows something else', () => {
    expect(isSameProduct('Acme Linen Shirt White', 'Linen Shirt')).toBe(true);
    expect(isSameProduct('New arrivals', 'Linen Shirt')).toBe(false);
    expect(isSameProduct('Wool Shirt', 'Linen Shirt Relaxed Fit')).toBe(false);
  });

  it('learns where a store without price data shows its price, and reads the same places later', () => {
    const page = (now: number, extra = '') =>
      `<script>self.push([1,"{\\"name\\":\\"Men\\u0027s  Black Joggers\\",\\"mrp\\":1999,\\"price\\":${now},\\"member_price\\":759,\\"bestPrice\\":{\\"sellingPrice\\":${now},\\"withCoupon\\":621}}"])</script>${extra}`;
    const title = "Men's Black Joggers";
    const spots = findPriceSpots(page(1099), title, 109900, 'INR');
    expect(spots).toEqual(['0/price/0', '0/sellingPrice/0']);
    expect(readPriceSpots(page(899), title, spots, 'INR', 109900)).toBe(89900);
    expect(readPriceSpots(page(1099), title, spots, 'INR', 109900)).toBe(109900);
    // Changed beyond recognition, or not agreeing: say nothing
    expect(readPriceSpots('<p>Sold out</p>', title, spots, 'INR', 109900)).toBeNull();
    expect(readPriceSpots(page(899).replace('sellingPrice\\":899', 'sellingPrice\\":500'), title, spots, 'INR', 109900)).toBeNull();
    // List price and price were one number until the sale
    const sale = (now: number) => `{"name":"Linen Shirt","listPrice":{"withTax":2499},"price":{"withTax":${now}},"worth":{"withTax":2499},"pay":${now}}`;
    expect(readPriceSpots(sale(1999), 'Linen Shirt', findPriceSpots(sale(2499), 'Linen Shirt', 249900, 'INR'), 'INR', 249900)).toBe(199900);
    // A price nobody can find is not guessed
    expect(findPriceSpots(page(1099), title, 88800, 'INR')).toEqual([]);
    expect(findPriceSpots('{"name":"Linen Shirt","price":249900}', 'Linen Shirt', 249900, 'INR')).toEqual(['0/price/0/c']);
  });

  it('tells about a drop at such a store from the second look on', async () => {
    const shirt = await add('Linen Shirt', 'M');
    let price = 1000;
    const original = globalThis.fetch;
    globalThis.fetch = (async () => new Response(`<script>{"name":"Linen Shirt","mrp":2000,"price":${price}}</script>`, { headers: { 'content-type': 'text/html' } })) as typeof fetch;
    try {
      const look = async () => checkOne((await db.items.get(shirt.id))!);
      expect(await look()).toBeNull();
      expect(await look()).toBeNull();
      price = 800;
      expect(await look()).toMatchObject({ title: 'Linen Shirt', dropMinor: 20000 });
      expect((await db.items.get(shirt.id))!.priceMinor).toBe(80000);
      expect(await look()).toBeNull();
    } finally {
      globalThis.fetch = original;
    }
  });

  it('reads the price from page source', () => {
    const html = (data: object) => `<html><head><script type="application/ld+json" id=x>${JSON.stringify(data)}</script></head>`;
    expect(extractFromHtml(html({ '@type': 'Product', name: 'Shirt', offers: { price: 899, priceCurrency: 'INR' } }), `${S}/p/1`)).toMatchObject({ title: 'Shirt', priceMinor: 89900, currency: 'INR' });
    expect(extractFromHtml('<p>₹899</p>', `${S}/p/1`)).toBeNull();
  });
});

describe('the price in a slide-out bag', () => {
  const row = (title: string, priceMinor: number, currency = 'INR') => ({ target: { title, variantLabel: 'M', onlyRow: true }, priceMinor, currency });

  it('replaces the page price of something just added, without calling it a price drop', async () => {
    const top = await add('Thermal Top', 'M', { priceMinor: 109900 });
    await noteBagPrices(S, [row('Thermal Top', 104900)]);
    expect(await db.items.get(top.id)).toMatchObject({ priceMinor: 104900, addedPriceMinor: 104900, quantity: 1 });
  });

  it('counts as a drop for something added earlier, and ignores what cannot be right', async () => {
    const top = await add('Thermal Top', 'M', { priceMinor: 109900 });
    await db.items.update(top.id, { createdAt: Date.now() - DAY });
    await noteBagPrices(S, [row('Thermal Top', 104900, 'USD'), row('Thermal Top', 100), row('Something Else', 50000)]);
    expect((await db.items.get(top.id))!.priceMinor).toBe(109900);
    await noteBagPrices(S, [row('Thermal Top', 104900)]);
    expect(await db.items.get(top.id)).toMatchObject({ priceMinor: 104900, addedPriceMinor: 109900 });
  });
});

describe('store reports', () => {
  const page = { kind: 'bag', recognised: true, platform: 'custom', rows: 2, rowsWithQuantity: 1, rowsWithPrice: 2, heard: null, counter: 3, found: { name: false, price: false, size: false } } as const;
  const make = (url: string, over: Partial<Parameters<typeof buildStoreReport>[0]> = {}) =>
    buildStoreReport({ url, problem: 'add', comment: '', page, unitsInOneBag: 0, version: '0.1.0', browser: 'Chrome 159 on Windows', ...over });

  it('says what is needed to fix it', () => {
    const text = make(`${S}/cart?token=abc#x`, { comment: ' shirt missing ' });
    expect(text).toContain(`Store: ${S}/cart\n`);
    expect(text).toContain('2 rows, 1 with quantity');
    expect(text).toContain('Comment: shirt missing');
    expect(text).not.toContain('abc');
  });

  it('leaves out addresses that could be personal', () => {
    for (const path of ['/account/orders/99812', '/checkout/order-received/123?key=wc_1', '/reset/me@mail.example']) {
      expect(make(S + path, { page: { ...page, kind: 'other' } })).toContain(`Store: ${S}\n`);
      expect(make(S + path, { page: null })).toContain(`Store: ${S}\n`);
    }
  });

  it('names the browser without its full signature', () => {
    const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
    expect(describeBrowser(chrome)).toBe('Chrome 159 on Windows');
    expect(describeBrowser(`${chrome} Edg/158.0.1.2`)).toBe('Edge 158 on Windows');
    expect(describeBrowser('Mozilla/5.0 (Android 15; Mobile; rv:150.0) Gecko/150.0 Firefox/150.0')).toBe('Firefox 150 on Android');
  });
});

describe('languages', () => {
  it('follows the setting, then the browser, and falls back to English', () => {
    expect(setLanguage('auto', 'hi-IN')).toBe('hi');
    expect(t('{n} item|{n} items', { n: 2 })).toBe('2 चीज़ें');
    expect(t('Not in the list')).toBe('Not in the list');
    expect(setLanguage('en', 'hi-IN')).toBe('en');
    expect(t('{n} item|{n} items', { n: 1 })).toBe('1 item');
    expect(setLanguage('auto', 'en-US')).toBe('en');
  });

  it('has the same blanks to fill in as the English', () => {
    const blanks = (s: string) => s.split('|').map((p) => Array.from(p.matchAll(/\{\w+\}/g), (m) => m[0]).sort().join());
    for (const [en, hi] of Object.entries(HINDI)) expect(blanks(hi), en).toEqual(blanks(en));
  });
});
