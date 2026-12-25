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

const UUID_SEG_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILE_EXT_RE = /\.(?:html?|php|aspx?|jsp)$/i;

function isTokenizedPathSegment(seg: string): boolean {
  if (!seg) return false;
  if (/^c1-[A-Za-z0-9._~-]+$/i.test(seg)) return true;
  if (UUID_SEG_RE.test(seg)) return true;
  if (seg.length < 16 || FILE_EXT_RE.test(seg)) return false;
  // Continuous hex, alphanumeric, base64, or dotted JWT-like token without word hyphens
  if (/^[A-Za-z0-9_+/=.]{16,}$/.test(seg)) return true;
  // Base64url-style token containing hyphens alongside digits/underscores/padding (exclude normal lowercase word slugs)
  if (
    /^[A-Za-z0-9._~+/=-]{16,}$/.test(seg) &&
    /[0-9_+/=]/.test(seg) &&
    !/(?:^|-)[a-z]{3,}-[a-z]{3,}(?:-|$)/.test(seg)
  ) {
    return true;
  }
  return false;
}

function redactTokenizedPath(pathname: string): string {
  return pathname
    .split('/')
    .map((seg) => (isTokenizedPathSegment(seg) ? '<token>' : seg))
    .join('/');
}

/**
 * The address without anything personal: no search part, tokenized cart/session segments redacted,
 * and nothing at all from pages that could carry an order, an account or a sign-in.
 */
export function reportAddress(rawUrl: string, kind: PageCheck['kind'] | null): string {
  try {
    const u = new URL(rawUrl);
    return kind === 'bag' || kind === 'product' ? `${u.origin}${redactTokenizedPath(u.pathname)}` : u.origin;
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
  const browserMatch =
    /(Edg|EdgA|EdgiOS)\/(\d+)/.exec(userAgent) ??
    /(Firefox|FxiOS)\/(\d+)/.exec(userAgent) ??
    /(Chrome|CriOS)\/(\d+)/.exec(userAgent);

  let name = 'Unknown browser';
  let version = '';
  if (browserMatch) {
    const rawBrand = browserMatch[1] ?? '';
    version = browserMatch[2] ?? '';
    if (rawBrand.startsWith('Edg')) name = 'Edge';
    else if (rawBrand === 'Firefox' || rawBrand === 'FxiOS') name = 'Firefox';
    else if (rawBrand === 'Chrome' || rawBrand === 'CriOS') name = 'Chrome';
  } else if (/Safari\//.test(userAgent)) {
    name = 'Safari';
    version = /Version\/(\d+)/.exec(userAgent)?.[1] ?? /Safari\/(\d+)/.exec(userAgent)?.[1] ?? '';
  }

  const system =
    (
      [
        ['iPadOS', /iPad/],
        ['iOS', /iPhone|iPod/],
        ['Android', /Android/],
        ['Windows', /Windows/],
        ['ChromeOS', /CrOS/],
        ['Mac', /Mac OS/],
        ['Linux', /Linux/],
      ] as Array<[string, RegExp]>
    ).find(([, re]) => re.test(userAgent))?.[0] ?? 'another system';

  return `${name} ${version} on ${system}`.replace(/\s+/g, ' ');
}

