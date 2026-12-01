import { describe, expect, it } from 'vitest';
import { estimate } from '../../lib/tripPlan';
import { estimateTrip } from './estimate';
import { DEST_ID, TODAY, bench, fullSet, makeDoc, makeRates, makeRequest, run } from './fixtures';
import type { EstimateRequest, EstimateResult, TravelStyle } from './types';

// All amounts are artificial. Rupee figures are written in paise: 300000 = 3,000.00 rupees.
const FLIGHT = { mode: 'flight', amountMinor: 1000000, per: 'person' } as const;
const req = (p: Partial<EstimateRequest> = {}) => makeRequest({ gettingThere: FLIGHT, ...p });
const line = (r: EstimateResult, style: TravelStyle, key: string) => {
  const l = r.styles[style].lines.find((x) => x.key === key);
  if (!l) throw new Error(`no line ${key} in ${style}`);
  return l;
};
const keys = (r: EstimateResult, style: TravelStyle) => r.styles[style].lines.map((l) => l.key);
const sumOfLines = (r: EstimateResult, style: TravelStyle) => r.styles[style].lines.reduce((t, l) => t + (l.totalMinor ?? 0), 0);

describe('calculation', () => {
  it('one traveller', () => {
    const r = run(req(), makeDoc({ benchmarks: fullSet() }));
    const b = r.styles.budget;
    expect(r.trip).toMatchObject({ days: 7, nights: 6, travellers: 1, nominalDates: false });
    expect(line(r, 'budget', 'getting_there')).toMatchObject({ status: 'user', unitType: 'per_person', quantity: 1, people: 1, days: 1, totalMinor: 1000000, section: 'transport' });
    expect(line(r, 'budget', 'accommodation')).toMatchObject({ status: 'benchmark', unitType: 'per_room_per_night', unitPriceMinor: 300000, quantity: 1, people: 1, days: 6, totalMinor: 1800000, section: 'stay' });
    expect(line(r, 'budget', 'food')).toMatchObject({ status: 'benchmark', unitType: 'per_person_per_day', quantity: 1, people: 1, days: 7, totalMinor: 350000, section: 'food' });
    expect(b.categoryTotals).toEqual({ getting_there: 1000000, accommodation: 1800000, food: 350000 });
    expect(b.subtotalMinor).toBe(3150000);
    expect(b.contingencyMinor).toBe(315000);
    expect(b.totalMinor).toBe(3465000);
    expect(b.perPersonMinor).toBe(3465000);
    expect(b.perPersonPerDayMinor).toBe(495000);
    expect(b.partial).toBe(false);
  });

  it('several travellers: per person and per day', () => {
    const r = run(req({ adults: 4 }), makeDoc({ benchmarks: fullSet() }));
    const b = r.styles.budget;
    expect(line(r, 'budget', 'getting_there').totalMinor).toBe(4000000);
    expect(line(r, 'budget', 'food')).toMatchObject({ people: 4, days: 7, totalMinor: 1400000 });
    expect(b.subtotalMinor).toBe(9000000);
    expect(b.totalMinor).toBe(9900000);
    expect(b.perPersonMinor).toBe(2475000);             // 9,900,000 / 4
    expect(b.perPersonPerDayMinor).toBe(353571);        // 9,900,000 / (4 x 7) = 353,571.43
  });

  it("the brief's example: 4 travellers, 2 rooms, 3,000 a room, 6 nights = 36,000 rupees", () => {
    const r = run(req({ adults: 4, roomSharing: 'shared' }), makeDoc({ benchmarks: fullSet() }));
    expect(line(r, 'budget', 'accommodation')).toMatchObject({ unitPriceMinor: 300000, quantity: 2, people: 1, days: 6, totalMinor: 3600000 });
  });

  it('several rooms: own, shared, family, and the user\'s own count', () => {
    const doc = makeDoc({ benchmarks: fullSet() });
    const rooms = (p: Partial<EstimateRequest>) => line(run(req({ adults: 5, ...p }), doc), 'budget', 'accommodation').quantity;
    expect(rooms({ roomSharing: 'own' })).toBe(5);
    expect(rooms({ roomSharing: 'shared' })).toBe(3);    // ceil(5 / 2), occupancy from the row
    expect(rooms({ roomSharing: 'family' })).toBe(1);
    expect(rooms({ roomSharing: 'own', rooms: 4 })).toBe(4);
    expect(rooms({})).toBe(3);                           // nothing chosen: the sharing rule
  });

  it('shared rooms take the occupancy from the row, else from the assumption (and say so)', () => {
    const hotel = (occupancy: number | null) => [bench({ category: 'accommodation', subcategory: 'budget_hotel', unit_type: 'per_room_per_night', amount_typical_minor: 300000, occupancy })];
    const fromRow = run(req({ adults: 5 }), makeDoc({ benchmarks: hotel(3) }));
    expect(line(fromRow, 'budget', 'accommodation')).toMatchObject({ quantity: 2, assumptionKeys: [] });
    expect(fromRow.assumptions.map((a) => a.key)).not.toContain('room_occupancy');
    const assumed = run(req({ adults: 5 }), makeDoc({ benchmarks: hotel(null) }));
    expect(line(assumed, 'budget', 'accommodation')).toMatchObject({ quantity: 3, assumptionKeys: ['room_occupancy'] });
    expect(assumed.assumptions).toContainEqual({ key: 'room_occupancy', value: 2, label: 'People per shared room', overridden: false });
    const changed = run(req({ adults: 5, assumptions: { room_occupancy: 5 } }), makeDoc({ benchmarks: hotel(null) }));
    expect(line(changed, 'budget', 'accommodation').quantity).toBe(1);
  });

  it('dorm beds: 4 x 800 x 6 = 19,200 rupees, and rooms are ignored', () => {
    const dorm = bench({ category: 'accommodation', subcategory: 'hostel_dorm_bed', unit_type: 'per_person_per_night', amount_typical_minor: 80000 });
    const r = run(req({ adults: 4, rooms: 9, roomSharing: 'own', levels: { budget: { accommodation: 'hostel_dorm_bed' } } }), makeDoc({ benchmarks: [...fullSet(), dorm] }));
    expect(line(r, 'budget', 'accommodation')).toMatchObject({ unitType: 'per_person_per_night', quantity: 1, people: 4, days: 6, totalMinor: 1920000 });
    expect(r.styles.budget.levels.accommodation).toBe('hostel_dorm_bed');
  });

  it('day trip: no accommodation line, and accommodation is not required', () => {
    const r = run(req({ startDate: '2027-01-10', endDate: '2027-01-10' }), makeDoc({ benchmarks: fullSet() }));
    expect(r.trip).toMatchObject({ days: 1, nights: 0 });
    for (const s of ['budget', 'comfort', 'luxury'] as const) expect(keys(r, s)).not.toContain('accommodation');
    expect(r.comparison.requiredCategories).toEqual(['getting_there', 'food']);
    expect(r.styles.budget.partial).toBe(false);
    expect(r.styles.budget.subtotalMinor).toBe(1000000 + 50000);
    expect(r.styles.budget.perPersonPerDayMinor).toBe(r.styles.budget.totalMinor);
  });

  it('long trip across two month ends', () => {
    const r = run(req({ adults: 2, startDate: '2027-01-15', endDate: '2027-03-15' }), makeDoc({ benchmarks: fullSet() }));
    expect(r.trip).toMatchObject({ days: 60, nights: 59 });
    expect(line(r, 'budget', 'accommodation').totalMinor).toBe(300000 * 1 * 59);
    expect(line(r, 'budget', 'food').totalMinor).toBe(50000 * 2 * 60);
  });

  it('year-month trip: the 15th is the nominal start, and the estimate says so', () => {
    const r = run(req({ startDate: null, endDate: null, month: '2027-02', days: 5 }), makeDoc({ benchmarks: fullSet() }));
    expect(r.trip).toMatchObject({ startDate: '2027-02-15', endDate: '2027-02-19', days: 5, nights: 4, nominalDates: true });
    expect(line(r, 'budget', 'accommodation').days).toBe(4);
    expect(r.notes).toContainEqual({ code: 'month_only', text: 'No exact dates given: the 15th of February 2027 is used wherever a date is needed.' });
  });

  it('mixed currencies, including a zero-decimal one', () => {
    const doc = makeDoc({ benchmarks: [
      bench({ category: 'accommodation', subcategory: 'budget_hotel', unit_type: 'per_room_per_night', amount_typical_minor: 10000, currency_code: 'XTS', occupancy: 2 }),   // 100.00 XTS
      bench({ category: 'food', subcategory: 'local_restaurants', unit_type: 'per_person_per_day', amount_typical_minor: 900, currency_code: 'XXX' }),                       // 900 XXX, no decimals
      bench({ category: 'local_transport', subcategory: 'public_transport', unit_type: 'per_ride', amount_typical_minor: 4000 }),                                           // 40.00 rupees
    ] });
    const r = run(req({ adults: 2, gettingThere: { mode: 'own_vehicle', amountMinor: 500000, per: 'group' } }), doc, makeRates([{ id: 11, quote: 'XTS', rate: 0.5 }, { id: 12, quote: 'XXX', rate: 4 }]));
    expect(line(r, 'budget', 'accommodation')).toMatchObject({ unitPriceMinor: 20000, totalMinor: 120000, original: { amountMinor: 10000, currency: 'XTS', exponent: 2 }, rate: 0.5, rateDate: TODAY, rateId: 11 });
    expect(line(r, 'budget', 'food')).toMatchObject({ unitPriceMinor: 22500, totalMinor: 315000, original: { amountMinor: 900, currency: 'XXX', exponent: 0 }, rate: 4, rateId: 12 });
    expect(line(r, 'budget', 'local_transport')).toMatchObject({ unitType: 'per_ride', unitPriceMinor: 4000, quantity: 2, people: 2, days: 7, totalMinor: 112000, rate: null, rateId: null });
    expect(line(r, 'budget', 'getting_there')).toMatchObject({ unitType: 'per_group', quantity: 1, people: 1, days: 1, totalMinor: 500000 });
    expect(r.styles.budget.subtotalMinor).toBe(1047000);
    expect(r.styles.budget.totalMinor).toBe(1151700);
  });

  it('a rate that does not divide evenly: the unit is rounded once, then multiplied', () => {
    const doc = makeDoc({ benchmarks: [bench({ category: 'food', subcategory: 'local_restaurants', unit_type: 'per_person_per_day', amount_typical_minor: 85000, currency_code: 'XTS' })] });
    const r = run(req({ adults: 20, startDate: '2027-01-10', endDate: '2027-01-23' }), doc, makeRates([{ quote: 'XTS', rate: 0.3817 }]));
    const food = line(r, 'budget', 'food');
    expect(food).toMatchObject({ people: 20, days: 14, unitPriceMinor: Math.round(85000 / 0.3817) });
    expect(food.totalMinor).toBe(Math.round(85000 / 0.3817) * 280);
    expect(food.totalMinor).toBe(62352640);
    expect(food.totalMinor).not.toBe(Math.round((85000 * 280) / 0.3817));   // not converted after multiplying
  });

  it('contingency: 10 by default, 12 when asked, whole percentages, on all categories', () => {
    const doc = makeDoc({ benchmarks: fullSet() });
    const odd = { mode: 'train', amountMinor: 1000003, per: 'person' } as const;      // subtotal 3,150,003
    expect(run(req({ gettingThere: odd }), doc).styles.budget).toMatchObject({ contingencyPct: 10, contingencyMinor: 315000, totalMinor: 3465003 });
    expect(run(req({ gettingThere: odd, contingencyPct: 12 }), doc).styles.budget).toMatchObject({ contingencyPct: 12, contingencyMinor: 378000, totalMinor: 3528003 });
    expect(run(req({ gettingThere: { ...odd, amountMinor: 1000005 } }), doc).styles.budget.contingencyMinor).toBe(315001);   // 315,000.5 rounds up
    expect(run(req({ contingencyPct: 0 }), doc).styles.budget).toMatchObject({ contingencyMinor: 0, totalMinor: 3150000 });
    expect(run(req({ contingencyPct: 12.4 }), doc).styles.budget.contingencyPct).toBe(12);
    expect(run(req({ contingencyPct: null }), doc).styles.budget.contingencyPct).toBe(10);
  });

  it('rounding is stable: the lines add up to the subtotal, in every style', () => {
    const doc = makeDoc({ benchmarks: [
      ...fullSet().map((b) => ({ ...b, currency_code: 'XTS' })),
      bench({ category: 'local_transport', subcategory: 'public_transport', unit_type: 'per_ride', amount_typical_minor: 333, currency_code: 'XTS' }),
      bench({ category: 'local_transport', subcategory: 'taxi', unit_type: 'per_group_per_day', amount_typical_minor: 7777, currency_code: 'XTS' }),
    ] });
    const r = run(req({ adults: 3, children: 2, shoppingMinor: 33333, tipsMinor: 1111 }), doc, makeRates([{ quote: 'XTS', rate: 0.3817 }]));
    for (const s of ['budget', 'comfort', 'luxury'] as const) {
      const st = r.styles[s];
      expect(sumOfLines(r, s)).toBe(st.subtotalMinor);
      expect(Object.values(st.categoryTotals).reduce((t, v) => t + v, 0)).toBe(st.subtotalMinor);
      expect(st.totalMinor).toBe(st.subtotalMinor + Math.round((st.subtotalMinor * 10) / 100));
      for (const l of st.lines) {
        expect(Number.isInteger(l.quantity) && Number.isInteger(l.people) && Number.isInteger(l.days)).toBe(true);
        if (l.totalMinor != null) expect(l.totalMinor).toBe(estimate(l.unitPriceMinor!, l.quantity, l.people, l.days));
      }
    }
  });

  it('children without a child row are counted at the adult rate, with a note', () => {
    const r = run(req({ adults: 2, children: 1 }), makeDoc({ benchmarks: fullSet() }));
    expect(keys(r, 'budget')).not.toContain('food:child');
    expect(line(r, 'budget', 'food')).toMatchObject({ people: 3, totalMinor: 1050000, appliesTo: 'all' });
    expect(r.notes).toContainEqual({ code: 'children_at_adult_rate', text: 'Food: Local restaurants: children are counted at the adult rate (no child price is held).' });
  });

  it('children with a child row: the category yields two lines', () => {
    const child = bench({ category: 'food', subcategory: 'local_restaurants', unit_type: 'per_person_per_day', amount_typical_minor: 25000, applies_to: 'child' });
    const r = run(req({ adults: 2, children: 1 }), makeDoc({ benchmarks: [...fullSet(), child] }));
    expect(line(r, 'budget', 'food')).toMatchObject({ people: 2, totalMinor: 700000, appliesTo: 'adults', label: 'Food: Local restaurants (adults)' });
    expect(line(r, 'budget', 'food:child')).toMatchObject({ people: 1, totalMinor: 175000, appliesTo: 'children', benchmarkId: child.id });
    expect(r.styles.budget.categoryTotals.food).toBe(875000);
    expect(r.notes.some((n) => n.code === 'children_at_adult_rate' && n.text.startsWith('Food: Local restaurants'))).toBe(false);   // the other levels have no child price
    // With no children on the trip the child row is not used at all.
    expect(keys(run(req({ adults: 2 }), makeDoc({ benchmarks: [...fullSet(), child] })), 'budget')).not.toContain('food:child');
  });

  it('local transport units: rides, vehicles and the airport transfer on top', () => {
    const doc = makeDoc({ benchmarks: [
      ...fullSet(),
      bench({ category: 'local_transport', subcategory: 'public_transport', unit_type: 'per_ride', amount_typical_minor: 4000 }),
      bench({ category: 'local_transport', subcategory: 'taxi', unit_type: 'per_group_per_day', amount_typical_minor: 250000 }),
      bench({ category: 'local_transport', subcategory: 'airport_transfer', unit_type: 'per_journey', amount_typical_minor: 60000 }),
    ] });
    const r = run(req({ adults: 5 }), doc);
    expect(line(r, 'budget', 'local_transport')).toMatchObject({ quantity: 2, people: 5, days: 7, totalMinor: 280000, assumptionKeys: ['rides_per_person_per_day'] });
    expect(line(r, 'luxury', 'local_transport')).toMatchObject({ unitType: 'per_group_per_day', quantity: 2, people: 1, days: 7, totalMinor: 3500000, assumptionKeys: ['people_per_vehicle'] });
    for (const s of ['budget', 'comfort', 'luxury'] as const) {
      expect(line(r, s, 'airport_transfer')).toMatchObject({ category: 'local_transport', section: 'transport', quantity: 2, people: 5, days: 1, totalMinor: 600000 });
    }
    expect(r.styles.budget.categoryTotals.local_transport).toBe(880000);
    expect(r.assumptions.map((a) => [a.key, a.value])).toEqual([
      ['rides_per_person_per_day', 2], ['airport_journeys_per_person', 2], ['people_per_vehicle', 4],
    ]);
    const changed = run(req({ adults: 5, assumptions: { rides_per_person_per_day: 3, airport_journeys_per_person: 4, people_per_vehicle: 5 } }), doc);
    expect(line(changed, 'budget', 'local_transport').totalMinor).toBe(4000 * 3 * 5 * 7);
    expect(line(changed, 'budget', 'airport_transfer').totalMinor).toBe(60000 * 4 * 5);
    expect(line(changed, 'luxury', 'local_transport').quantity).toBe(1);
  });

  it('activities are additive: one line per selected attraction, plus a typed allowance', () => {
    const tower = bench({ category: 'activities', subcategory: 'test_tower', label: 'Test Tower', unit_type: 'per_activity', amount_typical_minor: 20000 });
    const cruise = bench({ category: 'activities', subcategory: 'test_cruise', label: 'Test Cruise', unit_type: 'per_group', amount_typical_minor: 500000 });
    const unpicked = bench({ category: 'activities', subcategory: 'test_museum', label: 'Test Museum', unit_type: 'per_activity', amount_typical_minor: 9000 });
    const r = run(req({ adults: 3, activityIds: [tower.id, cruise.id, tower.id], activityAllowanceMinor: 10000 }), makeDoc({ benchmarks: [...fullSet(), tower, cruise, unpicked] }));
    expect(keys(r, 'budget').filter((k) => k.startsWith('activity'))).toEqual(['activity:test_tower', 'activity:test_cruise', 'activity_allowance']);
    expect(line(r, 'budget', 'activity:test_tower')).toMatchObject({ label: 'Test Tower', quantity: 1, people: 3, days: 1, totalMinor: 60000, section: 'activities' });
    expect(line(r, 'budget', 'activity:test_cruise')).toMatchObject({ quantity: 1, people: 1, days: 1, totalMinor: 500000 });
    expect(line(r, 'budget', 'activity_allowance')).toMatchObject({ status: 'user', unitType: 'per_person_per_day', people: 3, days: 7, totalMinor: 210000 });
    expect(r.styles.budget.categoryTotals.activities).toBe(770000);
    // A selected activity that is no longer served is a gap, not a number.
    const gone = run(req({ activityIds: ['bm-gone'] }), makeDoc({ benchmarks: fullSet() }));
    expect(line(gone, 'budget', 'activity:bm-gone')).toMatchObject({ status: 'missing', totalMinor: null });
  });

  it('entry levies and typed allowances go to their Planner sections', () => {
    const levy = bench({ category: 'entry_levy', subcategory: 'test_levy', label: 'Testville visitor levy', unit_type: 'per_person', amount_typical_minor: 15000, currency_code: 'XTS' });
    const r = run(req({ adults: 2, shoppingMinor: 200000, insuranceMinor: 50000, connectivityMinor: 30000, tipsMinor: 10000 }), makeDoc({ benchmarks: [...fullSet(), levy] }));
    expect(line(r, 'comfort', 'entry_levy:test_levy')).toMatchObject({ section: 'essentials', unitPriceMinor: 30000, people: 2, totalMinor: 60000 });
    expect(line(r, 'comfort', 'shopping')).toMatchObject({ section: 'shopping', status: 'user', people: 2, totalMinor: 400000 });
    expect(line(r, 'comfort', 'insurance')).toMatchObject({ section: 'essentials', totalMinor: 100000 });
    expect(line(r, 'comfort', 'connectivity')).toMatchObject({ section: 'essentials', totalMinor: 60000 });
    expect(line(r, 'comfort', 'tips')).toMatchObject({ section: 'misc', category: 'misc', totalMinor: 20000 });
    // Default "not needed": no line, not a zero line.
    expect(keys(run(req(), makeDoc({ benchmarks: fullSet() })), 'comfort')).toEqual(['getting_there', 'accommodation', 'food', 'local_transport']);
  });

  it('a trip that crosses a season boundary uses the season of its start date, and says so', () => {
    const winter = bench({ category: 'accommodation', subcategory: 'budget_hotel', unit_type: 'per_room_per_night', amount_typical_minor: 450000, season_from: '11-01', season_to: '02-28' });
    const doc = makeDoc({ benchmarks: [...fullSet(), winter] });
    const r = run(req({ startDate: '2027-02-25', endDate: '2027-03-03' }), doc);
    expect(line(r, 'budget', 'accommodation')).toMatchObject({ benchmarkId: winter.id, days: 6, totalMinor: 2700000 });
    expect(r.notes.map((n) => n.code)).toContain('season_boundary');
    expect(run(req(), doc).notes.map((n) => n.code)).not.toContain('season_boundary');
  });

  it('labels a wider figure with the place it describes, and carries the typical range', () => {
    const food = bench({ category: 'food', subcategory: 'local_restaurants', unit_type: 'per_person_per_day', amount_low_minor: 40000, amount_typical_minor: 50000, amount_high_minor: 70000, geo_scope: 'country' });
    const r = run(req(), makeDoc({ benchmarks: [food] }));
    expect(line(r, 'budget', 'food')).toMatchObject({ geoScope: 'country', geoScopeLabel: 'Testland-wide figure', lowTotalMinor: 280000, highTotalMinor: 490000 });
    // Getting there is a fixed figure; food has both ends; so the total has a range.
    expect(r.styles.budget.rangeMinor).toEqual({ low: 1280000 + 128000, high: 1490000 + 149000 });
    expect(run(req(), makeDoc({ benchmarks: fullSet() })).styles.budget.rangeMinor).toBeNull();
  });

  it('holidays: on the trip\'s dates, or the whole month for a month-only trip', () => {
    const holidays = [
      { date: '2027-01-12', name: 'Test Day', tentative: false, source_id: null },
      { date: '2027-01-26', name: 'Another Test Day', tentative: false, source_id: null },
    ];
    const doc = makeDoc({ benchmarks: fullSet(), holidays });
    expect(run(req(), doc).holidays).toEqual({ mode: 'dates', items: [holidays[0]] });
    expect(run(req({ startDate: null, endDate: null, month: '2027-01', days: 3 }), doc).holidays).toEqual({ mode: 'month', items: holidays });
  });

  it('is deterministic, and refuses a request it cannot shape', () => {
    const doc = makeDoc({ benchmarks: fullSet() });
    expect(run(req({ adults: 3 }), doc)).toEqual(run(req({ adults: 3 }), doc));
    expect(estimateTrip(req({ endDate: '2027-01-01' }), doc, makeRates(), TODAY)).toMatchObject({ ok: false, error: 'invalid_dates' });
    expect(estimateTrip(req({ startDate: null, endDate: null }), doc, makeRates(), TODAY)).toMatchObject({ ok: false, error: 'invalid_dates' });
    expect(estimateTrip(req({ startDate: '2027-01-01', endDate: '2028-06-01' }), doc, makeRates(), TODAY)).toMatchObject({ ok: false, error: 'invalid_dates' });
    expect(estimateTrip(req({ adults: 0 }), doc, makeRates(), TODAY)).toMatchObject({ ok: false, error: 'invalid_travellers' });
    expect(estimateTrip(req({ children: 1.5 }), doc, makeRates(), TODAY)).toMatchObject({ ok: false, error: 'invalid_travellers' });
    expect(estimateTrip(req({ destinationId: 'somewhere-else' }), doc, makeRates(), TODAY)).toMatchObject({ ok: false, error: 'wrong_destination' });
    expect(run(req(), doc).destinationId).toBe(DEST_ID);
  });
});

