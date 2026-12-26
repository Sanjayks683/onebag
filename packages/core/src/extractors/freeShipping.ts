import { CURRENCY_TOKEN_SOURCE, minorMultiplier, parsePrice } from './price.ts';
import { getActiveFxRates } from '../insights/fxRates.ts';

export interface FreeShippingHint {
  thresholdMinor?: number;
  remainingMinor?: number;
  currency: string;
  qualified?: boolean;
}

const MAX_SCAN_CHARS = 8000;
const MAX_FREE_SHIPPING_USD = 2500;
const MIN_THRESHOLD_USD = 0.5;

const NUM_PART = String.raw`\d(?:[\d.,'’\u00a0\u202f]{0,14}\d)?`;
const SIGNED_AMOUNT = String.raw`(?<sign>[-−])?\s*(?<amt>(?:${CURRENCY_TOKEN_SOURCE})\s*${NUM_PART}|${NUM_PART}\s*(?:${CURRENCY_TOKEN_SOURCE}))`;

const SHIP_EN = String.raw`free\s+(?:standard\s+|express\s+|domestic\s+|ground\s+|economy\s+|uk\s+|us\s+)?(?:shipping|delivery|postage|p&p)`;
const SHIP_FR = String.raw`(?:la\s+)?livraison\s+(?:standard\s+|express\s+)?(?:gratuite|offerte)`;
const SHIP_ES = String.raw`(?:el\s+)?env[íi]o\s+(?:est[áa]ndar\s+|expr[ée]s\s+)?(?:gratis|gratuito)`;
const SHIP_ANY = `(?:${SHIP_EN}|${SHIP_FR}|${SHIP_ES})`;

const QUALIFIED_PATTERNS: readonly RegExp[] = [
  /*#__PURE__*/ new RegExp(
    String.raw`\b(?:you(?:['’]ve|\s+have)?\s+unlocked|you\s+qualify\s+for|your\s+(?:order|bag|cart)\s+qualifies\s+for|you\s+(?:got|get|earned))\s+${SHIP_EN}\b`,
    'i',
  ),
  /*#__PURE__*/ new RegExp(String.raw`\b${SHIP_EN}\s+(?:applied|unlocked|earned|activated)\b`, 'i'),
  /*#__PURE__*/ new RegExp(
    String.raw`\b(?:${SHIP_FR}\s+(?:d[ée]bloqu[ée]e|appliqu[ée]e|obtenue|acquise)|(?:vous|votre\s+commande)\s+b[ée]n[ée]ficie(?:z)?\s+de\s+la\s+livraison\s+(?:standard\s+|express\s+)?(?:gratuite|offerte))\b`,
    'i',
  ),
  /*#__PURE__*/ new RegExp(
    String.raw`\b(?:${SHIP_ES}\s+(?:desbloqueado|aplicado|conseguido|obtenido)|(?:calificas\s+para|tienes|tu\s+pedido\s+tiene)\s+${SHIP_ES})\b`,
    'i',
  ),
];

const NEGATED_BEFORE_RE = /\b(?:no|not|don['’]?t|do\s+not|doesn['’]?t|almost|nearly|never|no\s+longer|ne\s+b[ée]n[ée]ficie\w*|ne\s+pas)\s*$/i;

const REMAINING_PATTERNS: readonly RegExp[] = [
  // "add ₹350 more for free shipping", "spend $15.00 more to unlock free delivery", "only £12 more for free standard delivery"
  /*#__PURE__*/ new RegExp(
    String.raw`(?:^|[\s(.,!¡:;])(?:add|spend|shop\s+for|only|just|need|ajoutez|d[ée]pensez|plus\s+que|il\s+vous\s+manque|a[ñn]ade|agrega|gasta|solo|s[óo]lo|te\s+faltan)\s+(?:just\s+|only\s+|another\s+|an\s+extra\s+)?${SIGNED_AMOUNT}\s*(?:more|extra|de\s+plus|m[áa]s)?\s+(?:to\s+(?:unlock|get|qualify\s+for|enjoy|receive|reach)\s+|for\s+|towards?\s+|away\s+from\s+|pour\s+(?:b[ée]n[ée]ficier\s+de\s+|obtenir\s+|d[ée]bloquer\s+)?|para\s+(?:conseguir\s+|obtener\s+|desbloquear\s+)?)${SHIP_ANY}`,
    'i',
  ),
  // "₹499 away from free shipping", "$12.50 more for free delivery"
  /*#__PURE__*/ new RegExp(
    String.raw`${SIGNED_AMOUNT}\s+(?:(?:more\s+)?(?:away\s+from|short\s+of)\s+|more\s+(?:to\s+(?:unlock|get|qualify\s+for|enjoy|receive)\s+|for\s+)|left\s+(?:to\s+(?:unlock|get)\s+|for\s+))${SHIP_ANY}`,
    'i',
  ),
  // "free shipping is just $12 away"
  /*#__PURE__*/ new RegExp(String.raw`${SHIP_ANY}\s+(?:is\s+)?(?:just\s+|only\s+)?${SIGNED_AMOUNT}\s+away`, 'i'),
];

