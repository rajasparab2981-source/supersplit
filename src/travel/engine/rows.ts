// Choosing the benchmark row (plan 5.4 as amended by section 19).
//
// For one (category, subcategory) the engine prices exactly ONE row per group
// of travellers. A row is usable only when:
//   * its style is the chosen style or 'any' (another style's row is never used)
//   * its season contains the trip's START date, or it is all-year
//     (another season's row is never used: "no benchmark for these dates")
//   * it is not an official maximum (basis 'ceiling'): those never enter a total
//   * it is not past valid_until, checked here against today because the
//     browser caches the document
// Ranking among usable rows: the style itself before 'any', then a season
// range before all-year, then 'adult' before 'any'.

import { daysBetween, seasonContains } from './dates';
import type { BenchmarkCategory, BenchmarkRow, EstimateInputsDoc, TravelStyle, UpperReference } from './types';

/** Past its end date. A row with no end date never expires. */
export function isExpired(row: { valid_until: string | null }, today: string): boolean {
  if (row.valid_until == null) return false;
  const left = daysBetween(today, row.valid_until);
  return left == null || left < 0;
}

const isServed = (row: BenchmarkRow) => row.verification_status === 'verified' || row.verification_status === 'unverified';
const hasSeason = (row: BenchmarkRow) => row.season_from != null || row.season_to != null;

function rank(row: BenchmarkRow, style: TravelStyle): number {
  return (row.travel_style === style ? 0 : 4) + (hasSeason(row) ? 0 : 2) + (row.applies_to === 'any' ? 1 : 0);
}
function best(rows: BenchmarkRow[], style: TravelStyle): BenchmarkRow | null {
  let pick: BenchmarkRow | null = null;
  for (const r of rows) {
    if (!pick) { pick = r; continue; }
    const a = rank(r, style), b = rank(pick, style);
    if (a < b || (a === b && r.id < pick.id)) pick = r;   // id breaks a tie, so the answer never depends on list order
  }
  return pick;
}

export type RowChoice =
  /** `adult` prices the adults (and the children too when `child` is null). */
  | { status: 'ok'; adult: BenchmarkRow | null; child: BenchmarkRow | null }
  /** Held for review with nothing served: "under review, no benchmark". */
  | { status: 'under_review' }
  /** `no_rows_for_dates`: figures exist, but none for the trip's dates. */
  | { status: 'none'; reason: 'no_rows' | 'no_rows_for_dates' };

export function chooseRows(
  doc: EstimateInputsDoc, category: BenchmarkCategory, subcategory: string,
  style: TravelStyle, startDate: string, today: string,
): RowChoice {
  const styled = doc.benchmarks.filter((r) =>
    r.category === category && r.subcategory === subcategory && r.basis !== 'ceiling' && r.amount_typical_minor != null
    && isServed(r) && !isExpired(r, today) && (r.travel_style === style || r.travel_style === 'any'));
  const usable = styled.filter((r) => seasonContains(r.season_from, r.season_to, startDate));

  const adult = best(usable.filter((r) => r.applies_to !== 'child'), style);
  const child = best(usable.filter((r) => r.applies_to === 'child'), style);
  if (adult || child) return { status: 'ok', adult, child };

  if (doc.under_review.some((u) => u.category === category && u.subcategory === subcategory)) return { status: 'under_review' };
  return { status: 'none', reason: styled.length > 0 ? 'no_rows_for_dates' : 'no_rows' };
}

/** The subcategory a selected activity id stands for, or null when that row is no longer served. */
export function activitySubcategory(doc: EstimateInputsDoc, benchmarkId: string, today: string): { subcategory: string; label: string | null } | null {
  const row = doc.benchmarks.find((r) => r.id === benchmarkId && r.category === 'activities' && r.basis !== 'ceiling');
  if (!row || isExpired(row, today)) return null;
  return { subcategory: row.subcategory, label: row.label };
}

/** Distinct subcategories that have a priced (non-ceiling) row in a category, in document order. */
export function subcategoriesOf(doc: EstimateInputsDoc, category: BenchmarkCategory): string[] {
  const seen: string[] = [];
  for (const r of doc.benchmarks) {
    if (r.category === category && r.basis !== 'ceiling' && !seen.includes(r.subcategory)) seen.push(r.subcategory);
  }
  return seen;
}

/**
 * Official maximums (section 19): shown beside the category line in every
 * style, in the currency published, never in a total. One per category and
 * subcategory: the row whose season contains the trip's start date.
 */
export function upperReferences(doc: EstimateInputsDoc, startDate: string, today: string): UpperReference[] {
  const groups = new Map<string, BenchmarkRow[]>();
  for (const r of doc.benchmarks) {
    if (r.basis !== 'ceiling' || r.amount_high_minor == null || !isServed(r) || isExpired(r, today)) continue;
    if (!seasonContains(r.season_from, r.season_to, startDate)) continue;
    const key = `${r.category}/${r.subcategory}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const out: UpperReference[] = [];
  for (const rows of groups.values()) {
    // A season range before all-year; id breaks a tie.
    const row = [...rows].sort((a, b) => Number(hasSeason(b)) - Number(hasSeason(a)) || (a.id < b.id ? -1 : 1))[0]!;
    out.push({
      category: row.category,
      kind: row.category === 'accommodation' ? 'lodging' : row.category === 'food' ? 'meals_and_incidentals' : 'other',
      benchmarkId: row.id, amountMinor: row.amount_high_minor!, currency: row.currency_code,
      exponent: doc.currencies.find((c) => c.code === row.currency_code)?.minor_exponent ?? null,
      unitType: row.unit_type, sourceId: row.source_id, sourceEdition: row.source_edition,
      sourceEffectiveDate: row.source_effective_date, observedOn: row.observed_on, label: row.label,
    });
  }
  return out;
}
