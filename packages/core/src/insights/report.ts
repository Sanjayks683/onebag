/** What a page looked like to OneBag. Counts and yes/no only: no product names, no amounts, nothing about the shopper. */
export interface PageCheck {
  kind: 'bag' | 'product' | 'other';
  recognised: boolean;
  platform: string;
  /** Things in the bag as read from the page, and as the store itself says. Null when that isn't available. */
  rows: number;
  rowsWithQuantity: number;
  rowsWithPrice: number;
  heard: number | null;
  counter: number | null;
  found: { name: boolean; price: boolean; size: boolean };
}

export const REPORT_PROBLEMS = {
  add: "Items I add don't show up",
  change: "Changing or removing items isn't picked up",
  details: 'The price, size or name is wrong',
  other: 'Something else',
} as const;
export type ReportProblem = keyof typeof REPORT_PROBLEMS;

/**
 * The address without anything personal: no search part, and nothing at all from pages that could carry an order,
 * an account or a sign-in.
 */
export function reportAddress(rawUrl: string, kind: PageCheck['kind'] | null): string {
  try {
    const u = new URL(rawUrl);
    return kind === 'bag' || kind === 'product' ? `${u.origin}${u.pathname}` : u.origin;
  } catch {
    return 'unknown';
  }
}

/** Always in English, for whoever fixes it. */
export function buildStoreReport(input: { url: string; problem: ReportProblem; comment: string; page: PageCheck | null; unitsInOneBag: number; version: string; browser: string }): string {
  const { page } = input;
  const yes = (b: boolean) => (b ? 'yes' : 'no');
  return [
    'OneBag store report',
    `Store: ${reportAddress(input.url, page?.kind ?? null)}`,
    `Problem: ${REPORT_PROBLEMS[input.problem]}`,
    ...(input.comment.trim() ? [`Comment: ${input.comment.trim().slice(0, 500)}`] : []),
    ...(page
      ? [
          `Page: ${page.kind}, recognised as a store: ${yes(page.recognised)}, system: ${page.platform}`,
          ...(page.kind === 'product' ? [`Read from the page: name ${yes(page.found.name)}, price ${yes(page.found.price)}, size ${yes(page.found.size)}`] : []),
          `Bag on the page: ${page.rows} rows, ${page.rowsWithQuantity} with quantity, ${page.rowsWithPrice} with price`,
          `Bag according to the store: ${page.heard ?? 'not known'}, counter: ${page.counter ?? 'not found'}`,
        ]
      : ['Page: OneBag was not running on it']),
    `In OneBag from this store: ${input.unitsInOneBag}`,
    `OneBag ${input.version}, ${input.browser}`,
  ].join('\n');
}

/** "Chrome 159 on Windows": enough to try the same, without the full browser signature. */
export function describeBrowser(userAgent: string): string {
  const [, brand = '', version = ''] = /(Edg|EdgA|Firefox)\/(\d+)/.exec(userAgent) ?? /(Chrome)\/(\d+)/.exec(userAgent) ?? [];
  const name = brand.startsWith('Edg') ? 'Edge' : brand || 'Unknown browser';
  const system = [['Android', /Android/], ['Windows', /Windows/], ['ChromeOS', /CrOS/], ['Mac', /Mac OS/], ['Linux', /Linux/]].find(([, re]) => (re as RegExp).test(userAgent))?.[0] ?? 'another system';
  return `${name} ${version} on ${system as string}`.replace(/\s+/g, ' ');
}