const THRESHOLD_PATTERNS: readonly RegExp[] = [
  // "free shipping on orders over ₹999", "free standard shipping above $50", "free delivery for orders ₹1,499+",
  // "envío gratis en pedidos superiores a 50 €", "livraison gratuite dès 60 €"
  /*#__PURE__*/ new RegExp(
    String.raw`${SHIP_ANY}\s+(?:(?:on|for)\s+(?:all\s+)?orders?\s+(?:over|above|of|worth|starting\s+at|from)?\s*|(?:over|above|from|starting\s+at|minimum|min\.?|when\s+you\s+spend)\s+|(?:en\s+(?:pedidos?|compras?)\s+(?:superiores?\s+a|mayores?\s+a|desde|de)?\s*)|(?:superiores?\s+a|mayores?\s+a|a\s+partir\s+de|desde)\s+|(?:pour\s+(?:toute\s+)?commandes?\s+(?:d[èe]s|[àa]\s+partir\s+de|au-dessus\s+de|de)?\s*)|(?:d[èe]s|[àa]\s+partir\s+de|au-dessus\s+de)\s+)${SIGNED_AMOUNT}(?:\s*\+|\s+or\s+more|\s+and\s+(?:up|above))?`,
    'i',
  ),
  // "free delivery ₹1,499+" (compact badge with explicit "+" or "or more")
  /*#__PURE__*/ new RegExp(String.raw`${SHIP_ANY}\s+${SIGNED_AMOUNT}\s*(?:\+|or\s+more|and\s+(?:up|above))`, 'i'),
  // "orders over $50 qualify for free shipping" / "dès 60 € livraison gratuite"
  /*#__PURE__*/ new RegExp(
    String.raw`(?:orders?\s+(?:over|above|of)\s+|spend\s+(?:over\s+)?|d[èe]s\s+|a\s+partir\s+de\s+)${SIGNED_AMOUNT}(?:\s*\+|\s+or\s+more|\s+and\s+up)?\s+(?:get|receive|enjoy|qualify\s+for|unlock|for|to\s+get|pour|para)?\s*${SHIP_ANY}`,
    'i',
  ),
];

function isSaneShippingAmount(priceMinor: number, currency: string, kind: 'threshold' | 'remaining'): boolean {
  if (!Number.isFinite(priceMinor) || priceMinor <= 0) return false;
  const mult = minorMultiplier(currency);
  const major = priceMinor / mult;
  if (!Number.isFinite(major) || major <= 0) return false;

  const rates = getActiveFxRates();
  const rate = rates[currency.toUpperCase()];
  if (rate && rate > 0) {
    const usd = major / rate;
    if (usd > MAX_FREE_SHIPPING_USD) return false;
    if (kind === 'threshold' && usd < MIN_THRESHOLD_USD) return false;
    return true;
  }
  return major <= 500_000;
}

function matchAmount(
  text: string,
  patterns: readonly RegExp[],
  fallbackCurrency: string,
  kind: 'threshold' | 'remaining',
): { amountMinor: number; currency: string } | null {
  for (const re of patterns) {
    const m = re.exec(text);
    if (!m?.groups?.amt) continue;
    if (m.groups.sign) return null;
    // Reject negative sign immediately before the matched amount token even when separated by no space
    const amtIndex = text.indexOf(m.groups.amt, m.index);
    if (amtIndex > 0 && /[-−]\s*$/.test(text.slice(Math.max(0, amtIndex - 3), amtIndex))) {
      return null;
    }
    const parsed = parsePrice(m.groups.amt, null, fallbackCurrency);
    if (!parsed) continue;
    if (!isSaneShippingAmount(parsed.priceMinor, parsed.currency, kind)) return null;
    return { amountMinor: parsed.priceMinor, currency: parsed.currency };
  }
  return null;
}

function isQualifiedText(text: string): boolean {
  for (const re of QUALIFIED_PATTERNS) {
    const m = re.exec(text);
    if (!m) continue;
    const before = text.slice(Math.max(0, m.index - 32), m.index);
    if (NEGATED_BEFORE_RE.test(before)) continue;
    return true;
  }
  return false;
}

/**
 * Extract free-shipping qualification, remaining spend needed, or order threshold from storefront
 * banner or cart copy. Rejects negative, zero, and absurd amounts cleanly.
 */
export function extractFreeShippingHint(text: string, fallbackCurrency: string): FreeShippingHint | null {
  if (!text || typeof text !== 'string') return null;
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, MAX_SCAN_CHARS);
  if (!clean) return null;

  const defaultCurrency = (fallbackCurrency || 'INR').trim().toUpperCase() || 'INR';

  const remaining = matchAmount(clean, REMAINING_PATTERNS, defaultCurrency, 'remaining');
  const threshold = remaining
    ? matchAmount(clean, THRESHOLD_PATTERNS.slice(0, 2), remaining.currency, 'threshold')
    : matchAmount(clean, THRESHOLD_PATTERNS, defaultCurrency, 'threshold');
  const qualified = !remaining && isQualifiedText(clean);

  if (!remaining && !threshold && !qualified) return null;

  const hint: FreeShippingHint = {
    currency: remaining?.currency ?? threshold?.currency ?? defaultCurrency,
  };
  if (threshold && (!remaining || threshold.currency === remaining.currency)) {
    hint.thresholdMinor = threshold.amountMinor;
  }
  if (remaining) {
    hint.remainingMinor = remaining.amountMinor;
  }
  if (qualified) {
    hint.qualified = true;
  }
  return hint;
}
