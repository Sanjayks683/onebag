import {
  CATEGORY_META,
  makeId,
  safeHttpUrl,
  type AlternateOffer,
  type CartItemRecord,
  type CategoryId,
  type FabricInfo,
  type ItemAttributes,
  type ItemAvailability,
  type ItemVariantLine,
  type MatchStatus,
  type PricePoint,
  type StoreRecord,
  type UnitSize,
} from './schema.ts';
import { categorizeProduct } from './classifier.ts';
import { detectActives } from './beauty/skincare.ts';
import { domainToDisplayName, isSafeImageUrl, pickMonogramColor } from './extractors/logo.ts';
import { buildItemFingerprint, buildProductGroupKey } from './insights/index.ts';
import { capPriceHistory } from './insights/priceHistory.ts';

const STATUSES = new Set(['in_bag', 'saved', 'purchased']);
const SOURCES = new Set(['network', 'json-ld', 'opengraph', 'dom', 'manual', 'llm', 'sample']);
const AVAILABILITIES = new Set<ItemAvailability>(['in_stock', 'out_of_stock', 'unknown']);
const VALID_UNITS = new Set<UnitSize['unit']>(['ml', 'g', 'oz', 'count']);
const MATCH_STATUSES = new Set<MatchStatus>([
  'exact_match',
  'better_pack',
  'different_size',
  'possible_dupe',
  'possible_counterfeit',
  'unverified',
]);
const OFFER_SOURCES = new Set<AlternateOffer['source']>([
  'serpapi',
  'serper',
  'searxng',
  'manual',
  'sample',
  'observed',
  'in_bag',
]);
const ROUTINE_STEPS = new Set<NonNullable<ItemAttributes['routineStep']>>([
  'cleanser',
  'exfoliant',
  'treatment',
  'hydrator',
  'moisturizer',
  'sunscreen',
]);
const FALLBACK_URL = 'https://onebag.local/';

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const money = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
const quantity = (v: unknown): number => Math.min(99, Math.max(1, Math.round(Number(v) || 1)));
const time = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback);
const optTime = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
const imageUrl = (v: unknown): string | null => {
  const raw = text(v);
  if (!raw || !isSafeImageUrl(raw)) return null;
  return /^data:/i.test(raw) ? raw : safeHttpUrl(raw);
};
const originOf = (v: unknown): string | null => {
  const url = safeHttpUrl(text(v));
  return url ? new URL(url).origin : null;
};

function sanitizeUnitSize(raw: unknown): UnitSize | null {
  if (!isObject(raw)) return null;
  if (typeof raw.unit !== 'string' || !VALID_UNITS.has(raw.unit as UnitSize['unit'])) return null;
  if (typeof raw.value !== 'number' || !Number.isFinite(raw.value) || raw.value <= 0) return null;
  const rawPack = raw.packCount === undefined ? 1 : Number(raw.packCount);
  if (!Number.isFinite(rawPack) || rawPack < 1) return null;
  return {
    value: raw.value,
    unit: raw.unit as UnitSize['unit'],
    packCount: Math.min(999, Math.max(1, Math.round(rawPack))),
  };
}

function sanitizeFabric(raw: unknown): FabricInfo | null {
  if (!isObject(raw) || !Array.isArray(raw.fibers)) return null;
  const fibers = raw.fibers
    .filter(isObject)
    .flatMap((f) => {
      const name = text(f.name);
      const pct = typeof f.pct === 'number' && Number.isFinite(f.pct) && f.pct > 0 && f.pct <= 100 ? f.pct : null;
      return name && pct !== null ? [{ name: name.slice(0, 80), pct }] : [];
    })
    .slice(0, 20);
  if (fibers.length === 0) return null;
  const rawText = text(raw.raw) ?? fibers.map((f) => `${f.pct}% ${f.name}`).join(', ');
  return {
    fibers,
    raw: rawText.slice(0, 200),
    syntheticHeavy: raw.syntheticHeavy === true,
    utilityException: raw.utilityException === true,
    note: text(raw.note)?.slice(0, 200) ?? null,
  };
}

function sanitizeAttributes(raw: unknown, fallback: ItemAttributes): ItemAttributes {
  if (!isObject(raw)) return fallback;
  const attrs: ItemAttributes = {};
  const color = text(raw.color);
  if (color) attrs.color = color.slice(0, 40);
  const itemType = text(raw.itemType);
  if (itemType) attrs.itemType = itemType.slice(0, 60);
  const activeIngredient = text(raw.activeIngredient);
  if (activeIngredient) attrs.activeIngredient = activeIngredient.slice(0, 80);
  if (typeof raw.routineStep === 'string' && ROUTINE_STEPS.has(raw.routineStep as NonNullable<ItemAttributes['routineStep']>)) {
    attrs.routineStep = raw.routineStep as NonNullable<ItemAttributes['routineStep']>;
  }
  return attrs;
}

