import { describe, expect, it } from 'vitest';
import {
  extractBestLogoUrl,
  extractFromDom,
  extractFromJsonLd,
  extractFromOpenGraph,
  isAddToCartButton,
  mergeCandidates,
  parseNetworkCartEvent,
  passesProximityGuard,
} from '@onebag/core';

describe('multi-tier extractors and adapters', () => {
  it('extracts JSON-LD @graph ProductGroup with matching variant and GTIN', () => {
    document.head.innerHTML = `
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "Organization", "name": "Minimalist", "logo": "https://www.beminimalist.co/logo.png" },
          {
            "@type": "ProductGroup",
            "name": "Niacinamide 10% Face Serum",
            "brand": { "@type": "Brand", "name": "Minimalist" },
            "hasVariant": [
              {
                "@type": "Product",
                "name": "Niacinamide 10% Face Serum 30 ml",
                "size": "30 ml",
                "gtin13": "8906128100184",
                "image": "https://www.beminimalist.co/serum-30.jpg",
                "offers": { "price": "599", "priceCurrency": "INR", "availability": "https://schema.org/InStock" }
              }
            ]
          }
        ]
      }
      </script>
      <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
    `;
    const res = extractFromJsonLd(document, 'https://www.beminimalist.co/products/niacinamide', '30 ml');
    expect(res.hasProductSchema).toBe(true);
    expect(res.orgName).toBe('Minimalist');
    expect(res.candidate?.gtin).toBe('8906128100184');
    expect(res.candidate?.priceMinor).toBe(59900);
    expect(extractBestLogoUrl(document, 'https://www.beminimalist.co', res.orgLogo)).toBe(
      'https://www.beminimalist.co/apple-touch-icon.png',
    );
  });

  it('extracts Shopify /cart/add.js and WooCommerce Store API payloads', () => {
    const shopify = parseNetworkCartEvent({
      url: 'https://brand.myshopify.com/cart/add.js',
      method: 'POST',
      status: 200,
      origin: 'https://brand.myshopify.com',
      pageUrl: 'https://brand.myshopify.com/products/hoodie',
      responseJson: {
        product_title: 'Heavyweight Boxy Hoodie',
        vendor: 'Atelier',
        variant_title: 'L / Charcoal',
        final_price: 399000,
        quantity: 2,
        url: '/products/hoodie',
        image: '//cdn.shopify.com/hoodie.jpg',
      },
    });
    expect(shopify).toHaveLength(1);
    expect(shopify[0]!.priceMinor).toBe(399000);
    expect(shopify[0]!.quantity).toBe(2);
    expect(shopify[0]!.variantLabel).toBe('L / Charcoal');

    const woo = parseNetworkCartEvent({
      url: 'https://beauty.example/wp-json/wc/store/v1/cart/add-item',
      method: 'POST',
      status: 201,
      origin: 'https://beauty.example',
      pageUrl: 'https://beauty.example/product/balm',
      responseJson: {
        name: 'Barrier Repair Balm 50g',
        quantity: 1,
        permalink: 'https://beauty.example/product/balm',
        prices: { price: '125000', currency_code: 'INR', currency_minor_unit: 2 },
        images: [{ src: 'https://beauty.example/balm.jpg' }],
      },
    });
    expect(woo).toHaveLength(1);
    expect(woo[0]!.priceMinor).toBe(125000);
    expect(woo[0]!.currency).toBe('INR');
  });

  it('extracts Quick-Add card scope accurately and blocks wishlist/promo buttons', () => {
    document.head.innerHTML = `<meta property="og:type" content="product" /><meta property="product:price:amount" content="1990" /><meta property="product:price:currency" content="INR" /><meta property="og:title" content="OG Fallback" />`;
    document.body.innerHTML = `
      <div class="product-grid">
        <article class="product-card">
          <a href="/p/linen-shirt"><img src="https://store.example/linen.jpg" width="300" height="380" alt="Linen Resort Shirt" /></a>
          <h3>Linen Resort Shirt</h3>
          <del>₹2,990</del>
          <span class="sale-price">₹1,990</span>
          <button id="atc">Add to Bag</button>
          <button id="wish">Add to Wishlist</button>
        </article>
      </div>
    `;
    const atc = document.getElementById('atc')!;
    const wish = document.getElementById('wish')!;
    expect(isAddToCartButton(atc)).toBe(true);
    expect(isAddToCartButton(wish)).toBe(false);
    expect(passesProximityGuard(atc, false)).toBe(true);

    const dom = extractFromDom(document, 'https://store.example/collections/shirts', atc);
    expect(dom.title).toBe('Linen Resort Shirt');
    expect(dom.priceMinor).toBe(199000);
    expect(dom.mrpMinor).toBe(299000);
    expect(dom.productUrl).toBe('https://store.example/p/linen-shirt');

    const og = extractFromOpenGraph(document, 'https://store.example/p/linen-shirt');
    const merged = mergeCandidates([dom, ...(og ? [og] : [])]);
    expect(merged?.priceMinor).toBe(199000);
  });
});
