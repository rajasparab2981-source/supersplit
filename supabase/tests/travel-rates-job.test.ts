/// <reference types="node" />
// The server-side exchange-rate fetch: private.travel_refresh_rates() and the
// admin's "Refresh now". The test database has no http extension, so the
// fetch is exercised through the documented test hook: a function
// private.travel_http_get_stub(text) that the fetch calls instead of the
// extension. Every place and currency here is made up (X.. test codes).
import { beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, sqlstate, type TestDb } from './harness';

type Json = Record<string, any>;

let db: TestDb;
let user: string, admin: string;

const URL_PREFIX = 'https://api.frankfurter.dev/v2/rates?base=INR&quotes=';
const dayUtc = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const rate = (quote: string, value: unknown, date = dayUtc(0)) => ({ date, base: 'INR', quote, rate: value });
const refresh = async (args = '') =>
  (await db.admin<{ j: Json }>(`select private.travel_refresh_rates(${args}) as j`))[0]!.j;
const adminRefresh = async () => (await db.as<{ j: Json }>(admin, 'select admin_refresh_rates() as j'))[0]!.j;
const lastLog = async () => (await db.admin<Json>(
  `select job, status, error_message, completed_at is not null as done
   from travel_refresh_logs order by id desc limit 1`))[0]!;
const logCount = async () => Number((await db.admin<{ n: string }>('select count(*) as n from travel_refresh_logs'))[0]!.n);
const rows = () => db.admin<{ quote: string; d: string; status: string; source: string; rate: number }>(
  `select quote::text as quote, rate_date::text as d, status, source, rate::float8 as rate
   from exchange_rates order by rate_date, quote`);
const calls = async () => (await db.admin<{ url: string }>('select url from private.travel_http_stub_calls order by id')).map((r) => r.url);
/** What the pretend rates service answers next. */
const answer = (status: number, content: unknown) => db.admin(
  'update private.travel_http_stub_reply set status = $1, content = $2',
  [status, typeof content === 'string' ? content : JSON.stringify(content)]);
/** Make every logged run look two hours old, so "Refresh now" is not held back by earlier tests. */
const ageLogs = () => db.admin(`update travel_refresh_logs set started_at = started_at - interval '2 hours'`);

beforeAll(async () => {
  db = await createTestDb();
  user = await db.createUser('Tara');
  admin = await db.createUser('Asha');
  await db.admin('insert into private.app_admins (user_id) values ($1)', [admin]);

  await db.admin(`insert into currencies (code, name, minor_exponent, symbol) values
    ('INR', 'Indian Rupee', 2, '₹'), ('USD', 'US Dollar', 2, '$'), ('XTS', 'Test currency', 2, 'T$'),
    ('XAA', 'Fixture A', 2, null), ('XAB', 'Fixture B', 0, null), ('XAC', 'Fixture C', 2, null)
    on conflict (code) do nothing`);
  // ZZ: active destination, currency XTS, second currency XAA      -> both wanted
  // ZY: only an inactive destination, currency XAB                 -> not wanted (until activated)
  // ZX: active destination, priced in INR                          -> INR is never asked for
  // ZW: no destination at all, currency XAC                        -> not wanted
  await db.admin(`insert into travel_countries (code, name, currency_code, secondary_currency_code) values
    ('ZZ', 'Testland', 'XTS', 'XAA'), ('ZY', 'Mockland', 'XAB', null),
    ('ZX', 'Rupeeland', 'INR', null), ('ZW', 'Emptyland', 'XAC', null)`);
  const place = async (country: string, name: string, active: boolean) => {
    const cityId = (await db.admin<{ id: string }>(
      `insert into travel_cities (country_code, name, region, latitude, longitude, timezone)
       values ($1, $2, 'Fixture Region', 1.5, 2.5, 'Etc/UTC') returning id`, [country, name]))[0]!.id;
    await db.admin(
      `insert into travel_destinations (slug, city_id, name, kind, active) values ($1, $2, $3, 'city', $4)`,
      [name.toLowerCase(), cityId, name, active]);
  };
  await place('ZZ', 'Testville', true);
  await place('ZZ', 'Othertown', true);
  await place('ZY', 'Mockburg', false);
  await place('ZX', 'Rupeeville', true);
}, 120_000);

describe('without the http extension and without the test hook', () => {
  it('the schedule block was a silent no-op: no scheduler, no http extension', async () => {
    const found = await db.admin<{ cron: string | null; http: string | null }>(
      `select to_regnamespace('cron')::text as cron, to_regproc('extensions.http_get')::text as http`);
    expect(found[0]).toEqual({ cron: null, http: null });
  });

  it('returns ok false, logs the failure and does not raise', async () => {
    const before = await logCount();
    const res = await refresh();
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/http extension is not installed/);
    expect(await logCount()).toBe(before + 1);
    expect(await lastLog()).toEqual({ job: 'rates:frankfurter_v2', status: 'failed', error_message: res.error, done: true });
    expect(await rows()).toEqual([]);
  });

  it('lets no API role call the fetch', async () => {
    expect(await sqlstate(db.as(user, 'select private.travel_refresh_rates()'))).toBe('42501');
    expect(await sqlstate(db.as(admin, 'select private.travel_refresh_rates(5000)'))).toBe('42501');
    expect(await sqlstate(db.asAnon('select private.travel_refresh_rates()'))).toBe('42501');
  });
});

