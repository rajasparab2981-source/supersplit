import { describe, expect, it } from 'vitest';
import { estimate } from '../../lib/tripPlan';
import { DEST_ID, bench, fullSet, makeDoc, makeRates, makeRequest, run, visaRow } from './fixtures';
import { HANDOFF_LABEL_MAX, buildHandoffPayload, buildSavedInputs, expectedPlannerTotal, handoffSkippedLines } from './handoff';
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
  return { result, request, rows: { hotel, food, childFood, metro, tower } };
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
    });
    const allowed = ['origin', 'destination_id', 'start_date', 'end_date', 'month', 'days', 'adults', 'children', 'passport_choice', 'passport_travellers',
      'travel_style', 'accommodation_level', 'room_sharing', 'rooms', 'food_level', 'transport_mode', 'activity_ids', 'activity_allowance_minor',
      'getting_there_mode', 'getting_there_minor', 'getting_there_per', 'shopping_minor', 'insurance_minor', 'connectivity_minor', 'tips_minor', 'contingency_pct'];
    for (const k of Object.keys(saved)) expect(allowed).toContain(k);
  });
  it('a month-only trip saves the month and days; "no travel cost" is saved as a typed 0', () => {
    const saved = buildSavedInputs(makeRequest({ startDate: null, endDate: null, month: '2027-02', days: 5, rooms: 2, gettingThere: { mode: 'own_vehicle', per: 'group', noTravelCost: true } }));
    expect(saved).toEqual({
      destination_id: DEST_ID, month: '2027-02', days: 5, adults: 1, children: 0, travel_style: 'budget', rooms: 2,
      getting_there_mode: 'own_vehicle', getting_there_minor: 0, getting_there_per: 'group',
    });
  });
});