function sanitizePriceHistory(raw: unknown): PricePoint[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const valid: PricePoint[] = raw.filter(isObject).flatMap((p) => {
    const at = typeof p.at === 'number' && Number.isFinite(p.at) && p.at > 0 ? p.at : null;
    const priceMinor = typeof p.priceMinor === 'number' && Number.isFinite(p.priceMinor) && p.priceMinor > 0 ? Math.round(p.priceMinor) : null;
    return at !== null && priceMinor !== null ? [{ at, priceMinor }] : [];
  });
  return valid.length > 0 ? capPriceHistory(valid, 24) : undefined;
}

function sanitizePriceSpots(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const spots = raw
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0 && s.length <= 200)
    .map((s) => s.trim())
    .slice(0, 20);
  return spots.length > 0 ? spots : undefined;
}

/**
 * Rebuild one backup entry into a record the app can always render. Backups get hand-edited, truncated or written by
 * other versions, and one missing list used to be enough to blank the whole screen. Null means it can't be salvaged.
 */
export function sanitizeImportedItem(raw: unknown): CartItemRecord | null {
  if (!isObject(raw)) return null;
  const title = text(raw.title);
  if (!title) return null;
  const now = Date.now();
  const productUrl = safeHttpUrl(text(raw.productUrl)) ?? FALLBACK_URL;
  const origin = originOf(raw.origin) ?? new URL(productUrl).origin;
  const variantLabel = text(raw.variantLabel);
  const guess = categorizeProduct({ title, variantLabel, productUrl });

  const variants: ItemVariantLine[] = (Array.isArray(raw.variants) ? raw.variants : []).filter(isObject).flatMap((v) => {
    const label = text(v.label);
    return label
      ? [
          {
            label,
            quantity: quantity(v.quantity),
            priceMinor: money(v.priceMinor),
            sku: text(v.sku),
            inStoreCart: v.inStoreCart === true,
            addedPriceMinor: money(v.addedPriceMinor) || undefined,
          },
        ]
      : [];
  });

  // Enforce invariant: single-variant line matches item quantity; multi-variant sums to item quantity
  let itemQty: number;
  if (variants.length === 1) {
    itemQty = raw.quantity === undefined ? variants[0]!.quantity : quantity(raw.quantity);
    variants[0] = { ...variants[0]!, quantity: itemQty };
  } else if (variants.length > 1) {
    itemQty = variants.reduce((s, v) => s + v.quantity, 0);
  } else {
    itemQty = quantity(raw.quantity);
  }

  const offers: AlternateOffer[] = (Array.isArray(raw.alternateOffers) ? raw.alternateOffers : []).filter(isObject).flatMap((o) => {
    const url = safeHttpUrl(text(o.url));
    const merchant = text(o.merchant);
    if (!url || !merchant) return [];
    if (typeof o.matchStatus !== 'string' || !MATCH_STATUSES.has(o.matchStatus as MatchStatus)) return [];
    const offerUnitSize = sanitizeUnitSize(o.unitSize);
    const unitPriceMinor =
      typeof o.unitPriceMinor === 'number' && Number.isFinite(o.unitPriceMinor) && o.unitPriceMinor > 0
        ? o.unitPriceMinor
        : null;
    return [
      {
        merchant: merchant.slice(0, 120),
        title: (text(o.title) ?? merchant).slice(0, 240),
        url,
        priceMinor: money(o.priceMinor),
        currency: text(o.currency)?.toUpperCase().slice(0, 6) ?? 'INR',
        matchStatus: o.matchStatus as MatchStatus,
        ...(offerUnitSize ? { unitSize: offerUnitSize } : {}),
        unitPriceMinor,
        savingsMinor: money(o.savingsMinor) || null,
        source: OFFER_SOURCES.has(o.source as AlternateOffer['source']) ? (o.source as AlternateOffer['source']) : 'manual',
        fetchedAt: time(o.fetchedAt, now),
      },
    ];
  });

  const fabric = sanitizeFabric(raw.fabric);
  const unitSize = sanitizeUnitSize(raw.unitSize);
  const priceHistory = sanitizePriceHistory(raw.priceHistory);
  const priceSpots = sanitizePriceSpots(raw.priceSpots);
  const availability =
    typeof raw.availability === 'string' && AVAILABILITIES.has(raw.availability as ItemAvailability)
      ? (raw.availability as ItemAvailability)
      : undefined;

  return {
    id: text(raw.id) ?? makeId(),
    fingerprint: text(raw.fingerprint) ?? buildItemFingerprint(origin, productUrl, variantLabel),
    productGroupKey: buildProductGroupKey(origin, productUrl, title),
    origin,
    productUrl,
    title,
    brand: text(raw.brand),
    imageUrl: imageUrl(raw.imageUrl),
    variantLabel,
    variants: variants.length > 0 ? variants : undefined,
    sku: text(raw.sku),
    inStoreCart: typeof raw.inStoreCart === 'boolean' ? raw.inStoreCart : undefined,
    priceMinor: money(raw.priceMinor),
    addedPriceMinor: money(raw.addedPriceMinor) || undefined,
    mrpMinor: money(raw.mrpMinor) || null,
    currency: text(raw.currency)?.toUpperCase() ?? 'INR',
    quantity: itemQty,
    category: typeof raw.category === 'string' && raw.category in CATEGORY_META ? (raw.category as CategoryId) : guess.category,
    subCategory: text(raw.subCategory),
    gtin: text(raw.gtin),
    unitSize,
    fabric,
    ingredientsRaw: text(raw.ingredientsRaw),
    detectedActives: Array.isArray(raw.detectedActives)
      ? raw.detectedActives.filter((a): a is string => typeof a === 'string')
      : detectActives(title),
    attributes: sanitizeAttributes(raw.attributes, guess.attributes),
    alternateOffers: offers,
    offersCheckedAt: typeof raw.offersCheckedAt === 'number' && Number.isFinite(raw.offersCheckedAt) ? raw.offersCheckedAt : null,
    estimatedWears: Math.max(1, Math.round(Number(raw.estimatedWears) || 30)),
    note: text(raw.note),
    status: STATUSES.has(raw.status as string) ? (raw.status as CartItemRecord['status']) : 'in_bag',
    captureSource: SOURCES.has(raw.captureSource as string) ? (raw.captureSource as CartItemRecord['captureSource']) : 'manual',
    confidence: typeof raw.confidence === 'number' && Number.isFinite(raw.confidence) ? raw.confidence : 1,
    isSample: raw.isSample === true ? true : undefined,
    boughtAt: optTime(raw.boughtAt),
    returnBy: raw.returnBy === null ? null : optTime(raw.returnBy),
    returnReminded: raw.returnReminded === true ? true : undefined,
    priceCheckedAt: optTime(raw.priceCheckedAt),
    priceSpots,
    priceHistory,
    targetPriceMinor: money(raw.targetPriceMinor) || undefined,
    availability,
    availabilityCheckedAt: optTime(raw.availabilityCheckedAt),
    createdAt: time(raw.createdAt, now),
    updatedAt: time(raw.updatedAt, now),
    deletedAt: typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt) ? raw.deletedAt : null,
    deviceId: text(raw.deviceId) ?? 'imported',
  };
}

