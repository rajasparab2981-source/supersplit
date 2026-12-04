-- Live behaviour check against a real Supabase project (staging).
-- Everything runs in ONE transaction that is ROLLED BACK: nothing is kept.
-- Run:  npx supabase db query --remote=zsvahcukfzilsvxdsilv --yes -f supabase/tests/staging-smoke.sql
-- Always name the project in full. A bare "--remote" means the linked project,
-- and on this computer the linked project is PRODUCTION.

begin;

create temp table smoke (n serial, check_name text, ok boolean, detail text) on commit drop;
grant all on smoke to authenticated, anon;
grant usage on sequence smoke_n_seq to authenticated, anon;

-- Two users via the real auth.users table (fires the profile trigger).
insert into auth.users (id, aud, role, email, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-4000-8000-00000000a5a1', 'authenticated', 'authenticated', 'asha@smoke.test', '{"full_name":"Asha"}', now(), now()),
       ('00000000-0000-4000-8000-00000000a5a2', 'authenticated', 'authenticated', 'mallory@smoke.test', '{"full_name":"Mallory"}', now(), now());

insert into smoke (check_name, ok, detail)
select 'profile created on signup', count(*) = 2, string_agg(display_name, ', ')
from public.profiles where id in ('00000000-0000-4000-8000-00000000a5a1', '00000000-0000-4000-8000-00000000a5a2');

-- Milestone 3: travel cost intelligence (fixtures, inserted as the database owner).
-- Everything here is made up: "Smoke Testville" in country ZZ, priced in XTS
-- (the ISO test currency). The amounts are artificial; none is a price or a rate.
insert into public.currencies (code, name, minor_exponent) values ('XTS', 'Smoke test currency', 2) on conflict (code) do nothing;
insert into public.travel_countries (code, name, currency_code) values ('ZZ', 'Smoke Testland', 'XTS');
insert into public.travel_cities (id, country_code, name) values ('00000000-0000-4000-8000-0000000c0001', 'ZZ', 'Smoke Testville');
insert into public.travel_destinations (id, slug, city_id, name)
values ('00000000-0000-4000-8000-0000000d0001', 'smoke-testville', '00000000-0000-4000-8000-0000000c0001', 'Smoke Testville');
insert into public.travel_data_sources (id, slug, name, source_type, commercial_use_allowed, reuse_basis)
values ('00000000-0000-4000-8000-0000000e0001', 'smoke-test-authority', 'Smoke Test Authority', 'official', true, 'facts_with_citation');
insert into public.travel_cost_benchmarks (id, destination_id, source_id, category, subcategory, label, unit_type, amount_typical_minor, currency_code)
values ('00000000-0000-4000-8000-0000000b0001', '00000000-0000-4000-8000-0000000d0001', '00000000-0000-4000-8000-0000000e0001',
        'activities', 'smoke_tower', 'Smoke Tower', 'per_activity', 10000, 'XTS');
-- 0.5 XTS per rupee, so the 100.00 XTS figure above is 20000 paise.
-- Inserted as 'accepted' by the database owner on purpose: the rates job
-- (private.travel_apply_rates) would hold the FIRST rate of a currency for a
-- cross-check, and this run has no admin step to release it.
insert into public.exchange_rates (quote, rate, rate_date, source, status)
values ('XTS', 0.5, (now() at time zone 'utc')::date, 'smoke_test', 'accepted');
select set_config('smoke.rate', (select id::text from public.exchange_rates where quote = 'XTS' and source = 'smoke_test'), true);
-- Asha is the app admin for this run. A row here is the only thing that makes an admin.
insert into private.app_admins (user_id, note) values ('00000000-0000-4000-8000-00000000a5a1', 'smoke test');

-- ---------- As Asha ----------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a5a1","role":"authenticated"}', true);
set local role authenticated;
do $$
declare g uuid; a uuid; b uuid; e uuid; net jsonb; tok text;
begin
  g := public.create_group('Smoke Test', '🧪');
  select id into a from public.group_members where group_id = g;
  b := public.add_member(g, 'Bilal');
  e := public.create_expense(jsonb_build_object('group_id', g, 'description', 'Dinner', 'amount_minor', 10000,
        'expense_date', current_date, 'payers', jsonb_build_array(jsonb_build_object('member_id', a, 'amount_minor', 10000)),
        'splits', jsonb_build_array(jsonb_build_object('member_id', a, 'amount_minor', 5000), jsonb_build_object('member_id', b, 'amount_minor', 5000))));
  select jsonb_object_agg(display_name, net_minor) into net from public.group_balances(g);
  insert into smoke (check_name, ok, detail) values ('member creates group + expense; balances', net = '{"Asha":5000,"Bilal":-5000}'::jsonb, net::text);

  begin
    perform public.create_expense(jsonb_build_object('group_id', g, 'description', 'Bad', 'amount_minor', 10000,
        'payers', jsonb_build_array(jsonb_build_object('member_id', a, 'amount_minor', 10000)),
        'splits', jsonb_build_array(jsonb_build_object('member_id', b, 'amount_minor', 9999))));
    insert into smoke (check_name, ok, detail) values ('unbalanced expense rejected', false, 'was accepted!');
  exception when others then
    insert into smoke (check_name, ok, detail) values ('unbalanced expense rejected', sqlstate = '22023', sqlerrm);
  end;

  begin
    insert into public.expenses (group_id, description, amount_minor, expense_date) values (g, 'direct', 1, current_date);
    insert into smoke (check_name, ok, detail) values ('direct table write blocked', false, 'was allowed!');
  exception when others then
    insert into smoke (check_name, ok, detail) values ('direct table write blocked', sqlstate = '42501', sqlerrm);
  end;

  insert into storage.objects (bucket_id, name) values ('receipts', g::text || '/smoke.jpg');
  insert into smoke (check_name, ok, detail) values ('member can upload a receipt to own group folder', true, g::text || '/smoke.jpg');

  -- Milestone 0: plan and categories
  insert into smoke (check_name, ok, detail)
  select 'new account is on a 30-day Premium trial', p.plan = 'trial' and p.days_left = 30, p.plan || ' ' || p.days_left from public.my_plan() p;
  perform public.create_expense(jsonb_build_object('group_id', g, 'description', 'Veg', 'amount_minor', 100, 'category', 'groceries',
        'payers', jsonb_build_array(jsonb_build_object('member_id', a, 'amount_minor', 100)),
        'splits', jsonb_build_array(jsonb_build_object('member_id', a, 'amount_minor', 100))));
  insert into smoke (check_name, ok, detail) values ('new built-in category accepted', true, 'groceries');
  begin
    perform public.create_expense(jsonb_build_object('group_id', g, 'description', 'Bad cat', 'amount_minor', 100, 'category', 'nope',
        'payers', jsonb_build_array(jsonb_build_object('member_id', a, 'amount_minor', 100)),
        'splits', jsonb_build_array(jsonb_build_object('member_id', a, 'amount_minor', 100))));
    insert into smoke (check_name, ok, detail) values ('unknown category rejected', false, 'was accepted!');
  exception when others then
    insert into smoke (check_name, ok, detail) values ('unknown category rejected', sqlstate = '22023', sqlerrm);
  end;
  insert into smoke (check_name, ok, detail) values ('custom category (Premium) works during trial', public.create_category(g, 'Scuba', '🤿') like 'c_%', 'created');
  begin
    update public.entitlements set premium_until = now() + interval '10 years';
    insert into smoke (check_name, ok, detail) values ('users cannot grant themselves Premium', false, 'was allowed!');
  exception when others then
    insert into smoke (check_name, ok, detail) values ('users cannot grant themselves Premium', sqlstate = '42501', sqlerrm);
  end;

  -- Milestone 2: trip planner
  declare tr uuid; bi uuid; est bigint;
  begin
    tr := public.create_trip(g, 'Smoke trip');
    perform public.update_trip_plan(jsonb_build_object('trip_id', tr, 'destination', 'Goa', 'start_date', '2026-12-20',
      'end_date', '2026-12-24', 'adults', 4, 'status', 'planning', 'buffer_pct', 10));
    bi := public.save_budget_item(jsonb_build_object('trip_id', tr, 'section', 'food', 'label', 'Breakfast',
      'unit_price_minor', 25000, 'people', 4, 'days', 5));
    select estimated_minor into est from public.trip_budget_items where id = bi;
    insert into smoke (check_name, ok, detail) values ('trip plan + budget line: 250 x 4 people x 5 days = 5000', est = 500000, est::text);
    begin
      perform public.update_trip_plan(jsonb_build_object('trip_id', tr, 'end_date', '2026-12-01'));
      insert into smoke (check_name, ok, detail) values ('return date before departure rejected', false, 'was accepted!');
    exception when others then
      insert into smoke (check_name, ok, detail) values ('return date before departure rejected', sqlstate = '22023', sqlerrm);
    end;
    begin
      update public.trip_budget_items set estimated_minor = 1 where id = bi;
      insert into smoke (check_name, ok, detail) values ('budget lines cannot be edited directly', false, 'was allowed!');
    exception when others then
      insert into smoke (check_name, ok, detail) values ('budget lines cannot be edited directly', sqlstate = '42501', sqlerrm);
    end;
  end;

  -- Milestone 3: travel cost intelligence
  declare
    dest uuid := '00000000-0000-4000-8000-0000000d0001'; bm uuid := '00000000-0000-4000-8000-0000000b0001';
    j jsonb; r jsonb; est_id uuid; tr2 uuid := gen_random_uuid(); forged uuid; total bigint; n int; labels text; prov text;
  begin
    insert into smoke (check_name, ok, detail) values ('a user listed as app admin is recognised', public.am_i_app_admin() is true, public.am_i_app_admin()::text);
    begin
      perform 1 from public.travel_cost_benchmarks;
      insert into smoke (check_name, ok, detail) values ('cost benchmarks cannot be read directly, even by an admin', false, 'was allowed!');
    exception when others then
      insert into smoke (check_name, ok, detail) values ('cost benchmarks cannot be read directly, even by an admin', sqlstate = '42501', sqlerrm);
    end;

    j := public.travel_destinations_list();
    insert into smoke (check_name, ok, detail) values ('destination list includes the fixture',
      j @> jsonb_build_array(jsonb_build_object('slug', 'smoke-testville', 'country_code', 'ZZ')), jsonb_array_length(j)::text || ' destination(s)');
    j := public.travel_estimate_inputs(dest);
    insert into smoke (check_name, ok, detail) values ('estimate inputs return the fixture destination and its figure',
      j -> 'destination' ->> 'slug' = 'smoke-testville'
        and j -> 'benchmarks' @> jsonb_build_array(jsonb_build_object('id', bm, 'amount_typical_minor', 10000, 'currency_code', 'XTS')),
      jsonb_array_length(j -> 'benchmarks')::text || ' figure(s), data version ' || coalesce(j ->> 'data_version', '?'));
    j := public.travel_rates_latest();
    insert into smoke (check_name, ok, detail) values ('latest rates include the accepted fixture rate',
      j -> 'rates' @> '[{"quote":"XTS","rate":0.5,"source":"smoke_test"}]'::jsonb and (j ->> 'data_version') ~ '^[0-9]+$',
      jsonb_array_length(j -> 'rates')::text || ' rate(s), data version ' || coalesce(j ->> 'data_version', '?'));

    est_id := public.save_travel_estimate(jsonb_build_object('destination_id', dest, 'name', 'Smoke estimate',
      'inputs', jsonb_build_object('adults', 4, 'days', 5), 'result', jsonb_build_object('lines', '[]'::jsonb), 'chosen_style', 'comfort'));
    select count(*) into n from public.travel_estimates where id = est_id;
    insert into smoke (check_name, ok, detail) values ('estimate saved and readable by its owner', n = 1, n::text);

    r := public.create_trip_from_estimate(jsonb_build_object('estimate_id', est_id, 'trip_id', tr2, 'group_id', g,
      'trip', jsonb_build_object('name', 'Smoke estimate trip', 'buffer_pct', 10),
      'lines', jsonb_build_array(
        jsonb_build_object('section', 'activities', 'label', 'Smoke Tower', 'unit_price_minor', 20000, 'people', 4,
                           'benchmark_id', bm, 'rate_id', current_setting('smoke.rate')::bigint),
        jsonb_build_object('section', 'food', 'label', 'Meals (own figure)', 'unit_price_minor', 30000, 'people', 4, 'days', 5))));
    select coalesce(sum(estimated_minor), 0), count(*) into total, n from public.trip_budget_items where trip_id = tr2;
    insert into smoke (check_name, ok, detail) values ('estimate becomes a trip: lines + 10% buffer = budget',
      n = 2 and (r ->> 'lines')::int = 2 and (r ->> 'trip_id')::uuid = tr2 and total = 680000
        and total + round(total * 10 / 100.0) = (r ->> 'budget_minor')::bigint,
      total::text || ' + 10% vs ' || coalesce(r ->> 'budget_minor', 'null'));
    select string_agg(label || '=' || source, ', ' order by label) into labels from public.trip_budget_items where trip_id = tr2;
    insert into smoke (check_name, ok, detail) values ('server labels the lines: stored figure = cost_database, typed figure = user',
      labels = 'Meals (own figure)=user, Smoke Tower=cost_database', labels);
    -- The server writes where the stored figure came from; the typed line has none, and notes stay empty.
    select string_agg(coalesce(provenance, '-'), ' | ' order by label), count(*) filter (where notes is not null)
      into prov, n from public.trip_budget_items where trip_id = tr2;
    insert into smoke (check_name, ok, detail) values ('server writes the provenance of the stored figure only',
      n = 0 and prov = '- | Smoke Test Authority; unverified; as of ' || to_char(current_date, 'Mon YYYY')
                       || '; 100.00 XTS at 0.5 on ' || to_char((now() at time zone 'utc')::date, 'YYYY-MM-DD'), prov);

    forged := public.save_budget_item(jsonb_build_object('trip_id', tr2, 'section', 'misc', 'label', 'Forged',
      'unit_price_minor', 100, 'source', 'cost_database'));
    select source || case when provenance is null then '' else ' (with a provenance!)' end into labels
      from public.trip_budget_items where id = forged;
    insert into smoke (check_name, ok, detail) values ('forged cost_database label is stored as user', labels = 'user', labels);

    begin
      perform public.submit_travel_contribution(jsonb_build_object('trip_id', tr2, 'destination_id', dest, 'travel_month', '2026-12',
        'travel_style', 'comfort', 'travellers', 4, 'days', 5, 'consent_version', 1));
      insert into smoke (check_name, ok, detail) values ('contributions are refused while switched off', false, 'was accepted!');
    exception when others then
      insert into smoke (check_name, ok, detail) values ('contributions are refused while switched off', sqlstate = '42501', sqlerrm);
    end;
    perform set_config('smoke.estimate', est_id::text, true);
  end;

  tok := public.create_invite(g);
  insert into smoke (check_name, ok, detail) values ('invite token created', length(tok) >= 20, length(tok)::text || ' chars');
  perform set_config('smoke.group', g::text, true);
  perform set_config('smoke.token', tok, true);
end $$;

-- ---------- As Mallory (not in the group) ----------
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a5a2","role":"authenticated"}', true);
set local role authenticated;
do $$
declare g uuid := current_setting('smoke.group')::uuid; n int; p record;
begin
  select count(*) into n from public.groups;
  insert into smoke (check_name, ok, detail) values ('outsider sees no groups', n = 0, n::text);
  select count(*) into n from public.expenses;
  insert into smoke (check_name, ok, detail) values ('outsider sees no expenses', n = 0, n::text);
  select count(*) into n from public.trip_budget_items;
  insert into smoke (check_name, ok, detail) values ('outsider sees no trip budgets', n = 0, n::text);
  select count(*) into n from storage.objects where bucket_id = 'receipts';
  insert into smoke (check_name, ok, detail) values ('outsider sees no receipts', n = 0, n::text);
  begin
    perform * from public.group_balances(g);
    insert into smoke (check_name, ok, detail) values ('outsider cannot read balances', false, 'was allowed!');
  exception when others then
    insert into smoke (check_name, ok, detail) values ('outsider cannot read balances', sqlstate = '42501', sqlerrm);
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('receipts', g::text || '/evil.jpg');
    insert into smoke (check_name, ok, detail) values ('outsider cannot upload to group folder', false, 'was allowed!');
  exception when others then
    insert into smoke (check_name, ok, detail) values ('outsider cannot upload to group folder', sqlstate = '42501', sqlerrm);
  end;
  -- Milestone 3: travel cost intelligence
  insert into smoke (check_name, ok, detail) values ('ordinary user is not an app admin', public.am_i_app_admin() is false, public.am_i_app_admin()::text);
  begin
    perform public.admin_coverage();
    insert into smoke (check_name, ok, detail) values ('admin function refuses a non-admin', false, 'was allowed!');
  exception when others then
    insert into smoke (check_name, ok, detail) values ('admin function refuses a non-admin', sqlstate = '42501', sqlerrm);
  end;
  select count(*) into n from public.travel_estimates where id = current_setting('smoke.estimate')::uuid;
  insert into smoke (check_name, ok, detail) values ('outsider cannot see another user''s estimate', n = 0, n::text);
  begin
    perform public.delete_travel_estimate(current_setting('smoke.estimate')::uuid);
    insert into smoke (check_name, ok, detail) values ('outsider cannot delete another user''s estimate', false, 'was allowed!');
  exception when others then
    insert into smoke (check_name, ok, detail) values ('outsider cannot delete another user''s estimate', sqlstate = 'P0002', sqlerrm);
  end;

  select * into p from public.invite_preview(current_setting('smoke.token'));
  insert into smoke (check_name, ok, detail) values ('invite preview shows group + claimable names',
    p.group_name = 'Smoke Test' and p.placeholders @> '[{"display_name":"Bilal"}]', p.group_name || ' ' || p.placeholders::text);
  perform public.accept_invite(current_setting('smoke.token'), (p.placeholders -> 0 ->> 'id')::uuid);
  select count(*) into n from public.expenses;
  insert into smoke (check_name, ok, detail) values ('after claiming via invite, sees the group''s expenses', n = 2, n::text);
end $$;

-- ---------- Signed out ----------
reset role;
set local role anon;
do $$
begin
  begin
    perform 1 from public.groups;
    insert into smoke (check_name, ok, detail) values ('signed-out visitor blocked from tables', false, 'was allowed!');
  exception when others then
    insert into smoke (check_name, ok, detail) values ('signed-out visitor blocked from tables', sqlstate = '42501', sqlerrm);
  end;
  begin
    perform public.create_group('x');
    insert into smoke (check_name, ok, detail) values ('signed-out visitor blocked from functions', false, 'was allowed!');
  exception when others then
    insert into smoke (check_name, ok, detail) values ('signed-out visitor blocked from functions', sqlstate = '42501', sqlerrm);
  end;

  -- Milestone 3: travel cost intelligence
  begin
    perform 1 from public.travel_destinations;
    insert into smoke (check_name, ok, detail) values ('signed-out visitor blocked from travel tables', false, 'was allowed!');
  exception when others then
    insert into smoke (check_name, ok, detail) values ('signed-out visitor blocked from travel tables', sqlstate = '42501', sqlerrm);
  end;
  -- Every function this feature added, one call each. The list is fixed text, never input.
  declare fn text; bad text := ''; n int := 0;
  begin
    foreach fn in array array[
      'public.am_i_app_admin()', 'public.travel_destinations_list()', 'public.travel_estimate_inputs(null::uuid)',
      'public.travel_rates_latest()', 'public.save_travel_estimate(null::jsonb)', 'public.delete_travel_estimate(null::uuid)',
      'public.create_trip_from_estimate(null::jsonb)', 'public.submit_travel_contribution(null::jsonb)',
      'public.delete_travel_contribution(null::uuid)',
      'public.admin_list(null::text, null::jsonb, null::integer)', 'public.admin_export(null::text)',
      'public.admin_save_destination(null::jsonb)', 'public.admin_save_source(null::jsonb)',
      'public.admin_save_benchmark(null::jsonb)', 'public.admin_verify_benchmark(null::uuid, null::text, null::text)',
      'public.admin_retire_benchmark(null::uuid, null::text)', 'public.admin_add_observation(null::jsonb)',
      'public.admin_review_observation(null::bigint, null::text, null::text)', 'public.admin_publish_benchmark(null::jsonb)',
      'public.admin_save_visa_info(null::jsonb)', 'public.admin_verify_visa_info(null::uuid)',
      'public.admin_save_seasonal(null::jsonb)', 'public.admin_import_rows(null::text, null::jsonb)',
      'public.admin_coverage()', 'public.admin_stale()', 'public.admin_release_rate(null::bigint, null::text)',
      'public.admin_void_rate(null::bigint, null::text)', 'public.admin_review_contribution(null::uuid, null::text)', 'public.admin_refresh_rates()']
    loop
      n := n + 1;
      begin
        execute 'select ' || fn;
        bad := bad || fn || ' was allowed! ';
      exception when others then
        if sqlstate <> '42501' then bad := bad || fn || ' gave ' || sqlstate || ' '; end if;
      end;
    end loop;
    insert into smoke (check_name, ok, detail) values ('signed-out visitor refused by every travel function',
      bad = '' and n = 29, case when bad = '' then n::text || ' functions, all refused' else bad end);
  end;
end $$;

reset role;
-- Milestone 3: as the database owner. Nothing that can make a web request may
-- sit in a schema the API exposes.
insert into smoke (check_name, ok, detail)
select 'no http or net function in an API schema', count(*) = 0, coalesce(string_agg(ns.nspname || '.' || pr.proname, ', '), 'none')
from pg_proc pr join pg_namespace ns on ns.oid = pr.pronamespace
where ns.nspname in ('public', 'graphql_public') and (pr.proname like 'http%' or pr.proname like 'net%');

select n, case when ok then 'PASS' else 'FAIL' end as result, check_name, left(detail, 70) as detail from smoke order by n;

rollback;
