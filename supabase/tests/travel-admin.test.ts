/// <reference types="node" />
// The administrator's functions for the travel cost database.
// Every place, source and amount here is fictional: "Testville" in country
// "ZZ" and "Newtown" in country "ZY", priced in "XTS" (the ISO test currency),
// with round artificial numbers and an artificial exchange rate of 1.
import { beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, sqlstate, type TestDb } from './harness';

type Row = Record<string, string>;
type Json = Record<string, unknown>;
interface LoadResult {
  ok: boolean; kind: string; processed: number; inserted: number; updated: number; unchanged: number;
  retired: number; flagged: number; errors: { row: number; message: string }[];
}
interface ListResult<T = Json> { rows: T[]; total: number; page: number; page_size: number }
interface PutResult { id: string; action: string; status: string; flags: string[]; retired?: number; observation_count?: number; readings?: number }
interface Coverage { slug: string; international: boolean; coverage: Record<string, string> }

let db: TestDb;
let admin: string, user: string;

const j = (v: unknown) => JSON.stringify(v);
/** Call one admin function as the admin and return its single result. */
const call = async <T,>(expr: string, params: unknown[] = [], as: string = admin): Promise<T> =>
  (await db.as<{ r: T }>(as, `select ${expr} as r`, params))[0]!.r;
const failure = async (p: Promise<unknown>): Promise<{ code: string; message: string }> => {
  try { await p; } catch (e) { return { code: (e as { code?: string }).code ?? 'unknown', message: (e as Error).message }; }
  return { code: 'no error', message: '' };
};
const list = <T = Json,>(kind: string, filter: Json = {}, page = 1) =>
  call<ListResult<T>>('admin_list($1, $2::jsonb, $3)', [kind, j(filter), page]);
const exportRows = async (kind: string) =>
  (await call<{ kind: string; columns: string[]; rows: Row[] }>('admin_export($1)', [kind]));
const importRows = (kind: string, rows: Row[]) => call<LoadResult>('admin_import_rows($1, $2::jsonb)', [kind, j(rows)]);
const version = async () => (await db.admin<{ v: number }>('select data_version as v from public.travel_meta'))[0]!.v;
const benchmark = async (id: string) => (await db.admin<{
  status: string; low: number | null; typical: number | null; high: number | null; n: number; url: string | null;
  verified_by: string | null; verified: boolean; retired: boolean; notes: string | null; created_by: string | null;
  page: string | null; reason: string | null; observed: string; edition: string | null; effective: string | null;
}>(`select verification_status as status, amount_low_minor::int as low, amount_typical_minor::int as typical,
           amount_high_minor::int as high, observation_count as n, source_url as url, verified_by,
           last_verified_at is not null as verified, retired_at is not null as retired, internal_notes as notes, created_by,
           verified_page_url as page, override_reason as reason, observed_on::text as observed, source_edition as edition,
           source_effective_date::text as effective
    from public.travel_cost_benchmarks where id = $1`, [id]))[0]!;
/** What an ordinary signed-in user is served for Testville. */
const served = async () => {
  const dest = (await db.admin<{ id: string }>(`select id from public.travel_destinations where slug = 'testville'`))[0]!.id;
  return (await db.as<{ r: { benchmarks: Record<string, any>[]; under_review: { category: string; subcategory: string }[] } }>(
    user, 'select travel_estimate_inputs($1) as r', [dest]))[0]!.r;
};
const today = async () => (await db.admin<{ d: string }>('select current_date::text as d'))[0]!.d;
const coverage = async (slug: string) =>
  (await call<Coverage[]>('admin_coverage()')).find((d) => d.slug === slug)!.coverage;

const bench = (extra: Row = {}): Row => ({
  destination_slug: 'testville', category: 'local_transport', subcategory: 'metro', unit_type: 'per_ride',
  amount_typical: '100.00', currency_code: 'XTS', source_slug: 'test-official',
  source_url: 'https://example.test/fares/metro', ...extra,
});
const reading = (extra: Row = {}): Row => ({
  destination_slug: 'testville', category: 'activities', subcategory: 'test_tower', label: 'Test Tower',
  unit_type: 'per_activity', amount: '50.00', currency_code: 'XTS', source_slug: 'test-official',
  source_url: 'https://example.test/tower', observed_on: '2026-11-01', notes: 'Fictional reading', ...extra,
});
const hotelReading = (amount: string, n: number, extra: Row = {}): Row => reading({
  category: 'accommodation', subcategory: 'standard_hotel', label: '', unit_type: 'per_room_per_night', occupancy: '2',
  amount, source_slug: 'test-research', source_url: `https://example.test/hotel-${n}`, observed_on: `2026-11-0${n}`, ...extra,
});
const addReading = (row: Row) => call<number>('admin_add_observation($1::jsonb)::int', [j(row)]);
const review = (id: number, decision: string, note: string | null = null) =>
  db.as(admin, 'select admin_review_observation($1, $2, $3)', [id, decision, note]);
const publish = (p: Json) => call<PutResult>('admin_publish_benchmark($1::jsonb)', [j(p)]);
const visaRow = (extra: Row = {}): Row => ({
  destination_country: 'ZZ', passport_country: 'IN', entry_mode: 'e_visa', visa_type: 'Fictional tourist e-visa', fee: '10.00',
  fee_currency: 'XTS', stay_days: '30', entries: 'single', valid_from: '2026-01-01', source_slug: 'test-official',
  official_source_url: 'https://example.test/visa', source_owner: 'Testland immigration (fictional)', link_policy: 'deep_link',
  ...extra,
});

beforeAll(async () => {
  db = await createTestDb();
  admin = await db.createUser('Asha');
  user = await db.createUser('Bilal');
  await db.admin('insert into private.app_admins (user_id) values ($1)', [admin]);

  // Reference rows an admin would already find in place (currencies and countries come from the data files).
  expect((await importRows('currencies', [
    { code: 'INR', name: 'Indian Rupee', minor_exponent: '2', symbol: '₹' },
    { code: 'XTS', name: 'Test currency', minor_exponent: '2', symbol: 'T' },
  ])).ok).toBe(true);
  expect((await importRows('countries', [
    { code: 'ZZ', name: 'Testland', currency_code: 'XTS', continent: 'Nowhere' },
    { code: 'ZY', name: 'Otherland', currency_code: 'XTS', continent: 'Nowhere' },
  ])).ok).toBe(true);
  // An artificial rate, so a first figure can be compared with the wide sanity band.
  await db.admin(`insert into public.exchange_rates (quote, rate, rate_date, source, status)
                  values ('XTS', 1, current_date - 1, 'test_feed', 'accepted')`);

  await call<string>('admin_save_source($1::jsonb)', [j({
    slug: 'test-official', name: 'Testville Transit Authority (fictional)', source_type: 'official',
    url: 'https://example.test/fares', commercial_use_allowed: 'true', reuse_basis: 'facts_with_citation',
    link_policy: 'deep_link', reliability: '5' })]);
  await call<string>('admin_save_source($1::jsonb)', [j({
    slug: 'test-research', name: 'SplitPro research (fictional)', source_type: 'operator_research',
    url: 'https://example.test/research', commercial_use_allowed: 'true', reuse_basis: 'facts_with_citation' })]);
  await call<string>('admin_save_destination($1::jsonb)', [j({
    slug: 'testville', name: 'Testville', kind: 'city', description: 'A fictional place for tests', gateway_airport_iata: 'zzt',
    popular_months: [12, 11, 1], tags: ['Fictional', 'test'],
    city: { country_code: 'ZZ', name: 'Testville', region: 'Test Region', latitude: '1.5', longitude: '2.5',
            timezone: 'Etc/UTC', geonames_id: '990001' } })]);
}, 120_000);