describe('fetching through the test hook', () => {
  beforeAll(async () => {
    await db.admin('create table private.travel_http_stub_reply (status integer, content text)');
    await db.admin(`insert into private.travel_http_stub_reply values (200, '[]')`);
    await db.admin('create table private.travel_http_stub_calls (id bigint generated always as identity, url text)');
    await db.admin(`
      create function private.travel_http_get_stub(p_url text) returns table (status integer, content text)
      language plpgsql set search_path = '' as $$
      begin
        insert into private.travel_http_stub_calls (url) values (p_url);
        if exists (select 1 from private.travel_http_stub_reply r where r.status = -1) then
          raise exception 'Operation timed out after 5000 milliseconds';
        end if;
        return query select r.status, r.content from private.travel_http_stub_reply r;
      end;
      $$`);
    await db.admin('revoke all on function private.travel_http_get_stub(text) from public, anon, authenticated');
  }, 120_000);

  it('asks the fixed address for exactly the wanted currencies', async () => {
    await answer(500, 'Internal Server Error');
    await refresh();
    expect(await calls()).toEqual([`${URL_PREFIX}USD,XAA,XTS`]);
  });

  it('a 500 answer returns ok false, logs a failed run and stores nothing', async () => {
    await answer(500, JSON.stringify([rate('XTS', 0.5)]));
    const res = await refresh();
    expect(res).toEqual({ ok: false, error: 'The rates service answered with status 500' });
    expect(await lastLog()).toEqual({ job: 'rates:frankfurter_v2', status: 'failed', error_message: res.error, done: true });
    expect(await rows()).toEqual([]);
  });

  it('a body that is not JSON returns ok false, logs a failed run and stores nothing', async () => {
    await answer(200, '<html>Service unavailable</html>');
    const res = await refresh();
    expect(res).toEqual({ ok: false, error: 'The rates service sent an answer that is not JSON' });
    expect(await lastLog()).toMatchObject({ job: 'rates:frankfurter_v2', status: 'failed', error_message: res.error });
    expect((await lastLog()).error_message).not.toMatch(/html/);
    await answer(200, '');
    expect((await refresh()).ok).toBe(false);
    expect(await rows()).toEqual([]);
  });

  it('a fetch that throws (a timeout) returns ok false and does not raise', async () => {
    await answer(-1, '');
    const res = await refresh('2000');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/could not be fetched: Operation timed out/);
    expect(await lastLog()).toMatchObject({ status: 'failed', error_message: res.error });
  });

  it('JSON of the wrong shape is refused by the validator, which logs it', async () => {
    const before = await logCount();
    await answer(200, { message: 'not found' });
    const res = await refresh();
    expect(res).toMatchObject({ ok: false, error: 'The payload is not a list of rates' });
    expect(await logCount()).toBe(before + 1);
    expect(await lastLog()).toMatchObject({ job: 'rates:frankfurter_v2', status: 'failed' });
  });

  it('a good answer is stored; the first rate of each currency is held back', async () => {
    await answer(200, [rate('USD', 0.0112, dayUtc(-1)), rate('XAA', 2, dayUtc(-1)), rate('XTS', 0.5, dayUtc(-1)),
      rate('XQQ', 9, dayUtc(-1))]);
    const res = await refresh();
    expect(res).toEqual({ ok: true, accepted: 0, quarantined: 3, ignored: 1, rejected: 0, skipped_existing: 0 });
    expect(await rows()).toEqual([
      { quote: 'USD', d: dayUtc(-1), status: 'quarantined', source: 'frankfurter_v2', rate: 0.0112 },
      { quote: 'XAA', d: dayUtc(-1), status: 'quarantined', source: 'frankfurter_v2', rate: 2 },
      { quote: 'XTS', d: dayUtc(-1), status: 'quarantined', source: 'frankfurter_v2', rate: 0.5 },
    ]);
    expect(await lastLog()).toMatchObject({ job: 'rates:frankfurter_v2', status: 'partial', done: true });
  });

  it('yesterday\'s rows do not count as today\'s: the next run fetches again and changes nothing', async () => {
    const before = (await calls()).length;
    const res = await refresh();
    expect(res).toMatchObject({ ok: true, accepted: 0, quarantined: 0, skipped_existing: 3 });
    expect((await calls()).length).toBe(before + 1);
    expect((await rows()).length).toBe(3);
  });

  it('once an admin releases a first rate, the next day\'s fetch is accepted for that currency', async () => {
    const id = (await db.admin<{ id: string }>(`select id::text as id from exchange_rates where quote = 'XTS'`))[0]!.id;
    await db.as(admin, `select admin_release_rate($1::bigint, 'Cross-checked against a second source')`, [id]);

    await answer(200, [rate('USD', 0.0113), rate('XAA', 2.02), rate('XTS', 0.51)]);
    const res = await refresh();
    expect(res).toEqual({ ok: true, accepted: 1, quarantined: 2, ignored: 0, rejected: 0, skipped_existing: 0 });
    const today = (await rows()).filter((r) => r.d === dayUtc(0));
    expect(today).toEqual([
      { quote: 'USD', d: dayUtc(0), status: 'quarantined', source: 'frankfurter_v2', rate: 0.0113 },
      { quote: 'XAA', d: dayUtc(0), status: 'quarantined', source: 'frankfurter_v2', rate: 2.02 },
      { quote: 'XTS', d: dayUtc(0), status: 'accepted', source: 'frankfurter_v2', rate: 0.51 },
    ]);
    const served = (await db.as<{ j: Json }>(user, 'select travel_rates_latest() as j'))[0]!.j;
    expect(served.rates).toEqual([expect.objectContaining({ quote: 'XTS', rate: 0.51, rate_date: dayUtc(0), source: 'frankfurter_v2' })]);
  });

  it('skips, without fetching, when today\'s rates are stored for every wanted currency', async () => {
    const before = (await calls()).length;
    const res = await refresh();
    expect(res).toEqual({ ok: true, skipped: true });
    expect((await calls()).length).toBe(before);
    expect(await lastLog()).toEqual({ job: 'rates:frankfurter_v2', status: 'skipped', error_message: null, done: true });
    expect((await rows()).length).toBe(6);
  });

  it('a row from another feed does not count, and a newly wanted currency ends the skip', async () => {
    await db.admin(`insert into exchange_rates (quote, rate, rate_date, source) values ('XAB', 7, $1::date, 'fixture')`, [dayUtc(0)]);
    await db.admin(`update travel_destinations set active = true where slug = 'mockburg'`);
    await answer(200, [rate('USD', 0.0113), rate('XAA', 2.02), rate('XTS', 0.51), rate('XAB', 7.1)]);
    const res = await refresh();
    expect(res).toEqual({ ok: true, accepted: 1, quarantined: 0, ignored: 0, rejected: 0, skipped_existing: 3 });
    const all = await calls();
    expect(all[all.length - 1]).toBe(`${URL_PREFIX}USD,XAA,XAB,XTS`);
    // Every address ever asked for is the fixed one plus capital-letter codes; INR and unused currencies never appear.
    for (const url of all) {
      expect(url.startsWith(URL_PREFIX)).toBe(true);
      expect(url.slice(URL_PREFIX.length)).toMatch(/^[A-Z]{3}(,[A-Z]{3})*$/);
      expect(url.slice(URL_PREFIX.length).split(',')).not.toContain('INR');
      expect(url.slice(URL_PREFIX.length).split(',')).not.toContain('XAC');
    }
    expect((await refresh()).skipped).toBe(true);
  });
});

