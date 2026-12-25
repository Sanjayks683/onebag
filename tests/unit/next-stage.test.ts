import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  HINDI,
  analyzePriceHistory,
  analyzeSkincareBag,
  buildRoutinePlan,
  buildShareText,
  buildSmartCompareLinks,
  canonicalizeProductUrl,
  categorizeProduct,
  classifyCartRequest,
  computeBudgetTrimPlan,
  convertMinor,
  createSampleData,
  decryptBackupPayload,
  describeBrowser,
  detectActives,
  detectOverlaps,
  detectRecentPurchaseOverlaps,
  doesVariantLabelMatch,
  encryptBackupPayload,
  extractFromDom,
  extractFromHtml,
  findCrossStoreMatches,
  findPriceSpots,
  formOperation,
  formatMoney,
  getPriceChangeMinor,
  isEncryptedBackup,
  isListingLikeUrl,
  isRemoveFromCartButton,
  isSafeImageUrl,
  matchObservedProductToBag,
  mergeCandidates,
  parseCartSyncEvent,
  parseFabric,
  parseNetworkCartEvent,
  parsePrice,
  parseSharedList,
  parseUnitSize,
  readPriceSpots,
  readReturnDays,
  recordPricePoint,
  reportAddress,
  sanitizeImportedItem,
  setLanguage,
  verifyOfferMatch,
  type AlternateOffer,
  type CartItemRecord,
  type ExtractedProductCandidate,
} from '@onebag/core';
import {
  attachObservedOffers,
  bulkAddItems,
  clearRuntimeCartCache,
  countMissingFromBag,
  db,
  exportBackupJson,
  importBackupJson,
  loadSampleBag,
  markStorePurchased,
  moveAllSavedToBag,
  notePriceSeen,
  reconcileStoreCartSnapshot,
  restoreItemRecords,
  setItemsStatus,
  setReturnBy,
  setTargetPrice,
  upsertCapturedProduct,
} from '../../apps/extension/src/db.ts';
import { checkOne, checkSingleItemPrice } from '../../apps/extension/src/priceWatch.ts';

const DAY = 24 * 60 * 60 * 1000;
const sample = (id: string): CartItemRecord => createSampleData().items.find((i) => i.id === id)!;

function makeItem(over: Partial<CartItemRecord> = {}): CartItemRecord {
  const base = sample('sample-niacinamide-1');
  return {
    ...base,
    id: over.id ?? `item-${Math.random().toString(36).slice(2, 8)}`,
    isSample: undefined,
    alternateOffers: [],
    priceHistory: undefined,
    targetPriceMinor: undefined,
    availability: undefined,
    ...over,
  };
}

beforeEach(async () => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  document.title = '';
  setLanguage('en');
  clearRuntimeCartCache();
  await Promise.all([db.items.clear(), db.stores.clear(), db.settings.clear()]);
});

afterEach(() => {
  setLanguage('en');
});

describe('Wave 1 & 2: Price, Currency & PriceSpots fixes', () => {
  it('parses 3-decimal trailing zeros without 1000x inflation and handles KWD fils accurately', () => {
    expect(parsePrice('999.000', 'INR')).toMatchObject({ priceMinor: 99900, currency: 'INR' });
    expect(parsePrice('12.500', 'USD')).toMatchObject({ priceMinor: 1250, currency: 'USD' });
    expect(parsePrice('1.250', 'KWD')).toMatchObject({ priceMinor: 1250, currency: 'KWD' });
    expect(parsePrice('1.255', 'KWD')).toMatchObject({ priceMinor: 1255, currency: 'KWD' });

    expect(formatMoney(1250, 'KWD')).toContain('1.250');
    expect(formatMoney(1255, 'KWD')).toContain('1.255');
    expect(convertMinor(1250, 'KWD', 'USD')).toBe(407);
    expect(convertMinor(1255, 'KWD', 'USD')).toBe(409);
  });

  it('extracts global currency symbols and sub-20 amounts via priceSpots', () => {
    const usdHtml = `<script>window.__DATA__ = {"name":"Cotton Travel Tee","price":"$14.99","compareAt":"$24.00"};</script>`;
    const usdSpots = findPriceSpots(usdHtml, 'Cotton Travel Tee', 1499, 'USD');
    expect(usdSpots).toEqual(['0/price/0']);
    expect(
      readPriceSpots(
        usdHtml.replace('$14.99', '$11.99'),
        'Cotton Travel Tee',
        usdSpots,
        'USD',
        1499,
      ),
    ).toBe(1199);

    const eurHtml = `<script>window.__DATA__ = {"name":"Linen Pocket Tee","price":"€12.50","oldPrice":"€19.90"};</script>`;
    const eurSpots = findPriceSpots(eurHtml, 'Linen Pocket Tee', 1250, 'EUR');
    expect(eurSpots).toEqual(['0/price/0']);
    expect(
      readPriceSpots(
        eurHtml.replace('€12.50', '€9.50'),
        'Linen Pocket Tee',
        eurSpots,
        'EUR',
        1250,
      ),
    ).toBe(950);

    const euSuffixHtml = `<script>window.__DATA__ = {"name":"Linen Pocket Tee","price":"12,50 €"};</script>`;
    const euSuffixSpots = findPriceSpots(euSuffixHtml, 'Linen Pocket Tee', 1250, 'EUR');
    expect(euSuffixSpots).toEqual(['0/price/0']);
    expect(
      readPriceSpots(
        euSuffixHtml.replace('12,50 €', '10,50 €'),
        'Linen Pocket Tee',
        euSuffixSpots,
        'EUR',
        1250,
      ),
    ).toBe(1050);
  });
});

