import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { CartItemRecord, ExtractedProductCandidate } from '@onebag/core';
import { getItemLineTotalMinor, getPriceChangeMinor } from '@onebag/core';
import {
  attachCapturedMedia,
  clearSampleBag,
  consolidateExistingBagVariants,
  db,
  exportBackupJson,
  importBackupJson,
  loadSampleBag,
  markStorePurchasedOnThankYou,
  notePriceSeen,
  reconcileStoreCartSnapshot,
  removeFromStoreCart,
  restoreItemRecords,
  saveSettings,
  setItemsStatus,
  undoCapturedItem,
  updateItemDetails,
  updateItemQty,
  updateStoreCartItemQty,
  upsertCapturedProduct,
} from '../../apps/extension/src/db.ts';

const S = 'https://s.example';
const product = (over: Partial<ExtractedProductCandidate> = {}): ExtractedProductCandidate => ({
  origin: S, productUrl: `${S}/products/hoodie`, title: 'Boxy Hoodie', variantLabel: 'M', priceMinor: 100000, currency: 'INR', quantity: 1, sku: 'H-M', source: 'network', confidence: 0.9, ...over,
});
const capture = async (over: Partial<ExtractedProductCandidate> = {}, inStoreCart = true, sentAt?: number) => {
  const res = await upsertCapturedProduct({ candidate: product(over), inStoreCart, sentAt });
  if (!res.item) throw new Error('not captured');
  return res;
};
const inStore = (over?: Partial<ExtractedProductCandidate>) => capture(over);
const savedOnly = (over?: Partial<ExtractedProductCandidate>) => capture(over, false);
const live = async (): Promise<CartItemRecord[]> => (await db.items.toArray()).filter((i) => !i.deletedAt && i.status === 'in_bag');

beforeEach(async () => {
  await Promise.all([db.items.clear(), db.stores.clear(), db.settings.clear()]);
});

describe('cart sync never removes what it should keep', () => {
  it('keeps everything when a cart is only re-read', async () => {
    await inStore();
    const res = await reconcileStoreCartSnapshot(S, [], 0, { allowRemovals: false });
    expect(res.changedCount).toBe(0);
    expect(await live()).toHaveLength(1);
  });

  it('keeps items that were saved to OneBag but never put in the store cart', async () => {
    await savedOnly();
    await reconcileStoreCartSnapshot(S, [], 0);
    await removeFromStoreCart(S, { removeAll: true });
    expect(await live()).toHaveLength(1);
  });

  it('removes an item once the shopper takes it out of the store cart, and Undo sticks', async () => {
    await inStore();
    const res = await reconcileStoreCartSnapshot(S, [], 0);
    expect(res.removedItems).toBe(1);
    expect(await live()).toHaveLength(0);
    await restoreItemRecords(res.restoreRecords);
    await reconcileStoreCartSnapshot(S, [], 0);
    expect(await live()).toHaveLength(1);
  });

  it('starts tracking a saved item after it shows up in the store cart', async () => {
    await savedOnly();
    await reconcileStoreCartSnapshot(S, [product()], 1);
    await reconcileStoreCartSnapshot(S, [], 0);
    expect(await live()).toHaveLength(0);
  });

  it('removes only the size that left the cart', async () => {
    await inStore();
    await savedOnly({ variantLabel: 'L', sku: 'H-L' });
    await reconcileStoreCartSnapshot(S, [], 0);
    const [item] = await live();
    expect(item).toMatchObject({ variantLabel: 'L', quantity: 1 });
  });

  it('keeps an item moved back to the bag after the store cart was emptied', async () => {
    const { item } = await inStore();
    await setItemsStatus([item.id], 'saved');
    await setItemsStatus([item.id], 'in_bag');
    await reconcileStoreCartSnapshot(S, [], 0);
    expect(await live()).toHaveLength(1);
  });

  it('recognises a size written in another order', async () => {
    await inStore({ variantLabel: 'Black · Size M', sku: null });
    const res = await reconcileStoreCartSnapshot(S, [product({ variantLabel: 'M / Black', sku: '991' })], 1);
    expect(res.removedItems).toBe(0);
    expect(await live()).toHaveLength(1);
  });
});

