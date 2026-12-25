import { CURRENCY_TOKEN_SOURCE, minorMultiplier } from './price.ts';

/**
 * Many stores have no official price data in their pages, only their own data with a dozen prices in it: list,
 * member, "best with coupon". Guessing which one counts would raise false alarms. So OneBag first finds the places
 * near the product's name that show the price it already knows, remembers those, and later reads the same places.
 */

const AROUND = 2500;
const BEFORE = 800;
const MAX_NAMES = 8;
const MAX_SPOTS = 12;

const SPOT_FIELD_RE = new RegExp(
  `"([A-Za-z_]\\w{1,40})" ?: ?"?(?:(?:${CURRENCY_TOKEN_SOURCE})\\s*)?(\\d[\\d,]*(?:\\.\\d+)?)(?:\\s*(?:${CURRENCY_TOKEN_SOURCE}))?"?(?=[ ,}\\]])`,
  'gi',
);

const tidy = (text: string): string =>
  text
    .replace(/\\+u0027|&#x?0*(?:39|27);|&apos;|’/gi, "'")
    .replace(/\\+u0026|&amp;/gi, '&')
    .replace(/\\+"|&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .replace(/": "/g, '":"');

interface Spot {
  /** Which mention of the name, which key after it, and how often that key came before: "0/price/1". */
  id: string;
  value: number;
}

function parseSpotNumber(raw: string): number {
  if (/^\d{1,3},\d{2}$/.test(raw)) return Number(raw.replace(',', '.'));
  return Number(raw.replace(/,/g, ''));
}

function* spotsNear(html: string, title: string): Generator<Spot> {
  const text = tidy(html);
  const plain = tidy(title).trim();
  if (plain.length < 6) return;
  // Only where the name stands as a value in the page's data, not in headings and descriptions
  const name = `:"${plain}"`;
  for (let at = text.indexOf(name), i = 0; at >= 0 && i < MAX_NAMES; at = text.indexOf(name, at + name.length), i += 1) {
    const seen = new Map<string, number>();
    for (const m of text.slice(Math.max(0, at - BEFORE), at + AROUND).matchAll(SPOT_FIELD_RE)) {
      const key = m[1]!;
      const n = seen.get(key) ?? 0;
      seen.set(key, n + 1);
      yield { id: `${i}/${key}/${n}`, value: parseSpotNumber(m[2]!) };
    }
  }
}

/** Places that show this price now. An amount written in hundredths is marked with "c". */
export function findPriceSpots(html: string, title: string, priceMinor: number, currency: string): string[] {
  const major = priceMinor / minorMultiplier(currency);
  // Reject zero or sub-unit quantities like 0.5
  if (major < 1) return [];
  const spots: string[] = [];
  for (const { id, value } of spotsNear(html, title)) {
    if (value === major) spots.push(id);
    else if (value === priceMinor && priceMinor !== major) spots.push(`${id}/c`);
    if (spots.length >= MAX_SPOTS) break;
  }
  return spots;
}

/** The price those places show now. Null when they are gone or don't clearly agree. */
export function readPriceSpots(html: string, title: string, spots: string[], currency: string, previousMinor: number): number | null {
  const now = new Map(Array.from(spotsNear(html, title), (s) => [s.id, s.value]));
  const votes = new Map<number, number>();
  let found = 0;
  for (const spot of spots) {
    const cents = spot.endsWith('/c');
    const value = now.get(cents ? spot.slice(0, -2) : spot);
    if (!value) continue;
    found += 1;
    const minor = Math.round(cents ? value : value * minorMultiplier(currency));
    votes.set(minor, (votes.get(minor) ?? 0) + 1);
  }
  const [best] = Array.from(votes).sort((a, b) => b[1] - a[1]);
  // Without a sale, the list price is the same number as the price. Once it isn't, the list price is what stayed behind
  const [lower, ...others] = Array.from(votes).filter(([price]) => price !== previousMinor);
  if (votes.has(previousMinor) && lower && others.length === 0 && lower[0] < previousMinor && lower[1] >= 2) return lower[0];
  // Most of them have to be there still, and two thirds have to say the same
  return best && found >= Math.ceil(spots.length / 2) && best[1] >= found * 0.66 ? best[0] : null;
}
