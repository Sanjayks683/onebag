import type { CartItemRecord, RoutineConflict } from '../schema.ts';

export type ActiveKey =
  | 'retinoid'
  | 'aha'
  | 'bha'
  | 'benzoyl_peroxide'
  | 'vitamin_c'
  | 'niacinamide'
  | 'hyaluronic'
  | 'ceramides'
  | 'azelaic'
  | 'spf';

export const ACTIVE_LABELS: Record<ActiveKey, string> = {
  retinoid: 'Retinoid (Retinol / Retinal)',
  aha: 'AHA (Glycolic / Lactic / Mandelic)',
  bha: 'BHA (Salicylic Acid)',
  benzoyl_peroxide: 'Benzoyl Peroxide',
  vitamin_c: 'Vitamin C (L-Ascorbic)',
  niacinamide: 'Niacinamide',
  hyaluronic: 'Hyaluronic Acid',
  ceramides: 'Ceramides',
  azelaic: 'Azelaic Acid',
  spf: 'UV Filters (SPF)',
};

const ACTIVE_PATTERNS: Array<{ key: ActiveKey; re: RegExp }> = [
  { key: 'retinoid', re: /\b(retinol|retinal|retinaldehyde|adapalene|tretinoin|granactive\s*retinoid)\b/i },
  { key: 'aha', re: /\b(glycolic\s*acid|lactic\s*acid|mandelic\s*acid|\baha\b)/i },
  { key: 'bha', re: /\b(salicylic\s*acid|\bbha\b|betaine\s*salicylate)\b/i },
  { key: 'benzoyl_peroxide', re: /\bbenzoyl\s*peroxide\b/i },
  { key: 'vitamin_c', re: /\b(ascorbic\s*acid|vitamin\s*c|ethyl\s*ascorbic|3-o-ethyl)\b/i },
  { key: 'niacinamide', re: /\bniacinamide\b/i },
  { key: 'hyaluronic', re: /\b(hyaluronic\s*acid|sodium\s*hyaluronate)\b/i },
  { key: 'ceramides', re: /\bceramides?\b/i },
  { key: 'azelaic', re: /\bazelaic\s*acid\b/i },
  { key: 'spf', re: /\b(spf\s*\d+|sunscreen|uv\s*defender|zinc\s*oxide|avobenzone)\b/i },
];

const UV_FILTER_INCI_RE =
  /\b(zinc\s*oxide|titanium\s*dioxide|avobenzone|octinoxate|octisalate|octocrylene|homosalate|ethylhexyl\s*methoxycinnamate|tinosorb|uvinul|bemotrizinol|bisoctrizole)\b/i;

export function detectActives(text: string | null | undefined): ActiveKey[] {
  if (!text) return [];
  const found: ActiveKey[] = [];
  for (const p of ACTIVE_PATTERNS) {
    if (p.key === 'spf') {
      // Only tag SPF from explicit UV-filter ingredient names or short title-level SPF/Sunscreen claims
      if (UV_FILTER_INCI_RE.test(text) || (text.length <= 120 && p.re.test(text))) {
        found.push(p.key);
      }
      continue;
    }
    if (p.re.test(text)) found.push(p.key);
  }
  return found;
}

/**
 * Check cross-cart skincare ingredient conflicts, duplicate actives, and safe pairings.
 * Reflects modern cosmetic chemistry (e.g., Niacinamide pairs safely with Retinol/AHAs/BHAs).
 */
