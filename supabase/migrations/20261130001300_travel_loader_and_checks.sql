-- ============================================================
-- Travel Cost Intelligence, phase 1: the data loader and the quality checks
--
-- The cost database is filled from reviewed data files (supabase/data/travel)
-- and, later, from the admin screens. Both go through the functions here, so
-- there is exactly one set of rules for what may be stored:
--
--   private.travel_to_minor      "3000.50" + currency  ->  minor units
--   private.travel_bump_version  tells the app its cached data is out of date
--   private.travel_check_row     the data-quality checks (plan section 4.6);
--                                returns flags for a person to look at
--   private.travel_put_benchmark the ONE place a published figure is written.
--                                A figure is never edited in place: a change
--                                inserts a new row and retires the old one.
--                                A figure the checks question is held beside
--                                the live one, which stays served meanwhile
--   private.travel_load          loads one data file (all-or-nothing, safe to
--                                run twice, one log row per load)
--
-- None of these can be called by an API role. Admin screens reach them through
-- the admin functions of another migration; the database owner calls
-- travel_load directly to load the reviewed files.
--
-- Nothing here holds a price. public.travel_sanity_bands holds wide
-- validation limits only (see the comment on that table).
-- ============================================================

-- ---------- Small additive change to an existing table ----------
-- Why a figure was held back as 'needs_review' (the flags from
-- travel_check_row), kept on the row so a reviewer can see the reason later.
alter table public.travel_cost_benchmarks
  add column review_flags text[] not null default '{}';

-- ---------- Sanity bands ----------
-- VALIDATION THRESHOLDS ONLY. These are deliberately very wide limits, in
-- rupee minor units (paise), used for one thing: to catch a 100x typing slip
-- on the FIRST figure entered for a place, when there is no earlier figure to
-- compare with. They are never shown to users, never used as a price, never
-- used to fill a gap, and say nothing about what anything costs. A figure
-- outside its band is not refused; it is held for a person to look at.
create table public.travel_sanity_bands (
  category      text not null check (category in
                  ('accommodation', 'food', 'local_transport', 'activities', 'entry_levy', 'insurance', 'connectivity', 'misc')),
  unit_type     text not null check (unit_type in
                  ('per_person', 'per_person_per_day', 'per_person_per_night', 'per_room_per_night', 'per_group',
                   'per_group_per_day', 'per_ride', 'per_journey', 'per_activity', 'per_trip')),
  min_inr_minor bigint not null check (min_inr_minor between 0 and 100000000000),
  max_inr_minor bigint not null check (max_inr_minor between 0 and 100000000000),
  primary key (category, unit_type),
  check (min_inr_minor <= max_inr_minor)
);
-- One wide row per (category, unit) pair the benchmark table allows.
-- Things that can honestly be free (attractions, levies, misc) start at 0.
insert into public.travel_sanity_bands (category, unit_type, min_inr_minor, max_inr_minor) values
  ('accommodation',   'per_room_per_night',   20000, 30000000),
  ('accommodation',   'per_person_per_night', 10000,  2000000),
  ('food',            'per_person_per_day',    5000,  5000000),
  ('local_transport', 'per_person_per_day',    1000,  2000000),
  ('local_transport', 'per_group_per_day',     5000,  5000000),
  ('local_transport', 'per_ride',               100,   200000),
  ('local_transport', 'per_journey',            500,  2000000),
  ('activities',      'per_person_per_day',       0,  5000000),
  ('activities',      'per_group_per_day',        0, 20000000),
  ('activities',      'per_activity',             0,  5000000),
  ('activities',      'per_group',                0, 20000000),
  ('entry_levy',      'per_person',               0,  3000000),
  ('insurance',       'per_person',            1000,  5000000),
  ('insurance',       'per_person_per_day',     500,   500000),
  ('connectivity',    'per_person',            1000,  2000000),
  ('connectivity',    'per_person_per_day',     500,   200000),
  ('misc',            'per_person',               0,  5000000),
  ('misc',            'per_person_per_day',       0,  2000000),
  ('misc',            'per_group',                0, 20000000),
  ('misc',            'per_trip',                 0, 50000000);

-- Same access style as the other reference tables: no API role may touch it.
alter table public.travel_sanity_bands enable row level security;
revoke all on public.travel_sanity_bands from anon, authenticated;

-- ---------- Decimal text to minor units ----------
-- "3000.50" in a 2-decimal currency -> 300050. Empty -> null ("no value").
-- Nobody types minor units; this is the only conversion.
create or replace function private.travel_to_minor(p_amount text, p_currency text) returns bigint
language plpgsql stable security definer set search_path = '' as $$
declare
  t  text := btrim(coalesce(p_amount, ''));
  c  text := upper(btrim(coalesce(p_currency, '')));
  ex smallint;
  v  numeric;
begin
  if t = '' then return null; end if;
  if c = '' then
    raise exception 'a currency is required for the amount %', t using errcode = '22023';
  end if;
  select cu.minor_exponent into ex from public.currencies cu where cu.code = c;
  if not found then
    raise exception 'unknown currency %', left(c, 12) using errcode = '22023';
  end if;
  if t ~ '^-' then
    raise exception 'amount % is negative', left(t, 30) using errcode = '22023';
  end if;
  if t !~ '^[0-9]{1,15}(\.[0-9]{1,9})?$' then
    raise exception 'amount "%" is not a plain number like 3000.50', left(t, 30) using errcode = '22023';
  end if;
  if char_length(split_part(t, '.', 2)) > ex then
    raise exception 'amount % has more decimal places than % allows (%)', t, c, ex using errcode = '22023';
  end if;
  v := t::numeric * power(10::numeric, ex);
  if v > 100000000000 then
    raise exception 'amount % % is above the limit', t, c using errcode = '22023';
  end if;
  return v::bigint;
end;
$$;

-- ---------- Data version ----------
-- The app caches the destination document; a new version tells it to re-read.
create or replace function private.travel_bump_version() returns integer
language plpgsql security definer set search_path = '' as $$
declare v integer;
begin
  -- "where id": the hosted database refuses an UPDATE with no WHERE clause for signed-in callers.
  update public.travel_meta set data_version = data_version + 1 where id returning data_version into v;
  return v;
end;
$$;

-- ---------- Data-quality checks ----------
-- p: resolved values for one benchmark or observation:
--   { destination_id, category, subcategory, unit_type, travel_style?, applies_to?, basis?,
--     season_from?, season_to?, currency_code, amount_minor, source_id, source_url?, observed_on? }
-- Returns the flags a person should look at; empty when the row is clean.
--   duplicate                        an observation of the same place, category, subcategory, unit,
--                                    source and date is already stored (observations only)
--   unexpected_currency              not the country's currency, its second currency or USD
--   jump_over_50pct                  more than 50 % away from the current figure
--   outside_0_2x_5x                  below a fifth or above five times the current figure
--   first_figure_outside_sanity_band no current figure, and outside the wide band
--   no_rate_for_sanity_check         no current figure and no exchange rate to compare in rupees
--   missing_source_link              neither the row nor its source has a link
-- "Current figure" = the live row with the same key and currency that users are
-- served (verified or unverified). A row held for review is never the yardstick:
-- it sits beside the live row, so sending the same doubtful number twice is
-- compared with the same accepted figure both times. (If an admin has retired
-- the live row while a replacement is still held, the last accepted figure
-- before it is used.) A typical figure is compared with a typical figure and
-- an official maximum with an official maximum, never across.
-- Hard errors (negative amount, wrong unit for the category, a source that
-- forbids commercial use) are refused by the tables themselves.
create or replace function private.travel_check_row(p jsonb) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare
  flags     text[] := '{}';
  v_dest    uuid;
  v_src     uuid;
  v_amount  bigint;
  v_on      date;
  v_cat     text := p ->> 'category';
  v_sub     text := p ->> 'subcategory';
  v_unit    text := p ->> 'unit_type';
  v_style   text := coalesce(nullif(p ->> 'travel_style', ''), 'any');
  v_applies text := coalesce(nullif(p ->> 'applies_to', ''), 'any');
  v_basis   text := coalesce(nullif(p ->> 'basis', ''), 'observed');
  v_sf      text := coalesce(p ->> 'season_from', '');
  v_st      text := coalesce(p ->> 'season_to', '');
  v_cur     text := upper(btrim(coalesce(p ->> 'currency_code', '')));
  c1        text;
  c2        text;
  v_current bigint;
  has_cur   boolean := false;
  ex        smallint;
  v_rate    numeric;
  v_inr     numeric;
  band      public.travel_sanity_bands;
