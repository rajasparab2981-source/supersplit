/// <reference types="node" />
// The travel data loader and its quality checks.
// Every place, source and amount here is fictional: "Testville" in country
// "ZZ", priced in "XTS" (the ISO test currency), with round artificial numbers.
import { beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, sqlstate, type TestDb } from './harness';

interface LoadResult {
  ok: boolean; kind: string; processed: number; inserted: number; updated: number; unchanged: number;
  retired: number; flagged: number; errors: { row: number; message: string }[]; batch: string | null;
}
type Row = Record<string, string>;

let db: TestDb;
let admin: string, user: string;

const load = async (kind: string, rows: Row[], actor: string | null = null): Promise<LoadResult> =>
  (await db.admin<{ r: LoadResult }>('select private.travel_load($1, $2::jsonb, $3) as r',
    [kind, JSON.stringify(rows), actor]))[0]!.r;
const toMinor = async (amount: string | null, currency: string) =>
  (await db.admin<{ v: string | null }>('select private.travel_to_minor($1, $2)::text as v', [amount, currency]))[0]!.v;
const count = async (table: string, where = 'true') =>
  (await db.admin<{ n: number }>(`select count(*)::int as n from public.${table} where ${where}`))[0]!.n;
const version = async () => (await db.admin<{ v: number }>('select data_version as v from public.travel_meta'))[0]!.v;
const benchmarks = (where: string) => db.admin<{
  id: string; status: string; typical: number | null; flags: string[]; reason: string | null; retired: boolean; created_by: string | null;
}>(`select id, verification_status as status, amount_typical_minor::int as typical, review_flags as flags,
           override_reason as reason, retired_at is not null as retired, created_by
    from public.travel_cost_benchmarks where ${where} order by created_at, retired_at nulls last`);

