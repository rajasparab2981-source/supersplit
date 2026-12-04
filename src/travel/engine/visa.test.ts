import { describe, expect, it } from 'vitest';
import { TODAY, fullSet, makeDoc, makeRates, makeRequest, run, visaRow } from './fixtures';
import type { EstimateRequest, EstimateResult, VisaRow } from './types';
import { visaNeedsConfirmation, visaOutcome } from './visa';
import { VISA_SCOPE } from './wording';

const FLIGHT = { mode: 'flight', amountMinor: 1000000, per: 'person' } as const;
const go = (visa: VisaRow[], p: Partial<EstimateRequest> = {}, country = 'TT') =>
  run(makeRequest({ gettingThere: FLIGHT, passportChoice: 'IN', adults: 2, ...p }), makeDoc({ benchmarks: fullSet(), visa, country }), makeRates());
const visaLine = (r: EstimateResult) => r.styles.budget.lines.find((l) => l.key === 'visa') ?? null;
const everyText = (r: EstimateResult) => JSON.stringify([r.visa, r.notes, r.warnings, r.styles.budget.lines]);

describe('visa line', () => {
  it('no passport chosen: no amount, no entry statement, and nothing counted as missing', () => {
    const r = go([visaRow()], { passportChoice: null });
    expect(r.visa).toMatchObject({ kind: 'choose_passport', visaId: null, components: [], showScopeSentence: false, link: 'https://visa.example' });
    expect(r.visa.notes).toEqual(['Choose a passport to see visa information.']);
    for (const s of ['budget', 'comfort', 'luxury'] as const) {
      expect(r.styles[s].lines.some((l) => l.category === 'visa')).toBe(false);
      expect(r.styles[s].missingLineKeys).not.toContain('visa');
      expect(r.styles[s].partial).toBe(false);
    }
    expect(everyText(r)).not.toContain(VISA_SCOPE);
    expect(everyText(r)).not.toMatch(/e-visa|visa.free|permitted stay|Indian/i);
  });

  it('another passport or "skip": the official source only', () => {
    for (const passportChoice of ['other', 'skip'] as const) {
      const r = go([visaRow()], { passportChoice });
      expect(r.visa).toMatchObject({ kind: 'link_only', link: 'https://visa.example', components: [], showScopeSentence: false });
      expect(visaLine(r)).toBeNull();
    }
  });

  it('a domestic trip has no visa line', () => {
    const r = go([visaRow()], {}, 'IN');
    expect(r.trip.international).toBe(false);
    expect(r.visa.kind).toBe('not_applicable');
    expect(visaLine(r)).toBeNull();
  });

  it('prices the tourist default and lists the others as alternatives and notes', () => {
    const dflt = visaRow({ fee_minor: 5000 });                                             // 50.00 XTS
    const other = visaRow({ fee_minor: 20000, is_default: false, visa_type: 'Test sticker visa', stay_days: 90 });
    const cond = visaRow({ fee_minor: 0, is_default: false, conditional: true, conditions_note: 'Holders of a valid Otherland visa', visa_type: 'Test transit route' });
    const otherPassport = visaRow({ passport_country: 'ZZ', fee_minor: 1 });
    const r = go([cond, other, dflt, otherPassport]);
    const l = visaLine(r)!;
    expect(l).toMatchObject({
      category: 'visa', section: 'essentials', status: 'benchmark', visaId: dflt.id, benchmarkId: null, unitType: 'per_person',
      unitPriceMinor: 10000, quantity: 1, people: 2, days: 1, totalMinor: 20000,
      original: { amountMinor: 5000, currency: 'XTS', exponent: 2 }, rate: 0.5, rateDate: TODAY,
    });
    expect(r.visa).toMatchObject({ kind: 'priced', visaId: dflt.id, showScopeSentence: true, atLeast: false });
    expect(r.visa.alternatives).toEqual([{ visaId: other.id, visaType: 'Test sticker visa', entryMode: 'e_visa', stayDays: 90 }]);
    expect(r.visa.conditionalRoutes).toEqual([{ visaId: cond.id, visaType: 'Test transit route', conditionsNote: 'Holders of a valid Otherland visa', link: null }]);
    // The same line in every style, counted in the total.
    for (const s of ['comfort', 'luxury'] as const) expect(r.styles[s].lines.find((x) => x.key === 'visa')).toMatchObject({ totalMinor: 20000 });
    expect(r.styles.budget.categoryTotals.visa).toBe(20000);
  });

  it('counts only the travellers on that passport', () => {
    expect(visaLine(go([visaRow()], { adults: 4, passportTravellers: 3 }))).toMatchObject({ people: 3, totalMinor: 30000 });
    expect(visaLine(go([visaRow()], { adults: 4, passportTravellers: null }))).toMatchObject({ people: 4 });
    expect(visaLine(go([visaRow()], { adults: 4, passportTravellers: 9 }))).toMatchObject({ people: 4 });
  });

  it('two rows switched by the arrival date; every fee component is summed', () => {
    const until = visaRow({ entry_mode: 'visa_free', visa_type: 'Test visa-free entry', fee_minor: 0, valid_until: '2026-12-31' });
    const from = visaRow({
      valid_from: '2027-01-01', fee_minor: 5000, processing_fee_minor: 1000, other_mandatory_fee_minor: 500, other_mandatory_fee_label: 'Test arrival card',
    });
    const before = go([until, from], { startDate: '2026-12-20', endDate: '2026-12-26' });
    expect(before.visa).toMatchObject({ kind: 'priced', visaId: until.id });
    // 0 is "stated as free": a real zero, not a gap.
    expect(visaLine(before)).toMatchObject({ status: 'benchmark', unitPriceMinor: 0, totalMinor: 0, note: 'Stated as free by the official source.' });
    expect(before.styles.budget.missingLineKeys).not.toContain('visa');

    const after = go([until, from], { startDate: '2027-01-10', endDate: '2027-01-16' });
    expect(after.visa).toMatchObject({ kind: 'priced', visaId: from.id, currency: 'XTS' });
    expect(after.visa.components).toEqual([
      { label: 'Visa fee', amountMinor: 5000 }, { label: 'Processing fee', amountMinor: 1000 }, { label: 'Test arrival card', amountMinor: 500 },
    ]);
    expect(visaLine(after)).toMatchObject({ unitPriceMinor: 13000, people: 2, totalMinor: 26000, original: { amountMinor: 6500, currency: 'XTS' } });
    expect(after.visa.alternatives).toEqual([]);   // the earlier rule is not valid on that date
  });

  it('a row with no stated fee gives no amount', () => {
    const r = go([visaRow({ fee_minor: null, fee_currency: null })]);
    expect(r.visa).toMatchObject({ kind: 'fee_not_stated', components: [] });
    expect(visaLine(r)).toMatchObject({ status: 'missing', unitPriceMinor: null, totalMinor: null, note: 'Fee not stated: see the official source' });
    expect(r.styles.budget.missingLineKeys).toContain('visa');
    expect(r.styles.budget.partial).toBe(false);   // visa is not a required category
  });

  it('a visa-free row with no fee is "no visa required" at zero cost, not a gap', () => {
    const r = go([visaRow({ entry_mode: 'visa_free', fee_minor: null, fee_currency: null })]);
    expect(visaLine(r)).toMatchObject({ status: 'benchmark', unitPriceMinor: 0, totalMinor: 0, note: 'The official source states that no visa is required.' });
    expect(r.styles.budget.missingLineKeys).not.toContain('visa');
  });

  it('needs confirmation, unverified, or checked more than 60 days ago: no amount', () => {
    const cases: Partial<VisaRow>[] = [
      { needs_confirmation: true, fee_minor: null },
      { verification_status: 'unverified' },
      { last_verified_at: '2026-09-30T10:00:00+00:00' },   // 61 days before 30 November, whatever the cached flag says
      { last_verified_at: null },
    ];
    for (const c of cases) {
      const r = go([visaRow(c)]);
      expect(r.visa.kind).toBe('needs_confirmation');
      expect(visaLine(r)).toMatchObject({ status: 'missing', unitPriceMinor: null, totalMinor: null, note: 'Needs confirmation: see the official source' });
      expect(r.styles.budget.categoryTotals.visa).toBeUndefined();
    }
    expect(visaLine(go([visaRow({ last_verified_at: '2026-10-01T10:00:00+00:00' })]))).toMatchObject({ status: 'benchmark', totalMinor: 20000 });   // exactly 60 days
    expect(visaNeedsConfirmation(visaRow(), '2027-01-29')).toBe(false);
    expect(visaNeedsConfirmation(visaRow(), '2027-01-30')).toBe(true);    // the same cached row, read 61 days later
  });

  it('a trip longer than the permitted stay gets a note, not a figure', () => {
    const r = go([visaRow({ stay_days: 30 })], { startDate: '2027-01-10', endDate: '2027-02-23' });   // 45 days
    expect(r.trip.days).toBe(45);
    expect(r.visa.kind).toBe('stay_too_long');
    expect(visaLine(r)).toMatchObject({ status: 'missing', totalMinor: null, note: 'This trip (45 days) is longer than the permitted stay (30 days): see the official source' });
    // 30 days exactly is covered.
    expect(visaLine(go([visaRow({ stay_days: 30 })], { startDate: '2027-01-10', endDate: '2027-02-08' }))!.status).toBe('benchmark');
  });

  it('an unpublished mandatory extra makes the line read "at least"', () => {
    const r = go([visaRow({ has_unquantified_extra: true, unquantified_extra_label: 'Test service centre charge' })]);
    expect(visaLine(r)).toMatchObject({ atLeast: true, totalMinor: 20000 });
    expect(r.visa).toMatchObject({ atLeast: true, atLeastLabel: 'Test service centre charge' });
  });

  it('no rows for the passport, an expired row, and a missing rate', () => {
    const none = go([visaRow({ passport_country: 'ZZ' })]);
    expect(none.visa.kind).toBe('no_information');
    expect(visaLine(none)).toMatchObject({ status: 'missing', totalMinor: null, visaId: null });
    expect(go([visaRow({ valid_until: '2026-11-29' })], { startDate: '2026-11-29', endDate: '2026-11-30' }).visa.kind).toBe('no_information');

    const noRate = run(makeRequest({ gettingThere: FLIGHT, passportChoice: 'IN' }), makeDoc({ benchmarks: fullSet(), visa: [visaRow()] }), makeRates([]));
    expect(visaLine(noRate)).toMatchObject({ status: 'rate_unavailable', totalMinor: null });
    expect(noRate.warnings.map((w) => w.code)).toContain('rate_unavailable');
  });

  it('a month-only trip with different rows inside the month uses the higher cost and flags it', () => {
    const early = visaRow({ fee_minor: 5000, valid_until: '2027-01-19' });
    const late = visaRow({ fee_minor: 9000, valid_from: '2027-01-20' });
    const r = go([early, late], { startDate: null, endDate: null, month: '2027-01', days: 4 });
    expect(r.trip.startDate).toBe('2027-01-15');   // on the nominal date the cheaper rule applies
    expect(r.visa).toMatchObject({ kind: 'priced', visaId: late.id, variesWithinMonth: true });
    expect(r.visa.notes).toContain('Visa rules change within this month. The higher cost is shown; check the rule for your arrival date.');
    expect(visaLine(r)).toMatchObject({ unitPriceMinor: 18000, totalMinor: 36000 });
    // One rule all month: nothing to flag.
    expect(go([visaRow()], { startDate: null, endDate: null, month: '2027-01', days: 4 }).visa.variesWithinMonth).toBe(false);
  });

  it('visaOutcome can be used on its own', () => {
    const o = visaOutcome({ doc: makeDoc({ visa: [visaRow()] }), rates: makeRates(), today: TODAY, startDate: '2027-01-10', tripDays: 7, travellers: 1, passportChoice: 'IN' });
    expect(o.line).toMatchObject({ key: 'visa', totalMinor: 10000 });
  });
});
