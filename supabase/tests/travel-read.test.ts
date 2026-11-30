/// <reference types="node" />
// What a signed-in user may read from the travel cost database, and how
// exchange rates are let in. Every place, source and amount here is made up:
// "Testville" in country ZZ, priced in XTS (the ISO test currency).
import { beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, sqlstate, type TestDb } from './harness';

type Json = Record<string, any>;

let db: TestDb;
let user: string;
let testville: string, mockburg: string, nulltown: string;
let srcDeep: string, srcHome: string, srcName: string;

const dayUtc = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const doc = async (sql: string, params: unknown[] = []) =>
  (await db.as<{ j: Json }>(user, `select ${sql} as j`, params))[0]!.j;
const inputs = () => doc('travel_estimate_inputs($1)', [testville]);
const apply = async (payload: unknown, source = 'test_feed') =>
  (await db.admin<{ j: Json }>('select private.travel_apply_rates($1::jsonb, $2) as j', [JSON.stringify(payload), source]))[0]!.j;
const rateRows = (quote: string) => db.admin<{ rate: number; d: string; status: string; note: string | null; source: string }>(
  `select rate::float8 as rate, rate_date::text as d, status, status_note as note, source
   from exchange_rates where quote = $1 order by rate_date, id`, [quote]);
const rateCount = async () => Number((await db.admin<{ n: string }>('select count(*) as n from exchange_rates'))[0]!.n);
const lastLog = async () => (await db.admin<Json>(
  `select job, status, error_message, records_processed::int as processed, records_updated::int as updated,
          records_rejected::int as rejected, completed_at is not null as done
   from travel_refresh_logs order by id desc limit 1`))[0]!;
const rate = (quote: string, value: unknown, date = dayUtc(0)) => ({ date, base: 'INR', quote, rate: value });