// ---- Fictional fixture, in the data files' own column names ----
const CURRENCIES: Row[] = [
  { code: 'INR', name: 'Indian Rupee', minor_exponent: '2', symbol: '₹' },
  { code: 'XTS', name: 'Test currency', minor_exponent: '2', symbol: 'T' },
  { code: 'XXA', name: 'Test currency without decimals', minor_exponent: '0', symbol: '' },
  { code: 'XXB', name: 'Test currency with three decimals', minor_exponent: '3', symbol: '' },
];
const COUNTRIES: Row[] = [
  { code: 'ZZ', name: 'Testland', currency_code: 'XTS', secondary_currency_code: '', continent: 'Nowhere',
    visa_information_url: 'https://example.test/visa', visa_link_policy: 'deep_link' },
];
const CITIES: Row[] = [
  { geonames_id: '990001', country_code: 'ZZ', name: 'Testville', region: 'Test Region', latitude: '1.5', longitude: '2.5',
    timezone: 'Etc/UTC', destination_type: 'city' },
];
const DESTINATIONS: Row[] = [
  { slug: 'testville', name: 'Testville', kind: 'city', city_geonames_id: '990001', description: 'A fictional place for tests',
    gateway_airport_iata: 'ZZT', popular_months: '11|12|1', tags: 'Fictional|test', active: 'true' },
];
const SOURCES: Row[] = [
  { slug: 'test-official', name: 'Testville Transit Authority (fictional)', source_type: 'official', url: 'https://example.test/fares',
    licence: 'Fictional licence', commercial_use_allowed: 'true', reuse_basis: 'facts_with_citation', attribution_text: '',
    link_policy: 'deep_link', reliability: '5', licence_checked_at: '2026-11-01', notes: '' },
  { slug: 'test-closed', name: 'A fictional source that forbids commercial use', source_type: 'community', url: 'https://example.test/closed',
    licence: 'Non-commercial', commercial_use_allowed: 'false', reuse_basis: 'not_reusable', attribution_text: '',
    link_policy: 'name_only', reliability: '1', licence_checked_at: '', notes: '' },
  { slug: 'test-nolink', name: 'A fictional source with no web page', source_type: 'operator_research', url: '',
    licence: '', commercial_use_allowed: 'true', reuse_basis: 'facts_with_citation', attribution_text: '',
    link_policy: 'name_only', reliability: '2', licence_checked_at: '', notes: '' },
];
const bench = (extra: Row): Row => ({
  destination_slug: 'testville', category: 'local_transport', subcategory: 'metro', label: '', travel_style: 'any',
  unit_type: 'per_ride', amount_low: '', amount_typical: '100.00', amount_high: '', currency_code: 'XTS', occupancy: '',
  applies_to: 'any', season_from: '', season_to: '', geo_scope: 'exact', basis: 'observed', source_slug: 'test-official',
  source_url: 'https://example.test/fares/metro', valid_until: '', override_reason: '', internal_notes: '', ...extra,
});
const BENCHMARKS: Row[] = [
  bench({}),
  bench({ category: 'accommodation', subcategory: 'standard_hotel', unit_type: 'per_room_per_night', amount_low: '900.00',
    amount_typical: '1000.00', amount_high: '1100.00', occupancy: '2', source_url: '' }),
  bench({ category: 'activities', subcategory: 'test_tower', label: 'Test Tower', unit_type: 'per_activity', amount_typical: '50.00' }),
];
const OBSERVATIONS: Row[] = [
  { destination_slug: 'testville', category: 'local_transport', subcategory: 'metro', label: '', travel_style: 'any',
    unit_type: 'per_ride', basis: 'observed', applies_to: 'any', occupancy: '', amount: '100.00', amount_low: '', amount_high: '',
    currency_code: 'XTS', source_slug: 'test-official', source_url: 'https://example.test/fares/metro', observed_on: '2026-11-01',
    season_from: '', season_to: '', notes: 'Fictional reading' },
];
const visaRow = (extra: Row = {}): Row => ({
  destination_country: 'ZZ', passport_country: 'IN', entry_mode: 'e_visa', visa_type: 'Fictional tourist e-visa', fee: '10.00',
  processing_fee: '', other_mandatory_fee: '', other_mandatory_fee_label: '', fee_currency: 'XTS', has_unquantified_extra: 'false',
  unquantified_extra_label: '', stay_days: '30', entries: 'single', validity_note: '', conditional: 'false', conditions_note: '',
  free_form_note: '', valid_from: '2026-01-01', valid_until: '', source_slug: 'test-official',
  official_source_url: 'https://example.test/visa', source_owner: 'Testland immigration (fictional)', link_policy: 'deep_link',
  internal_notes: '', ...extra,
});
const SEASONAL: Row[] = [
  { destination_slug: 'testville', month: '1', season_type: 'shoulder', demand_level: 'medium', mean_temp_c: '20.5',
    rainfall_mm: '10', climate_source_slug: 'test-official' },
  { destination_slug: 'testville', month: '2', season_type: 'peak', demand_level: 'high', mean_temp_c: '', rainfall_mm: '',
    climate_source_slug: '' },
];
const HOLIDAYS: Row[] = [
  { country_code: 'ZZ', holiday_date: '2027-01-01', name: 'Test Day', tentative: 'false', source_slug: 'test-official' },
];
const FILES: [string, Row[]][] = [
  ['currencies', CURRENCIES], ['countries', COUNTRIES], ['cities', CITIES], ['destinations', DESTINATIONS],
  ['sources', SOURCES], ['benchmarks', BENCHMARKS], ['observations', OBSERVATIONS], ['visa', [visaRow()]],
  ['seasonal', SEASONAL], ['holidays', HOLIDAYS],
];

beforeAll(async () => {
  db = await createTestDb();
  admin = await db.createUser('Asha');
  user = await db.createUser('Bilal');
  await db.admin('insert into private.app_admins (user_id) values ($1)', [admin]);
}, 120_000);

