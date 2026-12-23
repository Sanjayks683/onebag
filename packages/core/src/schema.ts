export type CategoryId =
  | 'clothes'
  | 'footwear'
  | 'skincare'
  | 'makeup'
  | 'haircare'
  | 'fragrance'
  | 'accessories'
  | 'jewelry'
  | 'home'
  | 'other';

export const CATEGORY_META: Record<CategoryId, { label: string; shortLabel: string; order: number }> = {
  clothes: { label: 'Clothes', shortLabel: 'Clothes', order: 1 },
  footwear: { label: 'Footwear', shortLabel: 'Shoes', order: 2 },
  skincare: { label: 'Skincare', shortLabel: 'Skincare', order: 3 },
  makeup: { label: 'Makeup', shortLabel: 'Makeup', order: 4 },
  haircare: { label: 'Haircare', shortLabel: 'Hair', order: 5 },
  fragrance: { label: 'Fragrance', shortLabel: 'Fragrance', order: 6 },
  accessories: { label: 'Accessories', shortLabel: 'Accessories', order: 7 },
  jewelry: { label: 'Jewelry', shortLabel: 'Jewelry', order: 8 },
  home: { label: 'Home & Living', shortLabel: 'Home', order: 9 },
  other: { label: 'Other', shortLabel: 'Other', order: 10 },
};

export type DepartmentId = 'wardrobe' | 'beauty' | 'accessories';

export const DEPARTMENT_ORDER: DepartmentId[] = ['wardrobe', 'beauty', 'accessories'];

export const DEPARTMENT_META: Record<
  DepartmentId,
  {
    label: string;
    shortLabel: string;
    subtitle: string;
    accent: string;
    accentDeep: string;
    wash: string;
    border: string;
    categories: CategoryId[];
  }
> = {
  wardrobe: {
    label: 'Wardrobe',
    shortLabel: 'Wardrobe',
    subtitle: 'Clothes & footwear',
    accent: '#b44a2c',
    accentDeep: '#6f2a17',
    wash: '#fdf1ec',
    border: '#eccbc0',
    categories: ['clothes', 'footwear'],
  },
  beauty: {
    label: 'Beauty',
    shortLabel: 'Beauty',
    subtitle: 'Skincare, makeup & hair',
    accent: '#1b6f52',
    accentDeep: '#114634',
    wash: '#eaf7f1',
    border: '#b9dfd0',
    categories: ['skincare', 'makeup', 'haircare'],
  },
  accessories: {
    label: 'Accessories & More',
    shortLabel: 'Accessories',
    subtitle: 'Fragrance, jewelry, home & more',
    accent: '#9e6217',
    accentDeep: '#5e380b',
    wash: '#fdf4e2',
    border: '#ebd4a5',
    categories: ['fragrance', 'jewelry', 'accessories', 'home', 'other'],
  },
};

export const CATEGORY_COLORS: Record<CategoryId, string> = {
  clothes: '#b44a2c',
  footwear: '#264f73',
  skincare: '#1b6f52',
  makeup: '#b22e5f',
  haircare: '#7f5236',
  fragrance: '#a66a1d',
  accessories: '#525a6e',
  jewelry: '#c08a24',
  home: '#4e6b4f',
  other: '#766a5e',
};

export function getDepartmentForCategory(category: CategoryId): DepartmentId {
  if (category === 'clothes' || category === 'footwear') return 'wardrobe';
  if (category === 'skincare' || category === 'makeup' || category === 'haircare') return 'beauty';
  return 'accessories';
}

export type PlatformKind =
  | 'shopify'
  | 'woocommerce'
  | 'bigcommerce'
  | 'magento'
  | 'sfcc'
  | 'custom';

export type SyncMode = 'live-api' | 'capture-only';

export type CaptureSource = 'network' | 'json-ld' | 'opengraph' | 'dom' | 'manual' | 'llm' | 'sample';

export type ItemStatus = 'in_bag' | 'saved' | 'purchased';

export type CurrencyCode = 'INR' | 'USD' | 'EUR' | 'GBP' | 'AED' | 'JPY';

export type MatchStatus =
  | 'exact_match'
  | 'better_pack'
  | 'different_size'
  | 'possible_dupe'
  | 'possible_counterfeit'
  | 'unverified';

