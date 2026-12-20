import Dexie, { type Table } from 'dexie';
import {
  DEFAULT_SETTINGS,
  buildItemFingerprint,
  buildProductGroupKey,
  categorizeProduct,
  createSampleData,
  detectActives,
  domainToDisplayName,
  formatVariantSummary,
  makeId,
  parseFabric,
  parseUnitSize,
  pickMonogramColor,
  safeHttpUrl,
  splitVariantTitleSuffix,
  type CaptureLogEntry,
  type CartItemRecord,
  type ExtractedProductCandidate,
  type ItemVariantLine,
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

export interface CaptureUndoInfo {
  mode: 'delete' | 'decrement-variant' | 'remove-variant';
  variantLabel?: string;
  previousQty?: number;
}

export async function upsertCapturedProduct(payload: {
  candidate: ExtractedProductCandidate;
  storeName?: string | null;
  logoDataUrl?: string | null;
  platform?: PlatformKind;
  cartUrl?: string | null;
}): Promise<{ item: CartItemRecord; merged: boolean; previousQty: number; undo: CaptureUndoInfo }> {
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

  const safeProductUrl = safeHttpUrl(c.productUrl) ?? safeHttpUrl(origin) ?? 'https://onebag.local/';
  const rawTitle = c.title?.trim() || 'Untitled item';
  const { baseTitle, extractedVariant } = splitVariantTitleSuffix(rawTitle, c.variantLabel);
  const resolvedTitle = baseTitle || rawTitle;
  const variantText = extractedVariant || c.variantLabel?.trim() || 'Standard';
  const groupKey = buildProductGroupKey(origin, safeProductUrl);
  const fingerprint = buildItemFingerprint(origin, safeProductUrl, variantText, c.sku);
  const addQty = Math.min(99, Math.max(1, Math.round(Number(c.quantity ?? 1) || 1)));
  const clampedPriceMinor =
    c.priceMinor && Number.isFinite(c.priceMinor) && c.priceMinor > 0 ? Math.round(c.priceMinor) : 0;

  // Find existing active product by exact fingerprint OR same productGroupKey OR same store + normalized base title
  const activeSameOrigin = await db.items
    .where('origin')
    .equals(origin)
    .filter((i) => !i.deletedAt && i.status === 'in_bag')
    .toArray();
  const normalizedBase = resolvedTitle.toLowerCase().replace(/\s+/g, ' ').trim();
  const existing = activeSameOrigin.find((i) => {
    if (i.fingerprint === fingerprint) return true;
    const iKey = i.productGroupKey || buildProductGroupKey(i.origin, i.productUrl);
    if (iKey === groupKey) return true;
    const iBase = splitVariantTitleSuffix(i.title, i.variantLabel).baseTitle.toLowerCase().replace(/\s+/g, ' ').trim();
    return Boolean(normalizedBase && iBase === normalizedBase && normalizedBase !== 'untitled item');
  });

  if (existing) {
    const previousQty = existing.quantity;
    const existingVariants: ItemVariantLine[] =
      existing.variants && existing.variants.length > 0
        ? existing.variants.map((v) => ({ ...v }))
        : [
            {
              label: splitVariantTitleSuffix(existing.title, existing.variantLabel).extractedVariant || existing.variantLabel || 'Standard',
              quantity: existing.quantity,
              priceMinor: existing.priceMinor,
            },
          ];

    const vKey = variantText.toLowerCase().replace(/\s+/g, ' ').trim();
    const matchIdx = existingVariants.findIndex(
      (v) => v.label.toLowerCase().replace(/\s+/g, ' ').trim() === vKey,
    );

    let undo: CaptureUndoInfo;
    if (matchIdx >= 0) {
      const prevVQty = existingVariants[matchIdx]!.quantity;
      existingVariants[matchIdx] = {
        ...existingVariants[matchIdx]!,
        quantity: Math.min(99, prevVQty + addQty),
        priceMinor: clampedPriceMinor > 0 ? clampedPriceMinor : existingVariants[matchIdx]!.priceMinor,
      };
      undo = { mode: 'decrement-variant', variantLabel: existingVariants[matchIdx]!.label, previousQty: prevVQty };
    } else {
      existingVariants.push({
        label: variantText,
        quantity: addQty,
        priceMinor: clampedPriceMinor > 0 ? clampedPriceMinor : existing.priceMinor,
        sku: c.sku ?? null,
      });
      undo = { mode: 'remove-variant', variantLabel: variantText };
    }

    const totalQty = Math.min(99, existingVariants.reduce((s, v) => s + v.quantity, 0));
    const displayPrice = existingVariants[0]?.priceMinor ?? existing.priceMinor;
    const cleanImg = c.imageUrl && !/no[-_]?image|blank\.gif/i.test(c.imageUrl) ? c.imageUrl : null;
    const updated: CartItemRecord = {
      ...existing,
      productGroupKey: groupKey,
      title: existingVariants.length > 1 ? resolvedTitle : existing.title,
      quantity: totalQty,
      priceMinor: displayPrice,
      variantLabel: formatVariantSummary(existingVariants),
      variants: existingVariants,
      imageUrl: existing.imageUrl || safeHttpUrl(cleanImg) || (cleanImg?.startsWith('data:image/') ? cleanImg : null),
      updatedAt: now,
    };
    await db.items.put(updated);
    await appendLog({
      origin,
      source: c.source,
      status: 'merged',
      detail: `${updated.title} (${updated.variantLabel} · qty ${totalQty})`,
      confidence: c.confidence,
    });
    notifySync();
    await updateExtensionBadge();
    return { item: updated, merged: true, previousQty, undo };
  }

  const title = resolvedTitle;
  const cat = categorizeProduct({
    title,
    schemaCategory: c.schemaCategory,
    breadcrumbs: c.breadcrumbs,
    variantLabel: extractedVariant,
    productUrl: safeProductUrl,
  });
  const cleanCandidateImg = c.imageUrl && !/no[-_]?image|blank\.gif/i.test(c.imageUrl) ? c.imageUrl : null;
  const safeImageUrl = cleanCandidateImg?.startsWith('data:image/') ? cleanCandidateImg : safeHttpUrl(cleanCandidateImg);
  const clampedQty = addQty;
  const unitSize = parseUnitSize(`${title} ${extractedVariant ?? ''}`);
  const currency = (c.currency || settings.displayCurrency).toUpperCase();
  const fabric = parseFabric(c.specsText || c.description, title, clampedPriceMinor, currency);
  // Do NOT scan marketing description prose into detectActives — avoids false SPF tags on exfoliating acids!
  const actives = detectActives(`${title} ${c.ingredientsRaw ?? ''}`);

  const initialVariants: ItemVariantLine[] | undefined = extractedVariant
    ? [{ label: extractedVariant, quantity: clampedQty, priceMinor: clampedPriceMinor, sku: c.sku ?? null }]
    : undefined;

  const record: CartItemRecord = {
    id: makeId(),
    fingerprint,
    productGroupKey: groupKey,
    origin,
    productUrl: safeProductUrl,
    title,
    brand: c.brand || null,
    imageUrl: safeImageUrl,
    variantLabel: extractedVariant || null,
    variants: initialVariants,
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
  return { item: record, merged: false, previousQty: 0, undo: { mode: 'delete' } };
}

/** Update or remove one specific size/variant inside a multi-size product card. */
export async function updateItemVariantQty(itemId: string, variantLabel: string, nextQty: number): Promise<void> {
  const item = await db.items.get(itemId);
  if (!item) return;
  const variants: ItemVariantLine[] =
    item.variants && item.variants.length > 0
      ? item.variants.map((v) => ({ ...v }))
      : [{ label: item.variantLabel || 'Standard', quantity: item.quantity, priceMinor: item.priceMinor }];

  const vKey = variantLabel.toLowerCase().replace(/\s+/g, ' ').trim();
  const idx = variants.findIndex((v) => v.label.toLowerCase().replace(/\s+/g, ' ').trim() === vKey);
  if (idx < 0) return;

  if (nextQty <= 0) {
    variants.splice(idx, 1);
  } else {
    variants[idx] = { ...variants[idx]!, quantity: Math.min(99, Math.round(nextQty)) };
  }

  if (variants.length === 0) {
    await db.items.update(itemId, { deletedAt: Date.now(), updatedAt: Date.now() });
  } else {
    const totalQty = variants.reduce((s, v) => s + v.quantity, 0);
    await db.items.update(itemId, {
      variants: variants.length === 1 && variants[0]!.label === 'Standard' ? undefined : variants,
      variantLabel: variants.length === 1 && variants[0]!.label === 'Standard' ? null : formatVariantSummary(variants),
      quantity: totalQty,
      priceMinor: variants[0]!.priceMinor,
      updatedAt: Date.now(),
    });
  }
  notifySync();
  await updateExtensionBadge();
}

/** Collapse any previously captured separate-card duplicate sizes of the same product into one multi-size card. */
export async function consolidateExistingBagVariants(): Promise<number> {
  const active = await db.items.filter((i) => !i.deletedAt && i.status === 'in_bag').toArray();
  const buckets = new Map<string, CartItemRecord[]>();
  for (const item of active) {
    const key = item.productGroupKey || buildProductGroupKey(item.origin, item.productUrl);
    const list = buckets.get(key) ?? [];
    list.push(item);
    buckets.set(key, list);
  }
  let mergedCount = 0;
  for (const [, group] of buckets) {
    if (group.length < 2) continue;
    const primary = [...group].sort((a, b) => a.createdAt - b.createdAt)[0]!;
    const mergedVariants: ItemVariantLine[] = [];
    for (const row of group) {
      const lines: ItemVariantLine[] =
        row.variants && row.variants.length > 0
          ? row.variants
          : [{ label: splitVariantTitleSuffix(row.title, row.variantLabel).extractedVariant || row.variantLabel || 'Standard', quantity: row.quantity, priceMinor: row.priceMinor }];
      for (const line of lines) {
        const lk = line.label.toLowerCase().replace(/\s+/g, ' ').trim();
        const found = mergedVariants.find((v) => v.label.toLowerCase().replace(/\s+/g, ' ').trim() === lk);
        if (found) found.quantity = Math.min(99, found.quantity + line.quantity);
        else mergedVariants.push({ ...line });
      }
    }
    const baseTitle = splitVariantTitleSuffix(primary.title, primary.variantLabel).baseTitle || primary.title;
    const totalQty = mergedVariants.reduce((s, v) => s + v.quantity, 0);
    await db.transaction('rw', db.items, async () => {
      await db.items.put({
        ...primary,
        title: baseTitle,
        productGroupKey: primary.productGroupKey || buildProductGroupKey(primary.origin, primary.productUrl),
        variants: mergedVariants,
        variantLabel: formatVariantSummary(mergedVariants),
        quantity: totalQty,
        priceMinor: mergedVariants[0]?.priceMinor ?? primary.priceMinor,
        updatedAt: Date.now(),
      });
      const extraIds = group.slice(1).map((x) => x.id);
      await db.items.bulkDelete(extraIds);
    });
    mergedCount += group.length - 1;
  }
  if (mergedCount > 0) {
    notifySync();
    await updateExtensionBadge();
  }
  return mergedCount;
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
