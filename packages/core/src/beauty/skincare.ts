import type { CartItemRecord, RoutineConflict } from '../schema.ts';
import { normalizeGtin } from '../priceMatch/index.ts';

export type ActiveKey =
  | 'retinoid'
  | 'aha'
  | 'bha'
  | 'pha'
  | 'benzoyl_peroxide'
  | 'vitamin_c'
  | 'niacinamide'
  | 'hyaluronic'
  | 'ceramides'
  | 'azelaic'
  | 'bakuchiol'
  | 'tranexamic'
  | 'copper_peptides'
  | 'spf';

export const ACTIVE_LABELS: Record<ActiveKey, string> = {
  retinoid: 'Retinoid (Retinol / Retinal)',
  aha: 'AHA (Glycolic / Lactic / Mandelic)',
  bha: 'BHA (Salicylic Acid)',
  pha: 'PHA (Gluconolactone / Lactobionic)',
  benzoyl_peroxide: 'Benzoyl Peroxide',
  vitamin_c: 'Vitamin C (L-Ascorbic)',
  niacinamide: 'Niacinamide',
  hyaluronic: 'Hyaluronic Acid',
  ceramides: 'Ceramides',
  azelaic: 'Azelaic Acid',
  bakuchiol: 'Bakuchiol',
  tranexamic: 'Tranexamic Acid',
  copper_peptides: 'Copper Peptides (GHK-Cu)',
  spf: 'UV Filters (SPF)',
};

const ACTIVE_PATTERNS: Array<{ key: ActiveKey; re: RegExp }> = [
  { key: 'retinoid', re: /\b(retinol|retinal|retinaldehyde|adapalene|tretinoin|granactive\s*retinoid|hydroxypinacolone\s*retinoate|hpr)\b/i },
  { key: 'aha', re: /\b(glycolic\s*acid|lactic\s*acid|mandelic\s*acid|\baha\b)/i },
  { key: 'bha', re: /\b(salicylic\s*acid|\bbha\b|betaine\s*salicylate)\b/i },
  { key: 'pha', re: /\b(gluconolactone|lactobionic\s*acid|polyhydroxy\s*acid|\bpha\b)\b/i },
  { key: 'benzoyl_peroxide', re: /\bbenzoyl\s*peroxide\b/i },
  {
    key: 'vitamin_c',
    re: /\b(ascorbic\s*acid|l-ascorbic|vitamin\s*c|ethyl\s*ascorbic|3-o-ethyl(?:\s+ascorbic)?|ascorbyl\s*glucoside|sodium\s*ascorbyl\s*phosphate|magnesium\s*ascorbyl\s*phosphate|tetrahexyldecyl\s*ascorbate)\b/i,
  },
  { key: 'niacinamide', re: /\bniacinamide\b/i },
  { key: 'hyaluronic', re: /\b(hyaluronic\s*acid|sodium\s*hyaluronate)\b/i },
  { key: 'ceramides', re: /\bceramides?\b/i },
  { key: 'azelaic', re: /\b(azelaic\s*acid|potassium\s*azeloyl\s*diglycinate)\b/i },
  { key: 'bakuchiol', re: /\bbakuchiol\b/i },
  { key: 'tranexamic', re: /\btranexamic\s*acid\b/i },
  { key: 'copper_peptides', re: /\b(copper\s*tripeptide(?:[- ]?1)?|copper\s*peptides?|ghk[- ]?cu)\b/i },
  { key: 'spf', re: /\b(spf\s*\d+|sunscreen|sunblock|uv\s*(?:defender|shield|protect\w*|filter)|sun\s+(?:cream|gel|fluid|lotion|milk|stick|spray|screen|block|protect\w*))\b/i },
];

const CHEMICAL_UV_FILTER_RE =
  /\b(avobenzone|octinoxate|octisalate|octocrylene|homosalate|ethylhexyl\s*methoxycinnamate|tinosorb|uvinul|bemotrizinol|bisoctrizole|butyl\s*methoxydibenzoylmethane|ethylhexyl\s*salicylate|ethylhexyl\s*triazone|drometrizole|mexoryl)\b/i;
const MINERAL_UV_FILTER_RE = /\b(zinc\s*oxide|titanium\s*dioxide)\b/i;
const WASH_OFF_PRODUCT_RE = /\b(cleanser|face\s*wash|body\s*wash|wash|clay\s*mask|mud\s*mask|wash[- ]?off|rinse[- ]?off|scrub|soap)\b/i;
const LEAVE_ON_PRODUCT_RE = /\b(cream|lotion|fluid|gel|emulsion|moisturi[sz]er|milk|balm|stick|serum|essence|tint)\b/i;
const SPF_TITLE_RE = /\b(spf\s*\d+|sunscreen|sunblock|uv\s*(?:defender|shield|protect\w*|filter)|sun\s+)/i;

