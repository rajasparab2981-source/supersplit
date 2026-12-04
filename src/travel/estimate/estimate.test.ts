// The estimator's screens, drawn to text with the data layer switched off. All places, sources and amounts are made up.
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../data', () => {
  const never = () => new Promise(() => {});
  return {
    TIMEOUT_CODE: 'TIMEOUT', adminList: vi.fn(never),
    travelDestinationsList: vi.fn(never), travelRatesLatest: vi.fn(never), travelEstimateInputs: vi.fn(never),
    travelEstimatesList: vi.fn(never), travelEstimateGet: vi.fn(never), saveTravelEstimate: vi.fn(), deleteTravelEstimate: vi.fn(),
    createTripFromEstimate: vi.fn(),
  };
});

vi.mock('../../db/db', () => ({ DB: { planTrip: async () => 'trip-id' } }));

import { TripsView } from '../../views/TripsView';
import { SRC_OFFICIAL, SRC_RESEARCH, SRC_TABLE, TODAY, bench, fullSet, makeDoc, makeRates, run, visaRow, DEST_ID } from '../engine/fixtures';
import type { EstimateInputsDoc, EstimateResult } from '../engine/types';
import * as w from '../engine/wording';
import { EstimateView } from './EstimateView';
import { buildRequest, emptyForm, type EstimateForm } from './form';
import { SavedList } from './SavedList';
import { SourcesScreen } from './SourcesScreen';
import { StepCreate } from './StepCreate';
import { StepCustomise } from './StepCustomise';
import { StepPrefs } from './StepPrefs';
import { StepResult } from './StepResult';
import { StepTrip } from './StepTrip';

const noop = () => {};
const draw = (component: unknown, props: Record<string, unknown>) =>
  renderToString(h(component as never, props)).split('<!-- -->').join('').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');

const form = (p: Partial<EstimateForm> = {}): EstimateForm => ({
  ...emptyForm(TODAY), destinationId: DEST_ID, origin: 'Sampletown', startDate: '2027-01-10', endDate: '2027-01-16', adults: 2, children: 1, travelStyle: 'budget', ...p,
});

/** A destination abroad with a mix: a verified hotel, unverified research food, a "from" ticket, an official maximum, no local transport. */
function sample(p: Partial<EstimateForm> = {}) {
  const tower = bench({ category: 'activities', subcategory: 'test_tower', label: 'Test Tower ticket', unit_type: 'per_activity', amount_typical_minor: 2000, currency_code: 'XTS', basis: 'from_price' });
  const doc = makeDoc({
    benchmarks: [
      bench({ category: 'accommodation', subcategory: 'budget_hotel', unit_type: 'per_room_per_night', amount_low_minor: 250000, amount_typical_minor: 300000, amount_high_minor: 400000, occupancy: 2, observed_on: '2026-10-15' }),
      bench({ category: 'food', subcategory: 'local_restaurants', unit_type: 'per_person_per_day', amount_typical_minor: 50000, source_id: SRC_RESEARCH, verification_status: 'unverified', observation_count: 3, observed_on: '2026-11-03' }),
      tower,
      bench({ category: 'accommodation', subcategory: 'upper_reference', unit_type: 'per_room_per_night', basis: 'ceiling', amount_typical_minor: null, amount_high_minor: 18200, currency_code: 'XTS', source_id: SRC_TABLE }),
    ],
    visa: [visaRow()],
    holidays: [{ date: '2027-01-14', name: 'Test Day', tentative: false, source_id: SRC_OFFICIAL }],
    seasonal: [{ month: 1, season_type: 'peak', demand_level: 'high', mean_temp_c: 24, rainfall_mm: 12, climate_source_id: null, last_verified_at: null }],
  });
  const f = form({ gettingThereMinor: 1200000, shoppingMinor: 500000, activityIds: [tower.id], ...p });
  const rates = makeRates();
  const result = run(buildRequest(f), doc, rates);
  return { form: f, doc, rates, result, tower };
}
const resultProps = (s: { form: EstimateForm; doc: EstimateInputsDoc; result: EstimateResult }) => ({
  form: s.form, setForm: noop, doc: s.doc, result: s.result, today: TODAY, notice: null, premium: false, saving: false,
  onBack: noop, onCustomise: noop, onCreate: noop, onSave: noop, onOpenSources: noop, onOpenSaved: noop,
});