describe('who may use the admin functions', () => {
  it('every admin_ function in the catalogue refuses a signed-in non-admin and a signed-out caller', async () => {
    const fns = await db.admin<{ name: string; call: string }>(`
      select p.proname::text as name,
             format('select public.%I(%s)', p.proname,
               coalesce((select string_agg(format('null::%s', a.t::regtype), ', ' order by a.o)
                         from unnest(p.proargtypes::oid[]) with ordinality as a (t, o)), '')) as call
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and left(p.proname, 6) = 'admin_'
      order by 1`);
    const names = fns.map((f) => f.name);
    for (const expected of ['admin_list', 'admin_export', 'admin_save_destination', 'admin_save_source', 'admin_save_benchmark',
      'admin_verify_benchmark', 'admin_retire_benchmark', 'admin_add_observation', 'admin_review_observation',
      'admin_publish_benchmark', 'admin_save_visa_info', 'admin_verify_visa_info', 'admin_save_seasonal', 'admin_import_rows',
      'admin_coverage', 'admin_stale', 'admin_release_rate', 'admin_void_rate', 'admin_review_contribution']) {
      expect(names).toContain(expected);
    }
    for (const f of fns) {
      expect(await sqlstate(db.as(user, f.call)), `${f.name} as a non-admin`).toBe('42501');
      expect(await sqlstate(db.asAnon(f.call)), `${f.name} signed out`).toBe('42501');
    }
  });

  it('a non-admin is refused with real arguments too, and nothing is written', async () => {
    const before = await version();
    expect(await sqlstate(db.as(user, 'select admin_save_benchmark($1::jsonb)', [j(bench())]))).toBe('42501');
    expect(await sqlstate(db.as(user, `select admin_list('benchmarks')`))).toBe('42501');
    expect(await sqlstate(db.as(user, `select admin_import_rows('holidays', '[]'::jsonb)`))).toBe('42501');
    expect(await version()).toBe(before);
  });

  it('no API role can call the helper functions', async () => {
    for (const sql of [`select private.travel_from_minor(100, 'XTS')`, `select private.travel_admin_uuid('', 'x')`,
      `select private.travel_load_one('sources', '{}'::jsonb, null)`]) {
      expect(await sqlstate(db.as(admin, sql))).toBe('42501');
      expect(await sqlstate(db.asAnon(sql))).toBe('42501');
    }
  });
});

describe('destinations and sources', () => {
  it('an admin adds a destination in a new country and a new city without touching SQL', async () => {
    const before = await version();
    const id = await call<string>('admin_save_destination($1::jsonb)', [j({
      slug: 'newtown', name: 'Newtown', kind: 'region', tags: 'Quiet|hills',
      city: { country_code: 'ZY', name: 'Newtown', region: 'North', latitude: '3.25', longitude: '4.5', timezone: 'Etc/UTC' } })]);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await version()).toBeGreaterThan(before);

    const found = await list<{ id: string; slug: string; country_code: string; city_name: string; city_geonames_id: number | null;
      kind: string; tags: string[]; active: boolean }>('destinations', { search: 'newtown' });
    expect(found.total).toBe(1);
    expect(found.rows[0]).toMatchObject({ id, slug: 'newtown', country_code: 'ZY', city_name: 'Newtown', city_geonames_id: null,
      kind: 'region', tags: ['hills', 'quiet'], active: true });
    const cities = await list<{ name: string; region: string; country_name: string }>('cities', { search: 'otherland' });
    expect(cities.rows).toHaveLength(1);
    expect(cities.rows[0]).toMatchObject({ name: 'Newtown', region: 'North', country_name: 'Otherland' });
  });

  it('saving the same destination again changes nothing, and never makes a second city', async () => {
    const before = await version();
    const p = { slug: 'newtown', name: 'Newtown', kind: 'region', tags: ['quiet', 'hills'],
      city: { country_code: 'ZY', name: ' newtown ', region: 'north' } };
    await call<string>('admin_save_destination($1::jsonb)', [j(p)]);
    expect(await version()).toBe(before);
    expect((await list('cities', { search: 'otherland' })).total).toBe(1);

    // A change is saved; the city is kept when none is given.
    await call<string>('admin_save_destination($1::jsonb)', [j({ slug: 'newtown', name: 'Newtown Hills', kind: 'region', active: false })]);
    expect(await version()).toBe(before + 1);
    const row = (await list<{ name: string; active: boolean; city_name: string; tags: string[] }>('destinations', { status: 'inactive' })).rows;
    expect(row).toHaveLength(1);
    expect(row[0]).toMatchObject({ name: 'Newtown Hills', active: false, city_name: 'Newtown', tags: [] });
    await call<string>('admin_save_destination($1::jsonb)', [j({ slug: 'newtown', name: 'Newtown', kind: 'region', tags: 'quiet|hills' })]);
  });

  it('refuses a destination with no city, an unknown country, a bad slug or a bad month', async () => {
    const save = (p: Json) => failure(db.as(admin, 'select admin_save_destination($1::jsonb)', [j(p)]));
    expect((await save({ slug: 'nowhere', name: 'Nowhere' })).code).toBe('22023');
    const unknown = await save({ slug: 'nowhere', name: 'Nowhere', city: { country_code: 'QQ', name: 'Nowhere' } });
    expect(unknown.code).toBe('22023');
    expect(unknown.message).toContain('unknown country');
    expect((await save({ slug: 'Not A Slug', name: 'Nowhere', city: { country_code: 'ZY', name: 'Nowhere' } })).code).toBe('22023');
    expect((await save({ slug: 'nowhere', name: 'Nowhere', popular_months: [13], city: { country_code: 'ZY', name: 'Nowhere' } })).code).toBe('22023');
    expect((await save({ slug: 'nowhere', name: 'Nowhere', kind: 'planet', city: { country_code: 'ZY', name: 'Nowhere' } })).code).toBe('22023');
    expect((await save({ slug: 'nowhere', name: 'Nowhere', city_id: '00000000-0000-4000-8000-000000000000' })).code).toBe('P0002');
    expect((await list('destinations', { search: 'nowhere' })).total).toBe(0);
    expect((await list('cities', { search: 'nowhere' })).total).toBe(0);
  });

  it('saves a source and returns the same id when it is saved again', async () => {
    const p = { slug: 'test-second', name: 'Testville Museum Board (fictional)', source_type: 'official',
      url: 'https://example.test/museum', commercial_use_allowed: 'true', reuse_basis: 'facts_with_citation' };
    const id = await call<string>('admin_save_source($1::jsonb)', [j(p)]);
    expect(await call<string>('admin_save_source($1::jsonb)', [j({ ...p, reliability: '4' })])).toBe(id);
    const rows = (await list<{ id: string; reliability: number; link_policy: string }>('sources', { search: 'museum' })).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id, reliability: 4, link_policy: 'name_only' });
    const bad = await failure(db.as(admin, 'select admin_save_source($1::jsonb)', [j({ ...p, url: 'http://example.test/plain' })]));
    expect(bad.code).toBe('22023');
  });
});

