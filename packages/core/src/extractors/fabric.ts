import type { FabricFiber, FabricInfo } from '../schema.ts';
import { convertMinor } from '../insights/index.ts';

const FIBER_NAMES = [
  'polyester',
  'cotton',
  'linen',
  'wool',
  'merino wool',
  'cashmere',
  'silk',
  'nylon',
  'polyamide',
  'elastane',
  'spandex',
  'lycra',
  'viscose',
  'rayon',
  'modal',
  'lyocell',
  'tencel',
  'acrylic',
  'polyurethane',
  'pu leather',
  'faux leather',
  'genuine leather',
  'leather',
  'suede',
  'denim',
  'bamboo',
];

const SYNTHETICS = new Set([
  'polyester',
  'acrylic',
  'nylon',
  'polyamide',
  'polyurethane',
  'pu leather',
  'faux leather',
]);

const UTILITY_EXCEPTION_RE =
  /\b(rain\s*(?:coat|jacket)|windbreaker|waterproof|swim(?:wear|suit|shorts)|bikini|gym|activewear|sport(?:s|swear)?|running|leggings|yoga|compression|thermal|fleece|puffer|trench\s*shell|quick[- ]?dry)\b/i;

const FIBER_ALTERNATION = [...FIBER_NAMES].sort((a, b) => b.length - a.length).join('|');
const PCT = '(\\d{1,3}(?:[.,]\\d+)?)\\s*%';
/** Marketing words between the number and the fiber: "95% organic cotton", "100% recycled polyester". */
const QUALIFIER = '(?:(?:organic|recycled|combed|supima|pima|egyptian|pure|virgin|natural|certified|bci|better|ring[- ]?spun|brushed|soft|premium|mulberry|french|european|extra[- ]?fine|genuine|real|new)\\s+){0,3}';
const FIBER_PATTERN = new RegExp(`(?<![\\d.,])${PCT}\\s*${QUALIFIER}(${FIBER_ALTERNATION})\\b`, 'gi');
const REVERSE_PATTERN = new RegExp(`\\b(${FIBER_ALTERNATION})\\s*[:\\-–(]?\\s*${PCT}`, 'gi');

/**
 * Extract textile fiber percentages from specs/descriptions and flag pricey non-utility synthetics.
 */
export function parseFabric(
  specsText: string | null | undefined,
  title: string | null | undefined,
  priceMinor: number,
  currency: string,
): FabricInfo | null {
  if (!specsText) return null;
  const fibersMap = new Map<string, number>();

  // Stop once the listed fibers make up the whole garment: what follows is lining, trim or another product
  let total = 0;
  const addFiber = (rawName: string, rawPct: string) => {
    const pct = Number(rawPct.replace(',', '.'));
    const name = normalizeFiber(rawName);
    if (total >= 99 || !(pct > 0 && pct <= 100) || !name || fibersMap.has(name)) return;
    fibersMap.set(name, pct);
    total += pct;
  };

  for (const m of specsText.matchAll(FIBER_PATTERN)) addFiber(m[2] ?? '', m[1] ?? '');

  if (fibersMap.size === 0) {
    for (const m of specsText.matchAll(REVERSE_PATTERN)) addFiber(m[1] ?? '', m[2] ?? '');
  }

  // Handle plain "100% Polyester" / "Pure Linen" style without % when unambiguous
  if (fibersMap.size === 0) {
    const pureMatch = specsText.match(/\b(pure|solid)\s+(cotton|linen|silk|wool|cashmere|polyester)\b/i);
    if (pureMatch) {
      fibersMap.set(normalizeFiber(pureMatch[2] ?? ''), 100);
    }
  }

  if (fibersMap.size === 0) return null;

  const fibers: FabricFiber[] = Array.from(fibersMap.entries())
    .map(([name, pct]) => ({ name, pct }))
    .sort((a, b) => b.pct - a.pct);

  const syntheticPct = fibers
    .filter((f) => SYNTHETICS.has(f.name.toLowerCase()))
    .reduce((acc, f) => acc + f.pct, 0);

  const utilityException = UTILITY_EXCEPTION_RE.test(`${title ?? ''} ${specsText}`);
  const syntheticHeavy = syntheticPct >= 85;
  const priceFloorMinor = currency === 'INR' ? 250000 : convertMinor(3500, 'USD', currency);
  const raw = fibers.map((f) => `${f.pct}% ${capitalize(f.name)}`).join(', ');

  let note: string | null = null;
  if (syntheticHeavy && !utilityException && priceMinor >= priceFloorMinor) {
    const dominant = fibers[0];
    note = `${dominant ? `${dominant.pct}% ${capitalize(dominant.name)}` : 'Mostly synthetic'} — check breathability for this price`;
  }

  return {
    fibers,
    raw,
    syntheticHeavy,
    utilityException,
    note,
  };
}

function normalizeFiber(raw: string): string {
  const f = raw.trim().toLowerCase();
  if (f === 'spandex' || f === 'lycra') return 'elastane';
  if (f === 'rayon') return 'viscose';
  if (f === 'tencel') return 'lyocell';
  return f;
}

function capitalize(s: string): string {
  return s.replace(/\b\w/g, (ch) => ch.toUpperCase());
}
