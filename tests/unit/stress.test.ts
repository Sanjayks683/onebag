import { describe, expect, it } from 'vitest';
import {
  analyzeSkincareBag,
  buildItemFingerprint,
  buildRoutinePlan,
  categorizeProduct,
  computeBudgetTrimPlan,
  convertMinor,
  detectActives,
  detectOverlaps,
  extractFromJsonLd,
  extractInlineHeaderLogoSvg,
  formatMoney,
  parseFabric,
  parseNetworkCartEvent,
  parsePrice,
  parseUnitSize,
  resolveUrl,
  safeHttpUrl,
  verifyOfferMatch,
  type CartItemRecord,
  type CategoryId,
  type CurrencyCode,
} from '@onebag/core';

const CURRENCIES: CurrencyCode[] = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'JPY'];
const CATEGORIES: CategoryId[] = [
  'clothes',
  'footwear',
  'skincare',
  'makeup',
  'haircare',
  'fragrance',
  'accessories',
  'jewelry',
  'home',
  'other',
];

function makeStressItem(idx: number): CartItemRecord {
  const storeNum = idx % 40;
  const origin = `https://store-${storeNum}.example.com`;
  const currency = CURRENCIES[idx % CURRENCIES.length]!;
  const category = CATEGORIES[idx % CATEGORIES.length]!;
  const isSkincare = category === 'skincare';
  const actives = isSkincare ? (idx % 3 === 0 ? ['retinoid'] : idx % 3 === 1 ? ['aha'] : ['niacinamide']) : [];
  const basePrice = currency === 'JPY' ? 3500 + (idx % 50) * 100 : (idx % 50 + 5) * 10000;
  const itemType = category === 'clothes' ? (idx % 2 === 0 ? 'hoodie' : 'shirt') : undefined;
  const color = category === 'clothes' ? (idx % 2 === 0 ? 'black' : 'navy') : undefined;

  return {
    id: `stress-${idx}`,
    fingerprint: buildItemFingerprint(origin, `${origin}/p/${idx}`, `Variant ${idx % 4}`),
    origin,
    productUrl: `${origin}/p/${idx}`,
    title: isSkincare
      ? `Serum #${idx} ${actives[0] ?? 'gentle'} 30 ml`
      : category === 'clothes'
        ? `Heavyweight ${color ?? 'black'} ${itemType ?? 'hoodie'} #${idx}`
        : `Lifestyle Item #${idx}`,
    brand: `Brand ${storeNum}`,
    imageUrl: null,
    variantLabel: `Size ${['S', 'M', 'L', 'XL'][idx % 4]}`,
    priceMinor: basePrice,
    mrpMinor: basePrice + 5000,
    currency,
    quantity: (idx % 4) + 1,
    category,
    subCategory: itemType ?? null,
    gtin: null,
    unitSize: isSkincare ? { value: 30, unit: 'ml', packCount: 1 } : null,
    fabric:
      category === 'clothes' && idx % 5 === 0
        ? {
            fibers: [{ name: 'polyester', pct: 100 }],
            raw: '100% Polyester',
            syntheticHeavy: true,
            utilityException: false,
            note: '100% Polyester — check breathability for this price',
          }
        : null,
    ingredientsRaw: isSkincare ? 'Aqua, Glycerin, Active Complex' : null,
    detectedActives: actives,
    attributes: {
      ...(color ? { color } : {}),
      ...(itemType ? { itemType } : {}),
      ...(isSkincare ? { routineStep: idx % 3 === 1 ? 'exfoliant' : 'treatment' } : {}),
    },
    alternateOffers:
      idx % 10 === 0
        ? [
            {
              merchant: 'AltStore',
              title: `Match #${idx}`,
              url: `https://alt-${storeNum}.example.com/p/${idx}`,
              priceMinor: Math.max(100, basePrice - 2000),
              currency,
              matchStatus: 'exact_match',
              unitPriceMinor: null,
              savingsMinor: 2000,
              source: 'serpapi',
              fetchedAt: Date.now(),
            },
          ]
        : [],
    offersCheckedAt: null,
    estimatedWears: 30,
    status: 'in_bag',
    captureSource: 'dom',
    confidence: 0.9,
    createdAt: Date.now() - idx * 1000,
    updatedAt: Date.now() - idx * 1000,
    deletedAt: null,
    deviceId: 'stress-test',
  };
}

