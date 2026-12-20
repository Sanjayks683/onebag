import type { CartItemRecord, StoreRecord } from './schema.ts';
import { buildBrandLogoSvgDataUrl } from './extractors/logo.ts';
import { buildItemFingerprint } from './insights/index.ts';

/** Studio-lit 4:5 editorial product photography illustrations (100% offline, zero broken CDN links). */
function artSvg(
  opts:
    | { kind: 'dropper'; bgTop: string; bgBot: string; glass: string; label: string; cap: string; accent: string; code: string }
    | { kind: 'bottle'; bgTop: string; bgBot: string; glass: string; label: string; cap: string; accent: string; code: string }
    | { kind: 'hoodie'; bgTop: string; bgBot: string; body: string; shade: string; stitch: string }
    | { kind: 'shoe'; bgTop: string; bgBot: string; upper: string; gum: string; stripe: string }
    | { kind: 'lip'; bgTop: string; bgBot: string; tube: string; tint: string; cap: string },
): string {
  const defs = `<defs>
    <radialGradient id="studio" cx="48%" cy="34%" r="72%"><stop offset="0%" stop-color="${opts.bgTop}"/><stop offset="100%" stop-color="${opts.bgBot}"/></radialGradient>
    <linearGradient id="sheen" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.28"/><stop offset="28%" stop-color="#FFFFFF" stop-opacity="0.06"/><stop offset="100%" stop-color="#000000" stop-opacity="0.16"/></linearGradient>
    <radialGradient id="ground" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#1F1B16" stop-opacity="0.24"/><stop offset="100%" stop-color="#1F1B16" stop-opacity="0"/></radialGradient>
  </defs>`;

  let art = '';
  if (opts.kind === 'dropper') {
    art = `
      <ellipse cx="160" cy="322" rx="68" ry="13" fill="url(#ground)"/>
      <path d="M148 56 C148 36, 172 36, 172 56 L176 86 L144 86 Z" fill="${opts.cap}"/>
      <rect x="134" y="84" width="52" height="24" rx="5" fill="#F2EDE4" stroke="#1F1B16" stroke-opacity="0.14"/>
      <rect x="134" y="96" width="52" height="12" fill="${opts.cap}" opacity="0.22"/>
      <rect x="108" y="108" width="104" height="214" rx="22" fill="${opts.glass}"/>
      <rect x="108" y="108" width="104" height="214" rx="22" fill="url(#sheen)"/>
      <rect x="120" y="160" width="80" height="114" rx="4" fill="${opts.label}"/>
      <rect x="120" y="160" width="80" height="4" fill="${opts.accent}"/>
      <text x="160" y="196" text-anchor="middle" fill="#1F1B16" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="13" font-weight="700" letter-spacing="1.2">${opts.code}</text>
      <line x1="134" y1="214" x2="186" y2="214" stroke="#1F1B16" stroke-opacity="0.22" stroke-width="1.5"/>
      <line x1="140" y1="228" x2="180" y2="228" stroke="#1F1B16" stroke-opacity="0.16" stroke-width="1.5"/>
      <line x1="136" y1="242" x2="184" y2="242" stroke="#1F1B16" stroke-opacity="0.16" stroke-width="1.5"/>
      <text x="160" y="262" text-anchor="middle" fill="#6C6358" font-family="IBM Plex Mono, monospace" font-size="9">30 ML</text>
      <rect x="118" y="122" width="10" height="178" rx="5" fill="#FFFFFF" opacity="0.22"/>`;
  } else if (opts.kind === 'bottle') {
    art = `
      <ellipse cx="160" cy="326" rx="70" ry="13" fill="url(#ground)"/>
      <rect x="132" y="54" width="56" height="42" rx="7" fill="${opts.cap}"/>
      <rect x="132" y="54" width="56" height="42" rx="7" fill="url(#sheen)"/>
      <rect x="108" y="94" width="104" height="232" rx="20" fill="${opts.glass}"/>
      <rect x="108" y="94" width="104" height="232" rx="20" fill="url(#sheen)"/>
      <rect x="120" y="148" width="80" height="126" rx="4" fill="${opts.label}"/>
      <rect x="120" y="148" width="80" height="5" fill="${opts.accent}"/>
      <text x="160" y="186" text-anchor="middle" fill="#1F1B16" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="14" font-weight="700" letter-spacing="1">${opts.code}</text>
      <line x1="134" y1="205" x2="186" y2="205" stroke="#1F1B16" stroke-opacity="0.22" stroke-width="1.5"/>
      <line x1="138" y1="219" x2="182" y2="219" stroke="#1F1B16" stroke-opacity="0.16" stroke-width="1.5"/>
      <line x1="132" y1="233" x2="188" y2="233" stroke="#1F1B16" stroke-opacity="0.16" stroke-width="1.5"/>
      <text x="160" y="259" text-anchor="middle" fill="#6C6358" font-family="IBM Plex Mono, monospace" font-size="9">150 ML</text>
      <rect x="118" y="112" width="9" height="196" rx="4.5" fill="#FFFFFF" opacity="0.2"/>`;
  } else if (opts.kind === 'hoodie') {
    art = `
      <ellipse cx="160" cy="322" rx="88" ry="15" fill="url(#ground)"/>
      <path d="M116 94 C116 56, 204 56, 204 94 L258 134 L242 232 L212 228 L212 162 L214 294 C214 300, 208 304, 200 304 L120 304 C112 304, 106 300, 106 294 L108 162 L108 228 L78 232 L62 134 Z" fill="${opts.body}"/>
      <path d="M116 94 C116 56, 204 56, 204 94 L258 134 L242 232 L212 228 L212 162 L214 294 C214 300, 208 304, 200 304 L120 304 C112 304, 106 300, 106 294 L108 162 L108 228 L78 232 L62 134 Z" fill="url(#sheen)"/>
      <path d="M126 94 Q160 132 194 94 Q160 72 126 94 Z" fill="${opts.shade}"/>
      <line x1="147" y1="112" x2="147" y2="162" stroke="${opts.stitch}" stroke-width="2.2" stroke-linecap="round" opacity="0.72"/>
      <line x1="173" y1="112" x2="173" y2="160" stroke="${opts.stitch}" stroke-width="2.2" stroke-linecap="round" opacity="0.72"/>
      <path d="M124 218 L196 218 L206 266 L114 266 Z" fill="${opts.shade}" opacity="0.55"/>
      <rect x="108" y="288" width="104" height="16" rx="4" fill="${opts.shade}" opacity="0.75"/>
      <rect x="78" y="220" width="30" height="12" rx="4" fill="${opts.shade}" opacity="0.75"/>
      <rect x="212" y="220" width="30" height="12" rx="4" fill="${opts.shade}" opacity="0.75"/>`;
  } else if (opts.kind === 'shoe') {
    art = `
      <ellipse cx="162" cy="272" rx="118" ry="16" fill="url(#ground)"/>
      <g transform="rotate(-8 160 214)">
        <path d="M46 214 C72 204, 102 152, 130 138 C142 158, 168 166, 214 178 C246 186, 276 202, 276 226 C276 234, 270 238, 258 238 L62 238 C44 238, 34 222, 46 214 Z" fill="${opts.upper}"/>
        <path d="M46 214 C72 204, 102 152, 130 138 C142 158, 168 166, 214 178 C246 186, 276 202, 276 226 C276 234, 270 238, 258 238 L62 238 C44 238, 34 222, 46 214 Z" fill="url(#sheen)"/>
        <path d="M44 228 L274 228 C274 244, 266 250, 254 250 L62 250 C48 250, 42 242, 44 228 Z" fill="${opts.gum}"/>
        <path d="M126 204 Q158 196 196 176 Q178 212 132 218 Z" fill="${opts.stripe}"/>
        <path d="M150 156 L176 164 M160 166 L186 174 M172 175 L196 182" stroke="#1F1B16" stroke-opacity="0.32" stroke-width="2.5" stroke-linecap="round"/>
        <path d="M52 216 L76 198 L94 218" fill="${opts.stripe}" opacity="0.28"/>
      </g>`;
  } else {
    art = `
      <ellipse cx="160" cy="316" rx="58" ry="12" fill="url(#ground)"/>
      <rect x="128" y="68" width="64" height="82" rx="14" fill="${opts.cap}"/>
      <rect x="128" y="68" width="64" height="82" rx="14" fill="url(#sheen)"/>
      <rect x="124" y="150" width="72" height="162" rx="18" fill="${opts.tube}" stroke="#1F1B16" stroke-opacity="0.08"/>
      <rect x="132" y="166" width="56" height="134" rx="12" fill="${opts.tint}"/>
      <rect x="132" y="166" width="56" height="134" rx="12" fill="url(#sheen)"/>
      <rect x="140" y="178" width="9" height="106" rx="4.5" fill="#FFFFFF" opacity="0.35"/>`;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 400">${defs}<rect width="320" height="400" fill="url(#studio)"/>${art}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function createSampleData(deviceId = 'local-browser'): { stores: StoreRecord[]; items: CartItemRecord[] } {
  const now = Date.now();
  const stores: StoreRecord[] = [
    {
      origin: 'https://www.nykaa.com',
      displayName: 'Nykaa',
      logoDataUrl: buildBrandLogoSvgDataUrl('Nykaa', 'https://www.nykaa.com'),
      monogramColor: '#a82c56',
      platform: 'custom',
      syncMode: 'capture-only',
      cartUrl: 'https://www.nykaa.com/checkout/cart',
      updatedAt: now,
    },
    {
      origin: 'https://www.zara.com',
      displayName: 'Zara',
      logoDataUrl: buildBrandLogoSvgDataUrl('Zara', 'https://www.zara.com'),
      monogramColor: '#1f1b16',
      platform: 'custom',
      syncMode: 'capture-only',
      cartUrl: 'https://www.zara.com/in/en/shop/cart',
      updatedAt: now,
    },
    {
      origin: 'https://www.uniqlo.com',
      displayName: 'Uniqlo',
      logoDataUrl: buildBrandLogoSvgDataUrl('Uniqlo', 'https://www.uniqlo.com'),
      monogramColor: '#b82524',
      platform: 'custom',
      syncMode: 'capture-only',
      cartUrl: 'https://www.uniqlo.com/in/en/cart',
      updatedAt: now,
    },
    {
      origin: 'https://www.nike.com',
      displayName: 'Nike',
      logoDataUrl: buildBrandLogoSvgDataUrl('Nike', 'https://www.nike.com'),
      monogramColor: '#233b4d',
      platform: 'custom',
      syncMode: 'capture-only',
      cartUrl: 'https://www.nike.com/in/cart',
      updatedAt: now,
    },
    {
      origin: 'https://www.beminimalist.co',
      displayName: 'Minimalist',
      logoDataUrl: buildBrandLogoSvgDataUrl('Minimalist', 'https://www.beminimalist.co'),
      monogramColor: '#275948',
      platform: 'shopify',
      syncMode: 'live-api',
      cartUrl: 'https://www.beminimalist.co/cart',
      updatedAt: now,
    },
  ];

  const items: CartItemRecord[] = [
    {
      id: 'sample-niacinamide-1',
      fingerprint: buildItemFingerprint('https://www.nykaa.com', 'https://www.nykaa.com/minimalist-niacinamide-10', '30 ml · Serum'),
      origin: 'https://www.nykaa.com',
      productUrl: 'https://www.nykaa.com/minimalist-niacinamide-10-face-serum/p/1067996',
      title: 'Minimalist 10% Niacinamide Face Serum with Zinc',
      brand: 'Minimalist',
      imageUrl: artSvg({
        kind: 'dropper',
        bgTop: '#f5f1e9',
        bgBot: '#e3dcd0',
        glass: '#2c2926',
        label: '#faf8f3',
        cap: '#181614',
        accent: '#24684f',
        code: '10% B3',
      }),
      variantLabel: '30 ml · Serum',
      priceMinor: 59900,
      mrpMinor: 59900,
      currency: 'INR',
      quantity: 1,
      category: 'skincare',
      subCategory: 'Serum',
      gtin: '8906128100184',
      unitSize: { value: 30, unit: 'ml', packCount: 1 },
      fabric: null,
      ingredientsRaw: 'Aqua, Niacinamide, Zinc PCA, Dimethyl Isosorbide, Ethoxydiglycol, Phenoxyethanol',
      detectedActives: ['niacinamide'],
      attributes: { itemType: 'serum', routineStep: 'treatment' },
      alternateOffers: [
        {
          merchant: 'Tira',
          title: 'Minimalist 10% Niacinamide Face Serum 30 ml',
          url: 'https://www.tirabeauty.com/products/?q=minimalist+niacinamide+30ml',
          priceMinor: 49900,
          currency: 'INR',
          matchStatus: 'exact_match',
          unitSize: { value: 30, unit: 'ml', packCount: 1 },
          unitPriceMinor: 1663,
          savingsMinor: 10000,
          source: 'sample',
          fetchedAt: now,
        },
        {
          merchant: 'Amazon.in',
          title: 'Minimalist Niacinamide 10% Serum (30 ml)',
          url: 'https://www.amazon.in/s?k=minimalist+niacinamide+30ml',
          priceMinor: 53900,
          currency: 'INR',
          matchStatus: 'exact_match',
          unitSize: { value: 30, unit: 'ml', packCount: 1 },
          unitPriceMinor: 1797,
          savingsMinor: 6000,
          source: 'sample',
          fetchedAt: now,
        },
        {
          merchant: 'Flipkart',
          title: 'Minimalist Niacinamide 10% Mini 10 ml',
          url: 'https://www.flipkart.com/search?q=minimalist+niacinamide+10ml',
          priceMinor: 24900,
          currency: 'INR',
          matchStatus: 'different_size',
          unitSize: { value: 10, unit: 'ml', packCount: 1 },
          unitPriceMinor: 2490,
          savingsMinor: null,
          source: 'sample',
          fetchedAt: now,
        },
      ],
      offersCheckedAt: now,
      estimatedWears: 60,
      status: 'in_bag',
      captureSource: 'sample',
      confidence: 0.96,
      isSample: true,
      createdAt: now - 50000,
      updatedAt: now - 50000,
      deletedAt: null,
      deviceId,
    },
    {
      id: 'sample-retinol-1',
      fingerprint: buildItemFingerprint('https://www.nykaa.com', 'https://www.nykaa.com/retinol-0-3-serum', '30 ml · Night Serum'),
      origin: 'https://www.nykaa.com',
      productUrl: 'https://www.nykaa.com/search/result/?q=retinol+0.3+serum',
      title: 'Minimalist 0.3% Retinol Anti-Aging Night Serum',
      brand: 'Minimalist',
      imageUrl: artSvg({
        kind: 'dropper',
        bgTop: '#f5ede4',
        bgBot: '#e4d5c3',
        glass: '#604229',
        label: '#faf6ef',
        cap: '#1d1a16',
        accent: '#8f5a1f',
        code: '0.3% A',
      }),
      variantLabel: '30 ml · Night Serum',
      priceMinor: 64900,
      mrpMinor: 69900,
      currency: 'INR',
      quantity: 1,
      category: 'skincare',
      subCategory: 'Serum',
      gtin: null,
      unitSize: { value: 30, unit: 'ml', packCount: 1 },
      fabric: null,
      ingredientsRaw: 'Squalane, Retinol, Coenzyme Q10, Tocopherol',
      detectedActives: ['retinoid'],
      attributes: { itemType: 'serum', routineStep: 'treatment' },
      alternateOffers: [],
      offersCheckedAt: null,
      estimatedWears: 60,
      status: 'in_bag',
      captureSource: 'sample',
      confidence: 0.91,
      isSample: true,
      createdAt: now - 40000,
      updatedAt: now - 40000,
      deletedAt: null,
      deviceId,
    },
    {
      id: 'sample-aha-toner-1',
      fingerprint: buildItemFingerprint('https://www.beminimalist.co', 'https://www.beminimalist.co/glycolic-acid-toner', '150 ml'),
      origin: 'https://www.beminimalist.co',
      productUrl: 'https://www.beminimalist.co/products/glycolic-acid-08-exfoliating-liquid',
      title: 'Glycolic Acid 8% Exfoliating Liquid Toner (AHA)',
      brand: 'Minimalist',
      imageUrl: artSvg({
        kind: 'bottle',
        bgTop: '#eef5f1',
        bgBot: '#d6e5dc',
        glass: '#254a3d',
        label: '#f8faf8',
        cap: '#1b1e1c',
        accent: '#24684f',
        code: '8% AHA',
      }),
      variantLabel: '150 ml · Exfoliant',
      priceMinor: 49900,
      mrpMinor: 49900,
      currency: 'INR',
      quantity: 1,
      category: 'skincare',
      subCategory: 'Exfoliant',
      gtin: null,
      unitSize: { value: 150, unit: 'ml', packCount: 1 },
      fabric: null,
      ingredientsRaw: 'Aqua, Glycolic Acid, Propanediol, Butylene Glycol',
      detectedActives: ['aha'],
      attributes: { itemType: 'toner', routineStep: 'exfoliant' },
      alternateOffers: [],
      offersCheckedAt: null,
      estimatedWears: 90,
      status: 'in_bag',
      captureSource: 'sample',
      confidence: 0.96,
      isSample: true,
      createdAt: now - 35000,
      updatedAt: now - 35000,
      deletedAt: null,
      deviceId,
    },
    {
      id: 'sample-hoodie-zara',
      fingerprint: buildItemFingerprint('https://www.zara.com', 'https://www.zara.com/in/en/boxy-hoodie', 'Size L · Black'),
      origin: 'https://www.zara.com',
      productUrl: 'https://www.zara.com/in/en/search?searchTerm=boxy+hoodie',
      title: 'Heavyweight Boxy Drop-Shoulder Hoodie',
      brand: 'Zara',
      imageUrl: artSvg({
        kind: 'hoodie',
        bgTop: '#f3f1ed',
        bgBot: '#ded9d0',
        body: '#221f1c',
        shade: '#141210',
        stitch: '#6e655a',
      }),
      variantLabel: 'Size L · Black',
      priceMinor: 399000,
      mrpMinor: 399000,
      currency: 'INR',
      quantity: 1,
      category: 'clothes',
      subCategory: 'Hoodie',
      gtin: null,
      unitSize: null,
      fabric: {
        fibers: [{ name: 'polyester', pct: 100 }],
        raw: '100% Polyester',
        syntheticHeavy: true,
        utilityException: false,
        note: '100% Polyester — check breathability for this price',
      },
      ingredientsRaw: null,
      detectedActives: [],
      attributes: { color: 'black', itemType: 'hoodie' },
      alternateOffers: [],
      offersCheckedAt: null,
      estimatedWears: 30,
      status: 'in_bag',
      captureSource: 'sample',
      confidence: 0.88,
      isSample: true,
      createdAt: now - 30000,
      updatedAt: now - 30000,
      deletedAt: null,
      deviceId,
    },
    {
      id: 'sample-hoodie-uniqlo',
      fingerprint: buildItemFingerprint('https://www.uniqlo.com', 'https://www.uniqlo.com/in/en/sweat-hoodie', 'Size L · Black'),
      origin: 'https://www.uniqlo.com',
      productUrl: 'https://www.uniqlo.com/in/en/search?q=sweat+pullover+hoodie',
      title: 'Sweat Pullover Hoodie — Relaxed Fit',
      brand: 'Uniqlo',
      imageUrl: artSvg({
        kind: 'hoodie',
        bgTop: '#f7f1f0',
        bgBot: '#e5d8d5',
        body: '#33302c',
        shade: '#211e1b',
        stitch: '#d9d0c5',
      }),
      variantLabel: 'Size L · Black',
      priceMinor: 249000,
      mrpMinor: 299000,
      currency: 'INR',
      quantity: 1,
      category: 'clothes',
      subCategory: 'Hoodie',
      gtin: null,
      unitSize: null,
      fabric: {
        fibers: [{ name: 'cotton', pct: 100 }],
        raw: '100% Cotton',
        syntheticHeavy: false,
        utilityException: false,
        note: null,
      },
      ingredientsRaw: null,
      detectedActives: [],
      attributes: { color: 'black', itemType: 'hoodie' },
      alternateOffers: [],
      offersCheckedAt: null,
      estimatedWears: 50,
      status: 'in_bag',
      captureSource: 'sample',
      confidence: 0.9,
      isSample: true,
      createdAt: now - 25000,
      updatedAt: now - 25000,
      deletedAt: null,
      deviceId,
    },
    {
      id: 'sample-nike-shoe',
      fingerprint: buildItemFingerprint('https://www.nike.com', 'https://www.nike.com/in/killshot-2', 'UK 9 · Sail'),
      origin: 'https://www.nike.com',
      productUrl: 'https://www.nike.com/in/w?q=killshot+2',
      title: 'Killshot 2 Leather Low-Top Sneakers',
      brand: 'Nike',
      imageUrl: artSvg({
        kind: 'shoe',
        bgTop: '#f0f4f7',
        bgBot: '#d3dee7',
        upper: '#f5f1e8',
        gum: '#b8834b',
        stripe: '#1f3648',
      }),
      variantLabel: 'UK 9 · Sail / Midnight',
      priceMinor: 799500,
      mrpMinor: 849500,
      currency: 'INR',
      quantity: 1,
      category: 'footwear',
      subCategory: 'Sneakers',
      gtin: null,
      unitSize: null,
      fabric: null,
      ingredientsRaw: null,
      detectedActives: [],
      attributes: { color: 'white', itemType: 'sneakers' },
      alternateOffers: [
        {
          merchant: 'Ajio',
          title: 'Nike Killshot 2 Leather Sneakers UK 9',
          url: 'https://www.ajio.com/search/?text=nike+killshot+2',
          priceMinor: 729500,
          currency: 'INR',
          matchStatus: 'exact_match',
          unitPriceMinor: null,
          savingsMinor: 70000,
          source: 'sample',
          fetchedAt: now,
        },
      ],
      offersCheckedAt: now,
      estimatedWears: 80,
      status: 'in_bag',
      captureSource: 'sample',
      confidence: 0.92,
      isSample: true,
      createdAt: now - 20000,
      updatedAt: now - 20000,
      deletedAt: null,
      deviceId,
    },
    {
      id: 'sample-lip-oil',
      fingerprint: buildItemFingerprint('https://www.nykaa.com', 'https://www.nykaa.com/tinted-lip-oil', 'Rosewood · 6 ml'),
      origin: 'https://www.nykaa.com',
      productUrl: 'https://www.nykaa.com/search/result/?q=tinted+lip+oil',
      title: 'Peptide Tinted Lip Oil — Rosewood',
      brand: 'Dot & Key',
      imageUrl: artSvg({
        kind: 'lip',
        bgTop: '#fbf0f3',
        bgBot: '#ebd4dc',
        tube: '#fffafd',
        tint: '#9b3552',
        cap: '#f1d5dc',
      }),
      variantLabel: '6 ml · Rosewood',
      priceMinor: 39900,
      mrpMinor: 44900,
      currency: 'INR',
      quantity: 1,
      category: 'makeup',
      subCategory: 'Lip Care',
      gtin: null,
      unitSize: { value: 6, unit: 'ml', packCount: 1 },
      fabric: null,
      ingredientsRaw: null,
      detectedActives: [],
      attributes: { color: 'rose', itemType: 'lip oil' },
      alternateOffers: [],
      offersCheckedAt: null,
      estimatedWears: 45,
      status: 'saved',
      captureSource: 'sample',
      confidence: 0.87,
      isSample: true,
      createdAt: now - 15000,
      updatedAt: now - 15000,
      deletedAt: null,
      deviceId,
    },
  ];

  return { stores, items };
}
