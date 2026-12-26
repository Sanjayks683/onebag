import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONTENT_STRINGS,
  DEFAULT_FX_RATES_PER_USD,
  FRENCH,
  HINDI,
  SPANISH,
  STORE_QUIRKS,
  SUPPORTED_LANGUAGES,
  buildCsvExport,
  convertMinor,
  createSampleData,
  dateLocale,
  extractFreeShippingHint,
  extractFromDom,
  fetchOpenFxRates,
  findAddToCartElement,
  findCartUrl,
  getActiveFxRates,
  getStoreQuirk,
  isAddToCartButton,
  isUsingLiveFxRates,
  querySelectorAllDeep,
  resolveContentLanguage,
  resolveLanguage,
  sanitizeCsvCell,
  sanitizeImportedStore,
  setContentLanguage,
  setLanguage,
  setRuntimeFxRates,
  t,
  tContent,
  validateFxRates,
  type CartItemRecord,
  type FxRatesCache,
  type StoreRecord,
} from '@onebag/core';
import {
  clearRuntimeCartCache,
  db,
  getSettings,
  importBackupJson,
  saveSettings,
  setStoreMeta,
} from '../../apps/extension/src/db.ts';
import { refreshLiveFxRates } from '../../apps/extension/src/priceWatch.ts';

const HOUR = 60 * 60 * 1000;
const originalFetch = globalThis.fetch;

const sampleItem = (id: string): CartItemRecord => createSampleData().items.find((i) => i.id === id)!;

function makeItem(over: Partial<CartItemRecord> = {}): CartItemRecord {
  const base = sampleItem('sample-niacinamide-1');
  return {
    ...base,
    id: over.id ?? `item-${Math.random().toString(36).slice(2, 8)}`,
    isSample: undefined,
    alternateOffers: [],
    priceHistory: undefined,
    targetPriceMinor: undefined,
    availability: undefined,
    deletedAt: null,
    ...over,
  };
}

function makeStore(origin: string, over: Partial<StoreRecord> = {}): StoreRecord {
  return {
    origin,
    displayName: 'Test Store',
    logoDataUrl: null,
    monogramColor: '#2B5B84',
    platform: 'custom',
    syncMode: 'capture-only',
    cartUrl: `${origin}/cart`,
    updatedAt: 1_750_000_000_000,
    ...over,
  };
}

beforeEach(async () => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  document.title = '';
  globalThis.fetch = originalFetch;
  setLanguage('en');
  setContentLanguage('en');
  setRuntimeFxRates(null);
  clearRuntimeCartCache();
  await Promise.all([db.items.clear(), db.stores.clear(), db.settings.clear()]);
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  setLanguage('en');
  setContentLanguage('en');
  setRuntimeFxRates(null);
  vi.restoreAllMocks();
});