describe('Wave 1 & 2: Extractor & Cart Sync fixes', () => {
  it('does not divide custom non-Shopify /cart major-unit prices by 100 or claim Shopify', () => {
    const action = parseCartSyncEvent({
      url: 'https://desi-boutique.in/cart',
      method: 'GET',
      status: 200,
      origin: 'https://desi-boutique.in',
      pageUrl: 'https://desi-boutique.in/cart',
      responseJson: {
        items: [{ title: 'Kurta', price: 1499, quantity: 1 }],
        item_count: 1,
      },
    });
    expect(action.kind).toBe('snapshot');
    if (action.kind === 'snapshot') {
      expect(action.platform).not.toBe('shopify');
      expect(action.platform).toBe('custom');
      expect(action.items).toHaveLength(1);
      expect(action.items[0]).toMatchObject({ title: 'Kurta', priceMinor: 149900, quantity: 1 });
    }
  });

  it('mergeCandidates preserves priceVaries, category, and rowText, and rescales currency-less Shopify JPY adds', () => {
    const mergedMeta = mergeCandidates([
      {
        origin: 'https://shop.example',
        productUrl: 'https://shop.example/p/tee',
        title: 'Organic Tee',
        priceMinor: 250000,
        priceVaries: true,
        currency: 'INR',
        source: 'json-ld',
        confidence: 0.9,
      },
      {
        origin: 'https://shop.example',
        productUrl: 'https://shop.example/p/tee',
        title: 'Organic Tee',
        rowText: 'Organic Tee Size M Qty 1 ₹2,500',
        category: 'clothes',
        source: 'dom',
        confidence: 0.65,
      },
    ]);
    expect(mergedMeta).toMatchObject({
      priceVaries: true,
      category: 'clothes',
      rowText: 'Organic Tee Size M Qty 1 ₹2,500',
    });

    // Currency-less Shopify /cart/add.js sends ¥1,000 as 100000 hundredths
    const shopifyAdd = parseNetworkCartEvent({
      url: 'https://jp-brand.myshopify.com/cart/add.js',
      method: 'POST',
      status: 200,
      origin: 'https://jp-brand.myshopify.com',
      pageUrl: 'https://jp-brand.myshopify.com/products/selvedge-tee',
      responseJson: {
        product_title: 'Selvedge Tee',
        final_price: 100000,
        quantity: 1,
        url: '/products/selvedge-tee',
        variant_id: 778899,
      },
    });
    expect(shopifyAdd).toHaveLength(1);
    expect(shopifyAdd[0]!.currency).toBeNull();
    expect(shopifyAdd[0]!.priceInHundredths).toBe(true);

    const mergedJpy = mergeCandidates([
      shopifyAdd[0]!,
      {
        origin: 'https://jp-brand.myshopify.com',
        productUrl: 'https://jp-brand.myshopify.com/products/selvedge-tee',
        title: 'Selvedge Tee',
        priceMinor: 1000,
        currency: 'JPY',
        source: 'json-ld',
        confidence: 0.9,
      },
    ]);
    expect(mergedJpy).toMatchObject({ priceMinor: 1000, currency: 'JPY' });
  });

  it('matches variant labels symmetrically without substring false positives', () => {
    expect(doesVariantLabelMatch('M', 'Black / M')).toBe(true);
    expect(doesVariantLabelMatch('Black / M', 'M')).toBe(true);
    expect(doesVariantLabelMatch('M', 'Black / M')).toBe(doesVariantLabelMatch('Black / M', 'M'));
    expect(doesVariantLabelMatch('S', 'XS')).toBe(false);
    expect(doesVariantLabelMatch('XS', 'S')).toBe(false);
    expect(doesVariantLabelMatch('Rose', 'Rosewater')).toBe(false);
  });

  it('groups ccTLD subdomains correctly in cartUrls and ignores unrelated non-cart batch operations', () => {
    expect(classifyCartRequest('https://api.cos.de/cart/add', 'POST', 'https://www.cos.de/en_de/product.html')).toBe('change');
    expect(classifyCartRequest('https://shop.hm.de/cart', 'GET', 'https://www.hm.de/de_de/product.html')).toBe('read');
    expect(classifyCartRequest('https://api.other.de/cart/add', 'POST', 'https://www.cos.de/en_de/product.html')).toBeNull();
    expect(classifyCartRequest('https://api.brand.co.uk/cart/add', 'POST', 'https://www.brand.co.uk/item')).toBe('change');
    expect(classifyCartRequest('https://api.other.co.uk/cart/add', 'POST', 'https://www.brand.co.uk/item')).toBeNull();

    expect(formOperation(JSON.stringify({ requests: [{ path: '/api/analytics' }] }))).toBeNull();
    expect(formOperation(JSON.stringify({ requests: [{ path: '/wc/store/v1/cart/add-item' }] }))).toBe('mutation cart add-item');
  });

  it('extractFromDom still finds the product hero image when <header> has 35+ mega-menu images', () => {
    const megaMenuImgs = Array.from(
      { length: 38 },
      (_, i) => `<img src="https://cdn.example/nav-cat-${i}.jpg" width="220" height="220" alt="Category ${i}" />`,
    ).join('');
    document.body.innerHTML = `
      <header><nav class="mega-menu">${megaMenuImgs}</nav></header>
      <main>
        <h1>Structured Wool Overcoat</h1>
        <div class="product-gallery">
          <img src="https://cdn.example/hero-overcoat.jpg" width="800" height="1000" alt="Structured Wool Overcoat" />
        </div>
        <span class="price">₹8,990</span>
      </main>
    `;
    const extracted = extractFromDom(document, 'https://shop.example/products/wool-overcoat');
    expect(extracted.imageUrl).toBe('https://cdn.example/hero-overcoat.jpg');
  });

  it('isRemoveFromCartButton recognizes <div role="button" aria-label="Remove">', () => {
    document.body.innerHTML = `
      <div class="cart-drawer">
        <div class="cart-item">
          <a href="/products/hoodie">Boxy Hoodie</a>
          <div id="remove-div" role="button" aria-label="Remove">×</div>
        </div>
      </div>
    `;
    const removeDiv = document.getElementById('remove-div')!;
    expect(isRemoveFromCartButton(removeDiv, '/cart')).toBe(true);
    expect(isRemoveFromCartButton(removeDiv, '/products/hoodie')).toBe(true);
  });

  it('extractFromHtml lets selectedVariantHint override stale ?variant= URL param and falls back to OpenGraph price & availability', () => {
    const productGroup = {
      '@context': 'https://schema.org',
      '@type': 'ProductGroup',
      name: 'Merino Knit Sweater',
      hasVariant: [
        {
          '@type': 'Product',
          name: 'Merino Knit Sweater S',
          size: 'S',
          sku: 'SKU-S',
          offers: {
            url: 'https://shop.example/products/knit?variant=101',
            price: '79.00',
            priceCurrency: 'USD',
            availability: 'https://schema.org/InStock',
          },
        },
        {
          '@type': 'Product',
          name: 'Merino Knit Sweater L',
          size: 'L',
          sku: 'SKU-L',
          offers: {
            url: 'https://shop.example/products/knit?variant=202',
            price: '89.00',
            priceCurrency: 'USD',
            availability: 'https://schema.org/OutOfStock',
          },
        },
      ],
    };
    const jsonLdHtml = `<html><head><script type="application/ld+json">${JSON.stringify(productGroup)}</script></head></html>`;
    const overridden = extractFromHtml(jsonLdHtml, 'https://shop.example/products/knit?variant=101', 'L');
    expect(overridden).toMatchObject({
      sku: 'SKU-L',
      priceMinor: 8900,
      variantLabel: 'Size L',
      availability: 'out_of_stock',
    });

    const ogOnlyHtml = `
      <html><head>
        <meta property="og:type" content="product" />
        <meta property="og:title" content="Silk Slip Dress" />
        <meta property="product:price:amount" content="149.50" />
        <meta property="product:price:currency" content="EUR" />
        <meta property="product:availability" content="oos" />
      </head></html>
    `;
    const ogFallback = extractFromHtml(ogOnlyHtml, 'https://shop.example/products/silk-slip');
    expect(ogFallback).toMatchObject({
      title: 'Silk Slip Dress',
      priceMinor: 14950,
      currency: 'EUR',
      availability: 'out_of_stock',
      source: 'opengraph',
    });
  });

  it('unitSize ignores 5G tech and 3L shell specs while parsing patches and sheets', () => {
    expect(parseUnitSize('5G Phone Case')).toBeNull();
    expect(parseUnitSize('3L Gore-Tex Jacket')).toBeNull();
    expect(parseUnitSize('Hydrocolloid Pimple Care 30 patches')).toEqual({ value: 1, unit: 'count', packCount: 30 });
    expect(parseUnitSize('Cica Calming Mask 20 sheets')).toEqual({ value: 1, unit: 'count', packCount: 20 });
  });

  it('fabric sums repeated cotton, prefers Shell over Lining, and recognizes Merino, Cupro, and Hemp', () => {
    const repeated = parseFabric('60% Cotton, 40% Recycled Cotton', 'Everyday Tee', 150000, 'INR');
    expect(repeated?.fibers).toEqual([{ name: 'cotton', pct: 100 }]);
    expect(repeated?.raw).toBe('100% Cotton');

    const liningFirst = parseFabric('Lining: 100% Polyester. Shell: 100% Cotton', 'Trench Coat', 899000, 'INR');
    expect(liningFirst?.fibers).toEqual([{ name: 'cotton', pct: 100 }]);
    expect(liningFirst?.syntheticHeavy).toBe(false);
    expect(liningFirst?.note).toBeNull();

    const naturalBlend = parseFabric('60% Merino Wool, 25% Cupro, 15% Hemp', 'Tailored Blazer', 999000, 'INR');
    expect(naturalBlend?.fibers).toEqual([
      { name: 'merino wool', pct: 60 },
      { name: 'cupro', pct: 25 },
      { name: 'hemp', pct: 15 },
    ]);
    expect(naturalBlend?.syntheticHeavy).toBe(false);
  });

  it('isSafeImageUrl blocks SVG data URLs and oversized data URLs while allowing HTTPS and small PNG data URLs', () => {
    expect(isSafeImageUrl('data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIj48L3N2Zz4=')).toBe(false);
    expect(isSafeImageUrl('data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E')).toBe(false);
    expect(isSafeImageUrl(`data:image/png;base64,${'A'.repeat(550 * 1024)}`)).toBe(false);
    expect(isSafeImageUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeImageUrl('https://cdn.example/products/hero.jpg')).toBe(true);
    expect(isSafeImageUrl('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB')).toBe(true);
  });
});