export function sanitizeImportedStore(raw: unknown): StoreRecord | null {
  if (!isObject(raw)) return null;
  const origin = originOf(raw.origin);
  if (!origin) return null;
  const rawPromo = text(raw.promoCode);
  const promoCode = rawPromo && rawPromo.length <= 48 && !/[\r\n]/.test(rawPromo) ? rawPromo : undefined;
  const rawStoreNote = text(raw.storeNote);
  const storeNote = rawStoreNote && rawStoreNote.length <= 200 ? rawStoreNote : undefined;
  const freeShippingThresholdMinor =
    typeof raw.freeShippingThresholdMinor === 'number' &&
    Number.isSafeInteger(raw.freeShippingThresholdMinor) &&
    raw.freeShippingThresholdMinor > 0
      ? raw.freeShippingThresholdMinor
      : undefined;
  const rawFreeShipCur = text(raw.freeShippingCurrency)?.toUpperCase();
  const freeShippingCurrency = rawFreeShipCur && /^[A-Z]{3}$/.test(rawFreeShipCur) ? rawFreeShipCur : undefined;

  return {
    origin,
    displayName: text(raw.displayName) ?? domainToDisplayName(origin),
    logoDataUrl: imageUrl(raw.logoDataUrl),
    monogramColor: /^#[0-9a-f]{3,8}$/i.test(text(raw.monogramColor) ?? '') ? text(raw.monogramColor)! : pickMonogramColor(origin),
    platform: (['shopify', 'woocommerce', 'bigcommerce', 'magento', 'sfcc'] as const).find((p) => p === raw.platform) ?? 'custom',
    syncMode: raw.syncMode === 'live-api' ? 'live-api' : 'capture-only',
    cartUrl: safeHttpUrl(text(raw.cartUrl)),
    allowlisted: raw.allowlisted === true ? true : undefined,
    ignored: raw.ignored === true ? true : undefined,
    lastOrderKey: text(raw.lastOrderKey),
    returnDays: money(raw.returnDays) || undefined,
    priceRestUntil: optTime(raw.priceRestUntil),
    dismissed: Array.isArray(raw.dismissed) ? raw.dismissed.filter((d): d is string => typeof d === 'string' && d.length < 400).slice(-200) : undefined,
    promoCode,
    storeNote,
    freeShippingThresholdMinor,
    freeShippingCurrency,
    updatedAt: time(raw.updatedAt, Date.now()),
  };
}