describe('benchmarks: save, verify, retire', () => {
  let metro: string;

  it('saves a figure typed as a decimal, as unverified', async () => {
    const before = await version();
    const res = await call<PutResult>('admin_save_benchmark($1::jsonb)', [j(bench({ internal_notes: 'Fictional note for admins' }))]);
    expect(res).toMatchObject({ action: 'inserted', status: 'unverified', flags: [] });
    metro = res.id;
    expect(await benchmark(metro)).toMatchObject({ status: 'unverified', typical: 10000, created_by: admin, verified: false });
    expect(await version()).toBe(before + 1);

    const rows = (await list<{ id: string; amount_typical: string; internal_notes: string; destination_slug: string; source_slug: string }>(
      'benchmarks', { category: 'local_transport', status: 'unverified' })).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: metro, amount_typical: '100.00', internal_notes: 'Fictional note for admins',
      destination_slug: 'testville', source_slug: 'test-official' });
  });

  it('verifying records who, when and the page that was checked', async () => {
    const before = await version();
    expect(await sqlstate(db.as(admin, 'select admin_verify_benchmark($1, $2)', [metro, 'http://example.test/plain']))).toBe('22023');
    await db.as(admin, 'select admin_verify_benchmark($1, $2)', [metro, 'https://example.test/fares/metro-2026']);
    // The page that was checked is kept beside the figure's own link, which is not overwritten.
    expect(await benchmark(metro)).toMatchObject({ status: 'verified', verified_by: admin, verified: true,
      url: 'https://example.test/fares/metro', page: 'https://example.test/fares/metro-2026', typical: 10000 });
    expect(await version()).toBe(before + 1);
    // Admins see the page in their list; users are never served it.
    const row = (await list<{ id: string; verified_page_url: string; observed_on: string }>('benchmarks', { category: 'local_transport' })).rows[0]!;
    expect(row).toMatchObject({ id: metro, verified_page_url: 'https://example.test/fares/metro-2026', observed_on: await today() });
    expect(JSON.stringify(await served())).not.toContain('metro-2026');
    expect(await sqlstate(db.as(admin, 'select admin_verify_benchmark($1)', ['00000000-0000-4000-8000-000000000000']))).toBe('P0002');
  });

  it('retiring needs a reason, keeps the row and its history, and a retired figure cannot be verified', async () => {
    const before = await version();
    expect(await sqlstate(db.as(admin, 'select admin_retire_benchmark($1, $2)', [metro, '  ']))).toBe('22023');
    await db.as(admin, 'select admin_retire_benchmark($1, $2)', [metro, 'Fictional fare withdrawn']);
    const row = await benchmark(metro);
    expect(row).toMatchObject({ status: 'retired', retired: true, typical: 10000 });
    expect(row.notes).toContain('Retired: Fictional fare withdrawn');
    expect(await version()).toBe(before + 1);

    expect(await sqlstate(db.as(admin, 'select admin_verify_benchmark($1)', [metro]))).toBe('22023');
    expect(await sqlstate(db.as(admin, 'select admin_retire_benchmark($1, $2)', [metro, 'again']))).toBe('22023');
    expect((await benchmark(metro)).status).toBe('retired');

    const history = await list<{ action: string; actor: string }>('benchmark_history', { benchmark_id: metro });
    expect(history.rows.map((h) => h.action).sort()).toEqual(['insert', 'update', 'update']);
    expect(history.rows.every((h) => h.actor === admin)).toBe(true);
  });

  let busLive: string, busHeld: string;
  const busServed = async () => (await served()).benchmarks.filter((b) => b.subcategory === 'bus')
    .map((b) => [b.id, b.amount_typical_minor, b.verification_status]);

  it('a figure the checks question is held for review, and users keep being served the old figure meanwhile', async () => {
    const first = await call<PutResult>('admin_save_benchmark($1::jsonb)', [j(bench({ subcategory: 'bus', source_url: 'https://example.test/fares/bus' }))]);
    expect(first.status).toBe('unverified');
    busLive = first.id;
    const jump = bench({ subcategory: 'bus', source_url: 'https://example.test/fares/bus', amount_typical: '300.00' });
    const held = await call<PutResult>('admin_save_benchmark($1::jsonb)', [j(jump)]);
    expect(held).toMatchObject({ action: 'inserted', status: 'needs_review', retired: 0 });
    expect(held.flags).toContain('jump_over_50pct');
    busHeld = held.id;
    expect((await benchmark(busLive)).status).toBe('unverified');         // NOT retired: it is still the figure
    expect(await busServed()).toEqual([[busLive, 10000, 'unverified']]);
    expect((await served()).under_review).toEqual([]);                    // the level still has a figure

    // It cannot be verified without a reason, and nothing changes when that is refused.
    const refused = await failure(db.as(admin, 'select admin_verify_benchmark($1)', [busHeld]));
    expect(refused.code).toBe('22023');
    expect(refused.message).toContain('held for review');
    expect(await sqlstate(db.as(admin, 'select admin_verify_benchmark($1, $2, $3)', [busHeld, null, '   ']))).toBe('22023');
    expect(await sqlstate(db.as(admin, 'select admin_verify_benchmark($1, $2, $3)', [busHeld, null, 'r'.repeat(301)]))).toBe('22023');
    expect((await benchmark(busHeld)).status).toBe('needs_review');
    expect((await benchmark(busLive)).status).toBe('unverified');
    expect(await busServed()).toEqual([[busLive, 10000, 'unverified']]);
  });

  it('verifying the held figure with a reason makes it the figure, and only then retires the old one', async () => {
    const before = await version();
    await db.as(admin, 'select admin_verify_benchmark($1, $2, $3)',
      [busHeld, 'https://example.test/fares/bus-2026', 'Fictional fare rise confirmed on the official page']);
    expect(await benchmark(busHeld)).toMatchObject({ status: 'verified', typical: 30000, verified_by: admin, verified: true,
      reason: 'Fictional fare rise confirmed on the official page', page: 'https://example.test/fares/bus-2026',
      url: 'https://example.test/fares/bus' });
    expect(await benchmark(busLive)).toMatchObject({ status: 'retired', retired: true, typical: 10000 });
    expect(await busServed()).toEqual([[busHeld, 30000, 'verified']]);
    expect(await version()).toBe(before + 1);
    // The retirement is in the old row's history, under the admin's name.
    const history = await list<{ action: string; actor: string; new_row: { verification_status: string } }>('benchmark_history', { benchmark_id: busLive });
    expect(history.rows.map((h) => [h.action, h.actor, h.new_row.verification_status]))
      .toEqual([['update', admin, 'retired'], ['insert', admin, 'unverified']]);
    // An ordinary (not held) figure still verifies without any reason.
    expect(await sqlstate(db.as(admin, 'select admin_verify_benchmark($1)', [busHeld]))).toBe('no error');
  });

  it('a figure from SplitPro research or community data cannot be typed in or imported', async () => {
    await call<string>('admin_save_source($1::jsonb)', [j({
      slug: 'test-community', name: 'Traveller reports (fictional)', source_type: 'community',
      url: 'https://example.test/community', commercial_use_allowed: 'true', reuse_basis: 'written_permission' })]);
    for (const slug of ['test-research', 'test-community']) {
      const row = bench({ category: 'food', subcategory: 'mid_range', unit_type: 'per_person_per_day', source_slug: slug });
      const res = await failure(db.as(admin, 'select admin_save_benchmark($1::jsonb)', [j(row)]));
      expect(res, slug).toEqual({ code: '22023', message: 'figures from SplitPro research are published from reviewed readings' });
      const imported = await importRows('benchmarks', [row]);
      expect(imported.ok, slug).toBe(false);
      expect(imported.errors, slug).toEqual([{ row: 1, message: 'row 1: figures from SplitPro research are published from reviewed readings' }]);
    }
    expect((await list('benchmarks', { category: 'food' })).total).toBe(0);
  });

  it('explains a wrong unit, an unknown destination and a missing amount in plain words', async () => {
    const save = (extra: Row) => failure(db.as(admin, 'select admin_save_benchmark($1::jsonb)', [j(bench(extra))]));
    expect(await save({ category: 'food', subcategory: 'mid_range' })).toMatchObject({ code: '22023' });
    expect((await save({ destination_slug: 'atlantis' })).message).toContain('unknown destination');
    expect((await save({ subcategory: 'taxi', unit_type: 'per_group_per_day', amount_typical: '' })).code).toBe('22023');
    expect((await save({ subcategory: 'taxi', unit_type: 'per_group_per_day', amount_typical: '12.345' })).code).toBe('22023');
  });
});