describe('loading a full set of data files', () => {
  it('loads every kind of file in dependency order', async () => {
    for (const [kind, rows] of FILES.slice(0, 5)) {
      const r = await load(kind, rows, admin);
      expect(r, kind).toMatchObject({ ok: true, kind, processed: rows.length, inserted: rows.length, updated: 0, unchanged: 0, errors: [] });
    }
    // An artificial 1:1 rate so first figures can be compared with the sanity bands in rupees.
    await db.admin(`insert into public.exchange_rates (quote, rate, rate_date, source) values ('XTS', 1, current_date, 'test_fixture')`);
    for (const [kind, rows] of FILES.slice(5)) {
      const r = await load(kind, rows, admin);
      expect(r, kind).toMatchObject({ ok: true, kind, processed: rows.length, inserted: rows.length, updated: 0, unchanged: 0, flagged: 0, errors: [] });
    }

    const b = await benchmarks(`subcategory = 'standard_hotel'`);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ status: 'unverified', typical: 100000, flags: [], retired: false, created_by: admin });
    const d = (await db.admin<{ months: number[]; tags: string[]; iata: string }>(
      `select popular_months as months, tags, gateway_airport_iata as iata from public.travel_destinations where slug = 'testville'`))[0]!;
    expect(d).toEqual({ months: [1, 11, 12], tags: ['fictional', 'test'], iata: 'ZZT' });
    const o = (await db.admin<{ status: string; amount: number; inr: number; flags: string[] }>(
      `select status, original_amount_minor::int as amount, normalized_inr_minor::int as inr, flags from public.travel_price_observations`))[0]!;
    expect(o).toMatchObject({ status: 'pending', amount: 10000, flags: [] });
    const v = (await db.admin<{ status: string; fee: number; processing: number | null }>(
      `select verification_status as status, fee_minor::int as fee, processing_fee_minor::int as processing from public.travel_visa_info`))[0]!;
    expect(v).toEqual({ status: 'unverified', fee: 1000, processing: null });   // an empty fee stays "not stated"
    expect(await count('travel_seasonal_data')).toBe(2);
    expect(await count('travel_public_holidays')).toBe(1);
  });

  it('writes one log row per load, with the counts and who ran it', async () => {
    const logs = await db.admin<{ job: string; status: string; processed: number; updated: number; actor: string }>(
      `select job, status, records_processed as processed, records_updated as updated, actor from public.travel_refresh_logs order by id`);
    expect(logs.map((l) => l.job)).toEqual(FILES.map(([kind]) => `load:${kind}`));
    expect(logs.every((l) => l.status === 'ok' && l.actor === admin)).toBe(true);
    expect(logs.find((l) => l.job === 'load:benchmarks')).toMatchObject({ processed: 3, updated: 3 });
  });

  it('changes nothing when the same files are loaded again', async () => {
    const before = await version();
    const history = await count('travel_benchmark_history');
    for (const [kind, rows] of FILES) {
      const r = await load(kind, rows, admin);
      expect(r, kind).toMatchObject({ ok: true, inserted: 0, updated: 0, retired: 0, flagged: 0, unchanged: rows.length, errors: [] });
    }
    expect(await version()).toBe(before);
    expect(await count('travel_benchmark_history')).toBe(history);
    expect(await count('travel_cost_benchmarks')).toBe(3);
    expect(await count('travel_price_observations')).toBe(1);
    expect(await count('travel_visa_info')).toBe(1);
  });

  it('bumps the data version when something users see has changed, but not for raw observations', async () => {
    const before = await version();
    const r = await load('holidays', [{ ...HOLIDAYS[0]!, tentative: 'true' }]);
    expect(r).toMatchObject({ ok: true, updated: 1 });
    expect(await version()).toBe(before + 1);
    await load('holidays', HOLIDAYS);
    const mid = await version();
    const o = await load('observations', [{ ...OBSERVATIONS[0]!, observed_on: '2026-11-02' }]);
    // Same place, source and date as nothing stored, so it is new; it matches the live figure, so no flag.
    expect(o).toMatchObject({ ok: true, inserted: 1, flagged: 0 });
    expect(await version()).toBe(mid);
  });

  it('matches a city without a GeoNames id by country, name and region', async () => {
    const row: Row = { geonames_id: '', country_code: 'ZZ', name: 'Lower Testville', region: '', latitude: '', longitude: '', timezone: '', destination_type: '' };
    expect(await load('cities', [row])).toMatchObject({ ok: true, inserted: 1 });
    expect(await load('cities', [{ ...row, name: '  lower testville ' }])).toMatchObject({ ok: true, inserted: 0 });
    expect(await count('travel_cities', `lower(name) = 'lower testville'`)).toBe(1);
  });
});

