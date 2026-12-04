-- ============================================================
-- Travel Cost Intelligence, phase 1: what users read, and how exchange
-- rates get in
--
-- The travel reference tables cannot be read directly by any API role (see
-- 20261130001200). This file adds the only doors a signed-in user has:
--
--   travel_destinations_list()   the places SplitPro covers, and how well
--   travel_estimate_inputs(id)   everything the estimator needs for one place
--   travel_rates_latest()        the newest accepted exchange rate per currency
--
-- Each returns ONE JSON document, so the 1,000-row API cap never cuts a list
-- short. They hand out only what may be shown: figures that are published
-- (verified or unverified), never a row held for review, never internal
-- notes, never a link the source's link policy forbids, and never a visa fee
-- that is unverified or was last checked more than 60 days ago (the row is
-- still listed, with the official link, but the number is hidden).
--
-- It also adds private.travel_apply_rates(), the ONLY code that writes
-- exchange rates. It checks a whole payload before storing anything, sets
-- aside ("quarantines") the first rate ever seen for a currency and any rate
-- that looks wrong instead of serving it, never rewrites a stored number,
-- and always leaves a line in the refresh log. No API role can call it; a
-- later scheduled job and an admin button will.
--
-- Rates are read fresh by the browser and are not part of the cached
-- destination document, so nothing that happens to a rate (stored, released,
-- voided) changes travel_meta.data_version.
--
-- Nothing here changes an existing table or function.
-- ============================================================

-- ---------- Which link may be shown for a figure ----------
-- deep_link:      the row's own page (or the source's home page when the row has none)
-- home_page_only: the source's home page, never the row's page
-- name_only/null: no link at all
-- Anything unrecognised is treated as the strictest policy.
create or replace function private.travel_link_for(p_policy text, p_row_url text, p_home_url text) returns text
language sql immutable security definer set search_path = '' as $$
  select case p_policy
           when 'deep_link' then coalesce(p_row_url, p_home_url)
           when 'home_page_only' then p_home_url
           else null
         end;
$$;

-- ---------- Destinations and their coverage ----------
-- Returns a JSON array, sorted by name, of active destinations:
--   [{ id, slug, name, kind, city, region, country_code, country_name, currency_code,
--      gateway_airport_iata, tags, popular_months,
--      coverage: { accommodation, food, local_transport, activities, entry_levy, visa } }]
-- Each of the five category values is one of:
--   "verified"        a served, verified typical figure exists
--   "unverified"      typical figures exist, none verified
--   "reference_only"  only official-maximum (ceiling) rows exist
--   "none"            nothing that may be served (includes rows under review or expired)
-- coverage.visa is "has_rows" or "none" for the destination's country (rows
-- that are served: verified or unverified, and not past valid_until).
create or replace function public.travel_destinations_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_out jsonb;
begin
  perform private.require_user();

  select coalesce(jsonb_agg(x.doc order by x.sort_name, x.slug), '[]'::jsonb) into v_out
  from (
    select lower(d.name) as sort_name, d.slug,
      jsonb_build_object(
        'id', d.id, 'slug', d.slug, 'name', d.name, 'kind', d.kind,
        'city', ci.name, 'region', ci.region,
        'country_code', co.code, 'country_name', co.name, 'currency_code', co.currency_code,
        'gateway_airport_iata', d.gateway_airport_iata,
        'tags', to_jsonb(d.tags), 'popular_months', to_jsonb(d.popular_months),
        'coverage', (
          select jsonb_object_agg(c.category, s.state)
          from unnest(array['accommodation', 'food', 'local_transport', 'activities', 'entry_levy']) as c (category)
          cross join lateral (
            select case
                     when coalesce(bool_or(b.basis <> 'ceiling' and b.verification_status = 'verified'), false) then 'verified'
                     when coalesce(bool_or(b.basis <> 'ceiling'), false) then 'unverified'
                     when count(*) > 0 then 'reference_only'
                     else 'none'
                   end as state
            from public.travel_cost_benchmarks b
            where b.destination_id = d.id and b.category = c.category
              and b.verification_status in ('verified', 'unverified')
              and (b.valid_until is null or b.valid_until >= current_date)
          ) s
        ) || jsonb_build_object('visa',
          case when exists (
            select 1 from public.travel_visa_info v
            where v.destination_country = co.code and v.verification_status in ('verified', 'unverified')
              and (v.valid_until is null or v.valid_until >= current_date))
          then 'has_rows' else 'none' end)
      ) as doc
    from public.travel_destinations d
    join public.travel_cities ci on ci.id = d.city_id
    join public.travel_countries co on co.code = ci.country_code
    where d.active
  ) x;

  return v_out;
