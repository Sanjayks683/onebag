import type { FabricFiber, FabricInfo } from '../schema.ts';
import { convertMinor } from '../insights/index.ts';

const FIBER_NAMES = [
  'polyester',
  'cotton',
  'linen',
  'merino wool',
  'merino',
  'wool',
  'cashmere',
  'silk',
  'hemp',
  'cupro',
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
  'vegan leather',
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
  'vegan leather',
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
const PRIMARY_SECTION_RE = /\b(?:outer\s*shell|shell|main(?:\s+fabric)?|body|exterior|outer|face)\s*[:\-–]\s*([\s\S]+)/i;
const SECONDARY_SECTION_RE = /\b(?:lining|trim|contrast|rib(?:bing)?|pocket(?:\s+bag)?)\s*[:\-–]/i;

function extractFibersFromText(text: string): Map<string, number> {
  const fibersMap = new Map<string, number>();
  // Stop once the listed fibers make up the whole garment: what follows is lining, trim or another product
  let total = 0;
  const addFiber = (rawName: string, rawPct: string) => {
    const pct = Number(rawPct.replace(',', '.'));
    const name = normalizeFiber(rawName);
    if (total >= 99 || !(pct > 0 && pct <= 100) || !name) return;
    const prev = fibersMap.get(name) ?? 0;
    const next = Math.min(100, Math.round((prev + pct) * 100) / 100);
    const added = next - prev;
    if (added <= 0 || total + added > 101) return;
    fibersMap.set(name, next);
    total += added;
  };

  for (const m of text.matchAll(FIBER_PATTERN)) addFiber(m[2] ?? '', m[1] ?? '');

  if (fibersMap.size === 0) {
    for (const m of text.matchAll(REVERSE_PATTERN)) addFiber(m[1] ?? '', m[2] ?? '');
  }

  // Handle plain "Pure Linen" / "Pure Merino" style without % when unambiguous
  if (fibersMap.size === 0) {
    const pureMatch = text.match(/\b(pure|solid)\s+(cotton|linen|silk|merino\s+wool|merino|wool|cashmere|hemp|cupro|polyester)\b/i);
    if (pureMatch) {
      fibersMap.set(normalizeFiber(pureMatch[2] ?? ''), 100);
    }
  }

  return fibersMap;
}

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

  // Prefer Shell/Main/Body over Lining when both appear in the same spec block (in either order)
  let fibersMap = new Map<string, number>();
  const primaryMatch = specsText.match(PRIMARY_SECTION_RE);
  if (primaryMatch) {
    const afterPrimary = primaryMatch[1] ?? '';
    const secondaryIdx = afterPrimary.search(SECONDARY_SECTION_RE);
    const primaryChunk = secondaryIdx > 0 ? afterPrimary.slice(0, secondaryIdx) : afterPrimary;
    fibersMap = extractFibersFromText(primaryChunk);
  }
  if (fibersMap.size === 0) {
    fibersMap = extractFibersFromText(specsText);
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