describe('cart sync quantities and prices', () => {
  it('adds up one variant split over several cart lines', async () => {
    await inStore();
    await reconcileStoreCartSnapshot(S, [product({ quantity: 1 }), product({ quantity: 2 })], 3);
    expect((await live())[0]!.quantity).toBe(3);
  });

  it('switches currency together with the price', async () => {
    await inStore();
    await reconcileStoreCartSnapshot(S, [product({ priceMinor: 1500, currency: 'USD' })], 1);
    expect((await live())[0]).toMatchObject({ priceMinor: 1500, currency: 'USD' });
  });

  it('keeps line totals in step when a single size is changed from the store', async () => {
    await inStore();
    await updateStoreCartItemQty(S, { title: 'Boxy Hoodie' }, 4);
    let [item] = await live();
    expect(getItemLineTotalMinor(item!)).toBe(400000);
    await removeFromStoreCart(S, { title: 'Boxy Hoodie', decrementOnly: true });
    [item] = await live();
    expect(item!.variants![0]!.quantity).toBe(3);
    expect(getItemLineTotalMinor(item!)).toBe(300000);
  });

  it('does not guess which size a vague removal meant', async () => {
    await inStore();
    await inStore({ variantLabel: 'L', sku: 'H-L' });
    expect((await removeFromStoreCart(S, { title: 'Boxy Hoodie' })).changedCount).toBe(0);
    expect((await removeFromStoreCart(S, { title: 'Boxy Hoodie', variantLabel: 'Size: L' })).removedItems).toBe(1);
    expect((await live())[0]).toMatchObject({ variantLabel: 'M' });
  });

  it('leaves size M alone when size L is removed', async () => {
    await inStore();
    expect((await removeFromStoreCart(S, { title: 'Boxy Hoodie', variantLabel: 'L' })).changedCount).toBe(0);
  });
});

describe('answers that overtake each other', () => {
  const T = Date.now();
  // Each test uses its own store: what was heard last is remembered per store
  const at = (n: number) => ({ origin: `https://order${n}.example`, productUrl: `https://order${n}.example/products/hoodie`, quantityIsTotal: true });

  it('keeps the newest total when an older answer arrives last', async () => {
    const s = at(1);
    await capture({ ...s, quantity: 3 }, true, T + 30);
    await capture({ ...s, quantity: 1 }, true, T + 10);
    expect((await live())[0]!.quantity).toBe(3);
  });

  it('ignores a cart that was asked for before a newer one', async () => {
    const s = at(2);
    await capture({ ...s, quantity: 1 }, true, T);
    await reconcileStoreCartSnapshot(s.origin, [product({ ...s, quantity: 2 })], 2, { sentAt: T + 40 });
    await reconcileStoreCartSnapshot(s.origin, [product({ ...s, quantity: 5 })], 5, { sentAt: T + 20 });
    expect((await live())[0]!.quantity).toBe(2);
  });

  it('does not remove an item added after the cart was asked for', async () => {
    const s = at(3);
    await capture({ ...s, quantity: 1 }, true, T + 50);
    await reconcileStoreCartSnapshot(s.origin, [], 0, { sentAt: T + 10 });
    expect(await live()).toHaveLength(1);
  });

  it('lets the next look at the cart decide when an add and a cart without it were sent together', async () => {
    const reread = { allowRemovals: false };
    const a = at(5);
    await capture({ ...a, quantity: 1 }, true, T + 20);
    await reconcileStoreCartSnapshot(a.origin, [], 0, { sentAt: T + 10 });
    expect(await live()).toHaveLength(1);
    await reconcileStoreCartSnapshot(a.origin, [], 0, { ...reread, sentAt: T + 900 });
    expect(await live()).toHaveLength(0);

    const b = at(6);
    await reconcileStoreCartSnapshot(b.origin, [], 0, { sentAt: T + 20 });
    await capture({ ...b, quantity: 1 }, true, T + 10);
    await reconcileStoreCartSnapshot(b.origin, [product(b)], 1, { ...reread, sentAt: T + 900 });
    // Settled as really in the cart: later re-reads alone don't remove it any more
    await reconcileStoreCartSnapshot(b.origin, [], 0, { ...reread, sentAt: T + 1800 });
    expect(await live()).toHaveLength(1);
  });

  it('does the same for two whole carts sent together', async () => {
    const s = at(7);
    await capture({ ...s, quantity: 1 }, true, T);
    await reconcileStoreCartSnapshot(s.origin, [product({ ...s, quantity: 3 })], 3, { sentAt: T + 405 });
    await reconcileStoreCartSnapshot(s.origin, [], 0, { sentAt: T + 400 });
    expect((await live())[0]!.quantity).toBe(3);
    await reconcileStoreCartSnapshot(s.origin, [], 0, { allowRemovals: false, sentAt: T + 1500 });
    expect(await live()).toHaveLength(0);
  });

  it('settles a late add by the newer cart: right amount, or not at all', async () => {
    const s = at(4);
    await reconcileStoreCartSnapshot(s.origin, [product({ ...s, quantity: 4 })], 4, { sentAt: T + 600 });
    await capture({ ...s, quantity: 1 }, true, T + 5);
    expect((await live())[0]!.quantity).toBe(4);
    const gone = await upsertCapturedProduct({ candidate: product({ ...s, title: 'Tee', productUrl: `${s.origin}/products/tee`, sku: 'T' }), inStoreCart: true, sentAt: T + 6 });
    expect(gone.item).toBeNull();
    expect(await live()).toHaveLength(1);
  });
});

