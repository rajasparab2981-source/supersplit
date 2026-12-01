import { describe, expect, it } from 'vitest';
import { estimate } from '../../lib/tripPlan';
import { DEST_ID, bench, fullSet, makeDoc, makeRates, makeRequest, run, visaRow } from './fixtures';
import {
  HANDOFF_LABEL_MAX, SAVED_OVERRIDES_MAX, buildHandoffPayload, buildSavedInputs, expectedPlannerTotal, handoffSkippedLines, requestFromSavedInputs,
} from './handoff';
import type { EstimateRequest } from './types';

const ids = () => { let n = 0; return () => `line-${++n}`; };
const options = () => ({ estimateId: 'est-1', tripId: 'trip-1', newId: ids(), tripName: 'Testville in January', groupId: 'group-1' });

// A mixed-currency estimate: XTS (2 decimals), XXX (no decimals) and rupees, at rates that do not divide evenly.
const LONG_NAME = 'The Very Long Official Name Of The Testville Observation Tower And Sky Garden Combined Ticket';
function mixed(p: Partial<EstimateRequest> = {}) {
  const hotel = bench({ category: 'accommodation', subcategory: 'budget_hotel', unit_type: 'per_room_per_night', amount_typical_minor: 12345, currency_code: 'XTS', occupancy: 2 });
  const food = bench({ category: 'food', subcategory: 'local_restaurants', unit_type: 'per_person_per_day', amount_typical_minor: 777, currency_code: 'XXX' });
  const childFood = bench({ category: 'food', subcategory: 'local_restaurants', unit_type: 'per_person_per_day', amount_typical_minor: 333, currency_code: 'XXX', applies_to: 'child' });
  const metro = bench({ category: 'local_transport', subcategory: 'public_transport', unit_type: 'per_ride', amount_typical_minor: 4350 });
  const tower = bench({ category: 'activities', subcategory: 'test_tower', label: LONG_NAME, unit_type: 'per_activity', amount_typical_minor: 2999, currency_code: 'XTS' });
  const doc = makeDoc({ benchmarks: [hotel, food, childFood, metro, tower], visa: [visaRow({ fee_minor: 5150, processing_fee_minor: 333 })] });
  const request = makeRequest({
    origin: ' Sampletown ', adults: 3, children: 2, passportChoice: 'IN', activityIds: [tower.id],
    gettingThere: { mode: 'flight', amountMinor: 1234567, per: 'person' }, shoppingMinor: 250000, contingencyPct: 12, ...p,
  });
  const result = run(request, doc, makeRates([{ id: 71, quote: 'XTS', rate: 0.3817 }, { id: 72, quote: 'XXX', rate: 3.33 }]));
  return { result, request, doc, rows: { hotel, food, childFood, metro, tower } };
}

