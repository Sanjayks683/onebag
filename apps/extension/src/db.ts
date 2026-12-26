import Dexie, { type Table } from 'dexie';
import {
  DEFAULT_SETTINGS,
  PLACEHOLDER_ORIGIN,
  buildItemFingerprint,
  buildProductGroupKey,
  categorizeProduct,
  convertMinor,
  createSampleData,
  decryptBackupPayload,
  detectActives,
  doesVariantLabelMatch,
  domainToDisplayName,
  encryptBackupPayload,
  formatVariantSummary,
  isAuthoritativeFullSnapshot,
  isEncryptedBackup,
  isReturnDue,
  isSafeImageUrl,
  isSizeLabel,
  getPriceChangeMinor,
  isListingLikeUrl,
  isPlausiblePriceUpdate,
  makeId,
  mergeCandidates,
  parseFabric,
  parseUnitSize,
  pickMonogramColor,
  recordPricePoint,
  returnDeadline,
  safeHttpUrl,
  sanitizeImportedItem,
  sanitizeImportedStore,
  setRuntimeFxRates,
  sharesProductNumber,
  splitVariantTitleSuffix,
  t,
  variantLabelsOverlap,
  type AlternateOffer,
  type CartItemRecord,
  type CategoryId,
  type ExtractedProductCandidate,
  type ItemAvailability,
  type ItemVariantLine,
  type OneBagSettings,
  type PlatformKind,
  type PricePoint,
  type StoreRecord,
  type ThemePreference,
} from '@onebag/core';

export interface SettingsRow {
  key: 'singleton';
  value: OneBagSettings;
}

class OneBagDatabase extends Dexie {
  items!: Table<CartItemRecord, string>;
  stores!: Table<StoreRecord, string>;
  settings!: Table<SettingsRow, string>;

  constructor() {
    super('onebag_local_v1');
    this.version(1).stores({
      items: 'id, fingerprint, origin, status, category, deletedAt, updatedAt',
      stores: 'origin, updatedAt',
      settings: 'key',
      logs: 'id, timestamp, origin, status',
    });
    // The activity log is gone; this deletes what older versions had recorded
    this.version(2).stores({ logs: null });
  }
}

export const db = new OneBagDatabase();

const syncChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('onebag-sync') : null;

export function notifySync(): void {
  syncChannel?.postMessage({ type: 'DB_UPDATED', at: Date.now() });
}

function syncRuntimeFxRates(settings: OneBagSettings): void {
  setRuntimeFxRates(settings.liveFxRates && settings.fxCache?.rates ? settings.fxCache.rates : null);
}

export async function getSettings(): Promise<OneBagSettings> {
  const row = await db.settings.get('singleton');
  let resolved: OneBagSettings;
  if (row) {
    // Leave behind settings this version no longer has, such as keys for outside services
    const known = Object.entries(row.value).filter(([key]) => key in DEFAULT_SETTINGS);
    const merged = { ...DEFAULT_SETTINGS, theme: 'auto' as ThemePreference, ...Object.fromEntries(known) };
    if (!merged.theme) merged.theme = 'auto';
    resolved = merged;
  } else {
    resolved = { ...DEFAULT_SETTINGS, theme: 'auto', deviceId: makeId().slice(0, 12) };
  }
  syncRuntimeFxRates(resolved);
  return resolved;
}

export async function saveSettings(patch: Partial<OneBagSettings>): Promise<OneBagSettings> {
  const next = await db.transaction('rw', db.settings, async () => {
    const current = await getSettings();
    const merged: OneBagSettings = { ...current, ...patch };
    if (!merged.theme) merged.theme = 'auto';
    await db.settings.put({ key: 'singleton', value: merged });
    return merged;
  });
  syncRuntimeFxRates(next);
  notifySync();
  return next;
}

export interface CaptureUndoInfo {
  mode: 'delete' | 'decrement-variant' | 'remove-variant';
  variantLabel?: string;
  previousQty?: number;
  previousPriceMinor?: number;
}

const STANDARD = 'Standard';