describe('admin "Refresh now"', () => {
  it('refuses anyone who is not an app administrator', async () => {
    const before = await logCount();
    expect(await sqlstate(db.as(user, 'select admin_refresh_rates()'))).toBe('42501');
    expect(await sqlstate(db.asAnon('select admin_refresh_rates()'))).toBe('42501');
    expect(await logCount()).toBe(before);
  });

  it('is held back for an hour after a fetch that stored rates', async () => {
    expect(await sqlstate(db.as(admin, 'select admin_refresh_rates()'))).toBe('22023');
    await expect(db.as(admin, 'select admin_refresh_rates()')).rejects.toThrow(/less than an hour ago/);
  });

  it('a skipped or failed run does not start the hour', async () => {
    await ageLogs();
    expect(await adminRefresh()).toEqual({ ok: true, skipped: true });
    expect(await adminRefresh()).toEqual({ ok: true, skipped: true });
    await db.admin('delete from exchange_rates where rate_date = $1::date', [dayUtc(0)]);
    await answer(503, 'busy');
    expect(await adminRefresh()).toEqual({ ok: false, error: 'The rates service answered with status 503' });
    expect((await lastLog()).status).toBe('failed');
  });

  it('works for an admin, records who asked, then refuses a second call within the hour', async () => {
    await answer(200, [rate('USD', 0.0113), rate('XAA', 2.02), rate('XTS', 0.51), rate('XAB', 7.1)]);
    const res = await adminRefresh();
    expect(res).toEqual({ ok: true, accepted: 1, quarantined: 3, ignored: 0, rejected: 0, skipped_existing: 0 });
    const log = (await db.admin<Json>('select job, status, actor from travel_refresh_logs order by id desc limit 1'))[0]!;
    expect(log).toEqual({ job: 'rates:frankfurter_v2', status: 'partial', actor: admin });

    const before = (await calls()).length;
    expect(await sqlstate(db.as(admin, 'select admin_refresh_rates()'))).toBe('22023');
    expect((await calls()).length).toBe(before);
    // The scheduled job itself is not held back by the hour: it simply skips.
    expect(await refresh()).toEqual({ ok: true, skipped: true });
  });
});
