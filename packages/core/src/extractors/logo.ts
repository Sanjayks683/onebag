import { monogramPalette } from '@onebag/tokens';
import { stableHash } from '../schema.ts';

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
    // Fall through to deterministic signature
  }
  const base = pickMonogramColor(origin);
  return {
    accent: base,
    wash: '#f5f2ec',
    ink: '#1f1b16',
    border: '#ded7ca',
  };
}

export function domainToDisplayName(origin: string): string {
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
 * Crisp typographic retailer emblem SVGs for lifestyle brands (fallback when a site
 * doesn't expose a high-res apple-touch-icon, and used offline in the sample bag).
 */
export function buildBrandLogoSvgDataUrl(name: string, origin?: string): string {
  const key = (origin ? domainToDisplayName(origin) : name).toLowerCase().replace(/[^a-z0-9]/g, '');

  const customMarks: Record<string, string> = {
    zara: `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" fill="#FFFFFF"/><text x="48" y="57" text-anchor="middle" fill="#181512" font-family="Georgia, Times New Roman, serif" font-size="31" font-weight="700" letter-spacing="-3.5">ZARA</text><line x1="18" y1="68" x2="78" y2="68" stroke="#181512" stroke-width="1.5" opacity="0.22"/></svg>`,
    uniqlo: `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" fill="#D12426"/><text x="48" y="42" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="22" font-weight="700" letter-spacing="2.2">UNI</text><text x="48" y="70" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="22" font-weight="700" letter-spacing="2.2">QLO</text></svg>`,
    nykaa: `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#E82C6A"/><stop offset="100%" stop-color="#A61D4C"/></linearGradient></defs><rect width="96" height="96" fill="url(#g)"/><text x="48" y="54" text-anchor="middle" fill="#FFFFFF" font-family="Georgia, serif" font-style="italic" font-size="40" font-weight="700">N</text><circle cx="67" cy="27" r="4.5" fill="#FFD3E2"/><text x="48" y="76" text-anchor="middle" fill="#FFE6EE" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="11" font-weight="600" letter-spacing="2.4">NYKAA</text></svg>`,
    minimalist: `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" fill="#181816"/><rect x="10" y="10" width="76" height="76" fill="none" stroke="#F6F3EC" stroke-width="1.5" opacity="0.22"/><text x="48" y="55" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="30" font-weight="600" letter-spacing="-1">Mi.</text><rect x="28" y="67" width="40" height="2" fill="#8AB8A7"/></svg>`,
    nike: `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" fill="#1B2834"/><text x="48" y="51" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-style="italic" font-size="25" font-weight="800" letter-spacing="0.5">NIKE</text><path d="M22 65 Q42 71 76 58 Q48 76 22 65Z" fill="#DCE5EC"/></svg>`,
    sephora: `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" fill="#161514"/><rect x="14" y="0" width="10" height="96" fill="#FFFFFF" opacity="0.92"/><rect x="43" y="0" width="10" height="96" fill="#FFFFFF" opacity="0.92"/><rect x="72" y="0" width="10" height="96" fill="#FFFFFF" opacity="0.92"/><path d="M48 22 C60 40, 60 56, 48 74 C36 56, 36 40, 48 22Z" fill="#161514" stroke="#FFFFFF" stroke-width="3"/></svg>`,
    myntra: `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" fill="#FFFFFF"/><path d="M20 70 L36 28 L48 54 L60 28 L76 70" fill="none" stroke="#E83E6B" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    ajio: `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" fill="#233C4B"/><text x="48" y="57" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="25" font-weight="600" letter-spacing="3">AJIO</text></svg>`,
    tira: `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" fill="#6F2343"/><text x="48" y="58" text-anchor="middle" fill="#FFF4F8" font-family="Georgia, serif" font-size="28" font-weight="600" letter-spacing="2">tira</text></svg>`,
    hm: `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" fill="#FFFFFF"/><text x="48" y="58" text-anchor="middle" fill="#C92127" font-family="Georgia, serif" font-style="italic" font-size="30" font-weight="700">H&amp;M</text></svg>`,
    glossier: `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" fill="#FCEBF0"/><text x="48" y="61" text-anchor="middle" fill="#1F1B16" font-family="Georgia, serif" font-style="italic" font-size="44" font-weight="700">G.</text></svg>`,
    aesop: `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" fill="#332E28"/><text x="48" y="57" text-anchor="middle" fill="#F2EBE0" font-family="Georgia, serif" font-size="26" font-weight="500" letter-spacing="0.5">Aēsop</text></svg>`,
  };

  if (customMarks[key]) {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(customMarks[key]!)}`;
  }

  return buildMonogramSvgDataUrl(name, origin ? pickMonogramColor(origin) : '#3a342c');
}

export function buildMonogramSvgDataUrl(name: string, bgColor: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials =
    words.length >= 2
      ? `${words[0]!.charAt(0)}${words[1]!.charAt(0)}`.toUpperCase()
      : (words[0] ?? 'S').slice(0, 2).toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" rx="22" fill="${bgColor}"/><rect x="8" y="8" width="80" height="80" rx="16" fill="none" stroke="#FFFDF9" stroke-opacity="0.18" stroke-width="1.5"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#FFFDF9" font-family="Plus Jakarta Sans, system-ui, sans-serif" font-size="36" font-weight="600" letter-spacing="-0.03em">${escapeXml(initials)}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function escapeXml(str: string): string {
  return str.replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case "'": return '&apos;';
      default: return '&quot;';
    }
  });
}

/**
 * Pick best local icon URL from document `<link>` elements (never leaks browsing data to third parties).
 */
export function extractBestLogoUrl(doc: Document, origin: string, orgLogoUrl?: string | null): string | null {
  const candidates: Array<{ url: string; score: number }> = [];

  if (orgLogoUrl) {
    const resolved = resolveUrl(orgLogoUrl, origin);
    if (resolved) candidates.push({ url: resolved, score: 110 });
  }

  const links = Array.from(doc.querySelectorAll('link[rel]'));
  for (const link of links) {
    const rel = (link.getAttribute('rel') || '').toLowerCase();
    const href = link.getAttribute('href');
    if (!href) continue;
    const resolved = resolveUrl(href, origin);
    if (!resolved) continue;

    const sizes = link.getAttribute('sizes') || '';
    const sizeMatch = sizes.match(/(\d+)\s*x\s*(\d+)/i);
    const dim = sizeMatch ? Math.max(Number(sizeMatch[1]), Number(sizeMatch[2])) : 0;

    if (rel.includes('apple-touch-icon')) {
      candidates.push({ url: resolved, score: 100 + Math.min(dim, 180) });
    } else if (rel.includes('icon')) {
      const isSvg = resolved.toLowerCase().endsWith('.svg') || link.getAttribute('type') === 'image/svg+xml';
      candidates.push({ url: resolved, score: isSvg ? 95 : 40 + Math.min(dim, 128) });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.url ?? null;
}

export function resolveUrl(href: string, base: string): string | null {
  try {
    if (href.startsWith('data:')) return href;
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}
