-- ============================================================
-- Travel Cost Intelligence, phase 1: saved estimates and the hand-off to a trip
--
-- What this adds:
--   * A fourth honest label for a planned budget line: 'cost_database'
--     ("this figure came from SplitPro's cost database"). Only the server can
--     set it, and only when the line's price really matches a figure that is
--     served today (a benchmark of the estimate's destination, or a verified
--     and current visa row) converted at an accepted exchange rate no more
--     than 30 days old. A price somebody typed is 'user'.
--   * A new, nullable, server-written column on budget lines: provenance
--     (source name, status, "as of" date, original amount, rate and its date).
--     Only create_trip_from_estimate writes it. The user's own notes field is
--     never touched by the hand-off. The column is additive: the app that is
--     live today reads the table with "select *" and ignores a column it does
--     not know.
--   * save_budget_item is re-created with two changes: a caller can never set
--     the 'cost_database' label or the provenance, and an estimator line loses
--     both the moment its price changes. The request is quietly corrected,
--     never refused, because the app that is live today sends the label back
--     unchanged when a line is edited.
--   * save_travel_estimate / delete_travel_estimate: a user's own saved
--     estimates (Premium; at most 30 per user; inputs rebuilt field by field).
--   * create_trip_from_estimate: turns one saved estimate into a normal trip
--     with planned budget lines in a single all-or-nothing call that is safe
--     to retry. It writes planned lines only; nothing is written to expenses.
--   * submit_travel_contribution / delete_travel_contribution: the foundation
--     for opt-in contributions. Submitting is refused while
--     travel_meta.contributions_enabled is false, which is how this ships.
--     Deleting your own contribution always works, whatever the switch says.
--
-- See docs/travel-cost-intelligence/03-architecture-and-plan.md, sections 4.4,
-- 4.5, 5.5, 11, 12 and 19 (section 19 applies where they differ).
-- ============================================================

-- ---------- The new label for budget lines ----------
-- Replaced by its exact name and with no "if exists": if the name is ever
-- different on a database, this statement fails and the migration rolls back.
alter table public.trip_budget_items
  drop constraint trip_budget_items_source_check,
  add constraint trip_budget_items_source_check
    check (source in ('user', 'personal_history', 'group_history', 'cost_database'));

-- Where an estimator line's number came from, written by the server only
-- (create_trip_from_estimate) and cleared the moment the line's price changes.
-- Read-only for users: no function takes it from a request.
alter table public.trip_budget_items
  add column provenance text check (provenance is null or char_length(provenance) <= 300);

