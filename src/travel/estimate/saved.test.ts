// What is remembered about a calculation, and what is said when it is opened again. All data is made up.
import { describe, expect, it } from 'vitest';
import { DEST_ID, TODAY, bench, fullSet, makeDoc, makeRates, makeRequest, run, visaRow } from '../engine/fixtures';
import { requestFromSavedInputs } from '../engine/handoff';
import type { EstimateRequest } from '../engine/types';
import { emptyForm, type EstimateForm } from './form';
import { changeNotice, changeSentence } from './format';
import { SNAPSHOT_MAX_LINES, buildSaveRequest, compareWithSnapshot, defaultEstimateName, readSnapshot, snapshotOf } from './saved';

const FLIGHT = { mode: 'flight', amountMinor: 1000000, per: 'person' } as const;
const req = (p: Partial<EstimateRequest> = {}) => makeRequest({ gettingThere: FLIGHT, ...p });
const hotel = () => bench({ category: 'accommodation', subcategory: 'budget_hotel', unit_type: 'per_room_per_night', amount_typical_minor: 12000, currency_code: 'XTS', occupancy: 2 });
const food = () => bench({ category: 'food', subcategory: 'local_restaurants', unit_type: 'per_person_per_day', amount_typical_minor: 50000 });

describe('snapshot', () => {
  it('holds the chosen style\'s lines and total, and survives being stored as JSON', () => {
    const r = run(req(), makeDoc({ benchmarks: fullSet() }));
    const snap = snapshotOf(r);
    expect(snap).toMatchObject({ v: 1, data_version: 7, style: 'budget', total: r.styles.budget.totalMinor, partial: false });
    expect(snap.lines.map((l) => [l.key, l.status, l.total])).toEqual([
      ['getting_there', 'user', 1000000], ['accommodation', 'benchmark', 1800000], ['food', 'benchmark', 350000], ['local_transport', 'missing', null],
    ]);
    expect(readSnapshot(JSON.parse(JSON.stringify(snap)))).toEqual(snap);
    expect(snapshotOf(r, 'luxury').total).toBe(r.styles.luxury.totalMinor);
    expect(JSON.stringify(snap).length).toBeLessThan(2000);   // far inside the 64 KB the server allows
  });

  it('anything that is not a snapshot reads as none; bad lines inside one are skipped', () => {
    for (const junk of [null, undefined, 'x', 3, [], {}, { v: 2, lines: [] }, { v: 1, lines: 'none' }, { v: 1, lines: [], style: 'premium', data_version: 1, total: 1 },
      { v: 1, lines: [], style: 'budget', data_version: 'seven', total: 1 }, { v: 1, lines: [], style: 'budget', data_version: 1, total: -5 }]) {
      expect(readSnapshot(junk)).toBeNull();
    }
    // The old phase-1 placeholder ({ lines: [] }) is not a snapshot either.
    expect(readSnapshot({ lines: [] })).toBeNull();
    const snap = readSnapshot({ v: 1, style: 'comfort', data_version: 3, total: 500, partial: 'yes', lines: [
      { key: 'food', label: 'Food', status: 'benchmark', total: 500 }, { key: 'x', label: 'X', status: 'invented', total: 1 }, 'junk', { key: 5 },
      { key: 'visa', label: 'Visa', status: 'missing', total: null },
    ] });
    expect(snap).toEqual({ v: 1, style: 'comfort', data_version: 3, total: 500, partial: false, lines: [
      { key: 'food', label: 'Food', status: 'benchmark', total: 500 }, { key: 'visa', label: 'Visa', status: 'missing', total: null },
    ] });
    expect(SNAPSHOT_MAX_LINES).toBeGreaterThanOrEqual(60);
  });
});

