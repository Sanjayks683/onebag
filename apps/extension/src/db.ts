import Dexie, { type Table } from 'dexie';
import {
  DEFAULT_SETTINGS,
  buildItemFingerprint,
  categorizeProduct,
  createSampleData,
  detectActives,
  domainToDisplayName,
  makeId,
  parseFabric,
  parseUnitSize,
  pickMonogramColor,
  safeHttpUrl,
  type CaptureLogEntry,
  type CartItemRecord,
  type ExtractedProductCandidate,
  type OneBagSettings,
  type PlatformKind,
  type StoreRecord,
} from '@onebag/core';

export interface SettingsRow {
  key: 'singleton';
  value: OneBagSettings;
}

class OneBagDatabase extends Dexie {
  items!: Table<CartItemRecord, string>;
  stores!: Table<StoreRecord, string>;
  settings!: Table<SettingsRow, string>;
  logs!: Table<CaptureLogEntry, string>;

  constructor() {
    super('onebag_local_v1');
    this.version(1).stores({
      items: 'id, fingerprint, origin, status, category, deletedAt, updatedAt',
      stores: 'origin, updatedAt',
      settings: 'key',
      logs: 'id, timestamp, origin, status',
    });
  }
}

export const db = new OneBagDatabase();

const syncChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('onebag-sync') : null;

export function notifySync(): void {
  syncChannel?.postMessage({ type: 'DB_UPDATED', at: Date.now() });
}

export async function getSettings(): Promise<OneBagSettings> {
  const row = await db.settings.get('singleton');
  return row ? { ...DEFAULT_SETTINGS, ...row.value } : { ...DEFAULT_SETTINGS, deviceId: makeId().slice(0, 12) };
}

export async function saveSettings(patch: Partial<OneBagSettings>): Promise<OneBagSettings> {
  const current = await getSettings();
  const next = { ...current, ...patch };
  await db.settings.put({ key: 'singleton', value: next });
  notifySync();
  return next;
}

