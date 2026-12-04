/// <reference types="node" />
// The REAL travel data files (supabase/data/travel/*.csv), loaded the way the
// database owner loads them, plus the script that turns them into one SQL
// file, plus a run of the staging smoke checks in the test database.
//
// Phase 1 ships geography and the source registry only: no prices. Where a
// test needs a row that is not in the files it uses made-up names, never a
// made-up price.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, sqlstate, type TestDb } from './harness';
// A plain Node script (no types); see the header of that file.
import { KINDS, buildLoadSql, csvToObjects, parseCsv, readDataFiles, writeLoadSql } from '../../scripts/travel/build-load-sql.mjs';

type Row = Record<string, string>;
interface DataFile { kind: string; file: string; rows: Row[] }
interface LoadReport {
  ok: boolean; kind: string; processed: number; inserted: number; updated: number; unchanged: number;
  retired: number; flagged: number; errors: { row: number; message: string }[];
}

const files = readDataFiles() as DataFile[];
const rowsOf = (kind: string) => files.find((f) => f.kind === kind)?.rows ?? [];

const TABLES: Record<string, string> = {
  currencies: 'currencies', countries: 'travel_countries', cities: 'travel_cities', destinations: 'travel_destinations',
  sources: 'travel_data_sources', benchmarks: 'travel_cost_benchmarks', observations: 'travel_price_observations',
  visa: 'travel_visa_info', seasonal: 'travel_seasonal_data', holidays: 'travel_public_holidays',
};
const count = async (d: TestDb, table: string, where = 'true') =>
  Number((await d.admin<{ n: string }>(`select count(*) as n from ${table} where ${where}`))[0]!.n);
const load = async (d: TestDb, kind: string, rows: unknown) =>
  (await d.admin<{ r: LoadReport }>('select private.travel_load($1, $2::jsonb) as r', [kind, JSON.stringify(rows)]))[0]!.r;

const COUNTRIES: Record<string, string> = {
  IN: 'INR', TH: 'THB', ID: 'IDR', AE: 'AED', SG: 'SGD', MY: 'MYR', VN: 'VND', LK: 'LKR', NP: 'NPR',
  GB: 'GBP', FR: 'EUR', JP: 'JPY', MV: 'MVR', HK: 'HKD', TR: 'TRY',
};
/**
 * Decimals for the sixteen currencies the first destinations need, as Unicode CLDR gives them
 * (the digits in practical use). They match ISO 4217 except IDR: CLDR 0, ISO 2.
 */
const MINOR_UNITS: Record<string, number> = {
  INR: 2, THB: 2, IDR: 0, AED: 2, SGD: 2, MYR: 2, VND: 0, LKR: 2, NPR: 2, GBP: 2, EUR: 2, JPY: 0, MVR: 2, HKD: 2, TRY: 2, USD: 2,
};
const NOT_USABLE = ['numbeo', 'open-meteo-free-api', 'nager-date-hosted-api'];

describe('the CSV reader of the load script', () => {
  it('reads quoted cells, doubled quotes, and commas and line breaks inside quotes', () => {
    expect(parseCsv('a,b,c\r\n1,"two, with comma","say ""hi"""\r\n4,"line one\nline two",\r\n'))
      .toEqual([['a', 'b', 'c'], ['1', 'two, with comma', 'say "hi"'], ['4', 'line one\nline two', '']]);
  });

  it('accepts a byte-order mark, plain line feeds, a missing last line end and skips blank lines', () => {
    expect(parseCsv('﻿a,b\n\n1,2\n3,')).toEqual([['a', 'b'], ['1', '2'], ['3', '']]);
    expect(parseCsv('a\n""\n')).toEqual([['a'], ['']]);
  });

  it('turns rows into objects keyed by the header, with an empty cell as an empty string', () => {
    expect(csvToObjects('code,name\nXTS,\n', 'x.csv')).toEqual({ columns: ['code', 'name'], rows: [{ code: 'XTS', name: '' }] });
  });

  it('refuses a broken file rather than guessing', () => {
    expect(() => parseCsv('a,b\n1,"never closed\n')).toThrow(/never closed/);
    expect(() => parseCsv('a,b\n1,"x"y\n')).toThrow(/after a closing quote/);
    expect(() => parseCsv('a,b\n1,x"y\n')).toThrow(/middle of an unquoted cell/);
    expect(() => csvToObjects('a,b\n1\n', 'short.csv')).toThrow(/short\.csv: data row 1 has 1 cells/);
    expect(() => csvToObjects('a,a\n1,2\n', 'twice.csv')).toThrow(/appears twice/);
  });

  it('picks a quoting tag that the data cannot close early', () => {
    const sql = buildLoadSql([{ kind: 'currencies', rows: [{ code: 'XTS', name: 'tricky $travel_rows$ and $travel_load_body$', minor_exponent: '2', symbol: '' }] }]);
    expect(sql).toContain('$travel_rows_1$[');
    expect(sql).toContain('do $travel_load_body_1$');
    expect(() => buildLoadSql([{ kind: 'prices', rows: [] }])).toThrow(/Unknown kind/);
  });
});