-- ---------- Budget lines (re-created; two changes, marked below) ----------
-- p: { id?, trip_id, section, label, day_date?, unit_price_minor, quantity?, people?, days?, notes?,
--      booking_status?, paid?, split_members?: [member ids], shares?: { member_id: minor }, source?, status? }
-- Creates the line, or updates it when `id` already exists (safe to retry).
create or replace function public.save_budget_item(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  iid uuid := coalesce((p ->> 'id')::uuid, gen_random_uuid());
  t public.trips;
  unit bigint := (p ->> 'unit_price_minor')::bigint;
  qty numeric := coalesce((p ->> 'quantity')::numeric, 1);
  ppl int := coalesce((p ->> 'people')::int, 1);
  dys int := coalesce((p ->> 'days')::int, 1);
  est bigint;
  members uuid[];
  shares jsonb := case when jsonb_typeof(p -> 'shares') = 'object' and p -> 'shares' <> '{}'::jsonb then p -> 'shares' end;
  share_sum bigint;
begin
  select * into t from public.trips where id = (p ->> 'trip_id')::uuid and deleted_at is null;
  if t.id is null then raise exception 'Trip not found' using errcode = 'P0002'; end if;
  perform private.require_member(t.group_id);
  perform private.require_premium();
  if exists (select 1 from public.trip_budget_items i where i.id = iid and i.trip_id <> t.id) then
    raise exception 'That budget line belongs to another trip' using errcode = '22023';
  end if;
  if unit is null or unit < 0 or qty <= 0 or ppl < 1 or dys < 1 then
    raise exception 'Enter a price, and a quantity, people and days of at least 1' using errcode = '22023';
  end if;
  est := round(unit * qty * ppl * dys);
  if est > 100000000000 then raise exception 'That amount is too large' using errcode = '22023'; end if;

  if jsonb_typeof(p -> 'split_members') = 'array' and jsonb_array_length(p -> 'split_members') > 0 then
    select array_agg(distinct v::uuid) into members from jsonb_array_elements_text(p -> 'split_members') v;
    if exists (select 1 from unnest(members) m where not exists
        (select 1 from public.group_members gm where gm.id = m and gm.group_id = t.group_id)) then
      raise exception 'The split includes someone who is not in this group' using errcode = '22023';
    end if;
  end if;
  if shares is not null then
    if exists (select 1 from jsonb_each_text(shares) s where not exists
        (select 1 from public.group_members gm where gm.id = s.key::uuid and gm.group_id = t.group_id)) then
      raise exception 'The split includes someone who is not in this group' using errcode = '22023';
    end if;
    select sum(s.value::bigint) into share_sum from jsonb_each_text(shares) s;
    if share_sum <> est or exists (select 1 from jsonb_each_text(shares) s where s.value::bigint < 0) then
      raise exception 'The split amounts add up to % but the line is % (minor units)', share_sum, est using errcode = '22023';
    end if;
    members := null;
  end if;

  begin
    insert into public.trip_budget_items (id, trip_id, group_id, section, label, day_date, unit_price_minor, quantity,
      people, days, estimated_minor, notes, booking_status, paid, split_members, shares, source, status, created_by)
    values (iid, t.id, t.group_id, p ->> 'section', private.clean_text(p ->> 'label', 'Name', 80),
      nullif(p ->> 'day_date', '')::date, unit, qty, ppl, dys, est, nullif(btrim(coalesce(p ->> 'notes', '')), ''),
      coalesce(p ->> 'booking_status', 'none'), coalesce((p ->> 'paid')::boolean, false), members, shares,
      -- CHANGED: a new line can never claim to come from the cost database.
      case when coalesce(p ->> 'source', 'user') = 'cost_database' then 'user' else coalesce(p ->> 'source', 'user') end,
      coalesce(p ->> 'status', 'accepted'), auth.uid())
    on conflict (id) do update set
      section = excluded.section, label = excluded.label, day_date = excluded.day_date,
      unit_price_minor = excluded.unit_price_minor, quantity = excluded.quantity, people = excluded.people,
      days = excluded.days, estimated_minor = excluded.estimated_minor, notes = excluded.notes,
      booking_status = excluded.booking_status, paid = excluded.paid, split_members = excluded.split_members,
      shares = excluded.shares,
      -- CHANGED: an estimator line keeps its label only while its unit price is
      -- untouched and the caller is not asking for a different label. Once its
      -- price changes it is the user's own figure, whatever label is sent.
      -- The same holds for its name and section: a renamed or moved line must
      -- not keep a badge that vouches for something else.
      source = case when trip_budget_items.source = 'cost_database'
                     and trip_budget_items.unit_price_minor = excluded.unit_price_minor
                     and trip_budget_items.label = excluded.label
                     and trip_budget_items.section = excluded.section
                     and coalesce(p ->> 'source', 'cost_database') = 'cost_database'
                    then 'cost_database'
                    when trip_budget_items.source = 'cost_database'
                     and (trip_budget_items.unit_price_minor <> excluded.unit_price_minor
                       or trip_budget_items.label <> excluded.label
                       or trip_budget_items.section <> excluded.section)
                    then 'user'
                    else excluded.source end,
      -- CHANGED: the provenance is never taken from the request (the insert
      -- above does not name the column). It is kept as it is, and cleared when
      -- the price changes.
      provenance = case when trip_budget_items.unit_price_minor = excluded.unit_price_minor
                         and trip_budget_items.label = excluded.label
                         and trip_budget_items.section = excluded.section
                        then trip_budget_items.provenance end,
      status = excluded.status, deleted_at = null;
  exception
    when check_violation or not_null_violation then
      raise exception 'Some budget line details are not valid' using errcode = '22023';
  end;
  return iid;
end;
$$;

-- ---------- Small readers for one JSON value ----------
-- Each returns null for a missing key or a JSON null, the typed value when it
-- is well formed, and raises 22023 with a plain message otherwise. They never
-- guess: the text "3" is not a number.
create or replace function private.travel_est_int(p_value jsonb, p_label text, p_min bigint, p_max bigint) returns bigint
language plpgsql immutable security definer set search_path = '' as $$
declare n numeric;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then return null; end if;
  if jsonb_typeof(p_value) <> 'number' then
    raise exception '% must be a whole number', p_label using errcode = '22023';
  end if;
  n := (p_value #>> '{}')::numeric;
  if n <> trunc(n) then raise exception '% must be a whole number', p_label using errcode = '22023'; end if;
  if n < p_min or n > p_max then
    raise exception '% must be between % and %', p_label, p_min, p_max using errcode = '22023';
  end if;
  return n::bigint;
exception
  when numeric_value_out_of_range or invalid_text_representation then
    raise exception '% is not a valid number', p_label using errcode = '22023';
end;
$$;

create or replace function private.travel_est_text(p_value jsonb, p_label text, p_max int, p_pattern text default null) returns text
language plpgsql immutable security definer set search_path = '' as $$
declare t text;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then return null; end if;
  if jsonb_typeof(p_value) <> 'string' then
    raise exception '% must be text', p_label using errcode = '22023';
  end if;
  t := btrim(p_value #>> '{}');
  if t = '' then return null; end if;
  if char_length(t) > p_max then
    raise exception '% is too long (max % characters)', p_label, p_max using errcode = '22023';
  end if;
  if p_pattern is not null and t !~ p_pattern then
    raise exception '% is not a valid value', p_label using errcode = '22023';
  end if;
  return t;
end;
$$;

create or replace function private.travel_est_uuid(p_value jsonb, p_label text) returns uuid
language plpgsql immutable security definer set search_path = '' as $$
declare t text;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then return null; end if;
  if jsonb_typeof(p_value) <> 'string' then
    raise exception '% is not a valid id', p_label using errcode = '22023';
  end if;
  t := lower(btrim(p_value #>> '{}'));
  if t !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception '% is not a valid id', p_label using errcode = '22023';
  end if;
  return t::uuid;
end;
$$;

create or replace function private.travel_est_date(p_value jsonb, p_label text) returns date
language plpgsql immutable security definer set search_path = '' as $$
declare t text;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then return null; end if;
  if jsonb_typeof(p_value) <> 'string' then
    raise exception '% must be a date (YYYY-MM-DD)', p_label using errcode = '22023';
  end if;
  t := btrim(p_value #>> '{}');
  if t = '' then return null; end if;
  if t !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception '% must be a date (YYYY-MM-DD)', p_label using errcode = '22023';
  end if;
  return t::date;
exception
  when invalid_datetime_format or datetime_field_overflow or invalid_text_representation then
    raise exception '% is not a real date', p_label using errcode = '22023';
end;
$$;

create or replace function private.travel_est_bool(p_value jsonb, p_label text) returns boolean
language plpgsql immutable security definer set search_path = '' as $$
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then return null; end if;
  if jsonb_typeof(p_value) <> 'boolean' then
    raise exception '% must be true or false', p_label using errcode = '22023';
  end if;
  return (p_value #>> '{}')::boolean;
end;
$$;

-- ---------- The nested parts of a saved estimate's inputs ----------
-- Each is rebuilt field by field, like the flat fields: a key that is not
-- named below is not stored, a wrong type or an out-of-range value is refused
-- (22023), and an empty result is stored as nothing at all.

-- The level chosen per style: { budget|comfort|luxury: { accommodation?, food?, local_transport? } }
create or replace function private.travel_est_levels(p_value jsonb) returns jsonb
language plpgsql immutable security definer set search_path = '' as $$
declare
  result jsonb := '{}'::jsonb;
  s text;
  one jsonb;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then return null; end if;
  if jsonb_typeof(p_value) <> 'object' then
    raise exception 'The levels per style are not valid' using errcode = '22023';
  end if;
  foreach s in array array['budget', 'comfort', 'luxury'] loop
    if p_value -> s is null or jsonb_typeof(p_value -> s) = 'null' then continue; end if;
    if jsonb_typeof(p_value -> s) <> 'object' then
      raise exception 'The levels per style are not valid' using errcode = '22023';
    end if;
    one := jsonb_strip_nulls(jsonb_build_object(
      'accommodation',   private.travel_est_text(p_value -> s -> 'accommodation', 'Accommodation', 40, '^[a-z0-9_]+$'),
      'food',            private.travel_est_text(p_value -> s -> 'food', 'Food', 40, '^[a-z0-9_]+$'),
      'local_transport', private.travel_est_text(p_value -> s -> 'local_transport', 'Local transport', 40, '^[a-z0-9_]+$')));
    if one <> '{}'::jsonb then result := result || jsonb_build_object(s, one); end if;
  end loop;
  return nullif(result, '{}'::jsonb);
end;
$$;

-- The quantity assumptions the user changed (whole numbers, same ranges as the app).
create or replace function private.travel_est_assumptions(p_value jsonb) returns jsonb
language plpgsql immutable security definer set search_path = '' as $$
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then return null; end if;
  if jsonb_typeof(p_value) <> 'object' then
    raise exception 'The assumptions are not valid' using errcode = '22023';
  end if;
  return nullif(jsonb_strip_nulls(jsonb_build_object(
    'rides_per_person_per_day',    private.travel_est_int(p_value -> 'rides_per_person_per_day', 'Rides per person per day', 1, 20),
    'airport_journeys_per_person', private.travel_est_int(p_value -> 'airport_journeys_per_person', 'Airport journeys per person', 1, 10),
    'participants_per_activity',   private.travel_est_int(p_value -> 'participants_per_activity', 'Travellers per activity', 1, 500),
    'people_per_vehicle',          private.travel_est_int(p_value -> 'people_per_vehicle', 'People per vehicle', 1, 20),
    'room_occupancy',              private.travel_est_int(p_value -> 'room_occupancy', 'People per shared room', 1, 20))), '{}'::jsonb);
end;
$$;

-- The lines the user edited, per style:
--   { budget|comfort|luxury: { <line key>: { unit_minor?, unit_type?, fixed_total_minor?, not_needed?,
--                                             all_styles?, quantity?, people?, days? } } }
-- At most 60 edited lines per style. Amounts are whole paise, never negative;
-- quantity, people and days are whole numbers within the Planner's own limits.
create or replace function private.travel_est_overrides(p_value jsonb) returns jsonb
language plpgsql immutable security definer set search_path = '' as $$
declare
  result jsonb := '{}'::jsonb;
  per_style jsonb;
  s text;
  k text;
  v jsonb;
  one jsonb;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then return null; end if;
  if jsonb_typeof(p_value) <> 'object' then
    raise exception 'The edited lines are not valid' using errcode = '22023';
  end if;
  foreach s in array array['budget', 'comfort', 'luxury'] loop
    if p_value -> s is null or jsonb_typeof(p_value -> s) = 'null' then continue; end if;
    if jsonb_typeof(p_value -> s) <> 'object' then
      raise exception 'The edited lines are not valid' using errcode = '22023';
    end if;
    if (select count(*) from jsonb_object_keys(p_value -> s)) > 60 then
      raise exception 'An estimate can keep up to 60 edited lines per style' using errcode = '22023';
    end if;
    per_style := '{}'::jsonb;
    for k, v in select e.key, e.value from jsonb_each(p_value -> s) as e order by e.key loop
      if k !~ '^[a-z0-9_:-]{1,100}$' then
        raise exception 'An edited line has a name that is not valid' using errcode = '22023';
      end if;
      if jsonb_typeof(v) <> 'object' then
        raise exception 'An edited line is not valid' using errcode = '22023';
      end if;
      one := jsonb_strip_nulls(jsonb_build_object(
        'unit_minor',        private.travel_est_int(v -> 'unit_minor', 'Your price', 0, 100000000000),
        'unit_type',         private.travel_est_text(v -> 'unit_type', 'The unit of your price', 30,
                               '^(per_person|per_person_per_day|per_person_per_night|per_room_per_night|per_group|per_group_per_day|per_ride|per_journey|per_activity|per_trip)$'),
        'fixed_total_minor', private.travel_est_int(v -> 'fixed_total_minor', 'Your total', 0, 100000000000),
        'not_needed',        private.travel_est_bool(v -> 'not_needed', 'Not needed'),
        'all_styles',        private.travel_est_bool(v -> 'all_styles', 'Apply to all styles'),
        'quantity',          private.travel_est_int(v -> 'quantity', 'Quantity', 1, 100000),
        'people',            private.travel_est_int(v -> 'people', 'People', 1, 500),
        'days',              private.travel_est_int(v -> 'days', 'Days', 1, 366)));
      if one <> '{}'::jsonb then per_style := per_style || jsonb_build_object(k, one); end if;
    end loop;
    if per_style <> '{}'::jsonb then result := result || jsonb_build_object(s, per_style); end if;
  end loop;
  return nullif(result, '{}'::jsonb);
end;
$$;

-- ---------- Saved estimates ----------
-- p: { id? (client uuid), destination_id?, name?, inputs, result, chosen_style?, total_inr_minor?, data_version? }
-- The row always belongs to the caller. `inputs` is rebuilt from a fixed list
-- of typed fields, so nothing else can be stored in it. That list includes the
-- user's own figures and three nested parts (levels per style, edited
-- assumptions, edited lines), so a saved estimate can be opened again exactly
-- as it was left.
-- Once an estimate has become a trip (trip_id is set) saving it again no
-- longer changes total_inr_minor: the trip owns that figure.
create or replace function public.save_travel_estimate(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid;
  eid uuid;
  dest uuid;
  raw jsonb;
  ins jsonb;
  res jsonb;
  acts jsonb;
  d1 date;
  d2 date;
  nm text;
  style text;
  total bigint;
  dver bigint;
  mine boolean;
begin
  uid := private.require_user();
  perform private.require_premium();
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Estimate details are missing' using errcode = '22023';
  end if;

  eid := coalesce(private.travel_est_uuid(p -> 'id', 'Estimate id'), gen_random_uuid());
  if exists (select 1 from public.travel_estimates e where e.id = eid and e.user_id <> uid) then
    raise exception 'Estimate not found' using errcode = 'P0002';
  end if;

  dest := private.travel_est_uuid(p -> 'destination_id', 'Destination');
  if dest is not null and not exists (select 1 from public.travel_destinations d where d.id = dest) then
    raise exception 'That destination does not exist' using errcode = '22023';
  end if;
  nm := private.travel_est_text(p -> 'name', 'Estimate name', 80);
  style := private.travel_est_text(p -> 'chosen_style', 'Travel style', 20, '^(budget|comfort|luxury)$');
  total := private.travel_est_int(p -> 'total_inr_minor', 'Total', 0, 100000000000);
  dver := private.travel_est_int(p -> 'data_version', 'Data version', 1, 2147483647);

  raw := p -> 'inputs';
  if raw is null or jsonb_typeof(raw) <> 'object' then
    raise exception 'Estimate inputs are missing' using errcode = '22023';
  end if;
  res := p -> 'result';
  if res is null or jsonb_typeof(res) <> 'object' then
    raise exception 'Estimate result is missing' using errcode = '22023';
  end if;
  if octet_length(res::text) > 65536 then
    raise exception 'That estimate is too large to save' using errcode = '22023';
  end if;

  if raw -> 'activity_ids' is not null and jsonb_typeof(raw -> 'activity_ids') <> 'null' then
    if jsonb_typeof(raw -> 'activity_ids') <> 'array' then
      raise exception 'Activities must be a list' using errcode = '22023';
    end if;
    if jsonb_array_length(raw -> 'activity_ids') > 50 then
      raise exception 'An estimate can list up to 50 activities' using errcode = '22023';
    end if;
    select coalesce(jsonb_agg(to_jsonb(private.travel_est_uuid(a.v, 'Activity')::text) order by a.n), '[]'::jsonb)
      into acts from jsonb_array_elements(raw -> 'activity_ids') with ordinality as a(v, n);
    if exists (select 1 from jsonb_array_elements(acts) x(v) where jsonb_typeof(x.v) = 'null') then
      raise exception 'Activity is not a valid id' using errcode = '22023';
    end if;
  end if;

  d1 := private.travel_est_date(raw -> 'start_date', 'Start date');
  d2 := private.travel_est_date(raw -> 'end_date', 'End date');
  if d1 is not null and d2 is not null and d2 < d1 then
    raise exception 'The end date is before the start date' using errcode = '22023';
  end if;

  -- The fixed list. A key that is not named here is not stored.
  ins := jsonb_strip_nulls(jsonb_build_object(
    'origin',                  private.travel_est_text(raw -> 'origin', 'From', 80),
    'destination_id',          private.travel_est_uuid(raw -> 'destination_id', 'Destination'),
    'start_date',              to_char(d1, 'YYYY-MM-DD'),
    'end_date',                to_char(d2, 'YYYY-MM-DD'),
    'month',                   private.travel_est_text(raw -> 'month', 'Month', 7, '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    'days',                    private.travel_est_int(raw -> 'days', 'Days', 1, 366),
    'adults',                  private.travel_est_int(raw -> 'adults', 'Adults', 1, 500),
    'children',                private.travel_est_int(raw -> 'children', 'Children', 0, 500),
    'passport_choice',         private.travel_est_text(raw -> 'passport_choice', 'Passport', 10, '^(IN|other|skip)$'),
    'passport_travellers',     private.travel_est_int(raw -> 'passport_travellers', 'Travellers on this passport', 0, 500),
    'travel_style',            private.travel_est_text(raw -> 'travel_style', 'Travel style', 20, '^(budget|comfort|luxury)$'),
    'accommodation_level',     private.travel_est_text(raw -> 'accommodation_level', 'Accommodation', 40, '^[a-z0-9_]+$'),
    'room_sharing',            private.travel_est_text(raw -> 'room_sharing', 'Room sharing', 40, '^[a-z0-9_]+$'),
    'rooms',                   private.travel_est_int(raw -> 'rooms', 'Rooms', 1, 500),
    'food_level',              private.travel_est_text(raw -> 'food_level', 'Food', 40, '^[a-z0-9_]+$'),
    'transport_mode',          private.travel_est_text(raw -> 'transport_mode', 'Local transport', 40, '^[a-z0-9_]+$'),
    'activity_ids',            acts,
    'activity_allowance_minor', private.travel_est_int(raw -> 'activity_allowance_minor', 'Activity allowance', 0, 100000000000),
    'getting_there_mode',      private.travel_est_text(raw -> 'getting_there_mode', 'Getting there', 40, '^[a-z0-9_]+$'),
    'getting_there_minor',     private.travel_est_int(raw -> 'getting_there_minor', 'Getting there', 0, 100000000000),
    'getting_there_per',       private.travel_est_text(raw -> 'getting_there_per', 'Getting there', 10, '^(person|group)$'),
    'shopping_minor',          private.travel_est_int(raw -> 'shopping_minor', 'Shopping allowance', 0, 100000000000),
    'insurance_minor',         private.travel_est_int(raw -> 'insurance_minor', 'Insurance', 0, 100000000000),
    'connectivity_minor',      private.travel_est_int(raw -> 'connectivity_minor', 'SIM', 0, 100000000000),
    'tips_minor',              private.travel_est_int(raw -> 'tips_minor', 'Tips', 0, 100000000000),
    'contingency_pct',         private.travel_est_int(raw -> 'contingency_pct', 'Contingency', 0, 100),
    'own_nightly_rate_minor',  private.travel_est_int(raw -> 'own_nightly_rate_minor', 'Your nightly rate', 0, 100000000000),
    'own_daily_food_minor',    private.travel_est_int(raw -> 'own_daily_food_minor', 'Your daily food figure', 0, 100000000000),
    'levels',                  private.travel_est_levels(raw -> 'levels'),
    'assumptions',             private.travel_est_assumptions(raw -> 'assumptions'),
    'overrides',               private.travel_est_overrides(raw -> 'overrides')
  ));

  -- One save at a time per user, so two tabs cannot both slip past the limit.
  perform pg_advisory_xact_lock(hashtextextended('travel_estimates:' || uid::text, 0));
  mine := exists (select 1 from public.travel_estimates e where e.id = eid and e.user_id = uid);
  if not mine and (select count(*) from public.travel_estimates e where e.user_id = uid) >= 30 then
    raise exception 'You can keep up to 30 saved estimates. Delete one to save another.' using errcode = '22023';
  end if;

  begin
    insert into public.travel_estimates as e (id, user_id, destination_id, name, inputs, result, chosen_style, total_inr_minor, data_version)
    values (eid, uid, dest, nm, ins, res, style, total, dver::int)
    on conflict (id) do update set
      destination_id = excluded.destination_id, name = excluded.name, inputs = excluded.inputs, result = excluded.result,
      chosen_style = excluded.chosen_style,
      total_inr_minor = case when e.trip_id is not null then e.total_inr_minor else excluded.total_inr_minor end,
      data_version = excluded.data_version
    where e.user_id = uid;
    if not found then raise exception 'Estimate not found' using errcode = 'P0002'; end if;
  exception
    when check_violation or not_null_violation then
      raise exception 'That estimate is too large or not valid' using errcode = '22023';
    when foreign_key_violation then
      raise exception 'That destination does not exist' using errcode = '22023';
  end;
  return eid;
end;
$$;

-- Really deletes the row (nothing is kept).
create or replace function public.delete_travel_estimate(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  uid := private.require_user();
  delete from public.travel_estimates e where e.id = p_id and e.user_id = uid;
  if not found then raise exception 'Estimate not found' using errcode = 'P0002'; end if;
end;
$$;

-- ---------- From a saved estimate to a trip ----------
-- p: { estimate_id, trip_id (client uuid),
--      group_id  OR  new_group: { id? (client uuid), name, emoji?, members?: [names] },
--      trip: { name, emoji?, destination?, start_location?, start_date?, end_date?, adults?, children?,
--              travel_style? ('budget' | 'comfort' | 'luxury'), buffer_pct? (whole number, default 10) },
--      partial? (boolean),
--      lines: [{ id? (client uuid), section, label, unit_price_minor, quantity? (a WHOLE number), people?, days?,
--                benchmark_id? OR visa_id?, rate_id? }] }
-- Returns { trip_id, group_id, budget_minor, lines } where `lines` is the number of planned lines.
--
-- The label ('cost_database' or 'user') and the provenance of every line are
-- decided here, from stored data. Neither is ever read from the request, and
-- the line's notes are left empty for the user.
--
-- A line is 'cost_database' only when ALL of this holds; otherwise it is 'user':
--   * it cites a benchmark that is served today (verified or unverified), is
--     not past valid_until, is not an official maximum (ceiling) and belongs
--     to the estimate's destination;
--     OR it cites a visa row that is verified, was verified within the last 60
--     days, is not past valid_until, belongs to the country of the estimate's
--     destination and has a fee (the figure is fee + processing + other)
--   * for an amount that is not in rupees, it cites an exchange rate that is
--     accepted, is for that currency, and is dated today (UTC) or up to 30 days back
--   * its rupee unit price is within one paisa of that figure
-- Provenance: "<source name>; <verified|unverified>[; from price]; as of <Mon YYYY>;
--              <original amount> <CUR>[ at <rate> on <rate date>]"
-- ("as of" is the benchmark's observed_on, or the visa row's last verification).
--
-- Retry: the estimate's own linked trip is returned, with nothing written, when
-- the trip and its group are not deleted and the caller is still a member. If
-- that trip or its group was deleted, the link is cleared and a new trip is
-- created. A trip_id that already exists and is not this estimate's trip is refused.
create or replace function public.create_trip_from_estimate(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid;
  est public.travel_estimates;
  est_country text;
  -- Rates are dated in UTC, like travel_rates_latest() serves them.
  rate_today date := (now() at time zone 'utc')::date;
  old_trip public.trips;
  tid uuid;
  gid uuid;
  ng jsonb;
  tr jsonb;
  ln jsonb;
  ord bigint;
  member_name jsonb;
  is_partial boolean := false;
  buffer bigint;
  style text;
  d1 date;
  d2 date;
  dest text;
  start_loc text;
  adults_n bigint;
  children_n bigint;
  emoji_t text;
  -- one line
  lid uuid;
  unit bigint;
  qty numeric;
  ppl bigint;
  dys bigint;
  line_est numeric;
  bid uuid;
  vid uuid;
  rid bigint;
  b public.travel_cost_benchmarks;
  v public.travel_visa_info;
  r public.exchange_rates;
  expo int;
  expected numeric;
  src text;
  prov text;
  src_name text;
  -- the stored figure a line cites
  fig_amount bigint;
  fig_currency text;
  fig_source uuid;
  fig_status text;
  fig_as_of date;
  fig_from boolean;
  -- totals
  n_lines int := 0;
  planned numeric := 0;
  budget numeric;
begin
  uid := private.require_user();
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Trip details are missing' using errcode = '22023';
  end if;

  -- 1. The estimate: the caller's own, or "not found" (missing and not-yours look the same).
  select * into est from public.travel_estimates e
    where e.id = private.travel_est_uuid(p -> 'estimate_id', 'Estimate id') and e.user_id = uid
    for update;
  if est.id is null then raise exception 'Estimate not found' using errcode = 'P0002'; end if;

  -- 2. Premium (the trial counts).
  perform private.require_premium();

  tid := private.travel_est_uuid(p -> 'trip_id', 'Trip id');
  if tid is null then raise exception 'Trip id is required' using errcode = '22023'; end if;

  -- 3. Safe to retry: an estimate that already became a trip returns that trip
  --    and writes nothing, as long as the trip and its group still exist and
  --    the caller is still in the group. If either was deleted, the estimate
  --    is free again: the link is cleared and a new trip is made below.
  if est.trip_id is not null then
    select * into old_trip from public.trips t where t.id = est.trip_id;
    if old_trip.id is not null then
      if old_trip.deleted_at is null
         and exists (select 1 from public.groups g where g.id = old_trip.group_id and g.deleted_at is null) then
        perform private.require_member(old_trip.group_id);   -- 42501 for someone who has left the group
        return jsonb_build_object(
          'trip_id', old_trip.id, 'group_id', old_trip.group_id, 'budget_minor', old_trip.budget_minor,
          'lines', (select count(*) from public.trip_budget_items i where i.trip_id = old_trip.id and i.deleted_at is null));
      end if;
      update public.travel_estimates e set trip_id = null where e.id = est.id;
      est.trip_id := null;
    end if;
  end if;
  -- Any other trip id that already exists (deleted or not) is somebody's trip, not a retry.
  if exists (select 1 from public.trips t where t.id = tid) then
    raise exception 'That trip id is already in use. Start the hand-off again.' using errcode = '22023';
  end if;

  -- 4. Everything is checked before anything is written.
  tr := p -> 'trip';
  if tr is null or jsonb_typeof(tr) <> 'object' then
    raise exception 'Trip details are missing' using errcode = '22023';
  end if;
  if p -> 'partial' is not null and jsonb_typeof(p -> 'partial') <> 'null' then
    if jsonb_typeof(p -> 'partial') <> 'boolean' then
      raise exception 'Partial must be true or false' using errcode = '22023';
    end if;
    is_partial := (p ->> 'partial')::boolean;
  end if;
  if p -> 'lines' is null or jsonb_typeof(p -> 'lines') <> 'array' then
    raise exception 'A trip needs at least one budget line' using errcode = '22023';
  end if;
  if jsonb_array_length(p -> 'lines') < 1 then
    raise exception 'A trip needs at least one budget line' using errcode = '22023';
  end if;
  if jsonb_array_length(p -> 'lines') > 60 then
    raise exception 'A trip can be created with up to 60 budget lines' using errcode = '22023';
  end if;

  emoji_t := private.travel_est_text(tr -> 'emoji', 'Trip emoji', 16);
  dest := private.travel_est_text(tr -> 'destination', 'Destination', 80);
  start_loc := private.travel_est_text(tr -> 'start_location', 'From', 80);
  d1 := private.travel_est_date(tr -> 'start_date', 'Start date');
  d2 := private.travel_est_date(tr -> 'end_date', 'End date');
  if d1 is not null and d2 is not null and d2 < d1 then
    raise exception 'The end date is before the start date' using errcode = '22023';
  end if;
  adults_n := private.travel_est_int(tr -> 'adults', 'Adults', 1, 500);
  children_n := private.travel_est_int(tr -> 'children', 'Children', 0, 500);
  buffer := coalesce(private.travel_est_int(tr -> 'buffer_pct', 'Contingency', 0, 100), 10);
  style := private.travel_est_text(tr -> 'travel_style', 'Travel style', 20, '^(budget|comfort|luxury)$');
  -- The Planner has no 'comfort': it is stored as the existing 'standard'.
  style := case style when 'budget' then 'budget' when 'comfort' then 'standard' when 'luxury' then 'luxury' end;

  -- 5. The group: one the caller belongs to, or a new one made here.
  ng := p -> 'new_group';
  if ng is not null and jsonb_typeof(ng) = 'null' then ng := null; end if;
  gid := private.travel_est_uuid(p -> 'group_id', 'Group');
  if (gid is null) = (ng is null) then
    raise exception 'Choose an existing group or name a new one (not both)' using errcode = '22023';
  end if;
  if gid is not null then
    perform private.require_member(gid);
  else
    if jsonb_typeof(ng) <> 'object' then
      raise exception 'New group details are not valid' using errcode = '22023';
    end if;
    if jsonb_typeof(ng -> 'name') is distinct from 'string' then
      raise exception 'Group name is required' using errcode = '22023';
    end if;
    if ng -> 'members' is not null and jsonb_typeof(ng -> 'members') not in ('array', 'null') then
      raise exception 'Travellers must be a list of names' using errcode = '22023';
    end if;
    if jsonb_typeof(ng -> 'members') = 'array' and jsonb_array_length(ng -> 'members') > 50 then
      raise exception 'Up to 50 travellers can be named here; add the rest in the group' using errcode = '22023';
    end if;
    gid := coalesce(private.travel_est_uuid(ng -> 'id', 'Group id'), gen_random_uuid());
    if exists (select 1 from public.groups g where g.id = gid) then
      raise exception 'That group already exists. Choose it instead of creating it again.' using errcode = '22023';
    end if;
    begin
      gid := public.create_group(ng ->> 'name', private.travel_est_text(ng -> 'emoji', 'Group emoji', 16), null, 'INR', null, gid);
    exception when check_violation or not_null_violation then
      raise exception 'New group details are not valid' using errcode = '22023';
    end;
    if jsonb_typeof(ng -> 'members') = 'array' then
      for member_name in select m.v from jsonb_array_elements(ng -> 'members') with ordinality as m(v, n) order by m.n loop
        if jsonb_typeof(member_name) <> 'string' then
          raise exception 'Travellers must be a list of names' using errcode = '22023';
        end if;
        perform public.add_member(gid, member_name #>> '{}');
      end loop;
    end if;
  end if;

  -- 6. The trip, through the existing function, then its planning details.
  if jsonb_typeof(tr -> 'name') is distinct from 'string' then
    raise exception 'Trip name is required' using errcode = '22023';
  end if;
  begin
    tid := public.create_trip(gid, tr ->> 'name', emoji_t, tid);
    update public.trips t set
      destination = dest, start_location = start_loc, start_date = d1, end_date = d2,
      adults = adults_n::int, children = children_n::int, travel_style = style,
      status = 'planning', buffer_pct = buffer
    where t.id = tid;
  exception
    when check_violation or not_null_violation or numeric_value_out_of_range then
      raise exception 'Some trip details are not valid (check the dates, traveller numbers and percentages)' using errcode = '22023';
  end;

  -- The country a visa line must belong to.
  select ci.country_code into est_country
  from public.travel_destinations d join public.travel_cities ci on ci.id = d.city_id
  where d.id = est.destination_id;

  -- 7. The planned lines.
  for ln, ord in select l.v, l.n from jsonb_array_elements(p -> 'lines') with ordinality as l(v, n) order by l.n loop
    if jsonb_typeof(ln) <> 'object' then
      raise exception 'Budget line % is not valid', ord using errcode = '22023';
    end if;
    lid := coalesce(private.travel_est_uuid(ln -> 'id', 'Budget line id'), gen_random_uuid());
    if jsonb_typeof(ln -> 'section') is distinct from 'string'
       or (ln ->> 'section') not in ('transport', 'stay', 'food', 'activities', 'shopping', 'essentials', 'misc') then
      raise exception 'Budget line % has an unknown section', ord using errcode = '22023';
    end if;
    if jsonb_typeof(ln -> 'label') is distinct from 'string' then
      raise exception 'Budget line % needs a name', ord using errcode = '22023';
    end if;
    unit := private.travel_est_int(ln -> 'unit_price_minor', 'Price', 0, 100000000000);
    if unit is null then raise exception 'Budget line % needs a price', ord using errcode = '22023'; end if;
    ppl := coalesce(private.travel_est_int(ln -> 'people', 'People', 1, 500), 1);
    dys := coalesce(private.travel_est_int(ln -> 'days', 'Days', 1, 366), 1);
    -- Whole numbers only, so the browser and the database can never round a line differently.
    qty := coalesce(private.travel_est_int(ln -> 'quantity', 'Quantity', 1, 100000), 1);
    line_est := unit * qty * ppl * dys;
    if line_est > 100000000000 then raise exception 'That amount is too large' using errcode = '22023'; end if;

    -- Where the number came from. Decided from stored data only.
    src := 'user';
    prov := null;
    b := null; v := null; r := null;
    fig_amount := null; fig_currency := null; fig_source := null; fig_status := null; fig_as_of := null; fig_from := false;
    expected := null;
    bid := private.travel_est_uuid(ln -> 'benchmark_id', 'Benchmark');
    vid := private.travel_est_uuid(ln -> 'visa_id', 'Visa row');
    if bid is not null and vid is not null then
      raise exception 'Budget line % cites both a benchmark and a visa row; it can cite one', ord using errcode = '22023';
    end if;
    rid := null;
    if ln -> 'rate_id' is not null and jsonb_typeof(ln -> 'rate_id') <> 'null' then
      if jsonb_typeof(ln -> 'rate_id') = 'string' and (ln ->> 'rate_id') ~ '^[0-9]{1,18}$' then
        rid := (ln ->> 'rate_id')::bigint;
      else
        rid := private.travel_est_int(ln -> 'rate_id', 'Exchange rate', 1, 9223372036854775807);
      end if;
    end if;

    if bid is not null then
      -- A figure users are served today, for this estimate's destination, and not an official maximum.
      select * into b from public.travel_cost_benchmarks cb
        where cb.id = bid
          and cb.verification_status in ('verified', 'unverified')
          and (cb.valid_until is null or cb.valid_until >= current_date)
          and cb.basis <> 'ceiling' and cb.amount_typical_minor is not null
          and cb.destination_id = est.destination_id
          and exists (select 1 from public.travel_destinations d where d.id = cb.destination_id and d.active);
      if b.id is not null then
        fig_amount := b.amount_typical_minor; fig_currency := b.currency_code; fig_source := b.source_id;
        fig_status := b.verification_status; fig_as_of := b.observed_on; fig_from := (b.basis = 'from_price');
      end if;
    elsif vid is not null then
      -- A visa row whose fee users are shown today: verified, checked within 60 days, current, for this country.
      select * into v from public.travel_visa_info vi
        where vi.id = vid
          and vi.verification_status = 'verified'
          and vi.last_verified_at >= now() - interval '60 days'
          and (vi.valid_until is null or vi.valid_until >= current_date)
          and vi.destination_country = est_country
          and vi.fee_minor is not null and vi.fee_currency is not null;
      if v.id is not null then
        fig_amount := v.fee_minor + coalesce(v.processing_fee_minor, 0) + coalesce(v.other_mandatory_fee_minor, 0);
        fig_currency := v.fee_currency; fig_source := v.source_id;
        fig_status := 'verified'; fig_as_of := (v.last_verified_at at time zone 'UTC')::date;
      end if;
    end if;

    if fig_amount is not null then
      select c.minor_exponent into expo from public.currencies c where c.code = fig_currency;
      if fig_currency = 'INR' then
        expected := fig_amount;     -- a rupee figure needs no rate
      elsif rid is not null then
        select * into r from public.exchange_rates x
          where x.id = rid and x.quote = fig_currency and x.base = 'INR' and x.status = 'accepted'
            and x.rate_date >= rate_today - 30 and x.rate_date <= rate_today;
        if r.id is not null then
          -- Plan section 5.5: unit price in paise = amount x 10^(2 - exponent) / rate, rounded once.
          expected := round(fig_amount::numeric * power(10::numeric, 2 - expo) / r.rate);
        end if;
      end if;
      if expected is not null and abs(unit - expected) <= 1 then
        src := 'cost_database';
        select coalesce(nullif(btrim(s.name), ''), 'Source') into src_name from public.travel_data_sources s where s.id = fig_source;
        prov := left(coalesce(src_name, 'Source'), 120) || '; ' || fig_status
          || case when fig_from then '; from price' else '' end
          || '; as of ' || to_char(fig_as_of, 'Mon YYYY')
          || '; ' || round(fig_amount::numeric / power(10::numeric, expo), expo)::text || ' ' || fig_currency
          || case when r.id is not null
               then ' at ' || trim_scale(r.rate)::text || ' on ' || to_char(r.rate_date, 'YYYY-MM-DD')
               else '' end;
        prov := left(prov, 300);
      end if;
    end if;

    begin
      -- notes is left empty: that field belongs to the user.
      insert into public.trip_budget_items (id, trip_id, group_id, section, label, unit_price_minor, quantity,
        people, days, estimated_minor, provenance, source, status, created_by)
      values (lid, tid, gid, ln ->> 'section', private.clean_text(ln ->> 'label', 'Name', 80), unit, qty,
        ppl::int, dys::int, line_est::bigint, prov, src, 'accepted', uid);
    exception
      when unique_violation then
        raise exception 'Budget line % uses an id that is already taken', ord using errcode = '22023';
      when check_violation or not_null_violation or numeric_value_out_of_range then
        raise exception 'Some budget line details are not valid' using errcode = '22023';
    end;
    n_lines := n_lines + 1;
    planned := planned + line_est;
  end loop;

  -- 8. The target: the Planner's own expression (planned + round(planned x buffer / 100)).
  --    A partial estimate sets no target, so a subtotal is never shown as a budget.
  if not is_partial then
    budget := planned + round(planned * buffer / 100);
    if budget > 100000000000 then raise exception 'That amount is too large' using errcode = '22023'; end if;
  end if;
  update public.trips t set budget_minor = budget::bigint where t.id = tid;
  update public.travel_estimates e set trip_id = tid, total_inr_minor = budget::bigint where e.id = est.id;

  return jsonb_build_object('trip_id', tid, 'group_id', gid, 'budget_minor', budget::bigint, 'lines', n_lines);
end;
$$;

-- ---------- Contributions (foundation only: switched off in travel_meta) ----------
-- p: { trip_id, destination_id, travel_month ('YYYY-MM'), travel_style, travellers, days, rooms?, nights?,
--      accommodation_minor?, food_minor?, local_transport_minor?, activities_minor?, consent_version }
-- One per user per trip: sending again replaces the first and returns its id.
-- Only SUBMITTING is gated by the switch and the consent version.
create or replace function public.submit_travel_contribution(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid;
  meta public.travel_meta;
  t public.trips;
  dest uuid;
  mon text;
  style text;
  cid uuid;
begin
  uid := private.require_user();
  select * into meta from public.travel_meta m where m.id;
  if meta.contributions_enabled is not true then
    raise exception 'Contributions are not open yet' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Contribution details are missing' using errcode = '22023';
  end if;

  select * into t from public.trips x
    where x.id = private.travel_est_uuid(p -> 'trip_id', 'Trip') and x.deleted_at is null;
  if t.id is null then raise exception 'Trip not found' using errcode = 'P0002'; end if;
  perform private.require_member(t.group_id);
  if not (t.status = 'completed' or (t.end_date is not null and t.end_date < current_date)) then
    raise exception 'You can share costs once the trip is over' using errcode = '22023';
  end if;
  if private.travel_est_int(p -> 'consent_version', 'Consent version', 1, 2147483647) is distinct from meta.consent_version::bigint then
    raise exception 'The sharing notice has changed. Please read it again before sharing.' using errcode = '22023';
  end if;

  dest := private.travel_est_uuid(p -> 'destination_id', 'Destination');
  if dest is null or not exists (select 1 from public.travel_destinations d where d.id = dest) then
    raise exception 'That destination does not exist' using errcode = '22023';
  end if;
  mon := private.travel_est_text(p -> 'travel_month', 'Travel month', 7, '^[0-9]{4}-(0[1-9]|1[0-2])$');
  if mon is null then raise exception 'Travel month is required' using errcode = '22023'; end if;
  style := private.travel_est_text(p -> 'travel_style', 'Travel style', 20, '^(budget|comfort|luxury)$');
  if style is null then raise exception 'Travel style is required' using errcode = '22023'; end if;

  begin
    insert into public.travel_contributions as c (user_id, trip_id, destination_id, travel_month, travel_style,
      travellers, days, rooms, nights, accommodation_minor, food_minor, local_transport_minor, activities_minor, consent_version)
    values (uid, t.id, dest, (mon || '-01')::date, style,
      private.travel_est_int(p -> 'travellers', 'Travellers', 1, 500)::int,
      private.travel_est_int(p -> 'days', 'Days', 1, 366)::int,
      private.travel_est_int(p -> 'rooms', 'Rooms', 1, 500)::int,
      private.travel_est_int(p -> 'nights', 'Nights', 0, 366)::int,
      private.travel_est_int(p -> 'accommodation_minor', 'Accommodation', 0, 100000000000),
      private.travel_est_int(p -> 'food_minor', 'Food', 0, 100000000000),
      private.travel_est_int(p -> 'local_transport_minor', 'Local transport', 0, 100000000000),
      private.travel_est_int(p -> 'activities_minor', 'Activities', 0, 100000000000),
      meta.consent_version)
    on conflict (user_id, trip_id) do update set
      destination_id = excluded.destination_id, travel_month = excluded.travel_month, travel_style = excluded.travel_style,
      travellers = excluded.travellers, days = excluded.days, rooms = excluded.rooms, nights = excluded.nights,
      accommodation_minor = excluded.accommodation_minor, food_minor = excluded.food_minor,
      local_transport_minor = excluded.local_transport_minor, activities_minor = excluded.activities_minor,
      consent_version = excluded.consent_version,
      -- A changed contribution is looked at again.
      status = 'pending', flags = '{}', reviewed_by = null, reviewed_at = null
    returning c.id into cid;
  exception
    when check_violation or not_null_violation or invalid_datetime_format or datetime_field_overflow then
      raise exception 'Some contribution details are missing or not valid' using errcode = '22023';
  end;
  return cid;
end;
$$;

-- A user can always delete their own contribution, whatever the switch says.
create or replace function public.delete_travel_contribution(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  uid := private.require_user();
  delete from public.travel_contributions c where c.id = p_id and c.user_id = uid;
  if not found then raise exception 'Contribution not found' using errcode = 'P0002'; end if;
end;
$$;

-- ---------- Privileges ----------
revoke all on function private.travel_est_int(jsonb, text, bigint, bigint) from public, anon, authenticated;
revoke all on function private.travel_est_text(jsonb, text, int, text) from public, anon, authenticated;
revoke all on function private.travel_est_uuid(jsonb, text) from public, anon, authenticated;
revoke all on function private.travel_est_date(jsonb, text) from public, anon, authenticated;
revoke all on function private.travel_est_bool(jsonb, text) from public, anon, authenticated;
revoke all on function private.travel_est_levels(jsonb) from public, anon, authenticated;
revoke all on function private.travel_est_assumptions(jsonb) from public, anon, authenticated;
revoke all on function private.travel_est_overrides(jsonb) from public, anon, authenticated;

revoke all on function public.save_budget_item(jsonb) from public, anon;
grant execute on function public.save_budget_item(jsonb) to authenticated;
revoke all on function public.save_travel_estimate(jsonb) from public, anon;
grant execute on function public.save_travel_estimate(jsonb) to authenticated;
revoke all on function public.delete_travel_estimate(uuid) from public, anon;
grant execute on function public.delete_travel_estimate(uuid) to authenticated;
revoke all on function public.create_trip_from_estimate(jsonb) from public, anon;
grant execute on function public.create_trip_from_estimate(jsonb) to authenticated;
revoke all on function public.submit_travel_contribution(jsonb) from public, anon;
grant execute on function public.submit_travel_contribution(jsonb) to authenticated;
revoke all on function public.delete_travel_contribution(uuid) from public, anon;
grant execute on function public.delete_travel_contribution(uuid) to authenticated;