describe('Wave 1 & 2: Classifier & Skincare Chemistry v2', () => {
  it.each([
    ['Blush Pink Linen Dress', 'clothes'],
    ['Hair Growth Serum 50 ml', 'haircare'],
    ['Ring Spun Cotton Tee', 'clothes'],
    ['Brass Key Chain', 'accessories'],
    ['Oud Wood Scented Candle', 'home'],
  ] as const)('classifies "%s" as %s', (title, expected) => {
    expect(categorizeProduct({ title }).category).toBe(expected);
  });

  it('does not assign routineStep hydrator to non-skincare garments like "Ocean Mist Linen Shirt"', () => {
    const res = categorizeProduct({ title: 'Ocean Mist Linen Shirt' });
    expect(res.category).toBe('clothes');
    expect(res.attributes.routineStep).toBeUndefined();
  });

  it('does not flag Titanium Dioxide in a wash-off cleanser as SPF', () => {
    const actives = detectActives(
      'Gentle Foaming Cleanser Ingredients: Aqua, Glycerin, Titanium Dioxide, Cocamidopropyl Betaine',
    );
    expect(actives).not.toContain('spf');
  });

  it('detects new actives (azelaic, bakuchiol, pha, tranexamic, copper_peptides)', () => {
    expect(detectActives('10% Azelaic Acid Suspension')).toContain('azelaic');
    expect(detectActives('1% Bakuchiol Phyto-Retinol Serum')).toContain('bakuchiol');
    expect(detectActives('PHA 3% Gluconolactone Toner')).toContain('pha');
    expect(detectActives('3% Tranexamic Acid Brightening Serum')).toContain('tranexamic');
    expect(detectActives('Multi-Peptide + Copper Peptides 1% (GHK-Cu)')).toContain('copper_peptides');
  });

  it('separates benzoyl_peroxide from retinoid across PM nights in buildRoutinePlan', () => {
    const retinol = makeItem({
      id: 'retinol-1',
      title: 'Retinol 0.3% Night Serum',
      category: 'skincare',
      detectedActives: ['retinoid'],
      attributes: { routineStep: 'treatment' },
    });
    const bpGel = makeItem({
      id: 'bp-gel-1',
      title: 'Benzoyl Peroxide 2.5% Spot Gel',
      category: 'skincare',
      detectedActives: ['benzoyl_peroxide'],
      attributes: { routineStep: 'treatment' },
    });
    const bpCleanser = makeItem({
      id: 'bp-wash-1',
      title: 'Benzoyl Peroxide 4% Acne Cleanser',
      category: 'skincare',
      detectedActives: ['benzoyl_peroxide'],
      attributes: { routineStep: 'cleanser' },
    });
    const vitC = makeItem({
      id: 'vitc-1',
      title: 'Vitamin C 15% L-Ascorbic Serum',
      category: 'skincare',
      detectedActives: ['vitamin_c'],
      attributes: { routineStep: 'treatment' },
    });

    // Without Vitamin C: BP gel goes to AM, never Night A with retinoid
    const planA = buildRoutinePlan([retinol, bpGel, bpCleanser]);
    expect(planA.pmNightA.map((i) => i.id)).toContain('retinol-1');
    expect(planA.pmNightA.map((i) => i.id)).not.toContain('bp-gel-1');
    expect(planA.pmNightA.map((i) => i.id)).not.toContain('bp-wash-1');
    expect(planA.am.map((i) => i.id)).toContain('bp-gel-1');

    // With Vitamin C occupying AM: BP gel goes to PM Night B, still never on Night A with retinoid
    const planB = buildRoutinePlan([retinol, bpGel, vitC]);
    expect(planB.pmNightA.map((i) => i.id)).toContain('retinol-1');
    expect(planB.pmNightA.map((i) => i.id)).not.toContain('bp-gel-1');
    expect(planB.pmNightB.map((i) => i.id)).toContain('bp-gel-1');
  });

  it('downgrades wash-off salicylic acid cleanser + retinol to info instead of high/caution', () => {
    const retinol = makeItem({
      id: 'retinol-serum',
      title: 'Retinol 0.3% Night Serum',
      category: 'skincare',
      detectedActives: ['retinoid'],
      attributes: { routineStep: 'treatment' },
    });
    const bhaWash = makeItem({
      id: 'bha-cleanser',
      title: 'Salicylic Acid 2% Face Cleanser',
      category: 'skincare',
      detectedActives: ['bha'],
      attributes: { routineStep: 'cleanser' },
    });

    const conflicts = analyzeSkincareBag([retinol, bhaWash]);
    const clash = conflicts.find((c) => c.id === 'conflict-retinoid-acid');
    expect(clash).toBeDefined();
    expect(clash!.severity).toBe('info');
  });
});