describe('entry point on Trips', () => {
  it('offers "Estimate a trip cost" and keeps the blank plan, labelled "Start a blank plan"', () => {
    const props = { groups: [], trips: [], tripTotals: {}, toast: noop, onOpenPlanner: noop, onGoGroups: noop, onOpenPlan: noop, premium: false };
    const html = draw(TripsView, { ...props, onEstimate: noop });
    expect(html).toContain('Estimate a trip cost');
    expect(html).toContain('Start a blank plan');
    expect(html).toContain('Estimating a trip cost is free.');
    // Without the estimator wired in, only the blank plan is offered.
    expect(draw(TripsView, props)).not.toContain('Estimate a trip cost');
  });
});

describe('EstimateView', () => {
  it('first paints step 1 of 5 while the destinations load, and offers the saved estimates', () => {
    const html = draw(EstimateView, { userId: 'u1', groups: [], memberCounts: {}, premium: false, toast: noop, onOpenPlan: noop, onTripCreated: noop });
    expect(html).toContain('Step 1 of 5');
    expect(html).toContain('Plan your trip');
    for (const label of ['From', 'Destination', 'Exact dates', 'Month and days', 'Adults', 'Children', 'Saved estimates']) expect(html, label).toContain(label);
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain('Choose a destination from the list.');      // reminders wait for a first try at "Next"
    expect(html).not.toMatch(/\b(RPC|jsonb|uuid|benchmark_id)\b/i);
  });
});

describe('step 1: plan your trip', () => {
  const places = Array.from({ length: 10 }, (_, i) => ({ id: `d${i}`, name: `Testville ${i}`, city: `Testville ${i}`, region: 'Test Region', country_name: 'Testland' }));
  const props = (p: Partial<EstimateForm>, list: Record<string, unknown>) =>
    ({ form: { ...emptyForm(TODAY), ...p }, setForm: noop, today: TODAY, destinations: { data: null, loading: false, problem: null, reload: noop, ...list }, onNext: noop, onOpenSaved: noop });

  it('offers only SplitPro\'s own destinations, a few at a time, and says what is still missing', () => {
    const html = draw(StepTrip, props({}, { data: places }));
    expect(html.match(/class="list-row"/g)?.length).toBe(8);
    expect(html).toContain('Showing 8 of 10 places. Type to find another.');
    expect(html).not.toContain('Choose a destination from the list.');
    expect(html).toContain('Test Region, Testland');
  });
  it('shows the chosen place, the trip length, and no problems once complete', () => {
    const html = draw(StepTrip, props({ destinationId: 'd3', startDate: '2027-01-28', endDate: '2027-02-03' }, { data: places }));
    expect(html).toContain('<b>Testville 3</b>');
    expect(html).toContain('7 days, 6 nights. Arrival and departure days both count.');
    expect(html).not.toContain('ta-problems');
  });
  it('month and days: a month, a year and a day count, with the nominal-date note', () => {
    const html = draw(StepTrip, props({ dateMode: 'month', month: '2027-02', days: 5 }, { data: places }));
    expect(html).toMatch(/<option value="2" selected="">February<\/option>/);
    expect(html).toMatch(/<option value="2027" selected="">2027<\/option>/);
    expect(html).toContain('February 2027. Without exact dates, the 15th is used wherever a date is needed.');
  });
  it('says plainly when the list could not be loaded, with a way to try again', () => {
    const html = draw(StepTrip, props({}, { problem: { kind: 'offline', message: w.OFFLINE } }));
    expect(html).toContain('You are offline. Connect to the internet and try again.');
    expect(html).toContain('Try again');
    expect(draw(StepTrip, props({}, { data: [] }))).toContain('There are no destinations to estimate yet.');
  });
});

