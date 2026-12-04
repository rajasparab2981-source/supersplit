-- ============================================================
-- Travel Cost Intelligence: the reverse script
--
-- This is NOT a migration and it is never run by `supabase db push`.
-- It is the second line of defence. The first is Netlify's "Publish deploy"
-- on the earlier deploy, which brings the old app back and leaves the database
-- as it is: the old app works on the new database.
--
-- Run this ONLY when the owner has said yes, and ONLY after the old app is
-- live again (see docs/travel-cost-intelligence/04-release-runbook.md,
-- "Rollback"). While the new app is live, "Create trip" from an estimate would
-- be refused after this script, because the label it writes is no longer
-- allowed.
--
--   npx supabase db query --remote=<project ref> --yes -f supabase/rollback/travel_rollback.sql
--
-- What it does, in this order (plan section 19), all or nothing:
--   1. Budget lines made by the estimator are set back to the label 'user'.
--      Their prices, notes and everything else stay as they are.
--   2. The rule on trip_budget_items.source goes back to the three labels it
--      allowed before, and save_budget_item goes back to its earlier
--      definition (the one in 20261126001100_trip_planner.sql, word for word).
--   3. Both scheduled jobs are removed, if the scheduler is there and the jobs
--      exist.
--
-- What it does NOT do:
--   * It drops no table, no column and no other function. The travel tables,
--     saved estimates, cost figures, exchange rates and the "provenance"
--     column all stay. The old app ignores them.
--   * It deletes no row.
--
-- Safe to run twice: the second run changes nothing.
-- To go forward again afterwards, apply the two statements at the top of
-- 20261130001600_travel_estimates_and_handoff.sql (the check and the
-- function) and the schedule block at the end of
-- 20261130001700_travel_rates_job.sql.
-- ============================================================

begin;

-- ---------- 1. Estimator lines become ordinary lines ----------
update public.trip_budget_items
   set source = 'user'
 where source = 'cost_database';

-- ---------- 2a. The earlier rule on the label ----------
alter table public.trip_budget_items
  drop constraint trip_budget_items_source_check,
  add constraint trip_budget_items_source_check
    check (source in ('user', 'personal_history', 'group_history'));

-- ---------- 2b. The earlier save_budget_item ----------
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
      coalesce(p ->> 'source', 'user'), coalesce(p ->> 'status', 'accepted'), auth.uid())
    on conflict (id) do update set
      section = excluded.section, label = excluded.label, day_date = excluded.day_date,
      unit_price_minor = excluded.unit_price_minor, quantity = excluded.quantity, people = excluded.people,
      days = excluded.days, estimated_minor = excluded.estimated_minor, notes = excluded.notes,
      booking_status = excluded.booking_status, paid = excluded.paid, split_members = excluded.split_members,
      shares = excluded.shares, source = excluded.source, status = excluded.status, deleted_at = null;
  exception
    when check_violation or not_null_violation then
      raise exception 'Some budget line details are not valid' using errcode = '22023';
  end;
  return iid;
end;
$$;

revoke all on function public.save_budget_item(jsonb) from public, anon;
grant execute on function public.save_budget_item(jsonb) to authenticated;

-- ---------- 3. The two scheduled jobs ----------
-- Only where the scheduler exists, and only the jobs that exist: asking the
-- scheduler to remove a job it does not have is an error. Run through
-- `execute` so this block also parses, and does nothing, in a database with
-- no scheduler (the tests).
do $do$
begin
  if to_regclass('cron.job') is not null then
    execute $q$select cron.unschedule(j.jobname) from cron.job j
               where j.jobname in ('splitpro-travel-rates', 'splitpro-cron-log-trim')$q$;
  end if;
end;
$do$;

commit;