describe('the real data files, loaded through the loader', () => {
  let db: TestDb;
  const first: Record<string, LoadReport> = {};

  beforeAll(async () => {
    db = await createTestDb();
    for (const f of files) first[f.kind] = await load(db, f.kind, f.rows);
  }, 120_000);

  it('the files of phase 1 exist and use the agreed header names', () => {
    expect(files.map((f) => f.kind)).toEqual(expect.arrayContaining(['currencies', 'countries', 'cities', 'destinations', 'sources']));
    // readDataFiles() refuses a header that differs from the contract, so reaching here proves the names.
    expect(files.map((f) => f.kind)).toEqual(KINDS.map((k) => k.kind).filter((k) => files.some((f) => f.kind === k)));
  });

  it('every file loads without a single refused row', () => {
    for (const f of files) {
      expect(first[f.kind]!.errors, `${f.file}: ${JSON.stringify(first[f.kind]!.errors.slice(0, 5))}`).toEqual([]);
      expect(first[f.kind]!.ok, f.file).toBe(true);
      expect(first[f.kind]!.processed, f.file).toBe(f.rows.length);
      expect(first[f.kind]!.inserted, f.file).toBe(f.rows.length);
    }
  });

  it('every row of every file is in the database', async () => {
    for (const f of files) expect(await count(db, TABLES[f.kind]!), f.file).toBe(f.rows.length);
  });

  it('there are exactly 30 active destinations', async () => {
    expect(await count(db, 'travel_destinations', 'active')).toBe(30);
    expect(await count(db, 'travel_destinations')).toBe(30);
  });

  it('the 15 countries of the first destinations exist with their currencies', async () => {
    const rows = await db.admin<{ code: string; currency_code: string }>(
      'select code::text as code, currency_code::text as currency_code from travel_countries where code = any($1)', [Object.keys(COUNTRIES)]);
    expect(Object.fromEntries(rows.map((r) => [r.code, r.currency_code]))).toEqual(COUNTRIES);
  });

  it('the destinations cover exactly those 15 countries', async () => {
    const rows = await db.admin<{ code: string }>(
      `select distinct c.country_code::text as code from travel_destinations d join travel_cities c on c.id = d.city_id`);
    expect(rows.map((r) => r.code).sort()).toEqual(Object.keys(COUNTRIES).sort());
  });

  it('the 16 currencies exist', async () => {
    const rows = await db.admin<{ code: string }>('select code::text as code from currencies where code = any($1)', [Object.keys(MINOR_UNITS)]);
    expect(rows.map((r) => r.code).sort()).toEqual(Object.keys(MINOR_UNITS).sort());
  });

  // One test per currency, so a wrong number of decimals names the currency.
  it.each(Object.entries(MINOR_UNITS))('%s is stored with %i decimal places', async (code, decimals) => {
    const rows = await db.admin<{ e: number }>('select minor_exponent::int as e from currencies where code = $1', [code]);
    expect(rows[0]?.e).toBe(decimals);
  });

  it('every destination resolves to a city in a known country, the one its file row names', async () => {
    const rows = await db.admin<{ slug: string; geonames_id: string | null; country: string | null }>(
      `select d.slug, c.geonames_id::text as geonames_id, k.code::text as country
       from travel_destinations d
       left join travel_cities c on c.id = d.city_id
       left join travel_countries k on k.code = c.country_code`);
    expect(rows.length).toBe(30);
    const bySlug = Object.fromEntries(rows.map((r) => [r.slug, r]));
    for (const d of rowsOf('destinations')) {
      expect(bySlug[d.slug!]?.geonames_id, d.slug).toBe(d.city_geonames_id);
      expect(bySlug[d.slug!]?.country, d.slug).toMatch(/^[A-Z]{2}$/);
    }
  });

  it('every loaded figure is unverified, cites an official or allowance source, and no rate is loaded from a file', async () => {
    for (const kind of ['benchmarks', 'visa']) expect(await count(db, TABLES[kind]!), TABLES[kind]).toBe(rowsOf(kind).length);
    expect(await count(db, 'travel_cost_benchmarks', `verification_status not in ('unverified', 'needs_review')`)).toBe(0);
    expect(await count(db, 'travel_visa_info', `verification_status <> 'unverified'`)).toBe(0);
    // No hotel or meal PRICE exists: accommodation and food rows are official ceilings only.
    expect(await count(db, 'travel_cost_benchmarks', `category in ('accommodation', 'food') and basis <> 'ceiling'`)).toBe(0);
    const types = await db.admin<{ t: string }>(`select distinct s.source_type as t from travel_cost_benchmarks b
      join travel_data_sources s on s.id = b.source_id`);
    for (const r of types) expect(['official', 'allowance_table']).toContain(r.t);
    expect(rowsOf('observations').length).toBe(0);
    expect(await count(db, 'exchange_rates')).toBe(0);
  });

  it('every source that a row cites is allowed for commercial use', async () => {
    const allowed = new Set(rowsOf('sources').filter((s) => s.commercial_use_allowed === 'true').map((s) => s.slug));
    for (const [kind, column] of [['benchmarks', 'source_slug'], ['observations', 'source_slug'], ['visa', 'source_slug'],
      ['seasonal', 'climate_source_slug'], ['holidays', 'source_slug']] as const) {
      for (const r of rowsOf(kind)) if (r[column]) expect(allowed.has(r[column]), `${kind}.csv cites ${r[column]}`).toBe(true);
    }
    const cited = await db.admin<{ slug: string; ok: boolean }>(
      `select s.slug, s.commercial_use_allowed as ok from travel_data_sources s where s.id in (
         select source_id from travel_cost_benchmarks union select source_id from travel_price_observations
         union select source_id from travel_visa_info union select source_id from travel_public_holidays
         union select climate_source_id from travel_seasonal_data)`);
    expect(cited.filter((c) => !c.ok)).toEqual([]);
  });

  it('the three sources that may not be used are on record as not usable', async () => {
    const rows = await db.admin<{ slug: string; ok: boolean; basis: string }>(
      'select slug, commercial_use_allowed as ok, reuse_basis as basis from travel_data_sources where slug = any($1) order by slug', [NOT_USABLE]);
    expect(rows).toEqual([...NOT_USABLE].sort().map((slug) => ({ slug, ok: false, basis: 'not_reusable' })));
    expect(await count(db, 'travel_data_sources', 'not commercial_use_allowed')).toBe(3);
  });

  it.each(NOT_USABLE)('nothing can cite %s, through the loader or directly', async (slug) => {
    // A made-up holiday in a real country: not a price, and never stored.
    const holiday = { country_code: 'IN', holiday_date: '2027-01-01', name: 'Made-up test holiday', tentative: 'false', source_slug: slug };
    const refused = await load(db, 'holidays', [holiday]);
    expect(refused.ok).toBe(false);
    expect(refused.errors.length).toBe(1);
    expect(await sqlstate(db.admin(
      `insert into travel_public_holidays (country_code, holiday_date, name, source_id)
       select 'IN', '2027-01-01', 'Made-up test holiday', id from travel_data_sources where slug = $1`, [slug]))).toBe('22023');
    expect(await count(db, 'travel_public_holidays', `name = 'Made-up test holiday'`)).toBe(0);
  });

  it('loading everything a second time inserts and updates nothing', async () => {
    const version = (await db.admin<{ v: number }>('select data_version::int as v from travel_meta'))[0]!.v;
    for (const f of files) {
      const again = await load(db, f.kind, f.rows);
      expect(again.ok, f.file).toBe(true);
      expect({ inserted: again.inserted, updated: again.updated, retired: again.retired }, f.file).toEqual({ inserted: 0, updated: 0, retired: 0 });
      expect(again.unchanged, f.file).toBe(f.rows.length);
      expect(await count(db, TABLES[f.kind]!), f.file).toBe(f.rows.length);
    }
    expect((await db.admin<{ v: number }>('select data_version::int as v from travel_meta'))[0]!.v).toBe(version);
  });

  it('a signed-in user sees the 30 destinations, and no hotel or food figure is ever more than a reference', async () => {
    const user = await db.createUser('Tara');
    const list = (await db.as<{ j: { slug: string; coverage: Record<string, string> }[] }>(user, 'select travel_destinations_list() as j'))[0]!.j;
    expect(list.map((d) => d.slug).sort()).toEqual(rowsOf('destinations').map((d) => d.slug!).sort());
    for (const d of list) for (const c of ['accommodation', 'food']) expect(['none', 'reference_only'], `${d.slug} ${c}`).toContain(d.coverage[c]);
  });
});

