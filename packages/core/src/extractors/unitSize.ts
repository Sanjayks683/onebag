import type { UnitSize } from '../schema.ts';
import { currencySymbol, minorMultiplier } from './price.ts';

const UNIT_SRC = 'ml|millilit(?:re|er)s?|lit(?:re|er)s?|ltr?|l|gms?|grams?|g|kgs?|fl\\.?\\s*oz|oz';
const MULTI_RE = new RegExp(`(\\d{1,2})\\s*x\\s*(\\d+(?:\\.\\d+)?)\\s*(${UNIT_SRC})\\b`, 'i');
const SINGLE_RE = new RegExp(`\\b(\\d+(?:\\.\\d+)?)\\s*(${UNIT_SRC})\\b`, 'gi');
/** "32L" on trousers is a leg length, not 32 litres. */
const MAX_PLAUSIBLE_LITRES = 10;
const NETWORK_TECH_RE =
  /\b(?:phone|smartphone|case|cover|mobile|router|modem|lte|wifi|wi-fi|network|tablet|ipad|iphone|galaxy|pixel|oneplus|xiaomi|redmi|sim|dual[- ]?sim|unlocked|charger|screen\s*protector)\b/i;
const SHELL_LAYER_RE =
  /\b(?:jacket|shell|coat|parka|anorak|trench|windbreaker|rainwear|gore[- ]?tex|hardshell|softshell|hoodie|vest|pants?|trousers?|bib|ski|snow|mountain|alpine|outerwear|apparel|layer)\b/i;

function isFalseUnitToken(fullText: string, rawMatch: string, value: number, rawUnit: string): boolean {
  const uLower = rawUnit.toLowerCase();
  // Reject "5G" / "4G" / "3G" / "2G" mobile network tokens (e.g. "5G Phone", "5G Case", "4G LTE")
  if (uLower === 'g' && (value === 2 || value === 3 || value === 4 || value === 5)) {
    if (NETWORK_TECH_RE.test(fullText)) return true;
    // Bare uppercase "5G"/"4G" without space (not in an ALL-CAPS beauty title like "LIP BALM 5G")
    if (/^[2345]G$/.test(rawMatch) && (fullText !== fullText.toUpperCase() || fullText.trim() === rawMatch)) {
      return true;
    }
  }
  // Reject "2L" / "2.5L" / "3L" waterproof shell layer notation on outerwear ("3L Jacket", "2L Shell")
  if (uLower === 'l' && SHELL_LAYER_RE.test(fullText)) {
    return true;
  }
  return false;
}

/**
 * Parse volume, weight, or pack count from product titles or variant labels.
 * Supports: "30 ml", "50ml", "1.7 fl oz", "100 g", "2 x 30 ml", "Pack of 3", "60 toner pads", "24 patches".
 */
export function parseUnitSize(text: string | null | undefined): UnitSize | null {
  if (!text) return null;
  const clean = text.replace(/×/g, 'x').replace(/(\d),(?=\d{3}(?!\d))/g, '$1');

  // Pattern: "2 x 30 ml" or "Set of 2 - 50g"
  const multiMatch = clean.match(MULTI_RE);
  if (multiMatch) {
    const packCount = Math.max(1, Number(multiMatch[1]));
    const rawVal = Number(multiMatch[2]);
    const rawUnit = multiMatch[3] ?? 'ml';
    if (!isFalseUnitToken(clean, `${multiMatch[2]}${rawUnit}`, rawVal, rawUnit)) {
      const normalized = normalizeUnit(rawVal, rawUnit);
      if (normalized) return { ...normalized, packCount };
    }
  }

  const packMatch = clean.match(
    /\b(?:pack\s+of|set\s+of|combo\s+of)\s*(\d{1,3})\b|\b(\d{1,3})[- ]?(?:(?:pimple|acne|eye|hydrocolloid|cotton|toner|cleansing|sheet|facial|exfoliating)\s+)?(?:pack|pcs|pieces|patches|sheets|pads)\b/i,
  );
  const packCount = packMatch ? Math.max(1, Number(packMatch[1] ?? packMatch[2])) : 1;

  for (const singleMatch of clean.matchAll(SINGLE_RE)) {
    const rawVal = Number(singleMatch[1]);
    const rawUnit = singleMatch[2] ?? 'ml';
    if (isFalseUnitToken(clean, singleMatch[0], rawVal, rawUnit)) continue;
    const normalized = normalizeUnit(rawVal, rawUnit);
    if (normalized) return { ...normalized, packCount };
  }

  if (packCount > 1) {
    return { value: 1, unit: 'count', packCount };
  }

  return null;
}

