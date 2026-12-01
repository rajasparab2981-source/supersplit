// How the estimator writes numbers, lines, sources and problems. All data is made up.
import { describe, expect, it } from 'vitest';
import { SRC_OFFICIAL, SRC_RESEARCH, SRC_TABLE, bench, fullSet, makeDoc, makeRates, makeRequest, run, visaRow } from '../engine/fixtures';
import type { EstimateLine, EstimateRequest, EstimateResult, TravelStyle } from '../engine/types';
import {
  CONFIDENCE_LABELS, NO_FIGURE, categoryTitle, categoryWords, climateNote, foreign, headline, holidayNote, inr, lineFormula, lineOriginal,
  lineSource, lineTags, linesByCategory, problemOf, rateLines, rateSourceLines, sourceEntries, upperReferenceSentence,
} from './format';

const FLIGHT = { mode: 'flight', amountMinor: 1000000, per: 'person' } as const;
const req = (p: Partial<EstimateRequest> = {}) => makeRequest({ gettingThere: FLIGHT, ...p });
const line = (r: EstimateResult, key: string, style: TravelStyle = 'budget'): EstimateLine => {
  const l = r.styles[style].lines.find((x) => x.key === key);
  if (!l) throw new Error(`no line ${key}`);
  return l;
};

describe('amounts', () => {
  it('nothing is shown as a dash, never as zero; a real zero is shown as zero', () => {
    expect(inr(null)).toBe(NO_FIGURE);
    expect(inr(undefined)).toBe('-');
    expect(inr(Number.NaN)).toBe('-');
    expect(inr(0)).toBe('₹0');
  });
  it('rupees in Indian grouping; paise appear whenever there are any, so lines add up to the total shown', () => {
    expect(inr(123456700)).toBe('₹12,34,567');
    expect(inr(123456750)).toBe('₹12,34,567.50');
    expect(inr(5)).toBe('₹0.05');
    expect(foreign(18200, 'USD', 2)).toBe('USD 182.00');
    expect(foreign(9000, 'XXX', 0)).toBe('XXX 9,000');
  });
});

describe('headline and categories', () => {
  it('a complete estimate is a group total; a partial one is a labelled subtotal naming what is missing', () => {
    const full = run(req(), makeDoc({ benchmarks: fullSet() }));
    expect(headline(full.styles.budget)).toBe('Group total');
    const gaps = run(makeRequest(), makeDoc({ benchmarks: fullSet().filter((b) => b.category !== 'food') }));
    expect(headline(gaps.styles.budget)).toBe('Subtotal: excludes getting there, food');
    expect(categoryTitle('local_transport')).toBe('Local transport');
    expect(categoryWords('connectivity')).toBe('SIM and internet');
    expect(categoryWords('accommodation')).toBe('accommodation');
  });
  it('lines are grouped by category in the engine\'s order, with each category\'s total', () => {
    const r = run(req({ shoppingMinor: 100000 }), makeDoc({ benchmarks: fullSet() }));
    expect(linesByCategory(r.styles.budget).map((g) => [g.category, g.lines.length, g.total])).toEqual([
      ['getting_there', 1, 1000000], ['accommodation', 1, 1800000], ['food', 1, 350000], ['local_transport', 1, null], ['shopping', 1, 100000],
    ]);
  });
});

