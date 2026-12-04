-- ============================================================
-- Travel Cost Intelligence, phase 1: the administrator's functions
--
-- The cost database is looked after by app administrators (a row in
-- private.app_admins, nothing else). This file gives them everything the
-- admin screens need, so that no developer and no SQL is needed to add a
-- destination in a new country, enter a figure from an official page, review
-- readings, publish a figure, check a visa row, or import and export files:
--
--   admin_list / admin_export        read any part of the cost database
--   admin_save_destination           add or change a place (and its city)
--   admin_save_source                add or change a source
--   admin_save_benchmark             enter a figure directly
--   admin_verify_benchmark           "I checked this against the page"
--   admin_retire_benchmark           withdraw a figure
--   admin_add_observation            record one reading
--   admin_review_observation         approve or reject a reading
--   admin_publish_benchmark          turn approved readings into a figure
--   admin_save_visa_info / admin_verify_visa_info
--   admin_save_seasonal
--   admin_import_rows                load a whole file (all-or-nothing)
--   admin_coverage / admin_stale     what is missing, what needs re-checking
--   admin_release_rate / admin_void_rate
--   admin_review_contribution
--
-- Rules that hold for every function here:
--   * its first statement refuses anyone who is not an app administrator
--   * nothing is written to a table except through the loader's own
--     functions (private.travel_load, private.travel_put_benchmark), or by
--     changing a status; a published number is never edited in place
--   * every change to the cached destination data that users can see bumps
--     the data version, so the app re-reads its copy. Exchange rates are the
--     exception: they are read fresh, so releasing or voiding one bumps nothing
--   * amounts go in and out as ordinary decimals ("3000.50"), never minor units
--
-- Nothing here holds a price, and no existing table or function is changed.
-- ============================================================

-- ---------- Small helpers (not callable by any API role) ----------

-- Minor units back to decimal text: 300050 in a 2-decimal currency -> "3000.50".
-- The exact reverse of private.travel_to_minor, so an export can be re-imported.
create or replace function private.travel_from_minor(p_minor bigint, p_currency text) returns text
language sql stable security definer set search_path = '' as $$
  select round(p_minor::numeric / power(10::numeric, cu.minor_exponent::integer), cu.minor_exponent::integer)::text
  from public.currencies cu
  where cu.code = p_currency;
$$;

-- Text to uuid without a raw cast error. Empty -> null.
create or replace function private.travel_admin_uuid(p_text text, p_label text) returns uuid
language plpgsql immutable security definer set search_path = '' as $$
declare t text := lower(btrim(coalesce(p_text, '')));
begin
  if t = '' then return null; end if;
  if t !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception '% is not a valid id', p_label using errcode = '22023';
  end if;
  return t::uuid;
end;
$$;