end;
$$;

-- ---------- Everything the estimator needs for one destination ----------
-- THE SHAPE BELOW IS A CONTRACT: the engine and screens of later phases code
-- against it. Add keys if needed; never rename or remove one.
--
-- travel_estimate_inputs(p_destination uuid) returns one JSON object:
-- {
--   "data_version": 7,                                  integer, bumped whenever published data changes
--   "destination": { id, slug, name, kind, description, city, region, country_code, country_name,
--                    currency_code, gateway_airport_iata, tags: [text], popular_months: [1..12],
--                    latitude, longitude, timezone },
--   "country": { code, name, currency_code, secondary_currency_code,
--                visa_information_url },                null unless the country's visa_link_policy allows a
--                                                       link; under home_page_only it is cut down to the
--                                                       site's home page (https://host)
--   "currencies": [{ code, minor_exponent, symbol }],   every currency used in this document, plus INR and USD
--   "benchmarks": [{ id, category, subcategory, label, travel_style, unit_type,
--                    amount_low_minor, amount_typical_minor, amount_high_minor, currency_code,
--                    occupancy, applies_to, season_from, season_to,      season as "MM-DD", both null = all year
--                    geo_scope, basis,                                   basis "ceiling" never enters a total
--                    source_id, link,                                    link is null when the policy forbids one
--                    verification_status,                                "verified" or "unverified" only
--                    last_verified_at, valid_until, observation_count, created_at,
--                    observed_on,                                        the date the page was read ("as of")
--                    source_edition, source_effective_date }],           for dated tables (official maximums)
--                                                       only rows not past valid_until; amounts are integer
--                                                       minor units of currency_code. While a replacement
--                                                       is held for review the old row is still served here
--   "under_review": [{ category, subcategory }],        figures held for review that have NO served row
--                                                       with the same key: "no benchmark", no amounts
--   "sources": [{ id, name, source_type, licence, attribution_text, link_policy,
--                 url }],                               every source cited by a source_id / climate_source_id
--                                                       in this document; url is null under name_only
--   "seasonal": [{ month, season_type, demand_level, mean_temp_c, rainfall_mm,
--                  climate_source_id, last_verified_at }],   the month rows that exist (up to twelve)
--   "holidays": [{ date, name, tentative, source_id }], the destination's country, today to 18 months ahead
--   "visa": [{ id, passport_country, entry_mode, visa_type,
--              fee_minor, processing_fee_minor, other_mandatory_fee_minor,   null = not stated, 0 = stated as
--                                                                            free; ALL THREE are null when
--                                                                            needs_confirmation is true
--              other_mandatory_fee_label, fee_currency,
--              has_unquantified_extra, unquantified_extra_label, stay_days, entries, validity_note,
--              conditional, conditions_note, free_form_note, valid_from, valid_until,
--              is_default,                              the tourist default among rows valid on one date
--              source_id, source_owner, link, verification_status, last_verified_at,
--              needs_confirmation }],                   every passport; rows that are verified or unverified
--                                                       (never a row held for review) and not past
--                                                       valid_until. needs_confirmation is true when the row
--                                                       is not "verified" or was last verified more than 60
--                                                       days ago. The browser caches this document, so the
--                                                       engine must re-apply the 60-day and valid_until
--                                                       rules against today's date as well.
--   "freshness_targets": { "<category>": days, ... },
--   "style_defaults": { "<style>": { "<category>": "<subcategory>", ... }, ... }
-- }
-- Dates are "YYYY-MM-DD", timestamps ISO 8601. Never present anywhere:
-- internal_notes, override_reason, review_flags, verified_page_url, created_by, verified_by.
-- Errors: 42501 not signed in; P0002 destination missing or inactive.
create or replace function public.travel_estimate_inputs(p_destination uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_dest        public.travel_destinations;
  v_city        public.travel_cities;
  v_country     public.travel_countries;
  v_version     integer;
  v_benchmarks  jsonb;
  v_review      jsonb;
  v_seasonal    jsonb;
  v_holidays    jsonb;
  v_visa        jsonb;
  v_sources     jsonb;
  v_currencies  jsonb;
  v_freshness   jsonb;
  v_styles      jsonb;
begin
  perform private.require_user();

  select d.* into v_dest from public.travel_destinations d where d.id = p_destination and d.active;
  if v_dest.id is null then raise exception 'Destination not found' using errcode = 'P0002'; end if;
  select c.* into v_city from public.travel_cities c where c.id = v_dest.city_id;
  select c.* into v_country from public.travel_countries c where c.code = v_city.country_code;
  select m.data_version into v_version from public.travel_meta m;

  -- Published figures only. Internal columns are never selected.
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id, 'category', b.category, 'subcategory', b.subcategory, 'label', b.label,
      'travel_style', b.travel_style, 'unit_type', b.unit_type,
      'amount_low_minor', b.amount_low_minor, 'amount_typical_minor', b.amount_typical_minor,
      'amount_high_minor', b.amount_high_minor, 'currency_code', b.currency_code,
      'occupancy', b.occupancy, 'applies_to', b.applies_to,
      'season_from', b.season_from, 'season_to', b.season_to,
      'geo_scope', b.geo_scope, 'basis', b.basis,
      'source_id', b.source_id,
      'link', private.travel_link_for(s.link_policy, b.source_url, s.url),
      'verification_status', b.verification_status, 'last_verified_at', b.last_verified_at,
      'valid_until', b.valid_until, 'observation_count', b.observation_count, 'created_at', b.created_at,
      'observed_on', b.observed_on, 'source_edition', b.source_edition,
      'source_effective_date', b.source_effective_date)
    order by b.category, b.subcategory, b.travel_style, b.applies_to, b.basis,
             coalesce(b.season_from, ''), b.id), '[]'::jsonb)
  into v_benchmarks
  from public.travel_cost_benchmarks b
  join public.travel_data_sources s on s.id = b.source_id
  where b.destination_id = v_dest.id
    and b.verification_status in ('verified', 'unverified')
    and (b.valid_until is null or b.valid_until >= current_date);

  select coalesce(jsonb_agg(jsonb_build_object('category', r.category, 'subcategory', r.subcategory)
                            order by r.category, r.subcategory), '[]'::jsonb)
  into v_review
  from (select distinct b.category, b.subcategory
        from public.travel_cost_benchmarks b
        where b.destination_id = v_dest.id and b.verification_status = 'needs_review'
          -- A held replacement whose old row is still served is not "no benchmark".
          and not exists (
            select 1 from public.travel_cost_benchmarks l
            where l.destination_id = b.destination_id and l.category = b.category and l.subcategory = b.subcategory
              and l.travel_style = b.travel_style and l.unit_type = b.unit_type and l.applies_to = b.applies_to
              and l.basis = b.basis
              and coalesce(l.season_from, '') = coalesce(b.season_from, '')
              and coalesce(l.season_to, '') = coalesce(b.season_to, '')
              and l.verification_status in ('verified', 'unverified')
              and (l.valid_until is null or l.valid_until >= current_date))) r;

  select coalesce(jsonb_agg(jsonb_build_object(
      'month', sd.month, 'season_type', sd.season_type, 'demand_level', sd.demand_level,
      'mean_temp_c', sd.mean_temp_c, 'rainfall_mm', sd.rainfall_mm,
      'climate_source_id', sd.climate_source_id, 'last_verified_at', sd.last_verified_at)
    order by sd.month), '[]'::jsonb)
  into v_seasonal
  from public.travel_seasonal_data sd
  where sd.destination_id = v_dest.id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'date', h.holiday_date, 'name', h.name, 'tentative', h.tentative, 'source_id', h.source_id)
    order by h.holiday_date, h.name), '[]'::jsonb)
  into v_holidays
  from public.travel_public_holidays h
  where h.country_code = v_country.code
    and h.holiday_date >= current_date
    and h.holiday_date <= (current_date + interval '18 months')::date;

  -- Visa rows for every passport: verified and unverified ones only (a row
  -- held for review is not served, like a benchmark). The fee is hidden unless
  -- the row is verified and was checked within the last 60 days. A row's own
  -- link policy can only tighten its source's policy, never loosen it.
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', v.id, 'passport_country', v.passport_country, 'entry_mode', v.entry_mode, 'visa_type', v.visa_type,
      'fee_minor', case when f.needs_confirmation then null else v.fee_minor end,
      'processing_fee_minor', case when f.needs_confirmation then null else v.processing_fee_minor end,
      'other_mandatory_fee_minor', case when f.needs_confirmation then null else v.other_mandatory_fee_minor end,
      'other_mandatory_fee_label', v.other_mandatory_fee_label, 'fee_currency', v.fee_currency,
      'has_unquantified_extra', v.has_unquantified_extra, 'unquantified_extra_label', v.unquantified_extra_label,
      'stay_days', v.stay_days, 'entries', v.entries, 'validity_note', v.validity_note,
      'conditional', v.conditional, 'conditions_note', v.conditions_note, 'free_form_note', v.free_form_note,
      'valid_from', v.valid_from, 'valid_until', v.valid_until, 'is_default', v.is_default,
      'source_id', v.source_id, 'source_owner', v.source_owner,
      'link', private.travel_link_for(
                case
                  when s.link_policy = 'name_only' or coalesce(v.link_policy, s.link_policy) = 'name_only' then 'name_only'
                  when s.link_policy = 'home_page_only' or coalesce(v.link_policy, s.link_policy) = 'home_page_only' then 'home_page_only'
                  when s.link_policy = 'deep_link' then 'deep_link'
                  else 'name_only'
                end, v.official_source_url, s.url),
      'verification_status', v.verification_status, 'last_verified_at', v.last_verified_at,
      'needs_confirmation', f.needs_confirmation)
    order by v.passport_country, v.conditional, coalesce(v.valid_from, '0001-01-01'::date), v.id), '[]'::jsonb)
  into v_visa
  from public.travel_visa_info v
  join public.travel_data_sources s on s.id = v.source_id
  cross join lateral (
    select (v.verification_status <> 'verified'
            or v.last_verified_at is null
            or v.last_verified_at < now() - interval '60 days') as needs_confirmation
  ) f
  where v.destination_country = v_country.code
    and v.verification_status in ('verified', 'unverified')
    and (v.valid_until is null or v.valid_until >= current_date);

  -- Sources: exactly those cited by something above.
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'name', s.name, 'source_type', s.source_type, 'licence', s.licence,
      'attribution_text', s.attribution_text, 'link_policy', s.link_policy,
      'url', case when s.link_policy in ('deep_link', 'home_page_only') then s.url else null end)
    order by s.name, s.id), '[]'::jsonb)
  into v_sources
  from public.travel_data_sources s
  where s.id::text in (
    select e ->> 'source_id' from jsonb_array_elements(v_benchmarks || v_visa || v_holidays) e
    union
    select e ->> 'climate_source_id' from jsonb_array_elements(v_seasonal) e);

  -- Currencies: every code that appears above, plus INR and USD.
  select coalesce(jsonb_agg(jsonb_build_object(
      'code', c.code, 'minor_exponent', c.minor_exponent, 'symbol', c.symbol) order by c.code), '[]'::jsonb)
  into v_currencies
  from public.currencies c
  where c.code::text in (
    select 'INR' union select 'USD'
    union select v_country.currency_code::text
    union select v_country.secondary_currency_code::text
    union select e ->> 'currency_code' from jsonb_array_elements(v_benchmarks) e
    union select e ->> 'fee_currency' from jsonb_array_elements(v_visa) e);

  select coalesce(jsonb_object_agg(t.category, t.recheck_days), '{}'::jsonb) into v_freshness
  from public.travel_freshness_targets t;

  select coalesce(jsonb_object_agg(g.travel_style, g.levels), '{}'::jsonb) into v_styles
  from (select sd.travel_style, jsonb_object_agg(sd.category, sd.subcategory) as levels
        from public.travel_style_defaults sd group by sd.travel_style) g;

  return jsonb_build_object(
    'data_version', v_version,
    'destination', jsonb_build_object(
      'id', v_dest.id, 'slug', v_dest.slug, 'name', v_dest.name, 'kind', v_dest.kind,
      'description', v_dest.description, 'city', v_city.name, 'region', v_city.region,
      'country_code', v_country.code, 'country_name', v_country.name, 'currency_code', v_country.currency_code,
      'gateway_airport_iata', v_dest.gateway_airport_iata,
      'tags', to_jsonb(v_dest.tags), 'popular_months', to_jsonb(v_dest.popular_months),
      'latitude', v_city.latitude, 'longitude', v_city.longitude, 'timezone', v_city.timezone),
    'country', jsonb_build_object(
      'code', v_country.code, 'name', v_country.name, 'currency_code', v_country.currency_code,
      'secondary_currency_code', v_country.secondary_currency_code,
      -- The country row holds one address. Under home_page_only only its
      -- scheme and host are handed out, which is the site's home page.
      'visa_information_url', private.travel_link_for(v_country.visa_link_policy, v_country.visa_information_url,
                                substring(v_country.visa_information_url from '^https://[^/?#]+'))),
    'currencies', v_currencies,
    'benchmarks', v_benchmarks,
    'under_review', v_review,
    'sources', v_sources,
    'seasonal', v_seasonal,
    'holidays', v_holidays,
    'visa', v_visa,
    'freshness_targets', v_freshness,
    'style_defaults', v_styles);