describe('decimal amounts to minor units', () => {
  it('converts using the number of decimals the currency has', async () => {
    expect(await toMinor('3000.50', 'XTS')).toBe('300050');
    expect(await toMinor('3000', 'XTS')).toBe('300000');
    expect(await toMinor('0', 'XTS')).toBe('0');
    expect(await toMinor('1500', 'XXA')).toBe('1500');       // no decimals
    expect(await toMinor('12.345', 'XXB')).toBe('12345');    // three decimals
    expect(await toMinor(' 7.5 ', 'xts')).toBe('750');
    expect(await toMinor('1000000000.00', 'XTS')).toBe('100000000000');   // exactly the limit
  });

  it('gives no value for an empty cell', async () => {
    expect(await toMinor(null, 'XTS')).toBeNull();
    expect(await toMinor('', 'XTS')).toBeNull();
    expect(await toMinor('   ', 'XTS')).toBeNull();
  });

  it('refuses text, negatives, too many decimals, unknown currencies and amounts over the limit', async () => {
    for (const [amount, currency] of [
      ['abc', 'XTS'], ['1,000', 'XTS'], ['1e5', 'XTS'], ['-5', 'XTS'],
      ['1.234', 'XTS'], ['1.5', 'XXA'], ['1.2345', 'XXB'],
      ['10', 'QQQ'], ['10', ''],
      ['1000000000.01', 'XTS'], ['100000000001', 'XXA'],
    ] as const) {
      expect(await sqlstate(toMinor(amount, currency)), `${amount} ${currency}`).toBe('22023');
    }
  });
});