describe('step 2: your preferences', () => {
  it('abroad: asks for the passport with nothing chosen, and states nothing about entry before a choice', () => {
    const s = sample();
    const html = draw(StepPrefs, { form: s.form, setForm: noop, doc: s.doc, result: s.result, onBack: noop, onNext: noop });
    for (const label of ['Travel style', 'Accommodation level (Budget)', 'Room sharing', 'Food level (Budget)', 'Local transport (Budget)', 'Return fare (your own figure)',
      'Shopping allowance per person, whole trip (optional)', 'Contingency (%)', 'Indian passport', 'Another passport', 'Skip this', 'Test Tower ticket']) expect(html, label).toContain(label);
    expect(html).toContain(w.PASSPORT_WHY);
    expect(html.match(/class="chip selectable " aria-pressed="false"/g)?.length).toBe(3);
    expect(html).not.toContain('For Indian ordinary passport holders');
    expect(html).not.toContain('Travellers on this passport');
    // The own-figure fields exist because hotels and food often have no figure.
    expect(html).toContain('Your own rate per room per night (optional)');
    expect(html).toContain('Your own food figure per person per day (optional)');
    // A level with no figure says so under its field.
    expect(html).toContain('No benchmark. This line has no figure yet.');
    expect(html).toMatch(/<option value="budget_hotel" selected="">Budget hotel( \(figure held\))?<\/option>/);
  });
  it('the visa traveller count appears only for the Indian passport; another passport gets the official-source line', () => {
    const indian = sample({ passportChoice: 'IN' });
    expect(draw(StepPrefs, { form: indian.form, setForm: noop, doc: indian.doc, result: indian.result, onBack: noop, onNext: noop })).toContain('Travellers on this passport');
    const other = sample({ passportChoice: 'other' });
    const html = draw(StepPrefs, { form: other.form, setForm: noop, doc: other.doc, result: other.result, onBack: noop, onNext: noop });
    expect(html).toContain(w.PASSPORT_NOT_INDIAN);
    expect(html).not.toContain('Travellers on this passport');
  });
  it('a trip inside India has no passport question; a dorm bed has no room sharing', () => {
    const doc = makeDoc({ country: 'IN', benchmarks: fullSet() });
    const f = form({ levels: { budget: { accommodation: 'hostel_dorm_bed' } } });
    const html = draw(StepPrefs, { form: f, setForm: noop, doc, result: run(buildRequest(f), doc), onBack: noop, onNext: noop });
    expect(html).not.toContain('Passport');
    expect(html).not.toContain('Room sharing');
    expect(html).toContain('Your own rate per bed per night (optional)');
  });
});