describe('one line', () => {
  const metro = () => bench({ category: 'local_transport', subcategory: 'public_transport', unit_type: 'per_ride', amount_typical_minor: 4350 });

  it('says how its total is reached, naming what each number counts', () => {
    const r = run(req({ adults: 4 }), makeDoc({ benchmarks: [...fullSet(), metro()] }));
    expect(lineFormula(line(r, 'accommodation'))).toBe('₹3,000 per room per night x 2 rooms x 6 nights');
    expect(lineFormula(line(r, 'food'))).toBe('₹500 per person per day x 4 people x 7 days');
    expect(lineFormula(line(r, 'local_transport'))).toBe('₹43.50 per ride x 2 rides a day x 4 people x 7 days');
    expect(lineFormula(line(r, 'getting_there'))).toBe('₹10,000 per person x 4 people');
    const one = run(req({ gettingThere: { mode: 'own_vehicle', amountMinor: 500000, per: 'group' } }), makeDoc({ benchmarks: fullSet() }));
    expect(lineFormula(line(one, 'getting_there'))).toBe('₹5,000 for the group');
    expect(lineFormula(line(one, 'accommodation'))).toBe('₹3,000 per room per night x 1 room x 6 nights');
  });
  it('a fixed total, a line with no figure, and a number the user changed', () => {
    const r = run(req({ overrides: { budget: { food: { fixedTotalMinor: 999900 }, getting_there: { days: 2 } } } }), makeDoc({ benchmarks: fullSet() }));
    expect(lineFormula(line(r, 'food'))).toBe('₹9,999 in total');
    expect(lineFormula(line(r, 'local_transport'))).toBe('');
    expect(lineFormula(line(r, 'getting_there'))).toBe('₹10,000 per person x 1 person x 2 days');   // an unusual number is never hidden
  });

  it('names its source and "as of" date; the user\'s own figures are labelled as theirs', () => {
    const research = bench({ category: 'food', subcategory: 'local_restaurants', unit_type: 'per_person_per_day', amount_typical_minor: 50000, source_id: SRC_RESEARCH, observed_on: '2026-11-03' });
    const hotel = bench({ category: 'accommodation', subcategory: 'budget_hotel', unit_type: 'per_room_per_night', observed_on: '2026-10-15' });
    const doc = makeDoc({ benchmarks: [research, hotel], visa: [visaRow({ last_verified_at: '2026-11-20T06:00:00+00:00' })] });
    const r = run(req({ passportChoice: 'IN', shoppingMinor: 100000 }), doc);
    expect(lineSource(line(r, 'food'), doc.sources)).toBe('SplitPro research, as of November 2026.');
    expect(lineSource(line(r, 'accommodation'), doc.sources)).toBe('Testville Transit Authority, as of October 2026.');
    expect(lineSource(line(r, 'visa'), doc.sources)).toBe('Testville Transit Authority, checked 20 November 2026.');
    expect(lineSource(line(r, 'getting_there'), doc.sources)).toBe('Getting there: your own figure.');
    expect(lineSource(line(r, 'shopping'), doc.sources)).toBe('Your own figure.');
    expect(lineSource(line(r, 'local_transport'), doc.sources)).toBe('');
    // An edited line keeps nothing of the benchmark it replaced.
    const edited = run(req({ overrides: { budget: { food: { unitMinor: 70000 } } } }), doc);
    expect(lineSource(line(edited, 'food'), doc.sources)).toBe('Your own figure.');
    expect(lineTags(line(edited, 'food'))).toEqual([{ label: 'Your own figure', tone: 'info' }]);
  });

  it('labels unverified figures, "from" prices, wider places, old rates and "not needed"', () => {
    const rows = [
      bench({ category: 'accommodation', subcategory: 'budget_hotel', unit_type: 'per_room_per_night', verification_status: 'unverified', geo_scope: 'country' }),
      bench({ category: 'food', subcategory: 'local_restaurants', unit_type: 'per_person_per_day', basis: 'from_price', currency_code: 'XTS', amount_typical_minor: 900 }),
    ];
    const r = run(req({ overrides: { budget: { getting_there: { notNeeded: true } } } }), makeDoc({ benchmarks: rows }),
      makeRates([{ quote: 'XTS', rate: 0.5, rate_date: '2026-11-20' }]));
    expect(lineTags(line(r, 'accommodation'))).toEqual([{ label: 'Unverified', tone: 'warn' }, { label: 'Testland-wide figure', tone: 'mute' }]);
    expect(lineTags(line(r, 'food')).map((t) => t.label)).toEqual(['From price', 'Older exchange rate']);
    expect(lineTags(line(r, 'getting_there'))).toEqual([{ label: 'Not needed', tone: 'info' }]);
    expect(lineTags(line(r, 'local_transport'))).toEqual([]);
    expect(lineOriginal(line(r, 'food'))).toBe('Published as XTS 9.00. Converted at the rate of 20 November 2026.');
    expect(lineOriginal(line(r, 'accommodation'))).toBe('');   // a rupee figure needs no rate
    expect(rateLines(r.styles.budget)).toEqual(['Indicative reference rate as of 20 November 2026. Card, ATM and cash rates differ.']);
    expect(rateLines(run(req(), makeDoc({ benchmarks: fullSet() })).styles.budget)).toEqual([]);
  });
});