beforeAll(async () => {
  db = await createTestDb();
  user = await db.createUser('Tara');

  await db.admin(`insert into currencies (code, name, minor_exponent, symbol) values
    ('INR', 'Indian Rupee', 2, '₹'), ('USD', 'US Dollar', 2, '$') on conflict (code) do nothing`);
  await db.admin(`insert into currencies (code, name, minor_exponent, symbol) values
    ('XTS', 'Test currency', 2, 'T$'), ('XAA', 'Fixture A', 2, null), ('XAB', 'Fixture B', 0, null),
    ('XCA', 'Fixture CA', 2, null), ('XCB', 'Fixture CB', 2, null), ('XCC', 'Fixture CC', 2, null),
    ('XCD', 'Fixture CD', 2, null), ('XCE', 'Fixture CE', 2, null), ('XCF', 'Fixture CF', 2, null)`);
  await db.admin(`insert into travel_countries (code, name, currency_code, secondary_currency_code, visa_information_url, visa_link_policy) values
    ('ZZ', 'Testland', 'XTS', 'USD', 'https://visa.example.test/apply/tourist?step=1', 'home_page_only'),
    ('ZY', 'Mockland', 'XTS', null, 'https://visa.mock.example.test/apply', 'name_only')`);

  const city = async (country: string, name: string) => (await db.admin<{ id: string }>(
    `insert into travel_cities (country_code, name, region, latitude, longitude, timezone)
     values ($1, $2, 'Fixture Region', 1.5, 2.5, 'Etc/UTC') returning id`, [country, name]))[0]!.id;
  const dest = async (cityId: string, slug: string, name: string, active = true) => (await db.admin<{ id: string }>(
    `insert into travel_destinations (slug, city_id, name, kind, description, gateway_airport_iata, popular_months, tags, active)
     values ($1, $2, $3, 'city', 'A made-up place for tests', 'TST', '{1,12}', '{beach,fixture}', $4) returning id`,
    [slug, cityId, name, active]))[0]!.id;
  testville = await dest(await city('ZZ', 'Testville'), 'testville', 'Testville');
  mockburg = await dest(await city('ZY', 'Mockburg'), 'mockburg', 'Mockburg');
  nulltown = await dest(await city('ZZ', 'Nulltown'), 'nulltown', 'Nulltown', false);

  const source = async (slug: string, policy: string) => (await db.admin<{ id: string }>(
    `insert into travel_data_sources (slug, name, source_type, url, licence, commercial_use_allowed, reuse_basis,
                                      attribution_text, link_policy, notes)
     values ($1, $2, 'official', $3, 'Fixture licence', true, 'facts_with_citation', $4, $5, 'SECRET-SOURCE-NOTE')
     returning id`,
    [slug, `Fixture source ${slug}`, `https://${slug}.example.test`, `Credit: ${slug}`, policy]))[0]!.id;
  srcDeep = await source('fixture-deep', 'deep_link');
  srcHome = await source('fixture-home', 'home_page_only');
  srcName = await source('fixture-name', 'name_only');
  const srcUnused = await source('fixture-unused', 'deep_link');
  expect(srcUnused).toBeTruthy();

  // Benchmarks for Testville. Amounts are artificial round numbers.
  const bench = (o: Json) => db.admin(
    `insert into travel_cost_benchmarks (destination_id, category, subcategory, label, unit_type, amount_low_minor,
       amount_typical_minor, amount_high_minor, currency_code, basis, source_id, source_url, verification_status,
       last_verified_at, valid_until, retired_at, internal_notes, override_reason, created_by, verified_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, 'XTS', $9, $10, $11, $12, now(), $13::date, $14::timestamptz,
       'SECRET-BENCHMARK-NOTE', 'SECRET-OVERRIDE', $15, $15)`,
    [testville, o.category, o.subcategory, o.label ?? null, o.unit, o.low ?? null, o.typical ?? null, o.high ?? null,
      o.basis ?? 'observed', o.source, o.url ?? null, o.status, o.validUntil ?? null,
      o.status === 'retired' ? new Date().toISOString() : null, user]);
  await bench({ category: 'accommodation', subcategory: 'standard_hotel', unit: 'per_room_per_night',
    low: 10000, typical: 20000, high: 30000, source: srcDeep, url: 'https://fixture-deep.example.test/rooms', status: 'verified' });
  await bench({ category: 'accommodation', subcategory: 'budget_hotel', unit: 'per_room_per_night',
    typical: 10000, source: srcDeep, status: 'unverified' });               // deep link without a row url
  await bench({ category: 'food', subcategory: 'mid_range', unit: 'per_person_per_day',
    typical: 1000, source: srcHome, url: 'https://fixture-home.example.test/menu', status: 'unverified' });
  await bench({ category: 'food', subcategory: 'street_food', unit: 'per_person_per_day',
    typical: 500, source: srcHome, status: 'retired' });
  await bench({ category: 'local_transport', subcategory: 'metro', unit: 'per_ride', basis: 'ceiling',
    high: 100, source: srcName, url: 'https://fixture-name.example.test/fares', status: 'verified' });
  await bench({ category: 'activities', subcategory: 'fixture_tower', label: 'Fixture Tower', unit: 'per_activity',
    typical: 7000, source: srcDeep, status: 'needs_review' });
  await bench({ category: 'entry_levy', subcategory: 'arrival_levy', unit: 'per_person',
    typical: 300, source: srcDeep, status: 'verified', validUntil: dayUtc(-2) });   // expired

  await db.admin(`insert into travel_seasonal_data (destination_id, month, season_type, demand_level, mean_temp_c, rainfall_mm, climate_source_id)
    values ($1, 1, 'peak', 'high', 20.5, 10, $2), ($1, 7, 'monsoon', 'low', 28, 300, null)`, [testville, srcHome]);
  await db.admin(`insert into travel_public_holidays (country_code, holiday_date, name, tentative, source_id) values
    ('ZZ', current_date + 10, 'Fixture Day', true, $1),
    ('ZZ', current_date - 1, 'Yesterday Day', false, $1),
    ('ZZ', current_date + 600, 'Far Future Day', false, $1),
    ('ZY', current_date + 10, 'Other Country Day', false, $1)`, [srcName]);

  const visa = (o: Json) => db.admin(
    `insert into travel_visa_info (destination_country, passport_country, entry_mode, visa_type, fee_minor,
       processing_fee_minor, other_mandatory_fee_minor, other_mandatory_fee_label, fee_currency, conditional,
       valid_until, source_id, official_source_url, source_owner, link_policy, verification_status,
       last_verified_at, internal_notes, created_by, verified_by)
     values ('ZZ', $1, 'e_visa', $2, 1000, 200, 30, 'Fixture levy', 'XTS', $3, $4::date, $5, $6, 'Testland Immigration',
       $7, $8, now() - make_interval(days => $9::int), 'SECRET-VISA-NOTE', $10, $10)`,
    [o.passport, o.type, o.conditional ?? false, o.validUntil ?? null, o.source ?? srcDeep,
      'https://fixture-deep.example.test/visa', o.policy ?? null, o.status, o.checkedDaysAgo ?? 5, user]);
  await visa({ passport: 'IN', type: 'fresh', status: 'verified' });
  await visa({ passport: 'IN', type: 'unverified', status: 'unverified', conditional: true });
  await visa({ passport: 'IN', type: 'under-review', status: 'needs_review' });
  await visa({ passport: 'IN', type: 'row-tightens', status: 'verified', policy: 'name_only' });
  await visa({ passport: 'GB', type: 'stale', status: 'verified', checkedDaysAgo: 90, source: srcName, policy: 'deep_link' });
  await visa({ passport: 'GB', type: 'row-home', status: 'verified', policy: 'home_page_only' });
  await visa({ passport: 'US', type: 'expired', status: 'verified', validUntil: dayUtc(-2) });
  await visa({ passport: 'US', type: 'retired', status: 'retired' });
}, 120_000);

