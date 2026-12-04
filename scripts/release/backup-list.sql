-- Release backup, step 1 of 2: which tables exist.
-- Read-only. Lists every table in the app's own schemas (public, private),
-- including any old legacy_ tables, plus the two sign-in tables that app rows
-- point to. The answer is one line of plain letters and digits, so it survives
-- whatever way the command-line tool prints it.
--
--   npx supabase db query --remote=<project ref> --read-only -f scripts/release/backup-list.sql > backups/release-<date>/tables.out
--
-- Then: node scripts/release/backup.mjs build backups/release-<date>
select 'SPLITPRO_TABLES_BEGIN:'
       || encode(convert_to(coalesce(jsonb_agg(jsonb_build_object('schema', schemaname, 'table', tablename)
                                               order by schemaname, tablename), '[]'::jsonb)::text, 'UTF8'), 'hex')
       || ':SPLITPRO_TABLES_END' as tables
from pg_catalog.pg_tables
where schemaname in ('public', 'private')
   or (schemaname = 'auth' and tablename in ('users', 'identities'));
