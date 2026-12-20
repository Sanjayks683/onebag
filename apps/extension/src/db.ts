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
}): Promise<{ item: CartItemRecord; merged: boolean }> {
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
    cartUrl: payload.cartUrl || existingStore?.cartUrl || `${origin}/cart`,
    allowlisted: existingStore?.allowlisted,
    ignored: existingStore?.ignored,
    updatedAt: now,
  };
  await db.stores.put(storeRecord);

  const fingerprint = buildItemFingerprint(origin, c.productUrl, c.variantLabel, c.sku);
  const existing = await db.items.where('fingerprint').equals(fingerprint).first();

  if (existing && !existing.deletedAt && existing.status === 'in_bag') {
    const nextQty = existing.quantity + Math.max(1, c.quantity ?? 1);
    const updated: CartItemRecord = {
      ...existing,
      quantity: nextQty,
      priceMinor: c.priceMinor && c.priceMinor > 0 ? c.priceMinor : existing.priceMinor,
      imageUrl: existing.imageUrl || c.imageUrl || null,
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
    return { item: updated, merged: true };
  }

  const title = c.title?.trim() || 'Untitled item';
  const cat = categorizeProduct({
    title,
    schemaCategory: c.schemaCategory,
    breadcrumbs: c.breadcrumbs,
    variantLabel: c.variantLabel,
  });
  const unitSize = parseUnitSize(`${title} ${c.variantLabel ?? ''}`);
  const currency = (c.currency || settings.displayCurrency).toUpperCase();
  const priceMinor = c.priceMinor && c.priceMinor > 0 ? c.priceMinor : 0;
  const fabric = parseFabric(c.specsText || c.description, title, priceMinor, currency);
  const actives = detectActives(`${title} ${c.ingredientsRaw ?? ''} ${c.description ?? ''}`);

  const record: CartItemRecord = {
    id: makeId(),
    fingerprint,
    origin,
    productUrl: c.productUrl,
    title,
    brand: c.brand || null,
    imageUrl: c.imageUrl || null,
    variantLabel: c.variantLabel || null,
    priceMinor,
    mrpMinor: c.mrpMinor ?? null,
    currency,
    quantity: Math.max(1, c.quantity ?? 1),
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
  return { item: record, merged: false };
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
  await db.transaction('rw', db.items, db.stores, async () => {
    if (Array.isArray(parsed.stores)) await db.stores.bulkPut(parsed.stores);
    await db.items.bulkPut(parsed.items!);
  });
  if (parsed.settings) await saveSettings(parsed.settings);
  notifySync();
  await updateExtensionBadge();
}
