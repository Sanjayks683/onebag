import {
  doesVariantLabelMatch,
  extractFromHtml,
  fetchOpenFxRates,
  findPriceSpots,
  formatMoney,
  isListingLikeUrl,
  isPlaceholderOrigin,
  readPriceSpots,
  setLanguage,
  t,
  type CartItemRecord,
  type ItemAvailability,
} from '@onebag/core';
import { db, getSettings, notePriceSeen, notifySync, saveSettings, takeReturnReminders } from './db.ts';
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
    .filter(
      (i) =>
        /^https?:/.test(i.productUrl) &&
        !isPlaceholderOrigin(i.productUrl) &&
        !isListingLikeUrl(i.productUrl) &&
        now - Math.max(i.priceCheckedAt ?? 0, i.createdAt) > AGAIN_AFTER,
    )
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

function stripVariantParams(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    u.searchParams.delete('variant');
    u.searchParams.delete('variant_id');
    u.searchParams.delete('sku');
    return u.toString();
  } catch {
    return rawUrl;
  }
}

function readUrlVariantParam(rawUrl: string): string | null {
  try {
    const p = new URL(rawUrl).searchParams;
    return p.get('variant') ?? p.get('variant_id') ?? p.get('sku');
  } catch {
    return null;
  }
}

export interface Drop {
  itemId: string;
  title: string;
  dropMinor: number;
  currency: string;
  targetReached?: boolean;
  backInStock?: boolean;
}

interface InspectResult {
  ok: boolean;
  changed: boolean;
  itemId: string;
  title: string;
  priceMinor: number;
  currency: string;
  dropMinor: number;
  targetReached: boolean;
  backInStock: boolean;
  availability?: ItemAvailability;
  checkedAt?: number;
  error?: string;
}

