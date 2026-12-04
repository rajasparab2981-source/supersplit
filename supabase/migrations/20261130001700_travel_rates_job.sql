-- ============================================================
-- Travel Cost Intelligence, phase 2: fetching exchange rates on the server
--
-- Until now rates could only be stored by handing a payload to
-- private.travel_apply_rates(). This file adds the part that goes and gets
-- that payload, so the browser never has to call a third party:
--
--   private.travel_refresh_rates()   fetch today's rates from Frankfurter and
--                                    store them (the scheduled job calls this)
--   public.admin_refresh_rates()     the admin's "Refresh now" button
--   two scheduled jobs               the fetch, four times a day, and a daily
--                                    trim of the scheduler's own run log
--
-- Rules:
--   * The address is a fixed constant. Only currency codes read from our own
--     tables (three capital letters each) are added to it. Nothing a user
--     types ever reaches the address.
--   * The fetch uses the database's synchronous `http` extension, installed in
--     the `extensions` schema. The body is read as text, the status checked,
--     and only then is the text parsed.
--   * Nothing here writes a rate. Every rate goes through
--     private.travel_apply_rates(), which validates the whole payload, holds
--     back the first rate of a currency and any rate that looks wrong, and
--     never rewrites a stored number.
--   * The fetch never raises. A missing extension, a timeout, a status other
--     than 200 or a body that is not JSON leaves one 'failed' line in
--     travel_refresh_logs and returns { "ok": false, "error": ... }.
--   * The scheduler and the extensions are set up in a guarded block at the
--     end. Where they are not available (the in-memory test database) the
--     block does nothing.
--
-- TEST HOOK, read this before worrying about it:
--   If a function private.travel_http_get_stub(text) exists, the fetch calls
--   it INSTEAD of the http extension. It must return (status integer,
--   content text). Only the automated tests create it, so that the fetch can
--   be exercised in a database that has no http extension. It never exists on
--   a real project: no migration creates it, and the `private` schema can only
--   be written by the database owner, who could replace any function anyway.
--   A real project can confirm it is absent with
--     select to_regprocedure('private.travel_http_get_stub(text)');   -- null
--
-- Nothing here changes an existing table or function.
-- ============================================================

-- ---------- The fetch ----------
-- private.travel_refresh_rates(p_timeout_ms) returns jsonb. Not callable by any API role.
--
-- 1. Which currencies: the currency, and the secondary currency, of every
--    country that has at least one active destination, plus USD, never INR.
-- 2. If public.exchange_rates already holds a row from source 'frankfurter_v2'
--    dated today (UTC) for EVERY one of them, nothing is fetched: one
--    'skipped' log line, and { "ok": true, "skipped": true }.
-- 3. Otherwise one GET of
--      https://api.frankfurter.dev/v2/rates?base=INR&quotes=<codes, comma separated, A to Z>
--    with a timeout of p_timeout_ms (kept between 1 and 30 seconds).
-- 4. Status 200 and a JSON body: the body is handed to
--    private.travel_apply_rates(body, 'frankfurter_v2'), whose result is
--    returned unchanged ({ ok, accepted, quarantined, ignored, rejected,
--    skipped_existing } and error when ok is false). That function writes the
--    log line for the run.
-- 5. Anything else: one 'failed' log line (job 'rates:frankfurter_v2') and
--    { "ok": false, "error": "<what went wrong>" }. The response body is never
--    copied into the log.
--
-- On a day the feed has not published yet (a weekend, a holiday) it answers
-- with the previous business day's date, so step 2 does not skip and the job
-- asks again at its next run; the rows it gets back are already stored and
-- are left as they are.
create or replace function private.travel_refresh_rates(p_timeout_ms integer default 10000) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  -- The ONLY address this function ever calls. Currency codes are appended, nothing else.
  c_url     constant text := 'https://api.frankfurter.dev/v2/rates?base=INR&quotes=';
  c_source  constant text := 'frankfurter_v2';
  c_job     constant text := 'rates:frankfurter_v2';
  v_started timestamptz := clock_timestamp();
  v_today   date := (now() at time zone 'utc')::date;
  v_timeout integer := least(greatest(coalesce(p_timeout_ms, 10000), 1000), 30000);
  v_quotes  text[];
  v_url     text;
  v_status  integer;
  v_content text;
  v_payload jsonb;
  v_error   text;
  v_skip    boolean := false;
  v_src     uuid;
