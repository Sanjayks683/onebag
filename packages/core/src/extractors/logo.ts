import { monogramPalette } from '@onebag/tokens';
import { safeHttpUrl, stableHash } from '../schema.ts';

export interface StoreSignature {
  accent: string;
  wash: string;
  ink: string;
  border: string;
}

const KNOWN_SIGNATURES: Record<string, StoreSignature> = {
  nykaa: { accent: '#a82c56', wash: '#fdf3f6', ink: '#6e1a37', border: '#efd1dc' },
  zara: { accent: '#1f1b16', wash: '#f4f2ee', ink: '#1f1b16', border: '#dcd6cc' },
  uniqlo: { accent: '#b82524', wash: '#fcf3f2', ink: '#7d1817', border: '#eccfc9' },
  nike: { accent: '#233b4d', wash: '#f1f5f8', ink: '#1b2d3b', border: '#cfdbe4' },
  minimalist: { accent: '#275948', wash: '#f1f6f3', ink: '#1d4034', border: '#cde0d7' },
  beminimalist: { accent: '#275948', wash: '#f1f6f3', ink: '#1d4034', border: '#cde0d7' },
  sephora: { accent: '#1f1b16', wash: '#f5f4f2', ink: '#1f1b16', border: '#d8d4ce' },
  tira: { accent: '#7c2d50', wash: '#f9f1f5', ink: '#5a1e38', border: '#e7cfd9' },
  tirabeauty: { accent: '#7c2d50', wash: '#f9f1f5', ink: '#5a1e38', border: '#e7cfd9' },
  myntra: { accent: '#c23f5d', wash: '#fdf3f5', ink: '#85243b', border: '#f0cfd7' },
  ajio: { accent: '#294857', wash: '#f1f6f8', ink: '#1e3541', border: '#cddde4' },
  hm: { accent: '#b52a29', wash: '#fcf3f2', ink: '#7b1c1b', border: '#eccfca' },
  glossier: { accent: '#c2697f', wash: '#fdf4f6', ink: '#843e50', border: '#f1d7de' },
  aesop: { accent: '#7a542e', wash: '#f8f2ea', ink: '#4e351c', border: '#e6d6c1' },
  cos: { accent: '#5a5046', wash: '#f5f2ed', ink: '#3a332c', border: '#ded7cc' },
  asos: { accent: '#2d2d2d', wash: '#f4f4f2', ink: '#1f1b16', border: '#d8d6d0' },
};

export function getStoreSignature(origin: string): StoreSignature {
  try {
    const host = new URL(origin).hostname.replace(/^www\.|^shop\.|^m\.|^store\./i, '');
    const core = (host.split('.')[0] ?? host).toLowerCase();
    if (KNOWN_SIGNATURES[core]) return KNOWN_SIGNATURES[core]!;
  } catch {
    // Fall through to deterministic subtle tone
  }
  const base = pickMonogramColor(origin);
  return {
    accent: base,
    wash: '#f5f2ec',
    ink: '#1f1b16',
    border: '#ded7ca',
  };
}

/** Stand-in site for items added by hand without a link: it groups them, but must never be opened or fetched. */
export const PLACEHOLDER_ORIGIN = 'https://manual.onebag.local';