export async function upsertCapturedProduct(payload: {
  candidate: ExtractedProductCandidate;
  storeName?: string | null;
  logoDataUrl?: string | null;
  platform?: PlatformKind;
  cartUrl?: string | null;
}): Promise<{ item: CartItemRecord; merged: boolean; previousQty: number }> {
  const settings = await getSettings();
  const c = payload.candidate;
  const now = Date.now();
  const origin = c.origin;

  // Ensure store record exists
  const existingStore = await db.stores.get(origin);
  if (existingStore?.ignored) {
    throw new Error('Store is paused by user.');
  }

  const displayName = payload.storeName?.trim() || existingStore?.displayName || domainToDisplayName(origin);
  const storeRecord: StoreRecord = {
    origin,
    displayName,
    logoDataUrl: payload.logoDataUrl || existingStore?.logoDataUrl || null,
    monogramColor: existingStore?.monogramColor || pickMonogramColor(origin),
    platform: payload.platform || existingStore?.platform || 'custom',
    syncMode: (payload.platform || existingStore?.platform) === 'shopify' ? 'live-api' : 'capture-only',
    cartUrl: safeHttpUrl(payload.cartUrl) ?? safeHttpUrl(existingStore?.cartUrl) ?? safeHttpUrl(`${origin}/cart`),
    allowlisted: existingStore?.allowlisted,
    ignored: existingStore?.ignored,
    updatedAt: now,
  };
  await db.stores.put(storeRecord);

  const fingerprint = buildItemFingerprint(origin, c.productUrl, c.variantLabel, c.sku);
  const existing = await db.items.where('fingerprint').equals(fingerprint).first();

  if (existing && !existing.deletedAt && existing.status === 'in_bag') {
    const previousQty = existing.quantity;
    const addQty = Math.min(99, Math.max(1, Math.round(Number(c.quantity ?? 1) || 1)));
    const nextQty = Math.min(99, existing.quantity + addQty);
    const safePrice = c.priceMinor && Number.isFinite(c.priceMinor) && c.priceMinor > 0 ? Math.round(c.priceMinor) : existing.priceMinor;
    const cleanImg = c.imageUrl && !/no[-_]?image|blank\.gif/i.test(c.imageUrl) ? c.imageUrl : null;
    const updated: CartItemRecord = {
      ...existing,
      quantity: nextQty,
      priceMinor: safePrice,
      imageUrl: existing.imageUrl || safeHttpUrl(cleanImg) || (cleanImg?.startsWith('data:image/') ? cleanImg : null),
      updatedAt: now,
    };
    await db.items.put(updated);
    await appendLog({
      origin,
      source: c.source,
      status: 'merged',
      detail: `${updated.title} (qty → ${nextQty})`,
      confidence: c.confidence,
    });
    notifySync();
    await updateExtensionBadge();
    return { item: updated, merged: true, previousQty };
  }

  const title = c.title?.trim() || 'Untitled item';
  const cat = categorizeProduct({
    title,
    schemaCategory: c.schemaCategory,
    breadcrumbs: c.breadcrumbs,
    variantLabel: c.variantLabel,
    productUrl: c.productUrl,
  });
  const safeProductUrl = safeHttpUrl(c.productUrl) ?? safeHttpUrl(origin) ?? 'https://onebag.local/';
  const cleanCandidateImg = c.imageUrl && !/no[-_]?image|blank\.gif/i.test(c.imageUrl) ? c.imageUrl : null;
  const safeImageUrl = cleanCandidateImg?.startsWith('data:image/') ? cleanCandidateImg : safeHttpUrl(cleanCandidateImg);
  const clampedPriceMinor =
    c.priceMinor && Number.isFinite(c.priceMinor) && c.priceMinor > 0 ? Math.round(c.priceMinor) : 0;
  const clampedQty = Math.min(99, Math.max(1, Math.round(Number(c.quantity ?? 1) || 1)));
  const unitSize = parseUnitSize(`${title} ${c.variantLabel ?? ''}`);
  const currency = (c.currency || settings.displayCurrency).toUpperCase();
  const fabric = parseFabric(c.specsText || c.description, title, clampedPriceMinor, currency);
  // Do NOT scan marketing description prose into detectActives — avoids false SPF tags on exfoliating acids!
  const actives = detectActives(`${title} ${c.ingredientsRaw ?? ''}`);

  const record: CartItemRecord = {
    id: makeId(),
    fingerprint,
    origin,
    productUrl: safeProductUrl,
    title,
    brand: c.brand || null,
    imageUrl: safeImageUrl,
    variantLabel: c.variantLabel || null,
    priceMinor: clampedPriceMinor,
    mrpMinor: c.mrpMinor && Number.isFinite(c.mrpMinor) && c.mrpMinor > clampedPriceMinor ? Math.round(c.mrpMinor) : null,
    currency,
    quantity: clampedQty,
    category: cat.category,
    subCategory: cat.subCategory,
    gtin: c.gtin ?? null,
    unitSize,
    fabric,
    ingredientsRaw: c.ingredientsRaw ?? null,
    detectedActives: actives,
    attributes: cat.attributes,
    alternateOffers: [],
    offersCheckedAt: null,
    estimatedWears: cat.category === 'skincare' || cat.category === 'makeup' ? 60 : 30,
    status: 'in_bag',
    captureSource: c.source,
    confidence: c.confidence,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    deviceId: settings.deviceId,
  };

  await db.items.put(record);
  await appendLog({
    origin,
    source: c.source,
    status: 'captured',
    detail: record.title,
    confidence: c.confidence,
  });
  notifySync();
  await updateExtensionBadge();
  return { item: record, merged: false, previousQty: 0 };
}

export async function appendLog(entry: Omit<CaptureLogEntry, 'id' | 'timestamp'>): Promise<void> {
  await db.logs.put({
    ...entry,
    id: makeId(),
    timestamp: Date.now(),
  });
  // Keep latest 100 entries only
  const count = await db.logs.count();
  if (count > 100) {
    const oldest = await db.logs.orderBy('timestamp').limit(count - 100).primaryKeys();
    await db.logs.bulkDelete(oldest);
  }
}

export async function loadSampleBag(): Promise<void> {
  const settings = await getSettings();
  const { stores, items } = createSampleData(settings.deviceId);
  await db.transaction('rw', db.stores, db.items, async () => {
    await db.stores.bulkPut(stores);
    await db.items.bulkPut(items);
  });
  notifySync();
  await updateExtensionBadge();
}

export async function clearSampleBag(): Promise<void> {
  const sampleItems = await db.items.filter((i) => Boolean(i.isSample)).toArray();
  const sampleIds = sampleItems.map((i) => i.id);
  await db.items.bulkDelete(sampleIds);
  // Remove stores left empty
  const remainingOrigins = new Set((await db.items.filter((i) => !i.deletedAt).toArray()).map((i) => i.origin));
  const stores = await db.stores.toArray();
  const orphanOrigins = stores.filter((s) => !remainingOrigins.has(s.origin) && !s.allowlisted && !s.ignored).map((s) => s.origin);
  await db.stores.bulkDelete(orphanOrigins);
  notifySync();
  await updateExtensionBadge();
}