export interface UnitSize {
  value: number;
  unit: 'ml' | 'g' | 'oz' | 'count';
  packCount: number;
}

export interface FabricFiber {
  name: string;
  pct: number;
}

export interface FabricInfo {
  fibers: FabricFiber[];
  raw: string;
  syntheticHeavy: boolean;
  utilityException: boolean;
  note: string | null;
}

export interface AlternateOffer {
  merchant: string;
  title: string;
  url: string;
  priceMinor: number;
  currency: string;
  matchStatus: MatchStatus;
  unitSize?: UnitSize | null;
  unitPriceMinor: number | null;
  savingsMinor: number | null;
  source: 'serpapi' | 'serper' | 'searxng' | 'manual' | 'sample';
  fetchedAt: number;
}

export interface StoreRecord {
  origin: string;
  displayName: string;
  logoDataUrl: string | null;
  monogramColor: string;
  platform: PlatformKind;
  syncMode: SyncMode;
  cartUrl: string | null;
  allowlisted?: boolean;
  ignored?: boolean;
  /** Last order-confirmation page already applied, so reopening it never re-marks newer items as bought. */
  lastOrderKey?: string | null;
  /** Lines the shopper took out of OneBag while this store's cart still had them, so the cart can't bring them back. */
  dismissed?: string[];
  updatedAt: number;
}

export interface ItemAttributes {
  color?: string;
  itemType?: string;
  activeIngredient?: string;
  routineStep?: 'cleanser' | 'exfoliant' | 'treatment' | 'hydrator' | 'moisturizer' | 'sunscreen';
}

export interface ItemVariantLine {
  label: string;
  quantity: number;
  priceMinor: number;
  /** Unit price when the shopper added it, for "price dropped since you added it". */
  addedPriceMinor?: number;
  sku?: string | null;
  /** True once this line was seen in (or added to) the store's own cart. */
  inStoreCart?: boolean;
}

export interface CartItemRecord {
  id: string;
  fingerprint: string;
  productGroupKey?: string;
  origin: string;
  productUrl: string;
  title: string;
  brand: string | null;
  imageUrl: string | null;
  variantLabel: string | null;
  variants?: ItemVariantLine[];
  sku?: string | null;
  /** True once this item was seen in (or added to) the store's own cart. Only those are removed by cart sync. */
  inStoreCart?: boolean;
  priceMinor: number;
  /** Unit price when the shopper added it (single-size items; sized ones keep it per line). */
  addedPriceMinor?: number;
  mrpMinor: number | null;
  currency: string;
  quantity: number;
  category: CategoryId;
  subCategory: string | null;
  gtin: string | null;
  unitSize: UnitSize | null;
  fabric: FabricInfo | null;
  ingredientsRaw: string | null;
  detectedActives: string[];
  attributes: ItemAttributes;
  alternateOffers: AlternateOffer[];
  offersCheckedAt: number | null;
  estimatedWears: number;
  note?: string | null;
  status: ItemStatus;
  captureSource: CaptureSource;
  confidence: number;
  isSample?: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  deviceId: string;
}

export interface OverlapGroup {
  key: string;
  label: string;
  category: CategoryId;
  itemIds: string[];
  totalMinor: number;
  currency: string;
}

export interface RoutineConflict {
  id: string;
  severity: 'high' | 'caution' | 'duplicate' | 'compatible';
  title: string;
  detail: string;
  itemIds: string[];
  actives: string[];
}

export interface CaptureLogEntry {
  id: string;
  timestamp: number;
  origin: string;
  source: CaptureSource | 'classifier';
  status: 'captured' | 'merged' | 'ignored' | 'failed';
  detail: string;
  confidence?: number;
}

export type PriceMatchProviderKind = 'smart-links' | 'serpapi' | 'serper' | 'searxng';
export type AiProviderKind = 'off' | 'lmstudio' | 'gemini' | 'openai';

export interface OneBagSettings {
  /** When the shopper agreed to OneBag reading store pages. Until then it does nothing on any page. */
  agreedAt: number | null;
  displayCurrency: CurrencyCode;
  region: 'in' | 'us' | 'gb' | 'eu';
  monthlyBudgetMinor: number | null;
  showCaptureToast: boolean;
  cacheThumbnails: boolean;
  priceMatchProvider: PriceMatchProviderKind;
  serpApiKey: string;
  serperApiKey: string;
  searxngUrl: string;
  aiProvider: AiProviderKind;
  lmStudioUrl: string;
  lmStudioModel: string;
  geminiApiKey: string;
  openaiApiKey: string;
  deviceId: string;
}

