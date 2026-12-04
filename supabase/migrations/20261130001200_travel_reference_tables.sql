-- ============================================================
-- Travel Cost Intelligence, phase 1 (part 1 of 3): tables and access rules
--
-- A destination cost database for the pre-trip estimator: currencies,
-- countries, cities, destinations, a source registry, published cost
-- benchmarks with their history, raw price observations, exchange rates,
-- seasons, holidays, visa rows, saved estimates and (switched off)
-- user contributions.
--
-- Access is deliberately stricter than the rest of the app: NO API role can
-- read or write the reference tables directly. Signed-in users read through
-- three functions (travel_destinations_list, travel_estimate_inputs and
-- travel_rates_latest), app admins through admin functions, and everything
-- else is refused. See docs/travel-cost-intelligence/03-architecture-and-plan.md.
--
-- Amounts are integer minor units of the row's own currency (see
-- currencies.minor_exponent), never floats. Nothing here holds a price:
-- data is loaded from reviewed files, not from migrations.
-- ============================================================

-- ---------- App administrators ----------
-- Who may manage the cost data. A row here is the ONLY thing that makes
-- someone an app admin (group roles are unrelated). Rows are added by the
-- database owner; no API role can see or change this table.
create table private.app_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  note       text check (note is null or char_length(note) <= 200),
  created_at timestamptz not null default now()
);
alter table private.app_admins enable row level security;
revoke all on private.app_admins from public, anon, authenticated;

create or replace function private.is_app_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.app_admins a where a.user_id = auth.uid());
$$;

create or replace function private.require_app_admin() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if not exists (select 1 from private.app_admins a where a.user_id = uid) then
    raise exception 'Only a SplitPro administrator can do this' using errcode = '42501';
  end if;
  return uid;
end;
$$;

-- Lets the app decide whether to show the admin area. Not a security check.
create or replace function public.am_i_app_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_app_admin();
$$;

revoke all on function private.is_app_admin(), private.require_app_admin() from public, anon, authenticated;
revoke all on function public.am_i_app_admin() from public, anon;
grant execute on function public.am_i_app_admin() to authenticated;