export async function deleteAllData(): Promise<void> {
  await db.transaction('rw', db.items, db.stores, db.logs, async () => {
    await db.items.clear();
    await db.stores.clear();
    await db.logs.clear();
  });
  notifySync();
  await updateExtensionBadge();
}

export async function updateExtensionBadge(): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.action?.setBadgeText) return;
  const active = await db.items.filter((i) => i.status === 'in_bag' && !i.deletedAt).toArray();
  const total = active.reduce((s, i) => s + i.quantity, 0);
  await chrome.action.setBadgeText({ text: total > 0 ? String(total) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#1F1B16' });
}

export async function exportBackupJson(): Promise<string> {
  const [items, stores, settings] = await Promise.all([
    db.items.toArray(),
    db.stores.toArray(),
    getSettings(),
  ]);
  // Strip API keys from exported backup JSON for safety
  const safeSettings = {
    ...settings,
    serpApiKey: '',
    serperApiKey: '',
    geminiApiKey: '',
    openaiApiKey: '',
  };
  return JSON.stringify({ schemaVersion: 1, exportedAt: Date.now(), items, stores, settings: safeSettings }, null, 2);
}

export async function importBackupJson(raw: string): Promise<void> {
  const parsed = JSON.parse(raw) as {
    items?: CartItemRecord[];
    stores?: StoreRecord[];
    settings?: Partial<OneBagSettings>;
  };
  if (!Array.isArray(parsed.items)) throw new Error('Invalid backup file: missing items array.');
  if (parsed.items.length > 5000) throw new Error('Backup too large (max 5,000 items).');

  const cleanItems: CartItemRecord[] = parsed.items
    .filter((i): i is CartItemRecord => Boolean(i && typeof i.id === 'string' && typeof i.title === 'string'))
    .map((i) => ({
      ...i,
      productUrl: safeHttpUrl(i.productUrl) ?? 'https://onebag.local/',
      imageUrl: i.imageUrl?.startsWith('data:image/') ? i.imageUrl : safeHttpUrl(i.imageUrl),
      priceMinor: Number.isFinite(i.priceMinor) && i.priceMinor >= 0 ? Math.round(i.priceMinor) : 0,
      quantity: Math.min(99, Math.max(1, Math.round(Number(i.quantity) || 1))),
      alternateOffers: Array.isArray(i.alternateOffers)
        ? i.alternateOffers
            .filter((o) => Boolean(o && safeHttpUrl(o.url)))
            .map((o) => ({ ...o, url: safeHttpUrl(o.url)! }))
        : [],
    }));

  const cleanStores: StoreRecord[] = Array.isArray(parsed.stores)
    ? parsed.stores
        .filter((s): s is StoreRecord => Boolean(s && safeHttpUrl(s.origin)))
        .map((s) => ({
          ...s,
          cartUrl: safeHttpUrl(s.cartUrl),
          logoDataUrl: s.logoDataUrl?.startsWith('data:image/') ? s.logoDataUrl : safeHttpUrl(s.logoDataUrl),
        }))
    : [];

  await db.transaction('rw', db.items, db.stores, async () => {
    if (cleanStores.length > 0) await db.stores.bulkPut(cleanStores);
    await db.items.bulkPut(cleanItems);
  });
  if (parsed.settings && typeof parsed.settings === 'object') {
    const allowedCurrencies = new Set(['INR', 'USD', 'EUR', 'GBP', 'AED', 'JPY']);
    const allowedRegions = new Set(['in', 'us', 'gb', 'eu']);
    const s = parsed.settings;
    await saveSettings({
      ...(s.displayCurrency && allowedCurrencies.has(s.displayCurrency) ? { displayCurrency: s.displayCurrency } : {}),
      ...(s.region && allowedRegions.has(s.region) ? { region: s.region } : {}),
      ...(s.monthlyBudgetMinor === null || (typeof s.monthlyBudgetMinor === 'number' && Number.isFinite(s.monthlyBudgetMinor) && s.monthlyBudgetMinor > 0)
        ? { monthlyBudgetMinor: s.monthlyBudgetMinor === null ? null : Math.round(s.monthlyBudgetMinor) }
        : {}),
      ...(typeof s.showCaptureToast === 'boolean' ? { showCaptureToast: s.showCaptureToast } : {}),
      ...(typeof s.cacheThumbnails === 'boolean' ? { cacheThumbnails: s.cacheThumbnails } : {}),
    });
  }
  notifySync();
  await updateExtensionBadge();
}