describe('observations: add, review, publish', () => {
  let tower: number;
  let towerBenchmark: string;
  const hotels: number[] = [];

  it('adds a reading as pending, and refuses the same reading twice', async () => {
    const before = await version();
    tower = await addReading(reading());
    const rows = (await list<{ id: number; status: string; amount: string; created_by: string; source_type: string;
      original_amount_minor: number }>('observations', { category: 'activities' })).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: tower, status: 'pending', amount: '50.00', original_amount_minor: 5000,
      created_by: admin, source_type: 'official' });
    expect(await version()).toBe(before);                                  // raw readings are not user-visible
    expect(await sqlstate(db.as(admin, 'select admin_add_observation($1::jsonb)', [j(reading())]))).toBe('22023');
    const bad = await failure(db.as(admin, 'select admin_add_observation($1::jsonb)', [j(reading({ unit_type: 'per_room_per_night', observed_on: '2026-11-02' }))]));
    expect(bad.code).toBe('22023');
    expect(bad.message).toContain('not allowed for category');
    expect((await list('observations')).total).toBe(1);
  });

  it('a reading that is not approved cannot be published', async () => {
    expect(await sqlstate(db.as(admin, 'select admin_publish_benchmark($1::jsonb)', [j({ observation_ids: [tower] })]))).toBe('22023');
    expect(await sqlstate(db.as(admin, 'select admin_review_observation($1, $2)', [tower, 'maybe']))).toBe('22023');
    expect(await sqlstate(db.as(admin, 'select admin_review_observation($1, $2)', [999999, 'approved']))).toBe('P0002');
  });

  it('one approved reading from an official source publishes with low = typical = high', async () => {
    await review(tower, 'approved', 'Checked against the fictional page');
    const reviewed = (await list<{ status: string; reviewed_by: string; notes: string }>('observations', { status: 'approved' })).rows[0]!;
    expect(reviewed).toMatchObject({ status: 'approved', reviewed_by: admin });
    expect(reviewed.notes).toContain('Review: Checked against the fictional page');

    const before = await version();
    const res = await publish({ observation_ids: [tower] });
    expect(res).toMatchObject({ action: 'inserted', status: 'unverified', observation_count: 1, readings: 1 });
    towerBenchmark = res.id;
    expect(await benchmark(towerBenchmark)).toMatchObject({ status: 'unverified', low: 5000, typical: 5000, high: 5000, n: 1,
      url: 'https://example.test/tower', created_by: admin, observed: '2026-11-01' });   // the day the page was read
    expect(await version()).toBe(before + 1);
    const linked = (await list<{ id: number }>('observations', { benchmark_id: towerBenchmark })).rows;
    expect(linked.map((o) => o.id)).toEqual([tower]);

    // Publishing the same reading again changes nothing.
    expect(await publish({ observation_ids: [tower] })).toMatchObject({ id: towerBenchmark, action: 'unchanged' });
    expect(await version()).toBe(before + 1);
    // A reading that a live figure rests on cannot be re-decided.
    expect(await sqlstate(review(tower, 'rejected'))).toBe('22023');
  });

  it('a flagged reading needs a note to be approved', async () => {
    hotels.push(await addReading(hotelReading('900.00', 1)), await addReading(hotelReading('1000.00', 2)),
      await addReading(hotelReading('1400.00', 3)));
    // A second reading of the same thing, same source, same day: the checks flag it.
    const dup = await addReading(hotelReading('1000.00', 3, { source_url: 'https://example.test/hotel-3b' }));
    const row = (await list<{ id: number; status: string; flags: string[] }>('observations', { status: 'flagged' })).rows;
    expect(row).toHaveLength(1);
    expect(row[0]).toMatchObject({ id: dup, status: 'flagged', flags: ['duplicate'] });
    expect(await sqlstate(review(dup, 'approved'))).toBe('22023');
    await review(dup, 'rejected');
    expect((await list('observations', { status: 'rejected' })).total).toBe(1);
  });

  it('SplitPro research is refused with two readings and accepted with three', async () => {
    for (const id of hotels) await review(id, 'approved');
    const before = await version();
    const two = await failure(db.as(admin, 'select admin_publish_benchmark($1::jsonb)', [j({ observation_ids: hotels.slice(0, 2) })]));
    expect(two.code).toBe('22023');
    expect(two.message).toContain('needs at least three readings');
    expect((await list('benchmarks', { category: 'accommodation' })).total).toBe(0);
    expect(await version()).toBe(before);

    const res = await publish({ observation_ids: hotels });
    expect(res).toMatchObject({ action: 'inserted', status: 'unverified', observation_count: 3, readings: 3 });
    expect(await benchmark(res.id)).toMatchObject({ status: 'unverified', low: 90000, typical: 100000, high: 140000, n: 3, url: null,
      observed: '2026-11-03' });                                            // the newest reading
    const linked = (await list<{ id: number }>('observations', { benchmark_id: res.id })).rows.map((o) => o.id).sort();
    expect(linked).toEqual([...hotels].sort());
    const shown = (await list<{ occupancy: number; source_slug: string; amount_low: string; amount_typical: string; amount_high: string }>(
      'benchmarks', { category: 'accommodation' })).rows[0]!;
    expect(shown).toMatchObject({ occupancy: 2, source_slug: 'test-research', amount_low: '900.00', amount_typical: '1000.00', amount_high: '1400.00' });
  });

  it('readings that describe different things cannot be published together', async () => {
    const mixed = await failure(db.as(admin, 'select admin_publish_benchmark($1::jsonb)', [j({ observation_ids: [tower, ...hotels] })]));
    expect(mixed.code).toBe('22023');
    expect(mixed.message).toContain('do not describe the same thing');
    expect(await sqlstate(db.as(admin, 'select admin_publish_benchmark($1::jsonb)', [j({ observation_ids: [tower, 999999] })]))).toBe('P0002');
    expect(await sqlstate(db.as(admin, 'select admin_publish_benchmark($1::jsonb)', [j({ observation_ids: [] })]))).toBe('22023');
    expect(await sqlstate(db.as(admin, 'select admin_publish_benchmark($1::jsonb)', [j({ observation_ids: ['1; drop table x'] })]))).toBe('22023');
  });

  it('SplitPro research needs three readings from three DIFFERENT pages', async () => {
    const meal = (n: number, url: string) => reading({ category: 'food', subcategory: 'mid_range', label: '', unit_type: 'per_person_per_day',
      amount: '100.00', source_slug: 'test-research', source_url: url, observed_on: `2026-11-1${n}` });
    const a1 = await addReading(meal(1, 'https://example.test/cafe-a'));
    const a2 = await addReading(meal(2, 'https://example.test/cafe-a'));     // the same page read again
    const b = await addReading(meal(3, 'https://example.test/cafe-b'));
    const none = await addReading(meal(4, ''));                              // a reading with no page
    for (const id of [a1, a2, b, none]) await review(id, 'approved');

    const before = await version();
    for (const ids of [[a1, a2, b], [a1, b, none], [a1, a2, b, none]]) {
      const res = await failure(db.as(admin, 'select admin_publish_benchmark($1::jsonb)', [j({ observation_ids: ids })]));
      expect(res.code, String(ids)).toBe('22023');
      expect(res.message).toContain('three different pages');
    }
    expect((await list('benchmarks', { category: 'food' })).total).toBe(0);
    expect(await version()).toBe(before);
  });

  it('community figures cannot be published yet, however many readings there are', async () => {
    const ids: number[] = [];
    for (let n = 1; n <= 5; n++) {
      ids.push(await addReading(reading({ subcategory: 'test_garden', label: 'Test Garden', amount: '5.00', source_slug: 'test-community',
        source_url: `https://example.test/community/${n}`, observed_on: `2026-11-2${n}` })));
    }
    for (const id of ids) await review(id, 'approved', 'Fictional reading, approved for the test');
    const res = await failure(db.as(admin, 'select admin_publish_benchmark($1::jsonb)', [j({ observation_ids: ids })]));
    expect(res).toEqual({ code: '22023', message: 'community figures are not open yet' });
    // One reading, with the source named outright, is refused the same way.
    const mixed = await failure(db.as(admin, 'select admin_publish_benchmark($1::jsonb)', [j({ observation_ids: [ids[0]], source_slug: 'test-community' })]));
    expect(mixed.message).toBe('community figures are not open yet');
    expect((await list('benchmarks', { search: 'garden' })).total).toBe(0);
  });
});