describe('security, XSS hardening, malformed inputs, and stress tests', () => {
  it('blocks unsafe URL protocols and allows only http/https in safeHttpUrl and resolveUrl', () => {
    const blocked = [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      '  javascript:void(0)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///C:/Windows/System32/drivers/etc/hosts',
      'not a url',
      '',
      null,
      undefined,
    ];
    for (const raw of blocked) {
      expect(safeHttpUrl(raw)).toBeNull();
    }
    expect(safeHttpUrl('https://www.uniqlo.com/in/en/cart')).toBe('https://www.uniqlo.com/in/en/cart');
    expect(safeHttpUrl('http://127.0.0.1:1234/v1/models')).toBe('http://127.0.0.1:1234/v1/models');

    expect(resolveUrl('javascript:alert(1)', 'https://shop.example')).toBeNull();
    expect(resolveUrl('data:text/html;base64,PHNjcmlwdD4=', 'https://shop.example')).toBeNull();
    expect(resolveUrl('data:image/png;base64,abc', 'https://shop.example')).toBe('data:image/png;base64,abc');
    expect(resolveUrl('/assets/logo.svg', 'https://shop.example')).toBe('https://shop.example/assets/logo.svg');
  });

  it('rejects XSS vectors in extractInlineHeaderLogoSvg while keeping clean wordmarks', () => {
    const payloads = [
      '<svg width="80" height="24"><script>alert(1)</script></svg>',
      '<svg width="80" height="24"><foreignObject><body onload="alert(1)"/></foreignObject></svg>',
      '<svg width="80" height="24" onload="alert(1)"><rect width="10" height="10"/></svg>',
      '<svg width="80" height="24"><a href="javascript:alert(1)"><text>X</text></a></svg>',
      '<svg width="80" height="24"><image href="data:image/svg+xml,<svg/>"/></svg>',
      '<svg width="80" height="24"></svg>',
    ];

    for (const svg of payloads) {
      document.body.innerHTML = `<header><a href="/">${svg}</a></header>`;
      expect(extractInlineHeaderLogoSvg(document)).toBeNull();
    }

    // Verify DOM-constructed unsafe SVG child tags (bypassing HTML parser stripping)
    for (const tag of ['iframe', 'object', 'embed']) {
      document.body.innerHTML = `<header><a href="/"><svg width="80" height="24"></svg></a></header>`;
      const svgEl = document.querySelector('svg')!;
      svgEl.appendChild(document.createElementNS('http://www.w3.org/2000/svg', tag));
      expect(extractInlineHeaderLogoSvg(document)).toBeNull();
    }

    document.body.innerHTML = `<header><a href="/"><svg viewBox="0 0 100 28"><text x="4" y="20">ATELIER</text></svg></a></header>`;
    const clean = extractInlineHeaderLogoSvg(document);
    expect(clean).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
  });

  it('handles extreme price strings, Indian lakhs, and invalid numbers cleanly', () => {
    expect(parsePrice('₹12,50,000.75')).toMatchObject({ priceMinor: 125000075, currency: 'INR' });
    expect(parsePrice('MRP ₹4,990')).toMatchObject({ priceMinor: 499000, currency: 'INR' });
    expect(parsePrice('$0.00')).toBeNull();
    expect(parsePrice('')).toBeNull();
    expect(parsePrice('Free')).toBeNull();
    expect(parsePrice('NaN')).toBeNull();
    expect(parsePrice('¥12,800')).toMatchObject({ priceMinor: 12800, currency: 'JPY' });

    const converted = convertMinor(125000, 'INR', 'USD');
    expect(Number.isFinite(converted)).toBe(true);
    expect(converted).toBeGreaterThan(0);
    expect(formatMoney(0, 'INR')).toContain('0');
    expect(formatMoney(Number.NaN, 'USD')).not.toContain('NaN');
  });

  it('processes 1,000 mixed-currency items across 40 stores quickly with finite totals', () => {
    const bag = Array.from({ length: 1000 }, (_, i) => makeStressItem(i));

    const start = performance.now();
    const overlaps = detectOverlaps(bag, 'INR');
    const conflicts = analyzeSkincareBag(bag);
    const routine = buildRoutinePlan(bag);
    const trim = computeBudgetTrimPlan(bag, 5000000, 'INR');
    const elapsedMs = performance.now() - start;

    expect(elapsedMs).toBeLessThan(500);
    expect(overlaps.length).toBeGreaterThan(0);
    for (const o of overlaps) {
      expect(Number.isFinite(o.totalMinor)).toBe(true);
      expect(o.totalMinor).toBeGreaterThan(0);
    }
    expect(conflicts.some((c) => c.severity === 'high')).toBe(true);
    expect(routine.pmNightA.length).toBeGreaterThan(0);
    expect(routine.pmNightB.length).toBeGreaterThan(0);
    expect(Number.isFinite(trim.overByMinor)).toBe(true);
    expect(Number.isFinite(trim.projectedTotalMinor)).toBe(true);
    expect(trim.overByMinor).toBeGreaterThan(0);
    expect(trim.suggestions.length).toBeGreaterThan(0);
  });

  it('survives malformed JSON-LD, huge payloads, and 50-variant ProductGroups', () => {
    const variants = Array.from({ length: 50 }, (_, i) => ({
      '@type': 'Product',
      name: `Lip Balm Shade ${i}`,
      size: `${i + 1} g`,
      sku: `SKU-${i}`,
      offers: i === 42 ? { price: '599', priceCurrency: 'INR' } : { price: 'bad-price' },
    }));

    document.head.innerHTML = `
      <script type="application/ld+json">{broken json :::</script>
      <script type="application/ld+json">null</script>
      <script type="application/ld+json">${JSON.stringify({ '@type': 'ProductGroup', name: 'Lip Balm', hasVariant: variants })}</script>
      <script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: 'Huge', description: 'A'.repeat(120000) })}</script>
    `;

    const res = extractFromJsonLd(document, 'https://beauty.example/p/lip-balm', '43 g');
    expect(res.hasProductSchema).toBe(true);
    expect(res.candidate).not.toBeNull();
    expect(Number.isFinite(res.candidate?.priceMinor ?? 0)).toBe(true);
  });

  it('handles unicode, emoji, and XSS-shaped titles plus tracking-param deduplication', () => {
    const weirdTitle = '<img src=x onerror=alert(1)> 🌸 10% Niacinamide रेशम कुर्ता 化粧水 30ml';
    const cat = categorizeProduct({ title: weirdTitle });
    expect(cat.category).toBeTruthy();
    expect(detectActives(weirdTitle)).toContain('niacinamide');
    expect(parseUnitSize(weirdTitle)).toEqual({ value: 30, unit: 'ml', packCount: 1 });
    expect(() => parseFabric('100% Cotton', weirdTitle, 199000, 'INR')).not.toThrow();

    const fpA = buildItemFingerprint('https://www.zara.com', 'https://www.zara.com/in/en/hoodie?utm_source=ig&fbclid=123', 'L / Black');
    const fpB = buildItemFingerprint('https://www.zara.com', 'https://www.zara.com/in/en/hoodie?gclid=999', 'L / Black');
    expect(fpA).toBe(fpB);
  });

  it('handles adversarial network payloads and verifyOfferMatch edge cases safely', () => {
    expect(
      parseNetworkCartEvent({
        url: 'https://brand.myshopify.com/cart/add.js',
        method: 'POST',
        status: 200,
        origin: 'https://brand.myshopify.com',
        pageUrl: 'https://brand.myshopify.com/products/x',
        responseJson: { garbage: [null, undefined, 42] },
      }),
    ).toEqual([]);

    const item = makeStressItem(0);
    const badOffer = verifyOfferMatch(item, {
      merchant: 'Sketchy',
      title: item.title,
      url: 'javascript:alert(1)',
      priceMinor: -500,
      currency: item.currency,
      source: 'serpapi',
    });
    expect(badOffer.savingsMinor).toBeNull();
  });
});
