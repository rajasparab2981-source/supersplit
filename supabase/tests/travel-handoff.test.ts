/// <reference types="node" />
// Saved travel estimates, the hand-off from an estimate to a trip, the
// 'cost_database' label on budget lines, and the (switched off) contributions.
//
// Every place, source and amount here is made up for the test: destination
// "Testville" in country "ZZ", the ISO test currency XTS and the ISO
// "no currency" code XXX. None of the numbers is a real price or a real rate.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, sqlstate, type TestDb } from './harness';

let db: TestDb;
let asha: string, bilal: string, mallory: string, farid: string;
let ashaGroup: string, bilalGroup: string;
let dest: string, otherDest: string, source: string;
let bInr: string, bCeiling: string, bXts: string, bXxx: string, bFrom: string;
let bOtherPlace: string, bReview: string, bRetired: string, bExpired: string;
let rateXts: string, rateXtsQuarantined: string, rateXxx: string, rateXts30: string, rateXts31: string, rateXtsTomorrow: string;
let vOk: string, vRupees: string, vStale: string, vUnverified: string, vExpired: string, vElsewhere: string, vNoFee: string;
/** The date of the fixture exchange rates (two days ago), and this month as the provenance prints it. */
let rateDay: string, monthNow: string;

const one = async <T,>(p: Promise<T[]>) => (await p)[0]!;

/** The Planner's own arithmetic (src/lib/tripPlan.ts): estimate() and the buffer in planSummary(). */
const estimate = (unit: number, quantity = 1, people = 1, days = 1) => Math.round(unit * quantity * people * days);
const withBuffer = (planned: number, bufferPct: number) => planned + Math.round((planned * bufferPct) / 100);

const saveEstimate = (user: string, extra: Record<string, unknown> = {}) =>
  db.as<{ id: string }>(user, 'select save_travel_estimate($1::jsonb) as id', [JSON.stringify({
    destination_id: dest, name: 'Testville week', inputs: { adults: 2, days: 5 }, result: { lines: [] }, chosen_style: 'comfort', ...extra,
  })]);
const newEstimate = async (user: string) => (await one(saveEstimate(user))).id;

interface Line { id?: string; section?: string; label?: string; unit_price_minor?: unknown; [k: string]: unknown }
const line = (extra: Line = {}): Line => ({ id: randomUUID(), section: 'food', label: 'Meals', unit_price_minor: 50000, ...extra });
interface HandoffResult { trip_id: string; group_id: string; budget_minor: number | null; lines: number }
const handoff = async (user: string, payload: Record<string, unknown>) =>
  (await one(db.as<{ r: HandoffResult }>(user, 'select create_trip_from_estimate($1::jsonb) as r', [JSON.stringify(payload)]))).r;
/** An estimate of Asha's that has not become a trip yet (a refused hand-off leaves it free to use again). */
const freeEstimate = async () =>
  (await db.as<{ id: string }>(asha, 'select id from travel_estimates where trip_id is null order by created_at limit 1'))[0]?.id ?? newEstimate(asha);
/** A complete, valid request for Asha's own group; pieces are overridden per test. */
const request = async (extra: Record<string, unknown> = {}) => ({
  estimate_id: await freeEstimate(), trip_id: randomUUID(), group_id: ashaGroup,
  trip: { name: 'Testville trip', buffer_pct: 10 }, lines: [line()], ...extra,
});
const savedLines = (tripId: string) => db.admin<{ id: string; label: string; source: string; status: string; notes: string | null;
  provenance: string | null; unit: number; est: number }>(
  `select id, label, source, status, notes, provenance, unit_price_minor::int as unit, estimated_minor::int as est
   from trip_budget_items where trip_id = $1 order by label`, [tripId]);
/** Remove the estimates behind these trips: a user may keep 30, and the trips do not need them. */
const tidy = (...tripIds: string[]) => db.admin('delete from travel_estimates where trip_id = any($1::uuid[])', [tripIds]);
const count = async (table: string) => Number((await one(db.admin<{ n: string }>(`select count(*) as n from ${table}`))).n);

beforeAll(async () => {
  db = await createTestDb();

  asha = await db.createUser('Asha');
  bilal = await db.createUser('Bilal');
  mallory = await db.createUser('Mallory');
  farid = await db.createUser('Farid');
  ashaGroup = (await one(db.as<{ g: string }>(asha, `select create_group('Test travellers') as g`))).g;
  bilalGroup = (await one(db.as<{ g: string }>(bilal, `select create_group('Bilal only') as g`))).g;

  // Reference fixtures, inserted as the database owner. All fictional.
  await db.admin(`insert into currencies (code, name, minor_exponent) values
    ('INR', 'Indian Rupee', 2), ('XTS', 'Test currency', 2), ('XXX', 'Test currency without decimals', 0)
    on conflict (code) do nothing`);
  await db.admin(`insert into travel_countries (code, name, currency_code) values ('ZZ', 'Testland', 'XTS')`);
  const city = (await one(db.admin<{ id: string }>(`insert into travel_cities (country_code, name) values ('ZZ', 'Testville') returning id`))).id;
  dest = (await one(db.admin<{ id: string }>(
    `insert into travel_destinations (slug, city_id, name) values ('testville', $1, 'Testville') returning id`, [city]))).id;
  source = (await one(db.admin<{ id: string }>(
    `insert into travel_data_sources (slug, name, source_type, commercial_use_allowed, reuse_basis)
     values ('test-authority', 'Testville Test Authority', 'official', true, 'facts_with_citation') returning id`))).id;

  const benchmark = async (cols: string, vals: string) => (await one(db.admin<{ id: string }>(
    `insert into travel_cost_benchmarks (destination_id, source_id, ${cols}) values ($1, $2, ${vals}) returning id`, [dest, source]))).id;
  bInr = await benchmark('category, subcategory, unit_type, amount_typical_minor, currency_code',
    `'food', 'mid_range', 'per_person_per_day', 123400, 'INR'`);
  bCeiling = await benchmark('category, subcategory, unit_type, amount_high_minor, currency_code, basis',
    `'accommodation', 'upper_reference', 'per_room_per_night', 500000, 'INR', 'ceiling'`);
  bXts = await benchmark('category, subcategory, label, unit_type, amount_typical_minor, currency_code, verification_status, last_verified_at, observed_on',
    `'activities', 'test_tower', 'Test Tower', 'per_activity', 85000, 'XTS', 'verified', '2026-11-20T10:00:00Z', '2026-11-20'`);
  bXxx = await benchmark('category, subcategory, unit_type, amount_typical_minor, currency_code',
    `'local_transport', 'metro', 'per_ride', 700, 'XXX'`);
  bFrom = await benchmark('category, subcategory, unit_type, amount_typical_minor, currency_code, basis',
    `'connectivity', 'test_sim', 'per_person', 111100, 'INR', 'from_price'`);

  // Figures that may NOT be cited: another place's, one held for review, a retired one, an expired one.
  otherDest = (await one(db.admin<{ id: string }>(
    `insert into travel_destinations (slug, city_id, name) values ('otherville', $1, 'Otherville') returning id`, [city]))).id;
  bOtherPlace = (await one(db.admin<{ id: string }>(
    `insert into travel_cost_benchmarks (destination_id, source_id, category, subcategory, unit_type, amount_typical_minor, currency_code)
     values ($1, $2, 'food', 'mid_range', 'per_person_per_day', 123400, 'INR') returning id`, [otherDest, source]))).id;
  bReview = await benchmark('category, subcategory, unit_type, amount_typical_minor, currency_code, verification_status',
    `'food', 'street_food', 'per_person_per_day', 123400, 'INR', 'needs_review'`);
  bRetired = await benchmark('category, subcategory, unit_type, amount_typical_minor, currency_code, verification_status, retired_at',
    `'food', 'premium_dining', 'per_person_per_day', 123400, 'INR', 'retired', now()`);
  bExpired = await benchmark('category, subcategory, unit_type, amount_typical_minor, currency_code, valid_until',
    `'food', 'local_restaurants', 'per_person_per_day', 123400, 'INR', current_date - 1`);

  // Rates are dated relative to today, because a rate may be cited for 30 days only.
  const day = async (offset: number) => (await one(db.admin<{ d: string }>(`select ((now() at time zone 'utc')::date + $1::int)::text as d`, [offset]))).d;
  rateDay = await day(-2);
  monthNow = (await one(db.admin<{ m: string }>(`select to_char(current_date, 'Mon YYYY') as m`))).m;
  const rate = async (quote: string, value: string, date: string, status: string) => (await one(db.admin<{ id: string }>(
    `insert into exchange_rates (quote, rate, rate_date, source, status) values ($1, $2::numeric, $3::date, 'test_feed', $4) returning id::text as id`,
    [quote, value, date, status]))).id;
  rateXts = await rate('XTS', '0.3817', rateDay, 'accepted');                 // does not divide evenly
  rateXtsQuarantined = await rate('XTS', '0.3817', await day(-3), 'quarantined');
  rateXxx = await rate('XXX', '1.7', rateDay, 'accepted');
  rateXts30 = await rate('XTS', '0.3817', await day(-30), 'accepted');        // the oldest rate that may still be cited
  rateXts31 = await rate('XTS', '0.3817', await day(-31), 'accepted');        // one day too old
  rateXtsTomorrow = await rate('XTS', '0.3817', await day(1), 'accepted');    // not served yet

  // Visa rows for Testland (and one for another country). Fees are artificial.
  await db.admin(`insert into travel_countries (code, name, currency_code) values ('ZY', 'Otherland', 'XTS')`);
  const visa = async (type: string, cols: string, vals: string, country = 'ZZ') => (await one(db.admin<{ id: string }>(
    `insert into travel_visa_info (destination_country, passport_country, entry_mode, visa_type, source_id, ${cols})
     values ($1, 'IN', 'e_visa', $2, $3, ${vals}) returning id`, [country, type, source]))).id;
  const verified = `'verified', now() - interval '5 days'`;
  vOk = await visa('ok', 'fee_minor, processing_fee_minor, fee_currency, verification_status, last_verified_at', `2000, 500, 'XTS', ${verified}`);
  vRupees = await visa('rupees', 'fee_minor, other_mandatory_fee_minor, fee_currency, verification_status, last_verified_at', `150000, 2500, 'INR', ${verified}`);
  vStale = await visa('stale', 'fee_minor, fee_currency, verification_status, last_verified_at', `150000, 'INR', 'verified', now() - interval '61 days'`);
  vUnverified = await visa('unverified', 'fee_minor, fee_currency', `150000, 'INR'`);
  vExpired = await visa('expired', 'fee_minor, fee_currency, verification_status, last_verified_at, valid_until', `150000, 'INR', ${verified}, current_date - 1`);
  vElsewhere = await visa('elsewhere', 'fee_minor, fee_currency, verification_status, last_verified_at', `150000, 'INR', ${verified}`, 'ZY');
  vNoFee = await visa('no fee stated', 'verification_status, last_verified_at', verified);
}, 120_000);