describe('hand-off payload', () => {
  it('estimate equals plan: the Planner\'s total is the estimate\'s total to the paisa', () => {
    const { result } = mixed();
    for (const style of ['budget', 'comfort', 'luxury'] as const) {
      const payload = buildHandoffPayload(result, style, options());
      expect(expectedPlannerTotal(payload)).toBe(result.styles[style].totalMinor);
    }
    const budget = buildHandoffPayload(result, 'budget', options());
    expect(budget.lines.length).toBe(8);   // flight, stay, food x 2, metro, tower, visa, shopping
    expect(result.styles.budget.totalMinor).toBeGreaterThan(0);
    // With 10 % and with an edited line too.
    const edited = mixed({ contingencyPct: 10, overrides: { budget: { food: { unitMinor: 31415 } } } }).result;
    expect(expectedPlannerTotal(buildHandoffPayload(edited, 'budget', options()))).toBe(edited.styles.budget.totalMinor);
  });

  it('builds the exact shape create_trip_from_estimate takes', () => {
    const { result, rows } = mixed();
    const payload = buildHandoffPayload(result, 'budget', options());
    expect(Object.keys(payload).sort()).toEqual(['estimate_id', 'group_id', 'lines', 'partial', 'trip', 'trip_id']);
    expect(payload).toMatchObject({ estimate_id: 'est-1', trip_id: 'trip-1', group_id: 'group-1', partial: false });
    expect(payload.trip).toEqual({
      name: 'Testville in January', destination: 'Testville', start_location: 'Sampletown', start_date: '2027-01-10', end_date: '2027-01-16',
      adults: 3, children: 2, travel_style: 'budget', buffer_pct: 12,
    });
    expect(payload.lines.map((l) => l.id)).toEqual(['line-1', 'line-2', 'line-3', 'line-4', 'line-5', 'line-6', 'line-7', 'line-8']);
    expect(payload.lines[0]).toEqual({ id: 'line-1', section: 'transport', label: 'Getting there (flight)', unit_price_minor: 1234567, quantity: 1, people: 5, days: 1 });
    // A converted benchmark cites its row and the rate used; a rupee benchmark needs no rate.
    expect(payload.lines[1]).toEqual({ id: 'line-2', section: 'stay', label: 'Stay: Budget hotel', unit_price_minor: Math.round(12345 / 0.3817), quantity: 3, people: 1, days: 6, benchmark_id: rows.hotel.id, rate_id: 71 });
    expect(payload.lines[2]).toMatchObject({ section: 'food', people: 3, days: 7, benchmark_id: rows.food.id, rate_id: 72 });
    expect(payload.lines[3]).toMatchObject({ section: 'food', label: 'Food: Local restaurants (children)', people: 2, benchmark_id: rows.childFood.id, rate_id: 72 });
    expect(payload.lines[4]).toEqual({ id: 'line-5', section: 'transport', label: 'Local transport: Public transport', unit_price_minor: 4350, quantity: 2, people: 5, days: 7, benchmark_id: rows.metro.id });
    // The visa line cites its visa row, never a benchmark.
    const visa = payload.lines[6]!;
    expect(visa).toMatchObject({ section: 'essentials', unit_price_minor: Math.round((5150 + 333) / 0.3817), people: 5, rate_id: 71 });
    expect(visa.visa_id).toBe(result.visa.visaId);
    expect(visa).not.toHaveProperty('benchmark_id');
    // The user's own figures cite nothing.
    expect(payload.lines[7]).toEqual({ id: 'line-8', section: 'shopping', label: 'Shopping allowance', unit_price_minor: 250000, quantity: 1, people: 5, days: 1 });
  });

  it('quantities are whole numbers and labels are at most 80 characters', () => {
    const { result } = mixed();
    const payload = buildHandoffPayload(result, 'budget', options());
    for (const l of payload.lines) {
      for (const n of [l.unit_price_minor, l.quantity, l.people, l.days]) expect(Number.isInteger(n) && n >= 1).toBe(true);
      expect(l.label.length).toBeGreaterThan(0);
      expect(l.label.length).toBeLessThanOrEqual(HANDOFF_LABEL_MAX);
      expect(['transport', 'stay', 'food', 'activities', 'shopping', 'essentials', 'misc']).toContain(l.section);
      expect(estimate(l.unit_price_minor, l.quantity, l.people, l.days)).toBe(l.unit_price_minor * l.quantity * l.people * l.days);
    }
    expect(LONG_NAME.length).toBeGreaterThan(80);
    expect(payload.lines[5]!.label).toBe(LONG_NAME.slice(0, 80).trim());
  });

  it('an overridden line carries no benchmark id and no rate id', () => {
    const { result, rows } = mixed({ overrides: { budget: { accommodation: { unitMinor: 40000 }, visa: { fixedTotalMinor: 90000 } } } });
    const lines = buildHandoffPayload(result, 'budget', options()).lines;
    const stay = lines.find((l) => l.section === 'stay')!;
    expect(stay).toEqual({ id: 'line-2', section: 'stay', label: 'Stay: Budget hotel', unit_price_minor: 40000, quantity: 3, people: 1, days: 6 });
    const visa = lines.find((l) => l.label.startsWith('Visa'))!;
    expect(visa).toMatchObject({ unit_price_minor: 90000, quantity: 1, people: 1, days: 1 });
    expect(visa).not.toHaveProperty('visa_id');
    expect(visa).not.toHaveProperty('rate_id');
    // The other style was not edited and still cites the row... once Comfort is set to that level.
    const comfort = mixed({ levels: { comfort: { accommodation: 'budget_hotel' } }, overrides: { budget: { accommodation: { unitMinor: 40000 } } } }).result;
    expect(buildHandoffPayload(comfort, 'comfort', options()).lines.find((l) => l.section === 'stay')).toHaveProperty('benchmark_id');
    expect(rows.hotel.id).toBeTruthy();
  });

  it('skips missing and zero-amount lines, and marks a partial estimate', () => {
    const doc = makeDoc({ benchmarks: fullSet().filter((b) => b.category !== 'food'), visa: [visaRow({ fee_minor: 0 })] });
    const r = run(makeRequest({ passportChoice: 'IN', gettingThere: { mode: 'bus', amountMinor: 80000, per: 'person' }, overrides: { budget: { accommodation: { notNeeded: true } } } }), doc);
    const payload = buildHandoffPayload(r, 'budget', options());
    expect(payload.partial).toBe(true);                         // food has no figure
    expect(payload.lines.map((l) => l.label)).toEqual(['Getting there (bus)']);
    expect(handoffSkippedLines(r, 'budget').map((l) => [l.key, l.totalMinor])).toEqual([
      ['accommodation', 0], ['food', null], ['local_transport', null], ['visa', 0],
    ]);
    expect(expectedPlannerTotal(payload)).toBe(r.styles.budget.totalMinor);
  });

  it('a month-only trip saves no dates; a new group can be named instead of an existing one', () => {
    const r = run(makeRequest({ startDate: null, endDate: null, month: '2027-02', days: 5, travelStyle: 'luxury', gettingThere: { mode: 'flight', amountMinor: 500000, per: 'person' } }), makeDoc({ benchmarks: fullSet() }));
    const payload = buildHandoffPayload(r, 'luxury', { estimateId: 'e', tripId: 't', newId: ids(), tripName: '  Winter   break ', emoji: '🧳', newGroup: { name: 'Test group', members: ['Asha'] } });
    expect(payload.trip).toEqual({ name: 'Winter break', emoji: '🧳', destination: 'Testville', adults: 1, children: 0, travel_style: 'luxury', buffer_pct: 10 });
    expect(payload).not.toHaveProperty('group_id');
    expect(payload.new_group).toEqual({ name: 'Test group', members: ['Asha'] });
  });
});

