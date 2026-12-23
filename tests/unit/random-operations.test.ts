import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { getItemLineTotalMinor, type CartItemRecord, type ExtractedProductCandidate } from '@onebag/core';
import {
  consolidateExistingBagVariants,
  db,
  markStorePurchasedOnThankYou,
  reconcileStoreCartSnapshot,
  setItemsStatus,
  softDeleteItems,
  undoCapturedItem,
  updateItemVariantQty,
  upsertCapturedProduct,
} from '../../apps/extension/src/db.ts';

/**
 * Plays long random shopping sessions against a simple model of what the bag should hold, and compares after every
 * step. ONEBAG_FUZZ_STEPS raises the length for a deeper run; a failure prints the seed and the steps before it.
 */
const STEPS = Number(process.env.ONEBAG_FUZZ_STEPS ?? 250);
const SEEDS = (process.env.ONEBAG_FUZZ_SEEDS ?? '1,2,3,4').split(',').map(Number);
const ORIGIN = 'https://fuzz.example';
const PRODUCTS = [0, 1, 2, 3, 4];
const SIZES = ['S', 'M', 'L'];

type Key = string; // "2/M"
interface Line {
  qty: number;
  inStore: boolean;
}

function rng(seed: number) {
  let s = seed * 7919;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

const priceOf = (p: number, size: string) => 10000 * (p + 1) + SIZES.indexOf(size) * 500;
const candidate = (key: Key, quantity: number, total: boolean): ExtractedProductCandidate => {
  const [p, size] = key.split('/') as [string, string];
  return {
    origin: ORIGIN, productUrl: `${ORIGIN}/products/p-${p}`, title: `Product ${p}`, variantLabel: size, sku: `P${p}-${size}`,
    priceMinor: priceOf(Number(p), size), currency: 'INR', quantity, quantityIsTotal: total, source: 'network', confidence: 1,
  };
};

const bagOf = (items: CartItemRecord[]): Record<Key, number> => {
  const out: Record<Key, number> = {};
  for (const item of items) {
    for (const v of item.variants ?? []) {
      const key = `${item.title.replace('Product ', '')}/${v.label}`;
      out[key] = (out[key] ?? 0) + (item.variants!.length === 1 ? item.quantity : v.quantity);
    }
  }
  return out;
};

describe('random shopping sessions', () => {
  it.each(SEEDS)('bag always matches what the shopper did (seed %i)', async (seed) => {
    await Promise.all([db.items.clear(), db.stores.clear(), db.logs.clear()]);
    const rand = rng(seed);
    const pick = <T,>(list: T[]): T => list[Math.floor(rand() * list.length)]!;
    const cart = new Map<Key, number>();
    const bag = new Map<Key, Line>();
    const saved: Array<Map<Key, Line>> = [];
    const history: string[] = [];
    let order = 0;

    const active = async () => (await db.items.toArray()).filter((i) => !i.deletedAt && i.status === 'in_bag');
    const cardOf = async (p: number) => (await active()).find((i) => i.title === `Product ${p}`);
    const linesOfProduct = (p: number) => [...bag.keys()].filter((k) => k.startsWith(`${p}/`));
    const snapshot = () => [...cart].map(([k, q]) => candidate(k, q, true));
    const syncModel = (removals: boolean) => {
      for (const [k, line] of [...bag]) {
        const inCart = cart.get(k);
        if (inCart) bag.set(k, { qty: inCart, inStore: true });
        else if (removals && line.inStore) bag.delete(k);
      }
    };

    const ops: Record<string, () => Promise<void>> = {
      async storeAdd() {
        const k = `${pick(PRODUCTS)}/${pick(SIZES)}`;
        cart.set(k, Math.min(99, (cart.get(k) ?? 0) + 1 + Math.floor(rand() * 2)));
        await upsertCapturedProduct({ candidate: candidate(k, cart.get(k)!, true), inStoreCart: true });
        bag.set(k, { qty: cart.get(k)!, inStore: true });
      },
      async storeAddThenUndo() {
        const k = `${pick(PRODUCTS)}/${pick(SIZES)}`;
        const res = await upsertCapturedProduct({ candidate: candidate(k, 1, false), inStoreCart: false });
        await undoCapturedItem(res.item!.id, res.undo, res.merged, res.previousQty);
      },
      async panelAdd() {
        const k = `${pick(PRODUCTS)}/${pick(SIZES)}`;
        await upsertCapturedProduct({ candidate: candidate(k, 1, false), inStoreCart: false });
        const had = bag.get(k);
        bag.set(k, { qty: Math.min(99, (had?.qty ?? 0) + 1), inStore: had?.inStore ?? false });
      },
      async storeChange() {
        if (cart.size === 0) return;
        const k = pick([...cart.keys()]);
        const q = Math.floor(rand() * 5);
        if (q === 0) cart.delete(k);
        else cart.set(k, q);
        await reconcileStoreCartSnapshot(ORIGIN, snapshot(), [...cart.values()].reduce((a, b) => a + b, 0));
        syncModel(true);
      },
      async storeReread() {
        await reconcileStoreCartSnapshot(ORIGIN, snapshot(), undefined, { allowRemovals: false });
        syncModel(false);
      },
      async partialReread() {
        // A paginated answer that admits it left lines out must change nothing
        if (cart.size < 2) return;
        await reconcileStoreCartSnapshot(ORIGIN, snapshot().slice(1), [...cart.values()].reduce((a, b) => a + b, 0));
      },
      async storeClear() {
        if (rand() > 0.3) return;
        cart.clear();
        await reconcileStoreCartSnapshot(ORIGIN, [], 0);
        syncModel(true);
      },
      async userQty() {
        if (bag.size === 0) return;
        const k = pick([...bag.keys()]);
        const [p, size] = k.split('/') as [string, string];
        const q = Math.floor(rand() * 4);
        await updateItemVariantQty((await cardOf(Number(p)))!.id, size, q);
        if (q === 0) bag.delete(k);
        else bag.set(k, { ...bag.get(k)!, qty: q });
      },
      async userRemove() {
        const card = await cardOf(pick(PRODUCTS));
        if (!card) return;
        await softDeleteItems([card.id]);
        for (const k of linesOfProduct(Number(card.title.slice(8)))) bag.delete(k);
      },
      async saveForLater() {
        const card = await cardOf(pick(PRODUCTS));
        if (!card) return;
        await setItemsStatus([card.id], 'saved');
        const part = new Map(linesOfProduct(Number(card.title.slice(8))).map((k) => [k, { ...bag.get(k)!, inStore: false }]));
        for (const k of part.keys()) bag.delete(k);
        saved.push(part);
      },
      async moveAllBack() {
        const ids = (await db.items.toArray()).filter((i) => !i.deletedAt && i.status === 'saved').map((i) => i.id);
        await setItemsStatus(ids, 'in_bag');
        await consolidateExistingBagVariants();
        for (const part of saved.splice(0)) {
          for (const [k, line] of part) {
            const had = bag.get(k);
            bag.set(k, { qty: Math.min(99, line.qty + (had?.qty ?? 0)), inStore: had?.inStore ?? false });
          }
        }
      },
      async checkout() {
        if (rand() > 0.3) return;
        order += 1;
        await markStorePurchasedOnThankYou(ORIGIN, `/orders/${1000 + order}`);
        for (const [k, line] of [...bag]) if (line.inStore) bag.delete(k);
        cart.clear();
      },
      async twoTabsAtOnce() {
        const keys = [`${pick(PRODUCTS)}/S`, `${pick(PRODUCTS)}/M`, `${pick(PRODUCTS)}/L`];
        await Promise.all(keys.map((k) => upsertCapturedProduct({ candidate: candidate(k, 1, false), inStoreCart: false })));
        for (const k of keys) {
          const had = bag.get(k);
          bag.set(k, { qty: Math.min(99, (had?.qty ?? 0) + 1), inStore: had?.inStore ?? false });
        }
      },
    };

    for (let step = 0; step < STEPS; step += 1) {
      const name = pick(Object.keys(ops));
      history.push(name);
      await ops[name]!();
      const items = await active();
      const where = `seed ${seed}, step ${step}: ${history.slice(-8).join(' → ')}`;
      expect(bagOf(items), where).toEqual(Object.fromEntries([...bag].map(([k, l]) => [k, l.qty])));
      const titles = items.map((i) => i.title);
      expect(new Set(titles).size, `${where}: one card per product`).toBe(titles.length);
      const total = items.reduce((s, i) => s + getItemLineTotalMinor(i), 0);
      const expected = [...bag].reduce((s, [k, l]) => s + l.qty * priceOf(Number(k.split('/')[0]), k.split('/')[1]!), 0);
      expect(total, `${where}: total`).toBe(expected);
      for (const i of items) expect(i.quantity, where).toBe(i.variants!.reduce((s, v) => s + v.quantity, 0));
    }
  }, 60_000);
});