describe('product: styles', () => {
  it('each style reads its own level', () => {
    const r = run(req(), makeDoc({ benchmarks: fullSet() }));
    expect(r.styles.budget.levels).toEqual({ accommodation: 'budget_hotel', food: 'local_restaurants', local_transport: 'public_transport' });
    expect(r.styles.luxury.levels).toEqual({ accommodation: 'premium_hotel', food: 'premium_dining', local_transport: 'taxi' });
    expect((['budget', 'comfort', 'luxury'] as const).map((s) => line(r, s, 'accommodation').totalMinor)).toEqual([1800000, 3600000, 7200000]);
    expect((['budget', 'comfort', 'luxury'] as const).map((s) => line(r, s, 'food').totalMinor)).toEqual([350000, 700000, 1400000]);
    expect((['budget', 'comfort', 'luxury'] as const).map((s) => r.styles[s].comparable)).toEqual([true, true, true]);
    expect(r.comparison.ranking).toEqual(['budget', 'comfort', 'luxury']);
  });

  it('a level changed in step 2 applies to that style only', () => {
    const r = run(req({ levels: { budget: { accommodation: 'standard_hotel' } } }), makeDoc({ benchmarks: fullSet() }));
    expect((['budget', 'comfort', 'luxury'] as const).map((s) => line(r, s, 'accommodation').totalMinor)).toEqual([3600000, 3600000, 7200000]);
    expect(line(r, 'budget', 'food').totalMinor).toBe(350000);
  });

  it('a style without data is "no benchmark", never derived from another style', () => {
    const doc = makeDoc({ benchmarks: fullSet().filter((b) => b.subcategory !== 'premium_hotel') });
    const r = run(req(), doc);
    const lux = r.styles.luxury;
    expect(line(r, 'luxury', 'accommodation')).toMatchObject({ status: 'missing', unitPriceMinor: null, totalMinor: null, benchmarkId: null, note: 'No benchmark' });
    expect(lux.categoryTotals.accommodation).toBeUndefined();
    expect(lux.subtotalMinor).toBe(1000000 + 1400000);
    // Partial styles are labelled, not comparable, and not ranked.
    expect(lux).toMatchObject({ partial: true, excludedCategories: ['accommodation'], comparable: false });
    expect(lux.missingLineKeys).toContain('accommodation');
    expect(r.styles.budget).toMatchObject({ partial: false, comparable: true });
    expect(r.comparison.ranking).toEqual(['budget', 'comfort']);
  });

  it('a partial chosen style is not comparable either, and is never ranked', () => {
    const doc = makeDoc({ benchmarks: fullSet().filter((b) => b.subcategory !== 'premium_hotel') });
    const r = run(req({ travelStyle: 'luxury' }), doc);
    expect(r.styles.luxury).toMatchObject({ partial: true, comparable: false });
    expect(r.comparison.ranking).toEqual(['budget', 'comfort']);
  });

  it('comparison: another style must cover every optional category present in the chosen style', () => {
    const metro = bench({ category: 'local_transport', subcategory: 'public_transport', unit_type: 'per_ride', amount_typical_minor: 4000 });
    const r = run(req(), makeDoc({ benchmarks: [...fullSet(), metro] }));
    expect(r.comparison.referenceCategories).toEqual(['getting_there', 'accommodation', 'food', 'local_transport']);
    // Luxury's default mode is taxi, which has no figure: complete on required categories, yet not comparable.
    expect(r.styles.luxury).toMatchObject({ partial: false, comparable: false });
    expect(r.styles.comfort.comparable).toBe(true);
    expect(r.comparison.ranking).toEqual(['budget', 'comfort']);
    // Seen from Luxury, the reference set has no local transport, so all three compare.
    expect(run(req({ travelStyle: 'luxury' }), makeDoc({ benchmarks: [...fullSet(), metro] })).comparison.ranking).toEqual(['budget', 'comfort', 'luxury']);
  });

  it("an 'any' figure appears in all three styles", () => {
    const tower = bench({ category: 'activities', subcategory: 'test_tower', label: 'Test Tower', unit_type: 'per_activity', amount_typical_minor: 20000, travel_style: 'any' });
    const r = run(req({ adults: 2, activityIds: [tower.id] }), makeDoc({ benchmarks: [...fullSet(), tower] }));
    for (const s of ['budget', 'comfort', 'luxury'] as const) expect(line(r, s, 'activity:test_tower')).toMatchObject({ benchmarkId: tower.id, totalMinor: 40000 });
  });

  it('a row of another style is never used', () => {
    const comfortOnly = bench({ category: 'accommodation', subcategory: 'budget_hotel', unit_type: 'per_room_per_night', amount_typical_minor: 300000, travel_style: 'comfort' });
    const food = fullSet().filter((b) => b.category === 'food');
    const r = run(req(), makeDoc({ benchmarks: [comfortOnly, ...food] }));
    expect(line(r, 'budget', 'accommodation')).toMatchObject({ status: 'missing', totalMinor: null });
    // The same row IS used when Comfort is set to that level.
    const c = run(req({ levels: { comfort: { accommodation: 'budget_hotel' } } }), makeDoc({ benchmarks: [comfortOnly, ...food] }));
    expect(line(c, 'comfort', 'accommodation')).toMatchObject({ status: 'benchmark', benchmarkId: comfortOnly.id });
  });
});