describe('the cost-database label on budget lines', () => {
  it('the source rule on budget lines now allows cost_database, under its original name', async () => {
    const c = await db.admin<{ conname: string; def: string }>(
      `select conname, pg_get_constraintdef(oid) as def from pg_constraint
       where conrelid = 'public.trip_budget_items'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%source%'`);
    expect(c.length).toBe(1);
    expect(c[0]!.conname).toBe('trip_budget_items_source_check');
    for (const v of ['user', 'personal_history', 'group_history', 'cost_database']) expect(c[0]!.def).toContain(`'${v}'`);

    const trip = (await one(db.as<{ t: string }>(asha, `select create_trip($1, 'Rule check') as t`, [ashaGroup]))).t;
    const insert = (src: string) => db.admin(
      `insert into trip_budget_items (trip_id, group_id, section, label, unit_price_minor, estimated_minor, source)
       values ($1, $2, 'misc', 'Rule check', 100, 100, $3)`, [trip, ashaGroup, src]);
    await insert('cost_database');
    expect(await sqlstate(insert('made_up'))).toBe('23514');
  });

  it('a caller who sends cost_database on a new line gets an ordinary line', async () => {
    const trip = (await one(db.as<{ t: string }>(asha, `select create_trip($1, 'Forgery') as t`, [ashaGroup]))).t;
    const id = (await one(db.as<{ id: string }>(asha, 'select save_budget_item($1::jsonb) as id',
      [JSON.stringify({ trip_id: trip, section: 'food', label: 'Typed by me', unit_price_minor: 123400, source: 'cost_database' })]))).id;
    expect((await one(db.admin<{ source: string }>('select source from trip_budget_items where id = $1', [id]))).source).toBe('user');
    // The other labels still work exactly as before.
    const id2 = (await one(db.as<{ id: string }>(asha, 'select save_budget_item($1::jsonb) as id',
      [JSON.stringify({ trip_id: trip, section: 'food', label: 'From my history', unit_price_minor: 100, source: 'personal_history' })]))).id;
    expect((await one(db.admin<{ source: string }>('select source from trip_budget_items where id = $1', [id2]))).source).toBe('personal_history');
  });

  it('an estimator line keeps its label when re-saved at the same price and loses it when the price changes', async () => {
    const req = await request({ lines: [line({ label: 'Meals', unit_price_minor: 123400, benchmark_id: bInr, people: 2, days: 5 })] });
    const r = await handoff(asha, req);
    const [saved] = await savedLines(r.trip_id);
    expect(saved!.source).toBe('cost_database');
    const resave = (extra: Record<string, unknown>) => db.as(asha, 'select save_budget_item($1::jsonb)', [JSON.stringify({
      id: saved!.id, trip_id: r.trip_id, section: 'food', label: 'Meals', unit_price_minor: 123400, people: 2, days: 5, ...extra })]);
    const sourceNow = async () => (await savedLines(r.trip_id))[0]!.source;

    const provenanceNow = async () => (await savedLines(r.trip_id))[0]!.provenance;
    const written = `Testville Test Authority; unverified; as of ${monthNow}; 1234.00 INR`;
    expect(await provenanceNow()).toBe(written);

    await resave({ source: 'cost_database', people: 3, booking_status: 'booked' });   // what the live app sends on an edit
    expect(await sourceNow()).toBe('cost_database');
    expect(await provenanceNow()).toBe(written);
    await resave({});                                                                  // label not sent at all
    expect(await sourceNow()).toBe('cost_database');
    await resave({ provenance: 'FORGED', notes: 'My own note' });                      // a caller can never set the provenance
    expect(await provenanceNow()).toBe(written);
    expect((await savedLines(r.trip_id))[0]!.notes).toBe('My own note');               // the notes field is the user's
    await resave({ source: 'cost_database', unit_price_minor: 123500 });               // price typed over
    expect(await sourceNow()).toBe('user');
    expect(await provenanceNow()).toBeNull();                                          // cleared the moment the price changes
    await resave({ source: 'cost_database', unit_price_minor: 123400, provenance: written });   // typing the old price back restores nothing
    expect(await sourceNow()).toBe('user');
    expect(await provenanceNow()).toBeNull();
  });

  it('whatever label is sent, an estimator line whose price changes becomes the user\'s own figure', async () => {
    const r = await handoff(asha, await request({ lines: [line({ unit_price_minor: 123400, benchmark_id: bInr })] }));
    const [saved] = await savedLines(r.trip_id);
    expect(saved).toMatchObject({ source: 'cost_database' });
    await db.as(asha, 'select save_budget_item($1::jsonb)', [JSON.stringify({
      id: saved!.id, trip_id: r.trip_id, section: 'food', label: 'Meals', unit_price_minor: 99900, source: 'personal_history' })]);
    expect((await savedLines(r.trip_id))[0]).toMatchObject({ source: 'user', provenance: null, unit: 99900 });
    await tidy(r.trip_id);
  });

  it('renaming or moving an estimator line also makes it your own figure, at the same price', async () => {
    for (const change of [{ label: 'Flights per person' }, { section: 'transport' }]) {
      const r = await handoff(asha, await request({ lines: [line({ label: 'Meals', unit_price_minor: 123400, benchmark_id: bInr })] }));
      const [saved] = await savedLines(r.trip_id);
      expect(saved).toMatchObject({ source: 'cost_database' });
      await db.as(asha, 'select save_budget_item($1::jsonb)', [JSON.stringify({
        id: saved!.id, trip_id: r.trip_id, section: 'food', label: 'Meals', unit_price_minor: 123400, source: 'cost_database', ...change })]);
      expect((await savedLines(r.trip_id))[0], JSON.stringify(change)).toMatchObject({ source: 'user', provenance: null });
      await tidy(r.trip_id);
    }
  });

  it('a new line made with save_budget_item never has a provenance', async () => {
    const trip = (await one(db.as<{ t: string }>(asha, `select create_trip($1, 'No provenance') as t`, [ashaGroup]))).t;
    const id = (await one(db.as<{ id: string }>(asha, 'select save_budget_item($1::jsonb) as id',
      [JSON.stringify({ trip_id: trip, section: 'food', label: 'Typed by me', unit_price_minor: 123400, provenance: 'FORGED', source: 'cost_database' })]))).id;
    expect(await one(db.admin<{ source: string; provenance: string | null }>('select source, provenance from trip_budget_items where id = $1', [id])))
      .toEqual({ source: 'user', provenance: null });
    // No direct write either: the column is read-only for every API role.
    expect(await sqlstate(db.as(asha, `update trip_budget_items set provenance = 'FORGED' where id = $1`, [id]))).toBe('42501');
    // The column holds at most 300 characters.
    expect(await sqlstate(db.admin(`update trip_budget_items set provenance = repeat('x', 301) where id = $1`, [id]))).toBe('23514');
  });

  it('a caller can always downgrade an estimator line to their own figure', async () => {
    const r = await handoff(asha, await request({ lines: [line({ unit_price_minor: 123400, benchmark_id: bInr })] }));
    const [saved] = await savedLines(r.trip_id);
    await db.as(asha, 'select save_budget_item($1::jsonb)', [JSON.stringify({
      id: saved!.id, trip_id: r.trip_id, section: 'food', label: 'Meals', unit_price_minor: 123400, source: 'user' })]);
    expect((await savedLines(r.trip_id))[0]!.source).toBe('user');
    // The price did not change, so the server-written provenance is left as it was.
    expect((await savedLines(r.trip_id))[0]!.provenance).toBe(saved!.provenance);
  });
});

