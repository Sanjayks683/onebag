import { describe, expect, it } from 'vitest';
import {
  analyzeSkincareBag,
  buildItemFingerprint,
  buildOfferSwitchPatch,
  buildProductGroupKey,
  buildRoutinePlan,
  categorizeProduct,
  computeBudgetTrimPlan,
  convertMinor,
  decodeHtmlEntities,
  detectActives,
  detectOverlaps,
  doesVariantLabelMatch,
  extractCartRowHints,
  extractFromDom,
  extractFromJsonLd,
  extractInlineHeaderLogoSvg,
  extractLogoCandidatesFromDom,
  extractSelectedVariant,
  formatMoney,
  formatVariantSummary,
  getItemLineTotalMinor,
  isAuthoritativeFullSnapshot,
  isCartDecrementButton,
  isCartPagePath,
  isExplicitEmptyCartPage,
  isRemoveFromCartButton,
  isThankYouPath,
  mergeCandidates,
  parseCartSyncEvent,
  parseFabric,
  parseNetworkCartEvent,
  parsePrice,
  parseUnitSize,
  resolveUrl,
  safeHttpUrl,
  splitVariantTitleSuffix,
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

  it('handles real-world indie D2C quirks caught in the 33-site live stress test', () => {
    // 1. Chumbak review-widget Product stub beaten by real Product with offer price
    document.head.innerHTML = `
      <script type="application/ld+json">
        {"@type":"Product","name":"Chumbak","aggregateRating":{"ratingValue":"4.5"},"image":"https://chumbak.com/c.png"}
      </script>
      <script type="application/ld+json">
        {"@type":"Organization","name":"Neeman&#39;s","logo":"https://brand.example/white-logo.svg"}
      </script>
      <script type="application/ld+json">
        {"@type":"Product","productID":"7209","offers":[{"name":"Flower Lady Cushion Cover","price":995,"priceCurrency":"INR","availability":"https://schema.org/InStock"}]}
      </script>
      <link rel="apple-touch-icon" sizes="180x180" href="https://brand.example/apple-touch-icon.png" />
    `;
    const ld = extractFromJsonLd(document, 'https://www.chumbak.com/products/flower-vendor-16-cushion-cover');
    expect(ld.candidate?.title).toBe('Flower Lady Cushion Cover');
    expect(ld.candidate?.priceMinor).toBe(99500);
    expect(ld.orgName).toBe("Neeman's");
    expect(decodeHtmlEntities('Re&#39;equil &amp; Co.')).toBe("Re'equil & Co.");

    // White header logo deprioritized below square apple-touch-icon
    const logos = extractLogoCandidatesFromDom(document, 'https://brand.example', ld.orgLogo);
    expect(logos[0]).toBe('https://brand.example/apple-touch-icon.png');

    // 2. Hamburger / close icons rejected by inline header SVG extractor
    document.body.innerHTML = `
      <header>
        <a href="/"><svg class="icon-drawer-close" width="24" height="24"><path d="M0 0L10 10"/></svg></a>
        <a href="/"><svg class="icon-hamburger" width="24" height="24"><path d="M0 4h20"/></svg></a>
        <div class="header-logo"><svg fill="#ffffff" width="100" height="28"><text>WHITE</text></svg></div>
      </header>
    `;
    expect(extractInlineHeaderLogoSvg(document)).toBeNull();

    // 3. Title/URL slug priority & expanded indie D2C/beauty vocabulary
    expect(
      categorizeProduct({
        title: 'Women Relaxed Oxford Shirt',
        schemaCategory: 'Footwear',
        breadcrumbs: ['Home', 'Footwear', 'Shirts'],
      }).category,
    ).toBe('clothes');
    expect(categorizeProduct({ title: 'Lip Butter Balm Sugar Plum' }).category).toBe('makeup');
    expect(categorizeProduct({ title: 'Blackhead Melting Water' }).category).toBe('skincare');
    expect(categorizeProduct({ title: 'Blemish Treatment Gel' }).category).toBe('skincare');
    expect(
      categorizeProduct({
        title: 'Super Suede // 005',
        productUrl: 'https://www.urbanmonkey.com/products/suede-brim-baseball-cap-black',
      }).category,
    ).toBe('accessories');

    // Footwear / sneaker-drop silhouettes caught in the 22-site shoe stress test
    expect(categorizeProduct({ title: 'Chuck Taylor All Star Throwback Distressed Studs', productUrl: 'https://converse.in/products/chuck' }).category).toBe('footwear');
    expect(categorizeProduct({ title: 'JORDAN | AIR JORDAN 4 RETRO { BLACK/WHITE }', productUrl: 'https://www.superkicks.in/products/aj4' }).category).toBe('footwear');
    expect(categorizeProduct({ title: 'Arizona BS Mixed Synthetics Indigo Blue', productUrl: 'https://www.birkenstock.in/products/arizona' }).category).toBe('footwear');
    expect(categorizeProduct({ title: "Men's Dasher NZ - Blizzard", productUrl: 'https://www.allbirds.com/products/dasher' }).category).toBe('footwear');
    expect(categorizeProduct({ title: 'Tech Tabi Sky', productUrl: 'https://thaely.com/products/tech-tabi-sky' }).category).toBe('footwear');
    expect(detectActives('8% AHA + 2% BHA Toner. Ingredients: Aqua, Glycolic Acid, Salicylic Acid. Always follow with sunscreen SPF 30+ in the morning.')).not.toContain('spf');

    // 4. mergeCandidates preserves JSON-LD USD over currency-less Shopify network payload & rejects bad MRP
    const merged = mergeCandidates([
      {
        origin: 'https://glossier.com',
        productUrl: 'https://glossier.com/products/balm',
        title: 'Balm Dotcom',
        priceMinor: 1600,
        currency: null,
        source: 'network',
        confidence: 0.96,
      },
      {
        origin: 'https://glossier.com',
        productUrl: 'https://glossier.com/products/balm',
        title: 'Balm Dotcom',
        priceMinor: 1600,
        mrpMinor: 1200,
        currency: 'USD',
        source: 'json-ld',
        confidence: 0.9,
      },
    ]);
    expect(merged?.currency).toBe('USD');
    expect(merged?.mrpMinor).toBeNull();

    // 5. Non-Shopify /cart/add major-unit API is NOT divided by 100
    const nonShopify = parseNetworkCartEvent({
      url: 'https://custom-store.in/cart/add',
      method: 'POST',
      status: 200,
      origin: 'https://custom-store.in',
      pageUrl: 'https://custom-store.in/p/kurta',
      responseJson: { name: 'Block Print Kurta', price: 1499, currency: 'INR' },
    });
    expect(nonShopify[0]?.priceMinor).toBe(149900);

    // 6. Wash-off BHA cleanser stays available across AM + Night A + Night B
    const cleanser: CartItemRecord = {
      ...makeStressItem(2),
      id: 'bha-cleanser',
      title: 'Salicylic Acid 2% Cleanser',
      category: 'skincare',
      detectedActives: ['bha'],
      attributes: { routineStep: 'cleanser' },
    };
    const plan = buildRoutinePlan([cleanser]);
    expect(plan.am.some((i) => i.id === 'bha-cleanser')).toBe(true);
    expect(plan.pmNightA.some((i) => i.id === 'bha-cleanser')).toBe(true);
    expect(plan.pmNightB.some((i) => i.id === 'bha-cleanser')).toBe(true);

    // 7. Budget trim never double-counts switch-store + drop-duplicate on the same item
    const dupA: CartItemRecord = {
      ...makeStressItem(0),
      id: 'dup-a',
      title: 'Black Hoodie A',
      category: 'clothes',
      priceMinor: 400000,
      currency: 'INR',
      quantity: 1,
      attributes: { color: 'black', itemType: 'hoodie' },
      alternateOffers: [
        {
          merchant: 'Ajio',
          title: 'Black Hoodie A',
          url: 'https://www.ajio.com/p/1',
          priceMinor: 320000,
          currency: 'INR',
          matchStatus: 'exact_match',
          unitPriceMinor: null,
          savingsMinor: 80000,
          source: 'serpapi',
          fetchedAt: Date.now(),
        },
      ],
    };
    const dupB: CartItemRecord = {
      ...dupA,
      id: 'dup-b',
      title: 'Black Hoodie B',
      priceMinor: 200000,
      alternateOffers: [],
    };
    const trim = computeBudgetTrimPlan([dupA, dupB], 200000, 'INR');
    const totalTrimSaved = trim.suggestions.reduce((s, x) => s + x.savingsMinor, 0);
    expect(totalTrimSaved).toBe(400000);
    expect(trim.projectedTotalMinor).toBe(200000);
  });

  it('groups multiple sizes/variants of the same product with exact per-variant pricing', () => {
    // Same URL with different ?variant= / ?size= params share one productGroupKey
    const k1 = buildProductGroupKey('https://www.wearcomet.com', 'https://www.wearcomet.com/products/x-lows-sesame?variant=111&utm_source=ig');
    const k2 = buildProductGroupKey('https://www.wearcomet.com', 'https://www.wearcomet.com/products/x-lows-sesame?variant=222&size=UK9');
    expect(k1).toBe(k2);

    // Shopify trailing size suffixes split cleanly (even when knownVariant carries "Size " prefix)
    expect(splitVariantTitleSuffix('Can Cubs Hoodie (Flock) - S')).toEqual({
      baseTitle: 'Can Cubs Hoodie (Flock)',
      extractedVariant: 'S',
    });
    expect(splitVariantTitleSuffix('Sweat Pullover Hoodie - XL', 'Size XL')).toEqual({
      baseTitle: 'Sweat Pullover Hoodie',
      extractedVariant: 'Size XL',
    });
    expect(splitVariantTitleSuffix('Gully Number 001 - Baaz Faris Black - UK 6')).toEqual({
      baseTitle: 'Gully Number 001 - Baaz Faris Black',
      extractedVariant: 'UK 6',
    });

    // Multi-size vs multi-volume summary labels & exact combined totals (30ml @ ₹599 + 50ml @ ₹899 = ₹1,498)
    expect(
      formatVariantSummary([
        { label: 'Size M', quantity: 1, priceMinor: 249000 },
        { label: 'Size L', quantity: 2, priceMinor: 249000 },
      ]),
    ).toBe('2 sizes · M, L');
    expect(
      formatVariantSummary([
        { label: '30 ml', quantity: 1, priceMinor: 59900 },
        { label: '50 ml', quantity: 1, priceMinor: 89900 },
      ]),
    ).toBe('2 variants · 30 ml, 50 ml');

    const mixedLine = getItemLineTotalMinor({
      priceMinor: 59900,
      quantity: 2,
      variants: [
        { label: '30 ml', quantity: 1, priceMinor: 59900 },
        { label: '50 ml', quantity: 1, priceMinor: 89900 },
      ],
    });
    expect(mixedLine).toBe(149800);
  });

  it('handles bidirectional cart sync corner cases (remove, qty, clear, empty page, thank-you)', () => {
    // 1. Shopify /cart/change.js authoritative snapshot
    const shopSnap = parseCartSyncEvent({
      url: 'https://www.zara.com/cart/change.js',
      method: 'POST',
      status: 200,
      origin: 'https://www.zara.com',
      pageUrl: 'https://www.zara.com/cart',
      responseJson: {
        item_count: 1,
        currency: 'INR',
        items: [
          {
            product_title: 'Boxy Hoodie',
            variant_title: 'L',
            final_price: 399000,
            quantity: 1,
            url: '/products/boxy-hoodie?variant=2',
            sku: 'Z-L',
          },
        ],
      },
    });
    expect(shopSnap.kind).toBe('snapshot');
    if (shopSnap.kind === 'snapshot') {
      expect(shopSnap.totalCount).toBe(1);
      expect(shopSnap.items[0]?.sku).toBe('Z-L');
    }

    // 2. Shopify /cart/clear.js empties store cart cleanly
    const cleared = parseCartSyncEvent({
      url: 'https://www.zara.com/cart/clear.js',
      method: 'POST',
      status: 200,
      origin: 'https://www.zara.com',
      pageUrl: 'https://www.zara.com/cart',
      responseJson: { item_count: 0, items: [] },
    });
    expect(cleared).toEqual({ kind: 'snapshot', platform: 'shopify', items: [], totalCount: 0 });

    // 3. WooCommerce Store API remove-item snapshot
    const wooSnap = parseCartSyncEvent({
      url: 'https://indie.example/wp-json/wc/store/v1/cart/remove-item',
      method: 'POST',
      status: 200,
      origin: 'https://indie.example',
      pageUrl: 'https://indie.example/cart/',
      responseJson: { items_count: 0, items: [] },
    });
    expect(wooSnap).toEqual({ kind: 'snapshot', platform: 'woocommerce', items: [], totalCount: 0 });

    // 4. Generic DELETE & PATCH qty updates
    const del = parseCartSyncEvent({
      url: 'https://api.shop.in/cart/items/SKU-123',
      method: 'DELETE',
      status: 200,
      origin: 'https://api.shop.in',
      pageUrl: 'https://api.shop.in/cart',
      responseJson: { ok: true },
    });
    expect(del).toMatchObject({ kind: 'remove', sku: 'SKU-123' });

    const patchZero = parseCartSyncEvent({
      url: 'https://api.shop.in/cart/update',
      method: 'PATCH',
      status: 200,
      origin: 'https://api.shop.in',
      pageUrl: 'https://api.shop.in/cart',
      requestBody: { sku: 'SKU-9', quantity: 0 },
      responseJson: { ok: true },
    });
    expect(patchZero).toMatchObject({ kind: 'remove', sku: 'SKU-9' });

    const patchQty = parseCartSyncEvent({
      url: 'https://api.shop.in/cart/update',
      method: 'PATCH',
      status: 200,
      origin: 'https://api.shop.in',
      pageUrl: 'https://api.shop.in/cart',
      requestBody: { sku: 'SKU-9', quantity: 3 },
      responseJson: { ok: true },
    });
    expect(patchQty).toMatchObject({ kind: 'qty', sku: 'SKU-9', quantity: 3 });

    // 5. Cart page, thank-you page, and empty-cart guard
    expect(isCartPagePath('/in/en/cart')).toBe(true);
    expect(isCartPagePath('/products/cotton-bag')).toBe(false);
    expect(isThankYouPath('/checkouts/abc/thank_you')).toBe(true);
    expect(isThankYouPath('/products/thank-you-card')).toBe(false);

    document.body.innerHTML = `<main class="cart-page"><p>Your bag is currently empty.</p></main>`;
    expect(isExplicitEmptyCartPage(document, '/cart')).toBe(true);

    // Must NOT fire when header badge still shows > 0 items!
    document.body.innerHTML = `<span class="cart-count">2</span><main class="cart-page"><p>Your bag is empty.</p></main>`;
    expect(isExplicitEmptyCartPage(document, '/cart')).toBe(false);

    // 6. DOM remove/decrement button precision (ignores "Remove coupon"!)
    document.body.innerHTML = `
      <div class="cart-drawer">
        <button id="rem-coupon">Remove coupon</button>
        <div class="cart-item" data-sku="HOOD-L">
          <a href="/products/hoodie">Boxy Hoodie</a>
          <span class="variant">Size L</span>
          <button id="dec">−</button>
          <button id="rem">Remove</button>
        </div>
        <button id="clear">Clear cart</button>
      </div>
    `;
    expect(isRemoveFromCartButton(document.getElementById('rem-coupon'), '/cart')).toBe(false);
    expect(isRemoveFromCartButton(document.getElementById('rem'), '/cart')).toBe(true);
    expect(isCartDecrementButton(document.getElementById('dec'), '/cart')).toBe(true);
    expect(extractCartRowHints(document.getElementById('rem')!, 'https://shop.example/cart')).toMatchObject({
      sku: 'HOOD-L',
      title: 'Boxy Hoodie',
      variantLabel: 'Size L',
      removeAll: false,
    });
    expect(extractCartRowHints(document.getElementById('clear')!, 'https://shop.example/cart').removeAll).toBe(true);
  });

  it('prevents variant collisions, guards partial snapshots, and syncs variant prices on offer switch', () => {
    // 1. Strict variant matching (no substring collisions!)
    expect(doesVariantLabelMatch('S', 'XS')).toBe(false);
    expect(doesVariantLabelMatch('S', 'XL')).toBe(false);
    expect(doesVariantLabelMatch('S', 'Small')).toBe(false);
    expect(doesVariantLabelMatch('M', 'Medium')).toBe(false);
    expect(doesVariantLabelMatch('Rose', 'Rosewater')).toBe(false);
    expect(doesVariantLabelMatch('Size M', 'M')).toBe(true);
    expect(doesVariantLabelMatch('M', 'Black / M')).toBe(true);
    expect(doesVariantLabelMatch('Size XL', 'xl')).toBe(true);

    // 2. Partial/paginated snapshot guard
    expect(isAuthoritativeFullSnapshot([{ quantity: 1 }, { quantity: 1 }], 5)).toBe(false);
    expect(isAuthoritativeFullSnapshot([{ quantity: 2 }, { quantity: 1 }], 3)).toBe(true);
    expect(isAuthoritativeFullSnapshot([], 0)).toBe(true);
    expect(isAuthoritativeFullSnapshot([], 2)).toBe(false);
    expect(isAuthoritativeFullSnapshot([{ quantity: 1 }], -1)).toBe(false);
    expect(isAuthoritativeFullSnapshot([{ quantity: 1 }], undefined)).toBe(true);

    // 3. Multi-size offer switch updates variants[], productGroupKey, fingerprint, and line totals
    const multiItem = {
      ...makeStressItem(0),
      origin: 'https://www.bonkerscorner.com',
      productUrl: 'https://www.bonkerscorner.com/products/hoodie',
      productGroupKey: buildProductGroupKey('https://www.bonkerscorner.com', 'https://www.bonkerscorner.com/products/hoodie'),
      priceMinor: 199900,
      mrpMinor: 249900,
      currency: 'INR',
      quantity: 2,
      variantLabel: '2 sizes · S, M',
      variants: [
        { label: 'S', quantity: 1, priceMinor: 199900, sku: 'OLD-S' },
        { label: 'M', quantity: 1, priceMinor: 199900, sku: 'OLD-M' },
      ],
      alternateOffers: [
        {
          merchant: 'Myntra',
          title: 'Hoodie',
          url: 'https://www.myntra.com/hoodie/1234',
          priceMinor: 149900,
          currency: 'INR',
          matchStatus: 'exact_match' as const,
          unitSize: null,
          unitPriceMinor: null,
          savingsMinor: 50000,
          source: 'serper' as const,
          fetchedAt: 1000,
        },
      ],
    };
    const patch = buildOfferSwitchPatch(multiItem, multiItem.alternateOffers[0]!, 'https://www.myntra.com', 'https://www.myntra.com/hoodie/1234', 2000);
    const updated = { ...multiItem, ...patch };
    expect(updated.origin).toBe('https://www.myntra.com');
    expect(updated.productGroupKey).toBe(buildProductGroupKey('https://www.myntra.com', 'https://www.myntra.com/hoodie/1234'));
    expect(updated.variants?.map((v) => v.sku)).toEqual([null, null]);
    expect(getItemLineTotalMinor(updated)).toBe(299800);
    expect(updated.mrpMinor).toBe(249900);
    expect(updated.alternateOffers).toEqual([]);

    // Currency change clears incompatible MRP
    const usdPatch = buildOfferSwitchPatch(
      multiItem,
      { ...multiItem.alternateOffers[0]!, currency: 'USD', priceMinor: 1800, savingsMinor: null },
      'https://example.com',
      'https://example.com/hoodie',
      2000,
    );
    expect(usdPatch.mrpMinor).toBeNull();
  });

  it('skips hidden a11y headings and video-player ARIA labels on Amazon-style PDPs', () => {
    document.body.innerHTML = `
      <h1 class="a-offscreen">Product summary presents key product information Keyboard shortcut shift + alt + opt + D</h1>
      <span id="productTitle">Minimalist 10% Niacinamide Face Serum 30ml</span>
      <span class="brand">Brand: Minimalist</span>
      <div class="vjs-menu">
        <button aria-checked="true">descriptions off, selected</button>
        <button aria-checked="true">Captions off, selected</button>
      </div>
      <div class="variation-swatches">
        <button aria-checked="true">30 ml, selected</button>
      </div>
      <span class="a-price">₹445</span>
    `;
    const extracted = extractFromDom(document, 'https://www.amazon.in/dp/B08F9MF314');
    expect(extracted.title).toBe('Minimalist 10% Niacinamide Face Serum 30ml');
    expect(extracted.brand).toBe('Minimalist');
    expect(extracted.variantLabel).toBe('30 ml');
    expect(extractSelectedVariant(document)).toBe('30 ml');

    // Also strip colon-less whitespace-separated "Brand        Minimalist" prefix
    document.body.innerHTML = `<span id="productTitle">Minimalist Serum</span><span class="brand">Brand        Minimalist</span><span>₹445</span>`;
    expect(extractFromDom(document, 'https://www.amazon.in/dp/B08F9MF314').brand).toBe('Minimalist');
  });
});
