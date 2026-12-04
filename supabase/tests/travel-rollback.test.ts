/// <reference types="node" />
// The reverse script (supabase/rollback/travel_rollback.sql), rehearsed on a
// database that has every migration applied and a trip made from an estimate.
//
// Every place, source and amount here is made up for the test: destination
// "Testville" in country "ZZ". None of the numbers is a real price.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, sqlstate, type TestDb } from './harness';

const ROLLBACK = readFileSync(join(__dirname, '..', 'rollback', 'travel_rollback.sql'), 'utf8');
const PLANNER_MIGRATION = readFileSync(join(__dirname, '..', 'migrations', '20261126001100_trip_planner.sql'), 'utf8');

let db: TestDb;
let asha: string, group: string, tripId: string, benchmark: string;
const one = async <T,>(p: Promise<T[]>) => (await p)[0]!;
const lines = () => db.admin<{ id: string; label: string; source: string; provenance: string | null; unit: number; est: number }>(
  `select id, label, source, provenance, unit_price_minor::int as unit, estimated_minor::int as est
   from trip_budget_items where trip_id = $1 order by label`, [tripId]);
const sourceRule = async () => (await one(db.admin<{ def: string }>(
  `select pg_get_constraintdef(oid) as def from pg_constraint
   where conrelid = 'public.trip_budget_items'::regclass and conname = 'trip_budget_items_source_check'`))).def;
const tableExists = async (name: string) => (await one(db.admin<{ t: string | null }>(`select to_regclass($1)::text as t`, [name]))).t !== null;
const count = async (table: string) => Number((await one(db.admin<{ n: string }>(`select count(*) as n from ${table}`))).n);
/** The text of save_budget_item in a SQL file, from its first line to the closing "$$;". */
const functionText = (sql: string) => {
  const text = sql.replace(/\r\n/g, '\n');
  const start = text.indexOf('create or replace function public.save_budget_item(p jsonb)');
  return text.slice(start, text.indexOf('\n$$;', start));
};

beforeAll(async () => {
  db = await createTestDb();
  asha = await db.createUser('Asha');
  group = (await one(db.as<{ g: string }>(asha, `select create_group('Test travellers') as g`))).g;

  await db.admin(`insert into currencies (code, name, minor_exponent) values ('INR', 'Indian Rupee', 2), ('XTS', 'Test currency', 2)
    on conflict (code) do nothing`);
  await db.admin(`insert into travel_countries (code, name, currency_code) values ('ZZ', 'Testland', 'XTS')`);
  const city = (await one(db.admin<{ id: string }>(`insert into travel_cities (country_code, name) values ('ZZ', 'Testville') returning id`))).id;
  const dest = (await one(db.admin<{ id: string }>(
    `insert into travel_destinations (slug, city_id, name) values ('testville', $1, 'Testville') returning id`, [city]))).id;
  const source = (await one(db.admin<{ id: string }>(
    `insert into travel_data_sources (slug, name, source_type, commercial_use_allowed, reuse_basis)
     values ('test-authority', 'Testville Test Authority', 'official', true, 'facts_with_citation') returning id`))).id;
  benchmark = (await one(db.admin<{ id: string }>(
    `insert into travel_cost_benchmarks (destination_id, source_id, category, subcategory, unit_type, amount_typical_minor, currency_code)
     values ($1, $2, 'food', 'mid_range', 'per_person_per_day', 123400, 'INR') returning id`, [dest, source]))).id;

  // A saved estimate becomes a trip with one line from the cost data and one the traveller typed.
  const estimate = (await one(db.as<{ id: string }>(asha, 'select save_travel_estimate($1::jsonb) as id', [JSON.stringify({
    destination_id: dest, name: 'Testville week', inputs: { adults: 2, days: 5 }, result: { lines: [] }, chosen_style: 'comfort',
  })]))).id;
  const r = (await one(db.as<{ r: { trip_id: string } }>(asha, 'select create_trip_from_estimate($1::jsonb) as r', [JSON.stringify({
    estimate_id: estimate, trip_id: randomUUID(), group_id: group, trip: { name: 'Testville trip', buffer_pct: 10 },
    lines: [
      { id: randomUUID(), section: 'food', label: 'A from the cost data', unit_price_minor: 123400, benchmark_id: benchmark, people: 2, days: 5 },
      { id: randomUUID(), section: 'stay', label: 'B typed by me', unit_price_minor: 400000, days: 4 },
    ],
  })]))).r;
  tripId = r.trip_id;
}, 120_000);

