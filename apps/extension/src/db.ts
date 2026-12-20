import Dexie, { type Table } from 'dexie';
import {
  DEFAULT_SETTINGS,
  buildItemFingerprint,
  buildProductGroupKey,
  categorizeProduct,
  createSampleData,
  detectActives,
  doesVariantLabelMatch,
  domainToDisplayName,
  formatVariantSummary,
  isAuthoritativeFullSnapshot,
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
  previousPriceMinor?: number;
}

export async function upsertCapturedProduct(payload: {
  candidate: ExtractedProductCandidate;
  storeName?: string | null;
  logoDataUrl?: string | null;
  platform?: PlatformKind;
  cartUrl?: string | null;
}): Promise<{
  item: CartItemRecord;
  merged: boolean;
  previousQty: number;
  undo: CaptureUndoInfo;
  previousItemSnapshot?: CartItemRecord;
}> {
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
    const previousItemSnapshot = structuredClone(existing);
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
      const prevVPrice = existingVariants[matchIdx]!.priceMinor;
      existingVariants[matchIdx] = {
        ...existingVariants[matchIdx]!,
        quantity: Math.min(99, prevVQty + addQty),
        priceMinor: clampedPriceMinor > 0 ? clampedPriceMinor : prevVPrice,
      };
      undo = {
        mode: 'decrement-variant',
        variantLabel: existingVariants[matchIdx]!.label,
        previousQty: prevVQty,
        previousPriceMinor: prevVPrice,
      };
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
    return { item: updated, merged: true, previousQty, undo, previousItemSnapshot };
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

/** Revert a single capture toast action using soft-delete tombstones and prior variant price/qty. */
export async function undoCapturedItem(
  itemId: string,
  undo?: CaptureUndoInfo,
  merged = false,
  previousQty?: number,
): Promise<void> {
  const now = Date.now();
  if (undo?.mode === 'remove-variant' && undo.variantLabel) {
    await updateItemVariantQty(itemId, undo.variantLabel, 0);
  } else if (undo?.mode === 'decrement-variant' && undo.variantLabel && typeof undo.previousQty === 'number') {
    const item = await db.items.get(itemId);
    if (item && item.variants && item.variants.length > 0) {
      const vKey = undo.variantLabel.toLowerCase().replace(/\s+/g, ' ').trim();
      const nextVariants = item.variants.map((v) =>
        v.label.toLowerCase().replace(/\s+/g, ' ').trim() === vKey
          ? {
              ...v,
              quantity: Math.min(99, Math.max(1, Math.round(undo.previousQty!))),
              priceMinor:
                typeof undo.previousPriceMinor === 'number' && undo.previousPriceMinor > 0
                  ? Math.round(undo.previousPriceMinor)
                  : v.priceMinor,
            }
          : { ...v },
      );
      await db.items.update(itemId, {
        variants: nextVariants,
        variantLabel: formatVariantSummary(nextVariants),
        quantity: nextVariants.reduce((s, v) => s + v.quantity, 0),
        priceMinor: nextVariants[0]!.priceMinor,
        updatedAt: now,
      });
    } else {
      await updateItemVariantQty(itemId, undo.variantLabel, undo.previousQty);
    }
  } else if (merged && typeof previousQty === 'number' && previousQty >= 1) {
    await db.items.update(itemId, { quantity: Math.min(99, Math.round(previousQty)), updatedAt: now });
  } else {
    await db.items.update(itemId, { deletedAt: now, updatedAt: now });
  }
  notifySync();
  await updateExtensionBadge();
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

export interface SyncChangeResult {
  changedCount: number;
  removedItems: number;
  updatedQty: number;
  restoreRecords: CartItemRecord[];
  summary: string | null;
}

function norm(s: string | null | undefined): string {
  return (s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function itemMatchesTarget(
  item: CartItemRecord,
  target: { sku?: string | null; title?: string | null; productUrl?: string | null; variantLabel?: string | null },
): { matched: boolean; variantIdx: number | null } {
  const tSku = norm(target.sku);
  const tGroup = target.productUrl ? buildProductGroupKey(item.origin, target.productUrl) : null;
  const tBase = target.title ? norm(splitVariantTitleSuffix(target.title, target.variantLabel).baseTitle) : '';
  const tVar = norm(target.variantLabel);
  const itemBase = norm(splitVariantTitleSuffix(item.title, item.variantLabel).baseTitle);

  const variants = item.variants && item.variants.length > 0 ? item.variants : null;

  // 1. Exact SKU / variant_id match inside multi-variant lines
  if (tSku && variants) {
    const vIdx = variants.findIndex((v) => norm(v.sku) === tSku);
    if (vIdx >= 0) return { matched: true, variantIdx: vIdx };
  }

  // 2. Strict product group key (URL ignoring ?variant=) or exact normalized base title match
  // (avoids colliding "Classic Hoodie" against "Classic Hoodie Zip")
  const productMatches =
    Boolean(tGroup && (item.productGroupKey || buildProductGroupKey(item.origin, item.productUrl)) === tGroup) ||
    Boolean(tBase && itemBase && itemBase === tBase);

  if (!productMatches) return { matched: false, variantIdx: null };

  if (variants && tVar) {
    const vIdx = variants.findIndex((v) => doesVariantLabelMatch(v.label, tVar));
    if (vIdx >= 0) return { matched: true, variantIdx: vIdx };
    // Never delete the whole multi-variant card when a specific target variant wasn't found
    if (variants.length > 1) return { matched: false, variantIdx: null };
  }
  return { matched: true, variantIdx: null };
}

/**
 * Reconcile OneBag's active in_bag non-sample items for ONE store against an authoritative
 * live cart snapshot (Shopify /cart.js, /cart/change.js, /cart/update.js, /cart/clear.js, WooCommerce Store API).
 */
export async function reconcileStoreCartSnapshot(
  origin: string,
  snapshotItems: ExtractedProductCandidate[],
  expectedTotalCount?: number,
): Promise<SyncChangeResult> {
  if (!isAuthoritativeFullSnapshot(snapshotItems, expectedTotalCount)) {
    return { changedCount: 0, removedItems: 0, updatedQty: 0, restoreRecords: [], summary: null };
  }

  const active = await db.items
    .where('origin')
    .equals(origin)
    .filter((i) => !i.deletedAt && i.status === 'in_bag' && !i.isSample)
    .toArray();
  if (active.length === 0) {
    return { changedCount: 0, removedItems: 0, updatedQty: 0, restoreRecords: [], summary: null };
  }

  const now = Date.now();
  const restoreRecords: CartItemRecord[] = [];
  const toPut: CartItemRecord[] = [];
  let removedItems = 0;
  let updatedQty = 0;

  // Build normalized snapshot entries
  const snapEntries = snapshotItems.map((s) => {
    const split = splitVariantTitleSuffix(s.title ?? '', s.variantLabel);
    return {
      sku: norm(s.sku),
      groupKey: buildProductGroupKey(origin, s.productUrl),
      baseTitle: norm(split.baseTitle),
      variantLabel: norm(split.extractedVariant || s.variantLabel || 'Standard'),
      rawVariantLabel: split.extractedVariant || s.variantLabel || 'Standard',
      quantity: Math.max(0, Math.min(99, Math.round(s.quantity ?? 1))),
      priceMinor: s.priceMinor && Number.isFinite(s.priceMinor) && s.priceMinor > 0 ? Math.round(s.priceMinor) : 0,
    };
  });
  const usedSnapIdx = new Set<number>();

  for (const item of active) {
    const itemGroup = item.productGroupKey || buildProductGroupKey(item.origin, item.productUrl);
    const itemBase = norm(splitVariantTitleSuffix(item.title, item.variantLabel).baseTitle);
    const hasMulti = Boolean(item.variants && item.variants.length > 0);
    const lines: ItemVariantLine[] = hasMulti
      ? item.variants!.map((v) => ({ ...v }))
      : [
          {
            label: splitVariantTitleSuffix(item.title, item.variantLabel).extractedVariant || item.variantLabel || 'Standard',
            quantity: item.quantity,
            priceMinor: item.priceMinor,
          },
        ];

    const keptLines: ItemVariantLine[] = [];
    let itemChanged = false;

    for (const line of lines) {
      const lSku = norm(line.sku);
      const lVar = norm(line.label).replace(/^size\s+/i, '');
      const sameProductSnapIndices = snapEntries
        .map((s, idx) => ({ s, idx }))
        .filter(({ s, idx }) => !usedSnapIdx.has(idx) && (s.groupKey === itemGroup || (itemBase && s.baseTitle && s.baseTitle === itemBase)));

      // Pass 1: exact SKU match across unused snapshot lines
      let matchIdx = -1;
      if (lSku) {
        matchIdx = snapEntries.findIndex((s, idx) => !usedSnapIdx.has(idx) && s.sku && s.sku === lSku);
      }
      // Pass 2: exact variant label match within same product
      if (matchIdx < 0) {
        const hit = sameProductSnapIndices.find(({ s }) => {
          const sVar = s.variantLabel.replace(/^size\s+/i, '');
          if (lVar && sVar && lVar !== 'standard' && sVar !== 'standard') {
            return doesVariantLabelMatch(lVar, sVar) || doesVariantLabelMatch(sVar, lVar);
          }
          return lVar === 'standard' && sVar === 'standard';
        });
        if (hit) matchIdx = hit.idx;
      }
      // Pass 3: allow single 'standard' fallback ONLY when unambiguous (1 line & 1 snapshot entry for this product)
      if (matchIdx < 0 && lines.length === 1 && sameProductSnapIndices.length === 1) {
        const only = sameProductSnapIndices[0]!;
        const sVar = only.s.variantLabel.replace(/^size\s+/i, '');
        if (lVar === 'standard' || sVar === 'standard') {
          matchIdx = only.idx;
        }
      }

      const match = matchIdx >= 0 ? snapEntries[matchIdx]! : null;
      if (matchIdx >= 0) usedSnapIdx.add(matchIdx);

      if (!match || match.quantity <= 0) {
        itemChanged = true;
        removedItems += 1;
        continue;
      }

      const nextPrice = match.priceMinor > 0 ? match.priceMinor : line.priceMinor;
      if (match.quantity !== line.quantity || nextPrice !== line.priceMinor) {
        itemChanged = true;
        updatedQty += 1;
      }
      keptLines.push({
        ...line,
        quantity: match.quantity,
        priceMinor: nextPrice,
        sku: line.sku || match.sku || null,
      });
    }

    if (!itemChanged) continue;
    restoreRecords.push(structuredClone(item));

    if (keptLines.length === 0) {
      toPut.push({ ...item, deletedAt: now, updatedAt: now });
    } else {
      const totalQty = keptLines.reduce((s, v) => s + v.quantity, 0);
      const singleStd = keptLines.length === 1 && keptLines[0]!.label === 'Standard';
      toPut.push({
        ...item,
        variants: singleStd ? undefined : keptLines,
        variantLabel: singleStd ? null : formatVariantSummary(keptLines),
        quantity: totalQty,
        priceMinor: keptLines[0]!.priceMinor,
        updatedAt: now,
      });
    }
  }

  if (toPut.length === 0) {
    return { changedCount: 0, removedItems: 0, updatedQty: 0, restoreRecords: [], summary: null };
  }

  await db.items.bulkPut(toPut);
  await appendLog({
    origin,
    source: 'network',
    status: 'merged',
    detail: `Cart synced: ${removedItems} removed, ${updatedQty} updated`,
  });
  notifySync();
  await updateExtensionBadge();

  const summary =
    removedItems > 0 && updatedQty === 0
      ? snapshotItems.length === 0
        ? `Cleared ${removedItems} item${removedItems === 1 ? '' : 's'} from ${domainToDisplayName(origin)}`
        : `Removed ${removedItems} item${removedItems === 1 ? '' : 's'} from OneBag`
      : `Synced ${domainToDisplayName(origin)} cart`;

  return { changedCount: toPut.length, removedItems, updatedQty, restoreRecords, summary };
}

/** Remove one item, one specific variant, or clear all non-sample in_bag items for an origin. */
export async function removeFromStoreCart(
  origin: string,
  target: {
    sku?: string | null;
    title?: string | null;
    productUrl?: string | null;
    variantLabel?: string | null;
    removeAll?: boolean;
    decrementOnly?: boolean;
  },
): Promise<SyncChangeResult> {
  const active = await db.items
    .where('origin')
    .equals(origin)
    .filter((i) => !i.deletedAt && i.status === 'in_bag' && !i.isSample)
    .toArray();
  if (active.length === 0) {
    return { changedCount: 0, removedItems: 0, updatedQty: 0, restoreRecords: [], summary: null };
  }

  const now = Date.now();
  if (target.removeAll) {
    const restoreRecords = active.map((i) => structuredClone(i));
    await db.items.bulkPut(active.map((i) => ({ ...i, deletedAt: now, updatedAt: now })));
    await appendLog({ origin, source: 'network', status: 'merged', detail: `Cleared ${active.length} items from cart` });
    notifySync();
    await updateExtensionBadge();
    return {
      changedCount: active.length,
      removedItems: active.length,
      updatedQty: 0,
      restoreRecords,
      summary: `Cleared ${active.length} item${active.length === 1 ? '' : 's'} from ${domainToDisplayName(origin)}`,
    };
  }

  for (const item of active) {
    const { matched, variantIdx } = itemMatchesTarget(item, target);
    if (!matched) continue;
    const restoreRecords = [structuredClone(item)];

    if (variantIdx !== null && item.variants && item.variants.length > 0) {
      const nextVariants = item.variants.map((v) => ({ ...v }));
      const cur = nextVariants[variantIdx]!;
      if (target.decrementOnly && cur.quantity > 1) {
        nextVariants[variantIdx] = { ...cur, quantity: cur.quantity - 1 };
      } else {
        nextVariants.splice(variantIdx, 1);
      }

      if (nextVariants.length === 0) {
        await db.items.update(item.id, { deletedAt: now, updatedAt: now });
      } else {
        const singleStd = nextVariants.length === 1 && nextVariants[0]!.label === 'Standard';
        await db.items.update(item.id, {
          variants: singleStd ? undefined : nextVariants,
          variantLabel: singleStd ? null : formatVariantSummary(nextVariants),
          quantity: nextVariants.reduce((s, v) => s + v.quantity, 0),
          priceMinor: nextVariants[0]!.priceMinor,
          updatedAt: now,
        });
      }
      notifySync();
      await updateExtensionBadge();
      return {
        changedCount: 1,
        removedItems: target.decrementOnly && cur.quantity > 1 ? 0 : 1,
        updatedQty: target.decrementOnly && cur.quantity > 1 ? 1 : 0,
        restoreRecords,
        summary:
          target.decrementOnly && cur.quantity > 1
            ? `Updated ${item.title} (${cur.label} → ${cur.quantity - 1})`
            : `Removed ${cur.label} of ${item.title.slice(0, 24)}`,
      };
    }

    if (target.decrementOnly && item.quantity > 1) {
      await db.items.update(item.id, { quantity: item.quantity - 1, updatedAt: now });
      notifySync();
      await updateExtensionBadge();
      return {
        changedCount: 1,
        removedItems: 0,
        updatedQty: 1,
        restoreRecords,
        summary: `Updated ${item.title.slice(0, 26)} (qty → ${item.quantity - 1})`,
      };
    }

    await db.items.update(item.id, { deletedAt: now, updatedAt: now });
    await appendLog({ origin, source: 'network', status: 'merged', detail: `Removed ${item.title} (synced from store)` });
    notifySync();
    await updateExtensionBadge();
    return {
      changedCount: 1,
      removedItems: 1,
      updatedQty: 0,
      restoreRecords,
      summary: `Removed ${item.title.slice(0, 28)}`,
    };
  }

  return { changedCount: 0, removedItems: 0, updatedQty: 0, restoreRecords: [], summary: null };
}

/** Update exact quantity from a targeted store PATCH/PUT cart update. */
export async function updateStoreCartItemQty(
  origin: string,
  target: { sku?: string | null; title?: string | null; productUrl?: string | null; variantLabel?: string | null },
  quantity: number,
): Promise<SyncChangeResult> {
  if (quantity <= 0) return removeFromStoreCart(origin, target);
  const active = await db.items
    .where('origin')
    .equals(origin)
    .filter((i) => !i.deletedAt && i.status === 'in_bag' && !i.isSample)
    .toArray();
  const clamped = Math.min(99, Math.max(1, Math.round(quantity)));

  for (const item of active) {
    const { matched, variantIdx } = itemMatchesTarget(item, target);
    if (!matched) continue;
    const restoreRecords = [structuredClone(item)];
    if (variantIdx !== null && item.variants) {
      const nextVariants = item.variants.map((v, idx) => (idx === variantIdx ? { ...v, quantity: clamped } : { ...v }));
      await db.items.update(item.id, {
        variants: nextVariants,
        quantity: nextVariants.reduce((s, v) => s + v.quantity, 0),
        updatedAt: Date.now(),
      });
    } else {
      await db.items.update(item.id, { quantity: clamped, updatedAt: Date.now() });
    }
    notifySync();
    await updateExtensionBadge();
    return {
      changedCount: 1,
      removedItems: 0,
      updatedQty: 1,
      restoreRecords,
      summary: `Updated ${item.title.slice(0, 26)} (qty → ${clamped})`,
    };
  }
  return { changedCount: 0, removedItems: 0, updatedQty: 0, restoreRecords: [], summary: null };
}

/** When user completes checkout (/thank_you, /order-confirmed), mark items purchased instead of deleting them. */
export async function markStorePurchasedOnThankYou(origin: string): Promise<SyncChangeResult> {
  const active = await db.items
    .where('origin')
    .equals(origin)
    .filter((i) => !i.deletedAt && i.status === 'in_bag' && !i.isSample)
    .toArray();
  if (active.length === 0) {
    return { changedCount: 0, removedItems: 0, updatedQty: 0, restoreRecords: [], summary: null };
  }
  const restoreRecords = active.map((i) => structuredClone(i));
  const now = Date.now();
  await db.items.bulkPut(active.map((i) => ({ ...i, status: 'purchased' as const, updatedAt: now })));
  await appendLog({ origin, source: 'network', status: 'merged', detail: `Order completed: marked ${active.length} bought` });
  notifySync();
  await updateExtensionBadge();
  return {
    changedCount: active.length,
    removedItems: 0,
    updatedQty: active.length,
    restoreRecords,
    summary: `Marked ${active.length} ${domainToDisplayName(origin)} item${active.length === 1 ? '' : 's'} as bought`,
  };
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