describe('product: figures that are not a plain typical price', () => {
  it('an official maximum never enters a total and is returned as an upper reference', () => {
    const ceiling = bench({ category: 'accommodation', subcategory: 'upper_reference', unit_type: 'per_room_per_night', basis: 'ceiling', amount_typical_minor: null, amount_high_minor: 18200, currency_code: 'XTS', source_edition: 'November 2026', source_effective_date: '2026-10-01' });
    const meals = bench({ category: 'food', subcategory: 'upper_reference', unit_type: 'per_person_per_day', basis: 'ceiling', amount_typical_minor: null, amount_high_minor: 9500, currency_code: 'XTS' });
    const plain = run(req(), makeDoc({ benchmarks: fullSet() }));
    const r = run(req(), makeDoc({ benchmarks: [...fullSet(), ceiling, meals] }));
    for (const s of ['budget', 'comfort', 'luxury'] as const) {
      expect(r.styles[s].totalMinor).toBe(plain.styles[s].totalMinor);
      expect(r.styles[s].lines.some((l) => l.benchmarkId === ceiling.id || l.benchmarkId === meals.id)).toBe(false);
      expect(r.styles[s].lines.some((l) => l.basis === 'ceiling')).toBe(false);
    }
    expect(r.upperReferences.map((u) => [u.category, u.kind, u.amountMinor, u.currency])).toEqual([
      ['accommodation', 'lodging', 18200, 'XTS'], ['food', 'meals_and_incidentals', 9500, 'XTS'],
    ]);
    // With ONLY a ceiling for a level, the level still has no benchmark.
    const only = run(req({ levels: { budget: { accommodation: 'upper_reference' } } }), makeDoc({ benchmarks: [ceiling] }));
    expect(line(only, 'budget', 'accommodation')).toMatchObject({ status: 'missing', totalMinor: null });
  });

  it("a 'from' price is flagged on the line and on the total", () => {
    const tower = bench({ category: 'activities', subcategory: 'test_tower', unit_type: 'per_activity', amount_typical_minor: 20000, basis: 'from_price' });
    const r = run(req({ activityIds: [tower.id] }), makeDoc({ benchmarks: [...fullSet(), tower] }));
    expect(line(r, 'budget', 'activity:test_tower')).toMatchObject({ fromPrice: true, basis: 'from_price' });
    expect(r.styles.budget.includesFromPrices).toBe(true);
    expect(run(req(), makeDoc({ benchmarks: fullSet() })).styles.budget.includesFromPrices).toBe(false);
  });

  it('an expired row is ignored, even though the cached document still lists it', () => {
    const rows = fullSet().map((b) => (b.subcategory === 'budget_hotel' ? { ...b, valid_until: '2026-11-29' } : b));
    const r = run(req(), makeDoc({ benchmarks: rows }));
    expect(line(r, 'budget', 'accommodation')).toMatchObject({ status: 'missing', totalMinor: null });
    expect(r.styles.budget.partial).toBe(true);
  });

  it('a level held for review is "under review, no benchmark"', () => {
    const doc = makeDoc({ benchmarks: fullSet().filter((b) => b.subcategory !== 'budget_hotel'), under_review: [{ category: 'accommodation', subcategory: 'budget_hotel' }] });
    const r = run(req(), doc);
    expect(line(r, 'budget', 'accommodation')).toMatchObject({ status: 'under_review', totalMinor: null, unitPriceMinor: null, note: 'Under review, no benchmark' });
    expect(r.styles.budget).toMatchObject({ partial: true, excludedCategories: ['accommodation'] });
    expect(line(r, 'comfort', 'accommodation').status).toBe('benchmark');
  });

  it('a missing rate excludes the line with a warning and makes it a missing figure', () => {
    const rows = fullSet().map((b) => (b.category === 'food' ? { ...b, currency_code: 'XTS' } : b));
    const r = run(req(), makeDoc({ benchmarks: rows }), makeRates([]));
    const food = line(r, 'budget', 'food');
    expect(food).toMatchObject({ status: 'rate_unavailable', unitPriceMinor: null, totalMinor: null });
    expect(r.styles.budget.subtotalMinor).toBe(1000000 + 1800000);
    expect(r.styles.budget).toMatchObject({ partial: true, excludedCategories: ['food'] });
    expect(r.styles.budget.missingLineKeys).toContain('food');
    expect(r.warnings).toContainEqual({ code: 'rate_unavailable', text: 'Food: Local restaurants: no usable XTS exchange rate, so this figure is not included in the total.' });
    for (const s of ['budget', 'comfort', 'luxury'] as const) expect(Number.isFinite(r.styles[s].totalMinor)).toBe(true);
    // A rate older than 30 days is no rate either.
    expect(line(run(req(), makeDoc({ benchmarks: rows }), makeRates([{ quote: 'XTS', rate: 0.5, rate_date: '2026-10-01' }])), 'budget', 'food').status).toBe('rate_unavailable');
  });

  it('a stale rate is used, and flagged', () => {
    const rows = fullSet().map((b) => (b.category === 'food' ? { ...b, currency_code: 'XTS' } : b));
    const r = run(req(), makeDoc({ benchmarks: rows }), makeRates([{ quote: 'XTS', rate: 0.5, rate_date: '2026-11-25' }]));
    expect(line(r, 'budget', 'food')).toMatchObject({ status: 'benchmark', rateStale: true, rateDate: '2026-11-25', totalMinor: 700000 });
    expect(r.warnings).toContainEqual({ code: 'rate_stale', text: 'The XTS rate is from 25 November 2026 and may be out of date.' });
    expect(r.styles.budget.partial).toBe(false);
  });
});