export function analyzeSkincareBag(items: CartItemRecord[]): RoutineConflict[] {
  const beauty = items.filter((i) => i.status === 'in_bag' && !i.deletedAt && i.category === 'skincare');
  if (beauty.length === 0) return [];

  const conflicts: RoutineConflict[] = [];
  /** A clash needs two products: one bottle that already blends both actives was formulated that way. */
  const distinct = (...groups: CartItemRecord[][]): string[] => Array.from(new Set(groups.flat().map((i) => i.id)));
  const activeMap = new Map<ActiveKey, CartItemRecord[]>();

  for (const item of beauty) {
    const keys = new Set<ActiveKey>(
      (item.detectedActives.length > 0
        ? item.detectedActives
        : detectActives(`${item.title} ${item.ingredientsRaw ?? ''}`)) as ActiveKey[],
    );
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

  const uniqueIds = distinct(retinoids, ahas, bhas);
  if (retinoids.length > 0 && (ahas.length > 0 || bhas.length > 0) && uniqueIds.length > 1) {
    conflicts.push({
      id: 'conflict-retinoid-acid',
      severity: 'high',
      title: 'Retinoid + AHA/BHA in your bag',
      detail: 'Avoid layering together on the same night—alternate PM nights to protect your skin barrier.',
      itemIds: uniqueIds,
      actives: ['retinoid', ...(ahas.length > 0 ? ['aha'] : []), ...(bhas.length > 0 ? ['bha'] : [])],
    });
  }

  if (retinoids.length > 0 && bp.length > 0 && distinct(retinoids, bp).length > 1) {
    conflicts.push({
      id: 'conflict-retinoid-bp',
      severity: 'high',
      title: 'Retinoid + Benzoyl Peroxide',
      detail: 'Can compound dryness and deactivate certain retinol formulas. Separate into AM/PM or alternate days.',
      itemIds: Array.from(new Set([...retinoids, ...bp].map((i) => i.id))),
      actives: ['retinoid', 'benzoyl_peroxide'],
    });
  }

  if (ahas.length > 0 && bhas.length > 0 && !conflicts.some((c) => c.id === 'conflict-retinoid-acid')) {
    const distinctIds = Array.from(new Set([...ahas, ...bhas].map((i) => i.id)));
    if (distinctIds.length > 1) {
      conflicts.push({
        id: 'caution-aha-bha',
        severity: 'caution',
        title: 'Multiple exfoliating acids',
        detail: 'Using AHA and BHA products together increases over-exfoliation risk—introduce slowly on separate nights.',
        itemIds: distinctIds,
        actives: ['aha', 'bha'],
      });
    }
  }

  if (vitC.length > 0 && (ahas.length > 0 || bhas.length > 0) && distinct(vitC, ahas, bhas).length > 1) {
    conflicts.push({
      id: 'caution-vitc-acid',
      severity: 'caution',
      title: 'Vitamin C + Exfoliating Acid',
      detail: 'Keep Vitamin C for AM under sunscreen and use AHA/BHA on PM nights if your skin is sensitive.',
      itemIds: Array.from(new Set([...vitC, ...ahas, ...bhas].map((i) => i.id))),
      actives: ['vitamin_c', ...(ahas.length > 0 ? ['aha'] : []), ...(bhas.length > 0 ? ['bha'] : [])],
    });
  }

  // Duplicate active detector across separate bottles
  for (const key of ['niacinamide', 'retinoid', 'bha', 'aha', 'vitamin_c'] as ActiveKey[]) {
    const holders = activeMap.get(key) ?? [];
    if (holders.length >= 2) {
      conflicts.push({
        id: `dup-${key}`,
        severity: 'duplicate',
        title: `2+ products with ${ACTIVE_LABELS[key].split(' (')[0]}`,
        detail: `You already have ${holders.length} separate items containing ${ACTIVE_LABELS[key].split(' (')[0]} across your bag.`,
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
  const am: CartItemRecord[] = [];
  const pmNightA: CartItemRecord[] = [];
  const pmNightB: CartItemRecord[] = [];

  for (const item of sorted) {
    const actives = item.detectedActives as ActiveKey[];
    const step = item.attributes.routineStep;
    const isRetinoid = actives.includes('retinoid');
    const isAcid = actives.includes('aha') || actives.includes('bha');
    const isSpf = step === 'sunscreen' || actives.includes('spf');
    const isVitC = actives.includes('vitamin_c');
    const isWashOffCleanser = step === 'cleanser';

    if (isSpf) {
      am.push(item);
    } else if (isWashOffCleanser) {
      am.push(item);
      pmNightA.push(item);
      pmNightB.push(item);
    } else if (isRetinoid) {
      pmNightA.push(item);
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
  if (skincare.length > 0 && !skincare.some((i) => i.attributes.routineStep === 'sunscreen' || i.detectedActives.includes('spf'))) {
    missingSteps.push('Sunscreen (SPF 30+) — especially important when buying Retinoid or AHA/BHA');
  }
  if (skincare.length > 0 && !skincare.some((i) => i.attributes.routineStep === 'cleanser')) {
    missingSteps.push('Gentle Cleanser');
  }
  if (skincare.length > 0 && !skincare.some((i) => i.attributes.routineStep === 'moisturizer')) {
    missingSteps.push('Barrier Moisturizer');
  }

  return { am, pmNightA, pmNightB, missingSteps };
}

/** Optional live Open Beauty Facts v3 lookup (keyless, ODbL). Requires optional host permission in MV3. */
export async function fetchOpenBeautyFactsInci(gtin: string): Promise<{ ingredientsText: string | null; productName: string | null } | null> {
  const clean = gtin.replace(/\D/g, '');
  if (clean.length < 8) return null;
  try {
    const res = await fetch(`https://world.openbeautyfacts.org/api/v3/product/${clean}.json`, {
      headers: { Accept: 'application/json' },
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
