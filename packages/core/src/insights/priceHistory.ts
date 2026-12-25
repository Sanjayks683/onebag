import type { CartItemRecord, PricePoint } from '../schema.ts';

export interface PriceHistorySummary {
  points: PricePoint[];
  lowestMinor: number;
  highestMinor: number;
  currentMinor: number;
  isAllTimeLow: boolean;
  hitTargetPrice: boolean;
  possibleFakeDiscount: boolean;
  dropFromPeakMinor: number;
}

/** Prune a chronological history to `maxPoints`, preserving first point, lowest point, and latest points. */
export function capPriceHistory(points: PricePoint[], maxPoints = 24): PricePoint[] {
  const cap = Math.max(1, Math.round(maxPoints));
  if (points.length <= cap) return points;
  if (cap === 1) return [points[points.length - 1]!];
  if (cap === 2) return [points[0]!, points[points.length - 1]!];

  let minIdx = 0;
  for (let i = 1; i < points.length; i += 1) {
    if (points[i]!.priceMinor < points[minIdx]!.priceMinor) {
      minIdx = i;
    }
  }

  const tailStart = points.length - (cap - 1);
  if (minIdx === 0 || minIdx >= tailStart) {
    return [points[0]!, ...points.slice(tailStart)];
  }
  return [points[0]!, points[minIdx]!, ...points.slice(points.length - (cap - 2))];
}

/**
 * Append a new price observation when `priceMinor` differs from the last point (or history is empty).
 * Caps history at `maxPoints` (default 24) while preserving first point, lowest point, and latest points.
 */
export function recordPricePoint(
  history: PricePoint[] | undefined,
  priceMinor: number,
  at = Date.now(),
  maxPoints = 24,
): PricePoint[] {
  const cleaned: PricePoint[] = (history ?? [])
    .filter((p) => Number.isFinite(p.at) && p.at > 0 && Number.isFinite(p.priceMinor) && p.priceMinor > 0)
    .map((p) => ({ at: p.at, priceMinor: Math.round(p.priceMinor) }));

  if (!Number.isFinite(priceMinor) || priceMinor <= 0) {
    return capPriceHistory(cleaned, maxPoints);
  }

  const rounded = Math.round(priceMinor);
  const safeAt = Number.isFinite(at) && at > 0 ? at : Date.now();
  if (cleaned.length > 0 && cleaned[cleaned.length - 1]!.priceMinor === rounded) {
    return capPriceHistory(cleaned, maxPoints);
  }

  return capPriceHistory([...cleaned, { at: safeAt, priceMinor: rounded }], maxPoints);
}

/**
 * Summarize an item's local price history: all-time low status, target-price alert hit,
 * peak drop, and suspicious/fake discount detection.
 */
export function analyzePriceHistory(item: CartItemRecord): PriceHistorySummary {
  const currentMinor = Number.isFinite(item.priceMinor) && item.priceMinor > 0 ? Math.round(item.priceMinor) : 0;
  const cleaned: PricePoint[] = (item.priceHistory ?? [])
    .filter((p) => Number.isFinite(p.at) && p.at > 0 && Number.isFinite(p.priceMinor) && p.priceMinor > 0)
    .map((p) => ({ at: p.at, priceMinor: Math.round(p.priceMinor) }));

  let points: PricePoint[];
  if (cleaned.length === 0) {
    if (currentMinor <= 0) {
      points = [];
    } else if (item.addedPriceMinor && item.addedPriceMinor > 0 && Math.round(item.addedPriceMinor) !== currentMinor) {
      points = [
        { at: item.createdAt || Date.now(), priceMinor: Math.round(item.addedPriceMinor) },
        { at: item.priceCheckedAt ?? item.updatedAt ?? Date.now(), priceMinor: currentMinor },
      ];
    } else {
      points = [{ at: item.createdAt || Date.now(), priceMinor: currentMinor }];
    }
  } else if (currentMinor > 0 && cleaned[cleaned.length - 1]!.priceMinor !== currentMinor) {
    points = [...cleaned, { at: item.priceCheckedAt ?? item.updatedAt ?? Date.now(), priceMinor: currentMinor }];
  } else {
    points = cleaned;
  }

  if (points.length === 0) {
    return {
      points: [],
      lowestMinor: 0,
      highestMinor: 0,
      currentMinor,
      isAllTimeLow: false,
      hitTargetPrice: false,
      possibleFakeDiscount: false,
      dropFromPeakMinor: 0,
    };
  }

  const lowestMinor = Math.min(...points.map((p) => p.priceMinor));
  const highestMinor = Math.max(...points.map((p) => p.priceMinor));
  const effectiveCurrent = currentMinor > 0 ? currentMinor : points[points.length - 1]!.priceMinor;
  const dropFromPeakMinor = Math.max(0, highestMinor - effectiveCurrent);

  const isAllTimeLow =
    points.length >= 2 && effectiveCurrent > 0 && effectiveCurrent <= lowestMinor && highestMinor > effectiveCurrent;

  const hitTargetPrice = Boolean(
    item.targetPriceMinor &&
      item.targetPriceMinor > 0 &&
      effectiveCurrent > 0 &&
      effectiveCurrent <= item.targetPriceMinor,
  );

  let possibleFakeDiscount = false;
  const hasDisplayedDiscount = Boolean(item.mrpMinor && effectiveCurrent > 0 && item.mrpMinor > effectiveCurrent);
  if (hasDisplayedDiscount && points.length >= 2) {
    const prior = points.slice(0, -1);
    const priorMin = Math.min(...prior.map((p) => p.priceMinor));

    // 1. Historical price was already <= current before a pre-sale spike
    let sawLowBeforeSpike = false;
    let hadLow = false;
    for (const p of prior) {
      if (p.priceMinor <= effectiveCurrent) {
        hadLow = true;
      } else if (hadLow && p.priceMinor > effectiveCurrent) {
        sawLowBeforeSpike = true;
        break;
      }
    }

    // 2. Current price is actually higher than historical minimum despite showing a large discount (>= 15%)
    const discountPct = (item.mrpMinor! - effectiveCurrent) / item.mrpMinor!;
    const higherThanPastLowWithBigDiscount = effectiveCurrent > priorMin && discountPct >= 0.15;

    possibleFakeDiscount = sawLowBeforeSpike || higherThanPastLowWithBigDiscount;
  }

  return {
    points,
    lowestMinor,
    highestMinor,
    currentMinor: effectiveCurrent,
    isAllTimeLow,
    hitTargetPrice,
    possibleFakeDiscount,
    dropFromPeakMinor,
  };
}