function norm(s: string | null | undefined): string {
  return (s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Always derived fresh: keys stored by older versions could lump different products together. */
function groupKeyOf(item: Pick<CartItemRecord, 'origin' | 'productUrl' | 'title'>): string {
  return buildProductGroupKey(item.origin, item.productUrl, item.title);
}

/** Every item as a list of size/variant lines, whether or not it was stored with `variants`. */
function linesOf(item: CartItemRecord): ItemVariantLine[] {
  if (item.variants && item.variants.length > 1) return item.variants.map((v) => ({ ...v }));
  const only = item.variants?.[0];
  return [
    {
      label:
        only?.label || splitVariantTitleSuffix(item.title, item.variantLabel).extractedVariant || item.variantLabel || STANDARD,
      quantity: item.quantity,
      priceMinor: only?.priceMinor ?? item.priceMinor,
      addedPriceMinor: only?.addedPriceMinor ?? item.addedPriceMinor,
      sku: only?.sku ?? item.sku ?? null,
      inStoreCart: only?.inStoreCart ?? item.inStoreCart,
    },
  ];
}

/** The item fields derived from its lines, kept in step so quantity, price and totals can never disagree. */
function fieldsFromLines(
  lines: ItemVariantLine[],
): Pick<CartItemRecord, 'variants' | 'variantLabel' | 'quantity' | 'priceMinor' | 'addedPriceMinor' | 'sku' | 'inStoreCart'> {
  const single = lines.length === 1 ? lines[0]! : null;
  const plain = single?.label === STANDARD;
  return {
    variants: plain ? undefined : lines,
    variantLabel: plain ? null : formatVariantSummary(lines),
    quantity: lines.reduce((s, v) => s + v.quantity, 0),
    priceMinor: lines[0]!.priceMinor,
    addedPriceMinor: single?.addedPriceMinor,
    sku: single ? (single.sku ?? null) : null,
    inStoreCart: lines.some((v) => v.inStoreCart),
  };
}

/** Re-express an item's prices in another currency (the store switched region, or the shopper did). */
function linesInCurrency(lines: ItemVariantLine[], from: string, to: string): ItemVariantLine[] {
  if (from.toUpperCase() === to.toUpperCase()) return lines;
  return lines.map((v) => ({
    ...v,
    priceMinor: convertMinor(v.priceMinor, from, to),
    addedPriceMinor: v.addedPriceMinor ? convertMinor(v.addedPriceMinor, from, to) : undefined,
  }));
}

/** Give a line its new price while remembering what it cost when the shopper added it. */
function repriced(line: ItemVariantLine, priceMinor: number): ItemVariantLine {
  if (priceMinor <= 0) return line;
  return { ...line, priceMinor, addedPriceMinor: line.addedPriceMinor ?? (line.priceMinor > 0 ? line.priceMinor : priceMinor) };
}

const LIVE_API_PLATFORMS = new Set<PlatformKind>(['shopify', 'woocommerce', 'bigcommerce', 'magento']);

function withRecordedPrice(
  item: Pick<CartItemRecord, 'priceHistory' | 'priceMinor' | 'addedPriceMinor' | 'createdAt'>,
  nextPriceMinor: number,
  now: number,
): PricePoint[] | undefined {
  if (!Number.isFinite(nextPriceMinor) || nextPriceMinor <= 0) return item.priceHistory;
  const rounded = Math.round(nextPriceMinor);
  const baseHistory =
    item.priceHistory && item.priceHistory.length > 0
      ? item.priceHistory
      : item.priceMinor > 0 && item.priceMinor !== rounded
        ? recordPricePoint(undefined, item.addedPriceMinor ?? item.priceMinor, item.createdAt || now)
        : undefined;
  const next = recordPricePoint(baseHistory, rounded, now);
  return next.length > 0 ? next : undefined;
}

/**
 * Whether the store's own cart is known to have held this line. Items saved from the side panel, added by hand or
 * switched from another store were never in that cart, so their absence from it says nothing.
 */
function wasInStoreCart(item: CartItemRecord, line?: ItemVariantLine): boolean {
  return line?.inStoreCart ?? item.inStoreCart ?? item.captureSource === 'network';
}

function activeStoreItems(origin: string): Promise<CartItemRecord[]> {
  return db.items
    .where('origin')
    .equals(origin)
    .filter((i) => !i.deletedAt && i.status === 'in_bag' && !i.isSample)
    .toArray();
}

interface CartEntry {
  /** The line as the store described it, for adding it to the bag. */
  source: ExtractedProductCandidate;
  sku: string;
  groupKey: string;
  baseTitle: string;
  variantLabel: string;
  quantity: number;
  priceMinor: number;
  currency: string | null;
}

/** When a store was asked something, and when it had answered. */
interface Word {
  sentAt: number;
  answeredAt: number;
  /** Only looked at the cart, without changing it. */
  read: boolean;
}

/**
 * The latest word from each store's cart. On a slow connection the answer to the first of several quick clicks can
 * arrive last, and must not overwrite newer ones. Only matters for seconds: memory is enough.
 */
const latestCarts = new Map<string, { word: Word; entries: CartEntry[]; lines: Map<string, Word>; unsure: Set<string> }>();

/**
 * Two requests sent this close together (a store's free-gift script, two tabs) may have been handled in either order.
 * An add and a cart without it are then both kept as "unsure", and the next fresh look at the cart decides.
 */
const TOO_CLOSE_MS = 250;

/**
 * How much later `a` speaks for the cart than `b`; negative when it is older. Stores handle changes in the order they
 * were sent, but a look at the cart while a change is still being handled can show it from before that change.
 */
function laterBy(a: Word, b: Word): number {
  const when = (w: Word) => (a.read !== b.read && !w.read ? w.answeredAt : w.sentAt);
  return when(a) - when(b);
}

function cartState(origin: string) {
  let state = latestCarts.get(origin);
  if (!state) latestCarts.set(origin, (state = { word: { sentAt: 0, answeredAt: 0, read: false }, entries: [], lines: new Map(), unsure: new Set() }));
  return state;
}

const lineKey = (groupKey: string, label: string): string => `${groupKey}|${norm(label)}`;

const sameVariant = (a: string, b: string): boolean =>
  a === norm(STANDARD) || b === norm(STANDARD) ? a === b : doesVariantLabelMatch(a, b) || doesVariantLabelMatch(b, a);

/** Two names for one product: the product page may leave the brand out where the cart puts it in front. */
function sameTitle(a: string, b: string, brand?: string | null): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const prefix = brand ? `${norm(brand)} ` : '';
  const plain = (t: string) => (prefix && t.startsWith(prefix) ? t.slice(prefix.length) : t);
  return plain(a) === plain(b);
}

const baseTitleOf = (item: Pick<CartItemRecord, 'title' | 'variantLabel'>): string => norm(splitVariantTitleSuffix(item.title, item.variantLabel).baseTitle);

const MAX_DISMISSED = 200;

/** How a line is remembered once the shopper took it out of OneBag: by product link and by name, plus its size. */
function dismissKeys(item: CartItemRecord, label: string): string[] {
  return [`g:${groupKeyOf(item)}|${norm(label)}`, `t:${baseTitleOf(item)}|${norm(label)}`];
}

function isDismissedEntry(key: string, entry: Pick<CartEntry, 'groupKey' | 'baseTitle' | 'variantLabel'>): boolean {
  const cut = key.lastIndexOf('|');
  const product = key.slice(0, cut);
  if (product !== `g:${entry.groupKey}` && product !== `t:${entry.baseTitle}`) return false;
  // A cart that doesn't name the size could mean any of them
  return entry.variantLabel === norm(STANDARD) || sameVariant(key.slice(cut + 1), entry.variantLabel);
}

/** Has to run in a transaction that includes the stores table. */
async function updateDismissed(origin: string, change: (current: string[]) => string[]): Promise<void> {
  const store = await db.stores.get(origin);
  if (!store) return;
  const current = store.dismissed ?? [];
  const next = Array.from(new Set(change(current))).slice(-MAX_DISMISSED);
  if (next.length !== current.length || next.some((k, i) => k !== current[i])) await db.stores.update(origin, { dismissed: next });
}

/** The shopper decided about these lines inside OneBag: `gone` when they took them out, otherwise they are back. */
async function noteDecision(items: CartItemRecord[], gone: boolean, which: (label: string) => boolean = () => true): Promise<void> {
  for (const item of items) {
    const keys = linesOf(item)
      .filter((v) => which(v.label))
      .flatMap((v) => dismissKeys(item, v.label));
    if (keys.length > 0) await updateDismissed(item.origin, (current) => (gone ? [...current, ...keys] : current.filter((k) => !keys.includes(k))));
  }
}

async function announceChange(): Promise<void> {
  notifySync();
  await updateExtensionBadge();
}

export async function upsertCapturedProduct(payload: {
  candidate: ExtractedProductCandidate;
  storeName?: string | null;
  logoDataUrl?: string | null;
  platform?: PlatformKind;
  cartUrl?: string | null;
  returnDays?: number | null;
  /** True when the shopper added this to the store's own cart, false when it was only saved to OneBag. */
  inStoreCart?: boolean;
  /** When the store was asked and had answered, for answers that arrive out of order. */
  sentAt?: number;
  answeredAt?: number;
  /** Found by looking at the cart, not by the answer to an add. */
  read?: boolean;
}): Promise<CaptureResult> {
  // One transaction, so two captures arriving together can't both miss each other and create duplicate cards
  const result = await db.transaction('rw', db.items, db.stores, db.settings, () => upsertInTransaction(payload));
  if (result.item) await announceChange();
  return result;
}

export type CaptureResult = CapturedItem | { item: null; merged: false; changed: false; previousQty: 0; undo: CaptureUndoInfo; previousItemSnapshot?: undefined };

interface CapturedItem {
  item: CartItemRecord;
  merged: boolean;
  changed: boolean;
  previousQty: number;
  undo: CaptureUndoInfo;
  previousItemSnapshot?: CartItemRecord;
}

async function upsertInTransaction(
  payload: Parameters<typeof upsertCapturedProduct>[0],
): Promise<CaptureResult> {
  const settings = await getSettings();
  const c = payload.candidate;
  const now = Date.now();
  const origin = c.origin;

  // Ensure store record exists
  const existingStore = await db.stores.get(origin);
  if (existingStore?.ignored) {
    throw new Error('Store is paused by user.');
  }

  const undismissed = (dismissed: string[] | undefined): string[] | undefined => {
    if (!dismissed?.length || !payload.inStoreCart) return dismissed;
    const split = splitVariantTitleSuffix(c.title?.trim() || '', c.variantLabel);
    const entry = { groupKey: buildProductGroupKey(origin, c.productUrl, split.baseTitle), baseTitle: norm(split.baseTitle), variantLabel: norm(split.extractedVariant || STANDARD) };
    return dismissed.filter((k) => !isDismissedEntry(k, entry));
  };

  const displayName = payload.storeName?.trim() || existingStore?.displayName || domainToDisplayName(origin);
  const resolvedPlatform = payload.platform || existingStore?.platform || 'custom';
  await db.stores.put({
    ...existingStore,
    origin,
    displayName,
    logoDataUrl: payload.logoDataUrl || existingStore?.logoDataUrl || null,
    monogramColor: existingStore?.monogramColor || pickMonogramColor(origin),
    platform: resolvedPlatform,
    syncMode: LIVE_API_PLATFORMS.has(resolvedPlatform) ? 'live-api' : 'capture-only',
    cartUrl: safeHttpUrl(payload.cartUrl) ?? safeHttpUrl(existingStore?.cartUrl) ?? safeHttpUrl(`${origin}/cart`),
    dismissed: undismissed(existingStore?.dismissed),
    returnDays: existingStore?.returnDays ?? payload.returnDays ?? undefined,
    updatedAt: now,
  });

  const safeProductUrl = safeHttpUrl(c.productUrl) ?? safeHttpUrl(origin) ?? 'https://onebag.local/';
  const rawTitle = c.title?.trim() || 'Untitled item';
  const { baseTitle, extractedVariant } = splitVariantTitleSuffix(rawTitle, c.variantLabel);
  const resolvedTitle = baseTitle || rawTitle;
  const variantText = extractedVariant || STANDARD;
  const groupKey = buildProductGroupKey(origin, safeProductUrl, resolvedTitle);
  const fingerprint = buildItemFingerprint(origin, safeProductUrl, variantText, c.sku);
  let quantity = Math.min(99, Math.max(1, Math.round(Number(c.quantity ?? 1) || 1)));
  const priceMinor = c.priceMinor && Number.isFinite(c.priceMinor) && c.priceMinor > 0 ? Math.round(c.priceMinor) : 0;
  const inStoreCart = payload.inStoreCart ?? false;
  const cleanImg = c.imageUrl && !/no[-_]?image|blank\.gif/i.test(c.imageUrl) ? c.imageUrl : null;
  const safeImageUrl = cleanImg && isSafeImageUrl(cleanImg) ? (/^data:/i.test(cleanImg) ? cleanImg : safeHttpUrl(cleanImg)) : null;

  // Is there newer word about this line than this answer?
  let outdated = false;
  if (c.quantityIsTotal && inStoreCart) {
    const word: Word = { sentAt: payload.sentAt ?? now, answeredAt: payload.answeredAt ?? now, read: payload.read ?? false };
    const state = cartState(origin);
    const key = lineKey(groupKey, variantText);
    const behind = laterBy(state.word, word);
    if (behind > 0) {
      const entry = state.entries.find(
        (e) => (c.sku && e.sku === norm(c.sku)) || (e.groupKey === groupKey && sameVariant(e.variantLabel, norm(variantText))),
      );
      if (entry && entry.quantity > 0) {
        quantity = Math.min(99, entry.quantity);
      } else if (behind < TOO_CLOSE_MS) {
        state.unsure.add(key);
      } else {
        // Taken out of the cart again before this answer arrived
        return { item: null, merged: false, changed: false, previousQty: 0, undo: { mode: 'delete' } };
      }
    } else {
      const last = state.lines.get(key);
      outdated = Boolean(last && laterBy(last, word) > 0);
      if (!outdated) state.lines.set(key, word);
    }
  }

  // Best match first: exact fingerprint, then same product page, then same title within this store.
  // Sample items never absorb real ones, or clearing the samples would delete a real item.
  const candidates = await activeStoreItems(origin);
  const vKey = norm(variantText);
  const normalizedBase = norm(resolvedTitle);
  const listing = isListingLikeUrl(safeProductUrl);
  const existing =
    candidates.find((i) => i.fingerprint === fingerprint && (!listing || norm(i.title) === normalizedBase)) ??
    candidates.find((i) => groupKeyOf(i) === groupKey) ??
    candidates.find((i) => {
      if (!normalizedBase || normalizedBase === 'untitled item') return false;
      if (norm(splitVariantTitleSuffix(i.title, i.variantLabel).baseTitle) !== normalizedBase) return false;
      // Same name on two different product pages (black tee / white tee): only merge when the label tells them apart
      return listing || isListingLikeUrl(i.productUrl) || !linesOf(i).some((v) => norm(v.label) === vKey);
    });

  if (existing) {
    const previousItemSnapshot = structuredClone(existing);
    const previousQty = existing.quantity;
    // No currency in the payload means "same as before", not "whatever the shopper displays prices in"
    const currency = (c.currency || existing.currency).toUpperCase();
    const currencyChanged = currency !== existing.currency.toUpperCase();
    const lines = linesInCurrency(linesOf(existing), existing.currency, currency);
    const matchIdx = lines.findIndex((v) => norm(v.label) === vKey);
    const prev = matchIdx >= 0 ? { ...lines[matchIdx]! } : null;

    let undo: CaptureUndoInfo;
    if (prev) {
      lines[matchIdx] = {
        ...repriced(prev, priceMinor),
        quantity: outdated ? prev.quantity : c.quantityIsTotal ? quantity : Math.min(99, prev.quantity + quantity),
        sku: c.sku || prev.sku || null,
        inStoreCart: inStoreCart || wasInStoreCart(existing, prev),
      };
      undo = {
        mode: 'decrement-variant',
        variantLabel: prev.label,
        previousQty: prev.quantity,
        previousPriceMinor: prev.priceMinor,
      };
    } else {
      lines.push({
        label: variantText,
        quantity,
        priceMinor: priceMinor > 0 ? priceMinor : lines[0]!.priceMinor,
        addedPriceMinor: priceMinor > 0 ? priceMinor : undefined,
        sku: c.sku ?? null,
        inStoreCart,
      });
      undo = { mode: 'remove-variant', variantLabel: variantText };
    }

    const next = prev ? lines[matchIdx]! : null;
    const changed = !next || !prev || next.quantity !== prev.quantity || next.priceMinor !== prev.priceMinor;
    const nextFields = fieldsFromLines(lines);
    const nextPriceHistory = currencyChanged
      ? nextFields.priceMinor > 0
        ? recordPricePoint(undefined, nextFields.priceMinor, now)
        : undefined
      : nextFields.priceMinor !== existing.priceMinor && nextFields.priceMinor > 0
        ? withRecordedPrice(existing, nextFields.priceMinor, now)
        : existing.priceHistory;
    const updated: CartItemRecord = {
      ...existing,
      ...nextFields,
      productGroupKey: groupKey,
      title: lines.length > 1 ? resolvedTitle : existing.title,
      currency,
      mrpMinor: existing.mrpMinor ? convertMinor(existing.mrpMinor, existing.currency, currency) : null,
      imageUrl: existing.imageUrl || safeImageUrl,
      ...(nextPriceHistory ? { priceHistory: nextPriceHistory } : {}),
      ...(c.availability ? { availability: c.availability, availabilityCheckedAt: now } : {}),
      updatedAt: now,
    };
    await db.items.put(updated);
    await removeSamples();
    return { item: updated, merged: true, changed, previousQty, undo, previousItemSnapshot };
  }

  const cat = categorizeProduct({
    title: resolvedTitle,
    schemaCategory: c.schemaCategory,
    breadcrumbs: c.breadcrumbs,
    variantLabel: extractedVariant,
    productUrl: safeProductUrl,
  });
  const category = c.category ?? cat.category;
  const currency = (c.currency || settings.displayCurrency).toUpperCase();

  const record: CartItemRecord = {
    id: makeId(),
    fingerprint,
    productGroupKey: groupKey,
    origin,
    productUrl: safeProductUrl,
    title: resolvedTitle,
    brand: c.brand || null,
    imageUrl: safeImageUrl,
    ...fieldsFromLines([
      { label: variantText, quantity, priceMinor, addedPriceMinor: priceMinor || undefined, sku: c.sku ?? null, inStoreCart },
    ]),
    mrpMinor: c.mrpMinor && Number.isFinite(c.mrpMinor) && c.mrpMinor > priceMinor ? Math.round(c.mrpMinor) : null,
    currency,
    category,
    subCategory: cat.subCategory,
    gtin: c.gtin ?? null,
    unitSize: parseUnitSize(`${resolvedTitle} ${extractedVariant ?? ''}`),
    fabric: parseFabric(c.specsText || c.description, resolvedTitle, priceMinor, currency),
    ingredientsRaw: c.ingredientsRaw ?? null,
    // Do NOT scan marketing description prose into detectActives — avoids false SPF tags on exfoliating acids!
    detectedActives: detectActives(`${resolvedTitle} ${c.ingredientsRaw ?? ''}`),
    attributes: cat.attributes,
    alternateOffers: [],
    offersCheckedAt: null,
    estimatedWears: category === 'skincare' || category === 'makeup' ? 60 : 30,
    status: 'in_bag',
    captureSource: c.source,
    confidence: c.confidence,
    ...(priceMinor > 0 ? { priceHistory: recordPricePoint(undefined, priceMinor, now) } : {}),
    ...(c.availability ? { availability: c.availability, availabilityCheckedAt: now } : {}),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    deviceId: settings.deviceId,
  };

  await db.items.put(record);
  await removeSamples();
  return { item: record, merged: false, changed: true, previousQty: 0, undo: { mode: 'delete' } };
}

/**
 * Swap in the locally cached photo and logo once they have downloaded. Runs after the capture itself,
 * so a slow image server can never delay or lose the item.
 */
export async function attachCapturedMedia(
  itemId: string,
  media: { sourceImageUrl?: string | null; imageDataUrl?: string | null; origin: string; logoDataUrl?: string | null },
): Promise<void> {
  await db.transaction('rw', db.items, db.stores, async () => {
    const { imageDataUrl, logoDataUrl, sourceImageUrl, origin } = media;
    if (imageDataUrl && /^data:image\//i.test(imageDataUrl) && isSafeImageUrl(imageDataUrl)) {
      const item = await db.items.get(itemId);
      if (item && (!item.imageUrl || item.imageUrl === safeHttpUrl(sourceImageUrl))) {
        await db.items.update(itemId, { imageUrl: imageDataUrl, updatedAt: Date.now() });
      }
    }
    if (logoDataUrl && (await db.stores.get(origin))) await db.stores.update(origin, { logoDataUrl, updatedAt: Date.now() });
  });
  notifySync();
}

/** Revert a single capture toast action using soft-delete tombstones and prior variant price/qty. */
export async function undoCapturedItem(
  itemId: string,
  undo?: CaptureUndoInfo,
  merged = false,
  previousQty?: number,
): Promise<void> {
  await db.transaction('rw', db.items, db.stores, async () => {
    const item = await db.items.get(itemId);
    if (!item) return;
    const now = Date.now();
    if ((undo?.mode === 'remove-variant' || undo?.mode === 'decrement-variant') && undo.variantLabel) {
      const key = norm(undo.variantLabel);
      const restoreQty = undo.mode === 'decrement-variant' ? undo.previousQty : 0;
      if (restoreQty === undefined) return;
      const lines = linesOf(item).flatMap((v) => {
        if (norm(v.label) !== key) return [v];
        if (restoreQty <= 0) return [];
        const price = undo.previousPriceMinor && undo.previousPriceMinor > 0 ? Math.round(undo.previousPriceMinor) : v.priceMinor;
        return [{ ...v, quantity: Math.min(99, Math.round(restoreQty)), priceMinor: price }];
      });
      if (restoreQty <= 0) await noteDecision([item], true, (label) => norm(label) === key);
      await db.items.update(itemId, lines.length > 0 ? { ...fieldsFromLines(lines), updatedAt: now } : { deletedAt: now, updatedAt: now });
    } else if (merged && typeof previousQty === 'number' && previousQty >= 1) {
      await setSingleLineQty(item, previousQty);
    } else {
      await noteDecision([item], true);
      await db.items.update(itemId, { deletedAt: now, updatedAt: now });
    }
  });
  await announceChange();
}

async function setSingleLineQty(item: CartItemRecord, qty: number): Promise<void> {
  const lines = linesOf(item);
  if (lines.length !== 1) return;
  lines[0]!.quantity = Math.min(99, Math.max(1, Math.round(qty)));
  await db.items.update(item.id, { ...fieldsFromLines(lines), updatedAt: Date.now() });
}

/** Set the quantity of an item that has a single size/variant. */
export async function updateItemQty(itemId: string, nextQty: number): Promise<void> {
  await db.transaction('rw', db.items, async () => {
    const item = await db.items.get(itemId);
    if (item) await setSingleLineQty(item, nextQty);
  });
  await announceChange();
}

/** Update or remove one specific size/variant inside a multi-size product card. */
export async function updateItemVariantQty(itemId: string, variantLabel: string, nextQty: number): Promise<void> {
  await db.transaction('rw', db.items, db.stores, async () => {
    const item = await db.items.get(itemId);
    if (!item) return;
    const lines = linesOf(item);
    const idx = lines.findIndex((v) => norm(v.label) === norm(variantLabel));
    if (idx < 0) return;
    if (nextQty <= 0) await noteDecision([item], true, (label) => norm(label) === norm(variantLabel));
    if (nextQty <= 0) lines.splice(idx, 1);
    else lines[idx] = { ...lines[idx]!, quantity: Math.min(99, Math.round(nextQty)) };
    const now = Date.now();
    await db.items.update(itemId, lines.length > 0 ? { ...fieldsFromLines(lines), updatedAt: now } : { deletedAt: now, updatedAt: now });
  });
  await announceChange();
}

/** Details the shopper can correct by hand. A price they type becomes the new starting point for price drops. */
export async function updateItemDetails(
  itemId: string,
  patch: { category?: CategoryId; priceMinor?: number; note?: string | null },
): Promise<void> {
  await db.transaction('rw', db.items, async () => {
    const item = await db.items.get(itemId);
    if (!item) return;
    const now = Date.now();
    const lines = linesOf(item);
    const price = patch.priceMinor ?? 0;
    const rounded = Math.round(price);
    const newPrice = lines.length === 1 && price > 0 && rounded !== lines[0]!.priceMinor;
    if (newPrice) lines[0] = { ...lines[0]!, priceMinor: rounded, addedPriceMinor: rounded };
    await db.items.update(itemId, {
      ...(newPrice ? { ...fieldsFromLines(lines), priceHistory: recordPricePoint(item.priceHistory, rounded, now) } : {}),
      ...(newPrice && item.mrpMinor && item.mrpMinor <= rounded ? { mrpMinor: null } : {}),
      ...(patch.category ? { category: patch.category } : {}),
      ...(patch.note !== undefined ? { note: patch.note?.trim().slice(0, 280) || null } : {}),
      updatedAt: now,
    });
  });
  await announceChange();
}

/**
 * The shopper is looking at a product they already have in their bag or saved list: pick up its current price
 * (and stock availability when present) across ALL matching non-purchased items for that product.
 * Returns the largest drop revealed by this observation, or null if no drop was revealed.
 */
export async function notePriceSeen(
  origin: string,
  seen: ExtractedProductCandidate,
  options?: { availability?: ItemAvailability },
): Promise<{ title: string; dropMinor: number; currency: string } | null> {
  if (isListingLikeUrl(seen.productUrl)) return null;
  const price = seen.priceMinor && Number.isFinite(seen.priceMinor) && seen.priceMinor > 0 ? Math.round(seen.priceMinor) : 0;
  // Without a selected size, a price that depends on the size could be anyone's
  const hasValidPrice = Boolean(price > 0 && seen.currency && !seen.priceVaries);
  const availability = options?.availability ?? seen.availability;
  if (!hasValidPrice && !availability) return null;

  const currency = hasValidPrice ? seen.currency!.toUpperCase() : null;
  const key = buildProductGroupKey(origin, seen.productUrl);

  const result = await db.transaction('rw', db.items, async () => {
    const matching = await db.items
      .where('origin')
      .equals(origin)
      .filter((i) => !i.deletedAt && !i.isSample && i.status !== 'purchased' && groupKeyOf(i) === key)
      .toArray();
    if (matching.length === 0) return { changed: false, drop: null as { title: string; dropMinor: number; currency: string } | null };

    const now = Date.now();
    const toPut: CartItemRecord[] = [];
    let bestDrop: { title: string; dropMinor: number; currency: string } | null = null;

    for (const item of matching) {
      let nextItem: CartItemRecord = item;
      let itemChanged = false;

      if (hasValidPrice && currency && item.currency.toUpperCase() === currency) {
        const before = getPriceChangeMinor(item) ?? 0;
        let priceChanged = false;
        const lines = linesOf(item).map((line) => {
          const sameSize = !seen.variantLabel || line.label === STANDARD || doesVariantLabelMatch(line.label, seen.variantLabel);
          if (!sameSize || price === line.priceMinor || !isPlausiblePriceUpdate(line.priceMinor, price)) return line;
          priceChanged = true;
          return repriced(line, price);
        });
        if (priceChanged) {
          const fields = fieldsFromLines(lines);
          const nextHistory = withRecordedPrice(item, fields.priceMinor, now);
          nextItem = { ...nextItem, ...fields, ...(nextHistory ? { priceHistory: nextHistory } : {}) };
          itemChanged = true;
          const after = getPriceChangeMinor(nextItem) ?? 0;
          if (after < 0 && after < before) {
            const candidateDrop = { title: nextItem.title, dropMinor: -after, currency };
            if (!bestDrop || candidateDrop.dropMinor > bestDrop.dropMinor) {
              bestDrop = candidateDrop;
            }
          }
        }
      }

      if (availability && (nextItem.availability !== availability || !nextItem.availabilityCheckedAt)) {
        nextItem = { ...nextItem, availability, availabilityCheckedAt: now };
        itemChanged = true;
      }

      if (itemChanged) {
        toPut.push({ ...nextItem, updatedAt: now });
      }
    }

    if (toPut.length > 0) await db.items.bulkPut(toPut);
    return { changed: toPut.length > 0, drop: bestDrop };
  });
  if (result.changed) await announceChange();
  return result.drop;
}

/** Forget that an item was in the store's cart, so a later cart sync can't take away what the shopper just put back. */
function detachFromStoreCart(item: CartItemRecord): CartItemRecord {
  return {
    ...item,
    inStoreCart: false,
    variants: item.variants?.map((v) => ({ ...v, inStoreCart: false })),
  };
}

/** A reminder to return something is only ever set by the shopper, so a new purchase starts without one. */
function boughtNow(now: number): Pick<CartItemRecord, 'boughtAt' | 'returnBy' | 'returnReminded'> {
  return { boughtAt: now, returnBy: undefined, returnReminded: undefined };
}

/** Set the last day to return something, or null when the shopper is keeping it. */
export async function setReturnBy(itemId: string, returnBy: number | null): Promise<void> {
  await db.items.update(itemId, { returnBy, returnReminded: undefined, updatedAt: Date.now() });
  notifySync();
}

/** Set or clear a shopper's target price alert threshold (in minor units). */
export async function setTargetPrice(itemId: string, targetPriceMinor: number | undefined): Promise<void> {
  const normalized =
    typeof targetPriceMinor === 'number' && Number.isFinite(targetPriceMinor) && targetPriceMinor > 0
      ? Math.round(targetPriceMinor)
      : undefined;
  await db.items.update(itemId, { targetPriceMinor: normalized, updatedAt: Date.now() });
  notifySync();
}

/** Update or create store metadata (promo code, store note, free-shipping threshold & currency). */
export async function setStoreMeta(
  origin: string,
  patch: {
    promoCode?: string | null;
    storeNote?: string | null;
    freeShippingThresholdMinor?: number | null;
    freeShippingCurrency?: string | null;
  },
): Promise<void> {
  if (typeof origin !== 'string' || !origin.trim()) return;
  const safeOriginUrl = safeHttpUrl(origin);
  const normalizedOrigin = safeOriginUrl ? new URL(safeOriginUrl).origin : origin.trim();
  if (!normalizedOrigin) return;

  await db.transaction('rw', db.stores, async () => {
    const existing = await db.stores.get(normalizedOrigin);
    const now = Date.now();
    const base: StoreRecord = existing ?? {
      origin: normalizedOrigin,
      displayName: domainToDisplayName(normalizedOrigin),
      logoDataUrl: null,
      monogramColor: pickMonogramColor(normalizedOrigin),
      platform: 'custom',
      syncMode: 'capture-only',
      cartUrl: normalizedOrigin === PLACEHOLDER_ORIGIN ? null : safeHttpUrl(`${normalizedOrigin}/cart`),
      updatedAt: now,
    };

    const next: StoreRecord = { ...base, updatedAt: now };

    if (patch.promoCode !== undefined) {
      if (typeof patch.promoCode === 'string') {
        const clean = patch.promoCode.replace(/[\r\n]+/g, ' ').trim().slice(0, 48);
        next.promoCode = clean || null;
      } else {
        next.promoCode = null;
      }
    }

    if (patch.storeNote !== undefined) {
      if (typeof patch.storeNote === 'string') {
        const clean = patch.storeNote.trim().slice(0, 200);
        next.storeNote = clean || null;
      } else {
        next.storeNote = null;
      }
    }

    if (patch.freeShippingThresholdMinor !== undefined) {
      if (
        typeof patch.freeShippingThresholdMinor === 'number' &&
        Number.isFinite(patch.freeShippingThresholdMinor) &&
        patch.freeShippingThresholdMinor > 0
      ) {
        const rounded = Math.round(patch.freeShippingThresholdMinor);
        next.freeShippingThresholdMinor = Number.isSafeInteger(rounded) && rounded > 0 ? rounded : null;
      } else {
        next.freeShippingThresholdMinor = null;
      }
    }

    if (patch.freeShippingCurrency !== undefined) {
      if (typeof patch.freeShippingCurrency === 'string') {
        const code = patch.freeShippingCurrency.trim().toUpperCase();
        next.freeShippingCurrency = /^[A-Z]{3}$/.test(code) ? code : null;
      } else {
        next.freeShippingCurrency = null;
      }
    }

    await db.stores.put(next);
  });
  notifySync();
}

function offerStoreKey(offer: AlternateOffer): string {
  try {
    return new URL(offer.url).hostname.replace(/^(?:www|m|shop|store)\./i, '').toLowerCase();
  } catch {
    return offer.merchant.trim().toLowerCase();
  }
}

/** Merge local zero-key observed offers into matching bag/saved items without overwriting manual/verified offers. */
export async function attachObservedOffers(
  matches: Array<{ itemId: string; offer: AlternateOffer }>,
): Promise<number> {
  if (matches.length === 0) return 0;
  const byItem = new Map<string, AlternateOffer[]>();
  for (const { itemId, offer } of matches) {
    if (!itemId || !offer || !safeHttpUrl(offer.url)) continue;
    const list = byItem.get(itemId) ?? [];
    list.push(offer);
    byItem.set(itemId, list);
  }
  if (byItem.size === 0) return 0;

  const updatedCount = await db.transaction('rw', db.items, async () => {
    const now = Date.now();
    const items = (await db.items.bulkGet(Array.from(byItem.keys()))).filter(
      (i): i is CartItemRecord => Boolean(i && !i.deletedAt && i.status !== 'purchased'),
    );
    const toPut: CartItemRecord[] = [];

    for (const item of items) {
      const incoming = byItem.get(item.id) ?? [];
      if (incoming.length === 0) continue;
      const mergedByStore = new Map<string, AlternateOffer>();
      for (const existingOffer of item.alternateOffers ?? []) {
        mergedByStore.set(offerStoreKey(existingOffer), existingOffer);
      }

      let changed = false;
      for (const offer of incoming) {
        const key = offerStoreKey(offer);
        const prev = mergedByStore.get(key);
        if (prev && prev.source !== 'observed' && prev.source !== 'in_bag') {
          continue;
        }
        if (
          !prev ||
          prev.priceMinor !== offer.priceMinor ||
          prev.url !== offer.url ||
          prev.savingsMinor !== offer.savingsMinor
        ) {
          mergedByStore.set(key, offer);
          changed = true;
        }
      }
      if (!changed) continue;

      const nextOffers = Array.from(mergedByStore.values())
        .sort(
          (a, b) =>
            convertMinor(b.savingsMinor ?? 0, b.currency, item.currency) -
            convertMinor(a.savingsMinor ?? 0, a.currency, item.currency),
        )
        .slice(0, 12);

      toPut.push({
        ...item,
        alternateOffers: nextOffers,
        offersCheckedAt: now,
        updatedAt: now,
      });
    }

    if (toPut.length > 0) await db.items.bulkPut(toPut);
    return toPut.length;
  });

  if (updatedCount > 0) notifySync();
  return updatedCount;
}

/** Add a batch of parsed shared-list candidates in one transaction, clearing sample items and returning added records for Undo. */
export async function bulkAddItems(
  candidates: ExtractedProductCandidate[],
  status: 'in_bag' | 'saved' = 'in_bag',
): Promise<CartItemRecord[]> {
  if (candidates.length === 0) return [];
  const added = await db.transaction('rw', db.items, db.stores, db.settings, async () => {
    const settings = await getSettings();
    const now = Date.now();
    const created: CartItemRecord[] = [];
    const checkedOrigins = new Set<string>();

    for (const c of candidates) {
      const rawTitle = c.title?.trim();
      if (!rawTitle) continue;
      const safeOriginUrl = safeHttpUrl(c.origin) ?? safeHttpUrl(c.productUrl);
      const origin = safeOriginUrl ? new URL(safeOriginUrl).origin : PLACEHOLDER_ORIGIN;
      const safeProductUrl = safeHttpUrl(c.productUrl) ?? safeOriginUrl ?? `${PLACEHOLDER_ORIGIN}/`;

      if (!checkedOrigins.has(origin)) {
        checkedOrigins.add(origin);
        const existingStore = await db.stores.get(origin);
        if (!existingStore) {
          await db.stores.put({
            origin,
            displayName: domainToDisplayName(origin),
            logoDataUrl: null,
            monogramColor: pickMonogramColor(origin),
            platform: 'custom',
            syncMode: 'capture-only',
            cartUrl: origin === PLACEHOLDER_ORIGIN ? null : safeHttpUrl(`${origin}/cart`),
            updatedAt: now,
          });
        }
      }

      const { baseTitle, extractedVariant } = splitVariantTitleSuffix(rawTitle, c.variantLabel);
      const resolvedTitle = baseTitle || rawTitle;
      const variantText = extractedVariant || STANDARD;
      const groupKey = buildProductGroupKey(origin, safeProductUrl, resolvedTitle);
      const fingerprint = buildItemFingerprint(origin, safeProductUrl, variantText, c.sku);
      const quantity = Math.min(99, Math.max(1, Math.round(Number(c.quantity ?? 1) || 1)));
      const priceMinor = c.priceMinor && Number.isFinite(c.priceMinor) && c.priceMinor > 0 ? Math.round(c.priceMinor) : 0;
      const cleanImg = c.imageUrl && !/no[-_]?image|blank\.gif/i.test(c.imageUrl) ? c.imageUrl : null;
      const safeImageUrl = cleanImg && isSafeImageUrl(cleanImg) ? (/^data:/i.test(cleanImg) ? cleanImg : safeHttpUrl(cleanImg)) : null;
      const cat = categorizeProduct({
        title: resolvedTitle,
        schemaCategory: c.schemaCategory,
        breadcrumbs: c.breadcrumbs,
        variantLabel: extractedVariant,
        productUrl: safeProductUrl,
      });
      const category = c.category ?? cat.category;
      const currency = (c.currency || settings.displayCurrency).toUpperCase();

      created.push({
        id: makeId(),
        fingerprint,
        productGroupKey: groupKey,
        origin,
        productUrl: safeProductUrl,
        title: resolvedTitle,
        brand: c.brand || null,
        imageUrl: safeImageUrl,
        ...fieldsFromLines([
          { label: variantText, quantity, priceMinor, addedPriceMinor: priceMinor || undefined, sku: c.sku ?? null, inStoreCart: false },
        ]),
        mrpMinor: c.mrpMinor && Number.isFinite(c.mrpMinor) && c.mrpMinor > priceMinor ? Math.round(c.mrpMinor) : null,
        currency,
        category,
        subCategory: cat.subCategory,
        gtin: c.gtin ?? null,
        unitSize: parseUnitSize(`${resolvedTitle} ${extractedVariant ?? ''}`),
        fabric: parseFabric(c.specsText || c.description, resolvedTitle, priceMinor, currency),
        ingredientsRaw: c.ingredientsRaw ?? null,
        detectedActives: detectActives(`${resolvedTitle} ${c.ingredientsRaw ?? ''}`),
        attributes: cat.attributes,
        alternateOffers: [],
        offersCheckedAt: null,
        estimatedWears: category === 'skincare' || category === 'makeup' ? 60 : 30,
        status,
        captureSource: c.source ?? 'manual',
        confidence: typeof c.confidence === 'number' && Number.isFinite(c.confidence) ? c.confidence : 0.85,
        ...(priceMinor > 0 ? { priceHistory: recordPricePoint(undefined, priceMinor, now) } : {}),
        ...(c.availability ? { availability: c.availability, availabilityCheckedAt: now } : {}),
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        deviceId: settings.deviceId,
      });
    }

    if (created.length > 0) {
      await removeSamples();
      await db.items.bulkPut(created);
    }
    return created;
  });

  if (added.length > 0) await announceChange();
  return added;
}

/** Move all non-deleted, non-sample `saved` items to `in_bag`, returning previous snapshots for Undo. */
export async function moveAllSavedToBag(): Promise<CartItemRecord[]> {
  const previous = await db.transaction('rw', db.items, db.stores, async () => {
    const saved = (await db.items.where('status').equals('saved').toArray()).filter((i) => !i.deletedAt && !i.isSample);
    if (saved.length === 0) return [];
    const snapshots = saved.map((i) => structuredClone(i));
    await noteDecision(saved, false);
    const now = Date.now();
    await db.items.bulkPut(
      saved.map((item) => ({
        ...detachFromStoreCart(item),
        status: 'in_bag' as const,
        deletedAt: null,
        updatedAt: now,
      })),
    );
    return snapshots;
  });
  if (previous.length > 0) await announceChange();
  return previous;
}

/**
 * Mark all active `in_bag` items for a store as `purchased`, optionally setting a return deadline,
 * and return previous snapshots for Undo.
 */
export async function markStorePurchased(
  storeOrigin: string,
  options?: { returnDays?: number },
): Promise<CartItemRecord[]> {
  const previous = await db.transaction('rw', db.items, db.stores, async () => {
    const items = await activeStoreItems(storeOrigin);
    if (items.length === 0) return [];
    const snapshots = items.map((i) => structuredClone(i));
    await noteDecision(items, true);
    const now = Date.now();
    const returnBy =
      typeof options?.returnDays === 'number' && Number.isFinite(options.returnDays) && options.returnDays > 0
        ? returnDeadline(now, Math.round(options.returnDays))
        : undefined;
    await db.items.bulkPut(
      items.map((item) => ({
        ...detachFromStoreCart(item),
        ...boughtNow(now),
        ...(returnBy !== undefined ? { returnBy } : {}),
        status: 'purchased' as const,
        deletedAt: null,
        updatedAt: now,
      })),
    );
    return snapshots;
  });
  if (previous.length > 0) await announceChange();
  return previous;
}

/** Things whose last days to return have come and that weren't mentioned yet. Each is handed out once. */
export async function takeReturnReminders(now = Date.now()): Promise<CartItemRecord[]> {
  return db.transaction('rw', db.items, async () => {
    const due = (await db.items.where('status').equals('purchased').toArray()).filter((i) => !i.returnReminded && !i.isSample && isReturnDue(i, now));
    for (const item of due) await db.items.update(item.id, { returnReminded: true });
    return due;
  });
}

/** The size the shopper takes most at a store for this kind of product. Bought counts double; a close call says nothing. */
export async function usualSize(origin: string, category: CategoryId): Promise<string | null> {
  if (category !== 'clothes' && category !== 'footwear') return null;
  const items = (await db.items.where('origin').equals(origin).toArray()).filter((i) => !i.isSample && !i.deletedAt && i.category === category);
  const counts = new Map<string, number>();
  let all = 0;
  for (const item of items) {
    const weight = item.status === 'purchased' ? 2 : 1;
    for (const line of linesOf(item)) {
      const size = line.label.split(/[/·,|]/).map((p) => p.replace(/^\s*size\s+/i, '').trim()).find(isSizeLabel);
      if (!size) continue;
      counts.set(size.toUpperCase(), (counts.get(size.toUpperCase()) ?? 0) + weight);
      all += weight;
    }
  }
  const [best] = Array.from(counts).sort((a, b) => b[1] - a[1]);
  return best && best[1] >= 2 && best[1] > all / 2 ? best[0] : null;
}

/** Move items between bag, saved and bought, or bring removed ones back. */
export async function setItemsStatus(ids: string[], status: CartItemRecord['status']): Promise<void> {
  await db.transaction('rw', db.items, db.stores, async () => {
    const items = (await db.items.bulkGet(ids)).filter((i): i is CartItemRecord => Boolean(i));
    await noteDecision(items, status !== 'in_bag');
    const now = Date.now();
    await db.items.bulkPut(
      items.map((item) => ({
        ...detachFromStoreCart(item),
        ...(status === 'purchased' && item.status !== 'purchased' ? boughtNow(now) : {}),
        status,
        deletedAt: null,
        updatedAt: now,
      })),
    );
  });
  await announceChange();
}

export async function softDeleteItems(ids: string[]): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.items, db.stores, async () => {
    const items = (await db.items.bulkGet(ids)).filter((i): i is CartItemRecord => Boolean(i));
    await noteDecision(items, true);
    await db.items.bulkPut(items.map((item) => ({ ...item, deletedAt: now, updatedAt: now })));
  });
  await announceChange();
}

