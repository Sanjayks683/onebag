import { describe, expect, it } from 'vitest';
import {
  buildDirectStoreIconCandidates,
  categorizeProduct,
  extractLogoCandidatesFromDom,
  getStoreSignature,
  scoreLifestyleStore,
} from '@onebag/core';

describe('universal lifestyle store classifier', () => {
  it('auto-arms Shopify D2C beauty brand', () => {
    const res = scoreLifestyleStore({
      origin: 'https://www.glowlab.example',
      pathname: '/products/niacinamide-serum',
      title: 'Niacinamide Serum — GlowLab Skincare',
      textSample: 'Add to bag ₹599 niacinamide serum skincare',
      hasProductSchema: true,
      hasOpenGraphProduct: true,
      hasCartAffordance: true,
      hasCurrencySymbol: true,
      platformHints: { shopify: true },
    });
    expect(res.platform).toBe('shopify');
    expect(res.tier).toBe('auto-arm');
    expect(res.score).toBeGreaterThanOrEqual(80);
  });

  it('keeps non-lifestyle sites completely silent', () => {
    const github = scoreLifestyleStore({
      origin: 'https://github.com',
      pathname: '/openai/codex',
      title: 'GitHub - Repository',
      textSample: 'issues pull requests commits code',
      hasProductSchema: false,
      hasOpenGraphProduct: false,
      hasCartAffordance: false,
      hasCurrencySymbol: false,
      platformHints: {},
    });
    expect(github.tier).toBe('silent');

    const food = scoreLifestyleStore({
      origin: 'https://orderpizza.example',
      pathname: '/menu',
      title: 'Order Pizza — Food Delivery',
      textSample: 'Pepperoni pizza cart $14',
      hasProductSchema: false,
      hasOpenGraphProduct: false,
      hasCartAffordance: true,
      hasCurrencySymbol: true,
      platformHints: {},
    });
    expect(food.tier).toBe('silent');
  });

  it('categorizes global and Indian lifestyle products accurately', () => {
    expect(categorizeProduct({ title: 'Minimalist 10% Niacinamide Face Serum' }).category).toBe('skincare');
    expect(categorizeProduct({ title: 'Embroidered Cotton Kurta Set' }).category).toBe('clothes');
    expect(categorizeProduct({ title: 'Oxidised Silver Jhumka Earrings' }).category).toBe('jewelry');
    expect(categorizeProduct({ title: 'Killshot 2 Low-Top Sneakers' }).category).toBe('footwear');
    expect(categorizeProduct({ title: 'Peptide Tinted Lip Oil' }).category).toBe('makeup');
    expect(categorizeProduct({ title: 'Santal 33 Eau de Parfum' }).category).toBe('fragrance');
  });

  it('resolves real logo candidates from the brand website without generating fake logos', () => {
    document.head.innerHTML = `
      <link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png" />
      <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />
    `;
    const urls = extractLogoCandidatesFromDom(document, 'https://www.zara.com', 'https://www.zara.com/logo.svg');
    expect(urls[0]).toBe('https://www.zara.com/icons/apple-touch-icon.png');
    expect(urls).toContain('https://www.zara.com/logo.svg');
    expect(buildDirectStoreIconCandidates('https://www.nykaa.com')).toEqual([
      'https://www.nykaa.com/apple-touch-icon.png',
      'https://www.nykaa.com/apple-touch-icon-precomposed.png',
      'https://www.nykaa.com/favicon.ico',
    ]);
    expect(getStoreSignature('https://www.uniqlo.com').accent).not.toBe(
      getStoreSignature('https://www.beminimalist.co').accent,
    );
  });
});