describe('the travel reverse script', () => {
  it('before it runs: the trip has an estimator line and the rule allows its label', async () => {
    expect((await lines()).map((l) => [l.label, l.source])).toEqual([['A from the cost data', 'cost_database'], ['B typed by me', 'user']]);
    expect(await sourceRule()).toContain(`'cost_database'`);
  });

  it('holds the earlier save_budget_item word for word', () => {
    const earlier = functionText(PLANNER_MIGRATION);
    expect(earlier.length).toBeGreaterThan(1000);
    expect(functionText(ROLLBACK)).toBe(earlier);
  });

  it('runs, and leaves no line labelled cost_database; prices, notes and provenance are untouched', async () => {
    const before = await lines();
    await db.pg.exec(ROLLBACK);
    const after = await lines();
    expect(await count(`trip_budget_items where source = 'cost_database'`)).toBe(0);
    expect(after.map((l) => [l.label, l.source])).toEqual([['A from the cost data', 'user'], ['B typed by me', 'user']]);
    expect(after.map(({ source: _s, ...rest }) => rest)).toEqual(before.map(({ source: _s, ...rest }) => rest));
  });

  it('the earlier rule is back: three labels, and cost_database is refused by the table', async () => {
    const def = await sourceRule();
    for (const v of ['user', 'personal_history', 'group_history']) expect(def).toContain(`'${v}'`);
    expect(def).not.toContain('cost_database');
    expect(await sqlstate(db.admin(
      `insert into trip_budget_items (trip_id, group_id, section, label, unit_price_minor, estimated_minor, source)
       values ($1, $2, 'misc', 'Rule check', 100, 100, 'cost_database')`, [tripId, group]))).toBe('23514');
  });

  it('save_budget_item still works for a normal line: add, edit, and the other labels', async () => {
    const save = (p: Record<string, unknown>) => one(db.as<{ id: string }>(asha, 'select save_budget_item($1::jsonb) as id',
      [JSON.stringify({ trip_id: tripId, section: 'food', label: 'C added after', unit_price_minor: 50000, ...p })]));
    const id = (await save({ people: 2, days: 3 })).id;
    const row = async () => (await lines()).find((l) => l.id === id)!;
    expect(await row()).toMatchObject({ source: 'user', unit: 50000, est: 300000 });
    await save({ id, unit_price_minor: 60000, people: 2, days: 3, source: 'personal_history' });
    expect(await row()).toMatchObject({ source: 'personal_history', unit: 60000, est: 360000 });
    // The former estimator line can be edited like any other.
    const a = (await lines()).find((l) => l.label === 'A from the cost data')!;
    await save({ id: a.id, label: 'A from the cost data', unit_price_minor: 130000, people: 2, days: 5, source: 'user' });
    expect((await lines()).find((l) => l.id === a.id)).toMatchObject({ source: 'user', unit: 130000, est: 1300000 });
    // What the earlier function did with a label the table refuses: a plain "not valid" error.
    expect(await sqlstate(save({ label: 'D forged', source: 'cost_database' }))).toBe('22023');
  });

  it('drops nothing: the travel tables, the saved estimate and the cost figure are still there', async () => {
    for (const t of ['public.travel_destinations', 'public.travel_cost_benchmarks', 'public.travel_visa_info', 'public.travel_estimates',
      'public.exchange_rates', 'public.travel_data_sources', 'private.app_admins']) expect(await tableExists(t), t).toBe(true);
    expect(await count('travel_estimates')).toBe(1);
    expect(await count('travel_cost_benchmarks')).toBe(1);
    const cols = await db.admin<{ column_name: string }>(
      `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'trip_budget_items' and column_name = 'provenance'`);
    expect(cols.length).toBe(1);
  });

  it('is safe to run twice', async () => {
    await db.pg.exec(ROLLBACK);
    expect(await sourceRule()).not.toContain('cost_database');
    expect((await lines()).length).toBe(3);
  });

  it('removes both scheduled jobs when the scheduler is there, leaves other jobs alone, and does not fail when they are gone', async () => {
    // A stand-in for the scheduler, strict like the real one: removing a job that does not exist is an error.
    await db.pg.exec(`
      create schema cron;
      create table cron.job (jobid serial primary key, jobname text unique);
      create function cron.unschedule(job_name text) returns boolean language plpgsql as $f$
      begin
        delete from cron.job where jobname = job_name;
        if not found then raise exception 'could not find valid entry for job %', job_name; end if;
        return true;
      end $f$;
      insert into cron.job (jobname) values ('splitpro-travel-rates'), ('splitpro-cron-log-trim'), ('somebody-elses-job');`);
    await db.pg.exec(ROLLBACK);
    expect((await db.admin<{ jobname: string }>('select jobname from cron.job')).map((j) => j.jobname)).toEqual(['somebody-elses-job']);
    await db.pg.exec(ROLLBACK);   // nothing left to remove
    await db.admin(`delete from cron.job where jobname = 'somebody-elses-job'`);
    await db.admin(`insert into cron.job (jobname) values ('splitpro-travel-rates')`);
    await db.pg.exec(ROLLBACK);   // only one of the two exists
    expect(await count('cron.job')).toBe(0);
  });
});