function normalizeUnit(
  value: number,
  rawUnit: string,
): { value: number; unit: UnitSize['unit'] } | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  const u = rawUnit.toLowerCase().replace(/\s|\./g, '');
  if (u === 'ml' || u.startsWith('millilit')) return { value, unit: 'ml' };
  if (u === 'l' || u === 'lt' || u === 'ltr' || u.startsWith('lit')) {
    return value <= MAX_PLAUSIBLE_LITRES ? { value: value * 1000, unit: 'ml' } : null;
  }
  if (u === 'g' || u === 'gm' || u === 'gms' || u.startsWith('gram')) return { value, unit: 'g' };
  if (u === 'kg' || u === 'kgs') return { value: value * 1000, unit: 'g' };
  if (u === 'floz') return { value: Math.round(value * 29.5735 * 10) / 10, unit: 'ml' };
  if (u === 'oz') return { value, unit: 'oz' };
  return null;
}

export function totalUnits(size: UnitSize | null | undefined): number | null {
  if (!size || size.value <= 0) return null;
  return size.value * Math.max(1, size.packCount);
}

/** Return minor-unit cost per single ml / g / oz / count. */
export function computeUnitPriceMinor(priceMinor: number, size: UnitSize | null | undefined): number | null {
  const total = totalUnits(size);
  if (!total || total <= 0 || priceMinor <= 0) return null;
  return priceMinor / total;
}

export function formatUnitPrice(
  priceMinor: number,
  currency: string,
  size: UnitSize | null | undefined,
): string | null {
  const per = computeUnitPriceMinor(priceMinor, size);
  if (per === null || !size) return null;
  const mult = minorMultiplier(currency);
  const val = per / mult;
  const rawSym = currencySymbol(currency);
  const sym = /[A-Za-z]$/.test(rawSym) ? `${rawSym} ` : rawSym;
  const formatted = val >= 10 ? val.toFixed(1) : val.toFixed(2);
  return `${sym}${formatted}/${size.unit === 'count' ? 'pc' : size.unit}`;
}

export function formatUnitSize(size: UnitSize | null | undefined): string | null {
  if (!size) return null;
  if (size.unit === 'count') return size.packCount > 1 ? `Pack of ${size.packCount}` : '1 pc';
  const base = `${Number(size.value.toFixed(1))} ${size.unit}`;
  return size.packCount > 1 ? `${size.packCount} × ${base}` : base;
}

/** True when two product sizes are within 5% of each other (safe exact-price match). */
export function sizesMatch(a: UnitSize | null | undefined, b: UnitSize | null | undefined): boolean {
  if (!a || !b) return true; // If one lacks size, don't reject blindly (caller checks confidence)
  const ta = totalUnits(a) ?? 0;
  const tb = totalUnits(b) ?? 0;
  if (ta <= 0 || tb <= 0) return true;
  const close = (x: number, y: number) => Math.abs(x - y) / Math.max(x, y) <= 0.05;
  if (a.unit === b.unit) return close(ta, tb);
  // Labels often write bare "oz" for both weight and volume, so 1.7 oz has to match 50 ml and 48 g
  const [oz, other, otherUnit] = a.unit === 'oz' ? [ta, tb, b.unit] : b.unit === 'oz' ? [tb, ta, a.unit] : [0, 0, null];
  if (otherUnit === 'ml') return close(oz * 29.5735, other);
  if (otherUnit === 'g') return close(oz * 28.3495, other);
  return false;
}