begin
  v_dest   := nullif(p ->> 'destination_id', '')::uuid;
  v_src    := nullif(p ->> 'source_id', '')::uuid;
  v_amount := nullif(p ->> 'amount_minor', '')::bigint;
  v_on     := nullif(p ->> 'observed_on', '')::date;

  -- Duplicate reading.
  if v_on is not null and exists (
      select 1 from public.travel_price_observations o
      where o.destination_id = v_dest and o.category = v_cat and o.subcategory = v_sub and o.unit_type = v_unit
        and o.source_id = v_src and o.observed_on = v_on and o.status <> 'rejected') then
    flags := array_append(flags, 'duplicate');
  end if;

  -- Currency the place does not use.
  select co.currency_code, co.secondary_currency_code into c1, c2
  from public.travel_destinations d
  join public.travel_cities ci on ci.id = d.city_id
  join public.travel_countries co on co.code = ci.country_code
  where d.id = v_dest;
  if v_cur = '' or not (v_cur = 'USD' or v_cur = coalesce(c1, '') or v_cur = coalesce(c2, '')) then
    flags := array_append(flags, 'unexpected_currency');
  end if;

  -- Against the current figure, when there is one: the served row, or, when
  -- there is none but a replacement is held for review, the last figure that
  -- was accepted. A held row is never compared with itself.
  select case when b.basis = 'ceiling' then b.amount_high_minor else b.amount_typical_minor end into v_current
  from public.travel_cost_benchmarks b
  where b.destination_id = v_dest and b.category = v_cat and b.subcategory = v_sub and b.unit_type = v_unit
    and b.travel_style = v_style and b.applies_to = v_applies
    and coalesce(b.season_from, '') = v_sf and coalesce(b.season_to, '') = v_st
    and b.currency_code = v_cur
    and (b.basis = 'ceiling') = (v_basis = 'ceiling')
    and (b.verification_status in ('unverified', 'verified')
         or (b.verification_status = 'retired'
             and (b.review_flags = '{}' or b.override_reason is not null)
             and exists (
               select 1 from public.travel_cost_benchmarks h
               where h.destination_id = v_dest and h.category = v_cat and h.subcategory = v_sub and h.unit_type = v_unit
                 and h.travel_style = v_style and h.applies_to = v_applies
                 and coalesce(h.season_from, '') = v_sf and coalesce(h.season_to, '') = v_st
                 and (h.basis = 'ceiling') = (v_basis = 'ceiling')
                 and h.verification_status = 'needs_review')))
  order by (b.verification_status <> 'retired') desc, (b.basis = v_basis) desc,
           coalesce(b.retired_at, b.created_at) desc, b.created_at desc
  limit 1;
  has_cur := found and v_current is not null;

  if v_amount is not null and has_cur then
    if v_current = 0 then
      if v_amount > 0 then flags := array_append(flags, 'jump_over_50pct'); end if;
    else
      if abs(v_amount - v_current) * 2 > v_current then
        flags := array_append(flags, 'jump_over_50pct');
      end if;
      if v_amount * 5 < v_current or v_amount > v_current * 5 then
        flags := array_append(flags, 'outside_0_2x_5x');
      end if;
    end if;
  elsif v_amount is not null then
    -- First figure for this place: compare in rupees with the wide band.
    if v_cur = 'INR' then
      v_inr := v_amount;
    else
      select cu.minor_exponent into ex from public.currencies cu where cu.code = v_cur;
      select x.rate into v_rate from public.exchange_rates x
      where x.quote = v_cur and x.status = 'accepted' and x.rate_date <= current_date
      order by x.rate_date desc, x.retrieved_at desc, x.id desc
      limit 1;
      if ex is null or v_rate is null then
        flags := array_append(flags, 'no_rate_for_sanity_check');
      else
        v_inr := round(v_amount * power(10::numeric, 2 - ex) / v_rate);
      end if;
    end if;
    if v_inr is not null then
      select * into band from public.travel_sanity_bands sb where sb.category = v_cat and sb.unit_type = v_unit;
      if found and (v_inr < band.min_inr_minor or v_inr > band.max_inr_minor) then
        flags := array_append(flags, 'first_figure_outside_sanity_band');
      end if;
    end if;
  end if;

  -- A figure nobody can check.
  if nullif(btrim(coalesce(p ->> 'source_url', '')), '') is null
     and not exists (select 1 from public.travel_data_sources s where s.id = v_src and s.url is not null) then
    flags := array_append(flags, 'missing_source_link');
  end if;

  return flags;
end;
$$;

-- ---------- Writing a benchmark ----------
-- p uses the benchmarks.csv keys, with ordinary decimal amounts:
--   { destination_slug, category, subcategory, label?, travel_style?, unit_type, amount_low?, amount_typical?,
--     amount_high?, currency_code, occupancy?, applies_to?, season_from?, season_to?, geo_scope?, basis?,
--     source_slug, source_url?, valid_until?, override_reason?, internal_notes?,
--     observed_on? (the date the page was read; today when not given), source_edition?, source_effective_date? }
-- Returns { id, action: inserted | replaced | unchanged, status, flags, retired }.
--   * the same figure again        -> nothing happens (unchanged). A row that gives no observed_on or no
--                                     override_reason is not "changed" by the stored row having one, so a
--                                     re-load never downgrades a row that was accepted or verified meanwhile
--   * a different, clean figure    -> a new 'unverified' row is inserted and the live one retired (replaced)
--   * a figure the quality checks question, with no override_reason
--                                  -> the new row is held as 'needs_review' and THE LIVE ROW STAYS LIVE
--                                     (action "inserted"). It becomes the figure when an admin verifies it with
--                                     a reason (admin_verify_benchmark) or it is sent again with override_reason;
--                                     only then is the old row retired
--   * one held row per key: a newer, different submission retires the older held row (sending the live
--     figure again is "unchanged" and leaves a held row alone; admin_retire_benchmark withdraws one)
--   * "retired" is the number of rows this call retired (0, 1 or 2)
-- p_actor is stored as created_by and, when nobody is signed in, as the actor in the change history;
-- p_batch is recorded in the change history.
-- p_origin says which door the figure came through: 'direct' (an admin typing it), 'load' (a data file) or
-- 'publish' (admin_publish_benchmark). A figure whose source is SplitPro research or community data is only
-- ever written by 'publish'; the one exception is a 'load' run by the database owner (p_actor null), so that
-- the reviewed data files can be loaded into a new database.
create or replace function private.travel_put_benchmark(p jsonb, p_actor uuid, p_batch uuid, p_origin text default 'direct')
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_slug     text := lower(nullif(btrim(coalesce(p ->> 'destination_slug', '')), ''));
  v_srcslug  text := lower(nullif(btrim(coalesce(p ->> 'source_slug', '')), ''));
  v_cat      text := lower(nullif(btrim(coalesce(p ->> 'category', '')), ''));
  v_sub      text := lower(nullif(btrim(coalesce(p ->> 'subcategory', '')), ''));
  v_unit     text := lower(nullif(btrim(coalesce(p ->> 'unit_type', '')), ''));
  v_style    text := lower(coalesce(nullif(btrim(coalesce(p ->> 'travel_style', '')), ''), 'any'));
  v_applies  text := lower(coalesce(nullif(btrim(coalesce(p ->> 'applies_to', '')), ''), 'any'));
  v_geo      text := lower(coalesce(nullif(btrim(coalesce(p ->> 'geo_scope', '')), ''), 'exact'));
  v_basis    text := lower(coalesce(nullif(btrim(coalesce(p ->> 'basis', '')), ''), 'observed'));
  v_cur      text := upper(nullif(btrim(coalesce(p ->> 'currency_code', '')), ''));
  v_label    text := nullif(btrim(coalesce(p ->> 'label', '')), '');
  v_sf       text := nullif(btrim(coalesce(p ->> 'season_from', '')), '');
  v_st       text := nullif(btrim(coalesce(p ->> 'season_to', '')), '');
  v_url      text := nullif(btrim(coalesce(p ->> 'source_url', '')), '');
  v_reason   text := nullif(btrim(coalesce(p ->> 'override_reason', '')), '');
  v_notes    text := nullif(btrim(coalesce(p ->> 'internal_notes', '')), '');
  v_edition  text := nullif(btrim(coalesce(p ->> 'source_edition', '')), '');
  v_occ_txt  text := nullif(btrim(coalesce(p ->> 'occupancy', '')), '');
  v_until_txt text := nullif(btrim(coalesce(p ->> 'valid_until', '')), '');
  v_obs_txt  text := nullif(btrim(coalesce(p ->> 'observed_on', '')), '');
  v_eff_txt  text := nullif(btrim(coalesce(p ->> 'source_effective_date', '')), '');
  v_origin   text := coalesce(p_origin, 'direct');
  v_dest     uuid;
  v_src      uuid;
  v_srctype  text;
  v_low      bigint;
  v_typ      bigint;
  v_high     bigint;
  v_occ      smallint;
  v_until    date;
  v_obs      date;
  v_eff      date;
  live       public.travel_cost_benchmarks;
  pending    public.travel_cost_benchmarks;
  same_id    uuid;
  other_unit text;
  flags      text[];
  v_status   text;
  v_id       uuid;
  v_action   text;
  n_retired  integer := 0;
  cname      text;