describe('saved estimates', () => {
  it('saving returns an id; saving again with that id updates the same estimate', async () => {
    const id = randomUUID();
    expect((await one(saveEstimate(asha, { id }))).id).toBe(id);
    await saveEstimate(asha, { id, name: '  Renamed  ', total_inr_minor: 4242, data_version: 3 });
    const rows = await db.as<{ name: string; total: number; v: number; style: string }>(asha,
      'select name, total_inr_minor::int as total, data_version as v, chosen_style as style from travel_estimates where id = $1', [id]);
    expect(rows).toEqual([{ name: 'Renamed', total: 4242, v: 3, style: 'comfort' }]);
    await db.as(asha, 'select delete_travel_estimate($1)', [id]);
  });

  it('once an estimate has become a trip, saving it again no longer changes its total: the trip owns the figure', async () => {
    const id = randomUUID();
    await saveEstimate(asha, { id, total_inr_minor: 111 });
    await saveEstimate(asha, { id, total_inr_minor: 222 });                 // before the hand-off the total follows the save
    const total = async () => (await one(db.as<{ total: number | null; name: string }>(asha,
      'select total_inr_minor::int as total, name from travel_estimates where id = $1', [id])));
    expect((await total()).total).toBe(222);
    const r = await handoff(asha, { estimate_id: id, trip_id: randomUUID(), group_id: ashaGroup,
      trip: { name: 'Owns the figure', buffer_pct: 10 }, lines: [line({ unit_price_minor: 50000 })] });
    expect((await total()).total).toBe(r.budget_minor);
    await saveEstimate(asha, { id, name: 'Renamed after the hand-off', total_inr_minor: 999 });
    expect(await total()).toEqual({ total: r.budget_minor, name: 'Renamed after the hand-off' });
    await saveEstimate(asha, { id, name: 'Total left out' });               // sending no total does not blank it either
    expect((await total()).total).toBe(r.budget_minor);
    await tidy(r.trip_id);
  });

  it('a user cannot read, overwrite or delete another user\'s estimate; signed-out visitors get nothing', async () => {
    const id = await newEstimate(asha);
    expect(await db.as(bilal, 'select id from travel_estimates')).toEqual([]);
    expect(await sqlstate(saveEstimate(bilal, { id, name: 'Mine now' }))).toBe('P0002');
    expect(await sqlstate(db.as(bilal, 'select delete_travel_estimate($1)', [id]))).toBe('P0002');
    expect((await db.as(asha, 'select name from travel_estimates where id = $1', [id]))).toEqual([{ name: 'Testville week' }]);
    expect(await sqlstate(db.asAnon('select * from travel_estimates'))).toBe('42501');
    expect(await sqlstate(db.asAnon('select save_travel_estimate($1::jsonb)', ['{}']))).toBe('42501');
    expect(await sqlstate(db.asAnon('select delete_travel_estimate($1)', [id]))).toBe('42501');
    expect(await sqlstate(db.as(asha, `update travel_estimates set name = 'direct'`))).toBe('42501');   // no direct writes
    await db.as(asha, 'select delete_travel_estimate($1)', [id]);
  });

  it('inputs are rebuilt from the fixed list: known fields are kept, anything else is dropped', async () => {
    const activity = randomUUID();
    const inputs = {
      origin: '  Test City  ', destination_id: dest, start_date: '2027-01-10', end_date: '2027-01-14', month: '2027-01', days: 5,
      adults: 2, children: 1, passport_choice: 'IN', passport_travellers: 3, travel_style: 'comfort',
      accommodation_level: 'standard_hotel', room_sharing: 'own_room', rooms: 2, food_level: 'mid_range',
      transport_mode: 'metro', activity_ids: [activity], activity_allowance_minor: 1000, getting_there_mode: 'flight',
      getting_there_minor: 2000, getting_there_per: 'person', shopping_minor: 3000, insurance_minor: 0,
      connectivity_minor: 4000, tips_minor: 5000, contingency_pct: 10,
    };
    const id = (await one(saveEstimate(asha, { inputs: { ...inputs, is_admin: true, notes: '<script>', nested: { a: [1, 2, 3] } } }))).id;
    const stored = (await one(db.as<{ inputs: Record<string, unknown> }>(asha, 'select inputs from travel_estimates where id = $1', [id]))).inputs;
    expect(stored).toEqual({ ...inputs, origin: 'Test City' });
    await db.as(asha, 'select delete_travel_estimate($1)', [id]);
  });

  it('own figures, levels per style, edited assumptions and edited lines are kept, so an estimate reopens as it was left', async () => {
    const inputs = {
      adults: 2, own_nightly_rate_minor: 450000, own_daily_food_minor: 120000,
      levels: { budget: { accommodation: 'hostel_dorm_bed' }, luxury: { food: 'premium_dining', local_transport: 'taxi' } },
      assumptions: { rides_per_person_per_day: 3, people_per_vehicle: 6 },
      overrides: {
        comfort: {
          accommodation: { unit_minor: 500000, unit_type: 'per_room_per_night', quantity: 2, people: 1, days: 4, all_styles: true },
          'activity:test_tower:child': { fixed_total_minor: 99900 },
          visa: { not_needed: true },
        },
        luxury: { 'entry_levy:test-levy': { quantity: 3 } },
      },
    };
    const id = (await one(saveEstimate(asha, { inputs }))).id;
    const stored = async () => (await one(db.as<{ inputs: Record<string, unknown> }>(asha, 'select inputs from travel_estimates where id = $1', [id]))).inputs;
    expect(await stored()).toEqual(inputs);

    // Unknown keys are dropped at every level; empty parts are not stored at all.
    await saveEstimate(asha, { id, inputs: {
      adults: 2,
      levels: { budget: { accommodation: 'budget_hotel', shopping: 'lots' }, premium: { food: 'mid_range' }, comfort: {} },
      assumptions: { room_occupancy: 3, is_admin: 1 },
      overrides: { budget: { food: { unit_minor: 1000, source: 'cost_database', provenance: 'made up' }, misc: { note: 'x' } }, other: { food: { unit_minor: 5 } } },
    } });
    expect(await stored()).toEqual({
      adults: 2, levels: { budget: { accommodation: 'budget_hotel' } }, assumptions: { room_occupancy: 3 },
      overrides: { budget: { food: { unit_minor: 1000 } } },
    });
    await saveEstimate(asha, { id, inputs: { adults: 2, levels: {}, assumptions: {}, overrides: { budget: {} } } });
    expect(await stored()).toEqual({ adults: 2 });
    await db.as(asha, 'select delete_travel_estimate($1)', [id]);
  });

  it('the nested parts are checked as strictly as the rest', async () => {
    const bad = (inputs: Record<string, unknown>) => sqlstate(saveEstimate(asha, { inputs }));
    const edit = (o: unknown, key = 'food') => bad({ overrides: { budget: { [key]: o } } });
    expect(await bad({ own_nightly_rate_minor: -1 })).toBe('22023');
    expect(await bad({ own_daily_food_minor: 10.5 })).toBe('22023');
    expect(await bad({ own_nightly_rate_minor: 100000000001 })).toBe('22023');
    expect(await bad({ levels: 'luxury' })).toBe('22023');
    expect(await bad({ levels: { budget: 'budget_hotel' } })).toBe('22023');
    expect(await bad({ levels: { budget: { food: 'Street Food!' } } })).toBe('22023');
    expect(await bad({ levels: { budget: { food: 'x'.repeat(41) } } })).toBe('22023');
    expect(await bad({ assumptions: [2] })).toBe('22023');
    expect(await bad({ assumptions: { rides_per_person_per_day: 0 } })).toBe('22023');
    expect(await bad({ assumptions: { rides_per_person_per_day: 21 } })).toBe('22023');
    expect(await bad({ assumptions: { people_per_vehicle: 2.5 } })).toBe('22023');
    expect(await bad({ assumptions: { room_occupancy: '2' } })).toBe('22023');
    expect(await bad({ overrides: [] })).toBe('22023');
    expect(await bad({ overrides: { budget: [] } })).toBe('22023');
    expect(await edit('free')).toBe('22023');
    expect(await edit({ unit_minor: -1 })).toBe('22023');
    expect(await edit({ unit_minor: 99.5 })).toBe('22023');
    expect(await edit({ unit_minor: '500' })).toBe('22023');
    expect(await edit({ fixed_total_minor: 100000000001 })).toBe('22023');
    expect(await edit({ unit_minor: 500, unit_type: 'per_fortnight' })).toBe('22023');
    expect(await edit({ not_needed: 'yes' })).toBe('22023');
    expect(await edit({ all_styles: 1 })).toBe('22023');
    expect(await edit({ quantity: 0 })).toBe('22023');
    expect(await edit({ quantity: 1.5 })).toBe('22023');
    expect(await edit({ quantity: 100001 })).toBe('22023');
    expect(await edit({ people: 501 })).toBe('22023');
    expect(await edit({ days: 367 })).toBe('22023');
    expect(await edit({ unit_minor: 500 }, 'Food Line')).toBe('22023');          // not a line name
    expect(await edit({ unit_minor: 500 }, 'x'.repeat(101))).toBe('22023');
    const many = Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`activity:line_${i}`, { unit_minor: 100 }]));
    expect(await bad({ overrides: { luxury: many } })).toBe('22023');
    // Sixty are kept.
    delete many['activity:line_60'];
    const id = (await one(saveEstimate(asha, { inputs: { overrides: { luxury: many } } }))).id;
    const kept = (await one(db.as<{ n: number }>(asha,
      `select (select count(*) from jsonb_object_keys(inputs -> 'overrides' -> 'luxury'))::int as n from travel_estimates where id = $1`, [id]))).n;
    expect(kept).toBe(60);
    await db.as(asha, 'select delete_travel_estimate($1)', [id]);
  });

  it('a wrong type or an out-of-range value is refused with a clear error', async () => {
    const bad = (inputs: Record<string, unknown>, extra: Record<string, unknown> = {}) => sqlstate(saveEstimate(asha, { inputs, ...extra }));
    expect(await bad({ days: '5' })).toBe('22023');                       // text is not a number
    expect(await bad({ days: 2.5 })).toBe('22023');
    expect(await bad({ days: 367 })).toBe('22023');
    expect(await bad({ adults: 0 })).toBe('22023');
    expect(await bad({ children: -1 })).toBe('22023');
    expect(await bad({ origin: 42 })).toBe('22023');
    expect(await bad({ origin: 'x'.repeat(81) })).toBe('22023');
    expect(await bad({ start_date: '2027-02-31' })).toBe('22023');
    expect(await bad({ start_date: 'tomorrow' })).toBe('22023');
    expect(await bad({ start_date: '2027-01-10', end_date: '2027-01-09' })).toBe('22023');
    expect(await bad({ month: '2027-13' })).toBe('22023');
    expect(await bad({ passport_choice: 'GB' })).toBe('22023');
    expect(await bad({ getting_there_per: 'household' })).toBe('22023');
    expect(await bad({ travel_style: 'premium' })).toBe('22023');
    expect(await bad({ contingency_pct: 12.5 })).toBe('22023');
    expect(await bad({ contingency_pct: 101 })).toBe('22023');
    expect(await bad({ activity_ids: 'all' })).toBe('22023');
    expect(await bad({ activity_ids: ['not-an-id'] })).toBe('22023');
    expect(await bad({ activity_ids: [null] })).toBe('22023');
    expect(await bad({ activity_ids: Array.from({ length: 51 }, () => randomUUID()) })).toBe('22023');
    expect(await bad({ shopping_minor: 100000000001 })).toBe('22023');
    expect(await bad({ destination_id: 'testville' })).toBe('22023');
    expect(await sqlstate(saveEstimate(asha, { inputs: [1, 2] }))).toBe('22023');
    expect(await sqlstate(saveEstimate(asha, { result: 'text' }))).toBe('22023');
    expect(await sqlstate(saveEstimate(asha, { result: undefined }))).toBe('22023');
    expect(await sqlstate(saveEstimate(asha, { chosen_style: 'standard' }))).toBe('22023');
    expect(await sqlstate(saveEstimate(asha, { total_inr_minor: -1 }))).toBe('22023');
    expect(await sqlstate(saveEstimate(asha, { id: 'abc' }))).toBe('22023');
    expect(await sqlstate(saveEstimate(asha, { destination_id: randomUUID() }))).toBe('22023');   // no such destination
    expect(await sqlstate(saveEstimate(asha, { name: 'n'.repeat(81) }))).toBe('22023');
    expect(await sqlstate(saveEstimate(asha, { result: { blob: 'x'.repeat(70000) } }))).toBe('22023');   // over 64 KB
  });

  it('a user can keep 30 estimates; the 31st is refused but an existing one can still be updated', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) ids.push(await newEstimate(mallory));
    expect(await sqlstate(saveEstimate(mallory))).toBe('22023');
    await saveEstimate(mallory, { id: ids[0], name: 'Still editable' });
    expect((await db.as(mallory, 'select id from travel_estimates')).length).toBe(30);
    // Deleting one makes room again.
    await db.as(mallory, 'select delete_travel_estimate($1)', [ids[1]]);
    await saveEstimate(mallory);
    expect((await db.as(mallory, 'select id from travel_estimates')).length).toBe(30);
  });

  it('deleting really deletes the row, and a second delete finds nothing', async () => {
    const id = await newEstimate(asha);
    await db.as(asha, 'select delete_travel_estimate($1)', [id]);
    expect(await db.admin('select id from travel_estimates where id = $1', [id])).toEqual([]);
    expect(await sqlstate(db.as(asha, 'select delete_travel_estimate($1)', [id]))).toBe('P0002');
  });

  it('deleting the account removes that user\'s estimates', async () => {
    expect((await db.admin('select id from travel_estimates where user_id = $1', [mallory])).length).toBe(30);
    await db.admin('delete from auth.users where id = $1', [mallory]);
    expect(await db.admin('select id from travel_estimates where user_id = $1', [mallory])).toEqual([]);
  });

  it('saving an estimate is Premium: refused once the trial has ended', async () => {
    await saveEstimate(farid, { id: randomUUID() });   // on trial: allowed
    await db.admin(`update entitlements set trial_ends_at = now() - interval '1 day' where user_id = $1`, [farid]);
    expect(await sqlstate(saveEstimate(farid))).toBe('P0003');
    // Deleting your own data never needs Premium.
    const mine = (await one(db.as<{ id: string }>(farid, 'select id from travel_estimates'))).id;
    await db.as(farid, 'select delete_travel_estimate($1)', [mine]);
    await db.admin(`update entitlements set trial_ends_at = now() + interval '30 days' where user_id = $1`, [farid]);
  });
});