describe('saved inputs', () => {
  it('holds exactly the whitelisted keys, with empty values left out', () => {
    const { request, result } = mixed({ roomSharing: 'shared', passportTravellers: 5, levels: { budget: { food: 'street_food' } }, activityAllowanceMinor: null, insuranceMinor: undefined });
    const saved = buildSavedInputs(request, result.styles.budget.levels);
    expect(saved).toEqual({
      origin: 'Sampletown', destination_id: DEST_ID, start_date: '2027-01-10', end_date: '2027-01-16',
      adults: 3, children: 2, passport_choice: 'IN', passport_travellers: 5, travel_style: 'budget',
      accommodation_level: 'budget_hotel', room_sharing: 'shared', food_level: 'street_food', transport_mode: 'public_transport',
      activity_ids: request.activityIds, getting_there_mode: 'flight', getting_there_minor: 1234567, getting_there_per: 'person',
      shopping_minor: 250000, contingency_pct: 12,
      levels: { budget: { food: 'street_food' } },   // every level the user changed, per style
    });
    const allowed = ['origin', 'destination_id', 'start_date', 'end_date', 'month', 'days', 'adults', 'children', 'passport_choice', 'passport_travellers',
      'travel_style', 'accommodation_level', 'room_sharing', 'rooms', 'food_level', 'transport_mode', 'activity_ids', 'activity_allowance_minor',
      'getting_there_mode', 'getting_there_minor', 'getting_there_per', 'shopping_minor', 'insurance_minor', 'connectivity_minor', 'tips_minor', 'contingency_pct',
      'own_nightly_rate_minor', 'own_daily_food_minor', 'levels', 'assumptions', 'overrides'];
    for (const k of Object.keys(saved)) expect(allowed).toContain(k);
  });
  it('own figures, levels per style, edited assumptions and edited lines are saved, and nothing else', () => {
    const request = makeRequest({
      ownNightlyRateMinor: 450000, ownDailyFoodMinor: 0, travelStyle: 'comfort',
      levels: { budget: { accommodation: 'hostel_dorm_bed' }, luxury: { food: 'premium_dining', local_transport: 'Not A Code' }, comfort: {} },
      assumptions: { rides_per_person_per_day: 3, people_per_vehicle: 4, room_occupancy: 99, airport_journeys_per_person: null },
      overrides: {
        comfort: {
          accommodation: { unitMinor: 500000, unitType: 'per_room_per_night', quantity: 2, days: 4, allStyles: true },
          food: { unitMinor: null }, 'Bad Key': { unitMinor: 5 },
          visa: { notNeeded: true, unitMinor: 700, quantity: 3 },
          shopping: { fixedTotalMinor: 99900, people: 4 },
        },
        luxury: { 'activity:test_tower:child': { people: 2 } },
        budget: { food: {} },
      },
    });
    const saved = buildSavedInputs(request);
    expect(saved.own_nightly_rate_minor).toBe(450000);
    expect(saved).not.toHaveProperty('own_daily_food_minor');           // empty is left out, never saved as zero
    expect(saved.levels).toEqual({ budget: { accommodation: 'hostel_dorm_bed' }, luxury: { food: 'premium_dining' } });
    expect(saved.assumptions).toEqual({ rides_per_person_per_day: 3 });   // 4 is the default, 99 is out of range
    expect(saved.overrides).toEqual({
      comfort: {
        accommodation: { unit_minor: 500000, unit_type: 'per_room_per_night', quantity: 2, days: 4, all_styles: true },
        visa: { not_needed: true },
        shopping: { fixed_total_minor: 99900 },
      },
      luxury: { 'activity:test_tower:child': { people: 2 } },
    });
    // At most 60 edited lines per style are sent: the server refuses more.
    const many = Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`activity:line_${i}`, { unitMinor: 100 }]));
    const capped = buildSavedInputs(makeRequest({ overrides: { budget: many } })).overrides as Record<string, Record<string, unknown>>;
    expect(Object.keys(capped.budget!).length).toBe(SAVED_OVERRIDES_MAX);
  });

  it('a saved estimate reopens as the same request: the same lines and totals in all three styles', () => {
    const { request, result, doc } = mixed({
      ownDailyFoodMinor: 90000, roomSharing: 'own', passportTravellers: 4, activityAllowanceMinor: 20000, insuranceMinor: 5000,
      levels: { luxury: { local_transport: 'public_transport' }, budget: { food: 'local_restaurants' } },
      assumptions: { rides_per_person_per_day: 4 },
      overrides: { budget: { accommodation: { quantity: 2 }, local_transport: { unitMinor: 5000, allStyles: true } }, luxury: { shopping: { notNeeded: true } } },
    });
    // What the database gives back is plain JSON.
    const reopened = requestFromSavedInputs(JSON.parse(JSON.stringify(buildSavedInputs(request, result.styles.budget.levels))))!;
    expect(reopened.origin).toBe('Sampletown');
    const again = run(reopened, doc,makeRates([{ id: 71, quote: 'XTS', rate: 0.3817 }, { id: 72, quote: 'XXX', rate: 3.33 }]));
    for (const style of ['budget', 'comfort', 'luxury'] as const) {
      expect(again.styles[style].lines.map((l) => [l.key, l.status, l.unitPriceMinor, l.quantity, l.people, l.days, l.totalMinor]))
        .toEqual(result.styles[style].lines.map((l) => [l.key, l.status, l.unitPriceMinor, l.quantity, l.people, l.days, l.totalMinor]));
      expect(again.styles[style].totalMinor).toBe(result.styles[style].totalMinor);
    }
    expect(again.assumptions).toEqual(result.assumptions);
    // Saving the reopened request gives the same inputs again.
    expect(buildSavedInputs(reopened, again.styles.budget.levels)).toEqual(buildSavedInputs(request, result.styles.budget.levels));
  });

  it('reopening never guesses: missing, mistyped or out-of-range saved values are left out', () => {
    expect(requestFromSavedInputs(null)).toBeNull();
    expect(requestFromSavedInputs([])).toBeNull();
    expect(requestFromSavedInputs({ adults: 2 })).toBeNull();                       // no destination
    const r = requestFromSavedInputs({
      destination_id: DEST_ID, adults: '2', children: -1, travel_style: 'premium', start_date: '2027-01-10', month: '2027-02', days: 5,
      passport_choice: 'GB', room_sharing: 'own_room', rooms: 0, contingency_pct: 250, getting_there_minor: 0, getting_there_per: 'household',
      shopping_minor: 'lots', activity_ids: ['a', 7, null], levels: { budget: { food: 'Street Food!' }, vip: { food: 'mid_range' } },
      assumptions: { rides_per_person_per_day: 2.5, hacked: 1 },
      overrides: { budget: { food: { unit_minor: -5, quantity: 0, unit_type: 'per_fortnight' }, stay: 'free', visa: { all_styles: true } } },
    })!;
    expect(r).toMatchObject({
      destinationId: DEST_ID, adults: 1, children: 0, travelStyle: 'comfort', startDate: null, endDate: null, month: '2027-02', days: 5,
      passportChoice: null, roomSharing: null, rooms: null, contingencyPct: null, shoppingMinor: null, activityIds: ['a'],
      levels: {}, assumptions: {}, overrides: {},
      gettingThere: { mode: 'flight', per: 'person', amountMinor: null, noTravelCost: true },
    });
    // Saved before levels were kept per style: the flat keys are the chosen style's levels.
    const old = requestFromSavedInputs({ destination_id: DEST_ID, travel_style: 'luxury', accommodation_level: 'luxury_hotel', transport_mode: 'taxi' })!;
    expect(old.levels).toEqual({ luxury: { accommodation: 'luxury_hotel', local_transport: 'taxi' } });
    expect(old.gettingThere).toBeNull();
  });

  it('a month-only trip saves the month and days; "no travel cost" is saved as a typed 0', () => {
    const saved = buildSavedInputs(makeRequest({ startDate: null, endDate: null, month: '2027-02', days: 5, rooms: 2, gettingThere: { mode: 'own_vehicle', per: 'group', noTravelCost: true } }));
    expect(saved).toEqual({
      destination_id: DEST_ID, month: '2027-02', days: 5, adults: 1, children: 0, travel_style: 'budget', rooms: 2,
      getting_there_mode: 'own_vehicle', getting_there_minor: 0, getting_there_per: 'group',
    });
  });
});