describe('who may call what', () => {
  const calls = ['travel_destinations_list()', 'travel_rates_latest()', `travel_estimate_inputs('${'0'.repeat(8)}-0000-4000-8000-000000000000')`];

  it('refuses the anonymous role on all three read functions', async () => {
    for (const c of calls) expect(await sqlstate(db.asAnon(`select ${c}`))).toBe('42501');
  });

  it('refuses a caller with no signed-in user on all three read functions', async () => {
    for (const c of calls) expect(await sqlstate(db.as('', `select ${c}`))).toBe('42501');
  });

  it('lets no API role call the rates writer or the link helper', async () => {
    const payload = JSON.stringify([rate('XCA', 2)]);
    expect(await sqlstate(db.as(user, `select private.travel_apply_rates($1::jsonb, 'test_feed')`, [payload]))).toBe('42501');
    expect(await sqlstate(db.asAnon(`select private.travel_apply_rates($1::jsonb, 'test_feed')`, [payload]))).toBe('42501');
    expect(await sqlstate(db.as(user, `select private.travel_link_for('deep_link', 'https://a.example.test', null)`))).toBe('42501');
    expect(await rateCount()).toBe(0);
  });

  it('lets no API role read or write exchange rates directly', async () => {
    expect(await sqlstate(db.as(user, 'select * from exchange_rates'))).toBe('42501');
    expect(await sqlstate(db.asAnon('select * from exchange_rates'))).toBe('42501');
    expect(await sqlstate(db.as(user,
      `insert into exchange_rates (quote, rate, rate_date, source) values ('XAA', 2, current_date, 'forged')`))).toBe('42501');
    expect(await sqlstate(db.as(user, `update exchange_rates set status = 'accepted'`))).toBe('42501');
  });
});

describe('link policy helper', () => {
  const link = async (policy: string | null, row: string | null, home: string | null) =>
    (await db.admin<{ l: string | null }>('select private.travel_link_for($1, $2, $3) as l', [policy, row, home]))[0]!.l;

  it('gives the row page for deep_link, falling back to the home page', async () => {
    expect(await link('deep_link', 'https://a.example.test/page', 'https://a.example.test')).toBe('https://a.example.test/page');
    expect(await link('deep_link', null, 'https://a.example.test')).toBe('https://a.example.test');
  });

  it('gives only the home page for home_page_only', async () => {
    expect(await link('home_page_only', 'https://a.example.test/page', 'https://a.example.test')).toBe('https://a.example.test');
    expect(await link('home_page_only', 'https://a.example.test/page', null)).toBeNull();
  });

  it('gives no link for name_only, a missing policy or an unknown policy', async () => {
    for (const p of ['name_only', null, 'anything_else']) {
      expect(await link(p, 'https://a.example.test/page', 'https://a.example.test')).toBeNull();
    }
  });
});