describe('creating a trip from an estimate', () => {
  it('creates a planning trip with its details, planned lines and a budget, and links the estimate', async () => {
    const req = await request({
      trip: { name: '  Testville in January ', emoji: '🧪', destination: 'Testville', start_location: 'Test City',
        start_date: '2027-01-10', end_date: '2027-01-14', adults: 2, children: 1, travel_style: 'comfort', buffer_pct: 10 },
      lines: [line({ label: 'Meals', unit_price_minor: 50000, people: 3, days: 5 }), line({ section: 'stay', label: 'Rooms', unit_price_minor: 300000, quantity: 2, days: 4 })],
    });
    const r = await handoff(asha, req);
    const planned = estimate(50000, 1, 3, 5) + estimate(300000, 2, 1, 4);
    expect(r).toEqual({ trip_id: req.trip_id, group_id: ashaGroup, budget_minor: withBuffer(planned, 10), lines: 2 });
    const t = await one(db.as<Record<string, unknown>>(asha,
      `select name, emoji, destination, start_location, start_date::text, end_date::text, adults, children, travel_style, status,
              buffer_pct::float as buffer, budget_minor::int as budget, group_id from trips where id = $1`, [r.trip_id]));
    expect(t).toEqual({ name: 'Testville in January', emoji: '🧪', destination: 'Testville', start_location: 'Test City',
      start_date: '2027-01-10', end_date: '2027-01-14', adults: 2, children: 1, travel_style: 'standard', status: 'planning',
      buffer: 10, budget: withBuffer(planned, 10), group_id: ashaGroup });
    const e = await one(db.as<{ trip_id: string; total: number }>(asha,
      'select trip_id, total_inr_minor::int as total from travel_estimates where id = $1', [req.estimate_id]));
    expect(e).toEqual({ trip_id: r.trip_id, total: withBuffer(planned, 10) });
    expect((await savedLines(r.trip_id)).map((l) => [l.label, l.status, l.source, l.est, l.notes, l.provenance])).toEqual([
      ['Meals', 'accepted', 'user', 750000, null, null], ['Rooms', 'accepted', 'user', 2400000, null, null]]);
  });

  it('the three styles map onto the Planner\'s styles; an unknown style is refused', async () => {
    for (const [given, stored] of [['budget', 'budget'], ['comfort', 'standard'], ['luxury', 'luxury']] as const) {
      const r = await handoff(asha, await request({ trip: { name: `Style ${given}`, travel_style: given } }));
      expect((await one(db.as<{ s: string }>(asha, 'select travel_style as s from trips where id = $1', [r.trip_id]))).s).toBe(stored);
    }
    expect(await sqlstate(handoff(asha, await request({ trip: { name: 'Style', travel_style: 'standard' } })))).toBe('22023');
  });

  it('a user whose trial has ended is refused (Premium), and nothing is created', async () => {
    const eid = await newEstimate(farid);
    const group = (await one(db.as<{ g: string }>(farid, `select create_group('Farid only') as g`))).g;
    await db.admin(`update entitlements set trial_ends_at = now() - interval '1 day' where user_id = $1`, [farid]);
    const trips = await count('trips');
    expect(await sqlstate(handoff(farid, { estimate_id: eid, trip_id: randomUUID(), group_id: group, trip: { name: 'No' }, lines: [line()] }))).toBe('P0003');
    // "Not found" comes before "Premium": a free user learns nothing about other people's estimates.
    expect(await sqlstate(handoff(farid, await request()))).toBe('P0002');
    expect(await count('trips')).toBe(trips);
  });

  it('an estimate that is missing or belongs to someone else is "not found"', async () => {
    const req = await request();
    expect(await sqlstate(handoff(bilal, { ...req, group_id: bilalGroup }))).toBe('P0002');
    expect(await sqlstate(handoff(asha, { ...req, estimate_id: randomUUID() }))).toBe('P0002');
    expect(await sqlstate(handoff(asha, { ...req, estimate_id: 'nonsense' }))).toBe('22023');
    expect(await sqlstate(db.asAnon('select create_trip_from_estimate($1::jsonb)', [JSON.stringify(req)]))).toBe('42501');
  });

  it('a trip cannot be put into a group the caller does not belong to', async () => {
    const trips = await count('trips');
    expect(await sqlstate(handoff(asha, await request({ group_id: bilalGroup })))).toBe('42501');
    expect(await sqlstate(handoff(asha, await request({ group_id: randomUUID() })))).toBe('42501');
    expect(await count('trips')).toBe(trips);
  });

  it('can create a new group with the other travellers named as placeholders', async () => {
    const groupId = randomUUID();
    const r = await handoff(asha, await request({ group_id: undefined,
      new_group: { id: groupId, name: 'Testville crew', emoji: '🧳', members: ['Bina', ' Chetan '] } }));
    expect(r.group_id).toBe(groupId);
    const g = await one(db.as<{ name: string; emoji: string; currency: string }>(asha, 'select name, emoji, currency from groups where id = $1', [groupId]));
    expect(g).toEqual({ name: 'Testville crew', emoji: '🧳', currency: 'INR' });
    const members = await db.as<{ display_name: string; role: string; placeholder: boolean }>(asha,
      'select display_name, role, user_id is null as placeholder from group_members where group_id = $1 order by role, display_name', [groupId]);
    expect(members).toEqual([
      { display_name: 'Asha', role: 'owner', placeholder: false },
      { display_name: 'Bina', role: 'member', placeholder: true },
      { display_name: 'Chetan', role: 'member', placeholder: true }]);
  });

  it('the usual group and member rules apply to a new group, and a failure leaves nothing behind', async () => {
    const before = [await count('groups'), await count('trips'), await count('trip_budget_items'), await count('group_members')];
    const tryGroup = async (new_group: unknown, extra: Record<string, unknown> = {}) =>
      sqlstate(handoff(asha, await request({ group_id: undefined, new_group, ...extra })));
    expect(await tryGroup({ id: randomUUID(), name: 'Dup', members: ['Bina', 'bina'] })).toBe('22023');   // same name twice
    expect(await tryGroup({ id: randomUUID(), name: 'Dup', members: ['Asha'] })).toBe('22023');            // the creator's own name
    expect(await tryGroup({ id: randomUUID(), name: '   ' })).toBe('22023');
    expect(await tryGroup({ id: randomUUID(), name: 'Blank member', members: [''] })).toBe('22023');
    expect(await tryGroup({ id: randomUUID(), name: 'Bad list', members: 'Bina' })).toBe('22023');
    expect(await tryGroup({ id: randomUUID(), name: 'Bad list', members: [7] })).toBe('22023');
    expect(await tryGroup({ id: ashaGroup, name: 'Reuse an existing group' })).toBe('22023');
    expect(await tryGroup({ id: randomUUID(), name: 'Both' }, { group_id: ashaGroup })).toBe('22023');     // a group and a new group
    expect(await tryGroup(undefined)).toBe('22023');                                                         // neither
    // The group was fine but a line was not: the new group must not survive.
    expect(await tryGroup({ id: randomUUID(), name: 'Rolled back', members: ['Bina'] }, { lines: [line({ section: 'spaceship' })] })).toBe('22023');
    expect([await count('groups'), await count('trips'), await count('trip_budget_items'), await count('group_members')]).toEqual(before);
  });

  it('a retry returns the same trip and creates no second group, trip or line', async () => {
    const req = await request({ group_id: undefined, new_group: { id: randomUUID(), name: 'Retry crew', members: ['Bina'] },
      lines: [line({ label: 'Meals' }), line({ label: 'Rooms', section: 'stay' })] });
    const first = await handoff(asha, req);
    const before = [await count('groups'), await count('trips'), await count('trip_budget_items'), await count('group_members')];
    expect(await handoff(asha, req)).toEqual(first);
    // Even with a new trip id, new line ids and another group: the estimate already became a trip.
    expect(await handoff(asha, { ...req, trip_id: randomUUID(), new_group: undefined, group_id: ashaGroup, lines: [line(), line(), line()] })).toEqual(first);
    expect([await count('groups'), await count('trips'), await count('trip_budget_items'), await count('group_members')]).toEqual(before);
  });

  it('a trip id that already exists but is not this estimate\'s trip is refused, and the trip is untouched', async () => {
    const existing = (await one(db.as<{ t: string }>(asha, `select create_trip($1, 'Made by hand') as t`, [ashaGroup]))).t;
    const req = await request({ trip_id: existing, trip: { name: 'Would rename' }, lines: [line(), line()] });
    const before = [await count('trips'), await count('trip_budget_items')];
    expect(await sqlstate(handoff(asha, req))).toBe('22023');
    expect((await one(db.as<{ name: string; status: string }>(asha, 'select name, status from trips where id = $1', [existing])))).toEqual({ name: 'Made by hand', status: 'active' });
    expect((await one(db.as<{ trip_id: string | null }>(asha, 'select trip_id from travel_estimates where id = $1', [req.estimate_id]))).trip_id).toBeNull();
    // The trip of ANOTHER estimate of the same user is not "this estimate's trip" either.
    const other = await handoff(asha, await request({ estimate_id: await newEstimate(asha) }));
    expect(await sqlstate(handoff(asha, await request({ trip_id: other.trip_id })))).toBe('22023');
    // Bilal cannot use Asha's trip id to learn about the trip or write into it.
    const bilalsEstimate = await newEstimate(bilal);
    expect(await sqlstate(handoff(bilal, { estimate_id: bilalsEstimate, trip_id: existing, group_id: bilalGroup, trip: { name: 'Mine' }, lines: [line()] }))).toBe('22023');
    expect(await db.as(bilal, 'select id from trips where id = $1', [existing])).toEqual([]);
    expect([await count('trips'), await count('trip_budget_items')]).toEqual([before[0]! + 1, before[1]! + 1]);   // only the "other" hand-off
    await tidy(other.trip_id);
    await db.as(bilal, 'select delete_travel_estimate($1)', [bilalsEstimate]);
  });

  it('when the estimate\'s trip was deleted, a retry clears the link and creates a new trip', async () => {
    const eid = await newEstimate(asha);
    const req = { estimate_id: eid, trip_id: randomUUID(), group_id: ashaGroup, trip: { name: 'First go', buffer_pct: 10 }, lines: [line()] };
    const first = await handoff(asha, req);
    await db.as(asha, 'select delete_trip($1)', [first.trip_id]);
    const linked = async () => (await one(db.as<{ trip_id: string | null }>(asha, 'select trip_id from travel_estimates where id = $1', [eid]))).trip_id;

    // The old trip id cannot be used again: it still exists (deleted) and is no longer this estimate's trip.
    expect(await sqlstate(handoff(asha, req))).toBe('22023');
    // With a new id the estimate becomes a trip again.
    const second = await handoff(asha, { ...req, trip_id: randomUUID(), trip: { name: 'Second go', buffer_pct: 10 }, lines: [line(), line({ label: 'Rooms', section: 'stay' })] });
    expect(second.trip_id).not.toBe(first.trip_id);
    expect(second).toMatchObject({ group_id: ashaGroup, lines: 2 });
    expect(await linked()).toBe(second.trip_id);
    expect((await one(db.admin<{ gone: boolean }>('select deleted_at is not null as gone from trips where id = $1', [first.trip_id]))).gone).toBe(true);
    // And from here a retry returns the NEW trip.
    expect(await handoff(asha, { ...req, trip_id: randomUUID() })).toEqual(second);
    await tidy(second.trip_id);
  });

  it('when the group of the estimate\'s trip was deleted, a retry creates a new trip in the group now chosen', async () => {
    const eid = await newEstimate(asha);
    const groupId = randomUUID();
    const first = await handoff(asha, { estimate_id: eid, trip_id: randomUUID(), new_group: { id: groupId, name: 'Short-lived crew' },
      trip: { name: 'Group goes away' }, lines: [line()] });
    await db.as(asha, 'select delete_group($1)', [groupId]);
    const second = await handoff(asha, { estimate_id: eid, trip_id: randomUUID(), group_id: ashaGroup, trip: { name: 'Group goes away' }, lines: [line()] });
    expect(second.trip_id).not.toBe(first.trip_id);
    expect(second.group_id).toBe(ashaGroup);
    expect((await one(db.as<{ trip_id: string }>(asha, 'select trip_id from travel_estimates where id = $1', [eid]))).trip_id).toBe(second.trip_id);
    await tidy(second.trip_id);
  });

  it('someone who has left the group of the estimate\'s trip is not handed that trip, and no second trip is made', async () => {
    const eid = await newEstimate(asha);
    const groupId = randomUUID();
    const first = await handoff(asha, { estimate_id: eid, trip_id: randomUUID(), new_group: { id: groupId, name: 'Left behind' },
      trip: { name: 'Still there' }, lines: [line()] });
    await db.admin('update group_members set left_at = now() where group_id = $1 and user_id = $2', [groupId, asha]);
    const trips = await count('trips');
    expect(await sqlstate(handoff(asha, { estimate_id: eid, trip_id: randomUUID(), group_id: ashaGroup, trip: { name: 'Again' }, lines: [line()] }))).toBe('42501');
    expect(await count('trips')).toBe(trips);
    expect((await one(db.as<{ trip_id: string }>(asha, 'select trip_id from travel_estimates where id = $1', [eid]))).trip_id).toBe(first.trip_id);
    await tidy(first.trip_id);
  });

  it('refuses no lines, 61 lines and badly formed lines', async () => {
    const withLines = async (lines: unknown) => sqlstate(handoff(asha, await request({ lines })));
    expect(await withLines([])).toBe('22023');
    expect(await withLines(undefined)).toBe('22023');
    expect(await withLines('lots')).toBe('22023');
    expect(await withLines(Array.from({ length: 61 }, () => line()))).toBe('22023');
    expect(await withLines([line({ section: 'visa' })])).toBe('22023');
    expect(await withLines([line({ label: '   ' })])).toBe('22023');
    expect(await withLines([line({ label: 'x'.repeat(81) })])).toBe('22023');
    expect(await withLines([line({ unit_price_minor: undefined })])).toBe('22023');
    expect(await withLines([line({ unit_price_minor: -1 })])).toBe('22023');
    expect(await withLines([line({ unit_price_minor: '500' })])).toBe('22023');
    expect(await withLines([line({ unit_price_minor: 10.5 })])).toBe('22023');
    expect(await withLines([line({ quantity: 0 })])).toBe('22023');
    expect(await withLines([line({ quantity: 100001 })])).toBe('22023');
    expect(await withLines([line({ quantity: 1.234 })])).toBe('22023');
    expect(await withLines([line({ quantity: 2.5 })])).toBe('22023');                                // whole numbers only
    expect(await withLines([line({ quantity: 1.5, benchmark_id: bInr, unit_price_minor: 123400 })])).toBe('22023');
    expect(await withLines([line({ quantity: '2' })])).toBe('22023');
    expect(await withLines([line({ visa_id: 'not-an-id' })])).toBe('22023');
    expect(await withLines([line({ unit_price_minor: 123400, benchmark_id: bInr, visa_id: vRupees })])).toBe('22023');   // one or the other
    expect(await withLines([line({ people: 0 })])).toBe('22023');
    expect(await withLines([line({ people: 501 })])).toBe('22023');
    expect(await withLines([line({ days: 367 })])).toBe('22023');
    expect(await withLines([line({ unit_price_minor: 100000000000, people: 2 })])).toBe('22023');   // line total too large
    expect(await withLines([line({ benchmark_id: 'not-an-id' })])).toBe('22023');
    const same = randomUUID();
    expect(await withLines([line({ id: same }), line({ id: same })])).toBe('22023');                 // one id twice
    const sixty = await handoff(asha, await request({ lines: Array.from({ length: 60 }, (_, i) => line({ label: `Line ${i}` })) }));
    expect(sixty.lines).toBe(60);
  });

  it('a line id that already belongs to another trip is refused, never overwritten', async () => {
    const first = await handoff(asha, await request({ lines: [line({ label: 'Original' })] }));
    const taken = (await savedLines(first.trip_id))[0]!.id;
    expect(await sqlstate(handoff(asha, await request({ lines: [line({ id: taken, label: 'Overwrite' })] })))).toBe('22023');
    expect((await savedLines(first.trip_id))[0]!.label).toBe('Original');
  });

  it('refuses invalid trip details and creates nothing', async () => {
    const trips = await count('trips');
    const withTrip = async (trip: unknown) => sqlstate(handoff(asha, await request({ trip })));
    expect(await withTrip(undefined)).toBe('22023');
    expect(await withTrip({ name: '' })).toBe('22023');
    expect(await withTrip({ name: 'n'.repeat(61) })).toBe('22023');
    expect(await withTrip({ name: 'T', start_date: '2027-01-10', end_date: '2027-01-09' })).toBe('22023');
    expect(await withTrip({ name: 'T', start_date: '10 January' })).toBe('22023');
    expect(await withTrip({ name: 'T', adults: 0 })).toBe('22023');
    expect(await withTrip({ name: 'T', children: 501 })).toBe('22023');
    expect(await withTrip({ name: 'T', buffer_pct: 12.5 })).toBe('22023');
    expect(await withTrip({ name: 'T', buffer_pct: 101 })).toBe('22023');
    expect(await withTrip({ name: 'T', destination: 'd'.repeat(81) })).toBe('22023');
    expect(await sqlstate(handoff(asha, await request({ partial: 'yes' })))).toBe('22023');
    expect(await sqlstate(handoff(asha, await request({ trip_id: undefined })))).toBe('22023');
    expect(await count('trips')).toBe(trips);
  });
});