-- One row through the loader. The loader reports mistakes in its result; a
-- single-row save turns the first one into an ordinary "invalid input" error.
create or replace function private.travel_load_one(p_kind text, p_row jsonb, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare res jsonb;
begin
  if p_row is null or jsonb_typeof(p_row) <> 'object' then
    raise exception 'The details must be a set of named values' using errcode = '22023';
  end if;
  res := private.travel_load(p_kind, jsonb_build_array(p_row), p_actor);
  if not coalesce((res ->> 'ok')::boolean, false) then
    raise exception '%', coalesce(regexp_replace(res -> 'errors' -> 0 ->> 'message', '^row [0-9]+: ', ''), 'The details are not valid')
      using errcode = '22023';
  end if;
  return res;
end;
$$;

-- ---------- Lists ----------
-- admin_list(p_kind, p_filter, p_page) returns { rows: [...], total, page, page_size: 100 }.
-- p_kind is one of: destinations, cities, countries, currencies, sources, benchmarks (every status, with
--   internal notes and decimal amounts), benchmark_history, observations, visa, seasonal, holidays, rates,
--   refresh_logs, contributions (never shows who contributed or for which trip).
-- p_filter keys, all optional; a key a kind does not use is ignored:
--   destination_id  destinations, benchmarks, benchmark_history, observations, visa (the destination's country),
--                   seasonal, contributions
--   status          destinations (active | inactive), benchmarks, observations, visa, rates, refresh_logs, contributions
--   category        benchmarks, observations
--   source_id       sources, benchmarks, observations, visa, holidays, refresh_logs
--   benchmark_id    benchmark_history, observations
--   search          plain text looked for in the names of the row (not a pattern)
-- One fixed statement per kind; nothing is built from the caller's text.
create or replace function public.admin_list(p_kind text, p_filter jsonb default '{}'::jsonb, p_page integer default 1)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  f        jsonb;
  f_dest   uuid;
  f_src    uuid;
  f_bench  uuid;
  f_status text;
  f_cat    text;
  f_search text;
  v_page   integer;
  off      integer;
  v_total  bigint;
  v_rows   jsonb;
begin
  perform private.require_app_admin();

  f := coalesce(p_filter, '{}'::jsonb);
  if jsonb_typeof(f) <> 'object' then
    raise exception 'The filter must be a set of named values' using errcode = '22023';
  end if;
  v_page := coalesce(p_page, 1);
  if v_page < 1 or v_page > 100000 then
    raise exception 'The page number is not valid' using errcode = '22023';
  end if;
  off := (v_page - 1) * 100;
  f_dest   := private.travel_admin_uuid(f ->> 'destination_id', 'destination_id');
  f_src    := private.travel_admin_uuid(f ->> 'source_id', 'source_id');
  f_bench  := private.travel_admin_uuid(f ->> 'benchmark_id', 'benchmark_id');
  f_status := lower(nullif(btrim(left(coalesce(f ->> 'status', ''), 40)), ''));
  f_cat    := lower(nullif(btrim(left(coalesce(f ->> 'category', ''), 40)), ''));
  f_search := lower(nullif(btrim(left(coalesce(f ->> 'search', ''), 80)), ''));

  if p_kind = 'destinations' then
    with f1 as (
      select d.id, d.slug, d.name, d.kind, d.description, d.gateway_airport_iata, d.popular_months, d.tags, d.active,
             d.city_id, ci.name as city_name, ci.region, ci.geonames_id as city_geonames_id, ci.latitude, ci.longitude,
             ci.timezone, ci.country_code, co.name as country_name, co.currency_code, d.created_at, d.updated_at
      from public.travel_destinations d
      join public.travel_cities ci on ci.id = d.city_id
      join public.travel_countries co on co.code = ci.country_code
      where (f_dest is null or d.id = f_dest)
        and (f_status is null or d.active = (f_status = 'active'))
        and (f_search is null or position(f_search in lower(concat_ws(' ', d.name, d.slug, ci.name, co.name))) > 0)
    ), pg as (select f1.*, row_number() over (order by lower(f1.name), f1.slug) as ord from f1)
    select (select count(*) from f1),
           coalesce((select jsonb_agg(to_jsonb(pg) - 'ord' order by pg.ord) from pg where pg.ord > off and pg.ord <= off + 100), '[]'::jsonb)
    into v_total, v_rows;

  elsif p_kind = 'cities' then
    with f1 as (
      select ci.id, ci.country_code, co.name as country_name, ci.name, ci.region, ci.latitude, ci.longitude, ci.timezone,
             ci.geonames_id, ci.destination_type, ci.created_at, ci.updated_at
      from public.travel_cities ci
      join public.travel_countries co on co.code = ci.country_code
      where f_search is null or position(f_search in lower(concat_ws(' ', ci.name, ci.region, co.name, ci.country_code))) > 0
    ), pg as (select f1.*, row_number() over (order by f1.country_code, lower(f1.name), f1.id) as ord from f1)
    select (select count(*) from f1),
           coalesce((select jsonb_agg(to_jsonb(pg) - 'ord' order by pg.ord) from pg where pg.ord > off and pg.ord <= off + 100), '[]'::jsonb)
    into v_total, v_rows;

  elsif p_kind = 'countries' then
    with f1 as (
      select co.code, co.name, co.currency_code, co.secondary_currency_code, co.continent, co.visa_information_url,
             co.visa_link_policy, co.updated_at
      from public.travel_countries co
      where f_search is null or position(f_search in lower(concat_ws(' ', co.name, co.code, co.continent))) > 0
    ), pg as (select f1.*, row_number() over (order by lower(f1.name), f1.code) as ord from f1)
    select (select count(*) from f1),
           coalesce((select jsonb_agg(to_jsonb(pg) - 'ord' order by pg.ord) from pg where pg.ord > off and pg.ord <= off + 100), '[]'::jsonb)
    into v_total, v_rows;

  elsif p_kind = 'currencies' then
    with f1 as (
      select cu.code, cu.name, cu.minor_exponent, cu.symbol, cu.updated_at
      from public.currencies cu
      where f_search is null or position(f_search in lower(concat_ws(' ', cu.name, cu.code))) > 0
    ), pg as (select f1.*, row_number() over (order by f1.code) as ord from f1)
    select (select count(*) from f1),
           coalesce((select jsonb_agg(to_jsonb(pg) - 'ord' order by pg.ord) from pg where pg.ord > off and pg.ord <= off + 100), '[]'::jsonb)
    into v_total, v_rows;

  elsif p_kind = 'sources' then
    with f1 as (
      select s.id, s.slug, s.name, s.source_type, s.url, s.licence, s.commercial_use_allowed, s.reuse_basis,
             s.attribution_text, s.link_policy, s.reliability, s.licence_checked_at, s.notes, s.created_at, s.updated_at
      from public.travel_data_sources s
      where (f_src is null or s.id = f_src)
        and (f_search is null or position(f_search in lower(concat_ws(' ', s.name, s.slug, s.source_type))) > 0)
    ), pg as (select f1.*, row_number() over (order by lower(f1.name), f1.slug) as ord from f1)
    select (select count(*) from f1),
           coalesce((select jsonb_agg(to_jsonb(pg) - 'ord' order by pg.ord) from pg where pg.ord > off and pg.ord <= off + 100), '[]'::jsonb)
    into v_total, v_rows;

  elsif p_kind = 'benchmarks' then
    with f1 as (
      select b.*, d.slug as destination_slug, d.name as destination_name,
             s.slug as source_slug, s.name as source_name, s.source_type,
             private.travel_from_minor(b.amount_low_minor, b.currency_code) as amount_low,
             private.travel_from_minor(b.amount_typical_minor, b.currency_code) as amount_typical,
             private.travel_from_minor(b.amount_high_minor, b.currency_code) as amount_high
      from public.travel_cost_benchmarks b
      join public.travel_destinations d on d.id = b.destination_id
      join public.travel_data_sources s on s.id = b.source_id
      where (f_dest is null or b.destination_id = f_dest)
        and (f_status is null or b.verification_status = f_status)
        and (f_cat is null or b.category = f_cat)
        and (f_src is null or b.source_id = f_src)
        and (f_search is null or position(f_search in lower(concat_ws(' ', d.name, d.slug, b.subcategory, b.label, s.name))) > 0)
    ), pg as (select f1.*, row_number() over (order by f1.destination_slug, f1.category, f1.subcategory,
                                                       (f1.verification_status = 'retired'), f1.created_at desc, f1.id) as ord from f1)
    select (select count(*) from f1),
           coalesce((select jsonb_agg(to_jsonb(pg) - 'ord' order by pg.ord) from pg where pg.ord > off and pg.ord <= off + 100), '[]'::jsonb)
    into v_total, v_rows;

  elsif p_kind = 'benchmark_history' then
    with f1 as (
      select h.id, h.benchmark_id, h.action, h.old_row, h.new_row, h.actor, h.import_batch, h.at
      from public.travel_benchmark_history h
      where (f_bench is null or h.benchmark_id = f_bench)
        and (f_dest is null or h.new_row ->> 'destination_id' = f_dest::text)
    ), pg as (select f1.*, row_number() over (order by f1.at desc, f1.id desc) as ord from f1)
    select (select count(*) from f1),
           coalesce((select jsonb_agg(to_jsonb(pg) - 'ord' order by pg.ord) from pg where pg.ord > off and pg.ord <= off + 100), '[]'::jsonb)
    into v_total, v_rows;

  elsif p_kind = 'observations' then
    with f1 as (
      select o.*, d.slug as destination_slug, d.name as destination_name,
             s.slug as source_slug, s.name as source_name, s.source_type,
             private.travel_from_minor(o.original_amount_minor, o.original_currency) as amount,
             private.travel_from_minor(o.original_low_minor, o.original_currency) as amount_low,
             private.travel_from_minor(o.original_high_minor, o.original_currency) as amount_high
      from public.travel_price_observations o
      join public.travel_destinations d on d.id = o.destination_id
      join public.travel_data_sources s on s.id = o.source_id
      where (f_dest is null or o.destination_id = f_dest)
        and (f_status is null or o.status = f_status)
        and (f_cat is null or o.category = f_cat)
        and (f_src is null or o.source_id = f_src)
        and (f_bench is null or o.benchmark_id = f_bench)
        and (f_search is null or position(f_search in lower(concat_ws(' ', d.name, d.slug, o.subcategory, o.label, s.name))) > 0)
    ), pg as (select f1.*, row_number() over (order by f1.created_at desc, f1.id desc) as ord from f1)
    select (select count(*) from f1),
           coalesce((select jsonb_agg(to_jsonb(pg) - 'ord' order by pg.ord) from pg where pg.ord > off and pg.ord <= off + 100), '[]'::jsonb)
    into v_total, v_rows;

  elsif p_kind = 'visa' then
    with f1 as (
      select v.*, co.name as destination_country_name, s.slug as source_slug, s.name as source_name,
             private.travel_from_minor(v.fee_minor, v.fee_currency) as fee,
             private.travel_from_minor(v.processing_fee_minor, v.fee_currency) as processing_fee,
             private.travel_from_minor(v.other_mandatory_fee_minor, v.fee_currency) as other_mandatory_fee
      from public.travel_visa_info v
      join public.travel_countries co on co.code = v.destination_country
      join public.travel_data_sources s on s.id = v.source_id
      where (f_status is null or v.verification_status = f_status)
        and (f_src is null or v.source_id = f_src)
        and (f_dest is null or v.destination_country = (
              select ci.country_code from public.travel_destinations d
              join public.travel_cities ci on ci.id = d.city_id where d.id = f_dest))
        and (f_search is null or position(f_search in lower(concat_ws(' ', co.name, v.destination_country, v.passport_country, v.visa_type))) > 0)
    ), pg as (select f1.*, row_number() over (order by f1.destination_country, f1.passport_country,
                                                       f1.valid_from desc nulls last, f1.created_at desc, f1.id) as ord from f1)
    select (select count(*) from f1),
           coalesce((select jsonb_agg(to_jsonb(pg) - 'ord' order by pg.ord) from pg where pg.ord > off and pg.ord <= off + 100), '[]'::jsonb)
    into v_total, v_rows;

  elsif p_kind = 'seasonal' then
    with f1 as (
      select sd.destination_id, d.slug as destination_slug, d.name as destination_name, sd.month, sd.season_type,
             sd.demand_level, sd.mean_temp_c, sd.rainfall_mm, sd.climate_source_id, s.slug as climate_source_slug,
             sd.last_verified_at, sd.updated_at
      from public.travel_seasonal_data sd
      join public.travel_destinations d on d.id = sd.destination_id
      left join public.travel_data_sources s on s.id = sd.climate_source_id
      where (f_dest is null or sd.destination_id = f_dest)
        and (f_search is null or position(f_search in lower(concat_ws(' ', d.name, d.slug))) > 0)
    ), pg as (select f1.*, row_number() over (order by f1.destination_slug, f1.month) as ord from f1)
    select (select count(*) from f1),
           coalesce((select jsonb_agg(to_jsonb(pg) - 'ord' order by pg.ord) from pg where pg.ord > off and pg.ord <= off + 100), '[]'::jsonb)
    into v_total, v_rows;

  elsif p_kind = 'holidays' then
    with f1 as (
      select h.country_code, co.name as country_name, h.holiday_date, h.name, h.tentative, h.source_id,
             s.slug as source_slug, h.created_at
      from public.travel_public_holidays h
      join public.travel_countries co on co.code = h.country_code
      join public.travel_data_sources s on s.id = h.source_id
      where (f_src is null or h.source_id = f_src)
        and (f_search is null or position(f_search in lower(concat_ws(' ', h.name, co.name, h.country_code))) > 0)
    ), pg as (select f1.*, row_number() over (order by f1.country_code, f1.holiday_date, f1.name) as ord from f1)
    select (select count(*) from f1),
           coalesce((select jsonb_agg(to_jsonb(pg) - 'ord' order by pg.ord) from pg where pg.ord > off and pg.ord <= off + 100), '[]'::jsonb)
    into v_total, v_rows;

  elsif p_kind = 'rates' then
    with f1 as (
      select x.id, x.base, x.quote, x.rate, x.rate_date, x.source, x.status, x.status_note, x.retrieved_at
      from public.exchange_rates x
      where (f_status is null or x.status = f_status)
        and (f_search is null or position(f_search in lower(concat_ws(' ', x.quote, x.source))) > 0)
    ), pg as (select f1.*, row_number() over (order by f1.rate_date desc, f1.quote, f1.id desc) as ord from f1)
    select (select count(*) from f1),
           coalesce((select jsonb_agg(to_jsonb(pg) - 'ord' order by pg.ord) from pg where pg.ord > off and pg.ord <= off + 100), '[]'::jsonb)
    into v_total, v_rows;

  elsif p_kind = 'refresh_logs' then
    with f1 as (
      select l.id, l.source_id, l.job, l.started_at, l.completed_at, l.records_processed, l.records_updated,
             l.records_rejected, l.status, l.error_message, l.actor
      from public.travel_refresh_logs l
      where (f_status is null or l.status = f_status)
        and (f_src is null or l.source_id = f_src)
        and (f_search is null or position(f_search in lower(l.job)) > 0)
    ), pg as (select f1.*, row_number() over (order by f1.started_at desc, f1.id desc) as ord from f1)
    select (select count(*) from f1),
           coalesce((select jsonb_agg(to_jsonb(pg) - 'ord' order by pg.ord) from pg where pg.ord > off and pg.ord <= off + 100), '[]'::jsonb)
    into v_total, v_rows;

  elsif p_kind = 'contributions' then
    -- Reviewed without knowing who contributed: no user id, no trip id.
    with f1 as (
      select c.id, c.destination_id, d.slug as destination_slug, d.name as destination_name, c.travel_month,
             c.travel_style, c.travellers, c.days, c.rooms, c.nights, c.accommodation_minor, c.food_minor,
             c.local_transport_minor, c.activities_minor, c.consent_version, c.status, c.flags, c.reviewed_at, c.created_at
      from public.travel_contributions c
      join public.travel_destinations d on d.id = c.destination_id
      where (f_dest is null or c.destination_id = f_dest)
        and (f_status is null or c.status = f_status)
    ), pg as (select f1.*, row_number() over (order by f1.created_at desc, f1.id) as ord from f1)
    select (select count(*) from f1),
           coalesce((select jsonb_agg(to_jsonb(pg) - 'ord' order by pg.ord) from pg where pg.ord > off and pg.ord <= off + 100), '[]'::jsonb)
    into v_total, v_rows;

  else
    raise exception 'Unknown kind of list: %', left(coalesce(p_kind, '(none)'), 40) using errcode = '22023';
  end if;

  return jsonb_build_object('rows', v_rows, 'total', v_total, 'page', v_page, 'page_size', 100);
end;
$$;

-- ---------- Exports ----------
-- admin_export(p_kind) returns { kind, columns: [header names in file order], rows: [{ header: text, ... }] }.
-- p_kind is one of the ten data files: currencies, countries, cities, destinations, sources, benchmarks,
-- observations, visa, seasonal, holidays. Every value is text in the data files' own format (an empty string
-- means "no value", lists are joined with "|", amounts are decimals), so the result can be written as a CSV
-- and loaded again (by the database owner with private.travel_load, or with admin_import_rows; an admin
-- import refuses a CHANGED figure from SplitPro research or community data). No spreadsheet guard and no
-- byte-order mark is added. What is left out on purpose: retired benchmarks and visa rows, rejected
-- observations (a re-import must not bring them back), and a benchmark held for review while the figure it
-- would replace is still live (the file has one row per key: the live one).
create or replace function public.admin_export(p_kind text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_cols text[];
  v_rows jsonb;
begin
  perform private.require_app_admin();

  if p_kind = 'currencies' then
    v_cols := array['code', 'name', 'minor_exponent', 'symbol'];
    select jsonb_agg(jsonb_build_object(
             'code', cu.code, 'name', cu.name, 'minor_exponent', cu.minor_exponent::text, 'symbol', coalesce(cu.symbol, ''))
           order by cu.code)
    into v_rows from public.currencies cu;

  elsif p_kind = 'countries' then
    v_cols := array['code', 'name', 'currency_code', 'secondary_currency_code', 'continent', 'visa_information_url',
                    'visa_link_policy'];
    select jsonb_agg(jsonb_build_object(
             'code', co.code, 'name', co.name, 'currency_code', co.currency_code,
             'secondary_currency_code', coalesce(co.secondary_currency_code::text, ''), 'continent', coalesce(co.continent, ''),
             'visa_information_url', coalesce(co.visa_information_url, ''), 'visa_link_policy', co.visa_link_policy)
           order by co.code)
    into v_rows from public.travel_countries co;

  elsif p_kind = 'cities' then
    v_cols := array['geonames_id', 'country_code', 'name', 'region', 'latitude', 'longitude', 'timezone', 'destination_type'];
    select jsonb_agg(jsonb_build_object(
             'geonames_id', coalesce(ci.geonames_id::text, ''), 'country_code', ci.country_code, 'name', ci.name,
             'region', coalesce(ci.region, ''), 'latitude', coalesce(ci.latitude::text, ''),
             'longitude', coalesce(ci.longitude::text, ''), 'timezone', coalesce(ci.timezone, ''),
             'destination_type', coalesce(ci.destination_type, ''))
           order by ci.country_code, lower(ci.name), ci.id)
    into v_rows from public.travel_cities ci;

  elsif p_kind = 'destinations' then
    v_cols := array['slug', 'name', 'kind', 'city_geonames_id', 'description', 'gateway_airport_iata', 'popular_months',
                    'tags', 'active'];
    select jsonb_agg(jsonb_build_object(
             'slug', d.slug, 'name', d.name, 'kind', d.kind, 'city_geonames_id', coalesce(ci.geonames_id::text, ''),
             'description', coalesce(d.description, ''), 'gateway_airport_iata', coalesce(d.gateway_airport_iata::text, ''),
             'popular_months', array_to_string(d.popular_months, '|'), 'tags', array_to_string(d.tags, '|'),
             'active', d.active::text)
           order by d.slug)
    into v_rows
    from public.travel_destinations d
    join public.travel_cities ci on ci.id = d.city_id;

  elsif p_kind = 'sources' then
    v_cols := array['slug', 'name', 'source_type', 'url', 'licence', 'commercial_use_allowed', 'reuse_basis',
                    'attribution_text', 'link_policy', 'reliability', 'licence_checked_at', 'notes'];
    select jsonb_agg(jsonb_build_object(
             'slug', s.slug, 'name', s.name, 'source_type', s.source_type, 'url', coalesce(s.url, ''),
             'licence', coalesce(s.licence, ''), 'commercial_use_allowed', s.commercial_use_allowed::text,
             'reuse_basis', s.reuse_basis, 'attribution_text', coalesce(s.attribution_text, ''),
             'link_policy', s.link_policy, 'reliability', s.reliability::text,
             'licence_checked_at', coalesce(s.licence_checked_at::text, ''), 'notes', coalesce(s.notes, ''))
           order by s.slug)
    into v_rows from public.travel_data_sources s;

  elsif p_kind = 'benchmarks' then
    v_cols := array['destination_slug', 'category', 'subcategory', 'label', 'travel_style', 'unit_type', 'amount_low',
                    'amount_typical', 'amount_high', 'currency_code', 'occupancy', 'applies_to', 'season_from',
                    'season_to', 'geo_scope', 'basis', 'source_slug', 'source_url', 'valid_until', 'override_reason',
                    'internal_notes', 'observed_on', 'source_edition', 'source_effective_date'];
    select jsonb_agg(jsonb_build_object(
             'destination_slug', d.slug, 'category', b.category, 'subcategory', b.subcategory, 'label', coalesce(b.label, ''),
             'travel_style', b.travel_style, 'unit_type', b.unit_type,
             'amount_low', coalesce(private.travel_from_minor(b.amount_low_minor, b.currency_code), ''),
             'amount_typical', coalesce(private.travel_from_minor(b.amount_typical_minor, b.currency_code), ''),
             'amount_high', coalesce(private.travel_from_minor(b.amount_high_minor, b.currency_code), ''),
             'currency_code', b.currency_code, 'occupancy', coalesce(b.occupancy::text, ''), 'applies_to', b.applies_to,
             'season_from', coalesce(b.season_from, ''), 'season_to', coalesce(b.season_to, ''),
             'geo_scope', b.geo_scope, 'basis', b.basis, 'source_slug', s.slug, 'source_url', coalesce(b.source_url, ''),
             'valid_until', coalesce(b.valid_until::text, ''), 'override_reason', coalesce(b.override_reason, ''),
             'internal_notes', coalesce(b.internal_notes, ''), 'observed_on', b.observed_on::text,
             'source_edition', coalesce(b.source_edition, ''),
             'source_effective_date', coalesce(b.source_effective_date::text, ''))
           order by d.slug, b.category, b.subcategory, b.travel_style, b.unit_type, b.applies_to, b.basis,
                    coalesce(b.season_from, ''), b.id)
    into v_rows
    from public.travel_cost_benchmarks b
    join public.travel_destinations d on d.id = b.destination_id
    join public.travel_data_sources s on s.id = b.source_id
    where b.verification_status in ('verified', 'unverified')
       or (b.verification_status = 'needs_review' and not exists (
             select 1 from public.travel_cost_benchmarks l
             where l.destination_id = b.destination_id and l.category = b.category and l.subcategory = b.subcategory
               and l.travel_style = b.travel_style and l.unit_type = b.unit_type and l.applies_to = b.applies_to
               and l.basis = b.basis
               and coalesce(l.season_from, '') = coalesce(b.season_from, '')
               and coalesce(l.season_to, '') = coalesce(b.season_to, '')
               and l.verification_status in ('verified', 'unverified')));

  elsif p_kind = 'observations' then
    v_cols := array['destination_slug', 'category', 'subcategory', 'label', 'travel_style', 'unit_type', 'basis',
                    'applies_to', 'occupancy', 'amount', 'amount_low', 'amount_high', 'currency_code', 'source_slug',
                    'source_url', 'observed_on', 'season_from', 'season_to', 'notes', 'source_edition',
                    'source_effective_date'];
    select jsonb_agg(jsonb_build_object(
             'destination_slug', d.slug, 'category', o.category, 'subcategory', o.subcategory, 'label', coalesce(o.label, ''),
             'travel_style', o.travel_style, 'unit_type', o.unit_type, 'basis', o.basis, 'applies_to', o.applies_to,
             'occupancy', coalesce(o.occupancy::text, ''),
             'amount', coalesce(private.travel_from_minor(o.original_amount_minor, o.original_currency), ''),
             'amount_low', coalesce(private.travel_from_minor(o.original_low_minor, o.original_currency), ''),
             'amount_high', coalesce(private.travel_from_minor(o.original_high_minor, o.original_currency), ''),
             'currency_code', o.original_currency, 'source_slug', s.slug, 'source_url', coalesce(o.source_url, ''),
             'observed_on', o.observed_on::text, 'season_from', coalesce(o.season_from, ''),
             'season_to', coalesce(o.season_to, ''), 'notes', coalesce(o.notes, ''),
             'source_edition', coalesce(o.source_edition, ''),
             'source_effective_date', coalesce(o.source_effective_date::text, ''))
           order by o.id)
    into v_rows
    from public.travel_price_observations o
    join public.travel_destinations d on d.id = o.destination_id
    join public.travel_data_sources s on s.id = o.source_id
    where o.status <> 'rejected';

  elsif p_kind = 'visa' then
    v_cols := array['destination_country', 'passport_country', 'entry_mode', 'visa_type', 'fee', 'processing_fee',
                    'other_mandatory_fee', 'other_mandatory_fee_label', 'fee_currency', 'has_unquantified_extra',
                    'unquantified_extra_label', 'stay_days', 'entries', 'validity_note', 'conditional', 'conditions_note',
                    'free_form_note', 'valid_from', 'valid_until', 'source_slug', 'official_source_url', 'source_owner',
                    'link_policy', 'internal_notes', 'is_default'];
    select jsonb_agg(jsonb_build_object(
             'destination_country', v.destination_country, 'passport_country', v.passport_country,
             'entry_mode', v.entry_mode, 'visa_type', coalesce(v.visa_type, ''),
             'fee', coalesce(private.travel_from_minor(v.fee_minor, v.fee_currency), ''),
             'processing_fee', coalesce(private.travel_from_minor(v.processing_fee_minor, v.fee_currency), ''),
             'other_mandatory_fee', coalesce(private.travel_from_minor(v.other_mandatory_fee_minor, v.fee_currency), ''),
             'other_mandatory_fee_label', coalesce(v.other_mandatory_fee_label, ''),
             'fee_currency', coalesce(v.fee_currency::text, ''), 'has_unquantified_extra', v.has_unquantified_extra::text,
             'unquantified_extra_label', coalesce(v.unquantified_extra_label, ''),
             'stay_days', coalesce(v.stay_days::text, ''), 'entries', coalesce(v.entries, ''),
             'validity_note', coalesce(v.validity_note, ''), 'conditional', v.conditional::text,
             'conditions_note', coalesce(v.conditions_note, ''), 'free_form_note', coalesce(v.free_form_note, ''),
             'valid_from', coalesce(v.valid_from::text, ''), 'valid_until', coalesce(v.valid_until::text, ''),
             'source_slug', s.slug, 'official_source_url', coalesce(v.official_source_url, ''),
             'source_owner', coalesce(v.source_owner, ''), 'link_policy', coalesce(v.link_policy, ''),
             'internal_notes', coalesce(v.internal_notes, ''), 'is_default', v.is_default::text)
           order by v.destination_country, v.passport_country, v.entry_mode, v.conditional, v.valid_from nulls first, v.id)
    into v_rows
    from public.travel_visa_info v
    join public.travel_data_sources s on s.id = v.source_id
    where v.verification_status <> 'retired';

  elsif p_kind = 'seasonal' then
    v_cols := array['destination_slug', 'month', 'season_type', 'demand_level', 'mean_temp_c', 'rainfall_mm',
                    'climate_source_slug'];
    select jsonb_agg(jsonb_build_object(
             'destination_slug', d.slug, 'month', sd.month::text, 'season_type', coalesce(sd.season_type, ''),
             'demand_level', coalesce(sd.demand_level, ''), 'mean_temp_c', coalesce(sd.mean_temp_c::text, ''),
             'rainfall_mm', coalesce(sd.rainfall_mm::text, ''), 'climate_source_slug', coalesce(s.slug, ''))
           order by d.slug, sd.month)
    into v_rows
    from public.travel_seasonal_data sd
    join public.travel_destinations d on d.id = sd.destination_id
    left join public.travel_data_sources s on s.id = sd.climate_source_id;

  elsif p_kind = 'holidays' then
    v_cols := array['country_code', 'holiday_date', 'name', 'tentative', 'source_slug'];
    select jsonb_agg(jsonb_build_object(
             'country_code', h.country_code, 'holiday_date', h.holiday_date::text, 'name', h.name,
             'tentative', h.tentative::text, 'source_slug', s.slug)
           order by h.country_code, h.holiday_date, h.name)
    into v_rows
    from public.travel_public_holidays h
    join public.travel_data_sources s on s.id = h.source_id;

  else
    raise exception 'Unknown kind of data file: %', left(coalesce(p_kind, '(none)'), 40) using errcode = '22023';
  end if;

  return jsonb_build_object('kind', p_kind, 'columns', to_jsonb(v_cols), 'rows', coalesce(v_rows, '[]'::jsonb));
end;
$$;

-- ---------- Destinations ----------
-- admin_save_destination(p) creates the destination with this slug, or replaces its details. Returns its id.
-- p: { slug, name, kind? (city | region | island | country; default city), description?, gateway_airport_iata?,
--      popular_months? ([11, 12, 1] or "11|12|1"), tags? (["beach"] or "beach|family"), active? (default true),
--      city_id?   an existing city, OR
--      city?: { country_code, name, region?, latitude?, longitude?, timezone?, geonames_id?, destination_type? } }
-- When `city` is given and no city matches it (by geonames_id, else by country + name + region) the city is
-- created; a city that already exists is used as it is and not changed. A new destination needs city_id or
-- city; an existing one keeps its city when neither is given. Every country is already in travel_countries,
-- so a place in a new country needs nothing else.
create or replace function public.admin_save_destination(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid       uuid;
  v_slug    text;
  v_name    text;
  v_kind    text;
  v_desc    text;
  v_iata    text;
  v_months  integer[] := '{}';
  v_tags    text[] := '{}';
  v_active  boolean := true;
  v         text;
  c         jsonb;
  v_country text;
  v_cname   text;
  v_region  text;
  v_geo     text;
  v_city    uuid;
  old       public.travel_destinations;
  v_id      uuid;
begin
  perform private.require_app_admin();
  uid := auth.uid();
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'The destination details must be a set of named values' using errcode = '22023';
  end if;

  v_slug := lower(btrim(coalesce(p ->> 'slug', '')));
  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_slug) not between 2 and 60 then
    raise exception 'The slug must be 2 to 60 lower-case letters or digits, with single hyphens between words' using errcode = '22023';
  end if;
  v_name := private.clean_text(p ->> 'name', 'Name', 80);
  v_kind := lower(coalesce(nullif(btrim(p ->> 'kind'), ''), 'city'));
  v_desc := nullif(btrim(p ->> 'description'), '');
  v_iata := upper(nullif(btrim(p ->> 'gateway_airport_iata'), ''));

  -- Months: a list of numbers, or the data files' "11|12|1".
  if jsonb_typeof(p -> 'popular_months') = 'array' then
    if exists (select 1 from jsonb_array_elements(p -> 'popular_months') e
               where jsonb_typeof(e.value) <> 'number' or (e.value #>> '{}') !~ '^([1-9]|1[0-2])$') then
      raise exception 'popular_months must be month numbers from 1 to 12' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct q.m order by q.m), '{}') into v_months
    from (select (e.value #>> '{}')::integer as m from jsonb_array_elements(p -> 'popular_months') e) q;
  elsif jsonb_typeof(p -> 'popular_months') = 'string' and btrim(p ->> 'popular_months') <> '' then
    if (p ->> 'popular_months') !~ '^ *(0?[1-9]|1[0-2])( *\| *(0?[1-9]|1[0-2]))* *$' then
      raise exception 'popular_months must be month numbers from 1 to 12, separated by |' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct q.m order by q.m), '{}') into v_months
    from (select btrim(x)::integer as m from unnest(string_to_array(p ->> 'popular_months', '|')) x) q;
  elsif jsonb_typeof(p -> 'popular_months') not in ('null', 'string') then
    raise exception 'popular_months must be a list of month numbers' using errcode = '22023';
  end if;

  -- Tags: a list of words, or "beach|family".
  if jsonb_typeof(p -> 'tags') = 'array' then
    if exists (select 1 from jsonb_array_elements(p -> 'tags') e where jsonb_typeof(e.value) <> 'string') then
      raise exception 'tags must be a list of words' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct q.tg order by q.tg), '{}') into v_tags
    from (select lower(btrim(e.value #>> '{}')) as tg from jsonb_array_elements(p -> 'tags') e) q
    where q.tg <> '';
  elsif jsonb_typeof(p -> 'tags') = 'string' then
    select coalesce(array_agg(distinct q.tg order by q.tg), '{}') into v_tags
    from (select lower(btrim(x)) as tg from unnest(string_to_array(p ->> 'tags', '|')) x) q
    where q.tg <> '';
  elsif jsonb_typeof(p -> 'tags') <> 'null' then
    raise exception 'tags must be a list of words' using errcode = '22023';
  end if;
  if coalesce(array_length(v_tags, 1), 0) > 20 or exists (select 1 from unnest(v_tags) tg where char_length(tg) > 40) then
    raise exception 'At most 20 tags, each at most 40 characters' using errcode = '22023';
  end if;

  if jsonb_typeof(p -> 'active') = 'boolean' then
    v_active := (p -> 'active') = 'true'::jsonb;
  elsif jsonb_typeof(p -> 'active') = 'string' and lower(btrim(p ->> 'active')) in ('true', 'false') then
    v_active := lower(btrim(p ->> 'active')) = 'true';
  elsif jsonb_typeof(p -> 'active') <> 'null' then
    raise exception 'active must be true or false' using errcode = '22023';
  end if;

  select * into old from public.travel_destinations d where d.slug = v_slug for update;

  -- Which city the destination belongs to.
  if nullif(btrim(p ->> 'city_id'), '') is not null then
    v_city := private.travel_admin_uuid(p ->> 'city_id', 'city_id');
    if not exists (select 1 from public.travel_cities ci where ci.id = v_city) then
      raise exception 'City not found' using errcode = 'P0002';
    end if;
  elsif jsonb_typeof(p -> 'city') = 'object' then
    c := p -> 'city';
    v_country := upper(btrim(coalesce(c ->> 'country_code', '')));
    v_cname := private.clean_text(c ->> 'name', 'City name', 80);
    v_region := nullif(btrim(c ->> 'region'), '');
    v_geo := nullif(btrim(c ->> 'geonames_id'), '');
    if v_geo is not null and v_geo !~ '^[0-9]{1,15}$' then
      raise exception 'geonames_id must be a whole number' using errcode = '22023';
    end if;
    if v_geo is not null then
      select ci.id into v_city from public.travel_cities ci where ci.geonames_id = v_geo::bigint;
    end if;
    if v_city is null then
      select ci.id into v_city from public.travel_cities ci
      where ci.country_code = v_country and lower(btrim(ci.name)) = lower(v_cname)
        and lower(coalesce(btrim(ci.region), '')) = lower(coalesce(v_region, ''));
    end if;
    if v_city is null then
      -- A new city: the loader checks the country and the numbers, and stores it.
      perform private.travel_load_one('cities', c, uid);
      if v_geo is not null then
        select ci.id into v_city from public.travel_cities ci where ci.geonames_id = v_geo::bigint;
      else
        select ci.id into v_city from public.travel_cities ci
        where ci.country_code = v_country and lower(btrim(ci.name)) = lower(v_cname)
          and lower(coalesce(btrim(ci.region), '')) = lower(coalesce(v_region, ''));
      end if;
    end if;
  elsif jsonb_typeof(p -> 'city') not in ('null') then
    raise exception 'city must be a set of named values' using errcode = '22023';
  elsif old.id is not null then
    v_city := old.city_id;
  end if;
  if v_city is null then
    raise exception 'A new destination needs a city: give city_id, or city with at least country_code and name' using errcode = '22023';
  end if;

  if old.id is null then
    insert into public.travel_destinations
      (slug, city_id, name, kind, description, gateway_airport_iata, popular_months, tags, active, created_by)
    values (v_slug, v_city, v_name, v_kind, v_desc, v_iata, v_months, v_tags, v_active, uid)
    returning id into v_id;
    perform private.travel_bump_version();
  else
    v_id := old.id;
    if (old.city_id, old.name, old.kind, old.description, old.gateway_airport_iata::text, old.popular_months, old.tags, old.active)
       is distinct from (v_city, v_name, v_kind, v_desc, v_iata, v_months, v_tags, v_active) then
      update public.travel_destinations d set city_id = v_city, name = v_name, kind = v_kind, description = v_desc,
        gateway_airport_iata = v_iata, popular_months = v_months, tags = v_tags, active = v_active
      where d.id = old.id;
      perform private.travel_bump_version();
    end if;
  end if;
  return v_id;
exception
  when check_violation or not_null_violation or string_data_right_truncation then
    raise exception 'Some destination details are not valid (kind, airport code, description length or tags)' using errcode = '22023';
  when unique_violation then
    raise exception 'A destination or city with these details already exists' using errcode = '22023';
  when invalid_text_representation or invalid_datetime_format or numeric_value_out_of_range then
    raise exception 'A destination number is not valid' using errcode = '22023';
end;
$$;

-- ---------- Sources ----------
-- admin_save_source(p) creates the source with this slug, or replaces its details. Returns its id.
-- p uses the sources.csv keys: { slug, name, source_type, url?, licence?, commercial_use_allowed, reuse_basis,
--   attribution_text?, link_policy?, reliability?, licence_checked_at?, notes? }
-- Marking a source as not usable commercially withdraws every figure that rests on it, in the same step.
create or replace function public.admin_save_source(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid  uuid;
  v_id uuid;
begin
  perform private.require_app_admin();
  uid := auth.uid();
  perform private.travel_load_one('sources', p, uid);
  select s.id into v_id from public.travel_data_sources s where s.slug = lower(btrim(p ->> 'slug'));
  if v_id is null then raise exception 'The source could not be saved' using errcode = '22023'; end if;
  return v_id;
end;
$$;

-- ---------- Benchmarks (published figures) ----------
-- admin_save_benchmark(p) enters a figure directly. Returns { id, action: inserted | replaced | unchanged,
--   status: unverified | needs_review, flags: [...], retired }.
-- p uses the benchmarks.csv keys, with decimal amounts:
--   { destination_slug, category, subcategory, label?, travel_style?, unit_type, amount_low?, amount_typical?,
--     amount_high?, currency_code, occupancy?, applies_to?, season_from?, season_to?, geo_scope?, basis?,
--     source_slug, source_url?, valid_until?, override_reason?, internal_notes?,
--     observed_on? (the date the page was read; today when not given), source_edition?, source_effective_date? }
-- A changed figure never edits the old row: a new row is inserted and the old one retired. The quality checks
-- run every time; a figure they question is held as needs_review BESIDE the live figure, which users keep
-- seeing, until it is verified with a reason (admin_verify_benchmark) or saved again with override_reason.
-- A figure from SplitPro research or community data cannot be typed in: it is published from approved
-- readings (admin_publish_benchmark). The refusal comes from private.travel_put_benchmark.
create or replace function public.admin_save_benchmark(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  perform private.require_app_admin();
  uid := auth.uid();
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'The figure must be a set of named values' using errcode = '22023';
  end if;
  return private.travel_put_benchmark(p, uid, null, 'direct');
end;
$$;

-- admin_verify_benchmark(p_id, p_page_checked, p_override_reason): "I have checked this figure against its page."
-- Records who and when. p_page_checked, when given, is the https address of the page that was read; it is
-- stored as verified_page_url (admin only) and never replaces the figure's own link.
-- A figure held for review can only be verified with a reason (p_override_reason, at most 300 characters,
-- or one already stored on the row). Accepting it this way is the moment the old live figure with the same
-- key is retired. Refused for a retired figure.
create or replace function public.admin_verify_benchmark(p_id uuid, p_page_checked text default null,
                                                         p_override_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid      uuid;
  v_url    text;
  v_reason text;
  b        public.travel_cost_benchmarks;
begin
  perform private.require_app_admin();
  uid := auth.uid();
  v_url := nullif(btrim(coalesce(p_page_checked, '')), '');
  if v_url is not null and (v_url !~ '^https://' or char_length(v_url) > 500) then
    raise exception 'The page checked must be an https:// address of at most 500 characters' using errcode = '22023';
  end if;
  v_reason := nullif(btrim(coalesce(p_override_reason, '')), '');
  if char_length(v_reason) > 300 then
    raise exception 'The reason is too long (max 300 characters)' using errcode = '22023';
  end if;
  select * into b from public.travel_cost_benchmarks t where t.id = p_id for update;
  if b.id is null then raise exception 'Figure not found' using errcode = 'P0002'; end if;
  if b.verification_status = 'retired' then
    raise exception 'A retired figure cannot be verified' using errcode = '22023';
  end if;
  if b.verification_status = 'needs_review' then
    if coalesce(v_reason, b.override_reason) is null then
      raise exception 'This figure is held for review; give the reason it is right to verify it' using errcode = '22023';
    end if;
    -- The held figure takes over: the one it replaces is retired now, not before.
    update public.travel_cost_benchmarks l
      set verification_status = 'retired', retired_at = now()
    where l.destination_id = b.destination_id and l.category = b.category and l.subcategory = b.subcategory
      and l.travel_style = b.travel_style and l.unit_type = b.unit_type and l.applies_to = b.applies_to
      and l.basis = b.basis
      and coalesce(l.season_from, '') = coalesce(b.season_from, '')
      and coalesce(l.season_to, '') = coalesce(b.season_to, '')
      and l.verification_status in ('verified', 'unverified');
  end if;
  update public.travel_cost_benchmarks t
    set verification_status = 'verified', verified_by = uid, last_verified_at = now(),
        verified_page_url = coalesce(v_url, t.verified_page_url),
        override_reason = coalesce(v_reason, t.override_reason)
  where t.id = p_id;
  perform private.travel_bump_version();
end;
$$;

-- admin_retire_benchmark(p_id, p_reason): withdraws a figure. The row stays (history), users stop seeing it.
-- The reason (required, at most 200 characters) is added to the row's internal notes.
create or replace function public.admin_retire_benchmark(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_reason text;
  b        public.travel_cost_benchmarks;
begin
  perform private.require_app_admin();
  v_reason := private.clean_text(p_reason, 'Reason', 200);
  select * into b from public.travel_cost_benchmarks t where t.id = p_id for update;
  if b.id is null then raise exception 'Figure not found' using errcode = 'P0002'; end if;
  if b.verification_status = 'retired' then
    raise exception 'This figure is already retired' using errcode = '22023';
  end if;
  update public.travel_cost_benchmarks t
    set verification_status = 'retired', retired_at = now(),
        internal_notes = left(concat_ws(' | ', t.internal_notes, 'Retired: ' || v_reason), 500)
  where t.id = p_id;
  perform private.travel_bump_version();
end;
$$;

-- ---------- Observations (raw readings) ----------
-- admin_add_observation(p) records one reading and returns its id.
-- p uses the observations.csv keys, with decimal amounts:
--   { destination_slug, category, subcategory, label?, travel_style?, unit_type, basis?, applies_to?, occupancy?,
--     amount, amount_low?, amount_high?, currency_code, source_slug, source_url?, observed_on, season_from?,
--     season_to?, notes? }
-- It goes through the loader, so the quality checks run: a clean reading waits as 'pending', a doubtful one
-- as 'flagged'. Nothing is published by this. The same reading twice is refused.
create or replace function public.admin_add_observation(p jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  uid      uuid;
  v_before bigint;
  res      jsonb;
  v_id     bigint;
begin
  perform private.require_app_admin();
  uid := auth.uid();
  select coalesce(max(o.id), 0) into v_before from public.travel_price_observations o;
  res := private.travel_load_one('observations', p, uid);
  if coalesce((res ->> 'inserted')::integer, 0) = 0 then
    raise exception 'This reading is already stored' using errcode = '22023';
  end if;
  select o.id into v_id
  from public.travel_price_observations o
  join public.travel_destinations d on d.id = o.destination_id
  where o.id > v_before and o.created_by = uid
    and d.slug = lower(btrim(p ->> 'destination_slug'))
    and o.category = lower(btrim(p ->> 'category')) and o.subcategory = lower(btrim(p ->> 'subcategory'))
  order by o.id desc
  limit 1;
  if v_id is null then raise exception 'The reading could not be saved' using errcode = '22023'; end if;
  return v_id;
end;
$$;

-- admin_review_observation(p_id, p_decision, p_note): p_decision is approved or rejected.
-- Records who decided and when; the note (at most 200 characters) is added to the reading's notes.
-- Approving a flagged reading needs a note saying why it is right. A reading already used in a published
-- figure cannot be re-decided (retire the figure first).
create or replace function public.admin_review_observation(p_id bigint, p_decision text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid    uuid;
  v_note text;
  o      public.travel_price_observations;
begin
  perform private.require_app_admin();
  uid := auth.uid();
  if p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception 'The decision must be approved or rejected' using errcode = '22023';
  end if;
  v_note := nullif(btrim(coalesce(p_note, '')), '');
  if char_length(v_note) > 200 then
    raise exception 'The note is too long (max 200 characters)' using errcode = '22023';
  end if;
  select * into o from public.travel_price_observations t where t.id = p_id for update;
  if o.id is null then raise exception 'Reading not found' using errcode = 'P0002'; end if;
  if o.benchmark_id is not null and exists (
       select 1 from public.travel_cost_benchmarks b where b.id = o.benchmark_id and b.verification_status <> 'retired') then
    raise exception 'This reading is part of a published figure; retire the figure first' using errcode = '22023';
  end if;
  if p_decision = 'approved' and o.status = 'flagged' and v_note is null then
    raise exception 'This reading was flagged (%); approving it needs a note saying why it is right',
      array_to_string(o.flags, ', ') using errcode = '22023';
  end if;
  update public.travel_price_observations t
    set status = p_decision, reviewed_by = uid, reviewed_at = now(),
        notes = case when v_note is null then t.notes else left(concat_ws(' | ', t.notes, 'Review: ' || v_note), 500) end
  where t.id = p_id;
end;
$$;

-- admin_publish_benchmark(p) turns approved readings into a published figure.
-- p: { observation_ids: [1, 2, 3],      1 to 200 readings
--      override_reason?,                why the figure is right although a quality check questions it
--      source_slug?,                    needed only when the readings cite more than one source: the one to cite
--      source_url?, label?, geo_scope?, valid_until?, internal_notes?, source_edition?, source_effective_date? }
-- Returns { id, action, status, flags, retired, observation_count, readings }.
--   * every reading must be approved, and all must describe the same thing: destination, category, subcategory,
--     unit, travel style, applies-to, basis, currency and season range
--   * low = the lowest reading, typical = the middle one (median), high = the highest; one reading gives the
--     same number three times. An official maximum (basis ceiling) publishes its highest reading only
--   * research protocol: readings from SplitPro research need at least three approved readings from three
--     DIFFERENT pages (three distinct, non-empty source_url values). Community figures are refused outright
--     for now. An official or any other source may publish from one reading
--   * observation_count is counted here, never typed: the number of different (source, page) pairs
--   * observed_on is the newest reading's date; source_edition and source_effective_date are taken from the
--     readings when they all agree (or from p)
--   * the figure is written through the same door as every other (checks, replace-not-edit; a figure the
--     checks question is held beside the live one), arrives unverified, and the readings are linked to it
create or replace function public.admin_publish_benchmark(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid       uuid;
  ids       bigint[];
  n         integer;
  n_open    integer;
  n_keys    integer;
  n_sources integer;
  n_urls    integer;
  n_occ     integer;
  n_pages   integer;
  n_ed      integer;
  n_eff     integer;
  v_ed      text;
  v_eff     date;
  v_obs     date;
  v_min     bigint;
  v_max     bigint;
  v_med     bigint;
  v_count   integer;
  v_url     text;
  v_label   text;
  v_occ     smallint;
  o         public.travel_price_observations;
  v_slug    text;
  v_src     uuid;
  v_srcslug text;
  res       jsonb;
  v_bid     uuid;
begin
  perform private.require_app_admin();
  uid := auth.uid();
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'The details must be a set of named values' using errcode = '22023';
  end if;
  if jsonb_typeof(p -> 'observation_ids') is distinct from 'array' then
    raise exception 'observation_ids must be a list of 1 to 200 readings' using errcode = '22023';
  end if;
  if jsonb_array_length(p -> 'observation_ids') not between 1 and 200 then
    raise exception 'observation_ids must be a list of 1 to 200 readings' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p -> 'observation_ids') e
             where jsonb_typeof(e.value) <> 'number' or (e.value #>> '{}') !~ '^[0-9]{1,18}$') then
    raise exception 'observation_ids must be whole numbers' using errcode = '22023';
  end if;
  select array_agg(distinct (e.value #>> '{}')::bigint) into ids from jsonb_array_elements(p -> 'observation_ids') e;

  perform 1 from public.travel_price_observations t where t.id = any (ids) for update;

  select count(*), count(*) filter (where t.status <> 'approved'),
         count(distinct concat_ws(chr(31), t.destination_id::text, t.category, t.subcategory, t.unit_type, t.travel_style,
                                  t.applies_to, t.basis, t.original_currency::text, coalesce(t.season_from, ''),
                                  coalesce(t.season_to, ''))),
         count(distinct t.source_id), count(distinct coalesce(t.source_url, '')), count(distinct coalesce(t.occupancy, 0)),
         min(t.original_amount_minor), max(t.original_amount_minor),
         round((percentile_cont(0.5) within group (order by t.original_amount_minor::double precision))::numeric)::bigint,
         count(distinct concat_ws(chr(31), t.source_id::text, coalesce(t.source_url, ''))),
         min(t.source_url), min(t.label), min(t.occupancy),
         count(distinct nullif(btrim(t.source_url), '')), max(t.observed_on),
         count(distinct coalesce(t.source_edition, '')), min(t.source_edition),
         count(distinct coalesce(t.source_effective_date, date '0001-01-01')), min(t.source_effective_date)
  into n, n_open, n_keys, n_sources, n_urls, n_occ, v_min, v_max, v_med, v_count, v_url, v_label, v_occ,
       n_pages, v_obs, n_ed, v_ed, n_eff, v_eff
  from public.travel_price_observations t
  where t.id = any (ids);

  if n <> array_length(ids, 1) then
    raise exception 'A reading in the list was not found' using errcode = 'P0002';
  end if;
  if n_open > 0 then
    raise exception 'Every reading must be approved before it can be published' using errcode = '22023';
  end if;
  if n_keys > 1 then
    raise exception 'The readings do not describe the same thing (destination, category, subcategory, unit, style, applies-to, basis, currency and season must all match)'
      using errcode = '22023';
  end if;

  -- Research protocol.
  if exists (
       select 1 from public.travel_price_observations t
       join public.travel_data_sources s on s.id = t.source_id
       where t.id = any (ids) and s.source_type = 'community') then
    raise exception 'community figures are not open yet' using errcode = '22023';
  end if;
  if (n < 3 or n_pages < 3) and exists (
       select 1 from public.travel_price_observations t
       join public.travel_data_sources s on s.id = t.source_id
       where t.id = any (ids) and s.source_type = 'operator_research') then
    raise exception 'A figure from SplitPro research needs at least three readings from three different pages (each with its own source_url)'
      using errcode = '22023';
  end if;

  select * into o from public.travel_price_observations t where t.id = any (ids) order by t.id limit 1;
  select d.slug into v_slug from public.travel_destinations d where d.id = o.destination_id;

  -- Which source the figure cites.
  v_srcslug := lower(nullif(btrim(p ->> 'source_slug'), ''));
  if v_srcslug is not null then
    select s.id into v_src from public.travel_data_sources s
    where s.slug = v_srcslug
      and exists (select 1 from public.travel_price_observations t where t.id = any (ids) and t.source_id = s.id);
    if v_src is null then
      raise exception 'source_slug must be the source of one of the readings' using errcode = '22023';
    end if;
  elsif n_sources = 1 then
    select s.slug into v_srcslug from public.travel_data_sources s where s.id = o.source_id;
  else
    raise exception 'The readings cite more than one source; say which one the figure should cite (source_slug)' using errcode = '22023';
  end if;

  res := private.travel_put_benchmark(jsonb_strip_nulls(jsonb_build_object(
    'destination_slug', v_slug, 'category', o.category, 'subcategory', o.subcategory,
    'label', coalesce(nullif(btrim(p ->> 'label'), ''), v_label),
    'travel_style', o.travel_style, 'unit_type', o.unit_type,
    'amount_low', case when o.basis <> 'ceiling' then private.travel_from_minor(v_min, o.original_currency) end,
    'amount_typical', case when o.basis <> 'ceiling' then private.travel_from_minor(v_med, o.original_currency) end,
    'amount_high', private.travel_from_minor(v_max, o.original_currency),
    'currency_code', o.original_currency,
    'occupancy', case when n_occ = 1 then v_occ end,
    'applies_to', o.applies_to, 'season_from', o.season_from, 'season_to', o.season_to,
    'geo_scope', nullif(btrim(p ->> 'geo_scope'), ''), 'basis', o.basis, 'source_slug', v_srcslug,
    'source_url', coalesce(nullif(btrim(p ->> 'source_url'), ''), case when n_urls = 1 then v_url end),
    'valid_until', nullif(btrim(p ->> 'valid_until'), ''),
    'override_reason', nullif(btrim(p ->> 'override_reason'), ''),
    'internal_notes', nullif(btrim(p ->> 'internal_notes'), ''),
    'observed_on', v_obs::text,
    'source_edition', coalesce(nullif(btrim(p ->> 'source_edition'), ''), case when n_ed = 1 then v_ed end),
    'source_effective_date', coalesce(nullif(btrim(p ->> 'source_effective_date'), ''),
                                      case when n_eff = 1 then v_eff::text end))), uid, null, 'publish');

  v_bid := (res ->> 'id')::uuid;
  update public.travel_cost_benchmarks b set observation_count = v_count
  where b.id = v_bid and b.observation_count <> v_count;
  if found and res ->> 'action' = 'unchanged' then
    perform private.travel_bump_version();
  end if;
  update public.travel_price_observations t set benchmark_id = v_bid
  where t.id = any (ids) and t.benchmark_id is distinct from v_bid;

  return res || jsonb_build_object('observation_count', v_count, 'readings', n);
end;
$$;

-- ---------- Visa rows ----------
-- admin_save_visa_info(p) creates or changes one visa row and returns its id.
-- p uses the visa.csv keys, with decimal fees:
--   { destination_country, passport_country, entry_mode, visa_type?, fee?, processing_fee?, other_mandatory_fee?,
--     other_mandatory_fee_label?, fee_currency?, has_unquantified_extra?, unquantified_extra_label?, stay_days?,
--     entries?, validity_note?, conditional?, conditions_note?, free_form_note?, valid_from?, valid_until?,
--     source_slug, official_source_url?, source_owner?, link_policy?, internal_notes?, is_default? }
-- The row is found by destination_country + passport_country + visa_type + conditional + valid_from
-- (one live row per such key).
-- An empty fee means "not stated"; 0 means "stated as free". A changed row goes back to unverified:
-- it is no longer the row somebody checked.
create or replace function public.admin_save_visa_info(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid  uuid;
  v_id uuid;
begin
  perform private.require_app_admin();
  uid := auth.uid();
  perform private.travel_load_one('visa', p, uid);
  -- The loader has accepted every value, so these are safe to read back.
  select t.id into v_id
  from public.travel_visa_info t
  where t.destination_country = upper(btrim(p ->> 'destination_country'))
    and t.passport_country = upper(btrim(p ->> 'passport_country'))
    and coalesce(t.visa_type, '') = coalesce(nullif(btrim(p ->> 'visa_type'), ''), '')
    and t.conditional = (lower(coalesce(nullif(btrim(p ->> 'conditional'), ''), 'false')) in ('true', 't', 'yes', 'y', '1'))
    and t.valid_from is not distinct from nullif(btrim(p ->> 'valid_from'), '')::date
  order by (t.verification_status <> 'retired') desc, t.created_at desc
  limit 1;
  if v_id is null then raise exception 'The visa row could not be saved' using errcode = '22023'; end if;
  return v_id;
end;
$$;

-- admin_verify_visa_info(p_id): "I have checked this row against the official page." Records who and when.
-- Refused for a retired row.
create or replace function public.admin_verify_visa_info(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid;
  v   public.travel_visa_info;
begin
  perform private.require_app_admin();
  uid := auth.uid();
  select * into v from public.travel_visa_info t where t.id = p_id for update;
  if v.id is null then raise exception 'Visa row not found' using errcode = 'P0002'; end if;
  if v.verification_status = 'retired' then
    raise exception 'A retired visa row cannot be verified' using errcode = '22023';
  end if;
  update public.travel_visa_info t
    set verification_status = 'verified', verified_by = uid, last_verified_at = now()
  where t.id = p_id;
  perform private.travel_bump_version();
end;
$$;

-- ---------- Seasons ----------
-- admin_save_seasonal(p) sets one month's notes for a destination.
-- p uses the seasonal.csv keys: { destination_slug, month, season_type?, demand_level?, mean_temp_c?,
--   rainfall_mm?, climate_source_slug? }. Context only: no amount ever depends on it.
create or replace function public.admin_save_seasonal(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  perform private.require_app_admin();
  uid := auth.uid();
  perform private.travel_load_one('seasonal', p, uid);
end;
$$;

-- ---------- Imports ----------
-- admin_import_rows(p_kind, p_rows) loads a whole data file through the loader, with the admin recorded as
-- the person who ran it. p_kind: currencies | countries | cities | destinations | sources | benchmarks |
-- observations | visa | seasonal | holidays. p_rows: a list of objects keyed by the file's header names, all
-- values text. Returns the loader's report { ok, kind, processed, inserted, updated, unchanged, retired,
-- flagged, errors: [{ row, message }], batch }. All-or-nothing: if any row has a structural mistake nothing
-- is stored and ok is false. A row the quality checks question is imported held for review (the live figure
-- stays); every other imported figure arrives unverified. A new or changed figure whose source is SplitPro
-- research or community data is refused here: those are published from reviewed readings.
create or replace function public.admin_import_rows(p_kind text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  perform private.require_app_admin();
  uid := auth.uid();
  return private.travel_load(p_kind, p_rows, uid);
end;
$$;

-- ---------- Coverage ----------
-- admin_coverage() returns, for every active destination, sorted by name:
--   [{ destination_id, slug, name, country_code, international,
--      coverage: { accommodation, food, local_transport, activities, entry_levy, visa, flights } }]
-- Each value is one of:
--   "verified"     figures users are served exist, and every one has been verified
--   "unverified"   figures users are served exist, at least one not yet verified
--   "partial"      some figures are held for review, or only an official maximum (reference only) exists
--   "manual_only"  no figure; the user types their own
-- Expired figures (past valid_until) do not count. Visa looks at the current visa rows of the destination's
-- country, whatever the passport; `international` is false when the country is India, where no visa line is
-- shown at all. Flights are always "manual_only": there is no lawful free source of fares.
create or replace function public.admin_coverage() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_out jsonb;
begin
  perform private.require_app_admin();

  select coalesce(jsonb_agg(x.doc order by x.sort_name, x.slug), '[]'::jsonb) into v_out
  from (
    select lower(d.name) as sort_name, d.slug,
      jsonb_build_object(
        'destination_id', d.id, 'slug', d.slug, 'name', d.name, 'country_code', ci.country_code,
        'international', ci.country_code <> 'IN',
        'coverage', (
          select jsonb_object_agg(c.category, s.state)
          from unnest(array['accommodation', 'food', 'local_transport', 'activities', 'entry_levy']) as c (category)
          cross join lateral (
            select case
                     when count(*) filter (where b.basis <> 'ceiling' and b.verification_status in ('verified', 'unverified')) = 0
                       then case when count(*) > 0 then 'partial' else 'manual_only' end
                     when count(*) filter (where b.verification_status = 'needs_review') > 0 then 'partial'
                     when count(*) filter (where b.basis <> 'ceiling' and b.verification_status = 'unverified') = 0 then 'verified'
                     else 'unverified'
                   end as state
            from public.travel_cost_benchmarks b
            where b.destination_id = d.id and b.category = c.category
              and b.verification_status <> 'retired'
              and (b.valid_until is null or b.valid_until >= current_date)
          ) s
        ) || jsonb_build_object(
          'visa', (
            select case
                     when count(*) = 0 then 'manual_only'
                     when count(*) filter (where v.verification_status = 'needs_review') > 0 then 'partial'
                     when count(*) filter (where v.verification_status = 'unverified') = 0 then 'verified'
                     else 'unverified'
                   end
            from public.travel_visa_info v
            where v.destination_country = ci.country_code and v.verification_status <> 'retired'
              and (v.valid_until is null or v.valid_until >= current_date)),
          'flights', 'manual_only')
      ) as doc
    from public.travel_destinations d
    join public.travel_cities ci on ci.id = d.city_id
    where d.active
  ) x;

  return v_out;
end;
$$;

-- ---------- What needs re-checking ----------
-- admin_stale() returns { benchmarks: [...], visa: [...], sources: [...] }, most overdue first.
-- A row is stale when its last check is older than the re-check target in public.travel_freshness_targets.
--   benchmark: the last check is last_verified_at for a verified figure and observed_on (the date the page
--              was read) for every other; the target is the row's category, or 'ceiling' for an official
--              maximum
--   visa row:  last_verified_at, or created_at when nobody has verified it yet; target 'visa'. A visa row is
--              also listed from 14 days before its valid_until date (reason "ending_soon"), and after it
--   source:    licence_checked_at older than the 'source_licence' target (a source with no date is not listed)
-- Retired rows are never listed.
--   benchmarks: [{ id, destination_id, destination_slug, destination_name, category, subcategory, label, basis,
--                  verification_status, last_checked_at (a date), recheck_days, days_overdue }]
--   visa:       [{ id, destination_country, passport_country, entry_mode, visa_type, verification_status,
--                  last_checked_at, recheck_days, days_overdue, valid_until, days_until_end, reasons: [overdue, ending_soon] }]
--   sources:    [{ id, slug, name, licence_checked_at, recheck_days, days_overdue }]
create or replace function public.admin_stale() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_bench   jsonb;
  v_visa    jsonb;
  v_sources jsonb;
begin
  perform private.require_app_admin();

  select coalesce(jsonb_agg(to_jsonb(x) order by x.days_overdue desc, x.destination_slug, x.category, x.subcategory, x.id), '[]'::jsonb)
  into v_bench
  from (
    select b.id, b.destination_id, d.slug as destination_slug, d.name as destination_name, b.category, b.subcategory,
           b.label, b.basis, b.verification_status, c.checked_on as last_checked_at,
           t.recheck_days, (current_date - c.checked_on) - t.recheck_days as days_overdue
    from public.travel_cost_benchmarks b
    join public.travel_destinations d on d.id = b.destination_id
    join public.travel_freshness_targets t on t.category = case when b.basis = 'ceiling' then 'ceiling' else b.category end
    cross join lateral (
      select case when b.verification_status = 'verified' and b.last_verified_at is not null
                  then b.last_verified_at::date else b.observed_on end as checked_on
    ) c
    where b.verification_status <> 'retired'
      and current_date - c.checked_on > t.recheck_days
  ) x;

  select coalesce(jsonb_agg(to_jsonb(y) order by y.days_until_end nulls last, y.days_overdue desc, y.destination_country, y.id), '[]'::jsonb)
  into v_visa
  from (
    select v.id, v.destination_country, v.passport_country, v.entry_mode, v.visa_type, v.verification_status,
           coalesce(v.last_verified_at, v.created_at) as last_checked_at, t.recheck_days,
           (current_date - (coalesce(v.last_verified_at, v.created_at))::date) - t.recheck_days as days_overdue,
           v.valid_until, v.valid_until - current_date as days_until_end,
           array_remove(array[
             case when coalesce(v.last_verified_at, v.created_at) < now() - make_interval(days => t.recheck_days) then 'overdue' end,
             case when v.valid_until is not null and v.valid_until <= current_date + 14 then 'ending_soon' end], null) as reasons
    from public.travel_visa_info v
    join public.travel_freshness_targets t on t.category = 'visa'
    where v.verification_status <> 'retired'
      and (coalesce(v.last_verified_at, v.created_at) < now() - make_interval(days => t.recheck_days)
           or (v.valid_until is not null and v.valid_until <= current_date + 14))
  ) y;

  select coalesce(jsonb_agg(to_jsonb(z) order by z.days_overdue desc, z.slug), '[]'::jsonb)
  into v_sources
  from (
    select s.id, s.slug, s.name, s.licence_checked_at, t.recheck_days,
           (current_date - s.licence_checked_at) - t.recheck_days as days_overdue
    from public.travel_data_sources s
    join public.travel_freshness_targets t on t.category = 'source_licence'
    where s.licence_checked_at is not null
      and current_date - s.licence_checked_at > t.recheck_days
  ) z;

  return jsonb_build_object('benchmarks', v_bench, 'visa', v_visa, 'sources', v_sources);
end;
$$;

-- ---------- Exchange rates ----------
-- A stored rate is never rewritten; only its status changes, with a note saying why (required, max 300).
-- No rate is ever typed. Neither function changes the data version: rates are read fresh by the browser
-- (travel_rates_latest), not cached with the destination document.
-- admin_release_rate(p_id, p_note): a rate that was held back (quarantined) becomes accepted. This is how
-- the FIRST rate of a currency, which is always held for a cross-check, becomes the baseline.
create or replace function public.admin_release_rate(p_id bigint, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_note   text;
  v_status text;
begin
  perform private.require_app_admin();
  v_note := private.clean_text(p_note, 'Note', 300);
  select x.status into v_status from public.exchange_rates x where x.id = p_id for update;
  if v_status is null then raise exception 'Rate not found' using errcode = 'P0002'; end if;
  if v_status <> 'quarantined' then
    raise exception 'Only a rate that is held back can be released' using errcode = '22023';
  end if;
  update public.exchange_rates x set status = 'accepted', status_note = v_note where x.id = p_id;
end;
$$;

-- admin_void_rate(p_id, p_note): takes a rate out of use, whatever its status was.
create or replace function public.admin_void_rate(p_id bigint, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_note   text;
  v_status text;
begin
  perform private.require_app_admin();
  v_note := private.clean_text(p_note, 'Note', 300);
  select x.status into v_status from public.exchange_rates x where x.id = p_id for update;
  if v_status is null then raise exception 'Rate not found' using errcode = 'P0002'; end if;
  if v_status = 'voided' then
    raise exception 'This rate is already voided' using errcode = '22023';
  end if;
  update public.exchange_rates x set status = 'voided', status_note = v_note where x.id = p_id;
end;
$$;

-- ---------- Contributions ----------
-- admin_review_contribution(p_id, p_decision): p_decision is approved or rejected. Records who decided and
-- when. The admin never learns who contributed. Nothing is published by this.
create or replace function public.admin_review_contribution(p_id uuid, p_decision text) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  perform private.require_app_admin();
  uid := auth.uid();
  if p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception 'The decision must be approved or rejected' using errcode = '22023';
  end if;
  update public.travel_contributions c
    set status = p_decision, reviewed_by = uid, reviewed_at = now()
  where c.id = p_id;
  if not found then raise exception 'Contribution not found' using errcode = 'P0002'; end if;
end;
$$;

-- ---------- Privileges ----------
-- Helpers: no API role may call them.
revoke all on function private.travel_from_minor(bigint, text) from public, anon, authenticated;
revoke all on function private.travel_admin_uuid(text, text) from public, anon, authenticated;
revoke all on function private.travel_load_one(text, jsonb, uuid) from public, anon, authenticated;

-- Admin functions: callable by signed-in users, and each one refuses anyone who is not an app administrator.
revoke all on function public.admin_list(text, jsonb, integer) from public, anon;
grant execute on function public.admin_list(text, jsonb, integer) to authenticated;
revoke all on function public.admin_export(text) from public, anon;
grant execute on function public.admin_export(text) to authenticated;
revoke all on function public.admin_save_destination(jsonb) from public, anon;
grant execute on function public.admin_save_destination(jsonb) to authenticated;
revoke all on function public.admin_save_source(jsonb) from public, anon;
grant execute on function public.admin_save_source(jsonb) to authenticated;
revoke all on function public.admin_save_benchmark(jsonb) from public, anon;
grant execute on function public.admin_save_benchmark(jsonb) to authenticated;
revoke all on function public.admin_verify_benchmark(uuid, text, text) from public, anon;
grant execute on function public.admin_verify_benchmark(uuid, text, text) to authenticated;
revoke all on function public.admin_retire_benchmark(uuid, text) from public, anon;
grant execute on function public.admin_retire_benchmark(uuid, text) to authenticated;
revoke all on function public.admin_add_observation(jsonb) from public, anon;
grant execute on function public.admin_add_observation(jsonb) to authenticated;
revoke all on function public.admin_review_observation(bigint, text, text) from public, anon;
grant execute on function public.admin_review_observation(bigint, text, text) to authenticated;
revoke all on function public.admin_publish_benchmark(jsonb) from public, anon;
grant execute on function public.admin_publish_benchmark(jsonb) to authenticated;
revoke all on function public.admin_save_visa_info(jsonb) from public, anon;
grant execute on function public.admin_save_visa_info(jsonb) to authenticated;
revoke all on function public.admin_verify_visa_info(uuid) from public, anon;
grant execute on function public.admin_verify_visa_info(uuid) to authenticated;
revoke all on function public.admin_save_seasonal(jsonb) from public, anon;
grant execute on function public.admin_save_seasonal(jsonb) to authenticated;
revoke all on function public.admin_import_rows(text, jsonb) from public, anon;
grant execute on function public.admin_import_rows(text, jsonb) to authenticated;
revoke all on function public.admin_coverage() from public, anon;
grant execute on function public.admin_coverage() to authenticated;
revoke all on function public.admin_stale() from public, anon;
grant execute on function public.admin_stale() to authenticated;
revoke all on function public.admin_release_rate(bigint, text) from public, anon;
grant execute on function public.admin_release_rate(bigint, text) to authenticated;
revoke all on function public.admin_void_rate(bigint, text) from public, anon;
grant execute on function public.admin_void_rate(bigint, text) to authenticated;
revoke all on function public.admin_review_contribution(uuid, text) from public, anon;
grant execute on function public.admin_review_contribution(uuid, text) to authenticated;