describe('visa rows and seasons', () => {
  let visa: string;

  it('saves a visa row as unverified, and verifying records who and when', async () => {
    const before = await version();
    visa = await call<string>('admin_save_visa_info($1::jsonb)', [j(visaRow())]);
    const row = async () => (await list<{ id: string; verification_status: string; fee: string; fee_minor: number; verified_by: string | null }>(
      'visa', { search: 'testland' })).rows.find((r) => r.id === visa)!;
    expect(await row()).toMatchObject({ verification_status: 'unverified', fee: '10.00', fee_minor: 1000, verified_by: null });
    await db.as(admin, 'select admin_verify_visa_info($1)', [visa]);
    expect(await row()).toMatchObject({ verification_status: 'verified', verified_by: admin });
    expect(await version()).toBe(before + 2);

    // Saved again unchanged: still verified. Changed: the same row, back to unverified.
    expect(await call<string>('admin_save_visa_info($1::jsonb)', [j(visaRow())])).toBe(visa);
    expect((await row()).verification_status).toBe('verified');
    expect(await call<string>('admin_save_visa_info($1::jsonb)', [j(visaRow({ fee: '12.00' }))])).toBe(visa);
    expect(await row()).toMatchObject({ verification_status: 'unverified', fee: '12.00', verified_by: null });
  });

  it('a visa row is found by country, passport, visa type, conditional and start date: one live row per key', async () => {
    const all = async () => (await list<{ id: string; entry_mode: string; is_default: boolean; visa_type: string }>('visa', { search: 'testland' })).rows;
    // Another entry mode and the "tourist default" mark for the same key: the same row.
    expect(await call<string>('admin_save_visa_info($1::jsonb)', [j(visaRow({ fee: '12.00', entry_mode: 'visa_on_arrival', is_default: 'true' }))])).toBe(visa);
    expect(await all()).toEqual([expect.objectContaining({ id: visa, entry_mode: 'visa_on_arrival', is_default: true })]);
    expect(await call<string>('admin_save_visa_info($1::jsonb)', [j(visaRow({ fee: '12.00' }))])).toBe(visa);
    expect(await all()).toEqual([expect.objectContaining({ id: visa, entry_mode: 'e_visa', is_default: false })]);
    // Another visa type is another row.
    const second = await call<string>('admin_save_visa_info($1::jsonb)', [j(visaRow({ visa_type: 'Fictional business e-visa', fee: '30.00' }))]);
    expect(second).not.toBe(visa);
    expect((await all()).map((r) => r.visa_type).sort()).toEqual(['Fictional business e-visa', 'Fictional tourist e-visa']);
    await db.admin(`delete from public.travel_visa_info where id = $1`, [second]);
  });

  it('refuses a visa row with a fee but no currency, and an unknown row', async () => {
    const bad = await failure(db.as(admin, 'select admin_save_visa_info($1::jsonb)', [j(visaRow({ fee_currency: '', valid_from: '2027-01-01' }))]));
    expect(bad.code).toBe('22023');
    expect(bad.message).toContain('fee_currency is required');
    expect(await sqlstate(db.as(admin, 'select admin_verify_visa_info($1)', ['00000000-0000-4000-8000-000000000000']))).toBe('P0002');
  });

  it('saves a month of season notes', async () => {
    await db.as(admin, 'select admin_save_seasonal($1::jsonb)', [j({ destination_slug: 'testville', month: '2', season_type: 'peak', demand_level: 'high' })]);
    const rows = (await list<{ month: number; season_type: string }>('seasonal', { search: 'testville' })).rows;
    expect(rows).toEqual([expect.objectContaining({ month: 2, season_type: 'peak' })]);
    expect(await sqlstate(db.as(admin, 'select admin_save_seasonal($1::jsonb)', [j({ destination_slug: 'testville', month: '13' })]))).toBe('22023');
  });
});