export function isPlaceholderOrigin(url: string): boolean {
  try {
    return /(?:^|\.)onebag\.local$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function domainToDisplayName(origin: string): string {
  if (isPlaceholderOrigin(origin)) return 'Added by hand';
  try {
    const host = new URL(origin).hostname.replace(/^www\.|^shop\.|^m\.|^store\./i, '');
    const core = host.split('.')[0] ?? host;
    const known: Record<string, string> = {
      myntra: 'Myntra',
      nykaa: 'Nykaa',
      ajio: 'Ajio',
      sephora: 'Sephora',
      zara: 'Zara',
      hm: 'H&M',
      uniqlo: 'Uniqlo',
      nike: 'Nike',
      adidas: 'Adidas',
      tira: 'Tira',
      tirabeauty: 'Tira',
      beminimalist: 'Minimalist',
      minimalist: 'Minimalist',
      glossier: 'Glossier',
      aesop: 'Aesop',
      ssense: 'SSENSE',
      farfetch: 'Farfetch',
      tatacliq: 'Tata CLiQ',
      amazon: 'Amazon',
      flipkart: 'Flipkart',
      meesho: 'Meesho',
      sugarcosmetics: 'SUGAR',
      snitch: 'Snitch',
      cos: 'COS',
      asos: 'ASOS',
    };
    const key = core.toLowerCase();
    if (known[key]) return known[key]!;
    return core
      .split(/[-_]/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ');
  } catch {
    return 'Store';
  }
}

export function pickMonogramColor(origin: string): string {
  const hash = parseInt(stableHash(origin).slice(0, 6), 16);
  return monogramPalette[hash % monogramPalette.length] ?? '#3a342c';
}

/**
 * Direct candidate URLs on the brand's own origin (never generates fake logos,
 * never sends browsing history to a third-party logo API).
 */
export function buildDirectStoreIconCandidates(origin: string): string[] {
  if (isPlaceholderOrigin(origin)) return [];
  try {
    const base = new URL(origin).origin;
    return [
      `${base}/apple-touch-icon.png`,
      `${base}/apple-touch-icon-precomposed.png`,
      `${base}/favicon.ico`,
    ];
  } catch {
    return [];
  }
}

/**
 * Extract the real brand logo or icon URL directly from the visited website's live DOM.
 * Priority: high-res square apple-touch-icon -> JSON-LD Organization.logo -> og:logo
 * -> largest PNG/SVG icon -> msapplication-TileImage -> header brand logo image -> origin/favicon.ico.
 */
export function extractBestLogoUrl(doc: Document, origin: string, orgLogoUrl?: string | null): string | null {
  const urls = extractLogoCandidatesFromDom(doc, origin, orgLogoUrl);
  return urls[0] ?? null;
}

export function extractLogoCandidatesFromDom(doc: Document, origin: string, orgLogoUrl?: string | null): string[] {
  const candidates: Array<{ url: string; score: number }> = [];
  const seen = new Set<string>();
  const push = (raw: string | null | undefined, score: number) => {
    if (!raw) return;
    const resolved = resolveUrl(raw.trim(), origin);
    if (!resolved || seen.has(resolved)) return;
    seen.add(resolved);
    candidates.push({ url: resolved, score });
  };

  // 1. Structured Organization / Brand logo from JSON-LD (deprioritize white-on-white logos)
  if (orgLogoUrl) {
    const isWhiteInverse = /white[-_]?logo|logo[-_]?white|white\.svg|inverse|light[-_]?logo/i.test(orgLogoUrl);
    push(orgLogoUrl, isWhiteInverse ? 25 : 130);
  }

  // 2. Meta og:logo or Windows tile image
  push(doc.querySelector('meta[property="og:logo"]')?.getAttribute('content'), 125);
  push(doc.querySelector('meta[name="msapplication-TileImage"]')?.getAttribute('content'), 105);

  // 3. <link> touch icons & favicons (prefer largest resolution & SVG)
  const links = Array.from(doc.querySelectorAll('link[rel]'));
  for (const link of links) {
    const rel = (link.getAttribute('rel') || '').toLowerCase();
    const href = link.getAttribute('href');
    if (!href) continue;

    const sizes = link.getAttribute('sizes') || '';
    const sizeMatch = sizes.match(/(\d+)\s*x\s*(\d+)/i);
    const dim = sizeMatch ? Math.max(Number(sizeMatch[1]), Number(sizeMatch[2])) : 0;

    if (rel.includes('apple-touch-icon')) {
      push(href, 110 + Math.min(dim, 180));
    } else if (rel.includes('icon')) {
      const isSvg = href.toLowerCase().includes('.svg') || link.getAttribute('type') === 'image/svg+xml';
      push(href, isSvg ? 102 : 45 + Math.min(dim, 128));
    }
  }

  // 4. Actual header logo <img> inside the site's top bar linking to home
  const headerImgs = Array.from(
    doc.querySelectorAll('header a[href="/"] img, header img[alt*="logo" i], header img[class*="logo" i], img[id*="logo" i]'),
  );
  for (const img of headerImgs.slice(0, 4)) {
    const src = img.getAttribute('src') || img.getAttribute('data-src');
    if (src && !src.startsWith('data:image/svg')) {
      const isWhiteInverse = /white[-_]?logo|logo[-_]?white|white\.svg|inverse|light[-_]?logo/i.test(src);
      push(src, isWhiteInverse ? 15 : 98);
    }
  }

  // 5. Standard real site root icon fallbacks
  for (const fallback of buildDirectStoreIconCandidates(origin)) {
    push(fallback, fallback.endsWith('favicon.ico') ? 10 : 20);
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.map((c) => c.url);
}

const UI_ICON_SVG_RE =
  /\b(icon[-_](?:close|hamburger|menu|search|cart|bag|drawer|chevron|arrow|account|user|wishlist|toggle|burger|caret|filter)|hamburger|drawer-close|close-btn)\b/i;

/**
 * Serialize a tiny inline header `<svg>` logo directly from the brand's live site
 * when a store renders its wordmark as inline SVG instead of an `<img>`.
 */
export function extractInlineHeaderLogoSvg(doc: Document): string | null {
  const svgs = Array.from(
    doc.querySelectorAll('header a[href="/"] svg, header [class*="logo" i] svg'),
  );
  for (const svg of svgs.slice(0, 5)) {
    try {
      if (svg.closest('button')) continue;
      const meta = `${svg.getAttribute('class') ?? ''} ${svg.getAttribute('id') ?? ''} ${svg.getAttribute('aria-label') ?? ''} ${svg.parentElement?.getAttribute('class') ?? ''}`;
      if (UI_ICON_SVG_RE.test(meta)) continue;
      const rect = svg.getBoundingClientRect();
      if ((rect.width > 0 && rect.width < 12) || (rect.height > 0 && rect.height < 12)) continue;
      if (rect.width > 360 || rect.height > 120) continue;
      const clone = svg.cloneNode(true) as SVGElement;
      if (clone.children.length === 0) continue;
      if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      const markup = clone.outerHTML;
      const isUnsafe = /<(?:script|foreignObject|iframe|object|embed|animate|set|handler)\b|\son[a-z]+\s*=|javascript:|data:/i.test(markup);
      const isPureWhite = /fill\s*=\s*["'](?:#fff|#ffffff|white)["']/i.test(markup) && !/fill\s*=\s*["'](?:#[0-8a-d]|black|rgb\(\s*[0-9]{1,2}\s*,)/i.test(markup);
      if (markup.length > 16 && markup.length <= 24 * 1024 && !isUnsafe && !isPureWhite) {
        return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
      }
    } catch {
      continue;
    }
  }
  return null;
}

const MAX_DATA_IMAGE_BYTES = 512 * 1024;
const SAFE_RASTER_DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|webp|gif|avif)(?:;[a-z0-9.+-]+=[^;,]*)*(?:;base64)?,/i;

/**
 * Only allow http(s) URLs or compact raster data URLs (png/jpeg/webp/gif/avif <= 512KB).
 * Rejects unsanitized data:image/svg+xml payloads and oversized data URIs.
 */
export function isSafeImageUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^data:/i.test(trimmed)) {
    return trimmed.length <= MAX_DATA_IMAGE_BYTES && SAFE_RASTER_DATA_IMAGE_RE.test(trimmed);
  }
  return safeHttpUrl(trimmed) !== null;
}

/**
 * Smaller version of a product photo where the image host can resize it. Shopify's originals often run to several
 * megabytes, too big to keep in the browser and far more than a thumbnail needs.
 */
export function thumbnailUrl(imageUrl: string, width = 600): string {
  try {
    const u = new URL(imageUrl);
    if (u.hostname !== 'cdn.shopify.com' && !u.pathname.startsWith('/cdn/shop/')) return imageUrl;
    u.searchParams.delete('height');
    u.searchParams.delete('crop');
    u.searchParams.set('width', String(width));
    return u.toString();
  } catch {
    return imageUrl;
  }
}

export function resolveUrl(href: string, base: string): string | null {
  try {
    const trimmed = href.trim();
    if (/^data:/i.test(trimmed)) {
      return isSafeImageUrl(trimmed) ? trimmed : null;
    }
    const u = new URL(trimmed, base);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.toString();
  } catch {
    return null;
  }
}