function isSpfProductText(text: string): boolean {
  const inciSplit = text.split(/\bingredients?\s*:/i);
  const lead = inciSplit.length > 1 ? inciSplit[0]! : text.slice(0, 120);
  const inci = inciSplit.length > 1 ? inciSplit.slice(1).join(' ') : text;
  const isWashOff = WASH_OFF_PRODUCT_RE.test(lead);

  if (CHEMICAL_UV_FILTER_RE.test(text) && !isWashOff) {
    return true;
  }

  // Only accept title-level SPF/sunscreen claims when they aren't usage advice ("follow with sunscreen SPF 30+")
  const hasUsageAdvice = /\b(?:follow|pair|use|wear)\s+with\b[^.]*\b(?:spf|sunscreen)\b/i.test(lead);
  if (!hasUsageAdvice && SPF_TITLE_RE.test(lead) && (inciSplit.length > 1 || text.length <= 120)) {
    return true;
  }

  // Titanium dioxide / zinc oxide are common pigments in cleansers & masks: only tag SPF when claimed or top-4 in leave-on cream/lotion
  if (MINERAL_UV_FILTER_RE.test(text) && !isWashOff) {
    if (!hasUsageAdvice && SPF_TITLE_RE.test(lead)) return true;
    const firstFour = inci
      .split(',')
      .slice(0, 4)
      .join(',');
    if (MINERAL_UV_FILTER_RE.test(firstFour) && LEAVE_ON_PRODUCT_RE.test(lead)) {
      return true;
    }
  }

  return false;
}

export function detectActives(text: string | null | undefined): ActiveKey[] {
  if (!text) return [];
  const found: ActiveKey[] = [];
  for (const p of ACTIVE_PATTERNS) {
    if (p.key === 'spf') {
      if (isSpfProductText(text)) found.push(p.key);
      continue;
    }
    if (p.re.test(text)) found.push(p.key);
  }
  return found;
}

function isWashOffCleanser(item: CartItemRecord): boolean {
  return item.attributes.routineStep === 'cleanser' || /\b(cleanser|face\s*wash|wash)\b/i.test(item.title);
}

function getItemActives(item: CartItemRecord): ActiveKey[] {
  return (
    item.detectedActives.length > 0
      ? item.detectedActives
      : detectActives(`${item.title} ${item.ingredientsRaw ?? ''}`)
  ) as ActiveKey[];
}

/**
 * Check cross-cart skincare ingredient conflicts, duplicate actives, and safe pairings.
 * Reflects modern cosmetic chemistry (e.g., Niacinamide pairs safely with Retinol/AHAs/BHAs,
 * and rinse-off cleansers have far shorter contact time than leave-on treatments).
 */