async function inspectOneItem(item: CartItemRecord): Promise<InspectResult> {
  const prevPriceMinor = item.priceMinor;
  const prevAvailability = item.availability;

  // Never stamp priceCheckedAt before fetch succeeds — offline/transient errors must retry on the next alarm
  let res: Response;
  try {
    // Without cookies: the store sees a visitor, not this shopper
    res = await fetch(item.productUrl, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return {
      ok: false,
      changed: false,
      itemId: item.id,
      title: item.title,
      priceMinor: prevPriceMinor,
      currency: item.currency,
      dropMinor: 0,
      targetReached: false,
      backInStock: false,
      availability: prevAvailability,
      error: 'Could not reach the store right now.',
    };
  }

  const checkedAt = Date.now();
  if ([401, 403, 429, 503].includes(res.status)) {
    await db.stores.update(item.origin, { priceRestUntil: checkedAt + REST_AFTER_REFUSAL });
    return {
      ok: false,
      changed: false,
      itemId: item.id,
      title: item.title,
      priceMinor: prevPriceMinor,
      currency: item.currency,
      dropMinor: 0,
      targetReached: false,
      backInStock: false,
      availability: prevAvailability,
      error: 'Store temporarily declined background checks.',
    };
  }

  // HTTP response received: record priceCheckedAt even if price didn't change
  await db.items.update(item.id, { priceCheckedAt: checkedAt });

  if (!res.ok || !/html/i.test(res.headers.get('content-type') ?? '')) {
    return {
      ok: false,
      changed: false,
      itemId: item.id,
      title: item.title,
      priceMinor: prevPriceMinor,
      currency: item.currency,
      dropMinor: 0,
      targetReached: false,
      backInStock: false,
      availability: prevAvailability,
      checkedAt,
      error: 'Store page did not return readable product HTML.',
    };
  }

  let html: string;
  try {
    html = (await res.text()).slice(0, MAX_PAGE);
  } catch {
    return {
      ok: false,
      changed: false,
      itemId: item.id,
      title: item.title,
      priceMinor: prevPriceMinor,
      currency: item.currency,
      dropMinor: 0,
      targetReached: false,
      backInStock: false,
      availability: prevAvailability,
      checkedAt,
      error: 'Could not read store page.',
    };
  }

  let bestDrop: { title: string; dropMinor: number; currency: string } | null = null;
  let official = false;
  let observedAvailability: ItemAvailability | undefined;

  const variantEntries = item.variants?.length
    ? item.variants.map((v) => ({ label: v.label, sku: v.sku ?? null }))
    : [{ label: item.variantLabel, sku: item.sku ?? null }];
  const isMultiVariant = variantEntries.length > 1;
  const cleanUrl = stripVariantParams(item.productUrl);
  const urlVariantParam = readUrlVariantParam(item.productUrl);

  for (const { label, sku } of variantEntries) {
    // On multi-variant cards, strip stale ?variant= params for variants other than the URL's own variant
    const urlForVariant =
      isMultiVariant && !(urlVariantParam && sku && sku.trim() === urlVariantParam.trim())
        ? cleanUrl
        : item.productUrl;
    const seen = extractFromHtml(html, urlForVariant, label);
    if (!seen?.title || !isSameProduct(seen.title, item.title)) continue;

    if (seen.availability) {
      if (seen.availability === 'in_stock') observedAvailability = 'in_stock';
      else if (!observedAvailability || observedAvailability === 'unknown') observedAvailability = seen.availability;
    }

    // A price that depends on the size is still official data: don't go guessing past it
    official ||= Boolean(seen.priceMinor);

    // Guard multi-variant cards against cross-variant price corruption: only update when matched or uniform pricing
    const labelConflict = Boolean(
      isMultiVariant &&
        label &&
        seen.variantLabel &&
        !doesVariantLabelMatch(label, seen.variantLabel) &&
        !doesVariantLabelMatch(seen.variantLabel, label),
    );
    if (seen.priceVaries || labelConflict) continue;

    const drop = await notePriceSeen(item.origin, {
      ...seen,
      origin: item.origin,
      productUrl: item.productUrl,
      variantLabel: label ?? null,
    });
    if (drop && (!bestDrop || drop.dropMinor > bestDrop.dropMinor)) bestDrop = drop;
  }

  if (!official) {
    const spotDrop = await checkSpots(item, html);
    if (spotDrop && (!bestDrop || spotDrop.dropMinor > bestDrop.dropMinor)) bestDrop = spotDrop;
  }

  const after = (await db.items.get(item.id)) ?? item;
  let availabilityChanged = false;
  if (observedAvailability && (after.availability !== observedAvailability || !after.availabilityCheckedAt)) {
    availabilityChanged = after.availability !== observedAvailability;
    await db.items.update(item.id, {
      availability: observedAvailability,
      availabilityCheckedAt: checkedAt,
      ...(availabilityChanged ? { updatedAt: checkedAt } : {}),
    });
    if (availabilityChanged) notifySync();
  } else if (after.priceCheckedAt !== checkedAt) {
    await db.items.update(item.id, { priceCheckedAt: checkedAt });
  }

  const finalAvailability = observedAvailability ?? after.availability;
  const backInStock = prevAvailability === 'out_of_stock' && finalAvailability === 'in_stock';
  const targetReached = Boolean(
    after.targetPriceMinor &&
      after.targetPriceMinor > 0 &&
      after.priceMinor > 0 &&
      after.priceMinor <= after.targetPriceMinor &&
      (prevPriceMinor <= 0 || prevPriceMinor > after.targetPriceMinor),
  );
  const priceChanged = after.priceMinor !== prevPriceMinor;

  return {
    ok: true,
    changed: priceChanged || availabilityChanged,
    itemId: item.id,
    title: after.title,
    priceMinor: after.priceMinor,
    currency: after.currency,
    dropMinor: bestDrop?.dropMinor ?? 0,
    targetReached,
    backInStock,
    availability: finalAvailability,
    checkedAt,
  };
}

export async function checkOne(item: CartItemRecord): Promise<Drop | null> {
  const res = await inspectOneItem(item);
  if (!res.ok) return null;
  if (res.dropMinor > 0 || res.targetReached || res.backInStock) {
    return {
      itemId: res.itemId,
      title: res.title,
      dropMinor: res.dropMinor,
      currency: res.currency,
      ...(res.targetReached ? { targetReached: true } : {}),
      ...(res.backInStock ? { backInStock: true } : {}),
    };
  }
  return null;
}

/** On-demand single-item check triggered by "Check price now" in ItemInsightsDrawer. */
export async function checkSingleItemPrice(itemId: string): Promise<{
  ok: boolean;
  changed: boolean;
  priceMinor?: number;
  availability?: ItemAvailability;
  checkedAt?: number;
  error?: string;
}> {
  const settings = await getSettings();
  setLanguage(settings.language);
  if (!(await mayShare())) {
    return { ok: false, changed: false, error: t('Firefox was told not to allow this.') };
  }
  const item = await db.items.get(itemId);
  if (!item || item.deletedAt) {
    return { ok: false, changed: false, error: 'Item not found.' };
  }
  if (!/^https?:/.test(item.productUrl) || isPlaceholderOrigin(item.productUrl) || isListingLikeUrl(item.productUrl)) {
    return { ok: false, changed: false, error: 'This item does not have a checkable product page link.' };
  }
  const res = await inspectOneItem(item);
  return {
    ok: res.ok,
    changed: res.changed,
    priceMinor: res.priceMinor,
    availability: res.availability,
    checkedAt: res.checkedAt,
    ...(res.error ? { error: res.error } : {}),
  };
}

/** For pages without official price data. The first look only learns where the price stands; later ones read it. */
async function checkSpots(item: CartItemRecord, html: string): Promise<{ title: string; dropMinor: number; currency: string } | null> {
  // Sizes with prices of their own can't be told apart this way
  const prices = new Set((item.variants ?? []).map((v) => v.priceMinor));
  if (prices.size > 1) return null;
  const price = item.priceSpots?.length ? readPriceSpots(html, item.title, item.priceSpots, item.currency, item.priceMinor) : null;
  const drop = price
    ? await notePriceSeen(item.origin, {
        origin: item.origin,
        productUrl: item.productUrl,
        title: item.title,
        priceMinor: price,
        currency: item.currency,
        source: 'dom',
        confidence: 0.6,
      })
    : null;
  const nextSpots = findPriceSpots(html, item.title, price ?? item.priceMinor, item.currency);
  // Never overwrite existing learned spots with [] (protects against soft HTTP 200 bot-challenge pages)
  if (nextSpots.length > 0) {
    await db.items.update(item.id, { priceSpots: nextSpots });
  }
  return drop;
}

export async function checkPrices(now = Date.now()): Promise<Drop[]> {
  const settings = await getSettings();
  setLanguage(settings.language);
  if (!settings.priceWatch || !(await mayShare())) return [];
  const stores = await db.stores.toArray();
  const resting = new Set(stores.filter((s) => s.ignored || (s.priceRestUntil ?? 0) > now).map((s) => s.origin));
  const picked = pickForCheck(await db.items.toArray(), resting, now);
  return (await Promise.all(picked.map(checkOne))).filter((d): d is Drop => d !== null);
}

const FX_REFRESH_INTERVAL = 24 * HOUR;

/**
 * Refresh cached USD-based exchange rates from zero-key public feeds when opt-in live FX is enabled
 * (or when explicitly forced by the shopper).
 */
export async function refreshLiveFxRates(
  force = false,
): Promise<{ ok: boolean; updatedAt?: number; source?: string; error?: string }> {
  const settings = await getSettings();
  if (!settings.agreedAt || !(await mayShare())) {
    return { ok: false, error: 'consent' };
  }
  if (!force) {
    if (!settings.liveFxRates) {
      return {
        ok: true,
        ...(settings.fxCache ? { updatedAt: settings.fxCache.updatedAt, source: settings.fxCache.source } : {}),
      };
    }
    if (
      settings.fxCache?.rates &&
      typeof settings.fxCache.updatedAt === 'number' &&
      Date.now() - settings.fxCache.updatedAt < FX_REFRESH_INTERVAL
    ) {
      return {
        ok: true,
        updatedAt: settings.fxCache.updatedAt,
        source: settings.fxCache.source,
      };
    }
  }

  const fxCache = await fetchOpenFxRates();
  if (!fxCache) {
    return { ok: false, error: 'network' };
  }
  await saveSettings({ fxCache });
  return {
    ok: true,
    updatedAt: fxCache.updatedAt,
    source: fxCache.source,
  };
}

function notify(id: string, title: string, message: string): void {
  chrome.notifications?.create(`onebag-${id}`, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/128.png'), title, message });
}

async function round(): Promise<void> {
  const settings = await getSettings();
  setLanguage(settings.language);
  if (!settings.agreedAt) return;
  const due = await takeReturnReminders();
  for (const item of due) {
    notify(`return-${item.id}`, t('Last days to return this'), item.title);
  }
  if (settings.liveFxRates && (await mayShare())) {
    await refreshLiveFxRates(false).catch(() => {});
  }
  const alerts = await checkPrices();
  for (const alert of alerts) {
    if (alert.backInStock) {
      notify(`stock-${alert.itemId}`, t('Back in stock'), alert.title);
    }
    if (alert.targetReached) {
      notify(`price-${alert.itemId}`, t('Target reached'), alert.title);
    } else if (alert.dropMinor > 0) {
      notify(
        `price-${alert.itemId}`,
        t('{amount} cheaper now', { amount: formatMoney(alert.dropMinor, alert.currency) }),
        alert.title,
      );
    }
  }
}

/** Runs in the background worker. */
export function startLookingAfter(): void {
  chrome.alarms?.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) void round().catch(() => {});
  });
  chrome.notifications?.onClicked.addListener((id) => {
    chrome.notifications.clear(id);
    if (id.startsWith('onebag-')) {
      const hash = id.startsWith('onebag-return') ? '#history' : '';
      void chrome.tabs.create({ url: chrome.runtime.getURL(`dashboard.html${hash}`) });
    }
  });
  void chrome.alarms?.get(ALARM).then((alarm) => {
    if (!alarm) void chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: EVERY_MINUTES });
  });
}