/** Undo: put `records` back as they were, and take away cards the undone change had created. */
export async function restoreItemRecords(records: CartItemRecord[], createdIds: string[] = []): Promise<void> {
  const clean = records.filter((r) => Boolean(r && typeof r.id === 'string'));
  await db.transaction('rw', db.items, db.stores, async () => {
    // What is in the bag now but not in the records was picked up from the store's cart: don't pick it up again
    for (const record of clean) {
      const now = await db.items.get(record.id);
      const before = new Set(linesOf(record).map((v) => norm(v.label)));
      if (now) await noteDecision([now], true, (label) => !before.has(norm(label)));
    }
    const created = (await db.items.bulkGet(createdIds)).filter((i): i is CartItemRecord => i?.status === 'in_bag');
    await noteDecision(created, true);
    await noteDecision(clean.filter((r) => r.status === 'in_bag' && !r.deletedAt), false);
    if (clean.length > 0) await db.items.bulkPut(clean.map(detachFromStoreCart));
    if (createdIds.length > 0) await db.items.bulkDelete(createdIds);
  });
  await announceChange();
}

/** Collapse any previously captured separate-card duplicate sizes of the same product into one multi-size card. */
export async function consolidateExistingBagVariants(): Promise<number> {
  const mergedCount = await db.transaction('rw', db.items, async () => {
    const active = await db.items.filter((i) => !i.deletedAt && i.status === 'in_bag').toArray();
    const buckets = new Map<string, CartItemRecord[]>();
    for (const item of active) {
      const key = `${groupKeyOf(item)}|${item.currency}|${item.isSample ? 'sample' : 'real'}`;
      const list = buckets.get(key) ?? [];
      list.push(item);
      buckets.set(key, list);
    }
    let count = 0;
    for (const group of buckets.values()) {
      if (group.length < 2) continue;
      group.sort((a, b) => a.createdAt - b.createdAt);
      const primary = group[0]!;
      const lines: ItemVariantLine[] = [];
      for (const line of group.flatMap(linesOf)) {
        const found = lines.find((v) => norm(v.label) === norm(line.label));
        if (found) {
          found.quantity = Math.min(99, found.quantity + line.quantity);
          found.inStoreCart = found.inStoreCart || line.inStoreCart;
        } else {
          lines.push(line);
        }
      }
      await db.items.put({
        ...primary,
        ...fieldsFromLines(lines),
        title: splitVariantTitleSuffix(primary.title, primary.variantLabel).baseTitle || primary.title,
        productGroupKey: groupKeyOf(primary),
        imageUrl: primary.imageUrl ?? group.find((g) => g.imageUrl)?.imageUrl ?? null,
        updatedAt: Date.now(),
      });
      await db.items.bulkDelete(group.filter((g) => g.id !== primary.id).map((g) => g.id));
      count += group.length - 1;
    }
    return count;
  });
  if (mergedCount > 0) await announceChange();
  return mergedCount;
}