export const DEFAULT_SETTINGS: OneBagSettings = {
  agreedAt: null,
  displayCurrency: 'INR',
  region: 'in',
  monthlyBudgetMinor: null,
  showCaptureToast: true,
  cacheThumbnails: true,
  priceMatchProvider: 'smart-links',
  serpApiKey: '',
  serperApiKey: '',
  searxngUrl: '',
  aiProvider: 'off',
  lmStudioUrl: 'http://127.0.0.1:1234',
  lmStudioModel: 'qwen/qwen3.5-9b',
  geminiApiKey: '',
  openaiApiKey: '',
  deviceId: 'local-browser',
};

export interface ExtractedProductCandidate {
  origin: string;
  productUrl: string;
  title?: string | null;
  brand?: string | null;
  imageUrl?: string | null;
  variantLabel?: string | null;
  priceMinor?: number | null;
  /** The price depends on the size and this one may not be the shopper's size. */
  priceVaries?: boolean;
  mrpMinor?: number | null;
  currency?: string | null;
  quantity?: number;
  /** `quantity` is the line's full quantity in the store cart, not the amount just added. */
/** Everything written in the store's cart row, for matching it when the name isn't exactly the same. */
  rowText?: string;
  quantityIsTotal?: boolean;
  gtin?: string | null;
  sku?: string | null;
  /** Category the shopper picked by hand; wins over auto-detection. */
  category?: CategoryId | null;
  schemaCategory?: string | null;
  breadcrumbs?: string[];
  description?: string | null;
  specsText?: string | null;
  ingredientsRaw?: string | null;
  source: CaptureSource;
  confidence: number;
}

/** Generate a sortable UUIDv7-like ID without external deps (works in browser, Node, RN). */
export function makeId(): string {
  const now = BigInt(Date.now());
  const tsHex = now.toString(16).padStart(12, '0');
  const bytes = new Uint8Array(10);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const randHex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${tsHex.slice(0, 8)}-${tsHex.slice(8, 12)}-7${randHex.slice(0, 3)}-${((parseInt(randHex.slice(3, 4), 16) & 0x3) | 0x8).toString(16)}${randHex.slice(4, 7)}-${randHex.slice(7, 19)}`;
}

/** Decode common HTML entities commonly emitted in JSON-LD and meta tags (e.g., "Neeman&#39;s"). */
export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;|&#x27;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    })
    // Last, so "&amp;lt;" decodes once to "&lt;" instead of twice to "<"
    .replace(/&amp;/gi, '&');
}

/** Exact minor-unit line total across all merged sizes/variants of a product card. */
export function getItemLineTotalMinor(item: Pick<CartItemRecord, 'priceMinor' | 'quantity' | 'variants'>): number {
  if (item.variants && item.variants.length === 1) {
    return item.variants[0]!.priceMinor * item.quantity;
  }
  if (item.variants && item.variants.length > 1) {
    return item.variants.reduce((sum, v) => sum + v.priceMinor * v.quantity, 0);
  }
  return item.priceMinor * item.quantity;
}

/** Human-friendly label summarizing multiple sizes/variants on one card (e.g. "2 sizes · M, L"). */
export function formatVariantSummary(variants: ItemVariantLine[]): string {
  if (variants.length === 0) return '';
  if (variants.length === 1) return variants[0]!.label;
  const allSizes = variants.every((v) =>
    /^(?:size\s+|uk\s+|us\s+|eu\s+)?(?:xxxs|xxs|xs|s|m|l|xl|xxl|xxxl|\d+(?:\.\d+)?)$/i.test(v.label.trim()),
  );
  const word = allSizes ? 'sizes' : 'variants';
  const shortLabels = variants.map((v) => v.label.replace(/^size\s+/i, '').trim()).join(', ');
  return `${variants.length} ${word} · ${shortLabels}`;
}

/** Only allow http/https external URLs — prevents javascript:/data:/vbscript: XSS sinks. */
export function safeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** Simple deterministic FNV-1a hex hash (synchronous across all JS runtimes). */
export function stableHash(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}