describe('opening an estimate again', () => {
  it('nothing to say when nothing changed', () => {
    const doc = makeDoc({ benchmarks: fullSet() });
    const before = snapshotOf(run(req(), doc));
    const c = compareWithSnapshot(before, run(req(), doc))!;
    expect(c).toMatchObject({ versionChanged: false, changes: [] });
    expect(changeNotice(c)).toBeNull();
    expect(compareWithSnapshot(null, run(req(), doc))).toBeNull();
    expect(changeNotice(null)).toBeNull();
  });

  it('a new exchange rate changes a converted line and says so, without claiming the data changed', () => {
    const doc = makeDoc({ benchmarks: [hotel(), food()] });
    const before = snapshotOf(run(req(), doc, makeRates([{ quote: 'XTS', rate: 0.5 }])));
    const after = run(req(), doc, makeRates([{ quote: 'XTS', rate: 0.4 }]));
    const c = compareWithSnapshot(before, after)!;
    expect(c.versionChanged).toBe(false);
    expect(c.changes).toEqual([{ key: 'accommodation', label: 'Stay: Budget hotel', kind: 'changed', before: 144000, after: 180000 }]);
    expect(c.totalAfter - c.totalBefore).toBe(Math.round((180000 - 144000) * 1.1));
    const notice = changeNotice(c)!;
    expect(notice.title).toBe('This was recalculated with today\'s exchange rates.');
    expect(notice.lines).toEqual(['Stay: Budget hotel: was ₹1,440, now ₹1,800']);
  });

  it('a newer data version says which lines changed; a retired benchmark becomes "no benchmark"', () => {
    const h = hotel(), f = food();
    const before = snapshotOf(run(req(), makeDoc({ benchmarks: [h, f] })));
    // The food figure was updated and the hotel figure was retired; an entry charge was added.
    const levy = bench({ category: 'entry_levy', subcategory: 'test_levy', label: 'Test visitor levy', unit_type: 'per_person', amount_typical_minor: 15000 });
    const after = run(req(), makeDoc({ data_version: 8, benchmarks: [{ ...f, amount_typical_minor: 60000 }, levy] }));
    const c = compareWithSnapshot(before, after)!;
    expect(c.versionChanged).toBe(true);
    expect(c.changes).toEqual([
      { key: 'accommodation', label: 'Stay: Budget hotel', kind: 'no_benchmark', before: 144000, after: null },
      { key: 'food', label: 'Food: Local restaurants', kind: 'changed', before: 350000, after: 420000 },
      { key: 'entry_levy:test_levy', label: 'Test visitor levy', kind: 'added', before: null, after: 15000 },
    ]);
    expect(after.styles.budget.lines.find((l) => l.key === 'accommodation')).toMatchObject({ status: 'missing', totalMinor: null, note: 'No benchmark' });
    const notice = changeNotice(c)!;
    expect(notice.title).toBe('The cost data has been updated since you last opened this. It was recalculated with today\'s figures.');
    expect(notice.lines).toEqual([
      'Stay: Budget hotel: was ₹1,440, now no benchmark', 'Food: Local restaurants: was ₹3,500, now ₹4,200', 'Test visitor levy: new line',
    ]);
  });

  it('a figure held for review, a line that has gone, and a gap that is now filled are each named', () => {
    const h = hotel(), f = food();
    const before = snapshotOf(run(req({ passportChoice: 'IN' }), makeDoc({ benchmarks: [f], visa: [visaRow()] })));
    const after = run(req({ passportChoice: 'skip' }), makeDoc({ data_version: 9, benchmarks: [h], under_review: [{ category: 'food', subcategory: 'local_restaurants' }] }));
    const kinds = Object.fromEntries(compareWithSnapshot(before, after)!.changes.map((c) => [c.key, c.kind]));
    expect(kinds).toEqual({ accommodation: 'now_priced', food: 'no_benchmark', visa: 'removed' });
    expect(after.styles.budget.lines.find((l) => l.key === 'food')?.status).toBe('under_review');
    expect(changeSentence({ key: 'visa', label: 'Visa: Test e-visa', kind: 'removed', before: 1, after: null })).toBe('Visa: Test e-visa: no longer part of this estimate');
    expect(changeSentence({ key: 'a', label: 'Stay', kind: 'now_priced', before: null, after: 144000 })).toBe('Stay: had no figure, now ₹1,440');
  });

  it('the comparison is made for the style that was saved, whatever style is chosen now', () => {
    const doc = makeDoc({ benchmarks: fullSet() });
    const before = snapshotOf(run(req({ travelStyle: 'luxury' }), doc));
    const c = compareWithSnapshot(before, run(req({ travelStyle: 'budget' }), doc))!;
    expect(c.changes).toEqual([]);
    expect(c.totalAfter).toBe(before.total);
  });
});

describe('the save request', () => {
  const form = (p: Partial<EstimateForm> = {}): EstimateForm => ({
    ...emptyForm(TODAY), destinationId: DEST_ID, startDate: '2027-01-10', endDate: '2027-01-16', adults: 1, children: 0, travelStyle: 'budget',
    gettingThereMinor: 1000000, ...p,
  });

  it('is exactly what the server takes: inputs that reopen the same estimate, a small result, the style and the total', () => {
    const f = form({ overrides: { budget: { food: { unitMinor: 60000 } } } });
    const r = run(requestFromSavedInputs({ destination_id: DEST_ID, start_date: '2027-01-10', end_date: '2027-01-16', adults: 1, travel_style: 'budget',
      getting_there_mode: 'flight', getting_there_minor: 1000000, overrides: { budget: { food: { unit_minor: 60000 } } } })!, makeDoc({ benchmarks: fullSet() }));
    const sent = buildSaveRequest({ id: 'est-1', name: '  My   Testville week ', form: f, result: r });
    expect(Object.keys(sent).sort()).toEqual(['chosen_style', 'data_version', 'destination_id', 'id', 'inputs', 'name', 'result', 'total_inr_minor']);
    expect(sent).toMatchObject({ id: 'est-1', destination_id: DEST_ID, name: 'My Testville week', chosen_style: 'budget', data_version: 7, total_inr_minor: r.styles.budget.totalMinor });
    expect(sent.inputs).toMatchObject({ destination_id: DEST_ID, travel_style: 'budget', accommodation_level: 'budget_hotel', overrides: { budget: { food: { unit_minor: 60000 } } } });
    expect(readSnapshot(sent.result)).toEqual(snapshotOf(r));
    expect(JSON.stringify(sent.result).length).toBeLessThan(65536);
  });

  it('a partial estimate saves no total, and an empty name falls back to the place and length', () => {
    const r = run(req(), makeDoc({ benchmarks: fullSet().filter((b) => b.category !== 'food') }));
    expect(r.styles.budget.partial).toBe(true);
    const sent = buildSaveRequest({ id: 'est-2', name: '   ', form: form(), result: r });
    expect(sent).not.toHaveProperty('total_inr_minor');
    expect(sent.name).toBe('Testville, 7 days');
    expect(defaultEstimateName(run(req({ startDate: '2027-01-10', endDate: '2027-01-10' }), makeDoc({ benchmarks: fullSet() })))).toBe('Testville, 1 day');
    expect(buildSaveRequest({ id: 'e', name: 'n'.repeat(120), form: form(), result: r }).name).toHaveLength(80);
  });
});