describe('official maximums', () => {
  it('use the fixed sentence for their table, in the currency published', () => {
    const us = { id: SRC_TABLE, name: 'US State Department', source_type: 'allowance_table' as const, licence: null, attribution_text: null, link_policy: 'name_only' as const, url: null };
    const doc = makeDoc({ sources: [us], currencies: [{ code: 'INR', minor_exponent: 2, symbol: '₹' }, { code: 'USD', minor_exponent: 2, symbol: '$' }], benchmarks: [
      bench({ category: 'accommodation', subcategory: 'upper_reference', unit_type: 'per_room_per_night', basis: 'ceiling', amount_typical_minor: null, amount_high_minor: 18200,
        currency_code: 'USD', source_id: SRC_TABLE, source_edition: 'November 2026', source_effective_date: '2026-10-01' }),
      bench({ category: 'food', subcategory: 'upper_reference', unit_type: 'per_person_per_day', basis: 'ceiling', amount_typical_minor: null, amount_high_minor: 950000,
        currency_code: 'INR', source_id: SRC_OFFICIAL }),
    ] });
    const r = run(req(), doc);
    const [lodging, meals] = r.upperReferences;
    expect(upperReferenceSentence(lodging!, doc.sources))
      .toBe('US State Department maximum allowance for its own travellers (November 2026 table, row effective 1 October 2026): up to US$ 182 per night. Not a typical price.');
    expect(upperReferenceSentence(meals!, doc.sources))
      .toBe('Official maximum allowance for government travellers: up to INR 9,500.00 for meals and incidentals, per day. Not a typical price.');
    // A maximum is never a line and never in a total.
    expect(r.styles.budget.lines.some((l) => l.benchmarkId === lodging!.benchmarkId)).toBe(false);
    expect(r.styles.budget.subtotalMinor).toBe(1000000);
  });
});

describe('season, holidays, confidence', () => {
  it('holidays: "on these dates" with exact dates, the whole month otherwise', () => {
    const holidays = [{ date: '2027-01-14', name: 'Test Day', tentative: false, source_id: null }, { date: '2027-01-26', name: 'Other Test Day', tentative: true, source_id: null }];
    const doc = makeDoc({ benchmarks: fullSet(), holidays });
    expect(holidayNote(run(req(), doc), null)).toEqual({ sentence: 'Public holiday on these dates: may be busier.', items: ['14 January 2027: Test Day'] });
    const monthly = run(req({ startDate: null, endDate: null, month: '2027-01', days: 4 }), doc);
    expect(holidayNote(monthly, '2027-01')).toEqual({ sentence: 'Public holidays in January: Test Day, Other Test Day; may be busier.', items: [] });
    expect(holidayNote(run(req(), makeDoc({ benchmarks: fullSet() })), null)).toBeNull();
  });
  it('climate: the trip\'s first month, only what is held', () => {
    const doc = makeDoc({ seasonal: [{ month: 1, season_type: 'peak', demand_level: 'high', mean_temp_c: 24.4, rainfall_mm: 12, climate_source_id: null, last_verified_at: null }] });
    expect(climateNote(doc, '2027-01-10')).toBe('January: about 24°C on average, about 12 mm of rain, peak season, high demand.');
    expect(climateNote(doc, '2027-02-10')).toBeNull();
  });
  it('confidence levels have plain labels', () => {
    expect(Object.values(CONFIDENCE_LABELS).map((c) => c.label)).toEqual(['High confidence', 'Medium confidence', 'Low confidence', 'Insufficient data']);
  });
});