describe('step 3: your estimate', () => {
  it('shows the total, per person and per day, the breakdown with sources, and every caveat', () => {
    const s = sample();
    const html = draw(StepResult, resultProps(s));
    const est = s.result.styles.budget;
    expect(est.partial).toBe(false);
    expect(html).toContain('Group total');
    // 3 travellers, 7 days: flight 36,000 + stay 2 rooms x 3,000 x 6 + food 500 x 3 x 7 + tower 40 x 3 + shopping 15,000, plus 10%.
    expect(est.subtotalMinor).toBe(3600000 + 3600000 + 1050000 + 12000 + 1500000);
    expect(html).toContain('₹1,07,382');
    expect(html).toContain('Per person');
    expect(html).toContain('₹35,794');
    expect(html).toContain('Per person per day');
    expect(html).toContain(w.ESTIMATE_NOT_A_QUOTE);
    expect(html).toContain('₹3,000 per room per night x 2 rooms x 6 nights');
    expect(html).toContain('Typical range: ₹30,000 to ₹48,000');
    expect(html).toContain('Testville Transit Authority, as of October 2026.');
    expect(html).toContain('SplitPro research, as of November 2026.');
    expect(html).toContain('>Unverified<');
    expect(html).toContain('>Your own figure<');
    expect(html).toContain('Getting there: your own figure.');
    expect(html).toContain('From ₹40: the lowest posted price; yours may be higher.');
    expect(html).toContain("This total includes 'from' prices; the real cost may be higher.");
    expect(html).toContain('Published as XTS 20.00. Converted at the rate of 30 November 2026.');
    expect(html).toContain('Contingency: 10% on every category above');
    // Missing information, plainly.
    expect(html).toContain('Missing information');
    expect(html).toContain('Local transport: Public transport: No benchmark');
    // Confidence, assumptions, season, holidays.
    expect(html).toContain(w.CONFIDENCE_SENTENCE);
    expect(html).toContain('3 of 5 lines are your own figures'.replace('3 of 5', `${est.confidence.userLines} of ${est.confidence.linesWithFigure}`));
    expect(html).toContain('Travellers taking part in each activity: <b>all travellers</b>');
    expect(html).toContain(w.DAY_POLICY);
    expect(html).toContain('January: about 24°C on average, about 12 mm of rain, peak season, high demand.');
    expect(html).toContain(w.CLIMATE_AREA_AVERAGE);
    expect(html).toContain('Public holiday on these dates: may be busier.');
    expect(html).toContain('14 January 2027: Test Day');
    // The official maximum is reference only.
    expect(html).toContain('Official maximum allowance for government travellers: up to XTS 182.00 per night. Not a typical price.');
    expect(html).toContain(w.REFERENCE_ONLY);
    // Rates and planned-only lines.
    expect(html).toContain('Indicative reference rate as of 30 November 2026. Card, ATM and cash rates differ.');
    expect(html).toContain(w.CONVERTED_AMOUNT_CAVEAT);
    expect(html).toContain(w.PLANNED_ONLY);
    expect(html).toContain(w.PREMIUM_TO_SAVE);
    for (const action of ['Create a trip from this', 'Customise the lines', 'Save estimate', 'Data sources', 'Saved estimates']) expect(html).toContain(action);
  });

  it('before a passport is chosen the visa note only asks for one; nothing about entry or fees is stated', () => {
    const html = draw(StepResult, resultProps(sample()));
    expect(html).toContain('Choose a passport to see visa information.');
    for (const not of ['For Indian ordinary passport holders', 'Entry is decided at the border', 'Visa fee', 'Official source']) expect(html, not).not.toContain(not);
  });
  it('the Indian passport gets the fee in the currency published, the fixed sentence and the official source; another passport gets the source only', () => {
    const indian = draw(StepResult, resultProps(sample({ passportChoice: 'IN' })));
    expect(indian).toContain('Visa fee: XTS 50.00. Per traveller on this passport.');
    expect(indian).toContain(w.VISA_SENTENCE);
    expect(indian).toContain('href="https://visa.example"');
    expect(indian).toContain('Official source: Testland immigration');
    const other = draw(StepResult, resultProps(sample({ passportChoice: 'other' })));
    expect(other).toContain('Check the official source for visa requirements.');
    expect(other).toContain('href="https://visa.example"');
    for (const not of ['For Indian ordinary passport holders', 'Entry is decided at the border', 'Visa fee']) expect(other, not).not.toContain(not);
  });

  it('a partial estimate is a labelled subtotal, and a style with gaps reads "Incomplete", never a number', () => {
    const s = sample({ gettingThereMinor: null });
    const html = draw(StepResult, resultProps(s));
    expect(s.result.styles.budget.partial).toBe(true);
    expect(html).toContain('Subtotal: excludes getting there');
    expect(html).toContain('Per person (subtotal)');
    expect(html).not.toContain('Group total');
    expect(html.match(/class="te-style-amt">Incomplete</g)?.length).toBe(3);
    // With the gap filled, Budget shows its total; Comfort and Luxury have no hotel or food figure and stay incomplete.
    const full = draw(StepResult, resultProps(sample()));
    expect(full.match(/class="te-style-amt">Incomplete</g)?.length).toBe(2);
    expect(full).toMatch(/aria-pressed="true"><span class="te-style-name">Budget<\/span><span class="te-style-amt">₹1,07,382</);
  });

  it('says which lines changed when a saved estimate or draft is opened again', () => {
    const html = draw(StepResult, { ...resultProps(sample()), notice: { title: w.RECALCULATED_NEW_DATA, lines: ['Food: was ₹500, now no benchmark'] } });
    expect(html).toContain('The cost data has been updated since you last opened this.');
    expect(html).toContain('Food: was ₹500, now no benchmark');
  });

  it('never shows a real expense, an invented price, or an em dash', () => {
    const html = draw(StepResult, resultProps(sample()));
    expect(html).not.toContain('—');
    expect(html.toLowerCase()).not.toContain('spent');
    expect(html.toLowerCase()).not.toContain('actual');
    // Every rupee amount on the page is one the engine produced (or the range and "from" figures derived from its rows).
    const s = sample();
    const est = s.result.styles.budget;
    const known = new Set<number>([est.totalMinor, est.subtotalMinor, est.contingencyMinor, est.perPersonMinor, est.perPersonPerDayMinor, est.rangeMinor?.low ?? 0, est.rangeMinor?.high ?? 0]);
    for (const l of est.lines) for (const v of [l.totalMinor, l.unitPriceMinor, l.lowTotalMinor, l.highTotalMinor]) if (v != null) known.add(v);
    for (const v of Object.values(est.categoryTotals)) known.add(v);
    for (const st of Object.values(s.result.styles)) if (st.comparable) known.add(st.totalMinor);
    const shown = [...html.matchAll(/₹([\d,]+(?:\.\d\d)?)/g)].map((m) => Math.round(Number(m[1]!.replace(/,/g, '')) * 100));
    expect(shown.length).toBeGreaterThan(10);
    for (const v of shown) expect(known.has(v), `₹${v / 100} is not from the engine`).toBe(true);
  });
});

