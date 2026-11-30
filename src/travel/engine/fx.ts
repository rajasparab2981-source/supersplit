// The money rule, step 1 (plan 5.5) and the rate rules (plan 5.7).
//
//   unit_inr_paise = round(amount_minor x 10^(2 - exponent) / rate)
//
// where rate is "units of the quote currency for 1 INR". The unit price is
// converted ONCE; quantities are applied afterwards. A rupee figure needs no
// rate. A missing rate is never zero and never NaN: it is a typed
// "rate unavailable" answer and the line is left out of the total.

import { daysBetween } from './dates';
import type { CurrencyRow, RatesDoc } from './types';

/** By rate date: older than this is labelled stale ... */
export const RATE_STALE_AFTER_DAYS = 3;
/** ... and older than this cannot be used at all. */
export const RATE_UNAVAILABLE_AFTER_DAYS = 30;

export interface UsableRate {
  status: 'ok' | 'stale';
  rate: number; rateDate: string;
  /** The stored row to cite as rate_id at hand-off. */
  rateId: number | string;
  ageDays: number;
}
export interface RateUnavailable { status: 'unavailable'; reason: 'missing' | 'too_old' | 'unknown_currency' }
export type RateLookup = UsableRate | RateUnavailable;

/** The latest usable rate for a currency: dated today or earlier, a real positive number. */
export function pickRate(currency: string, rates: RatesDoc | null | undefined, today: string): RateLookup {
  let best: UsableRate | null = null;
  for (const r of rates?.rates ?? []) {
    if (r.quote !== currency) continue;
    const rate = typeof r.rate === 'string' ? Number(r.rate) : r.rate;
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) continue;
    const age = daysBetween(r.rate_date, today);
    if (age == null || age < 0) continue;   // not a date, or dated in the future
    if (!best || age < best.ageDays) best = { status: 'ok', rate, rateDate: r.rate_date.slice(0, 10), rateId: r.id, ageDays: age };
  }
  if (!best) return { status: 'unavailable', reason: 'missing' };
  if (best.ageDays > RATE_UNAVAILABLE_AFTER_DAYS) return { status: 'unavailable', reason: 'too_old' };
  if (best.ageDays > RATE_STALE_AFTER_DAYS) best.status = 'stale';
  return best;
}

/** The money rule itself. `rate` must be a positive number. */
export function convertUnit(amountMinor: number, exponent: number, rate: number): number {
  // Multiply or divide by a whole power of ten, so no fractional factor is introduced.
  const scaled = exponent <= 2 ? amountMinor * 10 ** (2 - exponent) : amountMinor / 10 ** (exponent - 2);
  return Math.round(scaled / rate);
}

export interface ConvertedOk {
  ok: true;
  /** INR paise. */
  unitInrMinor: number;
  exponent: number;
  /** All null for a rupee figure: it needs no rate. */
  rate: number | null; rateDate: string | null; rateId: number | string | null;
  stale: boolean;
}
export interface ConvertedUnavailable { ok: false; reason: RateUnavailable['reason'] }
export type Converted = ConvertedOk | ConvertedUnavailable;

/** A published amount in any currency -> INR paise, or a typed "rate unavailable". */
export function toInrPaise(amountMinor: number, currency: string, currencies: CurrencyRow[], rates: RatesDoc | null | undefined, today: string): Converted {
  if (currency === 'INR') return { ok: true, unitInrMinor: Math.round(amountMinor), exponent: 2, rate: null, rateDate: null, rateId: null, stale: false };
  const exponent = currencies.find((c) => c.code === currency)?.minor_exponent;
  if (exponent == null || !Number.isInteger(exponent)) return { ok: false, reason: 'unknown_currency' };
  const found = pickRate(currency, rates, today);
  if (found.status === 'unavailable') return { ok: false, reason: found.reason };
  const unit = convertUnit(amountMinor, exponent, found.rate);
  if (!Number.isFinite(unit)) return { ok: false, reason: 'missing' };
  return { ok: true, unitInrMinor: unit, exponent, rate: found.rate, rateDate: found.rateDate, rateId: found.rateId, stale: found.status === 'stale' };
}