describe('Wave 1 & 2: Price Matching & Local Zero-Key Cross-Store Matcher', () => {
  it('verifyOfferMatch blocks javascript: URLs, prevents mini better_pack over fl oz, handles empty title tokens, and converts currencies', () => {
    const bottle = makeItem({
      id: 'serum-floz',
      title: 'Dewfield Niacinamide Serum 1.7 fl oz',
      brand: 'Dewfield',
      priceMinor: 2000,
      currency: 'USD',
      unitSize: { value: 1.7, unit: 'oz', packCount: 1 },
    });

    const jsOffer = verifyOfferMatch(bottle, {
      merchant: 'EvilShop',
      title: 'Dewfield Niacinamide Serum 1.7 fl oz',
      url: 'javascript:alert(1)',
      priceMinor: 1200,
      currency: 'USD',
      source: 'serper',
    });
    expect(jsOffer.url).toBe('');
    expect(jsOffer.matchStatus).toBe('unverified');
    expect(jsOffer.savingsMinor).toBeNull();

    // 10 ml mini is smaller than 1.7 fl oz (~50.3 ml), so even at lower unit price it must NEVER be better_pack
    const miniOffer = verifyOfferMatch(bottle, {
      merchant: 'MiniStore',
      title: 'Dewfield Niacinamide Serum 10 ml',
      url: 'https://ministore.example/p/10ml',
      priceMinor: 250,
      currency: 'USD',
      source: 'serper',
    });
    expect(miniOffer.matchStatus).toBe('different_size');
    expect(miniOffer.matchStatus).not.toBe('better_pack');
    expect(miniOffer.savingsMinor).toBeNull();

    // Also when item uses parsed fl oz -> ml directly
    const parsedFlOzItem = makeItem({
      title: 'Dewfield Niacinamide Serum 1.7 fl oz',
      brand: 'Dewfield',
      priceMinor: 2000,
      currency: 'USD',
      unitSize: parseUnitSize('Dewfield Niacinamide Serum 1.7 fl oz'),
    });
    const miniAgainstParsed = verifyOfferMatch(parsedFlOzItem, {
      merchant: 'MiniStore',
      title: 'Dewfield Niacinamide Serum 10 ml',
      url: 'https://ministore.example/p/10ml',
      priceMinor: 250,
      currency: 'USD',
      source: 'serper',
    });
    expect(miniAgainstParsed.matchStatus).toBe('different_size');

    // Empty title tokens after stripping brand/generic/size words -> overlap is 0 (possible_dupe, NOT exact_match)
    const emptyOfferTokens = verifyOfferMatch(bottle, {
      merchant: 'Shop',
      title: 'Dewfield 30 ml',
      url: 'https://shop.example/p/1',
      priceMinor: 1500,
      currency: 'USD',
      source: 'serper',
    });
    expect(emptyOfferTokens.matchStatus).toBe('possible_dupe');

    // Cross-currency comparison: ₹1,000 (~$11.83 USD) vs $10.00 USD offer (~₹845) -> exact_match with savings in USD
    const inrSerum = makeItem({
      title: 'Dewfield Niacinamide Serum 30 ml',
      brand: 'Dewfield',
      priceMinor: 100000,
      currency: 'INR',
      unitSize: { value: 30, unit: 'ml', packCount: 1 },
    });
    const usdOffer = verifyOfferMatch(inrSerum, {
      merchant: 'USBeauty',
      title: 'Dewfield Niacinamide Serum 30 ml',
      url: 'https://usbeauty.example/serum',
      priceMinor: 1000,
      currency: 'USD',
      source: 'observed',
    });
    expect(usdOffer.matchStatus).toBe('exact_match');
    expect(usdOffer.currency).toBe('USD');
    expect(usdOffer.savingsMinor).toBe(convertMinor(100000, 'INR', 'USD') - 1000);
    expect(usdOffer.savingsMinor).toBeGreaterThan(150);
  });

  it('buildSmartCompareLinks keeps raw GTIN out of Myntra slug and uses local UK/EU retailers', () => {
    const hoodie = makeItem({
      title: 'Heavyweight Boxy Hoodie',
      brand: 'Atelier',
      category: 'clothes',
      gtin: '8906128100184',
      unitSize: null,
    });
    const inLinks = buildSmartCompareLinks(hoodie, 'in');
    const myntra = inLinks.find((l) => l.label === 'Myntra');
    expect(myntra).toBeDefined();
    expect(myntra!.url).not.toContain('8906128100184');
    expect(myntra!.url).toContain('heavyweight-boxy-hoodie');

    const serum = makeItem({ title: 'Niacinamide Serum 30 ml', category: 'skincare' });
    expect(buildSmartCompareLinks(serum, 'gb').map((l) => l.label)).toContain('Boots');
    expect(buildSmartCompareLinks(hoodie, 'gb').map((l) => l.label)).toContain('ASOS');
    expect(buildSmartCompareLinks(serum, 'eu').map((l) => l.label)).toContain('Douglas');
    expect(buildSmartCompareLinks(hoodie, 'eu').map((l) => l.label)).toContain('Zalando');
  });

  it('findCrossStoreMatches detects identical GTIN or verified product across two stores with exact savings', () => {
    const storeA = makeItem({
      id: 'a-gtin',
      origin: 'https://www.nykaa.com',
      productUrl: 'https://www.nykaa.com/p/niacinamide',
      title: 'Dewfield Niacinamide 10% Serum 30 ml',
      brand: 'Dewfield',
      gtin: '8906128100184',
      priceMinor: 59900,
      currency: 'INR',
      unitSize: { value: 30, unit: 'ml', packCount: 1 },
    });
    const storeB = makeItem({
      id: 'b-gtin',
      origin: 'https://www.tirabeauty.com',
      productUrl: 'https://www.tirabeauty.com/p/niacinamide',
      title: 'Dewfield Niacinamide 10% Serum 30 ml',
      brand: 'Dewfield',
      gtin: '8906128100184',
      priceMinor: 49900,
      currency: 'INR',
      unitSize: { value: 30, unit: 'ml', packCount: 1 },
    });

    const matches = findCrossStoreMatches([storeA, storeB]);
    expect(matches['a-gtin']).toHaveLength(1);
    expect(matches['a-gtin']![0]).toMatchObject({
      source: 'in_bag',
      merchant: 'Tira',
      priceMinor: 49900,
      savingsMinor: 10000,
      matchStatus: 'exact_match',
    });
    expect(matches['b-gtin']).toBeUndefined();
  });

  it('matchObservedProductToBag matches a cheaper visited PDP from Store B against a bag item at Store A', () => {
    const bagItem = makeItem({
      id: 'bag-store-a',
      origin: 'https://www.nykaa.com',
      productUrl: 'https://www.nykaa.com/p/retinol-serum',
      title: 'Dewfield Retinol 0.3% Night Serum 30 ml',
      brand: 'Dewfield',
      gtin: null,
      priceMinor: 69900,
      currency: 'INR',
      unitSize: { value: 30, unit: 'ml', packCount: 1 },
    });

    const hits = matchObservedProductToBag(
      {
        origin: 'https://www.tirabeauty.com',
        productUrl: 'https://www.tirabeauty.com/products/retinol-serum',
        title: 'Dewfield Retinol 0.3% Night Serum 30 ml',
        brand: 'Dewfield',
        priceMinor: 54900,
        currency: 'INR',
        unitSize: { value: 30, unit: 'ml', packCount: 1 },
      },
      [bagItem],
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]!.itemId).toBe('bag-store-a');
    expect(hits[0]!.offer).toMatchObject({
      source: 'observed',
      merchant: 'Tira',
      priceMinor: 54900,
      savingsMinor: 15000,
      matchStatus: 'exact_match',
    });

    // Same-store visit must not match itself
    expect(
      matchObservedProductToBag(
        {
          origin: 'https://nykaa.com',
          productUrl: 'https://nykaa.com/p/retinol-serum',
          title: 'Dewfield Retinol 0.3% Night Serum 30 ml',
          brand: 'Dewfield',
          priceMinor: 54900,
          currency: 'INR',
        },
        [bagItem],
      ),
    ).toEqual([]);
  });
});