export function analyzeSkincareBag(items: CartItemRecord[]): RoutineConflict[] {
  const beauty = items.filter((i) => i.status === 'in_bag' && !i.deletedAt && i.category === 'skincare');
  if (beauty.length === 0) return [];

  const conflicts: RoutineConflict[] = [];
  /** A clash needs two products: one bottle that already blends both actives was formulated that way. */
  const distinct = (...groups: CartItemRecord[][]): string[] => Array.from(new Set(groups.flat().map((i) => i.id)));
  const activeMap = new Map<ActiveKey, CartItemRecord[]>();

  for (const item of beauty) {
    const keys = new Set<ActiveKey>(getItemActives(item));
    for (const k of keys) {
      const list = activeMap.get(k) ?? [];
      list.push(item);
      activeMap.set(k, list);
    }
  }

  const retinoids = activeMap.get('retinoid') ?? [];
  const ahas = activeMap.get('aha') ?? [];
  const bhas = activeMap.get('bha') ?? [];
  const bp = activeMap.get('benzoyl_peroxide') ?? [];
  const vitC = activeMap.get('vitamin_c') ?? [];
  const niacinamide = activeMap.get('niacinamide') ?? [];
  const hyaluronic = activeMap.get('hyaluronic') ?? [];
  const copperPeptides = activeMap.get('copper_peptides') ?? [];

  const acids = [...ahas, ...bhas];
  const uniqueIds = distinct(retinoids, acids);
  if (retinoids.length > 0 && acids.length > 0 && uniqueIds.length > 1) {
    const hasLeaveOnPair =
      retinoids.some((r) => !isWashOffCleanser(r)) && acids.some((a) => !isWashOffCleanser(a));
    if (hasLeaveOnPair) {
      conflicts.push({
        id: 'conflict-retinoid-acid',
        severity: 'high',
        title: 'Retinoid + AHA/BHA in your bag',
        detail: 'Avoid layering together on the same night—alternate PM nights to protect your skin barrier.',
        itemIds: uniqueIds,
        actives: ['retinoid', ...(ahas.length > 0 ? ['aha'] : []), ...(bhas.length > 0 ? ['bha'] : [])],
      });
    } else {
      conflicts.push({
        id: 'conflict-retinoid-acid',
        severity: 'info',
        title: 'Retinoid + wash-off exfoliating cleanser',
        detail: 'Rinse-off cleansers have brief skin contact and are usually fine with retinoids—if you notice dryness, use the cleanser in the AM.',
        itemIds: uniqueIds,
        actives: ['retinoid', ...(ahas.length > 0 ? ['aha'] : []), ...(bhas.length > 0 ? ['bha'] : [])],
      });
    }
  }

  if (retinoids.length > 0 && bp.length > 0 && distinct(retinoids, bp).length > 1) {
    const hasLeaveOnPair =
      retinoids.some((r) => !isWashOffCleanser(r)) && bp.some((b) => !isWashOffCleanser(b));
    if (hasLeaveOnPair) {
      conflicts.push({
        id: 'conflict-retinoid-bp',
        severity: 'high',
        title: 'Retinoid + Benzoyl Peroxide',
        detail: 'Can compound dryness and deactivate certain retinol formulas. Separate into AM/PM or alternate days.',
        itemIds: Array.from(new Set([...retinoids, ...bp].map((i) => i.id))),
        actives: ['retinoid', 'benzoyl_peroxide'],
      });
    } else {
      conflicts.push({
        id: 'conflict-retinoid-bp',
        severity: 'info',
        title: 'Retinoid + Benzoyl Peroxide cleanser',
        detail: 'Wash-off Benzoyl Peroxide cleansers rinse off quickly—use in the AM and keep your retinoid for PM to minimize dryness.',
        itemIds: Array.from(new Set([...retinoids, ...bp].map((i) => i.id))),
        actives: ['retinoid', 'benzoyl_peroxide'],
      });
    }
  }

  if (ahas.length > 0 && bhas.length > 0 && !conflicts.some((c) => c.id === 'conflict-retinoid-acid')) {
    const distinctIds = Array.from(new Set([...ahas, ...bhas].map((i) => i.id)));
    if (distinctIds.length > 1) {
      const hasLeaveOnPair = ahas.some((a) => !isWashOffCleanser(a)) && bhas.some((b) => !isWashOffCleanser(b));
      conflicts.push({
        id: 'caution-aha-bha',
        severity: hasLeaveOnPair ? 'caution' : 'info',
        title: hasLeaveOnPair ? 'Multiple exfoliating acids' : 'Exfoliating cleanser + acid treatment',
        detail: hasLeaveOnPair
          ? 'Using AHA and BHA products together increases over-exfoliation risk—introduce slowly on separate nights.'
          : 'Brief rinse-off cleanser contact is milder, though pairing with a leave-on acid can still dry sensitive skin.',
        itemIds: distinctIds,
        actives: ['aha', 'bha'],
      });
    }
  }

  if (vitC.length > 0 && acids.length > 0 && distinct(vitC, acids).length > 1) {
    conflicts.push({
      id: 'caution-vitc-acid',
      severity: 'caution',
      title: 'Vitamin C + Exfoliating Acid',
      detail: 'Keep Vitamin C for AM under sunscreen and use AHA/BHA on PM nights if your skin is sensitive.',
      itemIds: Array.from(new Set([...vitC, ...acids].map((i) => i.id))),
      actives: ['vitamin_c', ...(ahas.length > 0 ? ['aha'] : []), ...(bhas.length > 0 ? ['bha'] : [])],
    });
  }

  if (copperPeptides.length > 0 && (acids.length > 0 || vitC.length > 0) && distinct(copperPeptides, acids, vitC).length > 1) {
    conflicts.push({
      id: 'caution-copper-acid',
      severity: 'caution',
      title: 'Copper Peptides + direct acids or Vitamin C',
      detail: 'Low-pH acids or pure Vitamin C can destabilize copper peptides—use them in separate routines (AM vs PM).',
      itemIds: distinct(copperPeptides, acids, vitC),
      actives: ['copper_peptides', ...(vitC.length > 0 ? ['vitamin_c'] : []), ...(ahas.length > 0 ? ['aha'] : []), ...(bhas.length > 0 ? ['bha'] : [])],
    });
  }

  // Duplicate active detector across separate bottles
  for (const key of ['niacinamide', 'retinoid', 'bha', 'aha', 'vitamin_c', 'azelaic', 'tranexamic'] as ActiveKey[]) {
    const holders = activeMap.get(key) ?? [];
    if (holders.length >= 2) {
      const shortName = ACTIVE_LABELS[key].split(' (')[0]!;
      conflicts.push({
        id: `dup-${key}`,
        severity: 'duplicate',
        title: `2+ products with ${shortName}`,
        detail: `You already have ${holders.length} separate items containing ${shortName} across your bag.`,
        titleKey: '2+ products with {active}',
        detailKey: 'You already have {n} separate items containing {active} across your bag.',
        conflictParams: { active: shortName, n: holders.length },
        itemIds: holders.map((i) => i.id),
        actives: [key],
      });
    }
  }

  // Helpful compatibility callout
  if (niacinamide.length > 0 && distinct(niacinamide, retinoids, hyaluronic).length > 1) {
    conflicts.push({
      id: 'safe-niacinamide',
      severity: 'compatible',
      title: 'Niacinamide pairs well with your bag',
      detail: 'Modern formulas show Niacinamide safely buffers retinoid irritation and complements Hyaluronic Acid.',
      itemIds: Array.from(new Set([...niacinamide, ...retinoids, ...hyaluronic].map((i) => i.id))),
      actives: ['niacinamide'],
    });
  }

  return conflicts;
}