describe('destinations list', () => {
  it('lists active destinations by name with their place details', async () => {
    const list = (await doc('travel_destinations_list()')) as unknown as Json[];
    expect(list.map((d) => d.name)).toEqual(['Mockburg', 'Testville']);
    expect(list.find((d) => d.id === nulltown)).toBeUndefined();
    const t = list.find((d) => d.id === testville)!;
    expect(t).toMatchObject({
      slug: 'testville', name: 'Testville', kind: 'city', city: 'Testville', region: 'Fixture Region',
      country_code: 'ZZ', country_name: 'Testland', currency_code: 'XTS', gateway_airport_iata: 'TST',
      tags: ['beach', 'fixture'], popular_months: [1, 12],
    });
    expect(Object.keys(t).sort()).toEqual(['city', 'country_code', 'country_name', 'coverage', 'currency_code',
      'gateway_airport_iata', 'id', 'kind', 'name', 'popular_months', 'region', 'slug', 'tags']);
  });

  it('reports coverage as verified, unverified, reference only or none', async () => {
    const list = (await doc('travel_destinations_list()')) as unknown as Json[];
    expect(list.find((d) => d.id === testville)!.coverage).toEqual({
      accommodation: 'verified',        // one verified and one unverified typical figure
      food: 'unverified',               // one unverified figure; the retired one does not count
      local_transport: 'reference_only', // only an official maximum
      activities: 'none',               // the only row is under review
      entry_levy: 'none',               // the only row has expired
      visa: 'has_rows',
    });
    expect(list.find((d) => d.id === mockburg)!.coverage).toEqual({
      accommodation: 'none', food: 'none', local_transport: 'none', activities: 'none', entry_levy: 'none', visa: 'none',
    });
  });
});