end;
$$;

-- ---------- Latest exchange rates ----------
-- { "as_of": <now>, "data_version": 7, "rates": [{ id, quote, rate, rate_date, source }] }
-- One entry per currency: the newest ACCEPTED row dated today (UTC) or
-- earlier; a rate dated tomorrow is not served until tomorrow. rate = units of
-- `quote` for 1 INR. Quarantined and voided rows are never served.
-- Deliberately separate from the destination document, so the browser can
-- cache that one without freezing rates; data_version is the current
-- travel_meta.data_version, so the browser knows when to re-read a
-- destination. Rates themselves never change data_version.
-- `id` is the row to cite as rate_id when a line is handed to a trip.
create or replace function public.travel_rates_latest() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_rates jsonb; v_version integer; v_today date := (now() at time zone 'utc')::date;
begin
  perform private.require_user();

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'quote', l.quote, 'rate', l.rate, 'rate_date', l.rate_date, 'source', l.source) order by l.quote), '[]'::jsonb)
  into v_rates
  from (
    select distinct on (r.quote) r.id, r.quote, r.rate, r.rate_date, r.source
    from public.exchange_rates r
    where r.base = 'INR' and r.status = 'accepted' and r.rate_date <= v_today
    order by r.quote, r.rate_date desc, r.retrieved_at desc, r.id desc
  ) l;
  select m.data_version into v_version from public.travel_meta m;

  return jsonb_build_object('as_of', now(), 'data_version', v_version, 'rates', v_rates);