describe('capturing', () => {
  it('does not create duplicates when captures arrive at the same moment', async () => {
    await Promise.all([inStore(), inStore({ variantLabel: 'L', sku: 'H-L' }), inStore({ variantLabel: 'S', sku: 'H-S' })]);
    const items = await live();
    expect(items).toHaveLength(1);
    expect(items[0]!.variants).toHaveLength(3);
  });

  it('takes a running total as is instead of adding it again', async () => {
    await inStore({ quantityIsTotal: true });
    await inStore({ quantity: 2, quantityIsTotal: true });
    expect((await live())[0]!.quantity).toBe(2);
    expect((await inStore({ quantity: 2, quantityIsTotal: true })).changed).toBe(false);
  });

  it('keeps different products apart when they share a page address', async () => {
    const listing = { productUrl: `${S}/collections/all`, sku: null, variantLabel: null };
    await inStore({ ...listing, title: 'Red Shirt' });
    await inStore({ ...listing, title: 'Blue Shirt' });
    await inStore({ productUrl: `${S}/item.php?id=1`, title: 'Cap', sku: null });
    await inStore({ productUrl: `${S}/item.php?id=2`, title: 'Hat', sku: null });
    expect(await live()).toHaveLength(4);
    expect(await consolidateExistingBagVariants()).toBe(0);
  });

  it('keeps two same-named products with their own pages apart', async () => {
    await inStore({ productUrl: `${S}/products/tee-black`, title: 'Tee', sku: 'B' });
    await inStore({ productUrl: `${S}/products/tee-white`, title: 'Tee', sku: 'W' });
    expect(await live()).toHaveLength(2);
  });

  it('keeps an existing currency when the store leaves it out', async () => {
    await inStore({ currency: 'USD', priceMinor: 5000 });
    await inStore({ currency: null, priceMinor: 5000 });
    expect((await live())[0]).toMatchObject({ currency: 'USD', priceMinor: 5000, quantity: 2 });
  });

  it('respects a category picked by hand', async () => {
    const { item } = await savedOnly({ title: 'Leather Jacket Keyring', category: 'accessories' });
    expect(item.category).toBe('accessories');
  });

  it('undoes a repeat add back to the previous quantity and total', async () => {
    await inStore();
    const again = await inStore({ priceMinor: 90000 });
    await undoCapturedItem(again.item.id, again.undo, again.merged, again.previousQty);
    expect(getItemLineTotalMinor((await live())[0]!)).toBe(100000);
  });

  it('swaps the example bag for the first real item, and keeps what is known about real stores', async () => {
    await loadSampleBag();
    const sample = (await live()).find((i) => i.isSample)!;
    await inStore({ origin: sample.origin, productUrl: sample.productUrl, title: sample.title, variantLabel: sample.variantLabel });
    expect((await live()).map((i) => Boolean(i.isSample))).toEqual([false]);
    expect((await db.stores.toArray()).map((s) => s.origin)).toEqual([sample.origin]);

    await db.stores.update(sample.origin, { lastOrderKey: 'mine' });
    await loadSampleBag();
    expect((await live()).length).toBeGreaterThan(1);
    await clearSampleBag();
    expect(await live()).toHaveLength(1);
    expect(await db.stores.toArray()).toMatchObject([{ origin: sample.origin, lastOrderKey: 'mine' }]);
  });

  it('attaches the cached photo later without touching a photo changed meanwhile', async () => {
    const { item } = await inStore({ imageUrl: 'https://cdn.example/a.jpg' });
    await attachCapturedMedia(item.id, { sourceImageUrl: 'https://cdn.example/other.jpg', imageDataUrl: 'data:image/png;base64,x', origin: S });
    expect((await db.items.get(item.id))!.imageUrl).toBe('https://cdn.example/a.jpg');
    await attachCapturedMedia(item.id, { sourceImageUrl: 'https://cdn.example/a.jpg', imageDataUrl: 'data:image/png;base64,x', origin: S });
    expect((await db.items.get(item.id))!.imageUrl).toMatch(/^data:/);
  });
});

