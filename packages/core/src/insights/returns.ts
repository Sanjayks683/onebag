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

const REFUND_PROCESSING_RE =
  /\brefunds?\b[^.;!\n]{0,35}\b(?:processed|issued|credited|initiated|completed|settled|sent|transferred|received|take|takes|appear|reflect|reflects)\b[^.;!\n]{0,40}\b\d{1,3}(?:\s*[-–]\s*\d{1,3})?\s*(?:(?:business|working)\s+)?(?:days?|weeks?)\b/gi;
const REFUND_PROCESS_PREFIX_RE =
  /\b(?:process(?:ed|ing)?|issu(?:e|ed|ing)|credit(?:ed|ing)?|initiat(?:e|ed|ing))\s+(?:your\s+|a\s+|the\s+)?refunds?\b[^.;!\n]{0,35}\b\d{1,3}(?:\s*[-–]\s*\d{1,3})?\s*(?:(?:business|working)\s+)?(?:days?|weeks?)\b/gi;

const RETURN_MODIFIER = '(?:(?:easy|free|hassle[\\s-]?free|simple|no[\\s-]questions?|money[\\s-]?back)[\\s,-]*){0,3}';

/** "Free returns within 14 days", "7-day easy returns", "60 days to return", "2-week returns". Null when the page doesn't say. */
export function readReturnDays(text: string): number | null {
  const cleaned = text.replace(REFUND_PROCESSING_RE, ' ').replace(REFUND_PROCESS_PREFIX_RE, ' ');

  const dayMatch =
    cleaned.match(
      new RegExp(`\\b(\\d{1,3})[\\s-]*days?\\b[\\s-]*${RETURN_MODIFIER}(?:to\\s+)?(?:returns?|exchanges?|refunds?)\\b`, 'i'),
    ) ??
    cleaned.match(
      /\b(?:returns?|exchanges?|returned|refunds?)\b[^.\d]{0,50}\b(?:within|in|up to|for)\s+(\d{1,3})\s*(?:(?:business|working)\s+)?days?\b/i,
    );
  if (dayMatch) {
    const days = Number(dayMatch[1]);
    if (days >= 2 && days <= 120) return days;
  }

  const weekMatch =
    cleaned.match(
      new RegExp(`\\b(\\d{1,2})[\\s-]*weeks?\\b[\\s-]*${RETURN_MODIFIER}(?:to\\s+)?(?:returns?|exchanges?|refunds?)\\b`, 'i'),
    ) ??
    cleaned.match(
      /\b(?:returns?|exchanges?|returned|refunds?)\b[^.\d]{0,50}\b(?:within|in|up to|for)\s+(\d{1,2})\s*weeks?\b/i,
    );
  if (weekMatch) {
    const days = Number(weekMatch[1]) * 7;
    if (days >= 2 && days <= 120) return days;
  }

  return null;
}