begin
  if v_origin not in ('direct', 'load', 'publish') then
    raise exception 'unknown origin for a benchmark' using errcode = '22023';
  end if;
  if v_slug is null then raise exception 'destination_slug is required' using errcode = '22023'; end if;
  if v_srcslug is null then raise exception 'source_slug is required' using errcode = '22023'; end if;
  if v_cat is null then raise exception 'category is required' using errcode = '22023'; end if;
  if v_sub is null then raise exception 'subcategory is required' using errcode = '22023'; end if;
  if v_unit is null then raise exception 'unit_type is required' using errcode = '22023'; end if;
  if v_cur is null then raise exception 'currency_code is required' using errcode = '22023'; end if;

  select d.id into v_dest from public.travel_destinations d where d.slug = v_slug;
  if v_dest is null then
    raise exception 'unknown destination %', left(v_slug, 60) using errcode = '22023';
  end if;
  select s.id, s.source_type into v_src, v_srctype from public.travel_data_sources s where s.slug = v_srcslug;
  if v_src is null then
    raise exception 'unknown source %', left(v_srcslug, 60) using errcode = '22023';
  end if;

  -- Decimal text to minor units (also refuses an unknown currency).
  v_low  := private.travel_to_minor(p ->> 'amount_low', v_cur);
  v_typ  := private.travel_to_minor(p ->> 'amount_typical', v_cur);
  v_high := private.travel_to_minor(p ->> 'amount_high', v_cur);
  if not exists (select 1 from public.currencies cu where cu.code = v_cur) then
    raise exception 'unknown currency %', left(v_cur, 12) using errcode = '22023';
  end if;

  if v_occ_txt is not null then
    if v_occ_txt !~ '^[0-9]{1,2}$' then
      raise exception 'occupancy must be a whole number from 1 to 20' using errcode = '22023';
    end if;
    v_occ := v_occ_txt::smallint;
  end if;
  if v_until_txt is not null then
    if v_until_txt !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'valid_until must be a date like 2026-01-31' using errcode = '22023';
    end if;
    v_until := v_until_txt::date;
  end if;
  if v_obs_txt is not null then
    if v_obs_txt !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'observed_on must be a date like 2026-01-31' using errcode = '22023';
    end if;
    v_obs := v_obs_txt::date;
    if v_obs > current_date + 1 then
      raise exception 'observed_on is in the future' using errcode = '22023';
    end if;
  end if;
  if v_eff_txt is not null then
    if v_eff_txt !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'source_effective_date must be a date like 2026-01-31' using errcode = '22023';
    end if;
    v_eff := v_eff_txt::date;
  end if;
  if char_length(v_edition) > 80 then
    raise exception 'source_edition is too long (max 80 characters)' using errcode = '22023';
  end if;

  -- Units never mix: one unit per (destination, category, subcategory).
  -- An official maximum (ceiling) sits beside the figures and is exempt.
  if v_basis <> 'ceiling' then
    select b.unit_type into other_unit from public.travel_cost_benchmarks b
    where b.destination_id = v_dest and b.category = v_cat and b.subcategory = v_sub
      and b.verification_status <> 'retired' and b.basis <> 'ceiling' and b.unit_type <> v_unit
    limit 1;
    if other_unit is not null then
      raise exception '% / % for % is already priced %; one place cannot mix units (retire the old figures first)',
        v_cat, v_sub, v_slug, other_unit using errcode = '22023';
    end if;
  end if;

  -- The rows with the same key: the one users are served, and the one held for review, if any.
  select * into live from public.travel_cost_benchmarks b
  where b.destination_id = v_dest and b.category = v_cat and b.subcategory = v_sub
    and b.travel_style = v_style and b.unit_type = v_unit and b.applies_to = v_applies and b.basis = v_basis
    and coalesce(b.season_from, '') = coalesce(v_sf, '') and coalesce(b.season_to, '') = coalesce(v_st, '')
    and b.verification_status in ('verified', 'unverified')
  for update;
  select * into pending from public.travel_cost_benchmarks b
  where b.destination_id = v_dest and b.category = v_cat and b.subcategory = v_sub
    and b.travel_style = v_style and b.unit_type = v_unit and b.applies_to = v_applies and b.basis = v_basis
    and coalesce(b.season_from, '') = coalesce(v_sf, '') and coalesce(b.season_to, '') = coalesce(v_st, '')
    and b.verification_status = 'needs_review'
  for update;

  -- Is this the figure one of them already holds? (The held row is looked at first.)
  select b.id into same_id from public.travel_cost_benchmarks b
  where b.id in (live.id, pending.id)
    and (b.label, b.amount_low_minor, b.amount_typical_minor, b.amount_high_minor, b.currency_code::text,
         b.occupancy, b.geo_scope, b.source_id, b.source_url, b.valid_until, b.internal_notes,
         b.source_edition, b.source_effective_date)
        is not distinct from
        (v_label, v_low, v_typ, v_high, v_cur, v_occ, v_geo, v_src, v_url, v_until, v_notes, v_edition, v_eff)
    and (v_obs is null or b.observed_on = v_obs)
    and (v_reason is null or b.override_reason is not distinct from v_reason)
  order by (b.verification_status = 'needs_review') desc
  limit 1;

  if same_id is not null and same_id = pending.id then
    -- The same figure that is being held. Check it again: the reason it was
    -- held may be gone (for example, no exchange rate existed when it was
    -- first loaded). If it is now clean it becomes the served figure.
    flags := private.travel_check_row(jsonb_build_object(
      'destination_id', v_dest, 'category', v_cat, 'subcategory', v_sub, 'unit_type', v_unit,
      'travel_style', v_style, 'applies_to', v_applies, 'basis', v_basis,
      'season_from', v_sf, 'season_to', v_st, 'currency_code', v_cur,
      'amount_minor', case when v_basis = 'ceiling' then v_high else v_typ end,
      'source_id', v_src, 'source_url', v_url));
    if coalesce(array_length(flags, 1), 0) = 0 then
      perform set_config('travel.import_batch', coalesce(p_batch::text, ''), true);
      perform set_config('travel.actor', coalesce(p_actor::text, ''), true);
      if live.id is not null then
        update public.travel_cost_benchmarks set verification_status = 'retired', retired_at = now() where id = live.id;
        n_retired := 1;
      end if;
      update public.travel_cost_benchmarks set verification_status = 'unverified', review_flags = '{}' where id = pending.id;
      perform set_config('travel.import_batch', '', true);
      perform set_config('travel.actor', '', true);
      if coalesce(current_setting('travel.defer_version_bump', true), '') <> '1' then
        perform private.travel_bump_version();
      end if;
      return jsonb_build_object('id', pending.id, 'action', 'replaced', 'status', 'unverified',
                                'flags', '[]'::jsonb, 'retired', n_retired);
    end if;
    return jsonb_build_object('id', pending.id, 'action', 'unchanged', 'status', pending.verification_status,
                              'flags', to_jsonb(pending.review_flags), 'retired', 0);
  end if;
  if same_id is not null then
    -- The figure that is already live. Nothing is touched, not even a held
    -- replacement: re-loading an unchanged file must change nothing. (A held
    -- row that is no longer wanted is withdrawn with admin_retire_benchmark.)
    return jsonb_build_object('id', live.id, 'action', 'unchanged', 'status', live.verification_status,
                              'flags', to_jsonb(live.review_flags), 'retired', 0);
  end if;

  -- From here on a row will be written. Research and community figures only come from reviewed readings.
  if v_srctype in ('operator_research', 'community')
     and not (v_origin = 'publish' or (v_origin = 'load' and p_actor is null)) then
    raise exception 'figures from SplitPro research are published from reviewed readings' using errcode = '22023';
  end if;

  -- Checked against the figure it would replace, which is still live.
  flags := private.travel_check_row(jsonb_build_object(
    'destination_id', v_dest, 'category', v_cat, 'subcategory', v_sub, 'unit_type', v_unit,
    'travel_style', v_style, 'applies_to', v_applies, 'basis', v_basis,
    'season_from', v_sf, 'season_to', v_st, 'currency_code', v_cur,
    'amount_minor', case when v_basis = 'ceiling' then v_high else v_typ end,
    'source_id', v_src, 'source_url', v_url));
  v_status := case when coalesce(array_length(flags, 1), 0) > 0 and v_reason is null then 'needs_review' else 'unverified' end;

  -- The history trigger reads these: which import a change came from, and who
  -- it was made for when the database owner runs it.
  perform set_config('travel.import_batch', coalesce(p_batch::text, ''), true);
  perform set_config('travel.actor', coalesce(p_actor::text, ''), true);

  -- One held row per key: this submission takes the place of an older held one.
  if pending.id is not null then
    update public.travel_cost_benchmarks set verification_status = 'retired', retired_at = now() where id = pending.id;
    n_retired := n_retired + 1;
  end if;
  -- An accepted figure retires the live row now. A held one leaves it live.
  if v_status = 'unverified' and live.id is not null then
    update public.travel_cost_benchmarks set verification_status = 'retired', retired_at = now() where id = live.id;
    n_retired := n_retired + 1;
    v_action := 'replaced';
  else
    v_action := 'inserted';
  end if;

  insert into public.travel_cost_benchmarks
    (destination_id, category, subcategory, label, travel_style, unit_type, amount_low_minor, amount_typical_minor,
     amount_high_minor, currency_code, occupancy, applies_to, season_from, season_to, geo_scope, basis, source_id,
     source_url, observed_on, source_edition, source_effective_date, verification_status, valid_until,
     override_reason, internal_notes, review_flags, created_by)
  values
    (v_dest, v_cat, v_sub, v_label, v_style, v_unit, v_low, v_typ, v_high, v_cur, v_occ, v_applies, v_sf, v_st,
     v_geo, v_basis, v_src, v_url, coalesce(v_obs, current_date), v_edition, v_eff, v_status, v_until,
     v_reason, v_notes, flags, p_actor)
  returning id into v_id;

  perform set_config('travel.import_batch', '', true);
  perform set_config('travel.actor', '', true);

  -- A whole-file load bumps the version once, at its end.
  if coalesce(current_setting('travel.defer_version_bump', true), '') <> '1' then
    perform private.travel_bump_version();
  end if;

  return jsonb_build_object('id', v_id, 'action', v_action, 'status', v_status, 'flags', to_jsonb(flags),
                            'retired', n_retired);