describe('Stage 2 · 1. Opt-In Cached Live FX Rates (fxRates.ts + convertMinor)', () => {
  it('validateFxRates accepts valid USD-based maps, normalizes codes, and enforces USD: 1', () => {
    const valid = validateFxRates({
      usd: 1.25,
      ' inr ': 86.4,
      eur: 0.91,
      GBP: 0.78,
      JPY: 155,
      INVALID_KEY: 12,
      US: 1,
    });

    expect(valid).toEqual({
      USD: 1,
      INR: 86.4,
      EUR: 0.91,
      GBP: 0.78,
      JPY: 155,
    });

    // Frankfurter omits USD from its `rates` payload; validateFxRates still enforces USD: 1
    const withoutUsd = validateFxRates({ INR: 85.2, EUR: 0.93, GBP: 0.79 });
    expect(withoutUsd).toEqual({ USD: 1, INR: 85.2, EUR: 0.93, GBP: 0.79 });
  });

  it('validateFxRates rejects missing core currencies, non-objects, and NaN/Infinity/negative/out-of-range values', () => {
    expect(validateFxRates(null)).toBeNull();
    expect(validateFxRates(undefined)).toBeNull();
    expect(validateFxRates([])).toBeNull();
    expect(validateFxRates({})).toBeNull();
    expect(validateFxRates('USD')).toBeNull();

    // Missing any required core currency (INR / EUR / GBP)
    expect(validateFxRates({ USD: 1, EUR: 0.92, GBP: 0.79 })).toBeNull();
    expect(validateFxRates({ USD: 1, INR: 84.5, GBP: 0.79 })).toBeNull();
    expect(validateFxRates({ USD: 1, INR: 84.5, EUR: 0.92 })).toBeNull();

    // Invalid core or USD values reject the whole map
    expect(validateFxRates({ USD: Number.NaN, INR: 84.5, EUR: 0.92, GBP: 0.79 })).toBeNull();
    expect(validateFxRates({ USD: -1, INR: 84.5, EUR: 0.92, GBP: 0.79 })).toBeNull();
    expect(validateFxRates({ USD: 1, INR: Number.NaN, EUR: 0.92, GBP: 0.79 })).toBeNull();
    expect(validateFxRates({ USD: 1, INR: Number.POSITIVE_INFINITY, EUR: 0.92, GBP: 0.79 })).toBeNull();
    expect(validateFxRates({ USD: 1, INR: -84.5, EUR: 0.92, GBP: 0.79 })).toBeNull();
    expect(validateFxRates({ USD: 1, INR: 0, EUR: 0.92, GBP: 0.79 })).toBeNull();
    expect(validateFxRates({ USD: 1, INR: 0.0001, EUR: 0.92, GBP: 0.79 })).toBeNull();
    expect(validateFxRates({ USD: 1, INR: 1_000_000, EUR: 0.92, GBP: 0.79 })).toBeNull();

    // Invalid non-core entries are stripped cleanly while valid core entries survive
    const stripped = validateFxRates({
      USD: 1,
      INR: 85,
      EUR: 0.91,
      GBP: 0.78,
      CAD: Number.NaN,
      AUD: Number.POSITIVE_INFINITY,
      AED: -3.67,
      JPY: 2_000_000,
      KWD: 0.00005,
      SGD: 1.34,
    });
    expect(stripped).toEqual({
      USD: 1,
      INR: 85,
      EUR: 0.91,
      GBP: 0.78,
      SGD: 1.34,
    });
  });

  it('setRuntimeFxRates overrides convertMinor with live rates and reverts cleanly to DEFAULT_FX_RATES_PER_USD on null', () => {
    expect(isUsingLiveFxRates()).toBe(false);
    expect(getActiveFxRates()).toBe(DEFAULT_FX_RATES_PER_USD);
    // Offline baseline: $10.00 (1000 minor) -> ₹845.00 (84500 minor) at 84.5
    expect(convertMinor(1000, 'USD', 'INR')).toBe(84500);

    setRuntimeFxRates({ USD: 1, INR: 90, EUR: 0.9, GBP: 0.8 });
    expect(isUsingLiveFxRates()).toBe(true);
    expect(getActiveFxRates().INR).toBe(90);
    // Offline-only currencies remain available underneath live overrides
    expect(getActiveFxRates().AED).toBe(DEFAULT_FX_RATES_PER_USD.AED);
    expect(convertMinor(1000, 'USD', 'INR')).toBe(90000);
    expect(convertMinor(1000, 'USD', 'EUR')).toBe(900);

    // Invalid runtime payload resets safely to offline defaults
    setRuntimeFxRates({ INR: -5 });
    expect(isUsingLiveFxRates()).toBe(false);
    expect(getActiveFxRates()).toBe(DEFAULT_FX_RATES_PER_USD);
    expect(convertMinor(1000, 'USD', 'INR')).toBe(84500);

    // Explicit setRuntimeFxRates(null) reverts immediately
    setRuntimeFxRates({ USD: 1, INR: 92, EUR: 0.95, GBP: 0.81 });
    expect(convertMinor(1000, 'USD', 'INR')).toBe(92000);
    setRuntimeFxRates(null);
    expect(isUsingLiveFxRates()).toBe(false);
    expect(getActiveFxRates()).toBe(DEFAULT_FX_RATES_PER_USD);
    expect(convertMinor(1000, 'USD', 'INR')).toBe(84500);
  });

  it('fetchOpenFxRates parses open.er-api.com primary, falls back to frankfurter.dev, and returns null without throwing on failures', async () => {
    // 1. Primary provider succeeds
    const primaryFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain('open.er-api.com');
      expect(init?.credentials).toBe('omit');
      expect(init?.cache).toBe('no-store');
      return new Response(
        JSON.stringify({
          base_code: 'USD',
          rates: { USD: 1, INR: 86.25, EUR: 0.91, GBP: 0.78, JPY: 152 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const primaryRes = await fetchOpenFxRates(primaryFetch);
    expect(primaryRes).not.toBeNull();
    expect(primaryRes!.base).toBe('USD');
    expect(primaryRes!.source).toBe('open.er-api.com');
    expect(primaryRes!.rates.INR).toBe(86.25);
    expect(primaryRes!.rates.USD).toBe(1);
    expect(primaryRes!.updatedAt).toBeGreaterThan(0);
    expect(primaryFetch).toHaveBeenCalledTimes(1);

    // 2. Primary fails (HTTP 503) -> clean fallback to frankfurter.dev
    const fallbackFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('open.er-api.com')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      expect(url).toContain('api.frankfurter.dev');
      return new Response(
        JSON.stringify({
          base: 'USD',
          rates: { INR: 85.75, EUR: 0.93, GBP: 0.77 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const fallbackRes = await fetchOpenFxRates(fallbackFetch);
    expect(fallbackRes).not.toBeNull();
    expect(fallbackRes!.source).toBe('frankfurter.dev');
    expect(fallbackRes!.rates).toEqual({ USD: 1, INR: 85.75, EUR: 0.93, GBP: 0.77 });
    expect(fallbackFetch).toHaveBeenCalledTimes(2);

    // 3. Primary throws & fallback returns wrong base / malformed JSON -> null (never throws)
    const bothThrowFetch = vi.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    await expect(fetchOpenFxRates(bothThrowFetch)).resolves.toBeNull();
    expect(bothThrowFetch).toHaveBeenCalledTimes(2);

    const malformedJsonFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('open.er-api.com')) {
        return new Response('{not-valid-json', { status: 200 });
      }
      return new Response(JSON.stringify({ base: 'EUR', rates: { INR: 90, EUR: 1, GBP: 0.85 } }), {
        status: 200,
      });
    }) as unknown as typeof fetch;
    await expect(fetchOpenFxRates(malformedJsonFetch)).resolves.toBeNull();
    expect(malformedJsonFetch).toHaveBeenCalledTimes(2);
  });
});

describe('Stage 2 · 2. Free-Shipping Threshold Extractor (freeShipping.ts)', () => {
  it('extracts qualified free-shipping messages in EN, ES, and FR', () => {
    expect(extractFreeShippingHint("You've unlocked free shipping!", 'USD')).toEqual({
      currency: 'USD',
      qualified: true,
    });
    expect(extractFreeShippingHint('Your order qualifies for free standard delivery.', 'GBP')).toEqual({
      currency: 'GBP',
      qualified: true,
    });
    expect(extractFreeShippingHint('Livraison gratuite débloquée', 'EUR')).toEqual({
      currency: 'EUR',
      qualified: true,
    });
    expect(extractFreeShippingHint('Vous bénéficiez de la livraison gratuite', 'EUR')).toEqual({
      currency: 'EUR',
      qualified: true,
    });
    expect(extractFreeShippingHint('Envío gratis desbloqueado', 'EUR')).toEqual({
      currency: 'EUR',
      qualified: true,
    });
    expect(extractFreeShippingHint('Tu pedido tiene envío gratis', 'EUR')).toEqual({
      currency: 'EUR',
      qualified: true,
    });
  });

  it('extracts remaining-amount prompts across currencies and languages', () => {
    expect(extractFreeShippingHint('Add ₹350 more for free shipping', 'INR')).toEqual({
      currency: 'INR',
      remainingMinor: 35000,
    });
    expect(extractFreeShippingHint('Spend $15.00 more to unlock free delivery', 'USD')).toEqual({
      currency: 'USD',
      remainingMinor: 1500,
    });
    expect(extractFreeShippingHint('Only £12 more for free standard delivery', 'GBP')).toEqual({
      currency: 'GBP',
      remainingMinor: 1200,
    });
    expect(extractFreeShippingHint('Free shipping is just $12 away!', 'USD')).toEqual({
      currency: 'USD',
      remainingMinor: 1200,
    });
    expect(extractFreeShippingHint('Ajoutez 18 € pour la livraison gratuite', 'EUR')).toEqual({
      currency: 'EUR',
      remainingMinor: 1800,
    });
    expect(extractFreeShippingHint('Añade 22 € más para envío gratis', 'EUR')).toEqual({
      currency: 'EUR',
      remainingMinor: 2200,
    });
    // Combined remaining + threshold statement in one banner
    expect(
      extractFreeShippingHint('Add ₹350 more for free shipping on orders over ₹999', 'INR'),
    ).toEqual({
      currency: 'INR',
      remainingMinor: 35000,
      thresholdMinor: 99900,
    });
  });

  it('extracts threshold statements in EN, ES, and FR', () => {
    expect(extractFreeShippingHint('Free shipping on orders over ₹999', 'INR')).toEqual({
      currency: 'INR',
      thresholdMinor: 99900,
    });
    expect(extractFreeShippingHint('Free standard shipping above $50', 'USD')).toEqual({
      currency: 'USD',
      thresholdMinor: 5000,
    });
    expect(extractFreeShippingHint('Envío gratis en pedidos superiores a 50 €', 'EUR')).toEqual({
      currency: 'EUR',
      thresholdMinor: 5000,
    });
    expect(extractFreeShippingHint('Livraison gratuite dès 60 €', 'EUR')).toEqual({
      currency: 'EUR',
      thresholdMinor: 6000,
    });
    expect(extractFreeShippingHint('Free delivery ₹1,499+', 'INR')).toEqual({
      currency: 'INR',
      thresholdMinor: 149900,
    });
    expect(extractFreeShippingHint('Orders over $75 qualify for free shipping', 'USD')).toEqual({
      currency: 'USD',
      thresholdMinor: 7500,
    });
  });

  it('guards against negations, zero/negative/absurd values, and unrelated text', () => {
    // Negations
    expect(extractFreeShippingHint('No free shipping available on sale items', 'USD')).toBeNull();
    expect(extractFreeShippingHint("Your order doesn't qualify for free shipping", 'USD')).toBeNull();
    expect(extractFreeShippingHint('Not free shipping applied yet', 'USD')).toBeNull();
    expect(extractFreeShippingHint('Almost free shipping unlocked', 'USD')).toBeNull();
    expect(extractFreeShippingHint('No longer free shipping applied', 'USD')).toBeNull();
    expect(extractFreeShippingHint('Vous ne bénéficiez pas de la livraison gratuite', 'EUR')).toBeNull();
    expect(extractFreeShippingHint('No calificas para envío gratis', 'EUR')).toBeNull();

    // Zero, negative, absurdly high, or sub-minimum thresholds
    expect(extractFreeShippingHint('Free shipping on orders over $0', 'USD')).toBeNull();
    expect(extractFreeShippingHint('Add ₹0 more for free shipping', 'INR')).toBeNull();
    expect(extractFreeShippingHint('Free shipping on orders over -$50', 'USD')).toBeNull();
    expect(extractFreeShippingHint('Add -₹350 more for free shipping', 'INR')).toBeNull();
    expect(extractFreeShippingHint('Free shipping on orders over −$25', 'USD')).toBeNull();
    expect(extractFreeShippingHint('Free shipping on orders over $999,999', 'USD')).toBeNull();
    expect(extractFreeShippingHint('Free shipping on orders over $0.10', 'USD')).toBeNull();

    // Unrelated or empty text
    expect(extractFreeShippingHint('', 'INR')).toBeNull();
    expect(extractFreeShippingHint('   ', 'INR')).toBeNull();
    expect(extractFreeShippingHint('100% Cotton Relaxed Shirt ₹1,299', 'INR')).toBeNull();
    expect(extractFreeShippingHint('Standard delivery takes 3-5 business days', 'USD')).toBeNull();
  });
});

describe('Stage 2 · 3. Declarative Store Quirks (storeQuirks.ts)', () => {
  it('resolves quirks for Indian and global stores with valid cartPath and returnDays', () => {
    const cases: Array<{ url: string; displayName: string; cartPath: string; returnDays: number }> = [
      { url: 'https://www.myntra.com', displayName: 'Myntra', cartPath: '/checkout/cart', returnDays: 14 },
      { url: 'https://www.nykaa.com', displayName: 'Nykaa', cartPath: '/checkout', returnDays: 15 },
      { url: 'https://www.nykaafashion.com/p/123', displayName: 'Nykaa', cartPath: '/checkout', returnDays: 15 },
      { url: 'https://www.zara.com', displayName: 'Zara', cartPath: '/shop/cart', returnDays: 30 },
      { url: 'https://www.sephora.com', displayName: 'Sephora', cartPath: '/basket', returnDays: 30 },
      { url: 'https://www.sephora.fr', displayName: 'Sephora', cartPath: '/basket', returnDays: 30 },
      { url: 'https://www.decathlon.in', displayName: 'Decathlon', cartPath: '/checkout/cart', returnDays: 30 },
      { url: 'https://www.asos.com', displayName: 'ASOS', cartPath: '/bag', returnDays: 28 },
    ];

    for (const c of cases) {
      const quirk = getStoreQuirk(c.url);
      expect(quirk, `expected quirk for ${c.url}`).not.toBeNull();
      expect(quirk!.displayName).toBe(c.displayName);
      expect(quirk!.cartPath).toBe(c.cartPath);
      expect(quirk!.returnDays).toBe(c.returnDays);
    }

    // Bare hostnames also resolve cleanly
    expect(getStoreQuirk('myntra.com')?.displayName).toBe('Myntra');
    expect(getStoreQuirk('shop.lululemon.com')?.cartPath).toBe('/shop/mybag');

    // Sanity check across all declared STORE_QUIRKS entries
    expect(STORE_QUIRKS.length).toBeGreaterThanOrEqual(20);
    for (const quirk of STORE_QUIRKS) {
      expect(quirk.displayName.trim().length).toBeGreaterThan(0);
      expect(quirk.cartPath).toMatch(/^\//);
      expect(quirk.returnDays).toBeGreaterThan(0);
    }
  });

  it('returns null for unknown, spoofed, or empty domains', () => {
    expect(getStoreQuirk('https://unknown-boutique.example')).toBeNull();
    expect(getStoreQuirk('https://notmyntra.com')).toBeNull();
    expect(getStoreQuirk('https://myntra.com.evil.example')).toBeNull();
    expect(getStoreQuirk('https://fake-sephora.com')).toBeNull();
    expect(getStoreQuirk('')).toBeNull();
    expect(getStoreQuirk('   ')).toBeNull();
  });
});

describe('Stage 2 · 4. Shadow-DOM Piercing (querySelectorAllDeep, extractFromDom, findCartUrl)', () => {
  it('querySelectorAllDeep pierces nested open shadow trees, skips #onebag-toast-host, enforces maxShadowRoots, and never throws on invalid selectors', () => {
    const lightBtn = document.createElement('button');
    lightBtn.className = 'probe';
    lightBtn.textContent = 'Light Button';
    document.body.appendChild(lightBtn);

    // Open shadow host with a nested shadow root inside it
    const outerHost = document.createElement('div');
    const outerShadow = outerHost.attachShadow({ mode: 'open' });
    const outerBtn = document.createElement('button');
    outerBtn.className = 'probe';
    outerBtn.textContent = 'Outer Shadow Button';
    outerShadow.appendChild(outerBtn);

    const innerHost = document.createElement('div');
    const innerShadow = innerHost.attachShadow({ mode: 'open' });
    const innerBtn = document.createElement('button');
    innerBtn.className = 'probe';
    innerBtn.textContent = 'Inner Shadow Button';
    innerShadow.appendChild(innerBtn);
    outerShadow.appendChild(innerHost);
    document.body.appendChild(outerHost);

    // OneBag's own toast host MUST be skipped completely
    const toastHost = document.createElement('div');
    toastHost.id = 'onebag-toast-host';
    const toastShadow = toastHost.attachShadow({ mode: 'open' });
    const toastBtn = document.createElement('button');
    toastBtn.className = 'probe';
    toastBtn.textContent = 'Toast Undo Button';
    toastShadow.appendChild(toastBtn);
    document.body.appendChild(toastHost);

    const found = querySelectorAllDeep(document, 'button.probe');
    expect(found.map((el) => el.textContent)).toEqual([
      'Light Button',
      'Outer Shadow Button',
      'Inner Shadow Button',
    ]);

    // Enforce maxShadowRoots budget (0 = light DOM only, 1 = light + first shadow root)
    expect(querySelectorAllDeep(document, 'button.probe', 0).map((el) => el.textContent)).toEqual([
      'Light Button',
    ]);
    expect(querySelectorAllDeep(document, 'button.probe', 1).map((el) => el.textContent)).toEqual([
      'Light Button',
      'Outer Shadow Button',
    ]);

    // Many shadow roots bounded cleanly
    for (let i = 0; i < 6; i += 1) {
      const host = document.createElement('section');
      const sr = host.attachShadow({ mode: 'open' });
      const span = document.createElement('span');
      span.className = 'bounded';
      span.textContent = `item-${i}`;
      sr.appendChild(span);
      document.body.appendChild(host);
    }
    // 2 shadow roots already exist above (outer + inner), so maxShadowRoots=4 visits 2 of the 6 new hosts
    expect(querySelectorAllDeep(document, 'span.bounded', 4)).toHaveLength(2);

    // Invalid CSS selectors return [] without throwing
    expect(() => querySelectorAllDeep(document, 'div[unclosed')).not.toThrow();
    expect(querySelectorAllDeep(document, 'div[unclosed')).toEqual([]);
    expect(querySelectorAllDeep(document, '::not-a-valid-selector[[')).toEqual([]);
  });

  it('extractFromDom and findCartUrl extract buttons, headings, prices, images, and cart links nested inside open Shadow DOM', () => {
    // Header web component holding cart link inside open shadow DOM
    const headerHost = document.createElement('site-header');
    const headerShadow = headerHost.attachShadow({ mode: 'open' });
    headerShadow.innerHTML = `<nav><a href="/checkout/bag" aria-label="View Bag">Bag</a></nav>`;
    document.body.appendChild(headerHost);

    // Product web component holding h1, price, MRP, image, and Add-to-Bag button inside open shadow DOM
    const pdpHost = document.createElement('product-detail');
    const pdpShadow = pdpHost.attachShadow({ mode: 'open' });
    pdpShadow.innerHTML = `
      <main>
        <h1 class="product-title">Merino Ribbed Crewneck</h1>
        <del class="mrp-price">$140.00</del>
        <span class="product-price" itemprop="price">$98.00</span>
        <img src="https://cdn.shadowshop.example/merino-crewneck.jpg" width="600" height="800" alt="Merino Ribbed Crewneck" />
        <button type="button" class="atc-cta">Add to Bag</button>
      </main>
    `;
    document.body.appendChild(pdpHost);

    // Shadow DOM button discovery & composedPath matching
    const buttons = querySelectorAllDeep(document, 'button');
    expect(buttons).toHaveLength(1);
    const atcBtn = buttons[0]!;
    expect(isAddToCartButton(atcBtn)).toBe(true);

    const syntheticClick = new MouseEvent('click', { bubbles: true, composed: true });
    Object.defineProperty(syntheticClick, 'composedPath', {
      value: () => [atcBtn, pdpShadow, pdpHost, document.body, document],
    });
    expect(findAddToCartElement(syntheticClick)).toBe(atcBtn);

    // Product metadata extracted cleanly through open Shadow DOM
    const extracted = extractFromDom(
      document,
      'https://shadowshop.example/products/merino-ribbed-crewneck',
      atcBtn,
    );
    expect(extracted.title).toBe('Merino Ribbed Crewneck');
    expect(extracted.priceMinor).toBe(9800);
    expect(extracted.mrpMinor).toBe(14000);
    expect(extracted.currency).toBe('USD');
    expect(extracted.imageUrl).toBe('https://cdn.shadowshop.example/merino-crewneck.jpg');

    // Cart link extracted through open Shadow DOM
    expect(findCartUrl(document, 'https://shadowshop.example', 'custom')).toBe(
      'https://shadowshop.example/checkout/bag',
    );

    // When no cart link exists in DOM, falls back to declarative storeQuirks cartPath
    document.body.innerHTML = '';
    expect(findCartUrl(document, 'https://www.myntra.com', 'custom')).toBe(
      'https://www.myntra.com/checkout/cart',
    );
  });
});

describe('Stage 2 · 5. Formula-Safe RFC-4180 CSV Exporter (csvExport.ts)', () => {
  it('sanitizeCsvCell neutralizes leading formula characters (raw and after whitespace) and quotes RFC-4180 specials', () => {
    // Nullish / empty / non-finite
    expect(sanitizeCsvCell(null)).toBe('');
    expect(sanitizeCsvCell(undefined)).toBe('');
    expect(sanitizeCsvCell('')).toBe('');
    expect(sanitizeCsvCell(Number.NaN)).toBe('');
    expect(sanitizeCsvCell(Number.POSITIVE_INFINITY)).toBe('');

    // Formula-injection leading characters: =, +, -, @, \t, \r
    expect(sanitizeCsvCell('=1+1')).toBe("'=1+1");
    expect(sanitizeCsvCell('+SUM(A1:A5)')).toBe("'+SUM(A1:A5)");
    expect(sanitizeCsvCell('-2+3')).toBe("'-2+3");
    expect(sanitizeCsvCell('@CMD')).toBe("'@CMD");
    expect(sanitizeCsvCell('\t=1+1')).toBe("'\t=1+1");
    expect(sanitizeCsvCell('\r=1+1')).toBe('"\'\r=1+1"');

    // Leading whitespace + formula trigger
    expect(sanitizeCsvCell('   =SUM(A1:B2)')).toBe("'   =SUM(A1:B2)");
    expect(sanitizeCsvCell('  +1234')).toBe("'  +1234");
    expect(sanitizeCsvCell(' -10')).toBe("' -10");
    expect(sanitizeCsvCell('  @import')).toBe("'  @import");

    // RFC-4180 escaping for quotes, commas, and newlines
    expect(sanitizeCsvCell('Blue, Size M')).toBe('"Blue, Size M"');
    expect(sanitizeCsvCell('Linen "Resort" Shirt')).toBe('"Linen ""Resort"" Shirt"');
    expect(sanitizeCsvCell('Line 1\nLine 2')).toBe('"Line 1\nLine 2"');
    expect(sanitizeCsvCell('=HYPERLINK("https://evil.example","Click")')).toBe(
      '"\'=HYPERLINK(""https://evil.example"",""Click"")"',
    );
  });

  it('buildCsvExport emits UTF-8 BOM, 16-column header, filters by scope & deletedAt, and neutralizes malicious title/note', () => {
    const stores: Record<string, StoreRecord> = {
      'https://www.myntra.com': makeStore('https://www.myntra.com', { displayName: 'Myntra' }),
      'https://www.sephora.com': makeStore('https://www.sephora.com', { displayName: 'Sephora' }),
    };

    const bagItem = makeItem({
      id: 'csv-bag-1',
      origin: 'https://www.myntra.com',
      productUrl: 'https://www.myntra.com/p/tee?utm_source=ig&size=M',
      title: `=CMD|' /C calc'!A0`,
      brand: 'Uniqlo',
      variantLabel: 'M / Olive',
      category: 'clothes',
      quantity: 2,
      priceMinor: 100000,
      currency: 'INR',
      note: '  +HYPERLINK("http://bad.example","x")',
      status: 'in_bag',
      createdAt: Date.UTC(2026, 0, 15),
      boughtAt: undefined,
    });

    const savedItem = makeItem({
      id: 'csv-saved-1',
      origin: 'https://www.sephora.com',
      productUrl: 'https://www.sephora.com/p/serum',
      title: 'Barrier "Repair", Serum',
      brand: 'Glow',
      variantLabel: '30 ml',
      category: 'skincare',
      quantity: 1,
      priceMinor: 2000,
      currency: 'USD',
      note: 'Wait for sale\nCheck shade',
      status: 'saved',
      createdAt: Date.UTC(2026, 1, 10),
    });

    const boughtItem = makeItem({
      id: 'csv-bought-1',
      origin: 'https://www.sephora.com',
      productUrl: 'https://www.sephora.com/p/lip-oil',
      title: 'Lip Oil',
      brand: 'Dior',
      variantLabel: 'Cherry',
      category: 'makeup',
      quantity: 1,
      priceMinor: 4000,
      currency: 'USD',
      note: null,
      status: 'purchased',
      createdAt: Date.UTC(2026, 1, 1),
      boughtAt: Date.UTC(2026, 1, 5),
    });

    const deletedItem = makeItem({
      id: 'csv-deleted-1',
      origin: 'https://www.myntra.com',
      productUrl: 'https://www.myntra.com/p/deleted',
      title: 'Deleted Ghost Jacket',
      status: 'in_bag',
      deletedAt: Date.UTC(2026, 2, 1),
    });

    const allItems = [bagItem, savedItem, boughtItem, deletedItem];

    // Scope: 'all'
    const allCsv = buildCsvExport(allItems, stores, { scope: 'all', displayCurrency: 'USD' });
    expect(allCsv.startsWith('\uFEFF')).toBe(true);
    const bodyWithoutBom = allCsv.slice(1);
    const headerLine = bodyWithoutBom.split('\n')[0]!;
    const headerCols = headerLine.split(',');
    expect(headerCols).toHaveLength(16);
    expect(headerCols).toEqual([
      'Status',
      'Store',
      'Title',
      'Brand',
      'Variant',
      'Category',
      'Quantity',
      'Unit Price',
      'Line Total',
      'Currency',
      'Converted Total',
      'Display Currency',
      'Note',
      'Product URL',
      'Added Date',
      'Bought Date',
    ]);

    // Deleted item must never appear
    expect(allCsv).not.toContain('Deleted Ghost Jacket');
    // All three non-deleted statuses present in 'all'
    expect(allCsv).toContain('In Bag,Myntra,');
    expect(allCsv).toContain('Saved,Sephora,');
    expect(allCsv).toContain('Purchased,Sephora,');

    // Malicious title & note are neutralized with a leading apostrophe
    expect(allCsv).toContain(`'=CMD|' /C calc'!A0`);
    expect(allCsv).not.toContain(`,=CMD|`);
    expect(allCsv).toContain(`"'  +HYPERLINK(""http://bad.example"",""x"")"`);
    // Tracking params stripped in canonical URL
    expect(allCsv).toContain('https://www.myntra.com/p/tee?size=M');
    expect(allCsv).not.toContain('utm_source');

    // Scope: 'bag'
    const bagCsv = buildCsvExport(allItems, stores, { scope: 'bag' });
    const bagLines = bagCsv.slice(1).split('\n');
    expect(bagLines).toHaveLength(2);
    expect(bagLines[1]).toContain('In Bag,Myntra,');
    expect(bagCsv).not.toContain('Lip Oil');
    expect(bagCsv).not.toContain('Barrier');

    // Scope: 'purchased'
    const boughtCsv = buildCsvExport(allItems, stores, { scope: 'purchased', displayCurrency: 'INR' });
    const boughtLines = boughtCsv.slice(1).split('\n');
    expect(boughtLines).toHaveLength(2);
    expect(boughtLines[1]).toContain('Purchased,Sephora,Lip Oil,Dior,Cherry,Makeup,1,40.00,40.00,USD,3380.00,INR,,https://www.sephora.com/p/lip-oil,2026-02-01,2026-02-05');
  });
});

describe('Stage 2 · 6. Multi-Language i18n (hi, es, fr) & Slim Content-Script i18n (content.ts)', () => {
  const placeholdersPerSlot = (s: string): string[] =>
    s
      .split('|')
      .map((slot) => Array.from(slot.matchAll(/\{\w+\}/g), (m) => m[0]).sort().join(','));

  it('SUPPORTED_LANGUAGES lists en, hi, es, fr and resolveLanguage auto-detects locales cleanly', () => {
    expect(SUPPORTED_LANGUAGES.map((l) => l.code)).toEqual(['en', 'hi', 'es', 'fr']);
    for (const meta of SUPPORTED_LANGUAGES) {
      expect(meta.label.trim().length).toBeGreaterThan(0);
      expect(meta.nativeLabel.trim().length).toBeGreaterThan(0);
      expect(meta.dateLocale).toMatch(/^[a-z]{2}-[A-Z]{2}$/);
    }

    // Auto-detection from browser language
    expect(resolveLanguage('auto', 'hi-IN')).toBe('hi');
    expect(resolveLanguage('auto', 'hi')).toBe('hi');
    expect(resolveLanguage('auto', 'es-MX')).toBe('es');
    expect(resolveLanguage('auto', 'es-ES')).toBe('es');
    expect(resolveLanguage('auto', 'fr-FR')).toBe('fr');
    expect(resolveLanguage('auto', 'fr_CA')).toBe('fr');
    expect(resolveLanguage(undefined, 'es-419')).toBe('es');

    // Fallbacks to en
    expect(resolveLanguage('auto', 'en-US')).toBe('en');
    expect(resolveLanguage('auto', 'de-DE')).toBe('en');
    expect(resolveLanguage('auto', '')).toBe('en');
    expect(resolveLanguage('auto', 'esperanto')).toBe('en');

    // Explicit user preference overrides browser locale
    expect(resolveLanguage('fr', 'hi-IN')).toBe('fr');
    expect(resolveLanguage('es', 'en-US')).toBe('es');
    expect(resolveLanguage('en', 'fr-FR')).toBe('en');

    // setLanguage + dateLocale + t()
    setLanguage('es');
    expect(dateLocale()).toBe('es-ES');
    expect(t('Settings')).toBe(SPANISH['Settings']);

    setLanguage('fr');
    expect(dateLocale()).toBe('fr-FR');
    expect(t('Settings')).toBe(FRENCH['Settings']);

    setLanguage('hi');
    expect(dateLocale()).toBe('hi-IN');
    expect(t('Settings')).toBe(HINDI['Settings']);

    setLanguage('en');
    expect(dateLocale()).toBeUndefined();
    expect(t('Settings')).toBe('Settings');
  });

  it('HINDI, SPANISH, and FRENCH have 100% identical key sets, zero empty values, and exact plural/placeholder parity', () => {
    const hiKeys = Object.keys(HINDI).sort();
    const esKeys = Object.keys(SPANISH).sort();
    const frKeys = Object.keys(FRENCH).sort();

    expect(hiKeys.length).toBeGreaterThan(300);
    expect(esKeys).toEqual(hiKeys);
    expect(frKeys).toEqual(hiKeys);

    const dictionaries: Array<[string, Record<string, string>]> = [
      ['hi', HINDI],
      ['es', SPANISH],
      ['fr', FRENCH],
    ];

    for (const [lang, dict] of dictionaries) {
      for (const [en, translated] of Object.entries(dict)) {
        expect(typeof translated, `${lang} value for "${en}" should be a string`).toBe('string');
        expect(translated.trim().length, `empty ${lang} translation for "${en}"`).toBeGreaterThan(0);
        expect(translated.split('|').length, `plural slot mismatch in ${lang} for "${en}"`).toBe(
          en.split('|').length,
        );
        expect(
          placeholdersPerSlot(translated),
          `per-slot placeholder mismatch in ${lang} for "${en}"`,
        ).toEqual(placeholdersPerSlot(en));
      }
    }
  });

  it('tContent & setContentLanguage translate all CONTENT_STRINGS keys across en, hi, es, fr with interpolation and pluralization', () => {
    const hiKeys = Object.keys(CONTENT_STRINGS.hi).sort();
    const esKeys = Object.keys(CONTENT_STRINGS.es).sort();
    const frKeys = Object.keys(CONTENT_STRINGS.fr).sort();

    expect(hiKeys.length).toBeGreaterThan(15);
    expect(esKeys).toEqual(hiKeys);
    expect(frKeys).toEqual(hiKeys);

    // Structural parity on CONTENT_STRINGS
    for (const lang of ['hi', 'es', 'fr'] as const) {
      for (const [en, translated] of Object.entries(CONTENT_STRINGS[lang])) {
        expect(translated.trim().length, `empty content ${lang} for "${en}"`).toBeGreaterThan(0);
        expect(translated.split('|').length, `content plural mismatch in ${lang} for "${en}"`).toBe(
          en.split('|').length,
        );
        expect(
          placeholdersPerSlot(translated),
          `content placeholder mismatch in ${lang} for "${en}"`,
        ).toEqual(placeholdersPerSlot(en));
      }
    }

    // Locale resolution for content scripts
    expect(resolveContentLanguage('auto', 'hi-IN')).toBe('hi');
    expect(resolveContentLanguage('auto', 'es-MX')).toBe('es');
    expect(resolveContentLanguage('auto', 'fr-FR')).toBe('fr');
    expect(resolveContentLanguage('auto', 'ja-JP')).toBe('en');
    expect(resolveContentLanguage('es', 'fr-FR')).toBe('es');

    // Translate every single CONTENT_STRINGS key cleanly across all 4 languages
    const sampleVars: Record<string, string | number> = {
      title: 'Linen Shirt',
      amount: '₹350',
      size: 'M',
      store: 'Zara',
    };

    for (const lang of ['en', 'hi', 'es', 'fr'] as const) {
      expect(setContentLanguage(lang)).toBe(lang);
      for (const key of hiKeys) {
        const expectedTemplate = lang === 'en' ? key : CONTENT_STRINGS[lang][key]!;
        const isPlural = key.includes('|');

        if (isPlural) {
          const single = tContent(key, { ...sampleVars, n: 1 });
          const plural = tContent(key, { ...sampleVars, n: 3 });
          expect(single).not.toContain('|');
          expect(plural).not.toContain('|');
          expect(single).not.toMatch(/\{\w+\}/);
          expect(plural).not.toMatch(/\{\w+\}/);
          expect(single).toContain('1');
          expect(plural).toContain('3');
          expect(single).not.toBe(plural);
        } else {
          const rendered = tContent(key, { ...sampleVars, n: 2 });
          expect(rendered.trim().length).toBeGreaterThan(0);
          expect(rendered).not.toMatch(/\{\w+\}/);
          if (lang !== 'en' && !expectedTemplate.includes('{')) {
            expect(rendered).toBe(expectedTemplate);
          }
        }
      }
    }

    // Spot-check specific localized outputs
    setContentLanguage('es');
    expect(tContent('Added · {title}', { title: 'Chaqueta' })).toBe('Añadido · Chaqueta');
    expect(
      tContent('Added {n} item from your {store} bag|Added {n} items from your {store} bag', {
        n: 1,
        store: 'Zara',
      }),
    ).toBe('Se añadió 1 artículo de tu bolsa de Zara');
    expect(
      tContent('Added {n} item from your {store} bag|Added {n} items from your {store} bag', {
        n: 4,
        store: 'Zara',
      }),
    ).toBe('Se añadieron 4 artículos de tu bolsa de Zara');

    setContentLanguage('fr');
    expect(tContent('Add {amount} more for free shipping', { amount: '15 €' })).toBe(
      'Ajoutez 15 € pour la livraison gratuite',
    );
    expect(tContent('Free shipping unlocked')).toBe('Livraison gratuite débloquée');

    setContentLanguage('hi');
    expect(tContent('Undo')).toBe('वापस लें');
    expect(tContent('Updated {title} (qty → {n})', { title: 'Kurta', n: 2 })).toBe(
      'Kurta अपडेट हुआ (संख्या → 2)',
    );
  });
});

describe('Stage 2 · 7. Extension Runtime & Backup Integration (db.ts, backup.ts, priceWatch.ts)', () => {
  it('sanitizeImportedStore preserves valid Stage 2 store metadata and strips invalid/overlong/multiline values', () => {
    const valid = sanitizeImportedStore({
      origin: 'https://www.myntra.com',
      displayName: 'Myntra',
      promoCode: '  SAVE20  ',
      storeNote: '  Wait for End of Reason Sale  ',
      freeShippingThresholdMinor: 99900,
      freeShippingCurrency: ' inr ',
    });
    expect(valid).not.toBeNull();
    expect(valid!.promoCode).toBe('SAVE20');
    expect(valid!.storeNote).toBe('Wait for End of Reason Sale');
    expect(valid!.freeShippingThresholdMinor).toBe(99900);
    expect(valid!.freeShippingCurrency).toBe('INR');

    // Overly long promoCode (>48), overly long storeNote (>200), non-integer/negative threshold, bad currency
    const stripped = sanitizeImportedStore({
      origin: 'https://www.zara.com',
      promoCode: 'A'.repeat(49),
      storeNote: 'N'.repeat(201),
      freeShippingThresholdMinor: 99.5,
      freeShippingCurrency: 'EURO',
    });
    expect(stripped).not.toBeNull();
    expect(stripped!.promoCode).toBeUndefined();
    expect(stripped!.storeNote).toBeUndefined();
    expect(stripped!.freeShippingThresholdMinor).toBeUndefined();
    expect(stripped!.freeShippingCurrency).toBeUndefined();

    // Multiline promoCode, zero/negative/unsafe threshold, non-alpha currency
    const multilineAndBadNums = sanitizeImportedStore({
      origin: 'https://www.sephora.com',
      promoCode: 'SAVE10\nEXTRA',
      freeShippingThresholdMinor: -500,
      freeShippingCurrency: '12$',
    });
    expect(multilineAndBadNums!.promoCode).toBeUndefined();
    expect(multilineAndBadNums!.freeShippingThresholdMinor).toBeUndefined();
    expect(multilineAndBadNums!.freeShippingCurrency).toBeUndefined();

    const crPromo = sanitizeImportedStore({
      origin: 'https://www.asos.com',
      promoCode: 'SAVE10\rEXTRA',
      freeShippingThresholdMinor: 0,
      freeShippingCurrency: 'GB',
    });
    expect(crPromo!.promoCode).toBeUndefined();
    expect(crPromo!.freeShippingThresholdMinor).toBeUndefined();
    expect(crPromo!.freeShippingCurrency).toBeUndefined();
  });

  it('setStoreMeta creates, updates, trims/clamps safely, and clears metadata when passed null or empty string', async () => {
    const origin = 'https://www.myntra.com';

    // Creates store record with sanitized metadata
    await setStoreMeta(`${origin}/some/path`, {
      promoCode: `  FIRST10\nBONUS${'X'.repeat(60)}`,
      storeNote: `  ${'S'.repeat(250)}  `,
      freeShippingThresholdMinor: 99900.4,
      freeShippingCurrency: ' inr ',
    });

    const created = (await db.stores.get(origin))!;
    expect(created).toBeDefined();
    expect(created.origin).toBe(origin);
    expect(created.promoCode).toHaveLength(48);
    expect(created.promoCode).toMatch(/^FIRST10 BONUSX+$/);
    expect(created.promoCode).not.toMatch(/[\r\n]/);
    expect(created.storeNote).toHaveLength(200);
    expect(created.freeShippingThresholdMinor).toBe(99900);
    expect(created.freeShippingCurrency).toBe('INR');

    // Partial update preserves untouched fields & invalid numbers/currency normalize to null
    await setStoreMeta(origin, { promoCode: 'MYNTRA200' });
    const updated = (await db.stores.get(origin))!;
    expect(updated.promoCode).toBe('MYNTRA200');
    expect(updated.freeShippingThresholdMinor).toBe(99900);
    expect(updated.freeShippingCurrency).toBe('INR');

    // Clears fields when passed null, empty/whitespace string, or <= 0 / invalid currency
    await setStoreMeta(origin, {
      promoCode: '   ',
      storeNote: null,
      freeShippingThresholdMinor: -100,
      freeShippingCurrency: 'BAD!',
    });
    const cleared = (await db.stores.get(origin))!;
    expect(cleared.promoCode).toBeNull();
    expect(cleared.storeNote).toBeNull();
    expect(cleared.freeShippingThresholdMinor).toBeNull();
    expect(cleared.freeShippingCurrency).toBeNull();

    // Blank origin is a clean no-op
    await setStoreMeta('   ', { promoCode: 'NOOP' });
    expect(await db.stores.count()).toBe(1);
  });

  it('importBackupJson restores language (es/fr) & liveFxRates and merges store promo/free-shipping metadata without clobbering existing values', async () => {
    const existingOrigin = 'https://www.myntra.com';
    const newOrigin = 'https://www.zara.com';

    // Existing store already has local promoCode and freeShippingThresholdMinor, but lacks storeNote & freeShippingCurrency
    await db.stores.put(
      makeStore(existingOrigin, {
        displayName: 'Myntra',
        promoCode: 'LOCAL_PROMO',
        freeShippingThresholdMinor: 79900,
        storeNote: undefined,
        freeShippingCurrency: undefined,
      }),
    );

    const backupEs = JSON.stringify({
      schemaVersion: 1,
      exportedAt: Date.now(),
      items: [],
      stores: [
        makeStore(existingOrigin, {
          displayName: 'Myntra Backup',
          promoCode: 'INCOMING_PROMO',
          storeNote: 'Incoming note preserved when local missing',
          freeShippingThresholdMinor: 149900,
          freeShippingCurrency: 'INR',
        }),
        makeStore(newOrigin, {
          displayName: 'Zara',
          promoCode: 'ZARA15',
          storeNote: 'Free returns within 30d',
          freeShippingThresholdMinor: 5000,
          freeShippingCurrency: 'EUR',
        }),
      ],
      settings: {
        language: 'es',
        liveFxRates: true,
      },
    });

    await importBackupJson(backupEs);

    const settingsAfterEs = await getSettings();
    expect(settingsAfterEs.language).toBe('es');
    expect(settingsAfterEs.liveFxRates).toBe(true);

    // Existing local promoCode & threshold were NOT clobbered; missing note & currency were filled from backup
    const mergedExisting = (await db.stores.get(existingOrigin))!;
    expect(mergedExisting.promoCode).toBe('LOCAL_PROMO');
    expect(mergedExisting.freeShippingThresholdMinor).toBe(79900);
    expect(mergedExisting.storeNote).toBe('Incoming note preserved when local missing');
    expect(mergedExisting.freeShippingCurrency).toBe('INR');

    // New store from backup was imported with full metadata
    const importedNew = (await db.stores.get(newOrigin))!;
    expect(importedNew.promoCode).toBe('ZARA15');
    expect(importedNew.storeNote).toBe('Free returns within 30d');
    expect(importedNew.freeShippingThresholdMinor).toBe(5000);
    expect(importedNew.freeShippingCurrency).toBe('EUR');

    // Also verifies language: 'fr' and liveFxRates: false restore cleanly
    const backupFr = JSON.stringify({
      schemaVersion: 1,
      exportedAt: Date.now(),
      items: [],
      stores: [],
      settings: {
        language: 'fr',
        liveFxRates: false,
      },
    });
    await importBackupJson(backupFr);
    const settingsAfterFr = await getSettings();
    expect(settingsAfterFr.language).toBe('fr');
    expect(settingsAfterFr.liveFxRates).toBe(false);
  });

  it('getSettings and saveSettings hydrate runtime FX rates when liveFxRates + fxCache are active and reset when toggled off', async () => {
    const fxCache: FxRatesCache = {
      base: 'USD',
      rates: { USD: 1, INR: 91, EUR: 0.9, GBP: 0.77 },
      updatedAt: Date.now(),
      source: 'open.er-api.com',
    };

    expect(isUsingLiveFxRates()).toBe(false);

    // Enabling liveFxRates + fxCache immediately hydrates runtime FX
    await saveSettings({ liveFxRates: true, fxCache });
    expect(isUsingLiveFxRates()).toBe(true);
    expect(getActiveFxRates().INR).toBe(91);
    expect(convertMinor(1000, 'USD', 'INR')).toBe(91000);

    // Clearing in-memory runtime FX and calling getSettings re-hydrates from persisted IndexedDB settings
    setRuntimeFxRates(null);
    expect(isUsingLiveFxRates()).toBe(false);
    await getSettings();
    expect(isUsingLiveFxRates()).toBe(true);
    expect(convertMinor(1000, 'USD', 'INR')).toBe(91000);

    // Toggling liveFxRates off immediately resets runtime FX back to offline static defaults
    await saveSettings({ liveFxRates: false });
    expect(isUsingLiveFxRates()).toBe(false);
    expect(getActiveFxRates()).toBe(DEFAULT_FX_RATES_PER_USD);
    expect(convertMinor(1000, 'USD', 'INR')).toBe(84500);
  });

  it('refreshLiveFxRates respects consent, skips network when fresh unless forced, persists fxCache on success, and fails gracefully', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          base_code: 'USD',
          rates: { USD: 1, INR: 88.5, EUR: 0.91, GBP: 0.78 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    try {
      // 1. Without consent (agreedAt is null), refuses network call even when forced
      const noConsent = await refreshLiveFxRates(true);
      expect(noConsent).toEqual({ ok: false, error: 'consent' });
      expect(fetchMock).not.toHaveBeenCalled();

      // 2. Grant consent with fresh (< 24h) cache + liveFxRates: true -> skips network call
      const freshTs = Date.now() - 2 * HOUR;
      await saveSettings({
        agreedAt: Date.now() - 48 * HOUR,
        liveFxRates: true,
        fxCache: {
          base: 'USD',
          rates: { USD: 1, INR: 87, EUR: 0.92, GBP: 0.79 },
          updatedAt: freshTs,
          source: 'open.er-api.com',
        },
      });

      const cachedRes = await refreshLiveFxRates(false);
      expect(cachedRes).toEqual({
        ok: true,
        updatedAt: freshTs,
        source: 'open.er-api.com',
      });
      expect(fetchMock).not.toHaveBeenCalled();

      // 3. force: true bypasses fresh cache, fetches live rates, and persists fxCache
      const forcedRes = await refreshLiveFxRates(true);
      expect(forcedRes.ok).toBe(true);
      expect(forcedRes.source).toBe('open.er-api.com');
      expect(forcedRes.updatedAt).toBeGreaterThan(freshTs);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const persisted = await getSettings();
      expect(persisted.fxCache?.rates.INR).toBe(88.5);
      expect(persisted.fxCache?.source).toBe('open.er-api.com');
      expect(isUsingLiveFxRates()).toBe(true);
      expect(convertMinor(1000, 'USD', 'INR')).toBe(88500);

      // 4. Stale (>= 24h) cache triggers automatic refresh when force is false
      fetchMock.mockClear();
      await saveSettings({
        fxCache: {
          base: 'USD',
          rates: { USD: 1, INR: 86, EUR: 0.92, GBP: 0.79 },
          updatedAt: Date.now() - 25 * HOUR,
          source: 'frankfurter.dev',
        },
      });
      const staleRes = await refreshLiveFxRates(false);
      expect(staleRes.ok).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect((await getSettings()).fxCache?.rates.INR).toBe(88.5);

      // 5. Network failure returns { ok: false, error: 'network' } cleanly and keeps prior cache intact
      const failingFetch = vi.fn(async () => {
        throw new Error('network down');
      });
      globalThis.fetch = failingFetch as unknown as typeof fetch;

      const failedRes = await refreshLiveFxRates(true);
      expect(failedRes).toEqual({ ok: false, error: 'network' });
      expect(failingFetch).toHaveBeenCalledTimes(2); // primary + fallback attempted
      expect((await getSettings()).fxCache?.rates.INR).toBe(88.5);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
