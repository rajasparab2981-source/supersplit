// The estimator's form: checks, typed text, and the round trip to the engine's request. All data is made up.
import { describe, expect, it } from 'vitest';
import { estimateTrip } from '../engine/estimate';
import { DEST_ID, TODAY, fullSet, makeDoc, makeRates } from '../engine/fixtures';
import {
  LEVEL_CHOICES, buildRequest, defaultMonth, emptyForm, formFromSaved, formToSaved, furthestStep, nextOccurrence, overrideFor, parseRupees,
  parseTravellerNames, parseWhole, prefsProblems, rupeeText, tripProblems, withAssumption, withDestination, withLevel, withOverride,
  withoutOverride, yearOptions, type EstimateForm,
} from './form';

const filled = (p: Partial<EstimateForm> = {}): EstimateForm => ({
  ...emptyForm(TODAY), destinationId: DEST_ID, startDate: '2027-01-10', endDate: '2027-01-16', adults: 2, children: 1, ...p,
});

describe('month and year', () => {
  it('a month defaults to its next occurrence', () => {
    expect(nextOccurrence(12, '2026-11-30')).toBe('2026-12');
    expect(nextOccurrence(11, '2026-11-30')).toBe('2026-11');   // the month we are in has not passed
    expect(nextOccurrence(10, '2026-11-30')).toBe('2027-10');
    expect(nextOccurrence(1, '2026-12-31')).toBe('2027-01');
    expect(nextOccurrence(2, '2027-02-01')).toBe('2027-02');
  });
  it('the starting suggestion is next month, and three years are offered', () => {
    expect(defaultMonth('2026-11-30')).toBe('2026-12');
    expect(defaultMonth('2026-12-01')).toBe('2027-01');
    expect(yearOptions('2026-12-01')).toEqual([2026, 2027, 2028]);
    expect(emptyForm('2026-12-01')).toMatchObject({ month: '2027-01', dateMode: 'dates', passportChoice: null, adults: 2, children: 0, travelStyle: 'comfort' });
  });
});

describe('typed text', () => {
  it('rupees become whole paise; empty is nothing, never zero', () => {
    expect(parseRupees('2500')).toEqual({ ok: true, minor: 250000 });
    expect(parseRupees(' ₹ 2,500.50 ')).toEqual({ ok: true, minor: 250050 });
    expect(parseRupees('1,23,456.7')).toEqual({ ok: true, minor: 12345670 });
    expect(parseRupees('')).toEqual({ ok: true, minor: null });
    expect(parseRupees(null)).toEqual({ ok: true, minor: null });
    expect(parseRupees('0')).toEqual({ ok: true, minor: 0 });
    expect(parseRupees('2500.')).toEqual({ ok: true, minor: 250000 });   // part-way through typing a decimal
    for (const bad of ['abc', '-5', '12.345', '1e5', '5 lakh', '.5']) expect(parseRupees(bad), bad).toEqual({ ok: false });
  });
  it('paise are shown back as the text a person would type', () => {
    expect(rupeeText(250000)).toBe('2500');
    expect(rupeeText(250050)).toBe('2500.50');
    expect(rupeeText(null)).toBe('');
    expect(rupeeText(undefined)).toBe('');
    expect(parseRupees(rupeeText(123456789))).toEqual({ ok: true, minor: 123456789 });
  });
  it('whole numbers stay inside their range', () => {
    expect(parseWhole('3', 1, 10)).toEqual({ ok: true, value: 3 });
    expect(parseWhole(' 10 ', 1, 10)).toEqual({ ok: true, value: 10 });
    expect(parseWhole('', 1, 10)).toEqual({ ok: true, value: null });
    for (const bad of ['0', '11', '2.5', '-1', 'two', '1e1', '12345678']) expect(parseWhole(bad, 1, 10), bad).toEqual({ ok: false });
  });
  it('traveller names: one per line or comma, trimmed, no repeats', () => {
    expect(parseTravellerNames(' Asha ,Bilal\n\n  asha \nChirag   Rao ')).toEqual(['Asha', 'Bilal', 'Chirag Rao']);
    expect(parseTravellerNames('')).toEqual([]);
    expect(parseTravellerNames(null)).toEqual([]);
    expect(parseTravellerNames('x'.repeat(60))[0]).toHaveLength(40);
  });
});