describe('who decides where a number came from', () => {
  it('a line that cites a rupee benchmark at its exact amount is labelled cost_database', async () => {
    const r = await handoff(asha, await request({ lines: [
      line({ label: 'A exact', unit_price_minor: 123400, benchmark_id: bInr }),
      line({ label: 'B one paisa off', unit_price_minor: 123401, benchmark_id: bInr }),      // inside the one-paisa tolerance
      line({ label: 'C two paise off', unit_price_minor: 123402, benchmark_id: bInr }),      // one paisa beyond it
      line({ label: 'D two paise under', unit_price_minor: 123398, benchmark_id: bInr }),
      line({ label: 'E no benchmark', unit_price_minor: 123400 }),
      line({ label: 'F unknown benchmark', unit_price_minor: 123400, benchmark_id: randomUUID() }),
      line({ label: 'G ceiling', unit_price_minor: 500000, benchmark_id: bCeiling, section: 'stay' }),
      line({ label: 'H caller says so', unit_price_minor: 99900, source: 'cost_database' }),
      line({ label: 'I whole quantity', unit_price_minor: 123400, benchmark_id: bInr, quantity: 3, people: 2 }),
    ] }));
    const saved = await savedLines(r.trip_id);
    expect(saved.map((l) => [l.label, l.source])).toEqual([
      ['A exact', 'cost_database'], ['B one paisa off', 'cost_database'], ['C two paise off', 'user'], ['D two paise under', 'user'],
      ['E no benchmark', 'user'], ['F unknown benchmark', 'user'], ['G ceiling', 'user'], ['H caller says so', 'user'],
      ['I whole quantity', 'cost_database']]);
    // A line that is not from the cost database has no provenance; one that is, always has.
    for (const l of saved) expect(l.provenance === null, l.label).toBe(l.source === 'user');
    expect(saved.at(-1)!.est).toBe(123400 * 3 * 2);
  });

  it('only a figure that is served today, for the estimate\'s own destination, can be cited', async () => {
    const cite = (label: string, benchmark_id: string) => line({ label, unit_price_minor: 123400, benchmark_id });
    const r = await handoff(asha, await request({ lines: [
      cite('A served', bInr), cite('B another destination', bOtherPlace), cite('C held for review', bReview),
      cite('D retired', bRetired), cite('E expired', bExpired)] }));
    expect((await savedLines(r.trip_id)).map((l) => [l.label, l.source, l.provenance === null])).toEqual([
      ['A served', 'cost_database', false], ['B another destination', 'user', true], ['C held for review', 'user', true],
      ['D retired', 'user', true], ['E expired', 'user', true]]);

    // The same figure IS citable from an estimate for the place it belongs to ...
    const there = (await one(saveEstimate(asha, { destination_id: otherDest }))).id;
    const r2 = await handoff(asha, await request({ estimate_id: there, lines: [cite('A other place', bOtherPlace), cite('B testville', bInr)] }));
    expect((await savedLines(r2.trip_id)).map((l) => [l.label, l.source])).toEqual([['A other place', 'cost_database'], ['B testville', 'user']]);
    // ... and an estimate with no destination can cite nothing.
    const nowhere = (await one(saveEstimate(asha, { destination_id: undefined }))).id;
    const r3 = await handoff(asha, await request({ estimate_id: nowhere, lines: [cite('A', bInr)] }));
    expect((await savedLines(r3.trip_id)).map((l) => l.source)).toEqual(['user']);
    // A figure that is verified later is still citable; one retired after the estimate was made is not.
    await db.admin(`update travel_cost_benchmarks set verification_status = 'verified', last_verified_at = now() where id = $1`, [bExpired]);
    const r4 = await handoff(asha, await request({ lines: [cite('A verified but expired', bExpired)] }));
    expect((await savedLines(r4.trip_id)).map((l) => l.source)).toEqual(['user']);
    await tidy(r.trip_id, r2.trip_id, r3.trip_id, r4.trip_id);
  });

  it('a converted line matches at a rate that does not divide evenly, and the plan adds up line by line', async () => {
    // XTS 850.00 at 0.3817 XTS per INR: 85000 / 0.3817 = 222687.97..., so 222688 paise.
    const unit = Math.round(85000 / 0.3817);
    expect(unit).toBe(222688);
    // XXX has no decimals: 700 units x 100 / 1.7 = 41176.47..., so 41176 paise.
    const unitXxx = Math.round((700 * 100) / 1.7);
    const lines = [
      line({ label: 'A tower', section: 'activities', unit_price_minor: unit, people: 3, benchmark_id: bXts, rate_id: Number(rateXts) }),
      line({ label: 'B metro', section: 'transport', unit_price_minor: unitXxx, quantity: 2, people: 3, days: 5, benchmark_id: bXxx, rate_id: rateXxx }),
      line({ label: 'C typed', unit_price_minor: 12345, quantity: 3, people: 2, days: 3 }),
      line({ label: 'D off by two', section: 'activities', unit_price_minor: unit + 2, benchmark_id: bXts, rate_id: Number(rateXts) }),
      line({ label: 'E no rate', section: 'activities', unit_price_minor: unit, benchmark_id: bXts }),
      line({ label: 'F quarantined rate', section: 'activities', unit_price_minor: unit, benchmark_id: bXts, rate_id: Number(rateXtsQuarantined) }),
      line({ label: 'G other currency rate', section: 'activities', unit_price_minor: unit, benchmark_id: bXts, rate_id: Number(rateXxx) }),
      line({ label: 'H unknown rate', section: 'activities', unit_price_minor: unit, benchmark_id: bXts, rate_id: 987654321 }),
      line({ label: 'I rate 31 days old', section: 'activities', unit_price_minor: unit, benchmark_id: bXts, rate_id: Number(rateXts31) }),
      line({ label: 'J rate 30 days old', section: 'activities', unit_price_minor: unit, benchmark_id: bXts, rate_id: Number(rateXts30) }),
      line({ label: 'K rate dated tomorrow', section: 'activities', unit_price_minor: unit, benchmark_id: bXts, rate_id: Number(rateXtsTomorrow) }),
    ];
    const r = await handoff(asha, await request({ lines, trip: { name: 'Mixed currencies', buffer_pct: 10 } }));
    const saved = await savedLines(r.trip_id);
    expect(saved.map((l) => [l.label, l.source])).toEqual([
      ['A tower', 'cost_database'], ['B metro', 'cost_database'], ['C typed', 'user'], ['D off by two', 'user'],
      ['E no rate', 'user'], ['F quarantined rate', 'user'], ['G other currency rate', 'user'], ['H unknown rate', 'user'],
      ['I rate 31 days old', 'user'], ['J rate 30 days old', 'cost_database'], ['K rate dated tomorrow', 'user']]);

    // Each saved line is the Planner's estimate() of its own three numbers ...
    const expected = lines.map((l) => estimate(l.unit_price_minor as number, (l.quantity as number) ?? 1, (l.people as number) ?? 1, (l.days as number) ?? 1));
    expect(saved.map((l) => l.est)).toEqual(expected);
    // ... and the budget is the Planner's total: the sum of the lines plus the buffer.
    const planned = expected.reduce((a, b) => a + b, 0);
    const sum = Number((await one(db.admin<{ s: string }>('select sum(estimated_minor) as s from trip_budget_items where trip_id = $1', [r.trip_id]))).s);
    expect(sum).toBe(planned);
    expect(r.budget_minor).toBe(withBuffer(planned, 10));
  });

  it('the budget uses the Planner\'s buffer expression (checked for 10 and 12 percent, and none)', async () => {
    const lines = () => [line({ label: 'A', unit_price_minor: 222688, people: 3 }), line({ label: 'B', unit_price_minor: 12345, quantity: 3, people: 2, days: 3 })];
    const planned = estimate(222688, 1, 3, 1) + estimate(12345, 3, 2, 3);
    expect(planned).toBe(890274);                       // chosen so that both buffers need rounding
    for (const pct of [10, 12, 0]) {
      const r = await handoff(asha, await request({ lines: lines(), trip: { name: `Buffer ${pct}`, buffer_pct: pct } }));
      expect(r.budget_minor).toBe(withBuffer(planned, pct));
      const t = await one(db.as<{ budget: number; buffer: number }>(asha, 'select budget_minor::int as budget, buffer_pct::float as buffer from trips where id = $1', [r.trip_id]));
      expect(t).toEqual({ budget: withBuffer(planned, pct), buffer: pct });
    }
    expect(withBuffer(planned, 10)).toBe(979301);       // 89027.4 rounds down
    expect(withBuffer(planned, 12)).toBe(997107);       // 106832.88 rounds up
    // With no buffer given the trip keeps the Planner's default of 10 percent.
    const r = await handoff(asha, await request({ lines: lines(), trip: { name: 'Default buffer' } }));
    expect(r.budget_minor).toBe(withBuffer(planned, 10));
  });

  it('a partial estimate creates the trip and its lines but sets no budget', async () => {
    const req = await request({ partial: true, lines: [line(), line({ label: 'Rooms', section: 'stay' })] });
    const r = await handoff(asha, req);
    expect(r).toEqual({ trip_id: req.trip_id, group_id: ashaGroup, budget_minor: null, lines: 2 });
    expect((await one(db.as<{ b: string | null }>(asha, 'select budget_minor as b from trips where id = $1', [r.trip_id]))).b).toBeNull();
    const e = await one(db.as<{ trip_id: string; total: string | null }>(asha, 'select trip_id, total_inr_minor as total from travel_estimates where id = $1', [req.estimate_id]));
    expect(e).toEqual({ trip_id: r.trip_id, total: null });
  });

  it('a visa line is labelled cost_database only for a verified, current visa row of the destination\'s country', async () => {
    // 20.00 fee + 5.00 processing = XTS 25.00 at 0.3817 XTS per INR: 2500 / 0.3817 = 6549.6..., so 6550 paise.
    const unit = Math.round(2500 / 0.3817);
    expect(unit).toBe(6550);
    const visaLine = (label: string, visa_id: string, extra: Line = {}) =>
      line({ label, section: 'essentials', unit_price_minor: 152500, people: 2, visa_id, ...extra });
    const r = await handoff(asha, await request({ lines: [
      visaLine('A converted', vOk, { unit_price_minor: unit, rate_id: Number(rateXts) }),
      visaLine('B rupees', vRupees),                                                       // 1500.00 fee + 25.00 other, no rate needed
      visaLine('C fee only', vRupees, { unit_price_minor: 150000 }),                       // leaves out a mandatory part
      visaLine('D stale', vStale, { unit_price_minor: 150000 }),                           // verified 61 days ago
      visaLine('E unverified', vUnverified, { unit_price_minor: 150000 }),
      visaLine('F expired', vExpired, { unit_price_minor: 150000 }),
      visaLine('G another country', vElsewhere, { unit_price_minor: 150000 }),
      visaLine('H no fee stated', vNoFee, { unit_price_minor: 0 }),
      visaLine('I no rate', vOk, { unit_price_minor: unit }),
      visaLine('J old rate', vOk, { unit_price_minor: unit, rate_id: Number(rateXts31) }),
      visaLine('K unknown row', randomUUID()),
      visaLine('L off by two', vOk, { unit_price_minor: unit + 2, rate_id: Number(rateXts) }),
    ] }));
    const saved = await savedLines(r.trip_id);
    expect(saved.map((l) => [l.label, l.source])).toEqual([
      ['A converted', 'cost_database'], ['B rupees', 'cost_database'], ['C fee only', 'user'], ['D stale', 'user'],
      ['E unverified', 'user'], ['F expired', 'user'], ['G another country', 'user'], ['H no fee stated', 'user'],
      ['I no rate', 'user'], ['J old rate', 'user'], ['K unknown row', 'user'], ['L off by two', 'user']]);
    // "As of" is the month the visa row was last verified.
    const checked = (await one(db.admin<{ m: string }>(
      `select to_char((last_verified_at at time zone 'UTC')::date, 'Mon YYYY') as m from travel_visa_info where id = $1`, [vOk]))).m;
    expect(saved[0]!.provenance).toBe(`Testville Test Authority; verified; as of ${checked}; 25.00 XTS at 0.3817 on ${rateDay}`);
    expect(saved[1]!.provenance).toBe(`Testville Test Authority; verified; as of ${checked}; 1525.00 INR`);
    expect(saved.slice(2).every((l) => l.provenance === null)).toBe(true);
    expect(saved[0]!.est).toBe(unit * 2);

    // The 60 days are counted to the moment of the hand-off: at 59 days the row can still be cited.
    await db.admin(`update travel_visa_info set last_verified_at = now() - interval '59 days' where id = $1`, [vStale]);
    const r2 = await handoff(asha, await request({ lines: [visaLine('D now in time', vStale, { unit_price_minor: 150000 })] }));
    expect((await savedLines(r2.trip_id))[0]!.source).toBe('cost_database');
    await tidy(r.trip_id, r2.trip_id);
  });

  it('the provenance is written by the server from stored data, never from the request, and notes are left alone', async () => {
    const unit = Math.round(85000 / 0.3817);
    const r = await handoff(asha, await request({ lines: [
      line({ label: 'A converted', section: 'activities', unit_price_minor: unit, benchmark_id: bXts, rate_id: Number(rateXts),
        notes: 'CALLER TEXT', note: 'CALLER TEXT', status: 'suggested', paid: true, booking_status: 'booked' }),
      line({ label: 'B rupees', unit_price_minor: 123400, benchmark_id: bInr, notes: 'CALLER TEXT' }),
      line({ label: 'C from price', section: 'essentials', unit_price_minor: 111100, benchmark_id: bFrom }),
      line({ label: 'D typed', unit_price_minor: 4200, notes: 'CALLER TEXT' }),
    ] }));
    const saved = await savedLines(r.trip_id);
    // "<source name>; <verified|unverified>[; from price]; as of <Mon YYYY>; <original amount> <CUR>[ at <rate> on <rate date>]"
    expect(saved.map((l) => l.provenance)).toEqual([
      `Testville Test Authority; verified; as of Nov 2026; 850.00 XTS at 0.3817 on ${rateDay}`,   // observed_on 2026-11-20
      `Testville Test Authority; unverified; as of ${monthNow}; 1234.00 INR`,
      `Testville Test Authority; unverified; from price; as of ${monthNow}; 1111.00 INR`,
      null]);
    for (const l of saved) {
      expect(l.status).toBe('accepted');
      expect(l.notes).toBeNull();                                   // the notes field is the user's: never written here
      expect(l.provenance ?? '').not.toContain('CALLER');
      expect((l.provenance ?? '').length).toBeLessThanOrEqual(300);
    }
    const flags = await db.admin<{ paid: boolean; booking_status: string }>('select distinct paid, booking_status from trip_budget_items where trip_id = $1', [r.trip_id]);
    expect(flags).toEqual([{ paid: false, booking_status: 'none' }]);
  });

  it('the provenance stays within 300 characters even with the longest source name and a currency with no decimals', async () => {
    await db.admin('update travel_data_sources set name = $1 where id = $2', ['S'.repeat(120), source]);
    const r = await handoff(asha, await request({ lines: [
      line({ section: 'transport', label: 'Metro', unit_price_minor: Math.round((700 * 100) / 1.7), benchmark_id: bXxx, rate_id: rateXxx })] }));
    const note = (await savedLines(r.trip_id))[0]!.provenance!;
    expect(note.length).toBeLessThanOrEqual(300);
    expect(note).toBe(`${'S'.repeat(120)}; unverified; as of ${monthNow}; 700 XXX at 1.7 on ${rateDay}`);
    await db.admin(`update travel_data_sources set name = 'Testville Test Authority' where id = $1`, [source]);
  });

  it('nothing is ever written to expenses', async () => {
    expect(await count('expenses')).toBe(0);
    expect(await count('expense_splits')).toBe(0);
    expect(await count('settlements')).toBe(0);
  });
});

