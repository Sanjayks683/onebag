import { describe, expect, it } from 'vitest';
import {
  analyzeSkincareBag,
  buildRoutinePlan,
  buildSearchQuery,
  computeBudgetTrimPlan,
  createSampleData,
  detectOverlaps,
  parseFabric,
  parseSerpApiShopping,
  parseUnitSize,
  sizesMatch,
  verifyOfferMatch,
} from '@onebag/core';

describe('buying intelligence, skincare conflicts, and price verification', () => {
  it('parses unit sizes and rejects mini travel bottles as false cheaper matches', () => {
    const full = parseUnitSize('Minimalist 10% Niacinamide Serum 30 ml');
    const mini = parseUnitSize('Minimalist 10% Niacinamide Mini 10 ml');
    expect(full).toEqual({ value: 30, unit: 'ml', packCount: 1 });
    expect(sizesMatch(full, mini)).toBe(false);
    expect(parseUnitSize('2 x 50 g Cream')).toEqual({ value: 50, unit: 'g', packCount: 2 });

    const { items } = createSampleData();
    const serum = items.find((i) => i.id === 'sample-niacinamide-1')!;
    expect(buildSearchQuery(serum)).toBe('8906128100184');

    const miniOffer = verifyOfferMatch(serum, {
      merchant: 'Flipkart',
      title: 'Minimalist Niacinamide 10% Serum 10 ml Mini',
      url: 'https://flipkart.com/mini',
      priceMinor: 24900,
      currency: 'INR',
      source: 'serpapi',
    });
    expect(miniOffer.matchStatus).toBe('different_size');
    expect(miniOffer.savingsMinor).toBeNull();

    const exactCheap = verifyOfferMatch(serum, {
      merchant: 'Tira',
      title: 'Minimalist Niacinamide 10% Face Serum 30 ml',
      url: 'https://tirabeauty.com/p',
      priceMinor: 49900,
      currency: 'INR',
      source: 'serpapi',
    });
    expect(exactCheap.matchStatus).toBe('exact_match');
    expect(exactCheap.savingsMinor).toBe(10000);

    const fakeLow = verifyOfferMatch(serum, {
      merchant: 'UnknownShop',
      title: 'Minimalist Niacinamide 10% Face Serum 30 ml',
      url: 'https://sketchy.example/p',
      priceMinor: 9900,
      currency: 'INR',
      source: 'serpapi',
    });
    expect(fakeLow.matchStatus).toBe('possible_counterfeit');
  });

  it('parses SerpApi shopping responses cleanly', () => {
    const { items } = createSampleData();
    const serum = items.find((i) => i.id === 'sample-niacinamide-1')!;
    const offers = parseSerpApiShopping(serum, {
      shopping_results: [
        { source: 'Nykaa', title: 'Minimalist Niacinamide 30 ml', extracted_price: 599, product_link: 'https://www.nykaa.com/p' },
        { source: 'Tira', title: 'Minimalist Niacinamide 30 ml', extracted_price: 499, product_link: 'https://www.tirabeauty.com/p' },
      ],
    });
    expect(offers).toHaveLength(1);
    expect(offers[0]!.merchant).toBe('Tira');
    expect(offers[0]!.savingsMinor).toBe(10000);
  });

  it('flags expensive non-utility polyester while exempting rainwear', () => {
    const coat = parseFabric('Outer shell: 100% Polyester', 'Heavyweight Boxy Hoodie', 399000, 'INR');
    expect(coat?.syntheticHeavy).toBe(true);
    expect(coat?.note).toContain('100% Polyester');

    const rain = parseFabric('100% Polyester', 'Waterproof Rain Jacket', 499000, 'INR');
    expect(rain?.utilityException).toBe(true);
    expect(rain?.note).toBeNull();
  });

  it('detects Retinol + AHA conflicts, Niacinamide safety, overlaps, and budget trim plan', () => {
    const { items } = createSampleData();
    const conflicts = analyzeSkincareBag(items);
    expect(conflicts.some((c) => c.id === 'conflict-retinoid-acid' && c.severity === 'high')).toBe(true);
    expect(conflicts.some((c) => c.id === 'safe-niacinamide' && c.severity === 'compatible')).toBe(true);

    const routine = buildRoutinePlan(items);
    expect(routine.pmNightA.some((i) => i.id === 'sample-retinol-1')).toBe(true);
    expect(routine.pmNightB.some((i) => i.id === 'sample-aha-toner-1')).toBe(true);
    expect(routine.missingSteps.some((s) => s.includes('Sunscreen'))).toBe(true);

    const overlaps = detectOverlaps(items, 'INR');
    expect(overlaps.some((g) => g.label.toLowerCase().includes('black hoodie'))).toBe(true);

    const trim = computeBudgetTrimPlan(items, 1000000, 'INR');
    expect(trim.overByMinor).toBeGreaterThan(0);
    expect(trim.suggestions.some((s) => s.kind === 'switch-store')).toBe(true);
    expect(trim.projectedTotalMinor).toBeLessThanOrEqual(1000000);
  });
});
