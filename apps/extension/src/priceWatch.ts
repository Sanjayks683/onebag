import { extractFromHtml, findPriceSpots, isListingLikeUrl, readPriceSpots, t, formatMoney, type CartItemRecord } from '@onebag/core';
import { db, getSettings, notePriceSeen, takeReturnReminders } from './db.ts';
import { mayShare } from './sharing.ts';

const HOUR = 60 * 60 * 1000;
const ALARM = 'onebag-look-after';
/** A few pages at a time, each product about once a day: less than a shopper opening the pages. */
const EVERY_MINUTES = 30;
const PER_ROUND = 3;
const AGAIN_AFTER = 22 * HOUR;
const REST_AFTER_REFUSAL = 7 * 24 * HOUR;
const TIMEOUT_MS = 15_000;
const MAX_PAGE = 4_000_000;

/** Which products to look at now: the longest unchecked, one per store. */
export function pickForCheck(items: CartItemRecord[], resting: Set<string>, now: number): CartItemRecord[] {
  const picked: CartItemRecord[] = [];
  const due = items
    .filter((i) => !i.deletedAt && !i.isSample && i.status !== 'purchased' && i.priceMinor > 0 && !resting.has(i.origin))
    .filter((i) => /^https?:/.test(i.productUrl) && !isListingLikeUrl(i.productUrl) && now - Math.max(i.priceCheckedAt ?? 0, i.createdAt) > AGAIN_AFTER)
    .sort((a, b) => (a.priceCheckedAt ?? 0) - (b.priceCheckedAt ?? 0));
  for (const item of due) {
    if (picked.length >= PER_ROUND) break;
    if (!picked.some((p) => p.origin === item.origin)) picked.push(item);
  }
  return picked;
}

const words = (title: string): Set<string> => new Set(title.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);

/** A page that moved can show something else altogether. */
export function isSameProduct(a: string, b: string): boolean {
  const [x, y] = [words(a), words(b)];
  const shared = Array.from(x).filter((w) => y.has(w)).length;
  return shared > 0 && shared >= Math.min(x.size, y.size) * 0.6;
}

interface Drop {
  title: string;
  dropMinor: number;
  currency: string;
}

export async function checkOne(item: CartItemRecord): Promise<Drop | null> {
  await db.items.update(item.id, { priceCheckedAt: Date.now() });
  let html: string;
  try {
    // Without cookies: the store sees a visitor, not this shopper
    const res = await fetch(item.productUrl, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if ([401, 403, 429, 503].includes(res.status)) {
      await db.stores.update(item.origin, { priceRestUntil: Date.now() + REST_AFTER_REFUSAL });
      return null;
    }
    if (!res.ok || !/html/i.test(res.headers.get('content-type') ?? '')) return null;
    html = (await res.text()).slice(0, MAX_PAGE);
  } catch {
    return null;
  }
  let best: Drop | null = null;
  let official = false;
  const labels = item.variants?.length ? item.variants.map((v) => v.label) : [item.variantLabel];
  for (const label of labels) {
    const seen = extractFromHtml(html, item.productUrl, label);
    if (!seen?.title || !isSameProduct(seen.title, item.title)) continue;
    // A price that depends on the size is still official data: don't go guessing past it
    official ||= Boolean(seen.priceMinor);
    const drop = await notePriceSeen(item.origin, { ...seen, origin: item.origin, productUrl: item.productUrl, variantLabel: label ?? null });
    if (drop && (!best || drop.dropMinor > best.dropMinor)) best = drop;
  }
  return official ? best : checkSpots(item, html);
}

/** For pages without official price data. The first look only learns where the price stands; later ones read it. */
async function checkSpots(item: CartItemRecord, html: string): Promise<Drop | null> {
  // Sizes with prices of their own can't be told apart this way
  const prices = new Set((item.variants ?? []).map((v) => v.priceMinor));
  if (prices.size > 1) return null;
  const price = item.priceSpots?.length ? readPriceSpots(html, item.title, item.priceSpots, item.currency, item.priceMinor) : null;
  const drop = price
    ? await notePriceSeen(item.origin, { origin: item.origin, productUrl: item.productUrl, title: item.title, priceMinor: price, currency: item.currency, source: 'dom', confidence: 0.6 })
    : null;
  await db.items.update(item.id, { priceSpots: findPriceSpots(html, item.title, price ?? item.priceMinor, item.currency) });
  return drop;
}

export async function checkPrices(now = Date.now()): Promise<Drop[]> {
  if (!(await getSettings()).priceWatch || !(await mayShare())) return [];
  const stores = await db.stores.toArray();
  const resting = new Set(stores.filter((s) => s.ignored || (s.priceRestUntil ?? 0) > now).map((s) => s.origin));
  const picked = pickForCheck(await db.items.toArray(), resting, now);
  return (await Promise.all(picked.map(checkOne))).filter((d): d is Drop => d !== null);
}

function notify(id: string, title: string, message: string): void {
  chrome.notifications?.create(`onebag-${id}`, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/128.png'), title, message });
}

async function round(): Promise<void> {
  const settings = await getSettings();
  if (!settings.agreedAt) return;
  const due = await takeReturnReminders();
  if (due.length === 1) notify('return', t('Last days to return this'), due[0]!.title);
  else if (due.length > 1) notify('return', t('Last days to return {n} things', { n: due.length }), due.map((i) => i.title).join(', ').slice(0, 180));
  const drops = await checkPrices();
  if (drops.length === 1) notify('price', t('{amount} cheaper now', { amount: formatMoney(drops[0]!.dropMinor, drops[0]!.currency) }), drops[0]!.title);
  else if (drops.length > 1) notify('price', t('{n} things in your bag got cheaper', { n: drops.length }), drops.map((d) => d.title).join(', ').slice(0, 180));
}

/** Runs in the background worker. */
export function startLookingAfter(): void {
  chrome.alarms?.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) void round().catch(() => {});
  });
  chrome.notifications?.onClicked.addListener((id) => {
    chrome.notifications.clear(id);
    if (id.startsWith('onebag-')) void chrome.tabs.create({ url: chrome.runtime.getURL(`dashboard.html${id === 'onebag-return' ? '#history' : ''}`) });
  });
  void chrome.alarms?.get(ALARM).then((alarm) => {
    if (!alarm) void chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: EVERY_MINUTES });
  });
}