describe('a file with a mistake in it', () => {
  it('writes nothing and names the bad row', async () => {
    const before = await version();
    const rows = [
      bench({ category: 'food', subcategory: 'street_food', unit_type: 'per_person_per_day', amount_typical: '20.00' }),
      bench({ category: 'food', subcategory: 'mid_range', unit_type: 'per_person_per_day', amount_typical: '40.00' }),
      bench({ category: 'food', subcategory: 'premium_dining', unit_type: 'per_person_per_day', amount_typical: '80.00', currency_code: 'ABC' }),
    ];
    const r = await load('benchmarks', rows, admin);
    expect(r).toMatchObject({ ok: false, processed: 3, inserted: 0, updated: 0, unchanged: 0 });
    expect(r.errors).toEqual([{ row: 3, message: 'row 3: unknown currency ABC' }]);
    expect(await count('travel_cost_benchmarks', `category = 'food'`)).toBe(0);
    expect(await count('travel_benchmark_history', `new_row ->> 'category' = 'food'`)).toBe(0);
    expect(await version()).toBe(before);
    const log = (await db.admin<{ status: string; rejected: number; error: string }>(
      `select status, records_rejected as rejected, error_message as error from public.travel_refresh_logs order by id desc limit 1`))[0]!;
    expect(log).toEqual({ status: 'failed', rejected: 1, error: 'row 3: unknown currency ABC' });
  });

  it('reports every bad row, each in plain words', async () => {
    const r = await load('benchmarks', [
      bench({ destination_slug: 'nowhere' }),
      bench({ category: 'food', subcategory: 'street_food', unit_type: 'per_ride' }),
      bench({ category: 'food', subcategory: 'street_food', unit_type: 'per_person_per_day', amount_typical: '-1' }),
      bench({ category: 'food', subcategory: 'mid_range', unit_type: 'per_person_per_day', amount_typical: '' }),
      bench({ category: 'food', subcategory: 'mid_range', unit_type: 'per_person_per_day', valid_until: '31/01/2027' }),
      bench({ source_slug: 'no-such-source' }),
      { ...bench({}), price: '5' },
    ]);
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.message)).toEqual([
      'row 1: unknown destination nowhere',
      'row 2: unit per_ride is not allowed for category food',
      'row 3: amount -1 is negative',
      'row 4: amount_typical is required, except for basis ceiling, which takes amount_high only',
      'row 5: valid_until must be a date like 2026-01-31',
      'row 6: unknown source no-such-source',
      'row 7: unknown column: price',
    ]);
    expect(await count('travel_cost_benchmarks', `category = 'food'`)).toBe(0);
  });

  it('refuses the same key twice in one file', async () => {
    const r = await load('benchmarks', [
      bench({ category: 'food', subcategory: 'street_food', unit_type: 'per_person_per_day', amount_typical: '20.00' }),
      bench({ category: 'food', subcategory: 'street_food', unit_type: 'per_person_per_day', amount_typical: '21.00' }),
    ]);
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual([{ row: 2, message: 'row 2: the same figure appears twice in this file (see row 1)' }]);
    const h = await load('holidays', [HOLIDAYS[0]!, HOLIDAYS[0]!]);
    expect(h.errors.map((e) => e.row)).toEqual([2]);
  });

  it('explains mistakes in the other kinds of file too', async () => {
    const cases: [string, Row[], string][] = [
      ['countries', [{ ...COUNTRIES[0]!, currency_code: 'ABC' }], 'row 1: unknown currency ABC'],
      ['cities', [{ ...CITIES[0]!, country_code: 'QQ' }], 'row 1: unknown country QQ'],
      ['destinations', [{ ...DESTINATIONS[0]!, city_geonames_id: '123' }], 'row 1: unknown city with geonames id 123 (load the cities file first)'],
      ['destinations', [{ ...DESTINATIONS[0]!, kind: 'planet' }], 'row 1: kind has a value that is not allowed'],
      ['sources', [{ ...SOURCES[0]!, commercial_use_allowed: 'maybe' }], 'row 1: commercial_use_allowed must be true or false'],
      ['sources', [{ ...SOURCES[0]!, url: 'http://example.test' }], 'row 1: url has a value that is not allowed'],
      ['visa', [visaRow({ fee_currency: '' })], 'row 1: fee_currency is required when a fee is given'],
      ['visa', [visaRow({ valid_from: 'January' })], 'row 1: valid_from must be a date like 2026-01-31'],
      ['seasonal', [{ ...SEASONAL[0]!, month: '13' }], 'row 1: month must be a number from 1 to 12'],
      ['seasonal', [{ ...SEASONAL[0]!, climate_source_slug: '' }], 'row 1: climate_source_slug is required when a climate figure is given'],
      ['holidays', [{ ...HOLIDAYS[0]!, holiday_date: '2027-02-30' }], 'row 1: a number or date is not valid'],
      ['observations', [{ ...OBSERVATIONS[0]!, amount: '' }], 'row 1: amount is required'],
      ['currencies', [{ code: 'XTS', name: 'Test currency', minor_exponent: '3', symbol: 'T' }],
        'row 1: the minor_exponent of XTS cannot change once amounts are stored in it'],
    ];
    for (const [kind, rows, message] of cases) {
      const r = await load(kind, rows);
      expect(r.errors.map((e) => e.message), `${kind}: ${message}`).toEqual([message]);
      expect(r.ok).toBe(false);
    }
  });

  it('refuses a file over the row limit without reading it', async () => {
    const rows = Array.from({ length: 401 }, (_, i) => ({ code: 'XTS', name: `Copy ${i}`, minor_exponent: '2', symbol: '' }));
    const r = await load('currencies', rows);
    expect(r).toMatchObject({ ok: false, processed: 401, inserted: 0, updated: 0 });
    expect(r.errors).toEqual([{ row: 0, message: 'too many rows: 401 (the limit for currencies is 400 per load)' }]);
    expect(await count('currencies')).toBe(4);
  });

  it('refuses an unknown kind of file, and rows that are not a list', async () => {
    expect(await sqlstate(load('prices', []))).toBe('22023');
    expect(await sqlstate(db.admin(`select private.travel_load('currencies', '{}'::jsonb)`))).toBe('22023');
    expect(await sqlstate(db.admin(`select private.travel_load('currencies', null)`))).toBe('22023');
  });
});