exception
  when check_violation then
    get stacked diagnostics cname = constraint_name;
    raise exception '%', case cname
      when 'travel_cost_benchmarks_unit_for_category' then format('unit %s is not allowed for category %s', v_unit, v_cat)
      when 'travel_cost_benchmarks_dorm_unit' then
        'a dorm bed is priced per_person_per_night and a room per_room_per_night; an official maximum is always per_room_per_night'
      when 'travel_cost_benchmarks_transfer_unit' then 'an airport transfer is priced per_journey'
      when 'travel_cost_benchmarks_ceiling_shape' then
        'an official maximum (basis ceiling) needs travel_style any and geo_scope exact, and for accommodation and food the subcategory upper_reference; upper_reference is for official maximums only'
      when 'travel_cost_benchmarks_subcategory_lists' then format('subcategory %s is not on the list for category %s', v_sub, v_cat)
      when 'travel_cost_benchmarks_amounts_by_basis' then
        'amount_typical is required, except for basis ceiling, which takes amount_high only'
      when 'travel_cost_benchmarks_amounts_ordered' then 'the amounts must run low <= typical <= high'
      when 'travel_cost_benchmarks_season_pair' then 'season_from and season_to must be given together'
      when 'travel_cost_benchmarks_occupancy_scope' then 'occupancy applies to accommodation and local transport only'
      when 'travel_cost_benchmarks_category_check' then format('unknown category %s', v_cat)
      when 'travel_cost_benchmarks_unit_type_check' then format('unknown unit_type %s', v_unit)
      when 'travel_cost_benchmarks_travel_style_check' then format('unknown travel_style %s', v_style)
      when 'travel_cost_benchmarks_applies_to_check' then format('unknown applies_to %s', v_applies)
      when 'travel_cost_benchmarks_geo_scope_check' then format('unknown geo_scope %s', v_geo)
      when 'travel_cost_benchmarks_basis_check' then format('unknown basis %s', v_basis)
      when 'travel_cost_benchmarks_season_from_check' then 'season_from must be a month-day like 06-01'
      when 'travel_cost_benchmarks_season_to_check' then 'season_to must be a month-day like 09-30'
      when 'travel_cost_benchmarks_source_url_check' then 'source_url must start with https:// and be at most 500 characters'
      else format('a benchmark value is not allowed (%s)',
                  regexp_replace(regexp_replace(coalesce(cname, 'check'), '^travel_cost_benchmarks_', ''), '_check[0-9]*$', ''))
    end using errcode = '22023';
  when not_null_violation then
    raise exception 'a required benchmark value is missing' using errcode = '22023';
  when unique_violation then
    raise exception 'a live figure with the same key already exists' using errcode = '22023';
  when foreign_key_violation then
    raise exception 'the benchmark refers to something that does not exist (currency, source or user)' using errcode = '22023';
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow
       or numeric_value_out_of_range or string_data_right_truncation then
    raise exception 'a benchmark number or date is not valid' using errcode = '22023';
end;
$$;