describe('opening the dashboard', () => {
  it('merges duplicate cards without losing any, whatever order they are stored in', async () => {
    const { item } = await inStore();
    // The older card sorts AFTER the newer one by id: the old code deleted the card it had just merged into
    await db.items.clear();
    await db.items.bulkPut([
      { ...item, id: 'a-newer', createdAt: 2000, variants: [{ label: 'L', quantity: 1, priceMinor: 100000 }], variantLabel: 'L' },
      { ...item, id: 'z-older', createdAt: 1000 },
    ]);
    expect(await consolidateExistingBagVariants()).toBe(1);
    const [merged] = await live();
    expect(merged).toMatchObject({ id: 'z-older', quantity: 2 });
    expect(merged!.variants!.map((v) => v.label)).toEqual(['M', 'L']);
  });

  it('changes the total when the quantity of a sized item changes', async () => {
    const { item } = await inStore();
    await updateItemQty(item.id, 3);
    const [now] = await live();
    expect(now!.quantity).toBe(3);
    expect(getItemLineTotalMinor(now!)).toBe(300000);
  });
});

describe('price drops', () => {
  const seen = (over: Partial<ExtractedProductCandidate> = {}) => notePriceSeen(S, product({ variantLabel: null, source: 'json-ld', ...over }));

  it('reports a drop once and keeps it on the item', async () => {
    await savedOnly();
    expect(await seen({ priceMinor: 80000 })).toMatchObject({ dropMinor: 20000, currency: 'INR' });
    expect(await seen({ priceMinor: 80000 })).toBeNull();
    const [item] = await live();
    expect(item!.priceMinor).toBe(80000);
    expect(getPriceChangeMinor(item!)).toBe(-20000);
  });

  it('also watches items saved for later, but not bought ones', async () => {
    const { item } = await savedOnly();
    await setItemsStatus([item.id], 'saved');
    expect(await seen({ priceMinor: 80000 })).not.toBeNull();
    await setItemsStatus([item.id], 'purchased');
    expect(await seen({ priceMinor: 70000 })).toBeNull();
  });

  it('updates quietly when the price goes up', async () => {
    await savedOnly();
    expect(await seen({ priceMinor: 120000 })).toBeNull();
    expect(getPriceChangeMinor((await live())[0]!)).toBe(20000);
  });

  it.each([
    ['another currency', { priceMinor: 1200, currency: 'USD' }],
    ['a price that depends on the size', { priceMinor: 80000, priceVaries: true }],
    ['a different size', { priceMinor: 80000, variantLabel: 'L' }],
    ['a misread price', { priceMinor: 3300 }],
    ['another product', { priceMinor: 80000, productUrl: `${S}/products/tee` }],
    ['a listing page', { priceMinor: 80000, productUrl: `${S}/collections/all` }],
  ])('ignores %s', async (_why, over) => {
    await savedOnly();
    expect(await seen(over)).toBeNull();
    expect((await live())[0]!.priceMinor).toBe(100000);
  });
});