describe('a benchmark is never edited in place', () => {
  it('a changed figure inserts a new row and retires the old one, both recorded with the batch', async () => {
    const before = await version();
    const r = await load('benchmarks', [bench({ amount_typical: '120.00' })], admin);
    expect(r).toMatchObject({ ok: true, inserted: 0, updated: 1, retired: 1, unchanged: 0, flagged: 0 });
    expect(r.batch).toMatch(/^[0-9a-f-]{36}$/);
    expect(await version()).toBe(before + 1);

    const rows = await benchmarks(`subcategory = 'metro'`);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ status: 'retired', typical: 10000, retired: true });
    expect(rows[1]).toMatchObject({ status: 'unverified', typical: 12000, retired: false });

    const history = await db.admin<{ benchmark_id: string; action: string; old_status: string | null; new_status: string }>(
      `select benchmark_id, action, old_row ->> 'verification_status' as old_status, new_row ->> 'verification_status' as new_status
       from public.travel_benchmark_history where import_batch = $1 order by id`, [r.batch]);
    expect(history).toEqual([
      { benchmark_id: rows[0]!.id, action: 'update', old_status: 'unverified', new_status: 'retired' },
      { benchmark_id: rows[1]!.id, action: 'insert', old_status: null, new_status: 'unverified' },
    ]);
  });

  it('a figure more than 50 percent away from the live one is held for review', async () => {
    const r = await load('benchmarks', [bench({ amount_typical: '200.00' })], admin);
    expect(r).toMatchObject({ ok: true, updated: 1, retired: 1, flagged: 1 });
    const live = await benchmarks(`subcategory = 'metro' and verification_status <> 'retired'`);
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ status: 'needs_review', typical: 20000, flags: ['jump_over_50pct'], reason: null });
  });

  it('sending the doubtful figure again does not wave it through', async () => {
    const r = await load('benchmarks', [bench({ amount_typical: '201.00' })], admin);
    expect(r).toMatchObject({ ok: true, flagged: 1 });
    const live = await benchmarks(`subcategory = 'metro' and verification_status <> 'retired'`);
    expect(live[0]).toMatchObject({ status: 'needs_review', typical: 20100, flags: ['jump_over_50pct'] });
  });

  it('the same figure with a reason is saved as unverified, and the reason is kept', async () => {
    const r = await load('benchmarks', [bench({ amount_typical: '200.00', override_reason: 'Fictional fare rise confirmed on the official page' })], admin);
    expect(r).toMatchObject({ ok: true, updated: 1, flagged: 0 });
    const live = await benchmarks(`subcategory = 'metro' and verification_status <> 'retired'`);
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ status: 'unverified', typical: 20000, flags: ['jump_over_50pct'],
      reason: 'Fictional fare rise confirmed on the official page' });
  });

  it('a figure far outside 0.2x to 5x of the live one carries both flags', async () => {
    const put = (await db.admin<{ r: { action: string; status: string; flags: string[] } }>(
      `select private.travel_put_benchmark($1::jsonb, null, null) as r`, [JSON.stringify(bench({ amount_typical: '2000.00' }))]))[0]!.r;
    expect(put).toMatchObject({ action: 'replaced', status: 'needs_review', flags: ['jump_over_50pct', 'outside_0_2x_5x'] });
    // Put the accepted figure back for the tests that follow.
    await load('benchmarks', [bench({ amount_typical: '200.00', override_reason: 'Fictional fare rise confirmed on the official page' })]);
  });

  it('a first figure 100 times outside the sanity band is flagged', async () => {
    // No earlier figure for this level. At the artificial 1:1 rate this is far above the wide limit.
    const r = await load('benchmarks', [bench({ category: 'food', subcategory: 'street_food', unit_type: 'per_person_per_day', amount_typical: '9999999.00' })]);
    expect(r).toMatchObject({ ok: true, inserted: 1, flagged: 1 });
    const b = await benchmarks(`subcategory = 'street_food'`);
    expect(b[0]).toMatchObject({ status: 'needs_review', flags: ['first_figure_outside_sanity_band'] });
  });

  it('a first figure in a currency with no exchange rate cannot be sanity-checked, and says so', async () => {
    const r = await load('benchmarks', [bench({ category: 'food', subcategory: 'mid_range', unit_type: 'per_person_per_day', amount_typical: '40.000', currency_code: 'XXB' })]);
    expect(r).toMatchObject({ ok: true, inserted: 1, flagged: 1 });
    const b = await benchmarks(`subcategory = 'mid_range'`);
    expect(b[0]!.flags).toEqual(['unexpected_currency', 'no_rate_for_sanity_check']);
  });

  it('a figure with no link on the row or on its source is flagged', async () => {
    const r = await load('benchmarks', [bench({ category: 'food', subcategory: 'premium_dining', unit_type: 'per_person_per_day',
      amount_typical: '80.00', source_slug: 'test-nolink', source_url: '' })]);
    expect(r).toMatchObject({ ok: true, flagged: 1 });
    expect((await benchmarks(`subcategory = 'premium_dining'`))[0]!.flags).toEqual(['missing_source_link']);
  });

  it('two units for one destination, category and subcategory are refused', async () => {
    const r = await load('benchmarks', [bench({ unit_type: 'per_journey', amount_typical: '100.00' })]);
    expect(r.ok).toBe(false);
    expect(r.errors[0]!.message).toMatch(/^row 1: local_transport \/ metro for testville is already priced per_ride/);
    expect(await count('travel_cost_benchmarks', `subcategory = 'metro' and unit_type = 'per_journey'`)).toBe(0);
  });

  it('an official maximum sits beside the typical figure and is never compared with it', async () => {
    const r = await load('benchmarks', [bench({ category: 'accommodation', subcategory: 'standard_hotel', unit_type: 'per_room_per_night',
      basis: 'ceiling', amount_typical: '', amount_high: '9000.00', source_url: '' })]);
    expect(r).toMatchObject({ ok: true, inserted: 1, flagged: 0 });
    expect(await count('travel_cost_benchmarks', `subcategory = 'standard_hotel' and verification_status <> 'retired'`)).toBe(2);
  });

  it('a benchmark citing a source that forbids commercial use is refused', async () => {
    const r = await load('benchmarks', [bench({ category: 'activities', subcategory: 'test_garden', unit_type: 'per_activity',
      amount_typical: '5.00', source_slug: 'test-closed' })]);
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual([{ row: 1, message: 'row 1: That source does not allow commercial use, so no figure may cite it' }]);
    expect(await count('travel_cost_benchmarks', `subcategory = 'test_garden'`)).toBe(0);
  });
});