describe('the generated SQL file and the staging smoke checks', () => {
  let db: TestDb;
  let dir: string;
  const referenceTables = [...Object.values(TABLES), 'travel_refresh_logs', 'travel_benchmark_history'];
  const reportOf = (results: { rows: Record<string, unknown>[]; fields: { name: string }[] }[]) =>
    results.find((r) => r.fields.some((f) => f.name === 'unchanged'))!.rows as unknown as (LoadReport & { kind: string })[];

  beforeAll(async () => {
    db = await createTestDb();
    dir = mkdtempSync(join(tmpdir(), 'splitpro-travel-load-'));
  }, 120_000);
  afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

  it('one deliberately broken row makes the SQL raise, names the row, and leaves nothing behind', async () => {
    const broken = files.map((f) => f.kind !== 'destinations' ? f : {
      ...f, rows: [...f.rows, { ...f.rows[0]!, slug: 'made-up-broken-row', name: 'Made-up broken row', city_geonames_id: '999999999999' }],
    });
    const sql = buildLoadSql(broken);
    let message = 'no error';
    try { await db.pg.exec(sql); } catch (e) { message = (e as Error).message; }
    expect(message).toContain('Travel data load stopped at "destinations": 1 row(s) refused. Nothing was loaded.');
    expect(message).toContain(`row ${rowsOf('destinations').length + 1}:`);
    // The failed statement leaves the transaction unusable; closing the connection (here: rollback) ends it.
    await db.pg.exec('rollback');
    for (const t of referenceTables) expect(await count(db, t), t).toBe(0);
    expect((await db.admin<{ v: number }>('select data_version::int as v from travel_meta'))[0]!.v).toBe(1);
  });

  it('the script writes one SQL file, and running it as the owner loads every data file', async () => {
    const out = join(dir, 'travel-load.sql');
    const written = writeLoadSql({ outFile: out }) as { outFile: string; files: { kind: string; rows: number }[] };
    expect(written.files).toEqual(files.map((f) => ({ kind: f.kind, rows: f.rows.length })));
    const sql = readFileSync(out, 'utf8');
    expect(sql.match(/^begin;$/gm)?.length).toBe(1);
    expect(sql.match(/^commit;$/gm)?.length).toBe(1);

    const report = reportOf(await db.pg.exec(sql));
    expect(report.map((r) => r.kind)).toEqual(files.filter((f) => f.rows.length > 0).map((f) => f.kind));
    for (const f of files) {
      expect(await count(db, TABLES[f.kind]!), f.file).toBe(f.rows.length);
      if (f.rows.length > 0) expect(report.find((r) => r.kind === f.kind), f.file).toMatchObject({ ok: true, inserted: f.rows.length, updated: 0 });
    }
    expect(await count(db, 'travel_destinations', 'active')).toBe(30);
    // The report table is gone with the transaction.
    expect(await sqlstate(db.admin('select 1 from travel_load_report'))).toBe('42P01');
  });

  it('running the same SQL file again changes nothing', async () => {
    const report = reportOf(await db.pg.exec(readFileSync(join(dir, 'travel-load.sql'), 'utf8')));
    for (const r of report) expect({ kind: r.kind, inserted: r.inserted, updated: r.updated, retired: r.retired }).toEqual({ kind: r.kind, inserted: 0, updated: 0, retired: 0 });
    for (const f of files) expect(await count(db, TABLES[f.kind]!), f.file).toBe(f.rows.length);
  });

  it('the staging smoke file runs here on top of the real data: every check passes and nothing is kept', async () => {
    // The ONLY adaptation: the stand-in auth.users table lacks three columns that a real
    // project has and the smoke file fills in. The smoke file itself is run unchanged.
    await db.pg.exec('alter table auth.users add column if not exists aud text, add column if not exists role text, add column if not exists updated_at timestamptz');
    const before = {
      users: await count(db, 'auth.users'), countries: await count(db, 'travel_countries'), currencies: await count(db, 'currencies'),
    };

    const results = await db.pg.exec(readFileSync(join(__dirname, 'staging-smoke.sql'), 'utf8'));
    const checks = results.find((r) => r.fields.some((f) => f.name === 'check_name'))!.rows as { n: number; result: string; check_name: string; detail: string }[];
    expect(checks.filter((c) => c.result !== 'PASS')).toEqual([]);

    const names = checks.map((c) => c.check_name);
    for (const name of [
      'a user listed as app admin is recognised',
      'cost benchmarks cannot be read directly, even by an admin',
      'destination list includes the fixture',
      'estimate inputs return the fixture destination and its figure',
      'latest rates include the accepted fixture rate',
      'estimate saved and readable by its owner',
      'estimate becomes a trip: lines + 10% buffer = budget',
      'server labels the lines: stored figure = cost_database, typed figure = user',
      'server writes the provenance of the stored figure only',
      'forged cost_database label is stored as user',
      'contributions are refused while switched off',
      'ordinary user is not an app admin',
      'admin function refuses a non-admin',
      'outsider cannot see another user\'s estimate',
      'outsider cannot delete another user\'s estimate',
      'signed-out visitor blocked from travel tables',
      'signed-out visitor refused by every travel function',
      'no http or net function in an API schema',
    ]) expect(names, name).toContain(name);
    expect(checks.length).toBe(42);

    // Rolled back: no fixture, no test user, no admin survives.
    expect(await count(db, 'auth.users')).toBe(before.users);
    expect(await count(db, 'travel_countries')).toBe(before.countries);
    expect(await count(db, 'currencies')).toBe(before.currencies);
    expect(await count(db, 'private.app_admins')).toBe(0);
    expect(await count(db, 'travel_cost_benchmarks')).toBe(rowsOf('benchmarks').length);
    expect(await count(db, 'exchange_rates')).toBe(0);
    expect(await count(db, 'travel_estimates')).toBe(0);
    expect(await count(db, 'trips')).toBe(0);
  });

  it('the header names of the load script are the ones the database exports and the loader accepts', async () => {
    const admin = await db.createUser('Asha');
    await db.admin('insert into private.app_admins (user_id) values ($1)', [admin]);
    for (const k of KINDS as { kind: string; columns: string[] }[]) {
      const out = (await db.as<{ r: { columns: string[] } }>(admin, 'select admin_export($1) as r', [k.kind]))[0]!.r;
      expect(out.columns, k.kind).toEqual(k.columns);
      // A row that names every header is not refused for an unknown column (it is refused for being empty).
      const report = await load(db, k.kind, [Object.fromEntries(k.columns.map((c) => [c, '']))]);
      expect(report.errors.map((e) => e.message).join(' '), k.kind).not.toContain('unknown column');
    }
    expect((KINDS as { kind: string; columns: string[] }[]).find((k) => k.kind === 'benchmarks')!.columns.slice(-3))
      .toEqual(['observed_on', 'source_edition', 'source_effective_date']);
    await db.admin('delete from private.app_admins');
    await db.admin('delete from auth.users where id = $1', [admin]);
    await db.admin(`delete from travel_refresh_logs where status = 'failed'`);
  });

  it('the smoke file lists every travel function that exists, so a new one cannot be forgotten', async () => {
    const smoke = readFileSync(join(__dirname, 'staging-smoke.sql'), 'utf8');
    const fns = await db.admin<{ name: string }>(
      `select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and (p.proname like 'admin\\_%' or p.proname like 'travel\\_%' or p.proname like '%\\_travel\\_%'
         or p.proname in ('am_i_app_admin', 'create_trip_from_estimate'))`);
    expect(fns.length).toBe(29);
    for (const f of fns) expect(smoke, f.name).toContain(`'public.${f.name}(`);
  });
});