describe('data sources', () => {
  it('lists only the sources something on screen rests on, with what each is used for and a link only where allowed', () => {
    const sources = [
      { id: SRC_OFFICIAL, name: 'Testville Transit Authority', source_type: 'official' as const, licence: 'Open terms', attribution_text: 'Contains Testville data', link_policy: 'deep_link' as const, url: 'https://transit.example/fares' },
      { id: SRC_RESEARCH, name: 'SplitPro research', source_type: 'operator_research' as const, licence: null, attribution_text: null, link_policy: 'name_only' as const, url: 'https://should-not-show.example' },
      { id: SRC_TABLE, name: 'Unused table', source_type: 'allowance_table' as const, licence: null, attribution_text: null, link_policy: 'home_page_only' as const, url: 'http://not-https.example' },
    ];
    const doc = makeDoc({ sources, benchmarks: [
      bench({ category: 'food', subcategory: 'local_restaurants', unit_type: 'per_person_per_day', source_id: SRC_RESEARCH }),
      bench({ category: 'accommodation', subcategory: 'budget_hotel', unit_type: 'per_room_per_night' }),
    ], visa: [visaRow()], holidays: [{ date: '2027-01-14', name: 'Test Day', tentative: false, source_id: SRC_OFFICIAL }] });
    const r = run(req({ passportChoice: 'IN' }), doc);
    expect(sourceEntries(doc, r)).toEqual([
      { id: SRC_OFFICIAL, name: 'Testville Transit Authority', type: 'Official source', licence: 'Open terms', attribution: 'Contains Testville data',
        owner: 'Testland immigration', url: 'https://transit.example/fares', homePageOnly: false, usedFor: ['Accommodation', 'Visa', 'Public holidays'] },
      { id: SRC_RESEARCH, name: 'SplitPro research', type: 'SplitPro research', licence: null, attribution: null, owner: null, url: null, homePageOnly: false, usedFor: ['Food'] },
    ]);
    // Only the user's own figures: no sources at all.
    expect(sourceEntries(makeDoc({ sources }), run(req(), makeDoc({ sources })))).toEqual([]);
  });
  it('names the exchange-rate feed only for rates a shown figure was converted with', () => {
    const doc = makeDoc({ benchmarks: [bench({ category: 'food', subcategory: 'local_restaurants', unit_type: 'per_person_per_day', currency_code: 'XTS' })] });
    const rates = makeRates([{ quote: 'XTS', rate: 0.5 }, { quote: 'XXX', rate: 4 }]);
    expect(rateSourceLines(run(req(), doc, rates), rates)).toEqual(['Exchange rates: test feed, rate date 30 November 2026.']);
    expect(rateSourceLines(run(req(), makeDoc({ benchmarks: fullSet() }), rates), rates)).toEqual([]);
  });
});

describe('problems', () => {
  it('offline and timed out are said plainly; Premium and "not set up" are recognised; anything else is passed on', () => {
    expect(problemOf(new Error('TypeError: Failed to fetch'))).toEqual({ kind: 'offline', message: 'You are offline. Connect to the internet and try again.' });
    expect(problemOf(new Error('whatever'), false).kind).toBe('offline');
    expect(problemOf({ code: 'TIMEOUT', message: 'This took too long and was stopped.' })).toEqual({ kind: 'timeout', message: 'This is taking too long. Check your connection and try again.' });
    expect(problemOf({ code: 'P0003', message: 'Premium required' })).toEqual({ kind: 'premium', message: 'This needs Premium. Your estimate is still here.' });
    expect(problemOf({ code: 'PGRST202', message: 'Could not find the function' }).kind).toBe('not_set_up');
    expect(problemOf({ code: '22023', message: 'You can keep up to 30 saved estimates. Delete one to save another.' }))
      .toEqual({ kind: 'other', message: 'You can keep up to 30 saved estimates. Delete one to save another.' });
    expect(problemOf(null)).toEqual({ kind: 'other', message: 'Something went wrong. Please try again.' });
  });
});
