import type { FabricFiber, FabricInfo } from '../schema.ts';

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

const FIBER_PATTERN = new RegExp(
  `(\\d{1,3})\\s*%\\s*(${FIBER_NAMES.sort((a, b) => b.length - a.length).join('|')})`,
  'gi',
);

const REVERSE_PATTERN = new RegExp(
  `(${FIBER_NAMES.sort((a, b) => b.length - a.length).join('|')})\\s*[:\\-–]?\\s*(\\d{1,3})\\s*%`,
  'gi',
);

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

  for (const m of specsText.matchAll(FIBER_PATTERN)) {
    const pct = Number(m[1]);
    const name = normalizeFiber(m[2] ?? '');
    if (pct > 0 && pct <= 100 && name && !fibersMap.has(name)) {
      fibersMap.set(name, pct);
    }
  }

  if (fibersMap.size === 0) {
    for (const m of specsText.matchAll(REVERSE_PATTERN)) {
      const name = normalizeFiber(m[1] ?? '');
      const pct = Number(m[2]);
      if (pct > 0 && pct <= 100 && name && !fibersMap.has(name)) {
        fibersMap.set(name, pct);
      }
    }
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
  const priceFloorMinor = currency === 'INR' ? 250000 : currency === 'JPY' ? 5000 : currency === 'AED' ? 13000 : 3500;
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