describe('step 4: customise', () => {
  it('lists every line as something to edit, with the assumptions the figures rest on', () => {
    const s = sample();
    const base = run({ ...buildRequest(s.form), overrides: null }, s.doc, s.rates);
    const html = draw(StepCustomise, { form: s.form, setForm: noop, doc: s.doc, result: s.result, baseResult: base, onBack: noop, onNext: noop });
    for (const l of s.result.styles.budget.lines) expect(html, l.label).toContain(`aria-label="Edit ${l.label}"`);
    expect(html).toContain('Style you are editing');
    expect(html).toContain('Travellers taking part in each activity');
    expect(html).toContain('placeholder="All travellers"');
    expect(html).toContain("These numbers are SplitPro's assumptions, not sourced data.");
    expect(html).toContain('Next: create trip');
  });
  it('an edited line is labelled as the user\'s own, and the total follows it', () => {
    const s = sample({ overrides: { budget: { food: { unitMinor: 80000, people: 2 } } } });
    const html = draw(StepCustomise, { form: s.form, setForm: noop, doc: s.doc, result: s.result, baseResult: null, onBack: noop, onNext: noop });
    expect(html).toContain('₹800 per person per day x 2 people x 7 days');
    expect(s.result.styles.budget.subtotalMinor).toBe(3600000 + 3600000 + 80000 * 2 * 7 + 12000 + 1500000);
    expect(html).not.toContain('SplitPro research, as of');   // nothing of the replaced figure is shown with the user's own
  });
});

