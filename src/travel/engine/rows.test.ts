import { describe, expect, it } from 'vitest';
import { applyAssumptionOverrides, ASSUMPTIONS } from './assumptions';
import { chooseRows, isExpired, upperReferences } from './rows';
import { TODAY, bench, makeDoc } from './fixtures';
import type { BenchmarkRow } from './types';

const hotel = (p: Partial<BenchmarkRow> = {}) =>
  bench({ category: 'accommodation', subcategory: 'budget_hotel', unit_type: 'per_room_per_night', ...p });
const pick = (rows: BenchmarkRow[], style: 'budget' | 'comfort' | 'luxury' = 'budget', start = '2027-01-10') =>
  chooseRows(makeDoc({ benchmarks: rows }), 'accommodation', 'budget_hotel', style, start, TODAY);

describe('chooseRows', () => {
  it('prefers the style itself to "any"', () => {
    const any = hotel(), exact = hotel({ travel_style: 'budget' });
    expect(pick([any, exact])).toMatchObject({ status: 'ok', adult: { id: exact.id } });
    expect(pick([any, exact], 'comfort')).toMatchObject({ status: 'ok', adult: { id: any.id } });
  });
  it('never uses a row of another style', () => {
    expect(pick([hotel({ travel_style: 'luxury' })], 'budget')).toEqual({ status: 'none', reason: 'no_rows' });
  });
  it('prefers a season containing the start date to an all-year row', () => {
    const allYear = hotel(), winter = hotel({ season_from: '11-01', season_to: '02-28' });
    expect(pick([allYear, winter], 'budget', '2027-01-10')).toMatchObject({ adult: { id: winter.id } });
    expect(pick([allYear, winter], 'budget', '2027-06-10')).toMatchObject({ adult: { id: allYear.id } });
  });
  it('never uses another season\'s row: "no benchmark for these dates"', () => {
    expect(pick([hotel({ season_from: '11-01', season_to: '02-28' })], 'budget', '2027-06-10')).toEqual({ status: 'none', reason: 'no_rows_for_dates' });
  });
  it('ranks style before season', () => {
    const exactAllYear = hotel({ travel_style: 'budget' }), anyWinter = hotel({ season_from: '11-01', season_to: '02-28' });
    expect(pick([anyWinter, exactAllYear])).toMatchObject({ adult: { id: exactAllYear.id } });
  });
  it('never chooses an official maximum or an expired row', () => {
    const ceiling = bench({ category: 'accommodation', subcategory: 'budget_hotel', unit_type: 'per_room_per_night', basis: 'ceiling', amount_typical_minor: null, amount_high_minor: 900000 });
    const expired = hotel({ valid_until: '2026-11-29' });
    expect(pick([ceiling, expired])).toEqual({ status: 'none', reason: 'no_rows' });
    expect(pick([hotel({ valid_until: TODAY })])).toMatchObject({ status: 'ok' });   // valid through its last day
    expect(isExpired({ valid_until: null }, TODAY)).toBe(false);
  });
  it('returns a child row beside the adult row', () => {
    const adult = bench({ category: 'food', subcategory: 'mid_range', unit_type: 'per_person_per_day', applies_to: 'adult' });
    const any = bench({ category: 'food', subcategory: 'mid_range', unit_type: 'per_person_per_day' });
    const child = bench({ category: 'food', subcategory: 'mid_range', unit_type: 'per_person_per_day', applies_to: 'child' });
    const got = chooseRows(makeDoc({ benchmarks: [any, child, adult] }), 'food', 'mid_range', 'comfort', '2027-01-10', TODAY);
    expect(got).toMatchObject({ status: 'ok', adult: { id: adult.id }, child: { id: child.id } });
  });
  it('a level held for review with nothing served is "under review"', () => {
    const doc = makeDoc({ under_review: [{ category: 'accommodation', subcategory: 'budget_hotel' }] });
    expect(chooseRows(doc, 'accommodation', 'budget_hotel', 'budget', '2027-01-10', TODAY)).toEqual({ status: 'under_review' });
  });
  it('does not depend on the order of the list', () => {
    const a = hotel({ id: 'bm-a' }), b = hotel({ id: 'bm-b' });
    expect(pick([a, b])).toMatchObject({ adult: { id: 'bm-a' } });
    expect(pick([b, a])).toMatchObject({ adult: { id: 'bm-a' } });
  });
});

describe('upperReferences', () => {
  const ceiling = (p: Partial<BenchmarkRow> = {}) => bench({
    category: 'accommodation', subcategory: 'upper_reference', unit_type: 'per_room_per_night', basis: 'ceiling',
    amount_typical_minor: null, amount_high_minor: 18200, currency_code: 'XTS', source_edition: 'November 2026', source_effective_date: '2026-10-01', ...p,
  });
  it('returns the row whose season contains the start date: lodging beside accommodation, meals beside food', () => {
    const winter = ceiling({ season_from: '11-01', season_to: '02-28', amount_high_minor: 25000 });
    const summer = ceiling({ season_from: '03-01', season_to: '10-31' });
    const meals = ceiling({ category: 'food', unit_type: 'per_person_per_day', amount_high_minor: 9500 });
    const refs = upperReferences(makeDoc({ benchmarks: [summer, winter, meals] }), '2027-01-10', TODAY);
    expect(refs).toHaveLength(2);
    expect(refs.find((r) => r.category === 'accommodation')).toMatchObject({ kind: 'lodging', benchmarkId: winter.id, amountMinor: 25000, currency: 'XTS', exponent: 2, sourceEdition: 'November 2026' });
    expect(refs.find((r) => r.category === 'food')).toMatchObject({ kind: 'meals_and_incidentals', benchmarkId: meals.id, amountMinor: 9500 });
  });
  it('leaves out an expired row and a row for another season', () => {
    expect(upperReferences(makeDoc({ benchmarks: [ceiling({ valid_until: '2026-01-01' }), ceiling({ season_from: '03-01', season_to: '10-31' })] }), '2027-01-10', TODAY)).toEqual([]);
  });
});

describe('assumptions', () => {
  it('has one home, with the values of section 19', () => {
    expect(ASSUMPTIONS.rides_per_person_per_day.value).toBe(2);
    expect(ASSUMPTIONS.airport_journeys_per_person.value).toBe(2);
    expect(ASSUMPTIONS.participants_per_activity.value).toBe('all');
    expect(ASSUMPTIONS.people_per_vehicle.value).toBe(4);
    expect(ASSUMPTIONS.room_occupancy.value).toBe(2);
    for (const a of Object.values(ASSUMPTIONS)) expect(a.label.length).toBeGreaterThan(10);
  });
  it('applies a user change, and ignores anything that is not a whole number in range', () => {
    const a = applyAssumptionOverrides({ rides_per_person_per_day: 4, people_per_vehicle: 0, room_occupancy: 2.5, airport_journeys_per_person: null });
    expect(a.rides_per_person_per_day).toMatchObject({ value: 4, overridden: true });
    expect(a.people_per_vehicle).toMatchObject({ value: 4, overridden: false });
    expect(a.room_occupancy).toMatchObject({ value: 2, overridden: false });
    expect(a.airport_journeys_per_person).toMatchObject({ value: 2, overridden: false });
    expect(applyAssumptionOverrides(null).participants_per_activity.value).toBe('all');
  });
});