describe('step checks', () => {
  it('step 1 needs a destination, dates or a month and days, and at least one adult', () => {
    expect(tripProblems(filled())).toEqual([]);
    expect(tripProblems(emptyForm(TODAY))).toEqual([
      'Choose a destination from the list.', 'Give a start date and an end date, or switch to month and days.',
    ]);
    expect(tripProblems(filled({ endDate: '2027-01-09' }))).toEqual(['The end date is before the start date.']);
    expect(tripProblems(filled({ endDate: '2028-06-01' }))).toEqual(['A trip can be up to 366 days long.']);
    expect(tripProblems(filled({ startDate: '2027-01-10', endDate: '2027-01-10' }))).toEqual([]);   // a day trip
    expect(tripProblems(filled({ adults: 0 }))).toEqual(['A trip needs at least one adult.']);
    expect(tripProblems(filled({ adults: null }))).toEqual(['A trip needs at least one adult.']);
    expect(tripProblems(filled({ children: null }))).toEqual([]);                                    // empty means none
    expect(tripProblems(filled({ adults: 400, children: 101 }))).toEqual(['An estimate can cover up to 500 travellers.']);
  });
  it('month and days is the other way to say when', () => {
    expect(tripProblems(filled({ dateMode: 'month', month: '2027-02', days: 5, startDate: '', endDate: '' }))).toEqual([]);
    expect(tripProblems(filled({ dateMode: 'month', month: '2027-02', days: null }))).toEqual(['Say how many days the trip lasts.']);
    expect(tripProblems(filled({ dateMode: 'month', month: '', days: 400 }))).toEqual(['Choose a month and a year.', 'The number of days must be between 1 and 366.']);
  });
  it('step 2 never asks for a figure: an empty figure stays a gap', () => {
    expect(prefsProblems(filled())).toEqual([]);
    expect(prefsProblems(filled({ passportChoice: 'IN', passportTravellers: 4 }))).toEqual(['Travellers on this passport must be between 1 and 3.']);
    expect(prefsProblems(filled({ passportChoice: 'other', passportTravellers: 4 }))).toEqual([]);
    expect(prefsProblems(filled({ contingencyPct: 101 }))).toEqual(['Contingency must be a whole number from 0 to 100.']);
    expect(prefsProblems(filled({ rooms: 0 }))).toEqual(['Rooms must be a whole number of at least 1.']);
  });
  it('a restored form never lands past the step it can support', () => {
    expect(furthestStep(emptyForm(TODAY))).toBe(1);
    expect(furthestStep(filled({ contingencyPct: 500 }))).toBe(2);
    expect(furthestStep(filled())).toBe(5);
  });
});

describe('the engine request', () => {
  it('exact dates send no month; month and days send no dates', () => {
    const exact = buildRequest(filled({ month: '2027-03', days: 9 }));
    expect(exact).toMatchObject({ startDate: '2027-01-10', endDate: '2027-01-16', month: null, days: null, adults: 2, children: 1, destinationId: DEST_ID });
    const monthly = buildRequest(filled({ dateMode: 'month', month: '2027-03', days: 9 }));
    expect(monthly).toMatchObject({ startDate: null, endDate: null, month: '2027-03', days: 9 });
  });
  it('an empty figure is nothing, a typed zero fare is not "free", and only the switch says no travel cost', () => {
    const r = buildRequest(filled({ origin: '  Sampletown ', gettingThereMinor: 0, shoppingMinor: null }));
    expect(r.origin).toBe('Sampletown');
    expect(r.gettingThere).toEqual({ mode: 'flight', per: 'person', amountMinor: null });
    expect(r.shoppingMinor).toBeNull();
    expect(buildRequest(filled({ noTravelCost: true, gettingThereMinor: 500000 })).gettingThere)
      .toEqual({ mode: 'flight', per: 'person', amountMinor: null, noTravelCost: true });
    expect(buildRequest(filled({ gettingThereMinor: 500000, gettingTherePer: 'group', gettingThereMode: 'own_vehicle' })).gettingThere)
      .toEqual({ mode: 'own_vehicle', per: 'group', amountMinor: 500000 });
  });
  it('the passport is never assumed, and the traveller count is sent only for the Indian passport', () => {
    expect(buildRequest(filled()).passportChoice).toBeNull();
    expect(buildRequest(filled({ passportChoice: 'other', passportTravellers: 2 })).passportTravellers).toBeNull();
    expect(buildRequest(filled({ passportChoice: 'IN', passportTravellers: 2 })).passportTravellers).toBe(2);
  });
  it('the engine accepts the request and prices it', () => {
    const form = filled({ gettingThereMinor: 1000000, ownNightlyRateMinor: 400000 });
    const r = estimateTrip(buildRequest(form), makeDoc({ benchmarks: fullSet() }), makeRates(), TODAY);
    if (!r.ok) throw new Error(r.message);
    expect(r.trip).toMatchObject({ days: 7, nights: 6, travellers: 3 });
    expect(r.styles.comfort.lines.find((l) => l.key === 'accommodation')).toMatchObject({ status: 'user', unitPriceMinor: 400000 });
    expect(r.styles.comfort.partial).toBe(false);
  });
  it('the level lists hold the levels a user can pick: no official maximum, no airport transfer', () => {
    expect(LEVEL_CHOICES.accommodation).toHaveLength(5);
    expect(LEVEL_CHOICES.food).toHaveLength(4);
    expect(LEVEL_CHOICES.local_transport).toHaveLength(6);
    for (const list of Object.values(LEVEL_CHOICES)) { expect(list).not.toContain('upper_reference'); expect(list).not.toContain('airport_transfer'); }
  });
});