export interface RoutinePlan {
  am: CartItemRecord[];
  pmNightA: CartItemRecord[];
  pmNightB: CartItemRecord[];
  missingSteps: string[];
}

export function buildRoutinePlan(items: CartItemRecord[]): RoutinePlan {
  const skincare = items.filter((i) => i.status === 'in_bag' && !i.deletedAt && i.category === 'skincare');
  const orderStep = (i: CartItemRecord): number => {
    const s = i.attributes.routineStep;
    switch (s) {
      case 'cleanser': return 1;
      case 'exfoliant': return 2;
      case 'treatment': return 3;
      case 'hydrator': return 4;
      case 'moisturizer': return 5;
      case 'sunscreen': return 6;
      default: return 3;
    }
  };

  const sorted = [...skincare].sort((a, b) => orderStep(a) - orderStep(b));
  const activesById = new Map<string, ActiveKey[]>(sorted.map((item) => [item.id, getItemActives(item)]));
  const hasRetinoidInBag = sorted.some((i) => activesById.get(i.id)!.includes('retinoid'));
  const hasVitCInBag = sorted.some((i) => activesById.get(i.id)!.includes('vitamin_c'));

  const am: CartItemRecord[] = [];
  const pmNightA: CartItemRecord[] = [];
  const pmNightB: CartItemRecord[] = [];

  for (const item of sorted) {
    const actives = activesById.get(item.id)!;
    const step = item.attributes.routineStep;
    const isRetinoid = actives.includes('retinoid');
    const isBp = actives.includes('benzoyl_peroxide');
    const isAcid = actives.includes('aha') || actives.includes('bha');
    const isSpf = step === 'sunscreen' || actives.includes('spf');
    const isVitC = actives.includes('vitamin_c');
    const washOff = isWashOffCleanser(item);

    if (isSpf) {
      am.push(item);
    } else if (washOff) {
      am.push(item);
      if (!(isBp && hasRetinoidInBag)) {
        pmNightA.push(item);
      }
      pmNightB.push(item);
    } else if (isRetinoid) {
      pmNightA.push(item);
    } else if (isBp) {
      // Never pair Benzoyl Peroxide on Night A with Retinoid: place in AM (or Night B when Vit C occupies AM)
      if (!hasVitCInBag) {
        am.push(item);
      } else {
        pmNightB.push(item);
      }
    } else if (isAcid) {
      pmNightB.push(item);
    } else if (isVitC) {
      am.push(item);
    } else {
      am.push(item);
      pmNightA.push(item);
      pmNightB.push(item);
    }
  }

  const missingSteps: string[] = [];
  if (skincare.length > 0 && !skincare.some((i) => i.attributes.routineStep === 'sunscreen' || activesById.get(i.id)!.includes('spf'))) {
    missingSteps.push('Sunscreen (SPF 30+) — especially important when buying Retinoid or AHA/BHA');
  }
  if (skincare.length > 0 && !skincare.some((i) => isWashOffCleanser(i))) {
    missingSteps.push('Gentle Cleanser');
  }
  if (skincare.length > 0 && !skincare.some((i) => i.attributes.routineStep === 'moisturizer')) {
    missingSteps.push('Barrier Moisturizer');
  }

  return { am, pmNightA, pmNightB, missingSteps };
}

/** Optional live Open Beauty Facts v3 lookup (keyless, ODbL). Requires optional host permission in MV3. */
export async function fetchOpenBeautyFactsInci(gtin: string): Promise<{ ingredientsText: string | null; productName: string | null } | null> {
  const clean = normalizeGtin(gtin);
  if (!clean) return null;
  try {
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(8000) : undefined;
    const res = await fetch(`https://world.openbeautyfacts.org/api/v3/product/${clean}.json`, {
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { product?: { ingredients_text?: string; product_name?: string } };
    if (!json.product) return null;
    return {
      ingredientsText: json.product.ingredients_text?.trim() || null,
      productName: json.product.product_name?.trim() || null,
    };
  } catch {
    return null;
  }
}