export const ENCRYPTED_BACKUP_FORMAT = 'onebag-encrypted-v1' as const;
const ENCRYPTED_BACKUP_KDF = 'PBKDF2-SHA256' as const;
const PBKDF2_ITERATIONS = 210_000;

export interface EncryptedBackupEnvelope {
  format: typeof ENCRYPTED_BACKUP_FORMAT;
  kdf: typeof ENCRYPTED_BACKUP_KDF;
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveBackupKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  usage: 'encrypt' | 'decrypt',
): Promise<CryptoKey> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('WebCrypto is not available in this environment.');
  }
  const encoder = new TextEncoder();
  const baseKey = await subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  );
}

/** True when `raw` is a JSON envelope created by `encryptBackupPayload`. */
export function isEncryptedBackup(raw: string): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) return false;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return (
      isObject(parsed) &&
      parsed.format === ENCRYPTED_BACKUP_FORMAT &&
      typeof parsed.salt === 'string' &&
      typeof parsed.iv === 'string' &&
      typeof parsed.ciphertext === 'string'
    );
  } catch {
    return false;
  }
}

/**
 * Encrypt a plaintext backup JSON string with a user passphrase using zero-dependency WebCrypto
 * (PBKDF2-SHA256 210,000 iterations + AES-256-GCM).
 */
export async function encryptBackupPayload(plaintextJson: string, passphrase: string): Promise<string> {
  if (!passphrase || typeof passphrase !== 'string') {
    throw new Error('Passphrase is required to encrypt backup.');
  }
  if (typeof globalThis.crypto?.getRandomValues !== 'function' || !globalThis.crypto?.subtle) {
    throw new Error('WebCrypto is not available in this environment.');
  }
  const salt = new Uint8Array(new ArrayBuffer(16));
  const iv = new Uint8Array(new ArrayBuffer(12));
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const key = await deriveBackupKey(passphrase, salt, PBKDF2_ITERATIONS, 'encrypt');
  const encoded = new TextEncoder().encode(plaintextJson);
  const cipherBuf = await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);

  const envelope: EncryptedBackupEnvelope = {
    format: ENCRYPTED_BACKUP_FORMAT,
    kdf: ENCRYPTED_BACKUP_KDF,
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
  };
  return JSON.stringify(envelope, null, 2);
}

/**
 * Decrypt a JSON envelope produced by `encryptBackupPayload`.
 * Throws a clear error if the passphrase is wrong or the payload is corrupted.
 */
export async function decryptBackupPayload(raw: string, passphrase: string): Promise<string> {
  if (!passphrase || typeof passphrase !== 'string') {
    throw new Error('Passphrase is required to unlock this backup.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Encrypted backup file is corrupted or not valid JSON.');
  }
  if (
    !isObject(parsed) ||
    parsed.format !== ENCRYPTED_BACKUP_FORMAT ||
    parsed.kdf !== ENCRYPTED_BACKUP_KDF ||
    typeof parsed.iterations !== 'number' ||
    !Number.isInteger(parsed.iterations) ||
    parsed.iterations < 10_000 ||
    parsed.iterations > 5_000_000 ||
    typeof parsed.salt !== 'string' ||
    typeof parsed.iv !== 'string' ||
    typeof parsed.ciphertext !== 'string'
  ) {
    throw new Error('Encrypted backup file has an unsupported or corrupted header.');
  }

  let salt: Uint8Array<ArrayBuffer>;
  let iv: Uint8Array<ArrayBuffer>;
  let ciphertext: Uint8Array<ArrayBuffer>;
  try {
    salt = base64ToBytes(parsed.salt);
    iv = base64ToBytes(parsed.iv);
    ciphertext = base64ToBytes(parsed.ciphertext);
  } catch {
    throw new Error('Encrypted backup file is corrupted (invalid base64 data).');
  }

  if (salt.length < 16 || iv.length !== 12 || ciphertext.length <= 16) {
    throw new Error('Encrypted backup file is corrupted or truncated.');
  }

  const key = await deriveBackupKey(passphrase, salt, parsed.iterations, 'decrypt');
  try {
    const plainBuf = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    return new TextDecoder().decode(plainBuf);
  } catch {
    throw new Error('Could not unlock encrypted backup — wrong passphrase or corrupted file.');
  }
}