describe('step 5: create trip', () => {
  const groups = [{ id: 'g1', name: 'Test travellers', emoji: '🧳' }];
  const props = (s: ReturnType<typeof sample>, extra: Record<string, unknown> = {}) => ({
    form: s.form, result: s.result, groups, memberCounts: { g1: 4 }, premium: true, busy: false, problem: null, onBack: noop, onCreate: noop, onOpenPlan: noop, ...extra,
  });

  it('shows the group fit, exactly what will be saved, what is not included, and the stated limit', () => {
    const s = sample();
    const html = draw(StepCreate, props(s));
    expect(html).toContain('4 members; estimate is for 2 adults and 1 child');
    expect(html).toContain(w.PEOPLE_TAB_LIMITATION);
    expect(html).toContain('What will be saved');
    expect(html).toContain('Planned budget lines (5)');
    expect(html).toContain('10 January 2027 to 16 January 2027');
    expect(html).toContain('Transport · ₹12,000 x 1 x 3 x 1 (price x quantity x people x days)');
    expect(html).toContain("10% (saved as the plan's buffer, not as a line)");
    expect(html).toContain('Overall budget');
    expect(html).toContain('₹1,07,382');                       // the Planner's total equals the estimate's total
    expect(html).toContain('Not included');
    expect(html).toContain('Local transport: Public transport: No benchmark');
    expect(html).toContain('>Create trip<');
    expect(html).toContain(w.PLANNED_ONLY);
    expect(html).not.toContain('ta-problems');
  });
  it('a partial estimate must be confirmed and sets no overall budget; a month-only trip saves no dates', () => {
    const s = sample({ gettingThereMinor: null, dateMode: 'month', month: '2027-02', days: 5 });
    const html = draw(StepCreate, props(s));
    expect(html).toContain(w.PARTIAL_HANDOFF);
    expect(html).toContain('Tick the box above to confirm you want a trip from an incomplete estimate.');
    expect(html).toContain('(no overall budget is set)');
    expect(html).toContain('None (February 2027, 5 days)');
    expect(html).toContain(w.NO_DATES_SAVED);
    expect(html).toMatch(/<button type="button" class="btn btn-primary" disabled="">Create trip<\/button>/);
  });
  it('without Premium the way forward is the Premium page; with no group yet a new one is named', () => {
    const html = draw(StepCreate, props(sample(), { premium: false, groups: [], memberCounts: {} }));
    expect(html).toContain('Creating a trip needs Premium');
    expect(html).toContain('>See Premium<');
    expect(html).toContain('New group name');
    expect(html).toContain('Other travellers (optional)');
    expect(html).toContain('1 member; estimate is for 2 adults and 1 child');
  });
  it('a refused or timed-out call is shown plainly, and a retry is said to be safe', () => {
    const html = draw(StepCreate, props(sample(), { problem: { kind: 'timeout', message: w.TIMED_OUT } }));
    expect(html).toContain(w.TIMED_OUT);
    expect(html).toContain(w.RETRY_IS_SAFE);
    expect(draw(StepCreate, props(sample(), { problem: { kind: 'other', message: 'You can keep up to 30 saved estimates. Delete one to save another.' } })))
      .toContain('You can keep up to 30 saved estimates. Delete one to save another.');
  });
});

describe('data sources and saved estimates', () => {
  it('lists the sources behind the estimate with kind, use, credit, and the exchange-rate feed', () => {
    const s = sample({ passportChoice: 'IN' });
    const html = draw(SourcesScreen, { doc: s.doc, rates: s.rates, result: s.result, onBack: noop });
    expect(html).toContain(w.SOURCES_INTRO);
    expect(html).toContain('Testville Transit Authority');
    expect(html).toContain('SplitPro research');
    expect(html).toContain('Official maximums (reference only)');
    expect(html).toContain('Testland immigration');
    expect(html).toContain('Exchange rates: test feed, rate date 30 November 2026.');
    expect(html).toContain(w.ESTIMATE_NOT_A_QUOTE);
    expect(html).not.toContain('Test community');   // a source nothing rests on is not listed
  });
  it('the saved list paints its waiting state', () => {
    const html = draw(SavedList, { online: true, premium: true, toast: noop, onOpen: noop, onBack: noop, destinationName: () => '' });
    expect(html).toContain('Saved estimates');
    expect(html).toContain("Opening one recalculates it with today's figures and exchange rates.");
    expect(html).toContain('aria-busy="true"');
  });
});