describe('product: the user\'s own figures', () => {
  const doc = () => makeDoc({ benchmarks: fullSet() });

  it('getting there is required unless the user says there is no travel cost', () => {
    const none = run(makeRequest(), doc());
    expect(line(none, 'budget', 'getting_there')).toMatchObject({ status: 'missing', totalMinor: null });
    expect(none.styles.budget).toMatchObject({ partial: true, excludedCategories: ['getting_there'] });
    for (const gettingThere of [{ mode: 'own_vehicle', per: 'group', noTravelCost: true }, { mode: 'own_vehicle', per: 'group', amountMinor: 0 }] as const) {
      const free = run(makeRequest({ gettingThere }), doc());
      expect(keys(free, 'budget')).not.toContain('getting_there');
      expect(free.styles.budget.partial).toBe(false);
      expect(free.comparison.requiredCategories).toEqual(['accommodation', 'food']);
    }
  });

  it('step-2 figures apply to all three styles', () => {
    const r = run(req({ ownNightlyRateMinor: 400000, ownDailyFoodMinor: 90000, shoppingMinor: 100000 }), makeDoc());
    for (const s of ['budget', 'comfort', 'luxury'] as const) {
      expect(line(r, s, 'accommodation')).toMatchObject({ status: 'user', unitType: 'per_room_per_night', totalMinor: 2400000, benchmarkId: null });
      expect(line(r, s, 'food')).toMatchObject({ status: 'user', totalMinor: 630000 });
      expect(line(r, s, 'shopping').totalMinor).toBe(100000);
      expect(line(r, s, 'getting_there').totalMinor).toBe(1000000);
      expect(r.styles[s].partial).toBe(false);
    }
    // An own nightly rate for a dorm level is per bed.
    const dorm = run(req({ adults: 3, ownNightlyRateMinor: 70000, levels: { budget: { accommodation: 'hostel_dorm_bed' } } }), makeDoc());
    expect(line(dorm, 'budget', 'accommodation')).toMatchObject({ unitType: 'per_person_per_night', people: 3, totalMinor: 70000 * 3 * 6 });
  });

  it('an override replaces the unit amount, recalculates, and applies to the style edited', () => {
    const r = run(req({ adults: 4, overrides: { budget: { accommodation: { unitMinor: 250000 } } } }), doc());
    expect(line(r, 'budget', 'accommodation')).toMatchObject({
      status: 'user', overridden: true, unitType: 'per_room_per_night', unitPriceMinor: 250000, quantity: 2, days: 6, totalMinor: 3000000,
      original: null, rateId: null, sourceId: null, verificationStatus: null,
    });
    expect(r.styles.budget.subtotalMinor).toBe(4000000 + 3000000 + 1400000);
    expect(r.styles.budget.totalMinor).toBe(9240000);
    expect(line(r, 'comfort', 'accommodation')).toMatchObject({ status: 'benchmark', overridden: false, totalMinor: 7200000 });
  });

  it('an override flagged for all styles applies to all three', () => {
    const r = run(req({ overrides: { comfort: { food: { unitMinor: 80000, allStyles: true } }, luxury: { food: { unitMinor: 150000 } } } }), doc());
    expect(line(r, 'budget', 'food').totalMinor).toBe(560000);
    expect(line(r, 'comfort', 'food').totalMinor).toBe(560000);
    expect(line(r, 'luxury', 'food').totalMinor).toBe(1050000);   // its own edit wins
  });

  it('clearing a field never gives zero', () => {
    const base = run(req(), doc());
    for (const cleared of [{}, { unitMinor: null }, { unitMinor: undefined }, { unitMinor: 0 }, { unitMinor: Number.NaN }, { fixedTotalMinor: null }, { unitMinor: -5 }, { notNeeded: false }]) {
      const r = run(req({ overrides: { budget: { accommodation: cleared, food: cleared } } }), doc());
      expect(line(r, 'budget', 'accommodation')).toMatchObject({ status: 'benchmark', overridden: false, totalMinor: 1800000 });
      expect(r.styles.budget.totalMinor).toBe(base.styles.budget.totalMinor);
    }
    // Where there is no benchmark, a cleared field stays "nothing", not 0.
    const gap = run(req({ overrides: { budget: { local_transport: { unitMinor: null } } }, ownNightlyRateMinor: null, shoppingMinor: null }), doc());
    expect(line(gap, 'budget', 'local_transport')).toMatchObject({ status: 'missing', unitPriceMinor: null, totalMinor: null });
    expect(keys(gap, 'budget')).not.toContain('shopping');
    // An empty getting-there figure is a gap, not a free journey.
    expect(line(run(makeRequest({ gettingThere: { mode: 'flight', per: 'person', amountMinor: null } }), doc()), 'budget', 'getting_there').totalMinor).toBeNull();
  });

  it('an explicit "not needed" gives zero, and the category then counts as covered', () => {
    const r = run(req({ overrides: { luxury: { accommodation: { notNeeded: true } } } }), makeDoc({ benchmarks: fullSet().filter((b) => b.subcategory !== 'premium_hotel') }));
    expect(line(r, 'luxury', 'accommodation')).toMatchObject({ status: 'user', overridden: true, unitPriceMinor: 0, totalMinor: 0 });
    expect(r.styles.luxury).toMatchObject({ partial: false, excludedCategories: [] });
    expect(r.styles.luxury.categoryTotals.accommodation).toBe(0);
  });

  it('where there is no benchmark the user gives a unit figure or a fixed total', () => {
    const unit = run(req({ adults: 6, overrides: { budget: { local_transport: { unitMinor: 30000, unitType: 'per_group_per_day' } } } }), doc());
    expect(line(unit, 'budget', 'local_transport')).toMatchObject({ status: 'user', unitType: 'per_group_per_day', quantity: 2, people: 1, days: 7, totalMinor: 420000 });
    const plain = run(req({ adults: 6, overrides: { budget: { local_transport: { unitMinor: 30000 } } } }), doc());
    expect(line(plain, 'budget', 'local_transport')).toMatchObject({ unitType: 'per_person_per_day', quantity: 1, people: 6, days: 7, totalMinor: 1260000 });
    // A unit the category may not use is not accepted: the line keeps its own unit.
    const wrong = run(req({ adults: 6, overrides: { budget: { food: { unitMinor: 30000, unitType: 'per_room_per_night' } } } }), doc());
    expect(line(wrong, 'budget', 'food')).toMatchObject({ unitType: 'per_person_per_day', totalMinor: 30000 * 6 * 7 });
    const fixed = run(req({ adults: 6, overrides: { budget: { food: { fixedTotalMinor: 999999 } } } }), doc());
    expect(line(fixed, 'budget', 'food')).toMatchObject({ status: 'user', unitType: 'fixed_total', quantity: 1, people: 1, days: 1, unitPriceMinor: 999999, totalMinor: 999999 });
  });

  it('the user\'s own quantity, people or days replace the engine\'s whole numbers and leave the price alone', () => {
    const ranged = makeDoc({ benchmarks: [
      bench({ category: 'accommodation', subcategory: 'budget_hotel', unit_type: 'per_room_per_night', amount_low_minor: 200000, amount_typical_minor: 300000, amount_high_minor: 500000, occupancy: 2 }),
      ...fullSet().filter((b) => b.subcategory !== 'budget_hotel'),
    ] });
    const base = run(req({ adults: 4 }), ranged);
    expect(line(base, 'budget', 'accommodation')).toMatchObject({ quantity: 2, people: 1, days: 6, totalMinor: 3600000, lowTotalMinor: 2400000, highTotalMinor: 6000000 });

    // Three rooms for five nights: still the published price, still citing its row; the range follows.
    const r = run(req({ adults: 4, overrides: { budget: { accommodation: { quantity: 3, days: 5 } } } }), ranged);
    const stay = line(r, 'budget', 'accommodation');
    expect(stay).toMatchObject({
      status: 'benchmark', overridden: false, unitPriceMinor: 300000, quantity: 3, people: 1, days: 5, totalMinor: 4500000,
      lowTotalMinor: 3000000, highTotalMinor: 7500000,
    });
    expect(stay.benchmarkId).toBe(line(base, 'budget', 'accommodation').benchmarkId);
    expect(r.styles.budget.subtotalMinor).toBe(base.styles.budget.subtotalMinor + 900000);
    expect(line(r, 'comfort', 'accommodation').quantity).toBe(2);   // the other styles are untouched

    // With the user's own price as well; and for all three styles when asked.
    const both = run(req({ adults: 4, overrides: { budget: { food: { unitMinor: 60000, people: 3, allStyles: true } } } }), ranged);
    for (const s of ['budget', 'comfort', 'luxury'] as const) {
      expect(line(both, s, 'food')).toMatchObject({ status: 'user', overridden: true, unitPriceMinor: 60000, quantity: 1, people: 3, days: 7, totalMinor: 60000 * 3 * 7 });
    }

    // Anything that is not a whole number of at least one, or is over the Planner's limits, is no edit.
    for (const junk of [{ quantity: 0 }, { quantity: 1.5 }, { people: -2 }, { days: 367 }, { people: 501 }, { quantity: 100001 }, { days: Number.NaN }, { quantity: null }]) {
      const same = run(req({ adults: 4, overrides: { budget: { accommodation: junk } } }), ranged);
      expect(line(same, 'budget', 'accommodation')).toMatchObject({ quantity: 2, days: 6, totalMinor: 3600000 });
    }
    // A line with no figure keeps having none: whole numbers alone never make a price.
    const gap = run(req({ overrides: { budget: { local_transport: { people: 3 } } } }), ranged);
    expect(line(gap, 'budget', 'local_transport')).toMatchObject({ status: 'missing', people: 3, unitPriceMinor: null, totalMinor: null });
    // A fixed total and "not needed" ignore them.
    const fixedTotal = run(req({ overrides: { budget: { food: { fixedTotalMinor: 5000, quantity: 9 } } } }), ranged);
    expect(line(fixedTotal, 'budget', 'food')).toMatchObject({ quantity: 1, people: 1, days: 1, totalMinor: 5000 });
  });
});