export interface SyncChangeResult {
  changedCount: number;
  removedItems: number;
  updatedQty: number;
  addedItems?: number;
  /** Units of everything added: 2 shirts and a serum are 3. */
  addedUnits?: number;
  /** False when a quantity change was about something OneBag hasn't got. */
  known?: boolean;
  /** Items picked up from the store's cart, whose photos still have to be saved. */
  addedRecords?: CartItemRecord[];
  restoreRecords: CartItemRecord[];
  /** Cards this change split off; Undo has to take them away again. */
  createdIds?: string[];
  summary: string | null;
}

const NO_CHANGE: SyncChangeResult = { changedCount: 0, removedItems: 0, updatedQty: 0, restoreRecords: [], summary: null };

function onlyOne<T>(list: T[]): T | undefined {
  return list.length === 1 ? list[0] : undefined;
}

interface CartTarget {
  sku?: string | null;
  title?: string | null;
  productUrl?: string | null;
  variantLabel?: string | null;
  /** Everything written in the store's cart row, for rows that don't label the size. */
  text?: string | null;
  /** The store's cart has this product in one size only. */
  onlyRow?: boolean;
}

/** The row on the store's page spells out this item's whole name, among other things. */
function isWrittenIn(item: CartItemRecord, text: string | null | undefined): boolean {
  const name = baseTitleOf(item);
  if (!text || name.length < 8) return false;
  const words = (t: string) => ` ${norm(t).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  return words(text).includes(words(name));
}

/**
 * The item and line a store-cart change is about. An exact name or link decides; only when no item has that, a single
 * item whose name is written in the row will do, so "Classic Hoodie" is never taken for "Classic Hoodie Zip".
 */
function findTarget(items: CartItemRecord[], target: CartTarget): { item: CartItemRecord; idx: number } | null {
  for (const item of items) {
    const idx = findTargetLine(item, target);
    if (idx !== null) return { item, idx };
  }
  const item = onlyOne(longestNames(items.filter((i) => isWrittenIn(i, target.text))));
  const idx = item ? findTargetLine(item, { ...target, title: item.title, productUrl: null, sku: null }) : null;
  return item && idx !== null ? { item, idx } : null;
}

function longestNames(items: CartItemRecord[]): CartItemRecord[] {
  const longest = Math.max(0, ...items.map((i) => baseTitleOf(i).length));
  return items.filter((i) => baseTitleOf(i).length === longest);
}

/** Index of the size/variant line a store-cart change refers to, or null when it isn't this item (or is ambiguous). */
function findTargetLine(item: CartItemRecord, target: CartTarget): number | null {
  const lines = linesOf(item);

  // 1. Exact SKU / variant_id match
  const tSku = norm(target.sku);
  if (tSku) {
    const bySku = lines.findIndex((v) => norm(v.sku) === tSku);
    if (bySku >= 0) return bySku;
  }

  // 2. Same product page (URL ignoring ?variant=) or exact normalized base title
  // (avoids colliding "Classic Hoodie" against "Classic Hoodie Zip")
  const itemBase = baseTitleOf(item);
  const tBase = target.title ? norm(splitVariantTitleSuffix(target.title, target.variantLabel).baseTitle) : '';
  const sameUrl =
    Boolean(target.productUrl) &&
    !isListingLikeUrl(target.productUrl!) &&
    (buildProductGroupKey(item.origin, target.productUrl!) === groupKeyOf(item) || sharesProductNumber(item.productUrl, target.productUrl!));
  if (!sameUrl && !sameTitle(tBase, itemBase, item.brand)) return null;

  if (norm(target.variantLabel)) {
    const byLabel = lines.findIndex(
      (v) => doesVariantLabelMatch(v.label, target.variantLabel) || doesVariantLabelMatch(target.variantLabel, v.label),
    );
    if (byLabel >= 0) return byLabel;
    // A different size than the one in the bag: leave the bag alone
    const only = lines.length === 1 ? lines[0]! : null;
    if (!only) return null;
    const sameChoice = only.label === STANDARD || variantLabelsOverlap(only.label, target.variantLabel);
    // One size there and one size here, known to be from that cart: the two just call it differently
    return sameChoice || (target.onlyRow && wasInStoreCart(item, only)) ? 0 : null;
  }
  if (lines.length === 1) return 0;
  // Never guess which size was meant when several are on the card, unless the row names exactly one of them
  const words = ` ${norm(target.text).replace(/[^\p{L}\p{N}.]+/gu, ' ')} `;
  const named = lines.flatMap((v, i) => (words.includes(` ${norm(v.label).replace(/[^\p{L}\p{N}.]+/gu, ' ').trim()} `) ? [i] : []));
  return named.length === 1 ? named[0]! : null;
}

/** Extras some stores slip into the bag themselves. */
const NOT_A_PRODUCT_RE = /\b(?:membership|gift\s?wrap(?:ping)?|shipping protection|package protection|cod (?:charges?|fee)|donation|carry bag)\b/i;

function normalizeSnapshotEntries(origin: string, snapshotItems: ExtractedProductCandidate[]): CartEntry[] {
  const snapEntries: CartEntry[] = [];
  for (const s of snapshotItems) {
    const split = splitVariantTitleSuffix(s.title ?? '', s.variantLabel);
    // A cart page or an unknown store's answer may quote a line total or whole cents: fine for a new item, not for updates
    const exactPrice = s.confidence >= 0.9;
    const entry: CartEntry = {
      source: s,
      sku: norm(s.sku),
      groupKey: buildProductGroupKey(origin, s.productUrl, split.baseTitle),
      baseTitle: norm(split.baseTitle),
      variantLabel: norm(split.extractedVariant || STANDARD),
      quantity: Math.max(0, Math.round(s.quantity ?? 1)),
      priceMinor: exactPrice && s.priceMinor && Number.isFinite(s.priceMinor) && s.priceMinor > 0 ? Math.round(s.priceMinor) : 0,
      currency: (exactPrice && s.currency?.trim().toUpperCase()) || null,
    };
    const same = snapEntries.find(
      (e) => e.sku === entry.sku && e.groupKey === entry.groupKey && e.baseTitle === entry.baseTitle && e.variantLabel === entry.variantLabel,
    );
    if (same) same.quantity += entry.quantity;
    else snapEntries.push(entry);
  }
  return snapEntries;
}

interface SnapshotMatchPlan {
  used: Set<number>;
  matchesByItem: Map<string, Array<CartEntry | null>>;
  unmatched: Set<string>;
  isProduct: (item: CartItemRecord, s: CartEntry) => boolean;
}

/** Pure 4-pass matching shared by `reconcileStoreCartSnapshot` and read-only `countMissingFromBag`. */
function matchSnapshotToActiveItems(active: CartItemRecord[], snapEntries: CartEntry[]): SnapshotMatchPlan {
  const used = new Set<number>();
  const matchesByItem = new Map<string, Array<CartEntry | null>>();
  const unmatched = new Set<string>();
  const isSame = (item: CartItemRecord, s: CartEntry) =>
    s.groupKey === groupKeyOf(item) ||
    sameTitle(s.baseTitle, baseTitleOf(item), item.brand) ||
    sharesProductNumber(item.productUrl, s.source.productUrl);
  const writtenIn = new Map(
    snapEntries.map((s) => [
      s,
      s.source.rowText && !active.some((i) => isSame(i, s))
        ? onlyOne(longestNames(active.filter((i) => isWrittenIn(i, s.source.rowText))))
        : undefined,
    ]),
  );
  const isProduct = (item: CartItemRecord, s: CartEntry) => isSame(item, s) || writtenIn.get(s) === item;

  for (const item of active) {
    const lines = linesOf(item);
    const sameProduct = (s: CartEntry) => isProduct(item, s);
    const free = () => snapEntries.map((s, idx) => ({ s, idx })).filter(({ idx }) => !used.has(idx));
    const matches = lines.map((line) => {
      const lSku = norm(line.sku);
      const label = norm(line.label);
      const standard = norm(STANDARD);
      const open = free();
      const hit =
        // Pass 1: exact SKU, preferring this product in case the store reuses SKUs
        (lSku && (open.find(({ s }) => s.sku === lSku && sameProduct(s)) ?? open.find(({ s }) => s.sku === lSku))) ||
        // Pass 2: same product and same variant label
        open.find(({ s }) => sameProduct(s) && sameVariant(label, s.variantLabel)) ||
        // Pass 3: one side has no label, and there is only one line it could be
        (lines.length === 1 && open.filter(({ s }) => sameProduct(s)).length === 1
          ? open.find(({ s }) => sameProduct(s) && (label === standard || s.variantLabel === standard))
          : undefined) ||
        // Pass 4: the page and the cart call the same choice differently, but agree on part of it
        onlyOne(open.filter(({ s }) => sameProduct(s) && variantLabelsOverlap(label, s.variantLabel)));
      if (hit) used.add(hit.idx);
      return hit ? hit.s : null;
    });
    matchesByItem.set(item.id, matches);
    if (matches.some((m) => !m)) unmatched.add(item.id);
  }

  return { used, matchesByItem, unmatched, isProduct };
}

/** How many units of a store's bag OneBag hasn't got. Pure read-only: never writes to DB or touches `latestCarts`. */
export async function countMissingFromBag(origin: string, items: ExtractedProductCandidate[], evenDismissed = false): Promise<number> {
  if (!isAuthoritativeFullSnapshot(items, undefined) || items.length === 0) return 0;
  const snapEntries = normalizeSnapshotEntries(origin, items);
  return db.transaction('r', db.items, db.stores, async () => {
    const store = await db.stores.get(origin);
    if (store?.ignored) return 0;
    const active = await activeStoreItems(origin);
    const { used, unmatched, isProduct } = matchSnapshotToActiveItems(active, snapEntries);
    const missingUnitsByLine = new Map<string, number>();

    for (const [idx, entry] of snapEntries.entries()) {
      if (used.has(idx) || entry.quantity <= 0 || !entry.baseTitle) continue;
      if (!evenDismissed && store?.dismissed?.some((k) => isDismissedEntry(k, entry))) continue;
      const { source } = entry;
      if (NOT_A_PRODUCT_RE.test(entry.baseTitle)) continue;
      if (source.source === 'dom' && ((!source.productUrl && !source.imageUrl) || (!source.priceMinor && entry.quantity === 1))) continue;
      const twins = active.filter((i) => isProduct(i, entry));
      if (twins.length > 0 && (entry.variantLabel === norm(STANDARD) || twins.some((i) => unmatched.has(i.id)))) continue;
      missingUnitsByLine.set(lineKey(entry.groupKey, entry.variantLabel), Math.min(99, entry.quantity));
    }

    let total = 0;
    for (const qty of missingUnitsByLine.values()) total += qty;
    return total;
  });
}

/**
 * Reconcile OneBag's active in_bag non-sample items for ONE store against an authoritative
 * live cart snapshot (Shopify /cart.js, /cart/change.js, /cart/update.js, /cart/clear.js, WooCommerce Store API).
 *
 * Only lines known to have been in the store's cart are ever removed, and only when `allowRemovals` is set:
 * a cart that merely got re-read (page load, browser Back) is not proof that the shopper removed something.
 */
export async function reconcileStoreCartSnapshot(
  origin: string,
  snapshotItems: ExtractedProductCandidate[],
  expectedTotalCount?: number,
  options: {
    allowRemovals?: boolean;
    sentAt?: number;
    answeredAt?: number;
    /** The cart was only looked at, not changed. */
    read?: boolean;
    /** The list may leave things out: use what it names, and conclude nothing from what it doesn't. */
    partial?: boolean;
    /** Also put cart lines into the bag that OneBag hasn't got yet. */
    addMissing?: boolean;
    /** The shopper asked for these lines, so having taken them out of OneBag earlier doesn't count. */
    evenDismissed?: boolean;
    /** What the product page said about the item just added: the cart itself knows less about it. */
    details?: ExtractedProductCandidate | null;
    storeName?: string | null;
    platform?: PlatformKind;
    cartUrl?: string | null;
    returnDays?: number | null;
  } = {},
): Promise<SyncChangeResult> {
  if (!isAuthoritativeFullSnapshot(snapshotItems, expectedTotalCount)) return NO_CHANGE;
  const partial = options.partial ?? false;
  const allowRemovals = !partial && (options.allowRemovals ?? true);
  const word: Word = { sentAt: options.sentAt ?? Date.now(), answeredAt: options.answeredAt ?? Date.now(), read: options.read ?? false };
  const state = cartState(origin);

  // Normalized snapshot entries; the same variant split over several cart lines (gift wrap, engraving) counts once
  const snapEntries = normalizeSnapshotEntries(origin, snapshotItems);
  const behind = laterBy(state.word, word);
  if (behind > 0) {
    if (!partial && behind < TOO_CLOSE_MS) {
      const listed = new Set(snapEntries.map((e) => lineKey(e.groupKey, e.variantLabel)));
      for (const e of state.entries) {
        const key = lineKey(e.groupKey, e.variantLabel);
        if (!listed.has(key)) state.unsure.add(key);
      }
    }
    return NO_CHANGE;
  }
  const before = state.entries;
  if (!partial) {
    state.word = word;
    state.entries = snapEntries;
  }

  let learnedAny = false;
  const result = await db.transaction('rw', db.items, db.stores, db.settings, async (): Promise<SyncChangeResult> => {
    const active = await activeStoreItems(origin);
    const now = Date.now();
    const restoreRecords: CartItemRecord[] = [];
    const toPut: CartItemRecord[] = [];
    let removedItems = 0;
    let updatedQty = 0;
    const { used, matchesByItem, unmatched, isProduct } = matchSnapshotToActiveItems(active, snapEntries);

    for (const item of active) {
      const itemGroup = groupKeyOf(item);
      let lines = linesOf(item);
      const matches = matchesByItem.get(item.id) ?? [];

      // Lines the store has reported on since this snapshot was asked for keep what they have
      const newerBy = lines.map((line) => {
        const last = state.lines.get(lineKey(itemGroup, line.label));
        return last ? laterBy(last, word) : 0;
      });

      // The store may now quote another currency (region switch): never put its numbers under the old currency
      const currency = matches.find((m) => m?.currency && m.priceMinor > 0)?.currency ?? item.currency;
      const currencyChanged = currency !== item.currency.toUpperCase();
      lines = linesInCurrency(lines, item.currency, currency);

      let visibleChange = currencyChanged;
      let confirmedNow = false;
      const kept: ItemVariantLine[] = [];
      lines.forEach((line, i) => {
        const match = matches[i];
        const key = lineKey(itemGroup, line.label);
        if (newerBy[i]! > 0) {
          if (!match && !partial && newerBy[i]! < TOO_CLOSE_MS) state.unsure.add(key);
          kept.push(line);
          return;
        }
        const wasUnsure = !partial && state.unsure.delete(key);
        if (!match || match.quantity <= 0) {
          if ((allowRemovals || wasUnsure) && wasInStoreCart(item, line)) {
            visibleChange = true;
            removedItems += 1;
          } else {
            kept.push(line);
          }
          return;
        }
        const quantity = Math.min(99, match.quantity);
        const priceMinor = match.priceMinor > 0 ? match.priceMinor : line.priceMinor;
        if (quantity !== line.quantity || priceMinor !== line.priceMinor) {
          visibleChange = true;
          updatedQty += 1;
        }
        if (!line.inStoreCart) confirmedNow = true;
        kept.push({ ...repriced(line, priceMinor), quantity, sku: line.sku || match.sku || null, inStoreCart: true });
      });

      // The store's own answer often leaves out the link or photo that its page does show
      const seen = matches.find((m) => m)?.source;
      const known: Partial<CartItemRecord> = {};
      const safeSeenUrl = seen?.productUrl ? safeHttpUrl(seen.productUrl) : null;
      if (safeSeenUrl) {
        try {
          const parsedItemUrl = new URL(item.productUrl);
          if (parsedItemUrl.pathname === '/' && parsedItemUrl.search === '') {
            known.productUrl = safeSeenUrl;
          }
        } catch {
          known.productUrl = safeSeenUrl;
        }
      }
      if (!item.imageUrl && safeHttpUrl(seen?.imageUrl)) known.imageUrl = safeHttpUrl(seen?.imageUrl);
      const learned = Object.keys(known).length > 0;
      if (learned) learnedAny = true;

      if (!visibleChange) {
        if (confirmedNow || learned) {
          toPut.push({
            ...item,
            ...fieldsFromLines(kept),
            ...known,
            ...(learned ? { updatedAt: now } : {}),
          });
        }
        continue;
      }
      restoreRecords.push(structuredClone(item));
      if (kept.length === 0) {
        toPut.push({ ...item, deletedAt: now, updatedAt: now });
      } else {
        const nextFields = fieldsFromLines(kept);
        const nextPriceHistory = currencyChanged
          ? nextFields.priceMinor > 0
            ? recordPricePoint(undefined, nextFields.priceMinor, now)
            : undefined
          : nextFields.priceMinor !== item.priceMinor && nextFields.priceMinor > 0
            ? withRecordedPrice(item, nextFields.priceMinor, now)
            : item.priceHistory;
        toPut.push({
          ...item,
          ...nextFields,
          ...known,
          currency,
          mrpMinor: item.mrpMinor ? convertMinor(item.mrpMinor, item.currency, currency) : null,
          ...(nextPriceHistory ? { priceHistory: nextPriceHistory } : {}),
          updatedAt: now,
        });
      }
    }

    if (toPut.length > 0) await db.items.bulkPut(toPut);

    // Forget "taken out of OneBag" once the line has left the store's cart too: adding it again is a new decision
    if (allowRemovals) await updateDismissed(origin, (keys) => keys.filter((k) => snapEntries.some((e) => isDismissedEntry(k, e))));

    const added: CapturedItem[] = [];
    if (options.addMissing) {
      const store = await db.stores.get(origin);
      for (const [idx, entry] of snapEntries.entries()) {
        if (used.has(idx) || entry.quantity <= 0 || !entry.baseTitle || store?.ignored) continue;
        // More of it in the store's bag than a moment ago: the shopper wants it after all
        const raised = before.some((e) => e.groupKey === entry.groupKey && e.baseTitle === entry.baseTitle && e.variantLabel === entry.variantLabel && e.quantity < entry.quantity);
        if (!options.evenDismissed && !raised && store?.dismissed?.some((k) => isDismissedEntry(k, entry))) continue;
        // Rows read off a page need a link or a photo, and a price, to be trusted as something new
        const { source } = entry;
        if (NOT_A_PRODUCT_RE.test(entry.baseTitle)) continue;
        if (source.source === 'dom' && ((!source.productUrl && !source.imageUrl) || (!source.priceMinor && entry.quantity === 1))) continue;
        // The same product is in the bag under a size that couldn't be matched up: that is this line, not another one
        const twins = active.filter((i) => isProduct(i, entry));
        if (twins.length > 0 && (entry.variantLabel === norm(STANDARD) || (!allowRemovals && twins.some((i) => unmatched.has(i.id))))) continue;

        const { details } = options;
        const described =
          details &&
          (buildProductGroupKey(origin, details.productUrl) === entry.groupKey || sameTitle(norm(details.title), entry.baseTitle, details.brand)) &&
          (!details.variantLabel || entry.variantLabel === norm(STANDARD) || variantLabelsOverlap(details.variantLabel, entry.variantLabel));
        const candidate = (described && mergeCandidates([source, details])) || source;
        const res = await upsertInTransaction({
          candidate: { ...candidate, quantity: entry.quantity, quantityIsTotal: true },
          storeName: options.storeName,
          platform: options.platform,
          cartUrl: options.cartUrl,
          returnDays: options.returnDays,
          inStoreCart: true,
          ...word,
        });
        if (res.item && res.changed) added.push(res);
      }
    }
    const createdIds = added.filter((r) => !r.merged).map((r) => r.item.id);
    for (const { previousItemSnapshot: beforeSnap } of added) {
      if (beforeSnap && !createdIds.includes(beforeSnap.id) && !restoreRecords.some((r) => r.id === beforeSnap.id)) restoreRecords.push(beforeSnap);
    }

    if (restoreRecords.length === 0 && createdIds.length === 0) return NO_CHANGE;

    const storeName = domainToDisplayName(origin);
    const summary =
      added.length > 0 && removedItems === 0 && updatedQty === 0
        ? added.length === 1
          ? t('Added · {title}', { title: added[0]!.item.title })
          : t('Added {n} item from your {store} bag|Added {n} items from your {store} bag', { n: added.length, store: storeName })
        : removedItems > 0 && updatedQty === 0
        ? snapshotItems.length === 0
          ? t('Cleared {n} item from {store}|Cleared {n} items from {store}', { n: removedItems, store: storeName })
          : t('Removed {n} item from OneBag|Removed {n} items from OneBag', { n: removedItems })
        : t('Updated your {store} items', { store: storeName });
    return {
      changedCount: restoreRecords.length + createdIds.length,
      removedItems,
      updatedQty,
      addedItems: added.length,
      addedUnits: added.reduce((n, r) => n + r.item.quantity - r.previousQty, 0),
      addedRecords: added.map((r) => r.item),
      restoreRecords,
      createdIds,
      summary,
    };
  });
  if (result.changedCount > 0) await announceChange();
  else if (learnedAny) notifySync();
  return result;
}

/** Remove one item, one specific variant, or clear everything that was in the store's cart. */
export async function removeFromStoreCart(
  origin: string,
  target: CartTarget & { removeAll?: boolean; decrementOnly?: boolean },
): Promise<SyncChangeResult> {
  // An emptied cart is just an empty snapshot: items that were never in that cart stay put
  if (target.removeAll) return reconcileStoreCartSnapshot(origin, [], 0);

  const result = await db.transaction('rw', db.items, async (): Promise<SyncChangeResult> => {
    const found = findTarget(await activeStoreItems(origin), target);
    if (found) {
      const { item, idx } = found;
      const restoreRecords = [structuredClone(item)];
      const now = Date.now();
      const lines = linesOf(item);
      const cur = lines[idx]!;
      const shortTitle = item.title.slice(0, 28);

      if (target.decrementOnly && cur.quantity > 1) {
        lines[idx] = { ...cur, quantity: cur.quantity - 1 };
        await db.items.update(item.id, { ...fieldsFromLines(lines), updatedAt: now });
        return { changedCount: 1, removedItems: 0, updatedQty: 1, restoreRecords, summary: t('Updated {title} (qty → {n})', { title: shortTitle, n: cur.quantity - 1 }) };
      }

      lines.splice(idx, 1);
      await db.items.update(item.id, lines.length > 0 ? { ...fieldsFromLines(lines), updatedAt: now } : { deletedAt: now, updatedAt: now });
      return {
        changedCount: 1,
        removedItems: 1,
        updatedQty: 0,
        restoreRecords,
        summary: lines.length > 0 ? t('Removed {size} of {title}', { size: cur.label, title: shortTitle }) : t('Removed {title}', { title: shortTitle }),
      };
    }
    return NO_CHANGE;
  });
  if (result.changedCount > 0) await announceChange();
  return result;
}

/** Update exact quantity from a targeted store PATCH/PUT cart update. */
export async function updateStoreCartItemQty(
  origin: string,
  target: CartTarget,
  quantity: number,
  sentAt = Date.now(),
  answeredAt = Date.now(),
): Promise<SyncChangeResult> {
  if (quantity <= 0) return removeFromStoreCart(origin, target);
  const clamped = Math.min(99, Math.max(1, Math.round(quantity)));

  const result = await db.transaction('rw', db.items, async (): Promise<SyncChangeResult> => {
    const found = findTarget(await activeStoreItems(origin), target);
    if (found) {
      const { item, idx } = found;
      const lines = linesOf(item);
      const state = cartState(origin);
      const key = lineKey(groupKeyOf(item), lines[idx]!.label);
      const word: Word = { sentAt, answeredAt, read: false };
      const last = state.lines.get(key);
      if (laterBy(state.word, word) > 0 || (last && laterBy(last, word) > 0)) return { ...NO_CHANGE, known: true };
      state.lines.set(key, word);
      if (lines[idx]!.quantity === clamped) return { ...NO_CHANGE, known: true };
      const restoreRecords = [structuredClone(item)];
      lines[idx] = { ...lines[idx]!, quantity: clamped, inStoreCart: true };
      await db.items.update(item.id, { ...fieldsFromLines(lines), updatedAt: Date.now() });
      return { known: true, changedCount: 1, removedItems: 0, updatedQty: 1, restoreRecords, summary: t('Updated {title} (qty → {n})', { title: item.title.slice(0, 26), n: clamped }) };
    }
    return { ...NO_CHANGE, known: false };
  });
  if (result.changedCount > 0) await announceChange();
  return result;
}

/** Just added: what the bag shows is the price it was added at, not a price drop. */
const JUST_ADDED_MS = 2 * 60_000;

/** The unit prices a slide-out bag shows for things that are already in OneBag. */
export async function noteBagPrices(origin: string, rows: Array<{ target: CartTarget; priceMinor: number; currency: string }>): Promise<void> {
  if (rows.length === 0) return;
  const changed = await db.transaction('rw', db.items, async () => {
    const active = await activeStoreItems(origin);
    if (active.length === 0) return 0;
    const now = Date.now();
    const dirty = new Map<string, CartItemRecord>();

    for (const { target, priceMinor, currency } of rows) {
      const found = findTarget(active, target ?? {});
      if (!found || found.item.currency.toUpperCase() !== String(currency).toUpperCase()) continue;
      const { item, idx } = found;
      const lines = linesOf(item);
      const line = lines[idx]!;
      const rounded = Math.round(priceMinor);
      if (!Number.isFinite(priceMinor) || rounded <= 0 || line.priceMinor === rounded || !isPlausiblePriceUpdate(line.priceMinor, rounded)) continue;
      const justAdded = now - item.createdAt < JUST_ADDED_MS;
      lines[idx] = justAdded ? { ...line, priceMinor: rounded, addedPriceMinor: rounded } : repriced(line, rounded);
      const fields = fieldsFromLines(lines);
      const nextHistory =
        justAdded && (item.priceHistory?.length ?? 0) <= 1
          ? recordPricePoint(undefined, fields.priceMinor, now)
          : withRecordedPrice(item, fields.priceMinor, now);
      const updated: CartItemRecord = {
        ...item,
        ...fields,
        ...(nextHistory ? { priceHistory: nextHistory } : {}),
        updatedAt: now,
      };
      const pos = active.findIndex((i) => i.id === item.id);
      if (pos >= 0) active[pos] = updated;
      dirty.set(updated.id, updated);
    }

    if (dirty.size > 0) await db.items.bulkPut(Array.from(dirty.values()));
    return dirty.size;
  });
  if (changed > 0) await announceChange();
}

/**
 * When user completes checkout (/thank_you, /order-confirmed), mark items purchased instead of deleting them.
 * `orderKey` identifies the order page, so reopening it later doesn't mark newer items as bought.
 */
export async function markStorePurchasedOnThankYou(origin: string, orderKey?: string | null): Promise<SyncChangeResult> {
  const result = await db.transaction('rw', db.items, db.stores, async (): Promise<SyncChangeResult> => {
    const store = await db.stores.get(origin);
    if (orderKey && store?.lastOrderKey === orderKey) return NO_CHANGE;
    if (orderKey && store) await db.stores.update(origin, { lastOrderKey: orderKey });

    const now = Date.now();
    const restoreRecords: CartItemRecord[] = [];
    const toPut: CartItemRecord[] = [];
    const createdIds: string[] = [];
    for (const item of await activeStoreItems(origin)) {
      const lines = linesOf(item);
      const isBought = (v: ItemVariantLine) => v.inStoreCart ?? item.inStoreCart ?? item.captureSource !== 'manual';
      const boughtLines = lines.filter(isBought);
      const others = lines.filter((v) => !isBought(v));
      if (boughtLines.length === 0) continue;
      // The store's cart can still list the order for a moment
      await noteDecision([item], true, (label) => boughtLines.some((v) => v.label === label));
      restoreRecords.push(structuredClone(item));
      if (others.length === 0) {
        toPut.push({ ...item, ...boughtNow(now), status: 'purchased', updatedAt: now });
        continue;
      }
      // Only one size was in the order: that one moves to History, the sizes still being considered stay in the bag
      const boughtId = makeId();
      createdIds.push(boughtId);
      toPut.push({ ...item, ...fieldsFromLines(boughtLines), id: boughtId, ...boughtNow(now), status: 'purchased', updatedAt: now });
      toPut.push({ ...item, ...fieldsFromLines(others), updatedAt: now });
    }
    const count = restoreRecords.length;
    if (count === 0) return NO_CHANGE;
    await db.items.bulkPut(toPut);
    return {
      changedCount: count,
      removedItems: 0,
      updatedQty: count,
      restoreRecords,
      createdIds,
      summary: t('Marked {n} {store} item as bought|Marked {n} {store} items as bought', { n: count, store: domainToDisplayName(origin) }),
    };
  });
  if (result.changedCount > 0) await announceChange();
  return result;
}

export async function loadSampleBag(): Promise<void> {
  const settings = await getSettings();
  const { stores, items } = createSampleData(settings.deviceId);
  await db.transaction('rw', db.stores, db.items, async () => {
    // Never replace what is known about a store the shopper really uses
    const known = new Set((await db.stores.toArray()).map((s) => s.origin));
    await db.stores.bulkPut(stores.filter((s) => !known.has(s.origin)));
    await db.items.bulkPut(items);
  });
  notifySync();
  await updateExtensionBadge();
}

export async function clearSampleBag(): Promise<void> {
  await db.transaction('rw', db.items, db.stores, removeSamples);
  await announceChange();
}

/** The example bag is only there to look at: it goes when asked, and by itself once something real comes in. */
async function removeSamples(): Promise<void> {
  const samples = await db.items.filter((i) => Boolean(i.isSample)).toArray();
  if (samples.length === 0) return;
  await db.items.bulkDelete(samples.map((i) => i.id));
  for (const origin of new Set(samples.map((i) => i.origin))) {
    const store = await db.stores.get(origin);
    const used =
      store?.ignored ||
      store?.allowlisted ||
      store?.dismissed?.length ||
      store?.promoCode ||
      store?.storeNote ||
      store?.freeShippingThresholdMinor ||
      (await db.items.where('origin').equals(origin).count()) > 0;
    if (!used) await db.stores.delete(origin);
  }
}

/** Clear in-memory cart ordering cache (used on deleteAllData / ONEBAG_STOP_ALL). */
export function clearRuntimeCartCache(): void {
  latestCarts.clear();
}

export async function deleteAllData(): Promise<void> {
  await db.transaction('rw', db.items, db.stores, db.settings, async () => {
    await db.items.clear();
    await db.stores.clear();
    await db.settings.clear();
  });
  setRuntimeFxRates(null);
  latestCarts.clear();
  notifySync();
  await updateExtensionBadge();
}

let badgeTimer: ReturnType<typeof setTimeout> | undefined;

/** Counting means reading the whole bag, so a burst of changes is counted once, after it settles. */
export async function updateExtensionBadge(): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.action?.setBadgeText) return;
  clearTimeout(badgeTimer);
  badgeTimer = setTimeout(() => {
    badgeTimer = undefined;
    void refreshBadge().catch(() => {});
  }, 80);
}

/** Immediately flush the badge count so a terminating MV3 service worker never drops an update. */
export async function flushExtensionBadge(): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.action?.setBadgeText) return;
  clearTimeout(badgeTimer);
  badgeTimer = undefined;
  await refreshBadge().catch(() => {});
}

async function refreshBadge(): Promise<void> {
  let total = 0;
  await db.items
    .where('status')
    .equals('in_bag')
    .each((i) => {
      if (!i.deletedAt) total += i.quantity;
    });
  await chrome.action.setBadgeText({ text: total > 999 ? '999+' : total > 0 ? String(total) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#1F1B16' });
}

const MAX_BACKUP_BYTES = 25 * 1024 * 1024;

function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

export async function exportBackupJson(options?: { compact?: boolean; passphrase?: string }): Promise<string> {
  const [items, stores, settings] = await Promise.all([
    db.items.toArray(),
    db.stores.toArray(),
    getSettings(),
  ]);
  const compact = options?.compact === true;
  const outItems = compact
    ? items.map((item) => ({
        ...item,
        imageUrl: item.imageUrl && /^data:/i.test(item.imageUrl) ? null : item.imageUrl,
      }))
    : items;
  const outStores = compact
    ? stores.map((store) => ({
        ...store,
        logoDataUrl: store.logoDataUrl && /^data:/i.test(store.logoDataUrl) ? null : store.logoDataUrl,
      }))
    : stores;
  const json = JSON.stringify({ schemaVersion: 1, exportedAt: Date.now(), items: outItems, stores: outStores, settings }, null, 2);
  if (options?.passphrase && options.passphrase.length > 0) {
    return encryptBackupPayload(json, options.passphrase);
  }
  return json;
}

export async function importBackupJson(raw: string, passphrase?: string): Promise<{ imported: number; skipped: number }> {
  if (typeof raw !== 'string') {
    throw new Error('That file is not a OneBag backup (it is not valid JSON).');
  }
  if (raw.length > MAX_BACKUP_BYTES || utf8ByteLength(raw) > MAX_BACKUP_BYTES) {
    throw new Error('Backup file is too large (max 25 MB). Try exporting a compact backup without cached photos.');
  }

  let payloadRaw = raw;
  if (isEncryptedBackup(raw)) {
    if (!passphrase) {
      const err = new Error('ENCRYPTED_BACKUP_NEEDS_PASSPHRASE') as Error & { code?: string };
      err.code = 'PASSPHRASE_REQUIRED';
      throw err;
    }
    payloadRaw = await decryptBackupPayload(raw, passphrase);
    if (payloadRaw.length > MAX_BACKUP_BYTES || utf8ByteLength(payloadRaw) > MAX_BACKUP_BYTES) {
      throw new Error('Backup file is too large (max 25 MB).');
    }
  }

  let parsed: { items?: unknown; stores?: unknown; settings?: Partial<OneBagSettings> } | null = null;
  try {
    parsed = JSON.parse(payloadRaw);
  } catch {
    throw new Error('That file is not a OneBag backup (it is not valid JSON).');
  }
  if (!parsed || !Array.isArray(parsed.items)) throw new Error('Invalid backup file: missing items array.');
  if (parsed.items.length > 5000) throw new Error('Backup too large (max 5,000 items).');

  // Detach imported items from store carts so empty-cart visits on another device never delete them
  const cleanItems = parsed.items
    .map(sanitizeImportedItem)
    .filter((i): i is CartItemRecord => i !== null)
    .map(detachFromStoreCart);
  const cleanStores = Array.isArray(parsed.stores)
    ? parsed.stores.map(sanitizeImportedStore).filter((s): s is StoreRecord => s !== null)
    : [];
  const hasRealItems = cleanItems.some((i) => !i.isSample);

  await db.transaction('rw', db.items, db.stores, async () => {
    if (hasRealItems) await removeSamples();
    // Merge stores into existing records instead of clobbering local ignored / lastOrderKey / dismissed flags
    for (const incoming of cleanStores) {
      const existing = await db.stores.get(incoming.origin);
      if (!existing) {
        await db.stores.put(incoming);
      } else {
        const mergedDismissed = Array.from(
          new Set([...(existing.dismissed ?? []), ...(incoming.dismissed ?? [])]),
        ).slice(-MAX_DISMISSED);
        await db.stores.put({
          ...incoming,
          ...existing,
          displayName: existing.displayName || incoming.displayName,
          logoDataUrl: existing.logoDataUrl || incoming.logoDataUrl || null,
          platform: existing.platform !== 'custom' ? existing.platform : incoming.platform,
          syncMode: existing.syncMode === 'live-api' ? 'live-api' : incoming.syncMode,
          cartUrl: existing.cartUrl || incoming.cartUrl || null,
          returnDays: existing.returnDays ?? incoming.returnDays,
          ignored: existing.ignored ?? incoming.ignored,
          allowlisted: existing.allowlisted ?? incoming.allowlisted,
          lastOrderKey: existing.lastOrderKey ?? incoming.lastOrderKey ?? null,
          dismissed: mergedDismissed.length > 0 ? mergedDismissed : undefined,
          promoCode: existing.promoCode ?? incoming.promoCode,
          storeNote: existing.storeNote ?? incoming.storeNote,
          freeShippingThresholdMinor: existing.freeShippingThresholdMinor ?? incoming.freeShippingThresholdMinor,
          freeShippingCurrency: existing.freeShippingCurrency ?? incoming.freeShippingCurrency,
          updatedAt: Math.max(existing.updatedAt, incoming.updatedAt),
        });
      }
    }
    if (cleanItems.length > 0) await db.items.bulkPut(cleanItems);
  });

  if (parsed.settings && typeof parsed.settings === 'object') {
    const allowedCurrencies = new Set<OneBagSettings['displayCurrency']>(['INR', 'USD', 'EUR', 'GBP', 'AED', 'JPY']);
    const allowedRegions = new Set<OneBagSettings['region']>(['in', 'us', 'gb', 'eu']);
    const allowedLanguages = new Set<OneBagSettings['language']>(['auto', 'en', 'hi', 'es', 'fr']);
    const allowedThemes = new Set<ThemePreference>(['auto', 'light', 'dark']);
    const s = parsed.settings;
    await saveSettings({
      ...(s.displayCurrency && allowedCurrencies.has(s.displayCurrency) ? { displayCurrency: s.displayCurrency } : {}),
      ...(s.region && allowedRegions.has(s.region) ? { region: s.region } : {}),
      ...(s.language && allowedLanguages.has(s.language) ? { language: s.language } : {}),
      ...(s.theme && allowedThemes.has(s.theme) ? { theme: s.theme } : {}),
      ...(s.priceWatch === null || typeof s.priceWatch === 'boolean' ? { priceWatch: s.priceWatch } : {}),
      ...(typeof s.liveFxRates === 'boolean' ? { liveFxRates: s.liveFxRates } : {}),
      ...(s.monthlyBudgetMinor === null || (typeof s.monthlyBudgetMinor === 'number' && Number.isFinite(s.monthlyBudgetMinor) && s.monthlyBudgetMinor > 0)
        ? { monthlyBudgetMinor: s.monthlyBudgetMinor === null ? null : Math.round(s.monthlyBudgetMinor) }
        : {}),
      ...(typeof s.showCaptureToast === 'boolean' ? { showCaptureToast: s.showCaptureToast } : {}),
      ...(typeof s.cacheThumbnails === 'boolean' ? { cacheThumbnails: s.cacheThumbnails } : {}),
    });
  }
  await announceChange();
  return { imported: cleanItems.length, skipped: parsed.items.length - cleanItems.length };
}
