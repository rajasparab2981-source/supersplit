import { describe, expect, it } from 'vitest';
import { MAX_AMOUNT_MINOR, decimalToMinor, findDuplicates, isStale, outlierFlags, unitAllowedForCategory, unitsForCategory } from './quality';
import { TODAY } from './fixtures';

describe('decimalToMinor', () => {
  it('converts by the currency\'s decimals', () => {
    expect(decimalToMinor('3000.50', 2)).toEqual({ ok: true, minor: 300050 });
    expect(decimalToMinor('3000', 2)).toEqual({ ok: true, minor: 300000 });
    expect(decimalToMinor('3000.5', 2)).toEqual({ ok: true, minor: 300050 });
    expect(decimalToMinor('9000', 0)).toEqual({ ok: true, minor: 9000 });
    expect(decimalToMinor('12.345', 3)).toEqual({ ok: true, minor: 12345 });
    expect(decimalToMinor('0', 2)).toEqual({ ok: true, minor: 0 });
    expect(decimalToMinor('  42.10 ', 2)).toEqual({ ok: true, minor: 4210 });
    expect(decimalToMinor('276.78', 2)).toEqual({ ok: true, minor: 27678 });   // no float artefact
  });
  it('an empty field is "no value", not zero', () => {
    expect(decimalToMinor('', 2)).toEqual({ ok: true, minor: null });
    expect(decimalToMinor('   ', 2)).toEqual({ ok: true, minor: null });
    expect(decimalToMinor(null, 2)).toEqual({ ok: true, minor: null });
  });
  it('rejects what the database rejects', () => {
    for (const bad of ['abc', '1,000', '1e3', '.5', '5.', '+5', '₹500', '12.3.4', '1 000']) expect(decimalToMinor(bad, 2)).toEqual({ ok: false, error: 'not_a_number' });
    expect(decimalToMinor('-5', 2)).toEqual({ ok: false, error: 'negative' });
    expect(decimalToMinor('3000.505', 2)).toEqual({ ok: false, error: 'too_many_decimals' });
    expect(decimalToMinor('9000.5', 0)).toEqual({ ok: false, error: 'too_many_decimals' });
    expect(decimalToMinor('1000000000', 2)).toEqual({ ok: true, minor: MAX_AMOUNT_MINOR });
    expect(decimalToMinor('1000000000.01', 2)).toEqual({ ok: false, error: 'over_limit' });
    expect(decimalToMinor('100000000001', 0)).toEqual({ ok: false, error: 'over_limit' });
  });
});

describe('unitAllowedForCategory', () => {
  it('the unit list per category', () => {
    expect(unitsForCategory('food')).toEqual(['per_person_per_day']);
    expect(unitAllowedForCategory('food', 'per_person_per_day')).toEqual({ ok: true });
    expect(unitAllowedForCategory('food', 'per_room_per_night')).toEqual({ ok: false, reason: 'unit_not_allowed' });
    expect(unitAllowedForCategory('local_transport', 'per_ride')).toEqual({ ok: true });
    expect(unitAllowedForCategory('local_transport', 'per_activity')).toEqual({ ok: false, reason: 'unit_not_allowed' });
    expect(unitAllowedForCategory('activities', 'per_group')).toEqual({ ok: true });
    expect(unitAllowedForCategory('entry_levy', 'per_person')).toEqual({ ok: true });
    expect(unitAllowedForCategory('entry_levy', 'per_trip')).toEqual({ ok: false, reason: 'unit_not_allowed' });
    expect(unitAllowedForCategory('misc', 'per_trip')).toEqual({ ok: true });
    expect(unitAllowedForCategory('visa', 'per_person')).toEqual({ ok: false, reason: 'unknown_category' });   // visa is not a benchmark category
  });
  it('a dorm bed is per person per night; every other room is per room', () => {
    expect(unitAllowedForCategory('accommodation', 'per_person_per_night', { subcategory: 'hostel_dorm_bed' })).toEqual({ ok: true });
    expect(unitAllowedForCategory('accommodation', 'per_room_per_night', { subcategory: 'hostel_dorm_bed' })).toEqual({ ok: false, reason: 'dorm_unit' });
    expect(unitAllowedForCategory('accommodation', 'per_person_per_night', { subcategory: 'budget_hotel' })).toEqual({ ok: false, reason: 'dorm_unit' });
    expect(unitAllowedForCategory('accommodation', 'per_room_per_night', { subcategory: 'budget_hotel' })).toEqual({ ok: true });
  });
  it('official maximums: upper_reference only, and lodging always per room', () => {
    expect(unitAllowedForCategory('accommodation', 'per_room_per_night', { subcategory: 'upper_reference', basis: 'ceiling' })).toEqual({ ok: true });
    expect(unitAllowedForCategory('accommodation', 'per_person_per_night', { subcategory: 'upper_reference', basis: 'ceiling' })).toEqual({ ok: false, reason: 'ceiling_unit' });
    expect(unitAllowedForCategory('accommodation', 'per_room_per_night', { subcategory: 'upper_reference', basis: 'observed' })).toEqual({ ok: false, reason: 'upper_reference_basis' });
    expect(unitAllowedForCategory('food', 'per_person_per_day', { subcategory: 'mid_range', basis: 'ceiling' })).toEqual({ ok: false, reason: 'upper_reference_basis' });
    expect(unitAllowedForCategory('food', 'per_person_per_day', { subcategory: 'upper_reference', basis: 'ceiling' })).toEqual({ ok: true });
  });
  it('an airport transfer is per journey', () => {
    expect(unitAllowedForCategory('local_transport', 'per_journey', { subcategory: 'airport_transfer' })).toEqual({ ok: true });
    expect(unitAllowedForCategory('local_transport', 'per_ride', { subcategory: 'airport_transfer' })).toEqual({ ok: false, reason: 'transfer_unit' });
  });
});