begin
  begin
    select array_agg(q.code order by q.code) into v_quotes
    from (
      select 'USD' as code
      union
      select c.code::text
      from public.travel_countries co
      cross join lateral (values (co.currency_code::text), (co.secondary_currency_code::text)) as c (code)
      where c.code is not null
        and exists (select 1 from public.travel_destinations d
                    join public.travel_cities ci on ci.id = d.city_id
                    where ci.country_code = co.code and d.active)
    ) q
    where q.code ~ '^[A-Z]{3}$' and q.code <> 'INR';

    if not exists (
         select 1 from unnest(v_quotes) as w (code)
         where not exists (select 1 from public.exchange_rates r
                           where r.base = 'INR' and r.quote::text = w.code
                             and r.rate_date = v_today and r.source = c_source)) then
      v_skip := true;
    else
      v_url := c_url || array_to_string(v_quotes, ',');

      if to_regprocedure('private.travel_http_get_stub(text)') is not null then
        -- Tests only: see TEST HOOK at the top of this file.
        execute 'select s.status, s.content from private.travel_http_get_stub($1) s limit 1'
          into v_status, v_content using v_url;
      elsif to_regprocedure('extensions.http_get(character varying)') is null then
        v_error := 'The http extension is not installed, so rates cannot be fetched';
      else
        -- Transaction-local: the setting is gone when this transaction ends.
        perform set_config('http.timeout_msec', v_timeout::text, true);
        -- Dynamic, so this function can be created where the extension does not exist.
        execute 'select r.status, r.content::text from extensions.http_get($1::character varying) r'
          into v_status, v_content using v_url;
      end if;

      if v_error is null then
        if v_status is distinct from 200 then
          v_error := format('The rates service answered with status %s', coalesce(v_status::text, 'unknown'));
        elsif v_content is null or btrim(v_content) = '' then
          v_error := 'The rates service sent an empty answer';
        elsif char_length(v_content) > 1000000 then
          v_error := 'The rates service sent an answer that is too large';
        else
          begin
            v_payload := v_content::jsonb;
          exception when others then
            v_error := 'The rates service sent an answer that is not JSON';
          end;
        end if;
      end if;
    end if;
  exception when others then
    v_skip := false;
    v_payload := null;
    v_error := left('The rates could not be fetched: ' || sqlerrm, 1000);
  end;

  -- A good answer: the validator stores it and writes the log line. It does not raise.
  if v_error is null and not v_skip then
    begin
      return private.travel_apply_rates(v_payload, c_source);
    exception when others then
      v_error := left('The rates could not be stored: ' || sqlerrm, 1000);
    end;
  end if;

  begin
    select s.id into v_src from public.travel_data_sources s where s.slug = 'frankfurter';
    insert into public.travel_refresh_logs (source_id, job, started_at, completed_at, status, error_message, actor)
    values (v_src, c_job, v_started, clock_timestamp(),
            case when v_skip then 'skipped' else 'failed' end,
            case when v_skip then null else left(v_error, 1000) end,
            auth.uid());
  exception when others then
    null;   -- a logging fault must not turn into an error for the caller
  end;

  if v_skip then
    return jsonb_build_object('ok', true, 'skipped', true);
  end if;
  return jsonb_build_object('ok', false, 'error', v_error);
end;
$$;

-- ---------- "Refresh now" ----------
-- admin_refresh_rates() runs the fetch for an app administrator and returns its result (see above).
-- Refused (22023) when a fetch that reached the rates service and stored its answer was logged in the last
-- 60 minutes; a run that was skipped or failed does not count. The timeout is 5 seconds, below the limit on
-- calls made through the app.
create or replace function public.admin_refresh_rates() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_app_admin();
  if exists (select 1 from public.travel_refresh_logs l
             where l.job = 'rates:frankfurter_v2' and l.status in ('ok', 'partial')
               and l.started_at > now() - interval '60 minutes') then
    raise exception 'The rates were refreshed less than an hour ago; please try again later' using errcode = '22023';
  end if;
  return private.travel_refresh_rates(5000);
end;
$$;

-- ---------- Privileges ----------
revoke all on function private.travel_refresh_rates(integer) from public, anon, authenticated;

revoke all on function public.admin_refresh_rates() from public, anon;
grant execute on function public.admin_refresh_rates() to authenticated;

-- ---------- The schedule ----------
-- Only where BOTH the scheduler (pg_cron) and the http extension can be installed. Everything is run through
-- `execute`, so this block also parses, and does nothing, in a database that has neither (the tests).
-- No version clause: the project's own default version is used. Scheduling a job under a name that already
-- exists replaces its schedule and command, so this block is safe to run again.
--   splitpro-travel-rates    00:20, 06:20, 12:20 and 18:20 UTC: the fetch (it skips when today's rates are stored)
--   splitpro-cron-log-trim   03:40 UTC: forgets scheduler run records older than 7 days
-- To undo: select cron.unschedule('splitpro-travel-rates'); select cron.unschedule('splitpro-cron-log-trim');
do $do$
begin
  if (select count(*) from pg_catalog.pg_available_extensions e where e.name in ('pg_cron', 'http')) = 2 then
    execute 'create extension if not exists http with schema extensions';
    -- Only the owner's own fetch function may reach the web: take the direct right away from everyone else.
    declare fn record;
    begin
      for fn in select p.oid::regprocedure as sig from pg_catalog.pg_proc p
                  join pg_catalog.pg_depend d on d.objid = p.oid and d.deptype = 'e'
                  join pg_catalog.pg_extension e on e.oid = d.refobjid and e.extname = 'http'
      loop
        execute pg_catalog.format('revoke all on function %s from public, anon, authenticated', fn.sig);
      end loop;
    exception when others then
      raise notice 'could not narrow the http functions: %', sqlerrm;
    end;
    execute 'create extension if not exists pg_cron with schema pg_catalog';
    execute $q$select cron.schedule('splitpro-travel-rates', '20 0,6,12,18 * * *',
                                    'select private.travel_refresh_rates()')$q$;
    execute $q$select cron.schedule('splitpro-cron-log-trim', '40 3 * * *',
                                    $c$delete from cron.job_run_details where end_time < now() - interval '7 days'$c$)$q$;
  end if;
end;
$do$;
