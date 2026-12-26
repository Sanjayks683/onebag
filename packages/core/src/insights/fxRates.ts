import type { CurrencyCode, FxRatesCache } from '../schema.ts';

/** Static offline fallback FX rates relative to 1 USD (updated manually when online if desired). */
export const DEFAULT_FX_RATES_PER_USD: Record<CurrencyCode, number> & Record<string, number> = {
  USD: 1,
  INR: 84.5,
  EUR: 0.92,
  GBP: 0.79,
  AED: 3.67,
  JPY: 154,
  // Store currencies that can't be picked for display but still have to add up in the totals
  CAD: 1.38,
  AUD: 1.52,
  NZD: 1.68,
  SGD: 1.33,
  HKD: 7.8,
  CHF: 0.87,
  KRW: 1370,
  PLN: 3.95,
  SEK: 10.4,
  NOK: 10.8,
  DKK: 6.87,
  SAR: 3.75,
  QAR: 3.64,
  KWD: 0.307,
  BHD: 0.376,
  OMR: 0.385,
  JOD: 0.709,
  TND: 3.12,
  IDR: 15800,
  VND: 25300,
  BRL: 5.75,
  TRY: 34.5,
  ARS: 990,
  CLP: 950,
  COP: 4350,
};

const CORE_FX_CURRENCIES = ['INR', 'EUR', 'GBP'] as const;
const MIN_VALID_RATE = 0.0001;
const MAX_VALID_RATE = 1_000_000;
const FX_TIMEOUT_MS = 8000;

const FX_PROVIDERS: ReadonlyArray<{ url: string; source: string; baseField: 'base_code' | 'base' }> = [
  { url: 'https://open.er-api.com/v6/latest/USD', source: 'open.er-api.com', baseField: 'base_code' },
  { url: 'https://api.frankfurter.dev/v1/latest?base=USD', source: 'frankfurter.dev', baseField: 'base' },
];

let runtimeFxRates: Record<string, number> | null = null;

function isValidRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > MIN_VALID_RATE && value < MAX_VALID_RATE;
}

/**
 * Strictly validate an untrusted USD-based FX rate map.
 * Keeps valid 3-letter ISO currency entries with finite rates in `(0.0001, 1_000_000)`,
 * ensures `USD: 1`, and requires at least core currencies (`INR`, `EUR`, `GBP`).
 */
export function validateFxRates(raw: unknown): Record<string, number> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length === 0) return null;

  const clean: Record<string, number> = {};
  for (const [rawKey, rawVal] of entries) {
    const code = rawKey.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) continue;
    if (code === 'USD') {
      if (!isValidRate(rawVal)) return null;
      clean.USD = 1;
      continue;
    }
    if (isValidRate(rawVal)) {
      clean[code] = rawVal;
    }
  }

  clean.USD = 1;
  for (const required of CORE_FX_CURRENCIES) {
    if (!(required in clean)) return null;
  }
  return clean;
}

/**
 * Set or clear the module-level runtime FX map.
 * Validated live USD-based rates are layered over `DEFAULT_FX_RATES_PER_USD` so all offline
 * currencies stay available; passing `null` (or invalid data) reverts to offline fallback rates.
 */
export function setRuntimeFxRates(rates: Record<string, number> | null): void {
  if (rates === null) {
    runtimeFxRates = null;
    return;
  }
  const validated = validateFxRates(rates);
  if (!validated) {
    runtimeFxRates = null;
    return;
  }
  runtimeFxRates = {
    ...DEFAULT_FX_RATES_PER_USD,
    ...validated,
    USD: 1,
  };
}

/** Active USD-based FX map (live rates layered over static defaults when set, otherwise static defaults). */
export function getActiveFxRates(): Record<string, number> {
  return runtimeFxRates ?? DEFAULT_FX_RATES_PER_USD;
}

/** True when validated live FX rates are currently active at runtime. */
export function isUsingLiveFxRates(): boolean {
  return runtimeFxRates !== null;
}

/**
 * Fetch fresh USD-based exchange rates from zero-API-key public endpoints with strict privacy
 * (`credentials: 'omit'`, `cache: 'no-store'`, 8s timeout). Never throws; returns `null` on failure.
 */
export async function fetchOpenFxRates(fetchImpl?: typeof fetch): Promise<FxRatesCache | null> {
  const fetcher = fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined);
  if (typeof fetcher !== 'function') return null;

  for (const provider of FX_PROVIDERS) {
    try {
      const init: RequestInit = {
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
      };
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
        init.signal = AbortSignal.timeout(FX_TIMEOUT_MS);
      }
      const res = await fetcher(provider.url, init);
      if (!res || !res.ok) continue;

      const data = (await res.json()) as Record<string, unknown> | null;
      if (!data || typeof data !== 'object' || Array.isArray(data)) continue;

      const baseRaw = data[provider.baseField];
      if (baseRaw !== undefined && String(baseRaw).trim().toUpperCase() !== 'USD') continue;

      const validated = validateFxRates(data.rates);
      if (!validated) continue;

      return {
        base: 'USD',
        rates: validated,
        updatedAt: Date.now(),
        source: provider.source,
      };
    } catch {
      // Fall through cleanly to the next provider or return null
    }
  }

  return null;
}
