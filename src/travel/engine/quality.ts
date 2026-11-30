// Data-quality helpers for the admin import preview (plan 4.2 and 4.6).
//
// Pure mirrors of what the database enforces, so a preview can show a problem
// before anything is sent. The database stays the authority: these never
// replace its checks.

import { dateOnly, daysBetween } from './dates';
import type { Basis, BenchmarkCategory, UnitType } from './types';

/** The largest amount any column accepts, in minor units. */
export const MAX_AMOUNT_MINOR = 100_000_000_000;

export type DecimalResult =
  /** `minor` is null for an empty field: "no value", never zero. */
  | { ok: true; minor: number | null }
  | { ok: false; error: 'not_a_number' | 'negative' | 'too_many_decimals' | 'over_limit' };

/**
 * "3000.50" with exponent 2 -> 300050. Same rejections as
 * private.travel_to_minor: anything that is not a plain number, a negative
 * amount, more decimal places than the currency has, or over the limit.
 * Works on the digits, so no decimal is ever pushed through a float.
 */
export function decimalToMinor(text: string | null | undefined, exponent: number): DecimalResult {
  const t = (text ?? '').trim();
  if (t === '') return { ok: true, minor: null };
  if (t.startsWith('-')) return { ok: false, error: 'negative' };
  const m = /^([0-9]{1,15})(?:\.([0-9]{1,9}))?$/.exec(t);
  if (!m) return { ok: false, error: 'not_a_number' };
  const whole = m[1]!, frac = m[2] ?? '';
  if (frac.length > exponent) return { ok: false, error: 'too_many_decimals' };
  const minor = BigInt(whole + frac.padEnd(exponent, '0'));
  if (minor > BigInt(MAX_AMOUNT_MINOR)) return { ok: false, error: 'over_limit' };
  return { ok: true, minor: Number(minor) };
}

const UNITS_FOR_CATEGORY: Readonly<Record<BenchmarkCategory, readonly UnitType[]>> = {
  accommodation: ['per_room_per_night', 'per_person_per_night'],
  food: ['per_person_per_day'],
  local_transport: ['per_person_per_day', 'per_group_per_day', 'per_ride', 'per_journey'],
  activities: ['per_person_per_day', 'per_group_per_day', 'per_activity', 'per_group'],
  entry_levy: ['per_person'],
  insurance: ['per_person', 'per_person_per_day'],
  connectivity: ['per_person', 'per_person_per_day'],
  misc: ['per_person', 'per_person_per_day', 'per_group', 'per_trip'],
};

/** The units a category may use (travel_cost_benchmarks_unit_for_category). */
export const unitsForCategory = (category: BenchmarkCategory): readonly UnitType[] => UNITS_FOR_CATEGORY[category] ?? [];

export type UnitCheck = { ok: true } | { ok: false; reason: 'unknown_category' | 'unit_not_allowed' | 'dorm_unit' | 'ceiling_unit' | 'transfer_unit' | 'upper_reference_basis' };

/**
 * Is this unit allowed for this row? Mirrors the table constraints:
 *   * the unit list per category
 *   * a dorm bed is priced per person per night, every other room per room
 *   * an official accommodation maximum is always per room
 *   * an airport transfer is priced per journey
 *   * 'upper_reference' is used by official maximums and by nothing else
 */
export function unitAllowedForCategory(category: string, unit: string, row: { subcategory?: string | null; basis?: Basis | null } = {}): UnitCheck {
  const allowed = UNITS_FOR_CATEGORY[category as BenchmarkCategory];
  if (!allowed) return { ok: false, reason: 'unknown_category' };
  if (!allowed.includes(unit as UnitType)) return { ok: false, reason: 'unit_not_allowed' };
  const basis = row.basis ?? 'observed', sub = row.subcategory ?? null;
  if ((category === 'accommodation' || category === 'food') && sub != null && (sub === 'upper_reference') !== (basis === 'ceiling')) {
    return { ok: false, reason: 'upper_reference_basis' };
  }
  if (category === 'accommodation') {
    if (basis === 'ceiling') { if (unit !== 'per_room_per_night') return { ok: false, reason: 'ceiling_unit' }; }
    else if (sub != null && (sub === 'hostel_dorm_bed') !== (unit === 'per_person_per_night')) return { ok: false, reason: 'dorm_unit' };
  }
  if (category === 'local_transport' && sub === 'airport_transfer' && unit !== 'per_journey') return { ok: false, reason: 'transfer_unit' };
  return { ok: true };
}

/** Older than its re-check target (a missing or unreadable date counts as stale). */
export function isStale(checkedOn: string | null | undefined, targetDays: number, today: string): boolean {
  const age = daysBetween(dateOnly(checkedOn), today);
  return age == null || age > targetDays;
}

export type OutlierFlag = 'jump_over_50pct' | 'outside_0_2x_5x';

/**
 * A new figure against the current one, both in the same currency's minor
 * units (same arithmetic as private.travel_check_row). No current figure: no
 * flags here; the database then applies its first-figure sanity band.
 */
export function outlierFlags(amountMinor: number, currentMinor: number | null | undefined): OutlierFlag[] {
  if (currentMinor == null) return [];
  if (currentMinor === 0) return amountMinor > 0 ? ['jump_over_50pct'] : [];
  const flags: OutlierFlag[] = [];
  if (Math.abs(amountMinor - currentMinor) * 2 > currentMinor) flags.push('jump_over_50pct');
  if (amountMinor * 5 < currentMinor || amountMinor > currentMinor * 5) flags.push('outside_0_2x_5x');
  return flags;
}

export interface DuplicateKeyRow {
  destination?: string | null; category?: string | null; subcategory?: string | null; unit_type?: string | null;
  source?: string | null; observed_on?: string | null;
}
/** The natural key of an observation: place, category, subcategory, unit, source and date. */
export const duplicateKey = (r: DuplicateKeyRow): string =>
  [r.destination, r.category, r.subcategory, r.unit_type, r.source, r.observed_on].map((v) => (v ?? '').trim().toLowerCase()).join('|');

/**
 * Rows of a list that repeat an earlier row's key. Returns, for each repeat,
 * its index and the index of the first row with that key.
 */
export function findDuplicates<T>(rows: T[], keyOf: (row: T) => string = duplicateKey as (row: T) => string): { index: number; firstIndex: number }[] {
  const first = new Map<string, number>();
  const out: { index: number; firstIndex: number }[] = [];
  rows.forEach((row, index) => {
    const key = keyOf(row);
    const seen = first.get(key);
    if (seen == null) first.set(key, index); else out.push({ index, firstIndex: seen });
  });
  return out;
}