-- ---------- Currencies ----------
create table public.currencies (
  code           char(3) primary key check (code ~ '^[A-Z]{3}$'),
  name           text not null check (char_length(btrim(name)) between 1 and 80),
  minor_exponent smallint not null default 2 check (minor_exponent in (0, 2, 3)),
  symbol         text check (symbol is null or char_length(symbol) <= 8),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create trigger currencies_touch before update on public.currencies
  for each row execute function private.touch_updated_at();

-- ---------- Countries, cities, destinations ----------
create table public.travel_countries (
  code                    char(2) primary key check (code ~ '^[A-Z]{2}$'),
  name                    text not null check (char_length(btrim(name)) between 1 and 80),
  currency_code           char(3) not null references public.currencies (code),
  secondary_currency_code char(3) references public.currencies (code),   -- e.g. USD in the Maldives
  continent               text check (continent is null or char_length(continent) <= 40),
  visa_information_url    text check (visa_information_url is null
                            or (visa_information_url ~ '^https://' and char_length(visa_information_url) <= 500)),
  visa_link_policy        text not null default 'name_only'
                            check (visa_link_policy in ('deep_link', 'home_page_only', 'name_only')),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
create index travel_countries_currency_idx on public.travel_countries (currency_code);
create index travel_countries_secondary_currency_idx on public.travel_countries (secondary_currency_code);
create trigger travel_countries_touch before update on public.travel_countries
  for each row execute function private.touch_updated_at();

create table public.travel_cities (
  id               uuid primary key default gen_random_uuid(),
  country_code     char(2) not null references public.travel_countries (code),
  name             text not null check (char_length(btrim(name)) between 1 and 80),
  region           text check (region is null or char_length(region) <= 80),
  latitude         numeric(8,5) check (latitude is null or latitude between -90 and 90),
  longitude        numeric(8,5) check (longitude is null or longitude between -180 and 180),
  timezone         text check (timezone is null or char_length(timezone) <= 64),
  geonames_id      bigint unique,                 -- stable key for re-seeding from GeoNames
  destination_type text check (destination_type is null or char_length(destination_type) <= 40),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create unique index travel_cities_name_uidx
  on public.travel_cities (country_code, lower(btrim(name)), lower(coalesce(btrim(region), '')));
create trigger travel_cities_touch before update on public.travel_cities
  for each row execute function private.touch_updated_at();

create table public.travel_destinations (
  id                   uuid primary key default gen_random_uuid(),
  slug                 text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 2 and 60),
  city_id              uuid not null references public.travel_cities (id),
  name                 text not null check (char_length(btrim(name)) between 1 and 80),
  kind                 text not null default 'city' check (kind in ('city', 'region', 'island', 'country')),
  description          text check (description is null or char_length(description) <= 400),
  gateway_airport_iata char(3) check (gateway_airport_iata is null or gateway_airport_iata ~ '^[A-Z]{3}$'),
  -- SplitPro's own editorial note. It never changes an amount.
  popular_months       integer[] not null default '{}' check (popular_months <@ array[1,2,3,4,5,6,7,8,9,10,11,12]),
  tags                 text[] not null default '{}' check (coalesce(array_length(tags, 1), 0) <= 20),
  active               boolean not null default true,
  created_by           uuid references auth.users (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index travel_destinations_city_idx on public.travel_destinations (city_id);
create index travel_destinations_created_by_idx on public.travel_destinations (created_by);
create trigger travel_destinations_touch before update on public.travel_destinations
  for each row execute function private.touch_updated_at();

-- ---------- Source registry ----------
create table public.travel_data_sources (
  id                     uuid primary key default gen_random_uuid(),
  slug                   text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 2 and 60),
  name                   text not null check (char_length(btrim(name)) between 1 and 120),
  source_type            text not null check (source_type in
                           ('official', 'open_statistics', 'allowance_table', 'operator_research', 'community', 'api')),
  url                    text check (url is null or (url ~ '^https://' and char_length(url) <= 500)),
  licence                text check (licence is null or char_length(licence) <= 200),
  commercial_use_allowed boolean not null,
  reuse_basis            text not null check (reuse_basis in
                           ('open_licence', 'public_domain', 'facts_with_citation', 'written_permission', 'not_reusable')),
  attribution_text       text check (attribution_text is null or char_length(attribution_text) <= 400),
  -- How a figure from this source may point back to it. Default is the strictest.
  link_policy            text not null default 'name_only'
                           check (link_policy in ('deep_link', 'home_page_only', 'name_only')),
  reliability            smallint not null default 3 check (reliability between 1 and 5),
  licence_checked_at     date,
  notes                  text check (notes is null or char_length(notes) <= 500),
  created_by             uuid references auth.users (id) on delete set null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  check (commercial_use_allowed or reuse_basis = 'not_reusable'),
  check (not commercial_use_allowed or reuse_basis <> 'not_reusable')
);
create index travel_data_sources_created_by_idx on public.travel_data_sources (created_by);
create trigger travel_data_sources_touch before update on public.travel_data_sources
  for each row execute function private.touch_updated_at();

-- ---------- Cost benchmarks (the figures the estimator reads) ----------
-- A published figure is never edited in place: a change inserts a new row and
-- retires the old one (only status fields are updated). Every insert and
-- update is copied to travel_benchmark_history.
-- A new figure the quality checks question is held as 'needs_review' BESIDE
-- the live row, which stays served until an admin accepts the replacement.
create table public.travel_cost_benchmarks (
  id                   uuid primary key default gen_random_uuid(),
  destination_id       uuid not null references public.travel_destinations (id),
  category             text not null check (category in
                         ('accommodation', 'food', 'local_transport', 'activities', 'entry_levy', 'insurance', 'connectivity', 'misc')),
  subcategory          text not null check (subcategory ~ '^[a-z0-9_]{1,64}$'),
  label                text check (label is null or char_length(btrim(label)) between 1 and 80),   -- e.g. the attraction's name
  -- For accommodation, food and local transport the LEVEL is the subcategory;
  -- travel_style is an optional refinement and is usually 'any'.
  travel_style         text not null default 'any' check (travel_style in ('budget', 'comfort', 'luxury', 'any')),
  unit_type            text not null check (unit_type in
                         ('per_person', 'per_person_per_day', 'per_person_per_night', 'per_room_per_night', 'per_group',
                          'per_group_per_day', 'per_ride', 'per_journey', 'per_activity', 'per_trip')),
  amount_low_minor     bigint check (amount_low_minor is null or amount_low_minor between 0 and 100000000000),
  amount_typical_minor bigint check (amount_typical_minor is null or amount_typical_minor between 0 and 100000000000),
  amount_high_minor    bigint check (amount_high_minor is null or amount_high_minor between 0 and 100000000000),
  currency_code        char(3) not null references public.currencies (code),
  -- People one unit sleeps (accommodation) or one vehicle carries (local transport).
  occupancy            smallint check (occupancy is null or occupancy between 1 and 20),
  applies_to           text not null default 'any' check (applies_to in ('any', 'adult', 'child')),
  -- The source's own date range, as month-day. Both null = all year.
  season_from          text check (season_from is null or season_from ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  season_to            text check (season_to is null or season_to ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  geo_scope            text not null default 'exact' check (geo_scope in ('exact', 'city_or_region', 'country')),
  -- observed: a typical figure. from_price: the lowest posted price.
  -- ceiling: an official maximum; shown as context and NEVER part of a total.
  basis                text not null default 'observed' check (basis in ('observed', 'from_price', 'ceiling')),
  source_id            uuid not null references public.travel_data_sources (id),
  source_url           text check (source_url is null or (source_url ~ '^https://' and char_length(source_url) <= 500)),
  -- The date the source page was read. Used for freshness and for the "as of" label.
  observed_on          date not null default current_date,
  -- For a figure taken from a dated table: the table's edition ("November 2026")
  -- and the row's own effective date.
  source_edition       text check (source_edition is null or char_length(source_edition) <= 80),
  source_effective_date date,
  -- The page an admin read when verifying the figure. Admin only; never served.
  verified_page_url    text check (verified_page_url is null
                         or (verified_page_url ~ '^https://' and char_length(verified_page_url) <= 500)),
  verification_status  text not null default 'unverified'
                         check (verification_status in ('unverified', 'verified', 'needs_review', 'retired')),
  verified_by          uuid references auth.users (id) on delete set null,
  last_verified_at     timestamptz,
  valid_until          date,
  observation_count    integer not null default 1 check (observation_count between 0 and 100000),
  override_reason      text check (override_reason is null or char_length(override_reason) <= 300),
  internal_notes       text check (internal_notes is null or char_length(internal_notes) <= 500),
  retired_at           timestamptz,
  created_by           uuid references auth.users (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),

  constraint travel_cost_benchmarks_amounts_by_basis check (
    (basis in ('observed', 'from_price') and amount_typical_minor is not null)
    or (basis = 'ceiling' and amount_high_minor is not null and amount_typical_minor is null and amount_low_minor is null)),
  constraint travel_cost_benchmarks_amounts_ordered check (
    (amount_low_minor is null or amount_typical_minor is null or amount_low_minor <= amount_typical_minor)
    and (amount_typical_minor is null or amount_high_minor is null or amount_typical_minor <= amount_high_minor)
    and (amount_low_minor is null or amount_high_minor is null or amount_low_minor <= amount_high_minor)),
  constraint travel_cost_benchmarks_season_pair check ((season_from is null) = (season_to is null)),
  constraint travel_cost_benchmarks_occupancy_scope check (
    occupancy is null or category in ('accommodation', 'local_transport')),
  constraint travel_cost_benchmarks_retired_pair check ((verification_status = 'retired') = (retired_at is not null)),
  -- Fixed level lists where the level is the subcategory.
  constraint travel_cost_benchmarks_subcategory_lists check (
    (category <> 'accommodation' or subcategory in ('hostel_dorm_bed', 'budget_hotel', 'standard_hotel', 'premium_hotel', 'luxury_hotel', 'upper_reference'))
    and (category <> 'food' or subcategory in ('street_food', 'local_restaurants', 'mid_range', 'premium_dining', 'upper_reference'))
    and (category <> 'local_transport' or subcategory in ('public_transport', 'metro', 'bus', 'taxi', 'ride_hailing', 'rental_vehicle', 'airport_transfer'))),
  -- An official maximum (ceiling) describes exactly the place its table names,
  -- in every style: style 'any', geo_scope 'exact', and for accommodation and
  -- food the subcategory 'upper_reference', which nothing else may use. A
  -- country-wide "Other" row can therefore never be attached to a town.
  constraint travel_cost_benchmarks_ceiling_shape check (
    (basis <> 'ceiling'
     or (travel_style = 'any' and geo_scope = 'exact'
         and (category not in ('accommodation', 'food') or subcategory = 'upper_reference')))
    and (basis = 'ceiling' or category not in ('accommodation', 'food') or subcategory <> 'upper_reference')),
  -- An airport transfer is priced per journey, on top of the daily transport mode.
  constraint travel_cost_benchmarks_transfer_unit check (
    category <> 'local_transport' or subcategory <> 'airport_transfer' or unit_type = 'per_journey'),
  -- Which unit a category may use. Units are never mixed.
  constraint travel_cost_benchmarks_unit_for_category check (
    (category = 'accommodation' and unit_type in ('per_room_per_night', 'per_person_per_night'))
    or (category = 'food' and unit_type = 'per_person_per_day')
    or (category = 'local_transport' and unit_type in ('per_person_per_day', 'per_group_per_day', 'per_ride', 'per_journey'))
    or (category = 'activities' and unit_type in ('per_person_per_day', 'per_group_per_day', 'per_activity', 'per_group'))
    or (category = 'entry_levy' and unit_type = 'per_person')
    or (category in ('insurance', 'connectivity') and unit_type in ('per_person', 'per_person_per_day'))
    or (category = 'misc' and unit_type in ('per_person', 'per_person_per_day', 'per_group', 'per_trip'))),
  -- A dorm bed is priced per person; a room is priced per room. An official
  -- accommodation maximum is always per room.
  constraint travel_cost_benchmarks_dorm_unit check (
    category <> 'accommodation'
    or (basis = 'ceiling' and unit_type = 'per_room_per_night')
    or (basis <> 'ceiling' and (subcategory = 'hostel_dorm_bed') = (unit_type = 'per_person_per_night')))
);
-- One live (served) row per key. A ceiling and a typical figure may sit side by side.
create unique index travel_cost_benchmarks_live_uidx on public.travel_cost_benchmarks
  (destination_id, category, subcategory, travel_style, unit_type, applies_to, basis,
   coalesce(season_from, ''), coalesce(season_to, ''))
  where verification_status in ('verified', 'unverified');
-- ... and at most ONE pending replacement beside it, waiting for review.
create unique index travel_cost_benchmarks_pending_uidx on public.travel_cost_benchmarks
  (destination_id, category, subcategory, travel_style, unit_type, applies_to, basis,
   coalesce(season_from, ''), coalesce(season_to, ''))
  where verification_status = 'needs_review';
create index travel_cost_benchmarks_destination_idx on public.travel_cost_benchmarks (destination_id) where verification_status <> 'retired';
create index travel_cost_benchmarks_source_idx on public.travel_cost_benchmarks (source_id);
create index travel_cost_benchmarks_currency_idx on public.travel_cost_benchmarks (currency_code);
create index travel_cost_benchmarks_verified_by_idx on public.travel_cost_benchmarks (verified_by);
create index travel_cost_benchmarks_created_by_idx on public.travel_cost_benchmarks (created_by);
create trigger travel_cost_benchmarks_touch before update on public.travel_cost_benchmarks
  for each row execute function private.touch_updated_at();

-- Who changed which figure, and the way back. Admin only.
create table public.travel_benchmark_history (
  id           bigint generated always as identity primary key,
  benchmark_id uuid not null,                       -- no foreign key: history outlives everything
  action       text not null check (action in ('insert', 'update')),
  old_row      jsonb,
  new_row      jsonb not null,
  actor        uuid,
  import_batch uuid,
  at           timestamptz not null default now()
);
create index travel_benchmark_history_benchmark_idx on public.travel_benchmark_history (benchmark_id, at desc);

create or replace function private.travel_log_benchmark() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  batch text := nullif(current_setting('travel.import_batch', true), '');
  -- Set by private.travel_put_benchmark: who the change is made for, used when
  -- the database owner runs it and there is no signed-in user.
  named text := nullif(current_setting('travel.actor', true), '');
begin
  insert into public.travel_benchmark_history (benchmark_id, action, old_row, new_row, actor, import_batch)
  values (new.id, lower(tg_op), case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new),
          coalesce(auth.uid(), case when named is null then null else named::uuid end),
          case when batch is null then null else batch::uuid end);
  return new;
end;
$$;
create trigger travel_cost_benchmarks_history after insert or update on public.travel_cost_benchmarks
  for each row execute function private.travel_log_benchmark();

-- ---------- Price observations (append-only raw readings) ----------
create table public.travel_price_observations (
  id                    bigint generated always as identity primary key,
  destination_id        uuid not null references public.travel_destinations (id),
  category              text not null check (category in
                          ('accommodation', 'food', 'local_transport', 'activities', 'entry_levy', 'insurance', 'connectivity', 'misc')),
  subcategory           text not null check (subcategory ~ '^[a-z0-9_]{1,64}$'),
  label                 text check (label is null or char_length(btrim(label)) between 1 and 80),
  travel_style          text not null default 'any' check (travel_style in ('budget', 'comfort', 'luxury', 'any')),
  unit_type             text not null check (unit_type in
                          ('per_person', 'per_person_per_day', 'per_person_per_night', 'per_room_per_night', 'per_group',
                           'per_group_per_day', 'per_ride', 'per_journey', 'per_activity', 'per_trip')),
  basis                 text not null default 'observed' check (basis in ('observed', 'from_price', 'ceiling')),
  applies_to            text not null default 'any' check (applies_to in ('any', 'adult', 'child')),
  occupancy             smallint check (occupancy is null or occupancy between 1 and 20),
  original_amount_minor bigint not null check (original_amount_minor between 0 and 100000000000),
  original_low_minor    bigint check (original_low_minor is null or original_low_minor between 0 and 100000000000),
  original_high_minor   bigint check (original_high_minor is null or original_high_minor between 0 and 100000000000),
  original_currency     char(3) not null references public.currencies (code),
  -- Rupee value at the time of reading, with the rate that produced it.
  normalized_inr_minor  bigint check (normalized_inr_minor is null or normalized_inr_minor between 0 and 100000000000),
  rate_used             numeric(24,12) check (rate_used is null or rate_used > 0),
  rate_date             date,
  source_id             uuid not null references public.travel_data_sources (id),
  source_url            text check (source_url is null or (source_url ~ '^https://' and char_length(source_url) <= 500)),
  observed_on           date not null,
  source_edition        text check (source_edition is null or char_length(source_edition) <= 80),
  source_effective_date date,
  season_from           text check (season_from is null or season_from ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  season_to             text check (season_to is null or season_to ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  status                text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'flagged')),
  flags                 text[] not null default '{}',
  benchmark_id          uuid references public.travel_cost_benchmarks (id) on delete set null,
  notes                 text check (notes is null or char_length(notes) <= 500),
  created_by            uuid references auth.users (id) on delete set null,
  reviewed_by           uuid references auth.users (id) on delete set null,
  reviewed_at           timestamptz,
  created_at            timestamptz not null default now(),
  check ((season_from is null) = (season_to is null)),
  -- The same unit rules the published figures follow.
  constraint travel_price_observations_unit_for_category check (
    (category = 'accommodation' and unit_type in ('per_room_per_night', 'per_person_per_night'))
    or (category = 'food' and unit_type = 'per_person_per_day')
    or (category = 'local_transport' and unit_type in ('per_person_per_day', 'per_group_per_day', 'per_ride', 'per_journey'))
    or (category = 'activities' and unit_type in ('per_person_per_day', 'per_group_per_day', 'per_activity', 'per_group'))
    or (category = 'entry_levy' and unit_type = 'per_person')
    or (category in ('insurance', 'connectivity') and unit_type in ('per_person', 'per_person_per_day'))
    or (category = 'misc' and unit_type in ('per_person', 'per_person_per_day', 'per_group', 'per_trip'))),
  constraint travel_price_observations_dorm_unit check (
    category <> 'accommodation'
    or (basis = 'ceiling' and unit_type = 'per_room_per_night')
    or (basis <> 'ceiling' and (subcategory = 'hostel_dorm_bed') = (unit_type = 'per_person_per_night'))),
  constraint travel_price_observations_transfer_unit check (
    category <> 'local_transport' or subcategory <> 'airport_transfer' or unit_type = 'per_journey')
);
-- Natural key, so reloading the same reviewed file adds nothing twice.
create unique index travel_price_observations_natural_uidx on public.travel_price_observations
  (destination_id, category, subcategory, unit_type, travel_style, applies_to, basis, source_id, observed_on, coalesce(source_url, ''));
create index travel_price_observations_status_idx on public.travel_price_observations (status, created_at desc);
create index travel_price_observations_source_idx on public.travel_price_observations (source_id);
create index travel_price_observations_currency_idx on public.travel_price_observations (original_currency);
create index travel_price_observations_benchmark_idx on public.travel_price_observations (benchmark_id);
create index travel_price_observations_created_by_idx on public.travel_price_observations (created_by);
create index travel_price_observations_reviewed_by_idx on public.travel_price_observations (reviewed_by);

-- ---------- Exchange rates ----------
-- rate = units of `quote` for one unit of `base` (base is always INR here).
-- History is kept; a stored number is never rewritten, only its status.
create table public.exchange_rates (
  id           bigint generated always as identity primary key,
  base         char(3) not null default 'INR' check (base = 'INR'),
  quote        char(3) not null references public.currencies (code) check (quote <> 'INR'),
  rate         numeric(24,12) not null check (rate > 0),
  rate_date    date not null,                       -- the date the source reports, not the fetch date
  source       text not null check (source ~ '^[a-z0-9_]{2,40}$'),
  status       text not null default 'accepted' check (status in ('accepted', 'quarantined', 'voided')),
  status_note  text check (status_note is null or char_length(status_note) <= 300),
  retrieved_at timestamptz not null default now(),
  unique (base, quote, rate_date, source)
);
create index exchange_rates_latest_idx on public.exchange_rates (quote, rate_date desc) where status = 'accepted';

-- ---------- Refresh and import log ----------
create table public.travel_refresh_logs (
  id                bigint generated always as identity primary key,
  source_id         uuid references public.travel_data_sources (id) on delete set null,
  job               text not null check (char_length(job) between 1 and 60),
  started_at        timestamptz not null default now(),
  completed_at      timestamptz,
  records_processed integer not null default 0 check (records_processed >= 0),
  records_updated   integer not null default 0 check (records_updated >= 0),
  records_rejected  integer not null default 0 check (records_rejected >= 0),
  status            text not null default 'running' check (status in ('running', 'ok', 'partial', 'failed', 'skipped')),
  error_message     text check (error_message is null or char_length(error_message) <= 1000),
  actor             uuid references auth.users (id) on delete set null
);
create index travel_refresh_logs_started_idx on public.travel_refresh_logs (started_at desc);
create index travel_refresh_logs_source_idx on public.travel_refresh_logs (source_id);
create index travel_refresh_logs_actor_idx on public.travel_refresh_logs (actor);

-- ---------- Seasons and holidays (context only: no amount depends on these) ----------
create table public.travel_seasonal_data (
  destination_id    uuid not null references public.travel_destinations (id) on delete cascade,
  month             smallint not null check (month between 1 and 12),
  -- SplitPro's own editorial notes.
  season_type       text check (season_type is null or season_type in ('peak', 'shoulder', 'off', 'monsoon')),
  demand_level      text check (demand_level is null or demand_level in ('low', 'medium', 'high')),
  -- Climate normals from the climate source.
  mean_temp_c       numeric(4,1) check (mean_temp_c is null or mean_temp_c between -60 and 60),
  rainfall_mm       numeric(6,1) check (rainfall_mm is null or rainfall_mm between 0 and 5000),
  climate_source_id uuid references public.travel_data_sources (id),
  last_verified_at  timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  primary key (destination_id, month)
);
create index travel_seasonal_data_source_idx on public.travel_seasonal_data (climate_source_id);
create trigger travel_seasonal_data_touch before update on public.travel_seasonal_data
  for each row execute function private.touch_updated_at();

create table public.travel_public_holidays (
  country_code char(2) not null references public.travel_countries (code),
  holiday_date date not null,
  name         text not null check (char_length(btrim(name)) between 1 and 120),
  tentative    boolean not null default false,       -- e.g. depends on moon sighting
  source_id    uuid not null references public.travel_data_sources (id),
  created_at   timestamptz not null default now(),
  primary key (country_code, holiday_date, name)
);
create index travel_public_holidays_source_idx on public.travel_public_holidays (source_id);

-- ---------- Visa and entry rules ----------
-- Keyed by PASSPORT, never by departure city. Date-aware: several rows may
-- exist for one country and the trip's arrival date selects one.
-- A NULL fee means "the official page states no fee". 0 means "stated as free".
create table public.travel_visa_info (
  id                        uuid primary key default gen_random_uuid(),
  destination_country       char(2) not null references public.travel_countries (code),
  passport_country          char(2) not null check (passport_country ~ '^[A-Z]{2}$'),
  entry_mode                text not null check (entry_mode in
                              ('visa_free', 'free_registration', 'e_visa', 'visa_on_arrival', 'visa_in_advance', 'unknown')),
  visa_type                 text check (visa_type is null or char_length(visa_type) <= 120),
  fee_minor                 bigint check (fee_minor is null or fee_minor between 0 and 100000000000),
  processing_fee_minor      bigint check (processing_fee_minor is null or processing_fee_minor between 0 and 100000000000),
  other_mandatory_fee_minor bigint check (other_mandatory_fee_minor is null or other_mandatory_fee_minor between 0 and 100000000000),
  other_mandatory_fee_label text check (other_mandatory_fee_label is null or char_length(other_mandatory_fee_label) <= 120),
  fee_currency              char(3) references public.currencies (code),   -- one currency for all three fees
  -- A mandatory cost exists whose amount is not published (service centre, sponsor mark-up).
  has_unquantified_extra    boolean not null default false,
  unquantified_extra_label  text check (unquantified_extra_label is null or char_length(unquantified_extra_label) <= 160),
  stay_days                 integer check (stay_days is null or stay_days between 1 and 3660),
  entries                   text check (entries is null or entries in ('single', 'double', 'multiple')),
  validity_note             text check (validity_note is null or char_length(validity_note) <= 300),
  -- true = this route depends on a condition (e.g. holding another country's visa); never priced.
  conditional               boolean not null default false,
  conditions_note           text check (conditions_note is null or char_length(conditions_note) <= 400),
  -- The tourist default: where several rows are valid on the arrival date, the
  -- estimator prices this one and lists the others as alternatives.
  is_default                boolean not null default false,
  free_form_note            text check (free_form_note is null or char_length(free_form_note) <= 300),   -- free official pre-arrival forms
  valid_from                date,
  valid_until               date,
  source_id                 uuid not null references public.travel_data_sources (id),
  official_source_url       text check (official_source_url is null
                              or (official_source_url ~ '^https://' and char_length(official_source_url) <= 500)),
  source_owner              text check (source_owner is null or char_length(source_owner) <= 160),
  link_policy               text check (link_policy is null or link_policy in ('deep_link', 'home_page_only', 'name_only')),
  verification_status       text not null default 'unverified'
                              check (verification_status in ('unverified', 'verified', 'needs_review', 'retired')),
  verified_by               uuid references auth.users (id) on delete set null,
  last_verified_at          timestamptz,
  internal_notes            text check (internal_notes is null or char_length(internal_notes) <= 500),
  created_by                uuid references auth.users (id) on delete set null,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  check (valid_from is null or valid_until is null or valid_until >= valid_from),
  check ((fee_minor is null and processing_fee_minor is null and other_mandatory_fee_minor is null) or fee_currency is not null)
);
create index travel_visa_info_lookup_idx on public.travel_visa_info (destination_country, passport_country)
  where verification_status <> 'retired';
-- One live row per (country, passport, visa type, conditional, valid-from). The loader matches on the same key.
create unique index travel_visa_info_natural_uidx on public.travel_visa_info
  (destination_country, passport_country, coalesce(visa_type, ''), conditional, coalesce(valid_from, date '0001-01-01'))
  where verification_status <> 'retired';
create index travel_visa_info_source_idx on public.travel_visa_info (source_id);
create index travel_visa_info_currency_idx on public.travel_visa_info (fee_currency);
create index travel_visa_info_verified_by_idx on public.travel_visa_info (verified_by);
create index travel_visa_info_created_by_idx on public.travel_visa_info (created_by);
create trigger travel_visa_info_touch before update on public.travel_visa_info
  for each row execute function private.touch_updated_at();

-- ---------- Rule tables (small, fixed, readable by the engine through the read functions) ----------
-- How long a figure stays fresh, per kind of data.
create table public.travel_freshness_targets (
  category     text primary key check (category ~ '^[a-z_]{2,40}$'),
  recheck_days integer not null check (recheck_days between 1 and 3650)
);
insert into public.travel_freshness_targets (category, recheck_days) values
  ('exchange_rates', 3), ('visa', 30), ('entry_levy', 30), ('food', 90), ('activities', 90), ('ceiling', 90),
  ('local_transport', 180), ('accommodation', 180),
  ('insurance', 180), ('connectivity', 180), ('misc', 180), ('source_licence', 183), ('climate', 365), ('holidays', 365);

-- The default level each travel style starts from (the user can change it).
-- Taken from the style definitions in the owner's brief.
create table public.travel_style_defaults (
  travel_style text not null check (travel_style in ('budget', 'comfort', 'luxury')),
  category     text not null check (category in ('accommodation', 'food', 'local_transport')),
  subcategory  text not null check (subcategory ~ '^[a-z0-9_]{1,64}$'),
  primary key (travel_style, category)
);
insert into public.travel_style_defaults (travel_style, category, subcategory) values
  ('budget', 'accommodation', 'budget_hotel'),   ('budget', 'food', 'local_restaurants'), ('budget', 'local_transport', 'public_transport'),
  ('comfort', 'accommodation', 'standard_hotel'), ('comfort', 'food', 'mid_range'),        ('comfort', 'local_transport', 'public_transport'),
  ('luxury', 'accommodation', 'premium_hotel'),  ('luxury', 'food', 'premium_dining'),    ('luxury', 'local_transport', 'taxi');

-- One row of switches and versions.
create table public.travel_meta (
  id                    boolean primary key default true check (id),
  data_version          integer not null default 1 check (data_version >= 1),   -- bumped whenever published data changes (never for exchange rates: those are read fresh)
  contributions_enabled boolean not null default false,                         -- off until a legal review is recorded
  consent_version       integer not null default 1 check (consent_version >= 1),
  updated_at            timestamptz not null default now()
);
insert into public.travel_meta (id) values (true);
create trigger travel_meta_touch before update on public.travel_meta
  for each row execute function private.touch_updated_at();

-- ---------- Saved estimates (a user sees only their own) ----------
create table public.travel_estimates (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  destination_id  uuid references public.travel_destinations (id) on delete set null,
  name            text check (name is null or char_length(btrim(name)) between 1 and 80),
  inputs          jsonb not null check (jsonb_typeof(inputs) = 'object' and octet_length(inputs::text) <= 65536),
  result          jsonb not null check (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 65536),
  chosen_style    text check (chosen_style is null or chosen_style in ('budget', 'comfort', 'luxury')),
  total_inr_minor bigint check (total_inr_minor is null or total_inr_minor between 0 and 100000000000),
  data_version    integer,
  trip_id         uuid references public.trips (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index travel_estimates_user_idx on public.travel_estimates (user_id, updated_at desc);
create index travel_estimates_destination_idx on public.travel_estimates (destination_id);
create index travel_estimates_trip_idx on public.travel_estimates (trip_id);
create trigger travel_estimates_touch before update on public.travel_estimates
  for each row execute function private.touch_updated_at();

-- ---------- User contributions (foundation only; switched off in travel_meta) ----------
create table public.travel_contributions (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references auth.users (id) on delete cascade,
  trip_id               uuid not null references public.trips (id) on delete cascade,
  destination_id        uuid not null references public.travel_destinations (id),
  travel_month          date not null check (extract(day from travel_month) = 1),
  travel_style          text not null check (travel_style in ('budget', 'comfort', 'luxury')),
  travellers            integer not null check (travellers between 1 and 500),
  days                  integer not null check (days between 1 and 366),
  rooms                 integer check (rooms is null or rooms between 1 and 500),
  nights                integer check (nights is null or nights between 0 and 366),
  accommodation_minor   bigint check (accommodation_minor is null or accommodation_minor between 0 and 100000000000),
  food_minor            bigint check (food_minor is null or food_minor between 0 and 100000000000),
  local_transport_minor bigint check (local_transport_minor is null or local_transport_minor between 0 and 100000000000),
  activities_minor      bigint check (activities_minor is null or activities_minor between 0 and 100000000000),
  consent_version       integer not null check (consent_version >= 1),
  status                text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'flagged')),
  flags                 text[] not null default '{}',
  reviewed_by           uuid references auth.users (id) on delete set null,
  reviewed_at           timestamptz,
  created_at            timestamptz not null default now(),
  unique (user_id, trip_id)
);
create index travel_contributions_trip_idx on public.travel_contributions (trip_id);
create index travel_contributions_destination_idx on public.travel_contributions (destination_id, travel_style);
create index travel_contributions_reviewed_by_idx on public.travel_contributions (reviewed_by);

-- ---------- A figure may only cite a source that allows commercial use ----------
create or replace function private.travel_require_usable_source() returns trigger
language plpgsql security definer set search_path = '' as $$
declare sid uuid := case when tg_table_name = 'travel_seasonal_data'
                         then (to_jsonb(new) ->> 'climate_source_id')::uuid
                         else (to_jsonb(new) ->> 'source_id')::uuid end;
begin
  if sid is not null and not exists
      (select 1 from public.travel_data_sources s where s.id = sid and s.commercial_use_allowed) then
    raise exception 'That source does not allow commercial use, so no figure may cite it' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger travel_cost_benchmarks_source_ok before insert or update of source_id on public.travel_cost_benchmarks
  for each row execute function private.travel_require_usable_source();
create trigger travel_price_observations_source_ok before insert or update of source_id on public.travel_price_observations
  for each row execute function private.travel_require_usable_source();
create trigger travel_visa_info_source_ok before insert or update of source_id on public.travel_visa_info
  for each row execute function private.travel_require_usable_source();
create trigger travel_public_holidays_source_ok before insert or update of source_id on public.travel_public_holidays
  for each row execute function private.travel_require_usable_source();
create trigger travel_seasonal_data_source_ok before insert or update of climate_source_id on public.travel_seasonal_data
  for each row execute function private.travel_require_usable_source();

-- When a source stops being usable, everything that rests on it is withdrawn
-- in the same transaction.
create or replace function private.travel_withdraw_source() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.commercial_use_allowed and not new.commercial_use_allowed then
    update public.travel_cost_benchmarks set verification_status = 'retired', retired_at = now()
      where source_id = new.id and verification_status <> 'retired';
    update public.travel_visa_info set verification_status = 'retired'
      where source_id = new.id and verification_status <> 'retired';
    update public.travel_price_observations set status = 'rejected', flags = array_append(flags, 'source_withdrawn')
      where source_id = new.id and status <> 'rejected';
    update public.travel_seasonal_data set mean_temp_c = null, rainfall_mm = null, climate_source_id = null
      where climate_source_id = new.id;
    delete from public.travel_public_holidays where source_id = new.id;
    update public.travel_meta set data_version = data_version + 1 where id;   -- hosted database refuses an UPDATE with no WHERE
  end if;
  return new;
end;
$$;
create trigger travel_data_sources_withdraw after update of commercial_use_allowed on public.travel_data_sources
  for each row execute function private.travel_withdraw_source();

revoke all on function private.travel_log_benchmark(), private.travel_require_usable_source(),
  private.travel_withdraw_source() from public, anon, authenticated;

-- ---------- Access rules ----------
-- Reference tables: row-level security on, no policy, no grant. Reads and
-- writes happen only inside the functions of parts 2 and 3.
alter table public.currencies                enable row level security;
alter table public.travel_countries          enable row level security;
alter table public.travel_cities             enable row level security;
alter table public.travel_destinations       enable row level security;
alter table public.travel_data_sources       enable row level security;
alter table public.travel_cost_benchmarks    enable row level security;
alter table public.travel_benchmark_history  enable row level security;
alter table public.travel_price_observations enable row level security;
alter table public.exchange_rates            enable row level security;
alter table public.travel_refresh_logs       enable row level security;
alter table public.travel_seasonal_data      enable row level security;
alter table public.travel_public_holidays    enable row level security;
alter table public.travel_visa_info          enable row level security;
alter table public.travel_freshness_targets  enable row level security;
alter table public.travel_style_defaults     enable row level security;
alter table public.travel_meta               enable row level security;
alter table public.travel_estimates          enable row level security;
alter table public.travel_contributions      enable row level security;

revoke all on public.currencies, public.travel_countries, public.travel_cities, public.travel_destinations,
  public.travel_data_sources, public.travel_cost_benchmarks, public.travel_benchmark_history,
  public.travel_price_observations, public.exchange_rates, public.travel_refresh_logs,
  public.travel_seasonal_data, public.travel_public_holidays, public.travel_visa_info,
  public.travel_freshness_targets, public.travel_style_defaults, public.travel_meta,
  public.travel_estimates, public.travel_contributions
  from anon, authenticated;

-- Estimates and contributions: the owner may read their own rows. Writes go
-- through functions.
grant select on public.travel_estimates, public.travel_contributions to authenticated;
create policy travel_estimates_select on public.travel_estimates for select to authenticated
  using (user_id = (select auth.uid()));
create policy travel_contributions_select on public.travel_contributions for select to authenticated
  using (user_id = (select auth.uid()));
