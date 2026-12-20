import { monogramPalette } from '@onebag/tokens';
import { stableHash } from '../schema.ts';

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

export function buildMonogramSvgDataUrl(name: string, bgColor: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials =
    words.length >= 2
      ? `${words[0]!.charAt(0)}${words[1]!.charAt(0)}`.toUpperCase()
      : (words[0] ?? 'S').slice(0, 2).toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" rx="22" fill="${bgColor}"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#FFFDF9" font-family="Plus Jakarta Sans, system-ui, sans-serif" font-size="38" font-weight="600" letter-spacing="-0.03em">${escapeXml(initials)}</text></svg>`;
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