describe('saving and restoring a form', () => {
  const rich = (): EstimateForm => filled({
    origin: 'Sampletown', travelStyle: 'luxury', roomSharing: 'family', rooms: 2, activityIds: ['bm-1', 'bm-2'], activityAllowanceMinor: 50000,
    gettingThereMode: 'train', gettingTherePer: 'group', gettingThereMinor: 800000, shoppingMinor: 300000, insuranceMinor: 20000,
    connectivityMinor: 10000, tipsMinor: 5000, ownNightlyRateMinor: 450000, ownDailyFoodMinor: 90000, contingencyPct: 15,
    passportChoice: 'IN', passportTravellers: 2,
    levels: { luxury: { accommodation: 'luxury_hotel' }, budget: { food: 'street_food' } },
    overrides: { luxury: { food: { unitMinor: 120000, allStyles: true }, accommodation: { quantity: 2, days: 5 } }, budget: { shopping: { notNeeded: true } } },
    assumptions: { rides_per_person_per_day: 4 },
  });

  it('a form survives being saved and opened again, field for field', () => {
    const form = rich();
    const back = formFromSaved(JSON.parse(JSON.stringify(formToSaved(form))), TODAY);
    expect(back).toEqual(form);
  });
  it('a month-only form and a "no travel cost" form survive too', () => {
    const form = filled({ dateMode: 'month', month: '2027-03', days: 9, startDate: '', endDate: '', noTravelCost: true, gettingThereMode: 'own_vehicle' });
    expect(formFromSaved(JSON.parse(JSON.stringify(formToSaved(form))), TODAY)).toEqual(form);
  });
  it('a draft with no destination yet, or with half the dates, is restored as far as it goes', () => {
    const form = { ...emptyForm(TODAY), origin: 'Sampletown', startDate: '2027-01-10', adults: 3 };
    const saved = JSON.parse(JSON.stringify(formToSaved(form)));
    expect(saved).not.toHaveProperty('destination_id');
    const back = formFromSaved(saved, TODAY, 'dates');
    expect(back).toMatchObject({ destinationId: null, origin: 'Sampletown', startDate: '2027-01-10', endDate: '', adults: 3, dateMode: 'dates' });
  });
  it('damaged saved data gives an emptier form, never a fault', () => {
    for (const junk of [null, 'text', 42, [], { adults: 'many', levels: 7, overrides: 'x', start_date: '2027-02-31', month: 'March' }]) {
      const back = formFromSaved(junk, TODAY);
      expect(back.destinationId).toBeNull();
      expect(back.startDate).toBe('');
      expect(back.month).toBe(emptyForm(TODAY).month);
      expect(back.overrides).toEqual({});
    }
  });
});

describe('small edits', () => {
  it('a level is set for one style only; an empty value goes back to the default', () => {
    const a = withLevel(filled(), 'budget', 'food', 'street_food');
    expect(a.levels).toEqual({ budget: { food: 'street_food' } });
    expect(withLevel(a, 'budget', 'food', '').levels).toEqual({ budget: {} });
    expect(filled().levels).toEqual({});   // the original is never changed
  });
  it('line edits: set, find (own first, then one flagged for all styles), and remove everywhere', () => {
    let f = withOverride(filled(), 'comfort', 'food', { unitMinor: 5000, allStyles: true });
    f = withOverride(f, 'luxury', 'food', { unitMinor: 9000 });
    expect(overrideFor(f, 'budget', 'food')).toEqual({ unitMinor: 5000, allStyles: true });
    expect(overrideFor(f, 'luxury', 'food')).toEqual({ unitMinor: 9000 });
    expect(overrideFor(f, 'budget', 'accommodation')).toBeNull();
    expect(withOverride(f, 'luxury', 'food', null).overrides.luxury).toEqual({});
    const cleared = withoutOverride(f, 'food');
    expect(overrideFor(cleared, 'budget', 'food')).toBeNull();
    expect(overrideFor(cleared, 'luxury', 'food')).toBeNull();
  });
  it('an assumption is set, and an empty one goes back to the default', () => {
    const f = withAssumption(filled(), 'people_per_vehicle', 6);
    expect(f.assumptions).toEqual({ people_per_vehicle: 6 });
    expect(withAssumption(f, 'people_per_vehicle', null).assumptions).toEqual({});
  });
  it('a new destination drops what belonged to the old one, and keeps the rest', () => {
    const f = filled({ activityIds: ['bm-1'], overrides: { budget: { food: { unitMinor: 1 } } }, passportChoice: 'IN', passportTravellers: 2, shoppingMinor: 100 });
    const g = withDestination(f, 'other-place');
    expect(g).toMatchObject({ destinationId: 'other-place', activityIds: [], overrides: {}, passportChoice: null, passportTravellers: null, shoppingMinor: 100 });
    expect(withDestination(f, DEST_ID)).toBe(f);
  });
});