describe('observations', () => {
  it('a second reading of the same thing on the same day from the same source is flagged as a duplicate', async () => {
    const r = await load('observations', [{ ...OBSERVATIONS[0]!, source_url: 'https://example.test/fares/metro-again' }]);
    expect(r).toMatchObject({ ok: true, inserted: 1, flagged: 1 });
    const o = (await db.admin<{ status: string; flags: string[] }>(
      `select status, flags from public.travel_price_observations where source_url like '%metro-again'`))[0]!;
    expect(o.status).toBe('flagged');
    expect(o.flags).toContain('duplicate');
  });

  it('a unit that the category does not allow is refused', async () => {
    const r = await load('observations', [{ ...OBSERVATIONS[0]!, unit_type: 'per_room_per_night', observed_on: '2026-11-03' }]);
    expect(r.errors.map((e) => e.message)).toEqual(['row 1: unit per_room_per_night is not allowed for category local_transport']);
  });
});

describe('visa rows', () => {
  it('a changed visa row is updated in place and returns to unverified', async () => {
    await db.admin(`update public.travel_visa_info set verification_status = 'verified', verified_by = $1, last_verified_at = now()`, [admin]);
    expect(await load('visa', [visaRow()])).toMatchObject({ ok: true, unchanged: 1, updated: 0 });
    expect(await count('travel_visa_info', `verification_status = 'verified'`)).toBe(1);

    const before = await version();
    const r = await load('visa', [visaRow({ fee: '12.00', processing_fee: '0' })]);
    expect(r).toMatchObject({ ok: true, updated: 1, inserted: 0 });
    const v = await db.admin<{ status: string; fee: number; processing: number; verified_by: string | null; checked: string | null }>(
      `select verification_status as status, fee_minor::int as fee, processing_fee_minor::int as processing, verified_by,
              last_verified_at::text as checked from public.travel_visa_info`);
    expect(v).toEqual([{ status: 'unverified', fee: 1200, processing: 0, verified_by: null, checked: null }]);
    expect(await version()).toBe(before + 1);
  });

  it('a row with a different start date is a separate row', async () => {
    const r = await load('visa', [visaRow({ valid_from: '2027-01-01', fee: '15.00' })]);
    expect(r).toMatchObject({ ok: true, inserted: 1 });
    expect(await count('travel_visa_info')).toBe(2);
  });
});