describe('estimate inputs', () => {
  it('says not found for a missing, inactive or empty destination', async () => {
    expect(await sqlstate(doc('travel_estimate_inputs($1)', ['aaaaaaaa-0000-4000-8000-000000000001']))).toBe('P0002');
    expect(await sqlstate(doc('travel_estimate_inputs($1)', [nulltown]))).toBe('P0002');
    expect(await sqlstate(doc('travel_estimate_inputs($1)', [null]))).toBe('P0002');
  });

  it('returns the documented top-level shape', async () => {
    const d = await inputs();
    expect(Object.keys(d).sort()).toEqual(['benchmarks', 'country', 'currencies', 'data_version', 'destination',
      'freshness_targets', 'holidays', 'seasonal', 'sources', 'style_defaults', 'under_review', 'visa']);
    expect(d.data_version).toBe(1);
    expect(d.destination).toMatchObject({ id: testville, slug: 'testville', city: 'Testville', country_code: 'ZZ',
      currency_code: 'XTS', description: 'A made-up place for tests', timezone: 'Etc/UTC', latitude: 1.5, longitude: 2.5 });
    expect(d.country).toMatchObject({ code: 'ZZ', name: 'Testland', currency_code: 'XTS', secondary_currency_code: 'USD' });
    expect(d.freshness_targets).toMatchObject({ visa: 30, exchange_rates: 3, accommodation: 180 });
    expect(d.style_defaults).toEqual({
      budget: { accommodation: 'budget_hotel', food: 'local_restaurants', local_transport: 'public_transport' },
      comfort: { accommodation: 'standard_hotel', food: 'mid_range', local_transport: 'public_transport' },
      luxury: { accommodation: 'premium_hotel', food: 'premium_dining', local_transport: 'taxi' },
    });
  });

  it('serves only verified and unverified figures that have not expired', async () => {
    const { benchmarks } = await inputs();
    expect(benchmarks.map((b: Json) => `${b.category}/${b.subcategory}/${b.verification_status}`)).toEqual([
      'accommodation/budget_hotel/unverified', 'accommodation/standard_hotel/verified',
      'food/mid_range/unverified', 'local_transport/metro/verified',
    ]);
    const hotel = benchmarks.find((b: Json) => b.subcategory === 'standard_hotel');
    expect(hotel).toMatchObject({ amount_low_minor: 10000, amount_typical_minor: 20000, amount_high_minor: 30000,
      currency_code: 'XTS', unit_type: 'per_room_per_night', travel_style: 'any', applies_to: 'any', basis: 'observed',
      geo_scope: 'exact', season_from: null, season_to: null, source_id: srcDeep, observation_count: 1, valid_until: null });
    expect(Object.keys(hotel).sort()).toEqual(['amount_high_minor', 'amount_low_minor', 'amount_typical_minor', 'applies_to',
      'basis', 'category', 'created_at', 'currency_code', 'geo_scope', 'id', 'label', 'last_verified_at', 'link',
      'observation_count', 'occupancy', 'season_from', 'season_to', 'source_id', 'subcategory', 'travel_style',
      'unit_type', 'valid_until', 'verification_status']);
    const ceiling = benchmarks.find((b: Json) => b.subcategory === 'metro');
    expect(ceiling).toMatchObject({ basis: 'ceiling', amount_typical_minor: null, amount_high_minor: 100 });
  });

  it('lists rows under review by category only, with no amounts', async () => {
    const d = await inputs();
    expect(d.under_review).toEqual([{ category: 'activities', subcategory: 'fixture_tower' }]);
    expect(JSON.stringify(d)).not.toContain('7000');
    expect(JSON.stringify(d)).not.toContain('Fixture Tower');
  });

  it('never leaks internal notes, override reasons or who entered a row', async () => {
    const text = JSON.stringify(await inputs());
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('internal_notes');
    expect(text).not.toContain('override_reason');
    expect(text).not.toContain('created_by');
    expect(text).not.toContain('verified_by');
    expect(text).not.toContain(user);
  });

  it('applies each link policy to benchmark links', async () => {
    const { benchmarks } = await inputs();
    const link = (sub: string) => benchmarks.find((b: Json) => b.subcategory === sub).link;
    expect(link('standard_hotel')).toBe('https://fixture-deep.example.test/rooms');   // deep_link: the row's page
    expect(link('budget_hotel')).toBe('https://fixture-deep.example.test');           // deep_link, no row page: home
    expect(link('mid_range')).toBe('https://fixture-home.example.test');              // home_page_only
    expect(link('metro')).toBeNull();                                                 // name_only
    expect(JSON.stringify(benchmarks)).not.toContain('/menu');
    expect(JSON.stringify(benchmarks)).not.toContain('/fares');
  });

  it('lists exactly the cited sources, and gives no address for a name-only source', async () => {
    const { sources } = await inputs();
    expect(sources.map((s: Json) => s.name)).toEqual(
      ['Fixture source fixture-deep', 'Fixture source fixture-home', 'Fixture source fixture-name']);
    const by = (id: string) => sources.find((s: Json) => s.id === id);
    expect(by(srcDeep)).toEqual({ id: srcDeep, name: 'Fixture source fixture-deep', source_type: 'official',
      licence: 'Fixture licence', attribution_text: 'Credit: fixture-deep', link_policy: 'deep_link',
      url: 'https://fixture-deep.example.test' });
    expect(by(srcHome).url).toBe('https://fixture-home.example.test');
    expect(by(srcName)).toMatchObject({ link_policy: 'name_only', url: null });
  });

  it('cuts the country visa address down to what its link policy allows', async () => {
    expect((await inputs()).country.visa_information_url).toBe('https://visa.example.test');   // home_page_only
    await db.admin(`update travel_countries set visa_link_policy = 'deep_link' where code = 'ZZ'`);
    expect((await inputs()).country.visa_information_url).toBe('https://visa.example.test/apply/tourist?step=1');
    await db.admin(`update travel_countries set visa_link_policy = 'name_only' where code = 'ZZ'`);
    expect((await inputs()).country.visa_information_url).toBeNull();
    await db.admin(`update travel_countries set visa_link_policy = 'home_page_only' where code = 'ZZ'`);
  });

  it('returns every currency used, plus INR and USD', async () => {
    const { currencies } = await inputs();
    expect(currencies).toEqual([
      { code: 'INR', minor_exponent: 2, symbol: '₹' }, { code: 'USD', minor_exponent: 2, symbol: '$' },
      { code: 'XTS', minor_exponent: 2, symbol: 'T$' },
    ]);
  });

  it('returns the season rows that exist and the holidays of the next 18 months', async () => {
    const d = await inputs();
    expect(d.seasonal).toEqual([
      { month: 1, season_type: 'peak', demand_level: 'high', mean_temp_c: 20.5, rainfall_mm: 10, climate_source_id: srcHome, last_verified_at: null },
      { month: 7, season_type: 'monsoon', demand_level: 'low', mean_temp_c: 28, rainfall_mm: 300, climate_source_id: null, last_verified_at: null },
    ]);
    expect(d.holidays).toHaveLength(1);
    expect(d.holidays[0]).toMatchObject({ name: 'Fixture Day', tentative: true, source_id: srcName });
    expect(d.holidays[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  describe('visa rows', () => {
    const row = async (type: string) => (await inputs()).visa.find((v: Json) => v.visa_type === type);

    it('returns rows for more than one passport and omits expired and retired rows', async () => {
      const { visa } = await inputs();
      expect(visa.map((v: Json) => `${v.passport_country}/${v.visa_type}`).sort()).toEqual(
        ['GB/row-home', 'GB/stale', 'IN/fresh', 'IN/row-tightens', 'IN/under-review', 'IN/unverified']);
    });

    it('shows the fees when the row is verified and was checked recently', async () => {
      const v = await row('fresh');
      expect(v).toMatchObject({ needs_confirmation: false, fee_minor: 1000, processing_fee_minor: 200,
        other_mandatory_fee_minor: 30, other_mandatory_fee_label: 'Fixture levy', fee_currency: 'XTS',
        entry_mode: 'e_visa', conditional: false, has_unquantified_extra: false, source_owner: 'Testland Immigration',
        verification_status: 'verified', source_id: srcDeep });
      expect(Object.keys(v).sort()).toEqual(['conditional', 'conditions_note', 'entries', 'entry_mode', 'fee_currency',
        'fee_minor', 'free_form_note', 'has_unquantified_extra', 'id', 'last_verified_at', 'link', 'needs_confirmation',
        'other_mandatory_fee_label', 'other_mandatory_fee_minor', 'passport_country', 'processing_fee_minor',
        'source_id', 'source_owner', 'stay_days', 'unquantified_extra_label', 'valid_from', 'valid_until',
        'validity_note', 'verification_status', 'visa_type']);
    });

    it('hides all three fees when the row is unverified, under review or checked more than 60 days ago', async () => {
      for (const type of ['unverified', 'under-review', 'stale']) {
        expect(await row(type), type).toMatchObject({ needs_confirmation: true, fee_minor: null,
          processing_fee_minor: null, other_mandatory_fee_minor: null, fee_currency: 'XTS' });
      }
      expect((await row('unverified')).conditional).toBe(true);
    });

    it('hides the fees of a verified row with no check date, and shows them at 59 days', async () => {
      await db.admin(`update travel_visa_info set last_verified_at = null where visa_type = 'fresh'`);
      expect(await row('fresh')).toMatchObject({ needs_confirmation: true, fee_minor: null });
      await db.admin(`update travel_visa_info set last_verified_at = now() - interval '59 days' where visa_type = 'fresh'`);
      expect(await row('fresh')).toMatchObject({ needs_confirmation: false, fee_minor: 1000 });
      await db.admin(`update travel_visa_info set last_verified_at = now() - interval '61 days' where visa_type = 'fresh'`);
      expect(await row('fresh')).toMatchObject({ needs_confirmation: true, fee_minor: null });
      await db.admin(`update travel_visa_info set last_verified_at = now() - interval '5 days' where visa_type = 'fresh'`);
    });

    it('lets a row tighten its source link policy but never loosen it', async () => {
      expect((await row('fresh')).link).toBe('https://fixture-deep.example.test/visa');   // source deep_link, no row policy
      expect((await row('row-home')).link).toBe('https://fixture-deep.example.test');     // row says home page only
      expect((await row('row-tightens')).link).toBeNull();                                // row says name only
      expect((await row('stale')).link).toBeNull();                                       // source name_only, row asks for deep_link
    });
  });
});

describe('latest rates', () => {
  it('serves the newest accepted rate per currency and ignores quarantined, voided and future-dated rows', async () => {
    await db.admin(`insert into exchange_rates (quote, rate, rate_date, source, status) values
      ('XAA', 2,   $1::date, 'fixture', 'accepted'),
      ('XAA', 3,   $2::date, 'fixture', 'accepted'),
      ('XAA', 300, $3::date, 'fixture', 'quarantined'),
      ('XAA', 9,   $4::date, 'fixture', 'accepted'),
      ('XAB', 4,   $2::date, 'fixture', 'accepted'),
      ('XAB', 5,   $3::date, 'fixture', 'voided'),
      ('XTS', 7,   $3::date, 'fixture', 'quarantined')`, [dayUtc(-3), dayUtc(-1), dayUtc(0), dayUtc(3)]);
    const d = await doc('travel_rates_latest()');
    expect(Object.keys(d).sort()).toEqual(['as_of', 'rates']);
    expect(Number.isNaN(Date.parse(d.as_of))).toBe(false);
    expect(d.rates).toEqual([
      { quote: 'XAA', rate: 3, rate_date: dayUtc(-1), source: 'fixture' },
      { quote: 'XAB', rate: 4, rate_date: dayUtc(-1), source: 'fixture' },
    ]);
  });

  it('serves a rate dated tomorrow (time zones), but not one dated the day after', async () => {
    await db.admin(`insert into exchange_rates (quote, rate, rate_date, source) values
      ('XAB', 6, $1::date, 'fixture'), ('XAB', 8, $2::date, 'fixture')`, [dayUtc(1), dayUtc(2)]);
    const { rates } = await doc('travel_rates_latest()');
    expect(rates.find((r: Json) => r.quote === 'XAB')).toMatchObject({ rate: 6, rate_date: dayUtc(1) });
  });
});

describe('storing a rates payload', () => {
  it('accepts a good payload and writes a log line', async () => {
    const r = await apply([rate('XCA', 2), rate('XCB', 5.25)]);
    expect(r).toEqual({ ok: true, accepted: 2, quarantined: 0, ignored: 0, rejected: 0, skipped_existing: 0 });
    expect(await rateRows('XCA')).toEqual([{ rate: 2, d: dayUtc(0), status: 'accepted', note: null, source: 'test_feed' }]);
    expect((await rateRows('XCB'))[0]).toMatchObject({ rate: 5.25, status: 'accepted' });
    expect(await lastLog()).toEqual({ job: 'rates:test_feed', status: 'ok', error_message: null,
      processed: 2, updated: 2, rejected: 0, done: true });
    const { rates } = await doc('travel_rates_latest()');
    expect(rates.find((x: Json) => x.quote === 'XCA')).toEqual({ quote: 'XCA', rate: 2, rate_date: dayUtc(0), source: 'test_feed' });
  });

  it('rejects a malformed payload whole: nothing is stored and the failure is logged', async () => {
    const good = rate('XCC', 2);
    const bad: unknown[] = [
      { not: 'a list' }, [], 'text', null, 42,
      [good, { ...good, base: 'USD' }],
      [good, { date: dayUtc(0), quote: 'XCC', rate: 2 }],                 // no base
      [good, { date: dayUtc(0), base: 'INR', quote: 'XCC' }],             // no rate
      [good, rate('XCC', 'abc')], [good, rate('XCC', '2.5')], [good, rate('XCC', null)],
      [good, { base: 'INR', quote: 'XCC', rate: 2 }],                     // no date
      [good, rate('XCC', 2, 'not-a-date')], [good, rate('XCC', 2, '2026-02-30')], [good, rate('XCC', 2, '2026-13-01')],
      [good, { date: dayUtc(0), base: 'INR', rate: 2 }],                  // no quote
      [good, 'text'],
    ];
    const before = await rateCount();
    for (const payload of bad) {
      const r = await apply(payload);
      expect(r, JSON.stringify(payload)).toMatchObject({ ok: false, accepted: 0, quarantined: 0, skipped_existing: 0 });
      expect(typeof r.error).toBe('string');
      expect((await lastLog()).status).toBe('failed');
    }
    expect(await rateCount()).toBe(before);
    expect(await rateRows('XCC')).toEqual([]);
    const log = await lastLog();
    expect(log).toMatchObject({ job: 'rates:test_feed', updated: 0, done: true });
    expect(log.error_message).toBeTruthy();
  });

  it('refuses a bad source name without raising', async () => {
    for (const source of ['Bad Source!', 'x', null]) {
      const r = await apply([rate('XCC', 2)], source as string);
      expect(r).toMatchObject({ ok: false, accepted: 0 });
    }
    expect(await rateRows('XCC')).toEqual([]);
    expect((await lastLog()).job).toBe('rates:invalid_source');
  });

  it('holds back a rate that is 100 times off while accepting the rest', async () => {
    const r = await apply([rate('XCA', 200, dayUtc(1)), rate('XCB', 5.3, dayUtc(1))]);
    expect(r).toEqual({ ok: true, accepted: 1, quarantined: 1, ignored: 0, rejected: 0, skipped_existing: 0 });
    const held = (await rateRows('XCA'))[1]!;
    expect(held).toMatchObject({ rate: 200, d: dayUtc(1), status: 'quarantined' });
    expect(held.note).toMatch(/last accepted rate/);
    expect((await rateRows('XCB'))[1]).toMatchObject({ rate: 5.3, status: 'accepted', note: null });
    expect(await lastLog()).toMatchObject({ status: 'partial', processed: 2, updated: 1, rejected: 1 });
    const { rates } = await doc('travel_rates_latest()');
    expect(rates.find((x: Json) => x.quote === 'XCA')).toMatchObject({ rate: 2, rate_date: dayUtc(0) });
    expect(rates.find((x: Json) => x.quote === 'XCB')).toMatchObject({ rate: 5.3, rate_date: dayUtc(1) });
  });

  it('judges the 10 percent limit against the last accepted rate, in both directions', async () => {
    await apply([rate('XCF', 100, dayUtc(-1))]);
    expect(await apply([rate('XCF', 110)])).toMatchObject({ accepted: 1, quarantined: 0 });          // exactly 10 %
    expect(await apply([rate('XCF', 97, dayUtc(1))])).toMatchObject({ accepted: 0, quarantined: 1 }); // 11.8 % below 110
    expect((await rateRows('XCF')).map((x) => x.status)).toEqual(['accepted', 'accepted', 'quarantined']);
  });

  it('allows 25 percent when the last accepted rate is more than 7 days old', async () => {
    await db.admin(`insert into exchange_rates (quote, rate, rate_date, source) values
      ('XCD', 10, $1::date, 'fixture'), ('XCE', 10, $2::date, 'fixture')`, [dayUtc(-20), dayUtc(-1)]);
    const r = await apply([rate('XCD', 12), rate('XCE', 12)]);       // both 20 % away
    expect(r).toMatchObject({ ok: true, accepted: 1, quarantined: 1 });
    expect((await rateRows('XCD'))[1]).toMatchObject({ rate: 12, status: 'accepted' });
    expect((await rateRows('XCE'))[1]).toMatchObject({ rate: 12, status: 'quarantined' });
    expect(await apply([rate('XCD', 20, dayUtc(-7))], 'other_feed')).toMatchObject({ accepted: 0, quarantined: 1 });
  });

  it('ignores an unknown currency and INR itself, and counts them', async () => {
    const r = await apply([rate('QQQ', 2), rate('INR', 1), rate('XCC', 3)]);
    expect(r).toEqual({ ok: true, accepted: 1, quarantined: 0, ignored: 2, rejected: 0, skipped_existing: 0 });
    expect(await rateRows('QQQ')).toEqual([]);
    expect(await lastLog()).toMatchObject({ status: 'ok', processed: 3, updated: 1 });
    await db.admin(`delete from exchange_rates where quote = 'XCC'`);
  });

  it('refuses a date 30 days old or 3 days ahead, and a rate that is not above zero', async () => {
    const before = await rateCount();
    const r = await apply([rate('XCC', 2, dayUtc(-30)), rate('XCC', 2, dayUtc(3)), rate('XCC', 0), rate('XCC', -2, dayUtc(-1)),
      rate('XCC', 1e15, dayUtc(-2))]);
    expect(r).toMatchObject({ ok: false, accepted: 0, quarantined: 0, rejected: 5, skipped_existing: 0 });
    expect(await rateCount()).toBe(before);
    expect((await lastLog()).status).toBe('failed');

    const mixed = await apply([rate('XCC', 2, dayUtc(-8)), rate('XCC', 2, dayUtc(2)), rate('XCC', 2, dayUtc(-7)), rate('XCC', 2.1, dayUtc(1))]);
    expect(mixed).toEqual({ ok: true, accepted: 2, quarantined: 0, ignored: 0, rejected: 2, skipped_existing: 0 });
    expect((await rateRows('XCC')).map((x) => x.d)).toEqual([dayUtc(-7), dayUtc(1)]);
    expect(await lastLog()).toMatchObject({ status: 'partial', rejected: 2 });
  });

  it('never rewrites a rate that is already stored', async () => {
    const r = await apply([rate('XCA', 2.05), rate('XCA', 2.01, dayUtc(-1))]);
    expect(r).toEqual({ ok: true, accepted: 1, quarantined: 0, ignored: 0, rejected: 0, skipped_existing: 1 });
    const today = (await rateRows('XCA')).filter((x) => x.d === dayUtc(0));
    expect(today).toEqual([{ rate: 2, d: dayUtc(0), status: 'accepted', note: null, source: 'test_feed' }]);

    // A quarantined row is not overwritten or released by a resend either.
    expect(await apply([rate('XCA', 2.02, dayUtc(1))])).toMatchObject({ ok: true, accepted: 0, skipped_existing: 1 });
    expect((await rateRows('XCA')).find((x) => x.d === dayUtc(1))).toMatchObject({ rate: 200, status: 'quarantined' });

    // The same pair sent twice in one payload is stored once.
    const twice = await apply([rate('XCB', 5.31), rate('XCB', 5.32)]);
    expect(twice).toMatchObject({ accepted: 0, skipped_existing: 2 });
  });
});