describe('fixing an item by hand', () => {
  it('changes price, category and note, and restarts the price watch', async () => {
    const { item } = await savedOnly({ priceMinor: null });
    expect(item.priceMinor).toBe(0);
    await updateItemDetails(item.id, { priceMinor: 150000, category: 'accessories', note: '  Gift for Mum  ' });
    const [now] = await live();
    expect(now).toMatchObject({ priceMinor: 150000, category: 'accessories', note: 'Gift for Mum' });
    expect(getItemLineTotalMinor(now!)).toBe(150000);
    expect(getPriceChangeMinor(now!)).toBeNull();
    await updateItemDetails(item.id, { note: '' });
    expect((await live())[0]!.note).toBeNull();
  });

  it('keeps the fix when the same product is added again', async () => {
    const { item } = await inStore();
    await updateItemDetails(item.id, { category: 'home', note: 'for the flat' });
    await inStore();
    expect((await live())[0]).toMatchObject({ category: 'home', note: 'for the flat', quantity: 2 });
  });
});

describe('orders', () => {
  it('marks an order once, even if its page is opened again later', async () => {
    await inStore();
    expect((await markStorePurchasedOnThankYou(S, '/order-received/1234')).changedCount).toBe(1);
    await inStore({ title: 'Next Tee', productUrl: `${S}/products/tee`, sku: 'T' });
    expect((await markStorePurchasedOnThankYou(S, '/order-received/1234')).changedCount).toBe(0);
    expect((await markStorePurchasedOnThankYou(S, '/order-received/1235')).changedCount).toBe(1);
  });

  it('moves only the ordered size to history, and Undo puts the card back together', async () => {
    await inStore();
    await savedOnly({ variantLabel: 'L', sku: 'H-L', priceMinor: 120000 });
    const res = await markStorePurchasedOnThankYou(S, '/orders/1001');
    expect((await live())[0]).toMatchObject({ variantLabel: 'L', quantity: 1, priceMinor: 120000 });
    expect((await db.items.toArray()).find((i) => i.status === 'purchased')).toMatchObject({ variantLabel: 'M', quantity: 1 });
    await restoreItemRecords(res.restoreRecords, res.createdIds);
    expect(await db.items.count()).toBe(1);
    expect((await live())[0]!.variants).toHaveLength(2);
  });

  it('leaves items that were never in the store cart in the bag', async () => {
    await savedOnly();
    expect((await markStorePurchasedOnThankYou(S)).changedCount).toBe(0);
  });
});

describe('backups', () => {
  it('round-trips and reports what it skipped', async () => {
    await inStore();
    const json = JSON.parse(await exportBackupJson());
    json.items.push({ broken: true }, null);
    await db.items.clear();
    expect(await importBackupJson(JSON.stringify(json))).toEqual({ imported: 1, skipped: 2 });
    expect(await live()).toHaveLength(1);
  });

  it('explains files that are not backups', async () => {
    await expect(importBackupJson('not json')).rejects.toThrow(/not a OneBag backup/);
    await expect(importBackupJson('null')).rejects.toThrow(/missing items/);
  });
});

describe('settings from older versions', () => {
  it('drops keys for outside services and keeps the rest', async () => {
    await db.settings.put({ key: 'singleton', value: { displayCurrency: 'USD', geminiApiKey: 'secret', aiProvider: 'gemini' } as never });
    await saveSettings({});
    const stored = JSON.stringify(await db.settings.toArray());
    expect(stored).toContain('USD');
    expect(stored).not.toMatch(/secret|gemini/i);
    expect(await exportBackupJson()).not.toMatch(/secret|gemini/i);
  });
});