-- ---------- The loader ----------
-- p_kind: currencies | countries | cities | destinations | sources | benchmarks | observations | visa |
--         seasonal | holidays.  p_rows: a JSON array of objects keyed by the data file's header names, all
-- values text ("" or missing = no value; lists inside a cell are separated by "|"; amounts are decimals).
-- Returns { ok, kind, processed, inserted, updated, unchanged, retired, flagged, errors: [{ row, message }], batch }.
--   * every row is tried; if ANY row has an error nothing at all is stored
--   * safe to run twice: rows are matched on their natural key, and a second
--     load of the same file changes nothing
--   * one row in travel_refresh_logs per load, including failed ones
-- Counting: a replaced benchmark counts as one "updated" and one "retired". A
-- benchmark held for review counts as "inserted" and "flagged" (the live row
-- stays; an older held row it takes the place of counts as "retired").
-- "flagged" = benchmarks held as needs_review plus observations flagged.
-- A benchmark whose source is SplitPro research or community data is refused
-- when p_actor is given (an admin import); the database owner's own load
-- (p_actor null) may carry them, so the data files can be loaded again.
create or replace function private.travel_load(p_kind text, p_rows jsonb, p_actor uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  date_re  constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
  num_re   constant text := '^-?[0-9]{1,6}(\.[0-9]{1,8})?$';
  started  timestamptz := clock_timestamp();
  allowed  text[];
  cap      integer;
  n        integer;
  i        integer := 0;
  raw      jsonb;
  r        jsonb;
  errs     jsonb := '[]'::jsonb;
  seen     jsonb := '{}'::jsonb;
  n_ins    integer := 0;
  n_upd    integer := 0;
  n_unch   integer := 0;
  n_ret    integer := 0;
  n_flag   integer := 0;
  n_err    integer := 0;
  v_batch  uuid;
  outcome  text;
  k        text;
  msg      text;
  cname    text;
  bad      text;
  v        text;
  was_new  boolean;
  res      jsonb;
  -- per-row values
  v_code   text;
  v_name   text;
  v_cur    text;
  v_cur2   text;
  v_country text;
  v_region text;
  v_geo    bigint;
  v_lat    numeric;
  v_lon    numeric;
  v_id     uuid;
  v_city   uuid;
  v_dest   uuid;
  v_src    uuid;
  v_slug   text;
  v_months integer[];
  v_tags   text[];
  b1       boolean;
  b2       boolean;
  b3       boolean;
  v_int    integer;
  v_d1     date;
  v_d2     date;
  v_amt    bigint;
  v_low    bigint;
  v_high   bigint;
  v_fee    bigint;
  v_pfee   bigint;
  v_ofee   bigint;
  v_occ    smallint;
  v_cat    text;
  v_sub    text;
  v_unit   text;
  v_style  text;
  v_applies text;
  v_basis  text;
  v_url    text;
  v_mode   text;
  v_pass   text;
  flags    text[];
  ex       smallint;
  v_rate   numeric;
  v_rdate  date;
  v_inr    numeric;
  v_temp   numeric;
  v_rain   numeric;
  visa     public.travel_visa_info;
begin
  -- The kind decides the columns and the row limit. A fixed list; no SQL is built from input.
  if p_kind = 'currencies' then
    cap := 400;  allowed := array['code', 'name', 'minor_exponent', 'symbol'];
  elsif p_kind = 'countries' then
    cap := 400;  allowed := array['code', 'name', 'currency_code', 'secondary_currency_code', 'continent',
                                  'visa_information_url', 'visa_link_policy'];
  elsif p_kind = 'cities' then
    cap := 2000; allowed := array['geonames_id', 'country_code', 'name', 'region', 'latitude', 'longitude',
                                  'timezone', 'destination_type'];
  elsif p_kind = 'destinations' then
    cap := 1000; allowed := array['slug', 'name', 'kind', 'city_geonames_id', 'description', 'gateway_airport_iata',
                                  'popular_months', 'tags', 'active'];
  elsif p_kind = 'sources' then
    cap := 500;  allowed := array['slug', 'name', 'source_type', 'url', 'licence', 'commercial_use_allowed',
                                  'reuse_basis', 'attribution_text', 'link_policy', 'reliability',
                                  'licence_checked_at', 'notes'];
  elsif p_kind = 'benchmarks' then
    cap := 2000; allowed := array['destination_slug', 'category', 'subcategory', 'label', 'travel_style', 'unit_type',
                                  'amount_low', 'amount_typical', 'amount_high', 'currency_code', 'occupancy',
                                  'applies_to', 'season_from', 'season_to', 'geo_scope', 'basis', 'source_slug',
                                  'source_url', 'valid_until', 'override_reason', 'internal_notes',
                                  'observed_on', 'source_edition', 'source_effective_date'];
  elsif p_kind = 'observations' then
    cap := 2000; allowed := array['destination_slug', 'category', 'subcategory', 'label', 'travel_style', 'unit_type',
                                  'basis', 'applies_to', 'occupancy', 'amount', 'amount_low', 'amount_high',
                                  'currency_code', 'source_slug', 'source_url', 'observed_on', 'season_from',
                                  'season_to', 'notes', 'source_edition', 'source_effective_date'];
  elsif p_kind = 'visa' then
    cap := 1000; allowed := array['destination_country', 'passport_country', 'entry_mode', 'visa_type', 'fee',
                                  'processing_fee', 'other_mandatory_fee', 'other_mandatory_fee_label', 'fee_currency',
                                  'has_unquantified_extra', 'unquantified_extra_label', 'stay_days', 'entries',
                                  'validity_note', 'conditional', 'conditions_note', 'free_form_note', 'valid_from',
                                  'valid_until', 'source_slug', 'official_source_url', 'source_owner', 'link_policy',
                                  'internal_notes', 'is_default'];
  elsif p_kind = 'seasonal' then
    cap := 5000; allowed := array['destination_slug', 'month', 'season_type', 'demand_level', 'mean_temp_c',
                                  'rainfall_mm', 'climate_source_slug'];
  elsif p_kind = 'holidays' then
    cap := 5000; allowed := array['country_code', 'holiday_date', 'name', 'tentative', 'source_slug'];
  else
    raise exception 'Unknown kind of data file: %', left(coalesce(p_kind, '(none)'), 40) using errcode = '22023';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'The rows must be a list' using errcode = '22023';
  end if;
  if p_actor is not null and not exists (select 1 from auth.users u where u.id = p_actor) then
    raise exception 'Unknown user for this load' using errcode = '22023';
  end if;
  n := jsonb_array_length(p_rows);

  if n > cap then
    errs := jsonb_build_array(jsonb_build_object('row', 0, 'message',
      format('too many rows: %s (the limit for %s is %s per load)', n, p_kind, cap)));
    n_err := 1;
  else
    -- Everything below happens inside one block. If any row fails, the block
    -- is abandoned and every write in it is undone; only the error list survives.
    begin
      v_batch := gen_random_uuid();
      perform set_config('travel.defer_version_bump', '1', true);

      for raw in select e.value from jsonb_array_elements(p_rows) with ordinality as e(value, ord) order by e.ord loop
        i := i + 1;
        outcome := null;
        begin
          if jsonb_typeof(raw) <> 'object' then
            raise exception 'the row is not a set of named values' using errcode = '22023';
          end if;
          select string_agg(left(x, 40), ', ') into bad from jsonb_object_keys(raw) x where x <> all (allowed);
          if bad is not null then
            raise exception 'unknown column: %', bad using errcode = '22023';
          end if;
          -- Trim every value; an empty cell is "no value".
          select coalesce(jsonb_object_agg(e.key, btrim(e.value)), '{}'::jsonb) into r
          from jsonb_each_text(raw) e where e.value is not null and btrim(e.value) <> '';

          -- ===== currencies =====
          if p_kind = 'currencies' then
            v_code := upper(r ->> 'code');
            if v_code is null or v_code !~ '^[A-Z]{3}$' then
              raise exception 'code must be a three-letter currency code' using errcode = '22023';
            end if;
            k := v_code;
            v_name := private.clean_text(r ->> 'name', 'name', 80);
            v := coalesce(r ->> 'minor_exponent', '2');
            if v not in ('0', '2', '3') then
              raise exception 'minor_exponent must be 0, 2 or 3' using errcode = '22023';
            end if;
            v_int := v::integer;
            -- Stored amounts are minor units: changing the exponent would silently change every one of them.
            if exists (select 1 from public.currencies cu where cu.code = v_code and cu.minor_exponent <> v_int)
               and (exists (select 1 from public.travel_cost_benchmarks b where b.currency_code = v_code)
                 or exists (select 1 from public.travel_price_observations o where o.original_currency = v_code)
                 or exists (select 1 from public.travel_visa_info vi where vi.fee_currency = v_code)) then
              raise exception 'the minor_exponent of % cannot change once amounts are stored in it', v_code using errcode = '22023';
            end if;
            insert into public.currencies as t (code, name, minor_exponent, symbol)
            values (v_code, v_name, v_int, r ->> 'symbol')
            on conflict (code) do update set name = excluded.name, minor_exponent = excluded.minor_exponent, symbol = excluded.symbol
              where (t.name, t.minor_exponent, t.symbol) is distinct from (excluded.name, excluded.minor_exponent, excluded.symbol)
            returning (xmax = 0) into was_new;
            outcome := case when not found then 'unchanged' when was_new then 'inserted' else 'updated' end;

          -- ===== countries =====
          elsif p_kind = 'countries' then
            v_code := upper(r ->> 'code');
            if v_code is null or v_code !~ '^[A-Z]{2}$' then
              raise exception 'code must be a two-letter country code' using errcode = '22023';
            end if;
            k := v_code;
            v_name := private.clean_text(r ->> 'name', 'name', 80);
            v_cur := upper(r ->> 'currency_code');
            if v_cur is null then raise exception 'currency_code is required' using errcode = '22023'; end if;
            if not exists (select 1 from public.currencies cu where cu.code = v_cur) then
              raise exception 'unknown currency %', left(v_cur, 12) using errcode = '22023';
            end if;
            v_cur2 := upper(r ->> 'secondary_currency_code');
            if v_cur2 is not null and not exists (select 1 from public.currencies cu where cu.code = v_cur2) then
              raise exception 'unknown currency %', left(v_cur2, 12) using errcode = '22023';
            end if;
            insert into public.travel_countries as t
              (code, name, currency_code, secondary_currency_code, continent, visa_information_url, visa_link_policy)
            values (v_code, v_name, v_cur, v_cur2, r ->> 'continent', r ->> 'visa_information_url',
                    coalesce(lower(r ->> 'visa_link_policy'), 'name_only'))
            on conflict (code) do update set name = excluded.name, currency_code = excluded.currency_code,
              secondary_currency_code = excluded.secondary_currency_code, continent = excluded.continent,
              visa_information_url = excluded.visa_information_url, visa_link_policy = excluded.visa_link_policy
              where (t.name, t.currency_code, t.secondary_currency_code, t.continent, t.visa_information_url, t.visa_link_policy)
                is distinct from (excluded.name, excluded.currency_code, excluded.secondary_currency_code, excluded.continent,
                                  excluded.visa_information_url, excluded.visa_link_policy)
            returning (xmax = 0) into was_new;
            outcome := case when not found then 'unchanged' when was_new then 'inserted' else 'updated' end;

          -- ===== cities =====
          elsif p_kind = 'cities' then
            v_country := upper(r ->> 'country_code');
            if v_country is null then raise exception 'country_code is required' using errcode = '22023'; end if;
            if not exists (select 1 from public.travel_countries co where co.code = v_country) then
              raise exception 'unknown country %', left(v_country, 12) using errcode = '22023';
            end if;
            v_name := private.clean_text(r ->> 'name', 'name', 80);
            v_region := r ->> 'region';
            v_geo := null; v_lat := null; v_lon := null; v_id := null;
            if r ? 'geonames_id' then
              if (r ->> 'geonames_id') !~ '^[0-9]{1,15}$' then
                raise exception 'geonames_id must be a whole number' using errcode = '22023';
              end if;
              v_geo := (r ->> 'geonames_id')::bigint;
            end if;
            if r ? 'latitude' then
              if (r ->> 'latitude') !~ num_re then raise exception 'latitude is not a number' using errcode = '22023'; end if;
              v_lat := round((r ->> 'latitude')::numeric, 5);
            end if;
            if r ? 'longitude' then
              if (r ->> 'longitude') !~ num_re then raise exception 'longitude is not a number' using errcode = '22023'; end if;
              v_lon := round((r ->> 'longitude')::numeric, 5);
            end if;
            k := coalesce('g:' || v_geo::text, 'n:' || v_country || '|' || lower(v_name) || '|' || lower(coalesce(v_region, '')));

            if v_geo is not null then
              select c.id into v_id from public.travel_cities c where c.geonames_id = v_geo;
            end if;
            if v_id is null then
              -- Matched by name: a city typed in by hand earlier, or a file without ids.
              select c.id into v_id from public.travel_cities c
              where c.country_code = v_country and lower(btrim(c.name)) = lower(v_name)
                and lower(coalesce(btrim(c.region), '')) = lower(coalesce(v_region, ''))
                and (v_geo is null or c.geonames_id is null);
            end if;
            if v_id is null then
              insert into public.travel_cities (country_code, name, region, latitude, longitude, timezone, geonames_id, destination_type)
              values (v_country, v_name, v_region, v_lat, v_lon, r ->> 'timezone', v_geo, r ->> 'destination_type');
              outcome := 'inserted';
            else
              update public.travel_cities c set country_code = v_country, name = v_name, region = v_region,
                latitude = v_lat, longitude = v_lon, timezone = r ->> 'timezone',
                geonames_id = coalesce(v_geo, c.geonames_id), destination_type = r ->> 'destination_type'
              where c.id = v_id
                and (c.country_code::text, c.name, c.region, c.latitude, c.longitude, c.timezone, c.geonames_id, c.destination_type)
                  is distinct from (v_country, v_name, v_region, v_lat, v_lon, r ->> 'timezone',
                                    coalesce(v_geo, c.geonames_id), r ->> 'destination_type');
              outcome := case when found then 'updated' else 'unchanged' end;
            end if;

          -- ===== destinations =====
          elsif p_kind = 'destinations' then
            v_slug := lower(r ->> 'slug');
            if v_slug is null then raise exception 'slug is required' using errcode = '22023'; end if;
            k := v_slug;
            v_name := private.clean_text(r ->> 'name', 'name', 80);
            v := r ->> 'city_geonames_id';
            if v is null or v !~ '^[0-9]{1,15}$' then
              raise exception 'city_geonames_id is required and must be a whole number' using errcode = '22023';
            end if;
            select c.id into v_city from public.travel_cities c where c.geonames_id = v::bigint;
            if v_city is null then
              raise exception 'unknown city with geonames id % (load the cities file first)', v using errcode = '22023';
            end if;
            v_months := '{}';
            if r ? 'popular_months' then
              if (r ->> 'popular_months') !~ '^[0-9]{1,2}( *\| *[0-9]{1,2})*$' then
                raise exception 'popular_months must be month numbers separated by | (for example 11|12|1)' using errcode = '22023';
              end if;
              select coalesce(array_agg(distinct m order by m), '{}') into v_months
              from (select btrim(x)::integer as m from unnest(string_to_array(r ->> 'popular_months', '|')) x) q;
            end if;
            select coalesce(array_agg(distinct tg order by tg), '{}') into v_tags
            from (select lower(btrim(x)) as tg from unnest(string_to_array(coalesce(r ->> 'tags', ''), '|')) x) q
            where tg <> '';
            if exists (select 1 from unnest(v_tags) tg where char_length(tg) > 40) then
              raise exception 'a tag is too long (max 40 characters)' using errcode = '22023';
            end if;
            v := lower(coalesce(r ->> 'active', 'true'));
            if v in ('true', 't', 'yes', 'y', '1') then b1 := true;
            elsif v in ('false', 'f', 'no', 'n', '0') then b1 := false;
            else raise exception 'active must be true or false' using errcode = '22023';
            end if;
            insert into public.travel_destinations as t
              (slug, city_id, name, kind, description, gateway_airport_iata, popular_months, tags, active, created_by)
            values (v_slug, v_city, v_name, coalesce(lower(r ->> 'kind'), 'city'), r ->> 'description',
                    upper(r ->> 'gateway_airport_iata'), v_months, v_tags, b1, p_actor)
            on conflict (slug) do update set city_id = excluded.city_id, name = excluded.name, kind = excluded.kind,
              description = excluded.description, gateway_airport_iata = excluded.gateway_airport_iata,
              popular_months = excluded.popular_months, tags = excluded.tags, active = excluded.active
              where (t.city_id, t.name, t.kind, t.description, t.gateway_airport_iata, t.popular_months, t.tags, t.active)
                is distinct from (excluded.city_id, excluded.name, excluded.kind, excluded.description,
                                  excluded.gateway_airport_iata, excluded.popular_months, excluded.tags, excluded.active)
            returning (xmax = 0) into was_new;
            outcome := case when not found then 'unchanged' when was_new then 'inserted' else 'updated' end;

          -- ===== sources =====
          elsif p_kind = 'sources' then
            v_slug := lower(r ->> 'slug');
            if v_slug is null then raise exception 'slug is required' using errcode = '22023'; end if;
            k := v_slug;
            v_name := private.clean_text(r ->> 'name', 'name', 120);
            v := lower(r ->> 'commercial_use_allowed');
            if v in ('true', 't', 'yes', 'y', '1') then b1 := true;
            elsif v in ('false', 'f', 'no', 'n', '0') then b1 := false;
            else raise exception 'commercial_use_allowed must be true or false' using errcode = '22023';
            end if;
            v := coalesce(r ->> 'reliability', '3');
            if v !~ '^[1-5]$' then raise exception 'reliability must be a number from 1 to 5' using errcode = '22023'; end if;
            v_int := v::integer;
            v_d1 := null;
            if r ? 'licence_checked_at' then
              if (r ->> 'licence_checked_at') !~ date_re then
                raise exception 'licence_checked_at must be a date like 2026-01-31' using errcode = '22023';
              end if;
              v_d1 := (r ->> 'licence_checked_at')::date;
            end if;
            if not (r ? 'source_type') then raise exception 'source_type is required' using errcode = '22023'; end if;
            if not (r ? 'reuse_basis') then raise exception 'reuse_basis is required' using errcode = '22023'; end if;
            insert into public.travel_data_sources as t
              (slug, name, source_type, url, licence, commercial_use_allowed, reuse_basis, attribution_text, link_policy,
               reliability, licence_checked_at, notes, created_by)
            values (v_slug, v_name, lower(r ->> 'source_type'), r ->> 'url', r ->> 'licence', b1, lower(r ->> 'reuse_basis'),
                    r ->> 'attribution_text', coalesce(lower(r ->> 'link_policy'), 'name_only'), v_int, v_d1, r ->> 'notes', p_actor)
            on conflict (slug) do update set name = excluded.name, source_type = excluded.source_type, url = excluded.url,
              licence = excluded.licence, commercial_use_allowed = excluded.commercial_use_allowed,
              reuse_basis = excluded.reuse_basis, attribution_text = excluded.attribution_text,
              link_policy = excluded.link_policy, reliability = excluded.reliability,
              licence_checked_at = excluded.licence_checked_at, notes = excluded.notes
              where (t.name, t.source_type, t.url, t.licence, t.commercial_use_allowed, t.reuse_basis, t.attribution_text,
                     t.link_policy, t.reliability, t.licence_checked_at, t.notes)
                is distinct from (excluded.name, excluded.source_type, excluded.url, excluded.licence,
                                  excluded.commercial_use_allowed, excluded.reuse_basis, excluded.attribution_text,
                                  excluded.link_policy, excluded.reliability, excluded.licence_checked_at, excluded.notes)
            returning (xmax = 0) into was_new;
            outcome := case when not found then 'unchanged' when was_new then 'inserted' else 'updated' end;

          -- ===== benchmarks =====
          elsif p_kind = 'benchmarks' then
            k := lower(concat_ws('|', coalesce(r ->> 'destination_slug', ''), coalesce(r ->> 'category', ''),
                   coalesce(r ->> 'subcategory', ''), coalesce(r ->> 'travel_style', 'any'), coalesce(r ->> 'unit_type', ''),
                   coalesce(r ->> 'applies_to', 'any'), coalesce(r ->> 'basis', 'observed'),
                   coalesce(r ->> 'season_from', ''), coalesce(r ->> 'season_to', '')));
            if seen ? k then
              raise exception 'the same figure appears twice in this file (see row %)', seen ->> k using errcode = '22023';
            end if;
            res := private.travel_put_benchmark(r, p_actor, v_batch, 'load');
            outcome := case res ->> 'action' when 'inserted' then 'inserted' when 'replaced' then 'updated' else 'unchanged' end;
            n_ret := n_ret + coalesce((res ->> 'retired')::integer, 0);
            if res ->> 'action' <> 'unchanged' and res ->> 'status' = 'needs_review' then n_flag := n_flag + 1; end if;

          -- ===== observations =====
          elsif p_kind = 'observations' then
            v_slug := lower(r ->> 'destination_slug');
            if v_slug is null then raise exception 'destination_slug is required' using errcode = '22023'; end if;
            select d.id into v_dest from public.travel_destinations d where d.slug = v_slug;
            if v_dest is null then raise exception 'unknown destination %', left(v_slug, 60) using errcode = '22023'; end if;
            v := lower(r ->> 'source_slug');
            if v is null then raise exception 'source_slug is required' using errcode = '22023'; end if;
            select s.id into v_src from public.travel_data_sources s where s.slug = v;
            if v_src is null then raise exception 'unknown source %', left(v, 60) using errcode = '22023'; end if;
            v_cat := lower(r ->> 'category');
            v_sub := lower(r ->> 'subcategory');
            v_unit := lower(r ->> 'unit_type');
            if v_cat is null then raise exception 'category is required' using errcode = '22023'; end if;
            if v_sub is null then raise exception 'subcategory is required' using errcode = '22023'; end if;
            if v_unit is null then raise exception 'unit_type is required' using errcode = '22023'; end if;
            v_style := coalesce(lower(r ->> 'travel_style'), 'any');
            v_applies := coalesce(lower(r ->> 'applies_to'), 'any');
            v_basis := coalesce(lower(r ->> 'basis'), 'observed');
            v_url := r ->> 'source_url';
            v_cur := upper(r ->> 'currency_code');
            if v_cur is null then raise exception 'currency_code is required' using errcode = '22023'; end if;
            v_amt := private.travel_to_minor(r ->> 'amount', v_cur);
            if v_amt is null then raise exception 'amount is required' using errcode = '22023'; end if;
            v_low := private.travel_to_minor(r ->> 'amount_low', v_cur);
            v_high := private.travel_to_minor(r ->> 'amount_high', v_cur);
            v := r ->> 'observed_on';
            if v is null then raise exception 'observed_on is required' using errcode = '22023'; end if;
            if v !~ date_re then raise exception 'observed_on must be a date like 2026-01-31' using errcode = '22023'; end if;
            v_d1 := v::date;
            if v_d1 > current_date + 1 then
              raise exception 'observed_on is in the future' using errcode = '22023';
            end if;
            v_occ := null;
            if r ? 'occupancy' then
              if (r ->> 'occupancy') !~ '^[0-9]{1,2}$' then
                raise exception 'occupancy must be a whole number from 1 to 20' using errcode = '22023';
              end if;
              v_occ := (r ->> 'occupancy')::smallint;
            end if;
            v_d2 := null;
            if r ? 'source_effective_date' then
              if (r ->> 'source_effective_date') !~ date_re then
                raise exception 'source_effective_date must be a date like 2026-01-31' using errcode = '22023';
              end if;
              v_d2 := (r ->> 'source_effective_date')::date;
            end if;
            -- The same unit rule the published figures follow.
            if not exists (
                select 1 from public.travel_sanity_bands sb where sb.category = v_cat and sb.unit_type = v_unit) then
              raise exception 'unit % is not allowed for category %', left(v_unit, 40), left(v_cat, 40) using errcode = '22023';
            end if;

            if exists (
                select 1 from public.travel_price_observations o
                where o.destination_id = v_dest and o.category = v_cat and o.subcategory = v_sub and o.unit_type = v_unit
                  and o.travel_style = v_style and o.applies_to = v_applies and o.basis = v_basis
                  and o.source_id = v_src and o.observed_on = v_d1 and coalesce(o.source_url, '') = coalesce(v_url, '')) then
              outcome := 'unchanged';   -- already stored: readings are never rewritten
            else
              flags := private.travel_check_row(jsonb_build_object(
                'destination_id', v_dest, 'category', v_cat, 'subcategory', v_sub, 'unit_type', v_unit,
                'travel_style', v_style, 'applies_to', v_applies, 'basis', v_basis,
                'season_from', r ->> 'season_from', 'season_to', r ->> 'season_to', 'currency_code', v_cur,
                'amount_minor', v_amt, 'source_id', v_src, 'source_url', v_url, 'observed_on', v_d1));
              -- Rupee value at the time of reading, with the rate that produced it.
              v_inr := null; v_rate := null; v_rdate := null;
              if v_cur = 'INR' then
                v_inr := v_amt;
              else
                select cu.minor_exponent into ex from public.currencies cu where cu.code = v_cur;
                select x.rate, x.rate_date into v_rate, v_rdate from public.exchange_rates x
                where x.quote = v_cur and x.status = 'accepted' and x.rate_date <= v_d1
                order by x.rate_date desc, x.retrieved_at desc, x.id desc
                limit 1;
                if v_rate is not null then
                  v_inr := round(v_amt * power(10::numeric, 2 - ex) / v_rate);
                  if v_inr > 100000000000 then v_inr := null; v_rate := null; v_rdate := null; end if;
                end if;
              end if;
              insert into public.travel_price_observations
                (destination_id, category, subcategory, label, travel_style, unit_type, basis, applies_to, occupancy,
                 original_amount_minor, original_low_minor, original_high_minor, original_currency,
                 normalized_inr_minor, rate_used, rate_date, source_id, source_url, observed_on, source_edition,
                 source_effective_date, season_from, season_to, status, flags, notes, created_by)
              values
                (v_dest, v_cat, v_sub, r ->> 'label', v_style, v_unit, v_basis, v_applies, v_occ,
                 v_amt, v_low, v_high, v_cur, v_inr::bigint, v_rate, v_rdate, v_src, v_url, v_d1,
                 r ->> 'source_edition', v_d2, r ->> 'season_from', r ->> 'season_to',
                 case when coalesce(array_length(flags, 1), 0) > 0 then 'flagged' else 'pending' end, flags, r ->> 'notes', p_actor);
              outcome := 'inserted';
              if coalesce(array_length(flags, 1), 0) > 0 then n_flag := n_flag + 1; end if;
            end if;
            k := null;   -- a repeat inside the file is simply "already stored"

          -- ===== visa =====
          elsif p_kind = 'visa' then
            v_country := upper(r ->> 'destination_country');
            if v_country is null then raise exception 'destination_country is required' using errcode = '22023'; end if;
            if not exists (select 1 from public.travel_countries co where co.code = v_country) then
              raise exception 'unknown country %', left(v_country, 12) using errcode = '22023';
            end if;
            v_pass := upper(r ->> 'passport_country');
            if v_pass is null or v_pass !~ '^[A-Z]{2}$' then
              raise exception 'passport_country must be a two-letter country code' using errcode = '22023';
            end if;
            v_mode := lower(r ->> 'entry_mode');
            if v_mode is null then raise exception 'entry_mode is required' using errcode = '22023'; end if;
            v := lower(r ->> 'source_slug');
            if v is null then raise exception 'source_slug is required' using errcode = '22023'; end if;
            select s.id into v_src from public.travel_data_sources s where s.slug = v;
            if v_src is null then raise exception 'unknown source %', left(v, 60) using errcode = '22023'; end if;

            v := lower(coalesce(r ->> 'conditional', 'false'));
            if v in ('true', 't', 'yes', 'y', '1') then b1 := true;
            elsif v in ('false', 'f', 'no', 'n', '0') then b1 := false;
            else raise exception 'conditional must be true or false' using errcode = '22023';
            end if;
            v := lower(coalesce(r ->> 'has_unquantified_extra', 'false'));
            if v in ('true', 't', 'yes', 'y', '1') then b2 := true;
            elsif v in ('false', 'f', 'no', 'n', '0') then b2 := false;
            else raise exception 'has_unquantified_extra must be true or false' using errcode = '22023';
            end if;
            v := lower(coalesce(r ->> 'is_default', 'false'));
            if v in ('true', 't', 'yes', 'y', '1') then b3 := true;
            elsif v in ('false', 'f', 'no', 'n', '0') then b3 := false;
            else raise exception 'is_default must be true or false' using errcode = '22023';
            end if;

            v_d1 := null; v_d2 := null;
            if r ? 'valid_from' then
              if (r ->> 'valid_from') !~ date_re then raise exception 'valid_from must be a date like 2026-01-31' using errcode = '22023'; end if;
              v_d1 := (r ->> 'valid_from')::date;
            end if;
            if r ? 'valid_until' then
              if (r ->> 'valid_until') !~ date_re then raise exception 'valid_until must be a date like 2026-01-31' using errcode = '22023'; end if;
              v_d2 := (r ->> 'valid_until')::date;
            end if;
            if v_d1 is not null and v_d2 is not null and v_d2 < v_d1 then
              raise exception 'valid_until is before valid_from' using errcode = '22023';
            end if;

            v_cur := upper(r ->> 'fee_currency');
            if v_cur is null and (r ? 'fee' or r ? 'processing_fee' or r ? 'other_mandatory_fee') then
              raise exception 'fee_currency is required when a fee is given' using errcode = '22023';
            end if;
            if v_cur is not null and not exists (select 1 from public.currencies cu where cu.code = v_cur) then
              raise exception 'unknown currency %', left(v_cur, 12) using errcode = '22023';
            end if;
            -- An empty fee stays empty ("not stated"); 0 means "stated as free".
            v_fee  := private.travel_to_minor(r ->> 'fee', v_cur);
            v_pfee := private.travel_to_minor(r ->> 'processing_fee', v_cur);
            v_ofee := private.travel_to_minor(r ->> 'other_mandatory_fee', v_cur);

            v_int := null;
            if r ? 'stay_days' then
              if (r ->> 'stay_days') !~ '^[0-9]{1,4}$' then
                raise exception 'stay_days must be a whole number of days' using errcode = '22023';
              end if;
              v_int := (r ->> 'stay_days')::integer;
            end if;

            -- The natural key, the same one the table's unique index uses:
            -- country, passport, visa type, conditional and valid-from.
            k := concat_ws('|', v_country, v_pass, coalesce(r ->> 'visa_type', ''), b1::text, coalesce(v_d1::text, ''));
            visa := null;
            select * into visa from public.travel_visa_info t
            where t.destination_country = v_country and t.passport_country = v_pass
              and coalesce(t.visa_type, '') = coalesce(r ->> 'visa_type', '')
              and t.conditional = b1 and t.valid_from is not distinct from v_d1
            order by (t.verification_status <> 'retired') desc, t.created_at desc
            limit 1
            for update;

            if visa.id is null then
              insert into public.travel_visa_info
                (destination_country, passport_country, entry_mode, visa_type, fee_minor, processing_fee_minor,
                 other_mandatory_fee_minor, other_mandatory_fee_label, fee_currency, has_unquantified_extra,
                 unquantified_extra_label, stay_days, entries, validity_note, conditional, conditions_note,
                 free_form_note, valid_from, valid_until, source_id, official_source_url, source_owner, link_policy,
                 verification_status, internal_notes, is_default, created_by)
              values
                (v_country, v_pass, v_mode, r ->> 'visa_type', v_fee, v_pfee, v_ofee, r ->> 'other_mandatory_fee_label',
                 v_cur, b2, r ->> 'unquantified_extra_label', v_int, lower(r ->> 'entries'), r ->> 'validity_note', b1,
                 r ->> 'conditions_note', r ->> 'free_form_note', v_d1, v_d2, v_src, r ->> 'official_source_url',
                 r ->> 'source_owner', lower(r ->> 'link_policy'), 'unverified', r ->> 'internal_notes', b3, p_actor);
              outcome := 'inserted';
            elsif (visa.entry_mode, visa.is_default, visa.fee_minor, visa.processing_fee_minor, visa.other_mandatory_fee_minor,
                   visa.other_mandatory_fee_label, visa.fee_currency::text, visa.has_unquantified_extra,
                   visa.unquantified_extra_label, visa.stay_days, visa.entries, visa.validity_note, visa.conditions_note,
                   visa.free_form_note, visa.valid_until, visa.source_id, visa.official_source_url, visa.source_owner,
                   visa.link_policy, visa.internal_notes)
                  is not distinct from
                  (v_mode, b3, v_fee, v_pfee, v_ofee, r ->> 'other_mandatory_fee_label', v_cur, b2,
                   r ->> 'unquantified_extra_label', v_int, lower(r ->> 'entries'), r ->> 'validity_note',
                   r ->> 'conditions_note', r ->> 'free_form_note', v_d2, v_src, r ->> 'official_source_url',
                   r ->> 'source_owner', lower(r ->> 'link_policy'), r ->> 'internal_notes') then
              outcome := 'unchanged';
            else
              -- A changed visa row is no longer the row somebody checked.
              update public.travel_visa_info t set
                entry_mode = v_mode, is_default = b3, fee_minor = v_fee, processing_fee_minor = v_pfee,
                other_mandatory_fee_minor = v_ofee, other_mandatory_fee_label = r ->> 'other_mandatory_fee_label',
                fee_currency = v_cur, has_unquantified_extra = b2, unquantified_extra_label = r ->> 'unquantified_extra_label',
                stay_days = v_int, entries = lower(r ->> 'entries'), validity_note = r ->> 'validity_note',
                conditions_note = r ->> 'conditions_note', free_form_note = r ->> 'free_form_note', valid_until = v_d2,
                source_id = v_src, official_source_url = r ->> 'official_source_url', source_owner = r ->> 'source_owner',
                link_policy = lower(r ->> 'link_policy'), internal_notes = r ->> 'internal_notes',
                verification_status = 'unverified', verified_by = null, last_verified_at = null
              where t.id = visa.id;
              outcome := 'updated';
            end if;

          -- ===== seasonal =====
          elsif p_kind = 'seasonal' then
            v_slug := lower(r ->> 'destination_slug');
            if v_slug is null then raise exception 'destination_slug is required' using errcode = '22023'; end if;
            select d.id into v_dest from public.travel_destinations d where d.slug = v_slug;
            if v_dest is null then raise exception 'unknown destination %', left(v_slug, 60) using errcode = '22023'; end if;
            v := r ->> 'month';
            if v is null or v !~ '^(0?[1-9]|1[0-2])$' then
              raise exception 'month must be a number from 1 to 12' using errcode = '22023';
            end if;
            v_int := v::integer;
            k := v_slug || '|' || v_int::text;
            v_temp := null; v_rain := null; v_src := null;
            if r ? 'mean_temp_c' then
              if (r ->> 'mean_temp_c') !~ num_re then raise exception 'mean_temp_c is not a number' using errcode = '22023'; end if;
              v_temp := round((r ->> 'mean_temp_c')::numeric, 1);
            end if;
            if r ? 'rainfall_mm' then
              if (r ->> 'rainfall_mm') !~ num_re then raise exception 'rainfall_mm is not a number' using errcode = '22023'; end if;
              v_rain := round((r ->> 'rainfall_mm')::numeric, 1);
            end if;
            if r ? 'climate_source_slug' then
              v := lower(r ->> 'climate_source_slug');
              select s.id into v_src from public.travel_data_sources s where s.slug = v;
              if v_src is null then raise exception 'unknown source %', left(v, 60) using errcode = '22023'; end if;
            elsif v_temp is not null or v_rain is not null then
              raise exception 'climate_source_slug is required when a climate figure is given' using errcode = '22023';
            end if;
            insert into public.travel_seasonal_data as t
              (destination_id, month, season_type, demand_level, mean_temp_c, rainfall_mm, climate_source_id)
            values (v_dest, v_int, lower(r ->> 'season_type'), lower(r ->> 'demand_level'), v_temp, v_rain, v_src)
            on conflict (destination_id, month) do update set season_type = excluded.season_type,
              demand_level = excluded.demand_level, mean_temp_c = excluded.mean_temp_c, rainfall_mm = excluded.rainfall_mm,
              climate_source_id = excluded.climate_source_id
              where (t.season_type, t.demand_level, t.mean_temp_c, t.rainfall_mm, t.climate_source_id)
                is distinct from (excluded.season_type, excluded.demand_level, excluded.mean_temp_c, excluded.rainfall_mm,
                                  excluded.climate_source_id)
            returning (xmax = 0) into was_new;
            outcome := case when not found then 'unchanged' when was_new then 'inserted' else 'updated' end;

          -- ===== holidays =====
          else
            v_country := upper(r ->> 'country_code');
            if v_country is null then raise exception 'country_code is required' using errcode = '22023'; end if;
            if not exists (select 1 from public.travel_countries co where co.code = v_country) then
              raise exception 'unknown country %', left(v_country, 12) using errcode = '22023';
            end if;
            v := r ->> 'holiday_date';
            if v is null or v !~ date_re then
              raise exception 'holiday_date is required and must be a date like 2026-01-31' using errcode = '22023';
            end if;
            v_d1 := v::date;
            v_name := private.clean_text(r ->> 'name', 'name', 120);
            k := v_country || '|' || v_d1::text || '|' || v_name;
            v := lower(coalesce(r ->> 'tentative', 'false'));
            if v in ('true', 't', 'yes', 'y', '1') then b1 := true;
            elsif v in ('false', 'f', 'no', 'n', '0') then b1 := false;
            else raise exception 'tentative must be true or false' using errcode = '22023';
            end if;
            v := lower(r ->> 'source_slug');
            if v is null then raise exception 'source_slug is required' using errcode = '22023'; end if;
            select s.id into v_src from public.travel_data_sources s where s.slug = v;
            if v_src is null then raise exception 'unknown source %', left(v, 60) using errcode = '22023'; end if;
            insert into public.travel_public_holidays as t (country_code, holiday_date, name, tentative, source_id)
            values (v_country, v_d1, v_name, b1, v_src)
            on conflict (country_code, holiday_date, name) do update set tentative = excluded.tentative, source_id = excluded.source_id
              where (t.tentative, t.source_id) is distinct from (excluded.tentative, excluded.source_id)
            returning (xmax = 0) into was_new;
            outcome := case when not found then 'unchanged' when was_new then 'inserted' else 'updated' end;
          end if;

          -- The same key twice in one file is a mistake in the file, not an update.
          if k is not null then
            if seen ? k and p_kind <> 'benchmarks' then
              raise exception 'the same key appears twice in this file (see row %)', seen ->> k using errcode = '22023';
            end if;
            seen := seen || jsonb_build_object(k, i);
          end if;

          if outcome = 'inserted' then n_ins := n_ins + 1;
          elsif outcome = 'updated' then n_upd := n_upd + 1;
          else n_unch := n_unch + 1;
          end if;
        exception
          when invalid_parameter_value or no_data_found then
            errs := errs || jsonb_build_object('row', i, 'message', format('row %s: %s', i, sqlerrm));
          when check_violation then
            get stacked diagnostics cname = constraint_name;
            cname := regexp_replace(regexp_replace(coalesce(cname, ''),
              '^(currencies|travel_countries|travel_cities|travel_destinations|travel_data_sources|travel_cost_benchmarks|travel_price_observations|travel_visa_info|travel_seasonal_data|travel_public_holidays)_', ''),
              '_?check[0-9]*$', '');
            msg := case cname
                     when '' then 'some values do not fit together or are not allowed'
                     when 'dorm_unit' then
                       'a dorm bed is priced per_person_per_night and a room per_room_per_night; an official maximum is always per_room_per_night'
                     when 'transfer_unit' then 'an airport transfer is priced per_journey'
                     when 'unit_for_category' then 'that unit is not allowed for that category'
                     else format('%s has a value that is not allowed', cname) end;
            errs := errs || jsonb_build_object('row', i, 'message', format('row %s: %s', i, msg));
          when not_null_violation then
            get stacked diagnostics cname = column_name;
            errs := errs || jsonb_build_object('row', i, 'message', format('row %s: %s is required', i, coalesce(nullif(cname, ''), 'a value')));
          when unique_violation then
            errs := errs || jsonb_build_object('row', i, 'message', format('row %s: this row clashes with one that is already stored', i));
          when foreign_key_violation then
            errs := errs || jsonb_build_object('row', i, 'message', format('row %s: the row refers to something that does not exist', i));
          when string_data_right_truncation then
            errs := errs || jsonb_build_object('row', i, 'message', format('row %s: a value is too long', i));
          when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
            errs := errs || jsonb_build_object('row', i, 'message', format('row %s: a number or date is not valid', i));
        end;
      end loop;

      perform set_config('travel.defer_version_bump', '', true);
      n_err := jsonb_array_length(errs);
      if n_err > 0 then
        raise exception 'travel_load: abandoned' using errcode = 'TL000';
      end if;
      -- Observations are raw readings that users never see; everything else is served.
      if p_kind <> 'observations' and n_ins + n_upd + n_ret > 0 then
        perform private.travel_bump_version();
      end if;
    exception
      when sqlstate 'TL000' then
        -- Every write above has been undone.
        n_ins := 0; n_upd := 0; n_unch := 0; n_ret := 0; n_flag := 0;
    end;
  end if;

  insert into public.travel_refresh_logs
    (job, started_at, completed_at, records_processed, records_updated, records_rejected, status, error_message, actor)
  values
    ('load:' || p_kind, started, clock_timestamp(), n, n_ins + n_upd, n_err,
     case when n_err = 0 then 'ok' else 'failed' end,
     case when n_err = 0 then null else left(
       (select string_agg(e.value ->> 'message', '; ' order by e.ord)
        from jsonb_array_elements(errs) with ordinality as e(value, ord) where e.ord <= 8), 1000) end,
     p_actor);

  return jsonb_build_object(
    'ok', n_err = 0, 'kind', p_kind, 'processed', n, 'inserted', n_ins, 'updated', n_upd, 'unchanged', n_unch,
    'retired', n_ret, 'flagged', n_flag, 'errors', errs,
    'batch', case when p_kind = 'benchmarks' and n_err = 0 then v_batch end);
end;
$$;

-- ---------- Privileges ----------
-- Internal functions: no API role may call them.
revoke all on function private.travel_to_minor(text, text) from public, anon, authenticated;
revoke all on function private.travel_bump_version() from public, anon, authenticated;
revoke all on function private.travel_check_row(jsonb) from public, anon, authenticated;
revoke all on function private.travel_put_benchmark(jsonb, uuid, uuid, text) from public, anon, authenticated;
revoke all on function private.travel_load(text, jsonb, uuid) from public, anon, authenticated;