describe('import and export', () => {
  it('imports a file through admin_import_rows, with the admin recorded as the person who ran it', async () => {
    const res = await importRows('holidays', [
      { country_code: 'ZZ', holiday_date: '2027-01-01', name: 'Test Day', tentative: 'false', source_slug: 'test-official' }]);
    expect(res).toMatchObject({ ok: true, kind: 'holidays', processed: 1, inserted: 1 });
    expect((await list('holidays', { search: 'test day' })).total).toBe(1);
    const log = (await list<{ job: string; actor: string; status: string }>('refresh_logs', { search: 'load:holidays' })).rows[0]!;
    expect(log).toMatchObject({ job: 'load:holidays', actor: admin, status: 'ok' });
  });

  it('a file with a mistake stores nothing and names the row', async () => {
    const res = await importRows('holidays', [
      { country_code: 'ZZ', holiday_date: '2027-02-01', name: 'Second Test Day', tentative: 'false', source_slug: 'test-official' },
      { country_code: 'ZZ', holiday_date: 'tomorrow', name: 'Broken Day', tentative: 'false', source_slug: 'test-official' }]);
    expect(res.ok).toBe(false);
    expect(res.errors.map((e) => e.row)).toEqual([2]);
    expect((await list('holidays')).total).toBe(1);
    expect(await sqlstate(db.as(admin, `select admin_import_rows('prices', '[]'::jsonb)`))).toBe('22023');
    expect(await sqlstate(db.as(admin, `select admin_import_rows('holidays', null)`))).toBe('22023');
  });

  it('an export of benchmarks can be imported again with no change', async () => {
    const out = await exportRows('benchmarks');
    expect(out.columns).toEqual(['destination_slug', 'category', 'subcategory', 'label', 'travel_style', 'unit_type', 'amount_low',
      'amount_typical', 'amount_high', 'currency_code', 'occupancy', 'applies_to', 'season_from', 'season_to', 'geo_scope', 'basis',
      'source_slug', 'source_url', 'valid_until', 'override_reason', 'internal_notes', 'observed_on', 'source_edition',
      'source_effective_date']);
    expect(out.rows.length).toBe(3);                                       // bus, tower, hotel; the retired rows are left out
    for (const row of out.rows) {
      expect(Object.keys(row).sort()).toEqual([...out.columns].sort());
      expect(Object.values(row).every((v) => typeof v === 'string')).toBe(true);
    }
    expect(out.rows.find((r) => r.subcategory === 'standard_hotel')).toMatchObject({
      amount_low: '900.00', amount_typical: '1000.00', amount_high: '1400.00', occupancy: '2', source_slug: 'test-research', source_url: '',
      observed_on: '2026-11-03', source_edition: '', source_effective_date: '' });
    expect(out.rows.find((r) => r.subcategory === 'bus')).toMatchObject({ amount_typical: '300.00',
      override_reason: 'Fictional fare rise confirmed on the official page', observed_on: await today() });

    const before = await version();
    const statuses = await db.admin('select id, verification_status, observation_count from public.travel_cost_benchmarks order by id');
    const res = await importRows('benchmarks', out.rows);
    expect(res).toMatchObject({ ok: true, inserted: 0, updated: 0, retired: 0, unchanged: out.rows.length });
    expect(await version()).toBe(before);
    expect(await db.admin('select id, verification_status, observation_count from public.travel_cost_benchmarks order by id')).toEqual(statuses);
    // The same file loaded by the database owner (how the data files are refreshed) changes nothing either.
    const owner = (await db.admin<{ r: LoadResult }>('select private.travel_load($1, $2::jsonb) as r', ['benchmarks', j(out.rows)]))[0]!.r;
    expect(owner).toMatchObject({ ok: true, inserted: 0, updated: 0, retired: 0, unchanged: out.rows.length });
    expect(await version()).toBe(before);
  });

  it('a figure held beside a live one is not exported, and re-importing the export leaves it alone', async () => {
    const held = await call<PutResult>('admin_save_benchmark($1::jsonb)', [j(bench({
      subcategory: 'bus', source_url: 'https://example.test/fares/bus', amount_typical: '900.00' }))]);
    expect(held).toMatchObject({ action: 'inserted', status: 'needs_review' });
    const out = await exportRows('benchmarks');
    expect(out.rows.filter((r) => r.subcategory === 'bus').map((r) => r.amount_typical)).toEqual(['300.00']);   // one row per key: the live one
    expect(out.rows.length).toBe(3);
    const before = await version();
    expect(await importRows('benchmarks', out.rows)).toMatchObject({ ok: true, inserted: 0, updated: 0, retired: 0, unchanged: 3 });
    expect((await benchmark(held.id)).status).toBe('needs_review');
    expect(await version()).toBe(before);
    // A research figure that is CHANGED in the file is refused in an admin import: the whole file is.
    const changed = out.rows.map((r) => r.subcategory === 'standard_hotel' ? { ...r, amount_typical: '1001.00' } : r);
    const refused = await importRows('benchmarks', changed);
    expect(refused.ok).toBe(false);
    expect(refused.errors.map((e) => e.message)).toEqual(['row 1: figures from SplitPro research are published from reviewed readings']);
    expect(await version()).toBe(before);
  });

  it('every other kind of export also re-imports with no change', async () => {
    for (const kind of ['currencies', 'countries', 'cities', 'sources', 'observations', 'visa', 'seasonal', 'holidays']) {
      const out = await exportRows(kind);
      expect(out.rows.length, kind).toBeGreaterThan(0);
      expect(await importRows(kind, out.rows), kind).toMatchObject({ ok: true, inserted: 0, updated: 0, unchanged: out.rows.length });
    }
    // Destinations are keyed to their city by GeoNames id in the data file.
    const dest = await exportRows('destinations');
    expect(dest.rows.map((r) => r.slug)).toEqual(['newtown', 'testville']);
    expect(dest.rows.find((r) => r.slug === 'testville')).toMatchObject({
      city_geonames_id: '990001', popular_months: '1|11|12', tags: 'fictional|test', active: 'true', gateway_airport_iata: 'ZZT' });
    const withId = dest.rows.filter((r) => r.city_geonames_id !== '');
    expect(await importRows('destinations', withId)).toMatchObject({ ok: true, inserted: 0, updated: 0, unchanged: 1 });
    // The rejected reading is not exported (tower, three hotels, four meals, five community readings).
    const readings = await exportRows('observations');
    expect(readings.rows.length).toBe(13);
    expect(readings.columns.slice(-2)).toEqual(['source_edition', 'source_effective_date']);
    expect((await exportRows('visa')).columns.at(-1)).toBe('is_default');
    expect(await sqlstate(db.as(admin, `select admin_export('rates')`))).toBe('22023');
  });
});

