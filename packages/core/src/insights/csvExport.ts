import {
  CATEGORY_META,
  formatVariantSummary,
  getItemLineTotalMinor,
  safeHttpUrl,
  type CartItemRecord,
  type ItemStatus,
  type StoreRecord,
} from '../schema.ts';
import { domainToDisplayName, isPlaceholderOrigin } from '../extractors/logo.ts';
import { minorMultiplier } from '../extractors/price.ts';
import { canonicalizeProductUrl, convertMinor } from './index.ts';

export interface CsvExportOptions {
  scope?: 'bag' | 'saved' | 'purchased' | 'all';
  displayCurrency?: string;
}

const CSV_HEADERS = [
  'Status',
  'Store',
  'Title',
  'Brand',
  'Variant',
  'Category',
  'Quantity',
  'Unit Price',
  'Line Total',
  'Currency',
  'Converted Total',
  'Display Currency',
  'Note',
  'Product URL',
  'Added Date',
  'Bought Date',
] as const;

const STATUS_LABELS: Record<ItemStatus, string> = {
  in_bag: 'In Bag',
  saved: 'Saved',
  purchased: 'Purchased',
};

const FORMULA_LEAD_RAW_RE = /^[=+\-@\t\r]/;
const FORMULA_LEAD_TRIMMED_RE = /^[=+\-@]/;

/**
 * Neutralize spreadsheet formula injection (CSV/DDE injection) and apply RFC-4180 quoting.
 * Prefixes cells starting (raw or after leading whitespace) with `=`, `+`, `-`, `@`, `\t`, or `\r`
 * with a single quote `'`, then quote-escapes any cell containing `,`, `"`, `\n`, or `\r`.
 */
export function sanitizeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let str = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : String(value);
  if (!str) return '';

  if (FORMULA_LEAD_RAW_RE.test(str) || FORMULA_LEAD_TRIMMED_RE.test(str.trimStart())) {
    str = `'${str}`;
  }

  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatMajorAmount(amountMinor: number, currency: string): string {
  if (!Number.isFinite(amountMinor) || amountMinor <= 0) return '';
  const mult = minorMultiplier(currency);
  const decimals = mult === 1000 ? 3 : mult === 100 ? 2 : 0;
  return (amountMinor / mult).toFixed(decimals);
}

function formatIsoDate(ts: number | null | undefined): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return '';
  try {
    return new Date(ts).toISOString().slice(0, 10);
  } catch {
    return '';
  }
}

function matchesScope(status: ItemStatus, scope: NonNullable<CsvExportOptions['scope']>): boolean {
  if (scope === 'all') return true;
  if (scope === 'bag') return status === 'in_bag';
  if (scope === 'saved') return status === 'saved';
  return status === 'purchased';
}

/**
 * Build an Excel/Google-Sheets-safe UTF-8 BOM RFC-4180 CSV export for matching non-deleted items.
 */
export function buildCsvExport(
  items: CartItemRecord[],
  storesByOrigin: Record<string, StoreRecord>,
  opts: CsvExportOptions = {},
): string {
  const scope = opts.scope ?? 'all';
  const requestedDisplayCurrency = opts.displayCurrency?.trim().toUpperCase() || null;

  const lines: string[] = [CSV_HEADERS.map(sanitizeCsvCell).join(',')];

  for (const item of items) {
    if (item.deletedAt) continue;
    if (!matchesScope(item.status, scope)) continue;

    const currency = (item.currency || 'INR').trim().toUpperCase() || 'INR';
    const displayCurrency = requestedDisplayCurrency ?? currency;
    const storeName = storesByOrigin[item.origin]?.displayName ?? domainToDisplayName(item.origin);
    const variant =
      item.variants && item.variants.length > 0
        ? formatVariantSummary(item.variants)
        : (item.variantLabel ?? '');
    const category = CATEGORY_META[item.category]?.label ?? item.category;
    const unitMinor = item.variants?.length === 1 ? item.variants[0]!.priceMinor : item.priceMinor;
    const lineTotalMinor = getItemLineTotalMinor(item);
    const convertedMinor =
      lineTotalMinor > 0 ? convertMinor(lineTotalMinor, currency, displayCurrency) : 0;
    const safeUrl = safeHttpUrl(item.productUrl);
    const cleanUrl = safeUrl && !isPlaceholderOrigin(safeUrl) ? canonicalizeProductUrl(safeUrl) : '';

    const row: Array<string | number> = [
      STATUS_LABELS[item.status] ?? item.status,
      storeName,
      item.title,
      item.brand ?? '',
      variant,
      category,
      item.quantity,
      formatMajorAmount(unitMinor, currency),
      formatMajorAmount(lineTotalMinor, currency),
      currency,
      formatMajorAmount(convertedMinor, displayCurrency),
      displayCurrency,
      item.note ?? '',
      cleanUrl,
      formatIsoDate(item.createdAt),
      formatIsoDate(item.boughtAt),
    ];

    lines.push(row.map(sanitizeCsvCell).join(','));
  }

  return `\uFEFF${lines.join('\n')}`;
}
