import type { CartItemRecord } from '../schema.ts';

const DAY = 24 * 60 * 60 * 1000;
/** Say something from this many days before the last day. */
export const REMIND_DAYS = 3;

const midnight = (time: number): number => new Date(time).setHours(0, 0, 0, 0);

/** Whole days until the last day to return it: 0 is today, negative is too late. Null without a date. */
export function daysToReturn(item: Pick<CartItemRecord, 'status' | 'returnBy' | 'deletedAt'>, now = Date.now()): number | null {
  if (item.status !== 'purchased' || item.deletedAt || !item.returnBy) return null;
  return Math.round((midnight(item.returnBy) - midnight(now)) / DAY);
}

export function isReturnDue(item: Pick<CartItemRecord, 'status' | 'returnBy' | 'deletedAt'>, now = Date.now()): boolean {
  const days = daysToReturn(item, now);
  return days !== null && days >= 0 && days <= REMIND_DAYS;
}

/** Counted from the day of buying. Most stores count from delivery, so the reminder is early rather than late. */
export function returnDeadline(boughtAt: number, days: number): number {
  return midnight(boughtAt) + days * DAY + DAY / 2;
}

/** "Free returns within 14 days", "7-day easy returns", "30 days return & exchange". Null when the page doesn't say. */
export function readReturnDays(text: string): number | null {
  const m =
    text.match(/\b(\d{1,3})[\s-]*days?\b[\s-]*(?:(?:easy|free|hassle[\s-]?free|simple|no[\s-]questions?|money[\s-]?back)[\s,-]*){0,3}(?:returns?|exchanges?|refunds?)\b/i) ??
    text.match(/\b(?:returns?|exchanges?|returned|refunds?)\b[^.\d]{0,50}\b(?:within|in|up to|for)\s+(\d{1,3})\s*days?\b/i);
  const days = m ? Number(m[1]) : 0;
  return days >= 2 && days <= 120 ? days : null;
}