describe('coverage and stale records', () => {
  it('reports, per destination and category, how much is covered', async () => {
    expect(await coverage('testville')).toEqual({
      accommodation: 'unverified',     // published from research, nobody has verified it yet
      food: 'manual_only',
      local_transport: 'partial',      // a verified figure, with a replacement held for review beside it
      activities: 'unverified',
      entry_levy: 'manual_only',
      visa: 'unverified',
      flights: 'manual_only',
    });
    const tower = (await list<{ id: string }>('benchmarks', { category: 'activities' })).rows[0]!.id;
    await db.as(admin, 'select admin_verify_benchmark($1)', [tower]);
    expect((await coverage('testville')).activities).toBe('verified');

    // An official maximum on its own is reference only.
    const ceiling = await call<PutResult>('admin_save_benchmark($1::jsonb)', [j(bench({
      category: 'food', subcategory: 'upper_reference', unit_type: 'per_person_per_day', basis: 'ceiling',
      amount_typical: '', amount_high: '500.00', source_url: 'https://example.test/allowance',
      source_edition: 'Fictional allowance table, November 2026', source_effective_date: '2026-10-01', observed_on: '2026-11-20' }))]);
    expect(ceiling.status).toBe('unverified');
    expect(await benchmark(ceiling.id)).toMatchObject({ high: 50000, typical: null, observed: '2026-11-20',
      edition: 'Fictional allowance table, November 2026', effective: '2026-10-01' });
    // An official maximum is only for the exact place its table names, in every style.
    for (const extra of [{ geo_scope: 'country' }, { travel_style: 'comfort' }, { subcategory: 'mid_range' }]) {
      const bad = await failure(db.as(admin, 'select admin_save_benchmark($1::jsonb)', [j(bench({
        category: 'food', subcategory: 'upper_reference', unit_type: 'per_person_per_day', basis: 'ceiling',
        amount_typical: '', amount_high: '600.00', ...extra }))]));
      expect(bad.code, j(extra)).toBe('22023');
      expect(bad.message, j(extra)).toContain('official maximum');
    }
    expect((await coverage('testville')).food).toBe('partial');

    expect(await coverage('newtown')).toEqual({ accommodation: 'manual_only', food: 'manual_only', local_transport: 'manual_only',
      activities: 'manual_only', entry_levy: 'manual_only', visa: 'manual_only', flights: 'manual_only' });
    // Inactive destinations are not listed.
    await call<string>('admin_save_destination($1::jsonb)', [j({ slug: 'newtown', name: 'Newtown', kind: 'region', active: false })]);
    expect((await call<Coverage[]>('admin_coverage()')).map((d) => d.slug)).toEqual(['testville']);
  });

  it('lists a benchmark past its re-check target and a visa row near its end date', async () => {
    type Stale = { benchmarks: { id: string; category: string; recheck_days: number; days_overdue: number }[];
      visa: { id: string; reasons: string[]; days_until_end: number | null; days_overdue: number }[];
      sources: { slug: string; recheck_days: number; days_overdue: number }[] };
    // Every page in this test was "read today", whatever the calendar says when the test runs.
    await db.admin(`update public.travel_cost_benchmarks set observed_on = current_date where verification_status <> 'retired'`);
    const fresh = await call<Stale>('admin_stale()');
    expect(fresh).toEqual({ benchmarks: [], visa: [], sources: [] });

    // The tower ticket is VERIFIED: its clock is the last verification, 200 days ago (tickets: every 90 days),
    // not the day the page was first read.
    const tower = (await list<{ id: string }>('benchmarks', { category: 'activities' })).rows[0]!.id;
    await db.admin(`update public.travel_cost_benchmarks set last_verified_at = now() - interval '200 days', observed_on = current_date - 400 where id = $1`, [tower]);
    // The hotel figure is UNVERIFIED: its clock is the day the page was read, 181 days ago (target 180),
    // whenever the row itself was created.
    const hotel = (await list<{ id: string }>('benchmarks', { category: 'accommodation' })).rows[0]!.id;
    await db.admin(`update public.travel_cost_benchmarks set observed_on = current_date - 181 where id = $1`, [hotel]);
    // The held bus figure was read exactly 180 days ago: on the target, not past it.
    await db.admin(`update public.travel_cost_benchmarks set observed_on = current_date - 180
                    where subcategory = 'bus' and verification_status = 'needs_review'`);
    // An official maximum follows the 'ceiling' target (90 days), not its category's (accommodation: 180).
    const ceiling = (await call<PutResult>('admin_save_benchmark($1::jsonb)', [j(bench({
      category: 'accommodation', subcategory: 'upper_reference', unit_type: 'per_room_per_night', basis: 'ceiling',
      amount_typical: '', amount_high: '9000.00', source_url: 'https://example.test/allowance' }))])).id;
    await db.admin(`update public.travel_cost_benchmarks set observed_on = current_date - 95 where id = $1`, [ceiling]);
    // A visa row that ends in ten days, and one checked 45 days ago (target 30).
    const ending = await call<string>('admin_save_visa_info($1::jsonb)', [j(visaRow({
      entry_mode: 'visa_on_arrival', visa_type: 'Fictional visa on arrival',
      valid_until: (await db.admin<{ d: string }>(`select (current_date + 10)::text as d`))[0]!.d }))]);
    const old = (await list<{ id: string; entry_mode: string }>('visa')).rows.find((r) => r.entry_mode === 'e_visa')!.id;
    await db.as(admin, 'select admin_verify_visa_info($1)', [old]);
    await db.admin(`update public.travel_visa_info set last_verified_at = now() - interval '45 days' where id = $1`, [old]);
    // A source whose licence page was last read 184 days ago (target 183); one never dated is not listed.
    await db.admin(`update public.travel_data_sources set licence_checked_at = current_date - 184 where slug = 'test-official'`);
    await db.admin(`update public.travel_data_sources set licence_checked_at = current_date - 183 where slug = 'test-second'`);

    const stale = await call<Stale>('admin_stale()');
    expect(stale.benchmarks.map((b) => [b.id, b.category, b.recheck_days, b.days_overdue])).toEqual([
      [tower, 'activities', 90, 110], [ceiling, 'accommodation', 90, 5], [hotel, 'accommodation', 180, 1]]);
    expect(stale.visa).toHaveLength(2);
    expect(stale.visa.find((v) => v.id === ending)).toMatchObject({ reasons: ['ending_soon'], days_until_end: 10 });
    expect(stale.visa.find((v) => v.id === old)).toMatchObject({ reasons: ['overdue'], days_until_end: null, days_overdue: 15 });
    expect(stale.sources).toEqual([expect.objectContaining({ slug: 'test-official', recheck_days: 183, days_overdue: 1 })]);

    // A visa row is listed from 14 days before its end date, not from 15.
    await db.admin(`update public.travel_visa_info set valid_until = current_date + 14 where id = $1`, [ending]);
    expect((await call<Stale>('admin_stale()')).visa.map((v) => v.id)).toContain(ending);
    await db.admin(`update public.travel_visa_info set valid_until = current_date + 15 where id = $1`, [ending]);
    expect((await call<Stale>('admin_stale()')).visa.map((v) => v.id)).not.toContain(ending);
    await db.admin(`update public.travel_data_sources set licence_checked_at = null where slug in ('test-official', 'test-second')`);
  });
});

