import { getItemLineTotalMinor, type CartItemRecord, type CurrencyCode, type ItemVariantLine } from '../schema.ts';
import { formatMoney } from '../extractors/price.ts';
import { domainToDisplayName, isPlaceholderOrigin } from '../extractors/logo.ts';
import { canonicalizeProductUrl, convertMinor } from './index.ts';

type PricedLine = Pick<ItemVariantLine, 'priceMinor' | 'addedPriceMinor'>;

/**
 * How far one unit's price has moved since the shopper added it: negative means cheaper now. Null when it hasn't
 * moved noticeably. With several sizes on one card, the size that moved most is the one worth mentioning.
 */
export function getPriceChangeMinor(item: Pick<CartItemRecord, 'priceMinor' | 'addedPriceMinor' | 'variants'>): number | null {
  const lines: PricedLine[] = item.variants && item.variants.length > 0 ? item.variants : [item];
  let biggest = 0;
  for (const { priceMinor, addedPriceMinor } of lines) {
    if (!addedPriceMinor || priceMinor <= 0) continue;
    const change = priceMinor - addedPriceMinor;
    // Under 1% is rounding or exchange-rate noise
    if (Math.abs(change) >= addedPriceMinor * 0.01 && Math.abs(change) > Math.abs(biggest)) biggest = change;
  }
  return biggest === 0 ? null : biggest;
}

/** A new price this far from the last one is almost always a misread page (a per-ml price, an instalment). */
export function isPlausiblePriceUpdate(previousMinor: number, nextMinor: number): boolean {
  if (nextMinor <= 0) return false;
  return previousMinor <= 0 || (nextMinor >= previousMinor * 0.2 && nextMinor <= previousMinor * 5);
}

/** The bag as a plain message for a friend. Personal notes stay out, and links lose their tracking parts. */
export function buildShareText(items: CartItemRecord[], displayCurrency: CurrencyCode): string {
  const lineTotal = (i: CartItemRecord) => convertMinor(getItemLineTotalMinor(i), i.currency, displayCurrency);
  const byStore = new Map<string, CartItemRecord[]>();
  for (const item of items) byStore.set(item.origin, [...(byStore.get(item.origin) ?? []), item]);

  const units = items.reduce((s, i) => s + i.quantity, 0);
  const total = items.reduce((s, i) => s + lineTotal(i), 0);
  const blocks = Array.from(byStore, ([origin, list]) =>
    [
      domainToDisplayName(origin),
      ...list.map((i) => {
        const details = [i.title, i.variantLabel, i.quantity > 1 ? `×${i.quantity}` : null].filter(Boolean).join(', ');
        const price = lineTotal(i) > 0 ? ` (${formatMoney(lineTotal(i), displayCurrency)})` : '';
        const link = isPlaceholderOrigin(i.productUrl) ? '' : `\n  ${canonicalizeProductUrl(i.productUrl)}`;
        return `• ${details}${price}${link}`;
      }),
    ].join('\n'),
  );
  return [`My bag: ${units} ${units === 1 ? 'item' : 'items'}, ${formatMoney(total, displayCurrency)}`, ...blocks].join('\n\n');
}