describe('Wave 1 & 2: Price History, Share-List Import, Insights & Returns', () => {
  it('recordPricePoint caps at 24 points keeping earliest, lowest, and latest; analyzePriceHistory detects ATL, target hit, and fake discount', () => {
    let history = recordPricePoint(undefined, 100000, 1000);
    // Insert an early all-time low at index 2, then 30 higher points
    history = recordPricePoint(history, 60000, 2000);
    for (let i = 1; i <= 30; i += 1) {
      history = recordPricePoint(history, 80000 + i * 500, 2000 + i * DAY);
    }
    expect(history).toHaveLength(24);
    expect(history[0]).toEqual({ at: 1000, priceMinor: 100000 });
    expect(history.some((p) => p.priceMinor === 60000)).toBe(true);
    expect(history[history.length - 1]!.priceMinor).toBe(80000 + 30 * 500);

    const atlItem = makeItem({
      priceMinor: 55000,
      mrpMinor: 99900,
      targetPriceMinor: 60000,
      priceHistory: [
        { at: 1000, priceMinor: 90000 },
        { at: 2000, priceMinor: 75000 },
        { at: 3000, priceMinor: 55000 },
      ],
    });
    const atl = analyzePriceHistory(atlItem);
    expect(atl.isAllTimeLow).toBe(true);
    expect(atl.hitTargetPrice).toBe(true);
    expect(atl.possibleFakeDiscount).toBe(false);
    expect(atl.dropFromPeakMinor).toBe(35000);

    // Pre-sale price spike before dropping back to original price with crossed-out MRP
    const fakeSaleItem = makeItem({
      priceMinor: 70000,
      mrpMinor: 100000,
      priceHistory: [
        { at: 1000, priceMinor: 70000 },
        { at: 2000, priceMinor: 95000 },
        { at: 3000, priceMinor: 70000 },
      ],
    });
    expect(analyzePriceHistory(fakeSaleItem).possibleFakeDiscount).toBe(true);
  });

  it('parseSharedList round-trips English & Hindi buildShareText, handles raw URLs, strips unsafe URLs, and deduplicates', () => {
    const items: CartItemRecord[] = [
      makeItem({
        id: 'sh-1',
        origin: 'https://www.nykaa.com',
        productUrl: 'https://www.nykaa.com/p/retinol?utm_source=ig&id=7',
        title: 'Retinol Night Serum',
        variantLabel: '30 ml',
        quantity: 2,
        priceMinor: 69900,
        currency: 'INR',
      }),
      makeItem({
        id: 'sh-2',
        origin: 'https://manual.onebag.local',
        productUrl: 'https://manual.onebag.local/item',
        title: 'Silk Scarf',
        variantLabel: null,
        quantity: 1,
        priceMinor: 120000,
        currency: 'INR',
      }),
    ];

    setLanguage('en');
    const enText = buildShareText(items, 'INR');
    const enParsed = parseSharedList(enText, 'INR');
    expect(enParsed).toHaveLength(2);
    expect(enParsed[0]).toMatchObject({
      title: 'Retinol Night Serum',
      variantLabel: '30 ml',
      quantity: 2,
      priceMinor: 69900,
      currency: 'INR',
      productUrl: 'https://www.nykaa.com/p/retinol?id=7',
    });
    expect(enParsed[1]).toMatchObject({
      title: 'Silk Scarf',
      quantity: 1,
      priceMinor: 120000,
      productUrl: null,
    });

    setLanguage('hi');
    const hiText = buildShareText(items, 'INR');
    expect(hiText).toContain('मेरा बैग:');
    const hiParsed = parseSharedList(hiText, 'INR');
    expect(hiParsed).toHaveLength(2);
    expect(hiParsed[0]).toMatchObject({
      title: 'Retinol Night Serum',
      variantLabel: '30 ml',
      quantity: 2,
      priceMinor: 69900,
      productUrl: 'https://www.nykaa.com/p/retinol?id=7',
    });
    expect(hiParsed[1]).toMatchObject({ title: 'Silk Scarf', priceMinor: 120000 });
    setLanguage('en');

    // Raw pasted URLs, javascript: stripping, and canonical deduplication
    const pasted = [
      'https://shop.example/products/linen-resort-shirt?utm_source=email&size=M',
      'https://shop.example/products/linen-resort-shirt?size=M&utm_campaign=spring',
      'javascript:alert(document.cookie)',
      'Safe Scarf javascript:alert(1) ₹500',
    ].join('\n');
    const parsedPasted = parseSharedList(pasted, 'INR');
    expect(parsedPasted).toHaveLength(2);
    expect(parsedPasted[0]).toMatchObject({
      title: 'Linen Resort Shirt',
      productUrl: 'https://shop.example/products/linen-resort-shirt?size=M',
    });
    expect(parsedPasted[1]).toMatchObject({
      title: 'Safe Scarf',
      productUrl: null,
      priceMinor: 50000,
    });
    expect(parsedPasted.every((p) => !p.productUrl || p.productUrl.startsWith('https://'))).toBe(true);
  });

  it('canonicalizeProductUrl strips Amazon tracking params & sorts deterministically, and isListingLikeUrl detects /en/products', () => {
    const rawA =
      'https://www.amazon.in/dp/B09XYZ1234/?sr=8-1&keywords=cotton+shirt&pd_rd_w=abc&pf_rd_p=123&qid=1700000000&th=1&psc=1';
    const rawB = 'https://www.amazon.in/dp/B09XYZ1234?psc=1&th=1&ref_=ast_sto_dp';
    expect(canonicalizeProductUrl(rawA)).toBe('https://www.amazon.in/dp/B09XYZ1234?psc=1&th=1');
    expect(canonicalizeProductUrl(rawA)).toBe(canonicalizeProductUrl(rawB));

    expect(isListingLikeUrl('https://shop.test/en/products')).toBe(true);
    expect(isListingLikeUrl('https://shop.test/en/products/linen-shirt')).toBe(false);
  });

  it('detectOverlaps groups color families (charcoal + black) and detectRecentPurchaseOverlaps flags recent similar buys within 45 days', () => {
    const now = 200 * DAY;
    const blackHoodie = makeItem({
      id: 'h-black',
      title: 'Heavyweight Black Hoodie',
      category: 'clothes',
      priceMinor: 300000,
      attributes: { color: 'black', itemType: 'hoodie' },
    });
    const charcoalHoodie = makeItem({
      id: 'h-charcoal',
      title: 'Oversized Charcoal Hoodie',
      category: 'clothes',
      priceMinor: 350000,
      attributes: { color: 'charcoal', itemType: 'hoodie' },
    });
    const overlaps = detectOverlaps([blackHoodie, charcoalHoodie], 'INR');
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]!.itemIds.sort()).toEqual(['h-black', 'h-charcoal']);

    const recentBought = makeItem({
      id: 'bought-recent',
      title: 'Washed Black Hoodie',
      category: 'clothes',
      status: 'purchased',
      boughtAt: now - 12 * DAY,
      attributes: { color: 'washed black', itemType: 'hoodie' },
    });
    const oldBought = makeItem({
      id: 'bought-old',
      title: 'Black Hoodie Old',
      category: 'clothes',
      status: 'purchased',
      boughtAt: now - 60 * DAY,
      attributes: { color: 'black', itemType: 'hoodie' },
    });

    const recentHits = detectRecentPurchaseOverlaps([charcoalHoodie], [recentBought, oldBought], 45, now);
    expect(recentHits).toHaveLength(1);
    expect(recentHits[0]).toMatchObject({
      bagItemId: 'h-charcoal',
      purchasedItemId: 'bought-recent',
      daysAgo: 12,
    });

    expect(detectRecentPurchaseOverlaps([charcoalHoodie], [oldBought], 45, now)).toEqual([]);
  });

  it('computeBudgetTrimPlan accounts for spentThisMonthMinor and sorts duplicates by full line total', () => {
    const cheapEachHighTotal = makeItem({
      id: 'dup-high-total',
      title: 'Black Cotton Hoodie A',
      category: 'clothes',
      priceMinor: 100000,
      quantity: 3, // line total = 300,000
      attributes: { color: 'black', itemType: 'hoodie' },
    });
    const priceyEachLowTotal = makeItem({
      id: 'dup-low-total',
      title: 'Black Cotton Hoodie B',
      category: 'clothes',
      priceMinor: 200000,
      quantity: 1, // line total = 200,000
      attributes: { color: 'black', itemType: 'hoodie' },
    });

    // Budget is 600,000, bag is 500,000, already spent this month is 250,000 -> over by 150,000
    const plan = computeBudgetTrimPlan([cheapEachHighTotal, priceyEachLowTotal], 600000, 'INR', 250000);
    expect(plan.overByMinor).toBe(150000);
    expect(plan.suggestions).toHaveLength(1);
    expect(plan.suggestions[0]).toMatchObject({
      kind: 'drop-duplicate',
      itemId: 'dup-high-total',
      savingsMinor: 300000,
    });
    expect(plan.projectedTotalMinor).toBe(200000);
  });

  it('getPriceChangeMinor does not mask a multi-variant price drop on Size M with a price rise on Size L', () => {
    const change = getPriceChangeMinor({
      priceMinor: 100000,
      variants: [
        { label: 'M', quantity: 1, priceMinor: 80000, addedPriceMinor: 100000 }, // -20,000 drop
        { label: 'L', quantity: 1, priceMinor: 150000, addedPriceMinor: 100000 }, // +50,000 rise
      ],
    });
    expect(change).toBe(-20000);
  });

  it('readReturnDays ignores refund processing timelines and recognizes "60 days to return" & "2 weeks return"', () => {
    expect(readReturnDays('Refund processed within 7 days')).toBeNull();
    expect(readReturnDays('Free returns within 30 days. Refund processed within 7 days.')).toBe(30);
    expect(readReturnDays('60 days to return unworn items')).toBe(60);
    expect(readReturnDays('2 weeks return policy on all orders')).toBe(14);
  });

  it('reportAddress redacts long cart tokens and describeBrowser detects Safari and iOS', () => {
    expect(reportAddress('https://shop.example/cart/c1-9a8b7c6d5e4f3a2b1c0d', 'bag')).toBe(
      'https://shop.example/cart/<token>',
    );
    expect(reportAddress('https://shop.example/cart/550e8400-e29b-41d4-a716-446655440000', 'bag')).toBe(
      'https://shop.example/cart/<token>',
    );
    expect(reportAddress('https://shop.example/products/heavyweight-cotton-hoodie', 'product')).toBe(
      'https://shop.example/products/heavyweight-cotton-hoodie',
    );

    const iosSafari =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
    const macSafari =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15';
    const ipadSafari =
      'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    expect(describeBrowser(iosSafari)).toBe('Safari 18 on iOS');
    expect(describeBrowser(macSafari)).toBe('Safari 17 on Mac');
    expect(describeBrowser(ipadSafari)).toBe('Safari 18 on iPadOS');
  });
});