describe('withdrawing a source', () => {
  it('switching a source to not usable retires its benchmarks', async () => {
    const live = await count('travel_cost_benchmarks', `verification_status <> 'retired'
      and source_id = (select id from public.travel_data_sources where slug = 'test-official')`);
    expect(live).toBeGreaterThan(0);
    const r = await load('sources', [{ ...SOURCES[0]!, commercial_use_allowed: 'false', reuse_basis: 'not_reusable' }]);
    expect(r).toMatchObject({ ok: true, updated: 1 });
    expect(await count('travel_cost_benchmarks', `verification_status <> 'retired'
      and source_id = (select id from public.travel_data_sources where slug = 'test-official')`)).toBe(0);
    expect(await count('travel_cost_benchmarks', `retired_at is null and verification_status = 'retired'`)).toBe(0);
    expect(await count('travel_public_holidays')).toBe(0);
  });
});

describe('access', () => {
  it('no API role can call the internal functions', async () => {
    const calls = [
      `select private.travel_load('currencies', '[]'::jsonb)`,
      `select private.travel_load('currencies', '[]'::jsonb, null)`,
      `select private.travel_put_benchmark('{}'::jsonb, null, null)`,
      `select private.travel_check_row('{}'::jsonb)`,
      `select private.travel_to_minor('1', 'XTS')`,
      `select private.travel_bump_version()`,
    ];
    for (const sql of calls) {
      expect(await sqlstate(db.as(admin, sql)), `app admin: ${sql}`).toBe('42501');
      expect(await sqlstate(db.as(user, sql)), `user: ${sql}`).toBe('42501');
      expect(await sqlstate(db.asAnon(sql)), `signed out: ${sql}`).toBe('42501');
    }
    const acl = await db.admin<{ name: string }>(
      `select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'private' and p.proname in ('travel_load', 'travel_put_benchmark', 'travel_check_row', 'travel_to_minor', 'travel_bump_version')
         and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`);
    expect(acl).toEqual([]);
  });

  it('no API role can read or write the tables the loader fills', async () => {
    for (const table of ['travel_sanity_bands', 'travel_cost_benchmarks', 'travel_price_observations', 'travel_refresh_logs',
      'travel_data_sources', 'travel_visa_info', 'currencies']) {
      expect(await sqlstate(db.as(user, `select * from public.${table}`)), table).toBe('42501');
      expect(await sqlstate(db.as(admin, `select * from public.${table}`)), table).toBe('42501');
      expect(await sqlstate(db.asAnon(`select * from public.${table}`)), table).toBe('42501');
    }
    expect(await sqlstate(db.as(user, `update public.travel_sanity_bands set max_inr_minor = 1`))).toBe('42501');
    expect(await sqlstate(db.as(user, `delete from public.travel_cost_benchmarks`))).toBe('42501');
  });

  it('there is one wide sanity band for every category and unit the benchmark table allows', async () => {
    expect(await count('travel_sanity_bands')).toBe(20);
    expect(await count('travel_sanity_bands', 'min_inr_minor * 100 > max_inr_minor')).toBe(0);
  });
});