describe('contributions (shipped switched off)', () => {
  let trip: string;
  const contribution = (extra: Record<string, unknown> = {}) => JSON.stringify({
    trip_id: trip, destination_id: dest, travel_month: '2026-10', travel_style: 'comfort', travellers: 2, days: 5, rooms: 1, nights: 4,
    accommodation_minor: 1000, food_minor: 2000, consent_version: 1, ...extra });
  const submit = (user: string, extra: Record<string, unknown> = {}) =>
    db.as<{ id: string }>(user, 'select submit_travel_contribution($1::jsonb) as id', [contribution(extra)]);

  it('submitting is refused while the switch is off', async () => {
    trip = (await one(db.as<{ t: string }>(asha, `select create_trip($1, 'Finished trip') as t`, [ashaGroup]))).t;
    await db.admin(`update trips set status = 'completed' where id = $1`, [trip]);
    expect(await sqlstate(submit(asha))).toBe('42501');
    // Deleting is not gated by the switch: there is simply nothing of Asha's to delete yet.
    expect(await sqlstate(db.as(asha, 'select delete_travel_contribution($1)', [randomUUID()]))).toBe('P0002');
    expect(await sqlstate(db.asAnon('select delete_travel_contribution($1)', [randomUUID()]))).toBe('42501');
    expect(await sqlstate(db.asAnon('select submit_travel_contribution($1::jsonb)', [contribution()]))).toBe('42501');
    expect(await count('travel_contributions')).toBe(0);
    // No API role can flip the switch.
    expect(await sqlstate(db.as(asha, 'update travel_meta set contributions_enabled = true'))).toBe('42501');
  });

  it('once the database owner turns it on, a member can share a finished trip, once', async () => {
    await db.admin('update travel_meta set contributions_enabled = true, consent_version = 2');
    expect(await sqlstate(submit(asha))).toBe('22023');                          // read version 1 of the notice; the server is on 2
    expect(await sqlstate(submit(asha, { consent_version: undefined }))).toBe('22023');
    const id = (await one(submit(asha, { consent_version: 2 }))).id;
    // A second call replaces the first.
    expect((await one(submit(asha, { consent_version: 2, food_minor: 2500, travel_style: 'budget' }))).id).toBe(id);
    const rows = await db.as<Record<string, unknown>>(asha,
      `select travel_month::text as month, travel_style, travellers, food_minor::int as food, consent_version, status from travel_contributions`);
    expect(rows).toEqual([{ month: '2026-10-01', travel_style: 'budget', travellers: 2, food: 2500, consent_version: 2, status: 'pending' }]);
  });

  it('only members can share, only finished trips, and only valid figures', async () => {
    const ok = { consent_version: 2 };
    expect(await sqlstate(submit(bilal, ok))).toBe('42501');
    expect(await sqlstate(submit(asha, { ...ok, trip_id: randomUUID() }))).toBe('P0002');
    expect(await sqlstate(submit(asha, { ...ok, travellers: 0 }))).toBe('22023');
    expect(await sqlstate(submit(asha, { ...ok, travellers: undefined }))).toBe('22023');
    expect(await sqlstate(submit(asha, { ...ok, travel_month: 'October' }))).toBe('22023');
    expect(await sqlstate(submit(asha, { ...ok, travel_style: 'standard' }))).toBe('22023');
    expect(await sqlstate(submit(asha, { ...ok, destination_id: randomUUID() }))).toBe('22023');
    expect(await sqlstate(submit(asha, { ...ok, food_minor: -5 }))).toBe('22023');

    const running = (await one(db.as<{ t: string }>(asha, `select create_trip($1, 'Still going') as t`, [ashaGroup]))).t;
    expect(await sqlstate(submit(asha, { ...ok, trip_id: running }))).toBe('22023');
    await db.admin(`update trips set start_date = current_date - 9, end_date = current_date - 2 where id = $1`, [running]);
    await submit(asha, { ...ok, trip_id: running });                              // its end date has passed
    expect(await count('travel_contributions')).toBe(2);
  });

  it('a user can always delete their own contribution, even after contributions are switched off again', async () => {
    const running = (await one(db.admin<{ id: string }>(`select id from trips where name = 'Still going'`))).id;
    const id = (await one(db.as<{ id: string }>(asha, 'select id from travel_contributions where trip_id = $1', [running]))).id;
    await db.admin('update travel_meta set contributions_enabled = false');
    expect(await sqlstate(submit(asha, { consent_version: 2, trip_id: running }))).toBe('42501');      // submitting is gated ...
    expect(await sqlstate(db.as(bilal, 'select delete_travel_contribution($1)', [id]))).toBe('P0002'); // ... and it is still only the owner's
    await db.as(asha, 'select delete_travel_contribution($1)', [id]);                                   // ... but deleting your own is not
    expect(await db.admin('select id from travel_contributions where id = $1', [id])).toEqual([]);
    expect(await count('travel_contributions')).toBe(1);
    await db.admin('update travel_meta set contributions_enabled = true');
    // Whatever the consent version now is, deleting needs no fresh consent.
    await db.admin('update travel_meta set consent_version = 3');
    const again = (await one(submit(asha, { consent_version: 3, trip_id: running }))).id;
    await db.admin('update travel_meta set consent_version = 4, contributions_enabled = false');
    await db.as(asha, 'select delete_travel_contribution($1)', [again]);
    expect(await count('travel_contributions')).toBe(1);
    await db.admin('update travel_meta set contributions_enabled = true');
  });

  it('a contribution is visible to and deletable by its owner only, and goes when the account goes', async () => {
    const id = (await one(db.as<{ id: string }>(asha, 'select id from travel_contributions where trip_id = $1', [trip]))).id;
    expect(await db.as(bilal, 'select id from travel_contributions')).toEqual([]);
    expect(await sqlstate(db.as(bilal, 'select delete_travel_contribution($1)', [id]))).toBe('P0002');
    expect(await sqlstate(db.asAnon('select * from travel_contributions'))).toBe('42501');
    await db.as(asha, 'select delete_travel_contribution($1)', [id]);
    expect(await db.admin('select id from travel_contributions where id = $1', [id])).toEqual([]);
    expect(await count('travel_contributions')).toBe(0);
    await submit(asha, { consent_version: 4 });
    expect(await count('travel_contributions')).toBe(1);
    await db.admin('delete from auth.users where id = $1', [asha]);
    expect(await count('travel_contributions')).toBe(0);
    expect(await db.admin('select id from travel_estimates where user_id = $1', [asha])).toEqual([]);
  });
});