end;
$$;

-- ---------- Storing a rates payload (the ONLY writer of exchange_rates) ----------
-- p_payload: Frankfurter v2 shape, a JSON array of
--   { "date": "YYYY-MM-DD", "base": "INR", "quote": "THB", "rate": 0.36685 }
-- p_source:  short lower-case name of the feed, e.g. 'frankfurter'.
--
-- Rejected WHOLE (nothing stored): not a non-empty array of at most 2,000
-- objects; any base other than INR; any missing or non-numeric rate; any
-- missing or impossible date; any missing quote.
-- Then, per element:
--   ignored          quote is INR or not in public.currencies
--   rejected         rate not above zero or out of range; date later than tomorrow (UTC) or older than 7 days
--   skipped_existing a row for (INR, quote, date, source) is already stored: it is never rewritten
--   quarantined      stored, not served, with a note, until an admin releases it:
--                    * the FIRST rate for a currency (no accepted rate is stored for it yet): it needs
--                      a cross-check by a person, and once released it is the baseline for the next ones
--                    * a rate more than 10 % from the latest accepted rate for that quote (30 % when
--                      that accepted rate is more than 7 days older than this rate's date)
--   accepted         everything else
-- Always writes one travel_refresh_logs row (job 'rates:<source>'). Never
-- raises for a bad payload: a scheduled job must record a failure, not crash.
-- Never changes travel_meta.data_version: rates are read fresh, not cached.
-- Returns { ok, accepted, quarantined, ignored, rejected, skipped_existing } and, when ok is false, error.
create or replace function private.travel_apply_rates(p_payload jsonb, p_source text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_started     timestamptz := clock_timestamp();
  v_today       date := (now() at time zone 'utc')::date;
  v_job         text := 'rates:invalid_source';
  v_source_id   uuid;
  v_error       text;
  v_el          jsonb;
  v_quote       text;
  v_date        date;
  v_rate        numeric;
  v_prev_rate   numeric;
  v_prev_date   date;
  v_limit       numeric;
  v_away        numeric;
  v_status      text;
  v_note        text;
  v_rows        integer;
  v_total       integer := 0;
  v_accepted    integer := 0;
  v_quarantined integer := 0;
  v_ignored     integer := 0;
  v_rejected    integer := 0;
  v_skipped     integer := 0;
  v_ok          boolean := false;
begin
  begin
    -- 1. The source name and the shape of the whole payload.
    if p_source is null or p_source !~ '^[a-z0-9_]{2,40}$' then
      v_error := 'The source name must be 2 to 40 lower-case letters, digits or underscores';
    else
      v_job := 'rates:' || p_source;
      select s.id into v_source_id from public.travel_data_sources s where s.slug = replace(p_source, '_', '-');
      if p_payload is null or jsonb_typeof(p_payload) <> 'array' then
        v_error := 'The payload is not a list of rates';
      elsif jsonb_array_length(p_payload) = 0 then
        v_error := 'The payload is an empty list';
      elsif jsonb_array_length(p_payload) > 2000 then
        v_error := 'The payload has more than 2,000 rates';
      end if;
    end if;

    -- 2. Every element must be well formed before anything is stored.
    if v_error is null then
      v_total := jsonb_array_length(p_payload);
      for v_el in select e.value from jsonb_array_elements(p_payload) e loop
        if jsonb_typeof(v_el) <> 'object' then
          v_error := 'An entry is not an object';
        elsif jsonb_typeof(v_el -> 'base') is distinct from 'string' or (v_el ->> 'base') <> 'INR' then
          v_error := 'An entry is not based on INR';
        elsif jsonb_typeof(v_el -> 'quote') is distinct from 'string' or btrim(v_el ->> 'quote') = '' then
          v_error := 'An entry has no quote currency';
        elsif jsonb_typeof(v_el -> 'rate') is distinct from 'number' then
          v_error := 'An entry has a missing or non-numeric rate';
        elsif jsonb_typeof(v_el -> 'date') is distinct from 'string'
              or (v_el ->> 'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
          v_error := 'An entry has a missing or malformed date';
        else
          begin
            v_date := (v_el ->> 'date')::date;
          exception when invalid_datetime_format or datetime_field_overflow then
            v_error := 'An entry has a date that does not exist';
          end;
        end if;
        exit when v_error is not null;
      end loop;
    end if;

    -- 3. Store, one element at a time.
    if v_error is null then
      for v_el in select e.value from jsonb_array_elements(p_payload) e loop
        v_quote := v_el ->> 'quote';
        v_date := (v_el ->> 'date')::date;
        v_rate := (v_el ->> 'rate')::numeric;

        if v_quote = 'INR' or not exists (select 1 from public.currencies c where c.code::text = v_quote) then
          v_ignored := v_ignored + 1;
          continue;
        end if;
        -- The column keeps 12 decimals and 12 whole digits.
        if v_rate <= 0 or v_rate >= 1000000000000 or round(v_rate, 12) <= 0
           or v_date > v_today + 1 or v_date < v_today - 7 then
          v_rejected := v_rejected + 1;
          continue;
        end if;
        if exists (select 1 from public.exchange_rates r
                   where r.base = 'INR' and r.quote::text = v_quote and r.rate_date = v_date and r.source = p_source) then
          v_skipped := v_skipped + 1;
          continue;
        end if;

        v_prev_rate := null; v_prev_date := null;
        select r.rate, r.rate_date into v_prev_rate, v_prev_date
        from public.exchange_rates r
        where r.base = 'INR' and r.quote::text = v_quote and r.status = 'accepted'
        order by r.rate_date desc, r.retrieved_at desc, r.id desc
        limit 1;

        v_status := 'accepted'; v_note := null;
        if v_prev_rate is null then
          -- Nothing to compare with: a person cross-checks the first rate.
          v_status := 'quarantined';
          v_note := 'first rate for this currency: needs a cross-check';
        else
          v_limit := case when v_date - v_prev_date > 7 then 0.30 else 0.10 end;
          v_away := abs(v_rate - v_prev_rate) / v_prev_rate;
          if v_away > v_limit then
            v_status := 'quarantined';
            v_note := left(format('Held back: %s is %s%% away from the last accepted rate %s of %s (limit %s%%)',
                                  round(v_rate, 12)::text,
                                  case when v_away >= 100 then 'more than 10000' else round(v_away * 100, 1)::text end,
                                  v_prev_rate::text, v_prev_date::text, (v_limit * 100)::integer::text), 300);
          end if;
        end if;

        insert into public.exchange_rates (base, quote, rate, rate_date, source, status, status_note)
        values ('INR', v_quote, v_rate, v_date, p_source, v_status, v_note)
        on conflict (base, quote, rate_date, source) do nothing;
        get diagnostics v_rows = row_count;
        if v_rows = 0 then v_skipped := v_skipped + 1;
        elsif v_status = 'quarantined' then v_quarantined := v_quarantined + 1;
        else v_accepted := v_accepted + 1;
        end if;
      end loop;

      if v_accepted + v_quarantined + v_skipped = 0 then
        v_error := 'No usable rate in the payload';
      else
        v_ok := true;
      end if;
    end if;
  exception when others then
    -- Whatever went wrong, everything this block stored has been undone.
    v_ok := false;
    v_accepted := 0; v_quarantined := 0; v_ignored := 0; v_rejected := 0; v_skipped := 0;
    v_error := left('Could not store the rates: ' || sqlerrm, 1000);
  end;

  begin
    insert into public.travel_refresh_logs
      (source_id, job, started_at, completed_at, records_processed, records_updated, records_rejected,
       status, error_message, actor)
    values (v_source_id, v_job, v_started, clock_timestamp(), v_total, v_accepted, v_quarantined + v_rejected,
            case when not v_ok then 'failed' when v_quarantined + v_rejected > 0 then 'partial' else 'ok' end,
            case
              when v_error is not null then left(v_error, 1000)
              when v_quarantined + v_rejected > 0
                then format('%s held back for review, %s refused', v_quarantined, v_rejected)
            end,
            auth.uid());
  exception when others then
    null;   -- a logging fault must not undo rates that were stored
  end;

  return jsonb_build_object('ok', v_ok, 'accepted', v_accepted, 'quarantined', v_quarantined,
                            'ignored', v_ignored, 'rejected', v_rejected, 'skipped_existing', v_skipped)
         || case when v_error is null then '{}'::jsonb else jsonb_build_object('error', v_error) end;
end;
$$;

-- ---------- Privileges ----------
revoke all on function private.travel_link_for(text, text, text) from public, anon, authenticated;
revoke all on function private.travel_apply_rates(jsonb, text) from public, anon, authenticated;

revoke all on function public.travel_destinations_list() from public, anon;
grant execute on function public.travel_destinations_list() to authenticated;
revoke all on function public.travel_estimate_inputs(uuid) from public, anon;
grant execute on function public.travel_estimate_inputs(uuid) to authenticated;
revoke all on function public.travel_rates_latest() from public, anon;
grant execute on function public.travel_rates_latest() to authenticated;