describe('Wave 1 & 2: Backup Security, WebCrypto Encryption & Extension Storage (db.ts)', () => {
  const S = 'https://store.example';
  const cand = (over: Partial<ExtractedProductCandidate> = {}): ExtractedProductCandidate => ({
    origin: S,
    productUrl: `${S}/products/linen-shirt`,
    title: 'Linen Resort Shirt',
    variantLabel: 'M',
    priceMinor: 249900,
    currency: 'INR',
    quantity: 1,
    sku: 'LS-M',
    source: 'network',
    confidence: 0.95,
    ...over,
  });

  it('sanitizeImportedItem preserves tracking fields, reconciles single-variant quantity, and rejects unsafe SVG/malformed nested fields', () => {
    const clean = sanitizeImportedItem({
      id: 'imp-1',
      origin: S,
      productUrl: `${S}/products/linen-shirt`,
      title: 'Linen Resort Shirt',
      priceMinor: 249900,
      currency: 'INR',
      quantity: 3,
      variants: [{ label: 'M', quantity: 1, priceMinor: 249900 }],
      priceCheckedAt: 1700000123,
      priceSpots: ['0/price/0', '0/sellingPrice/0'],
      priceHistory: [
        { at: 1700000000, priceMinor: 299900 },
        { at: 1700000100, priceMinor: 249900 },
      ],
      targetPriceMinor: 200000,
      availability: 'in_stock',
      imageUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      fabric: { fibers: [{ name: '', pct: -5 }, { name: 123, pct: 'bad' }] },
      unitSize: { value: -10, unit: 'invalid', packCount: 0 },
      alternateOffers: [
        { merchant: 'Bad', url: 'javascript:alert(1)', matchStatus: 'exact_match', priceMinor: 100 },
        { merchant: 'BadStatus', url: 'https://ok.example/p', matchStatus: 'hacked', priceMinor: 100 },
        {
          merchant: 'GoodStore',
          title: 'Linen Resort Shirt',
          url: 'https://good.example/p',
          priceMinor: 210000,
          currency: 'INR',
          matchStatus: 'exact_match',
          savingsMinor: 39900,
          source: 'observed',
          fetchedAt: 1700000123,
        },
      ],
    })!;

    expect(clean.priceCheckedAt).toBe(1700000123);
    expect(clean.priceSpots).toEqual(['0/price/0', '0/sellingPrice/0']);
    expect(clean.priceHistory).toEqual([
      { at: 1700000000, priceMinor: 299900 },
      { at: 1700000100, priceMinor: 249900 },
    ]);
    expect(clean.targetPriceMinor).toBe(200000);
    expect(clean.availability).toBe('in_stock');
    expect(clean.quantity).toBe(3);
    expect(clean.variants).toEqual([
      { label: 'M', quantity: 3, priceMinor: 249900, sku: null, inStoreCart: false, addedPriceMinor: undefined },
    ]);
    expect(clean.imageUrl).toBeNull();
    expect(clean.fabric).toBeNull();
    expect(clean.unitSize).toBeNull();
    expect(clean.alternateOffers).toHaveLength(1);
    expect(clean.alternateOffers[0]!.merchant).toBe('GoodStore');
  });

  it('encryptBackupPayload / decryptBackupPayload / isEncryptedBackup round-trip and reject wrong passphrase or tampered ciphertext', async () => {
    const plaintext = JSON.stringify({ schemaVersion: 1, items: [{ title: 'Secret Hoodie' }] });
    const encrypted = await encryptBackupPayload(plaintext, 'correct horse battery staple');
    expect(isEncryptedBackup(encrypted)).toBe(true);
    expect(isEncryptedBackup(plaintext)).toBe(false);
    expect(encrypted).not.toContain('Secret Hoodie');

    const decrypted = await decryptBackupPayload(encrypted, 'correct horse battery staple');
    expect(decrypted).toBe(plaintext);

    await expect(decryptBackupPayload(encrypted, 'wrong passphrase')).rejects.toThrow(/wrong passphrase|corrupted/i);

    const parsed = JSON.parse(encrypted) as { ciphertext: string };
    const tamperedBytes = Buffer.from(parsed.ciphertext, 'base64');
    tamperedBytes[0] = tamperedBytes[0]! ^ 0xff;
    const tampered = JSON.stringify({ ...parsed, ciphertext: tamperedBytes.toString('base64') });
    await expect(decryptBackupPayload(tampered, 'correct horse battery staple')).rejects.toThrow(
      /wrong passphrase|corrupted/i,
    );
  });

  it('countMissingFromBag is strictly read-only and never mutates inStoreCart on detached/manual items', async () => {
    const { item } = await upsertCapturedProduct({
      candidate: cand({ source: 'manual' }),
      inStoreCart: false,
    });
    expect(item!.inStoreCart).toBe(false);
    const updatedBefore = item!.updatedAt;

    const missing = await countMissingFromBag(S, [
      cand(),
      cand({ productUrl: `${S}/products/trousers`, title: 'Pleated Trousers', sku: 'PT-M', quantity: 2 }),
    ]);
    expect(missing).toBe(2);

    const after = (await db.items.get(item!.id))!;
    expect(after.inStoreCart).toBe(false);
    expect(after.variants?.[0]?.inStoreCart).toBe(false);
    expect(after.updatedAt).toBe(updatedBefore);

    // Since inStoreCart stayed false, an empty store cart snapshot still keeps this item
    await reconcileStoreCartSnapshot(S, [], 0);
    expect((await db.items.get(item!.id))!.deletedAt).toBeNull();
  });

  it('setReturnBy bumps updatedAt both when setting and clearing a return deadline', async () => {
    const { item } = await upsertCapturedProduct({ candidate: cand(), inStoreCart: true });
    await setItemsStatus([item!.id], 'purchased');
    await db.items.update(item!.id, { updatedAt: 1000 });

    const deadline = Date.now() + 10 * DAY;
    await setReturnBy(item!.id, deadline);
    const afterSet = (await db.items.get(item!.id))!;
    expect(afterSet.returnBy).toBe(deadline);
    expect(afterSet.updatedAt).toBeGreaterThan(1000);

    await db.items.update(item!.id, { updatedAt: 2000 });
    await setReturnBy(item!.id, null);
    const afterClear = (await db.items.get(item!.id))!;
    expect(afterClear.returnBy).toBeNull();
    expect(afterClear.updatedAt).toBeGreaterThan(2000);
  });

  it('supports compact backups, passphrase-encrypted export/import, PASSPHRASE_REQUIRED, store flag merging, sample clearing, and detaching inStoreCart', async () => {
    const { item: dataImgItem } = await upsertCapturedProduct({
      candidate: cand({ imageUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB' }),
      logoDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
      inStoreCart: true,
    });
    await upsertCapturedProduct({
      candidate: cand({
        productUrl: `${S}/products/jacket`,
        title: 'Denim Jacket',
        sku: 'DJ-M',
        imageUrl: 'https://cdn.example/jacket.jpg',
      }),
      inStoreCart: true,
    });

    // Compact export strips data: images & logos, keeps https: images
    const compact = JSON.parse(await exportBackupJson({ compact: true })) as {
      items: CartItemRecord[];
      stores: Array<{ origin: string; logoDataUrl: string | null }>;
    };
    expect(compact.items.find((i) => i.id === dataImgItem!.id)!.imageUrl).toBeNull();
    expect(compact.items.find((i) => i.title === 'Denim Jacket')!.imageUrl).toBe('https://cdn.example/jacket.jpg');
    expect(compact.stores.find((s) => s.origin === S)!.logoDataUrl).toBeNull();

    // Encrypted export
    const encrypted = await exportBackupJson({ passphrase: 'my-secret-passphrase' });
    expect(isEncryptedBackup(encrypted)).toBe(true);

    // Prepare target device: has sample items AND local store flags that must NOT be clobbered
    await db.items.clear();
    await db.stores.clear();
    await loadSampleBag();
    expect((await db.items.toArray()).some((i) => i.isSample)).toBe(true);
    await db.stores.put({
      origin: S,
      displayName: 'Store',
      logoDataUrl: null,
      monogramColor: '#111111',
      platform: 'shopify',
      syncMode: 'live-api',
      cartUrl: `${S}/cart`,
      ignored: true,
      lastOrderKey: 'order-local-77',
      dismissed: ['g:local|m'],
      updatedAt: Date.now(),
    });

    // Missing passphrase throws structured PASSPHRASE_REQUIRED error
    let caughtErr: (Error & { code?: string }) | null = null;
    try {
      await importBackupJson(encrypted);
    } catch (err) {
      caughtErr = err as Error & { code?: string };
    }
    expect(caughtErr).not.toBeNull();
    expect(caughtErr!.code).toBe('PASSPHRASE_REQUIRED');

    // Correct passphrase imports cleanly, clears samples, detaches inStoreCart, and merges store flags
    const res = await importBackupJson(encrypted, 'my-secret-passphrase');
    expect(res).toEqual({ imported: 2, skipped: 0 });

    const allItems = await db.items.toArray();
    expect(allItems.some((i) => i.isSample)).toBe(false);
    expect(allItems).toHaveLength(2);
    expect(allItems.every((i) => i.inStoreCart === false)).toBe(true);
    expect(allItems.every((i) => (i.variants ?? []).every((v) => v.inStoreCart === false))).toBe(true);

    // Local store flags preserved/merged rather than overwritten
    const mergedStore = (await db.stores.get(S))!;
    expect(mergedStore.ignored).toBe(true);
    expect(mergedStore.lastOrderKey).toBe('order-local-77');
    expect(mergedStore.dismissed).toContain('g:local|m');

    // Empty store cart on the new device must NOT wipe imported items
    await reconcileStoreCartSnapshot(S, [], 0);
    expect((await db.items.toArray()).filter((i) => !i.deletedAt)).toHaveLength(2);
    const afterReconcileStore = (await db.stores.get(S))!;
    expect(afterReconcileStore.ignored).toBe(true);
    expect(afterReconcileStore.lastOrderKey).toBe('order-local-77');
  });

  it('supports setTargetPrice, attachObservedOffers, bulkAddItems, moveAllSavedToBag, markStorePurchased + Undo, and multi-item notePriceSeen', async () => {
    // 1. bulkAddItems clears samples and returns records for Undo
    await loadSampleBag();
    const added = await bulkAddItems(
      [
        cand({ title: 'Relaxed Linen Shirt', productUrl: `${S}/products/shirt-a`, priceMinor: 200000 }),
        cand({ title: 'Wide Leg Trousers', productUrl: `${S}/products/trousers-b`, priceMinor: 300000 }),
        cand({ title: '   ', productUrl: `${S}/products/blank` }), // skipped
      ],
      'saved',
    );
    expect(added).toHaveLength(2);
    expect((await db.items.toArray()).some((i) => i.isSample)).toBe(false);
    expect(added.every((i) => i.status === 'saved' && i.inStoreCart === false)).toBe(true);

    // 2. setTargetPrice sets and clears cleanly
    await setTargetPrice(added[0]!.id, 150000);
    expect((await db.items.get(added[0]!.id))!.targetPriceMinor).toBe(150000);
    await setTargetPrice(added[0]!.id, undefined);
    expect((await db.items.get(added[0]!.id))!.targetPriceMinor).toBeUndefined();

    // 3. attachObservedOffers merges observed offers without clobbering manual/serpapi offers
    const existingManualOffer: AlternateOffer = {
      merchant: 'Tira',
      title: 'Relaxed Linen Shirt',
      url: 'https://www.tirabeauty.com/p/shirt',
      priceMinor: 185000,
      currency: 'INR',
      matchStatus: 'exact_match',
      unitPriceMinor: null,
      savingsMinor: 15000,
      source: 'manual',
      fetchedAt: Date.now(),
    };
    await db.items.update(added[0]!.id, { alternateOffers: [existingManualOffer] });

    const observedSameStore: AlternateOffer = {
      ...existingManualOffer,
      priceMinor: 170000,
      savingsMinor: 30000,
      source: 'observed',
    };
    const observedOtherStore: AlternateOffer = {
      merchant: 'Nykaa',
      title: 'Relaxed Linen Shirt',
      url: 'https://www.nykaa.com/p/shirt',
      priceMinor: 160000,
      currency: 'INR',
      matchStatus: 'exact_match',
      unitPriceMinor: null,
      savingsMinor: 40000,
      source: 'observed',
      fetchedAt: Date.now(),
    };
    const updatedCount = await attachObservedOffers([
      { itemId: added[0]!.id, offer: observedSameStore },
      { itemId: added[0]!.id, offer: observedOtherStore },
      { itemId: added[0]!.id, offer: { ...observedOtherStore, url: 'javascript:alert(1)' } },
    ]);
    expect(updatedCount).toBe(1);
    const withOffers = (await db.items.get(added[0]!.id))!;
    expect(withOffers.alternateOffers).toHaveLength(2);
    expect(withOffers.alternateOffers[0]!.merchant).toBe('Nykaa');
    expect(withOffers.alternateOffers.find((o) => o.merchant === 'Tira')!.source).toBe('manual');

    // 4. moveAllSavedToBag moves all saved items to in_bag and supports Undo
    const savedSnaps = await moveAllSavedToBag();
    expect(savedSnaps).toHaveLength(2);
    expect((await db.items.where('status').equals('in_bag').count())).toBe(2);
    await restoreItemRecords(savedSnaps);
    expect((await db.items.where('status').equals('saved').count())).toBe(2);

    // 5. Multi-item notePriceSeen updates BOTH an in_bag item and a saved item for the same product
    await moveAllSavedToBag();
    const { id: inBagId } = added[0]!;
    const savedClone: CartItemRecord = {
      ...(await db.items.get(inBagId))!,
      id: 'saved-duplicate-same-product',
      status: 'saved',
    };
    await db.items.put(savedClone);

    const drop = await notePriceSeen(S, {
      origin: S,
      productUrl: `${S}/products/shirt-a`,
      title: 'Relaxed Linen Shirt',
      priceMinor: 165000,
      currency: 'INR',
      availability: 'in_stock',
      source: 'json-ld',
      confidence: 0.9,
    });
    expect(drop).toMatchObject({ title: 'Relaxed Linen Shirt', dropMinor: 35000, currency: 'INR' });
    const bagAfter = (await db.items.get(inBagId))!;
    const savedAfter = (await db.items.get('saved-duplicate-same-product'))!;
    expect(bagAfter.priceMinor).toBe(165000);
    expect(bagAfter.availability).toBe('in_stock');
    expect(bagAfter.priceHistory?.some((p) => p.priceMinor === 165000)).toBe(true);
    expect(savedAfter.priceMinor).toBe(165000);
    expect(savedAfter.availability).toBe('in_stock');

    // 6. markStorePurchased sets returnBy when returnDays given, leaves saved untouched, and Undo restores
    const prevPurchased = await markStorePurchased(S, { returnDays: 14 });
    expect(prevPurchased).toHaveLength(2);
    const boughtA = (await db.items.get(inBagId))!;
    expect(boughtA.status).toBe('purchased');
    expect(boughtA.returnBy).toBeGreaterThan(Date.now());
    expect((await db.items.get('saved-duplicate-same-product'))!.status).toBe('saved');

    await restoreItemRecords(prevPurchased);
    expect((await db.items.get(inBagId))!.status).toBe('in_bag');
    expect((await db.items.get(inBagId))!.returnBy).toBeUndefined();
  });

  it('priceWatch: checkSingleItemPrice detects targetReached & backInStock, retries offline without stamping priceCheckedAt, and protects priceSpots on soft 200', async () => {
    const { item } = await upsertCapturedProduct({
      candidate: cand({ priceMinor: 200000, availability: 'out_of_stock' }),
      inStoreCart: true,
    });
    await setTargetPrice(item!.id, 160000);

    const originalFetch = globalThis.fetch;
    try {
      // Offline network error must NOT stamp priceCheckedAt
      globalThis.fetch = (async () => {
        throw new Error('offline');
      }) as typeof fetch;
      const offline = await checkSingleItemPrice(item!.id);
      expect(offline.ok).toBe(false);
      expect((await db.items.get(item!.id))!.priceCheckedAt).toBeUndefined();

      // Successful check triggers price drop + targetReached + backInStock
      const ldHtml = `<script type="application/ld+json">${JSON.stringify({
        '@type': 'Product',
        name: 'Linen Resort Shirt',
        offers: { price: '1500', priceCurrency: 'INR', availability: 'https://schema.org/InStock' },
      })}</script>`;
      globalThis.fetch = (async () =>
        new Response(ldHtml, { headers: { 'content-type': 'text/html' } })) as typeof fetch;
      const alert = await checkOne((await db.items.get(item!.id))!);
      expect(alert).toMatchObject({
        itemId: item!.id,
        dropMinor: 50000,
        targetReached: true,
        backInStock: true,
      });
      expect((await db.items.get(item!.id))!.priceCheckedAt).toBeGreaterThan(0);

      // Soft 200 bot challenge page must NOT wipe existing learned priceSpots
      await db.items.update(item!.id, { priceSpots: ['0/price/0'] });
      globalThis.fetch = (async () =>
        new Response('<html><body>Please verify you are human</body></html>', {
          headers: { 'content-type': 'text/html' },
        })) as typeof fetch;
      await checkSingleItemPrice(item!.id);
      expect((await db.items.get(item!.id))!.priceSpots).toEqual(['0/price/0']);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('Wave 1 & 2: Hindi i18n Integrity', () => {
  it('exports HINDI from @onebag/core with zero empty values and matching placeholders & plural slots', () => {
    const entries = Object.entries(HINDI);
    expect(entries.length).toBeGreaterThan(300);

    const placeholdersPerSlot = (s: string) =>
      s.split('|').map((slot) => Array.from(slot.matchAll(/\{\w+\}/g), (m) => m[0]).sort().join(','));

    for (const [en, hi] of entries) {
      expect(typeof hi, `value for "${en}" should be string`).toBe('string');
      expect(hi.trim().length, `empty Hindi translation for "${en}"`).toBeGreaterThan(0);
      expect(hi.split('|').length, `plural slot count mismatch for "${en}"`).toBe(en.split('|').length);
      expect(placeholdersPerSlot(hi), `placeholder mismatch for "${en}"`).toEqual(placeholdersPerSlot(en));
    }
  });
});