describe('stale, outlier and duplicate checks', () => {
  it('stale against a freshness target', () => {
    expect(isStale('2026-09-01', 90, TODAY)).toBe(false);   // exactly 90 days
    expect(isStale('2026-08-31', 90, TODAY)).toBe(true);
    expect(isStale('2026-08-31T12:00:00Z', 90, TODAY)).toBe(true);
    expect(isStale(null, 90, TODAY)).toBe(true);            // a missing price date
  });
  it('more than 50 percent from the current figure', () => {
    expect(outlierFlags(150, 100)).toEqual([]);             // exactly 50 %
    expect(outlierFlags(151, 100)).toEqual(['jump_over_50pct']);
    expect(outlierFlags(50, 100)).toEqual([]);
    expect(outlierFlags(49, 100)).toEqual(['jump_over_50pct']);
  });
  it('outside 0.2x to 5x of the current figure, including a 100x slip', () => {
    expect(outlierFlags(500, 100)).toEqual(['jump_over_50pct']);
    expect(outlierFlags(501, 100)).toEqual(['jump_over_50pct', 'outside_0_2x_5x']);
    expect(outlierFlags(20, 100)).toEqual(['jump_over_50pct']);
    expect(outlierFlags(19, 100)).toEqual(['jump_over_50pct', 'outside_0_2x_5x']);
    expect(outlierFlags(300000, 3000)).toEqual(['jump_over_50pct', 'outside_0_2x_5x']);   // rupees typed as paise
  });
  it('nothing to compare against, and a current figure of zero', () => {
    expect(outlierFlags(100, null)).toEqual([]);
    expect(outlierFlags(100, 0)).toEqual(['jump_over_50pct']);
    expect(outlierFlags(0, 0)).toEqual([]);
  });
  it('finds rows that repeat a key within a list', () => {
    const row = (p: object) => ({ destination: 'testville', category: 'food', subcategory: 'mid_range', unit_type: 'per_person_per_day', source: 'test-source', observed_on: '2026-11-01', ...p });
    const rows = [row({}), row({ observed_on: '2026-11-02' }), row({ destination: ' Testville ' }), row({ source: 'other-source' }), row({})];
    expect(findDuplicates(rows)).toEqual([{ index: 2, firstIndex: 0 }, { index: 4, firstIndex: 0 }]);
    expect(findDuplicates([row({}), row({ category: 'activities' })])).toEqual([]);
    expect(findDuplicates(['a', 'b', 'a'], (s) => s)).toEqual([{ index: 2, firstIndex: 0 }]);
  });
});