describe('exchange rates', () => {
  it('releases a held-back rate and voids a rate, changing only the status', async () => {
    const id = Number((await db.admin<{ id: string }>(
      `insert into public.exchange_rates (quote, rate, rate_date, source, status, status_note)
       values ('XTS', 1.5, current_date, 'test_feed', 'quarantined', 'Held back by the test') returning id`))[0]!.id);
    const rate = async () => (await list<{ id: number; rate: number; status: string; status_note: string }>(
      'rates', { search: 'xts' })).rows.find((r) => r.id === id)!;
    expect((await list('rates', { status: 'quarantined' })).total).toBe(1);

    expect(await sqlstate(db.as(admin, 'select admin_release_rate($1, $2)', [id, '']))).toBe('22023');
    const before = await version();
    await db.as(admin, 'select admin_release_rate($1, $2)', [id, 'Cross-checked by hand (fictional)']);
    expect(await rate()).toMatchObject({ status: 'accepted', status_note: 'Cross-checked by hand (fictional)' });
    expect(Number((await rate()).rate)).toBe(1.5);
    expect(await version()).toBe(before);                                  // rates are read fresh: no data version bump
    expect(await sqlstate(db.as(admin, 'select admin_release_rate($1, $2)', [id, 'again']))).toBe('22023');

    await db.as(admin, 'select admin_void_rate($1, $2)', [id, 'Fictional rate withdrawn']);
    expect(await rate()).toMatchObject({ status: 'voided', status_note: 'Fictional rate withdrawn' });
    expect(Number((await rate()).rate)).toBe(1.5);
    expect(await version()).toBe(before);                                  // voiding an accepted rate does not bump it either
    expect(await sqlstate(db.as(admin, 'select admin_void_rate($1, $2)', [id, 'again']))).toBe('22023');
    expect(await sqlstate(db.as(admin, 'select admin_release_rate($1, $2)', [id, 'undo']))).toBe('22023');
    expect(await sqlstate(db.as(admin, 'select admin_void_rate($1, $2)', [999999, 'missing']))).toBe('P0002');
  });
});

describe('contributions', () => {
  it('the contributions list never shows who contributed or for which trip, and a review is recorded', async () => {
    const gid = (await db.as<{ g: string }>(user, `select create_group('Fictional Friends') as g`))[0]!.g;
    const trip = (await db.admin<{ id: string }>(
      `insert into public.trips (group_id, name, created_by) values ($1, 'Fictional trip', $2) returning id`, [gid, user]))[0]!.id;
    const dest = (await list<{ id: string }>('destinations', { search: 'testville' })).rows[0]!.id;
    const cid = (await db.admin<{ id: string }>(
      `insert into public.travel_contributions (user_id, trip_id, destination_id, travel_month, travel_style, travellers, days, consent_version)
       values ($1, $2, $3, '2026-10-01', 'budget', 2, 3, 1) returning id`, [user, trip, dest]))[0]!.id;

    const res = await list<Json>('contributions', { destination_id: dest });
    expect(res.total).toBe(1);
    expect(res.rows[0]).toMatchObject({ id: cid, status: 'pending', travellers: 2, days: 3, destination_slug: 'testville' });
    expect(Object.keys(res.rows[0]!)).not.toContain('user_id');
    expect(Object.keys(res.rows[0]!)).not.toContain('trip_id');
    const text = JSON.stringify(res);
    expect(text).not.toContain(user);
    expect(text).not.toContain(trip);

    expect(await sqlstate(db.as(admin, 'select admin_review_contribution($1, $2)', [cid, 'perhaps']))).toBe('22023');
    await db.as(admin, 'select admin_review_contribution($1, $2)', [cid, 'approved']);
    expect((await list<{ status: string }>('contributions', { status: 'approved' })).rows).toHaveLength(1);
    expect(await sqlstate(db.as(admin, 'select admin_review_contribution($1, $2)',
      ['00000000-0000-4000-8000-000000000000', 'approved']))).toBe('P0002');
  });
});

describe('lists', () => {
  it('every kind returns one page of rows with the total', async () => {
    for (const kind of ['destinations', 'cities', 'countries', 'currencies', 'sources', 'benchmarks', 'benchmark_history',
      'observations', 'visa', 'seasonal', 'holidays', 'rates', 'refresh_logs', 'contributions']) {
      const res = await list(kind);
      expect(res, kind).toMatchObject({ page: 1, page_size: 100 });
      expect(res.total, kind).toBeGreaterThan(0);
      expect(res.rows.length, kind).toBe(Math.min(res.total, 100));
      expect((await list(kind, {}, 2)).rows.length, kind).toBe(Math.max(0, Math.min(res.total - 100, 100)));
    }
    expect((await list('benchmarks', { status: 'retired' })).total).toBe(2);     // metro, and the bus fare that was replaced on verification
    expect((await list('benchmarks', { search: 'no such thing' })).total).toBe(0);
  });

  it('pages through a long list a hundred at a time', async () => {
    const before = (await list('refresh_logs')).total;
    await db.admin(`insert into public.travel_refresh_logs (job, status) select 'test:filler', 'ok' from generate_series(1, $1::int)`, [205 - before]);
    expect(await list('refresh_logs')).toMatchObject({ total: 205, page: 1 });
    expect((await list('refresh_logs', {}, 2)).rows).toHaveLength(100);
    const last = await list<{ id: number }>('refresh_logs', {}, 3);
    expect(last.rows).toHaveLength(5);
    const firstIds = (await list<{ id: number }>('refresh_logs')).rows.map((r) => r.id);
    expect(firstIds.some((id) => last.rows.map((r) => r.id).includes(id))).toBe(false);
  });

  it('refuses an unknown kind, a bad page and a filter that is not an id', async () => {
    expect(await sqlstate(db.as(admin, `select admin_list('passwords')`))).toBe('22023');
    expect(await sqlstate(db.as(admin, `select admin_list(null)`))).toBe('22023');
    expect(await sqlstate(db.as(admin, `select admin_list('benchmarks', '{}'::jsonb, 0)`))).toBe('22023');
    expect(await sqlstate(db.as(admin, `select admin_list('benchmarks', '[]'::jsonb)`))).toBe('22023');
    expect(await sqlstate(db.as(admin, `select admin_list('benchmarks', $1::jsonb)`, [j({ destination_id: `x' or '1'='1` })]))).toBe('22023');
    // Search text is plain text, never a pattern.
    expect((await list('destinations', { search: '%' })).total).toBe(0);
  });
});