describe('who may call what', () => {
  it('the new functions are for signed-in users only, and the helpers are not callable at all', async () => {
    const rows = await db.admin<{ name: string; anon: boolean; auth: boolean }>(
      `select p.pronamespace::regnamespace::text || '.' || p.proname as name,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth
       from pg_proc p
       where (p.pronamespace = 'public'::regnamespace and p.proname in ('save_budget_item', 'save_travel_estimate',
                'delete_travel_estimate', 'create_trip_from_estimate', 'submit_travel_contribution', 'delete_travel_contribution'))
          or (p.pronamespace = 'private'::regnamespace and p.proname like 'travel\\_est\\_%')
       order by 1`);
    expect(rows).toEqual([
      { name: 'private.travel_est_assumptions', anon: false, auth: false },
      { name: 'private.travel_est_bool', anon: false, auth: false },
      { name: 'private.travel_est_date', anon: false, auth: false },
      { name: 'private.travel_est_int', anon: false, auth: false },
      { name: 'private.travel_est_levels', anon: false, auth: false },
      { name: 'private.travel_est_overrides', anon: false, auth: false },
      { name: 'private.travel_est_text', anon: false, auth: false },
      { name: 'private.travel_est_uuid', anon: false, auth: false },
      { name: 'public.create_trip_from_estimate', anon: false, auth: true },
      { name: 'public.delete_travel_contribution', anon: false, auth: true },
      { name: 'public.delete_travel_estimate', anon: false, auth: true },
      { name: 'public.save_budget_item', anon: false, auth: true },
      { name: 'public.save_travel_estimate', anon: false, auth: true },
      { name: 'public.submit_travel_contribution', anon: false, auth: true },
    ]);
  });
});
