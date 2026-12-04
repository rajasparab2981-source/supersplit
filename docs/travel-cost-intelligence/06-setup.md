# Travel Cost Intelligence: setup

Short notes for a developer. Run commands in Git Bash from the project folder. You need Node.js 22 or later.

## The two databases

| Name | Project reference | Used by |
|---|---|---|
| Staging | `zsvahcukfzilsvxdsilv` | `npm run dev`, Netlify previews. Test data only |
| Production | `ajcepfpmasykfrdfhtzq` | The live site. Real data |

**Always name the project in full** in every Supabase command, like `--remote=zsvahcukfzilsvxdsilv`. On this
computer a bare `--remote` means production. Read the `Target:` line before you confirm anything.

## Run the app locally, against staging

```bash
npm install
npm run dev
```

Open http://localhost:5173. The file `.env.development` points local runs at staging, so no real data is touched and
no Netlify build is spent. Sign in with the "throwaway test user" button. Google sign-in works on production only.

If staging is paused (free plan), restore it from the Supabase dashboard first.

## Run the tests

```bash
npx tsc --noEmit
npx vitest run
npx vite build
```

The database tests run every migration in an in-memory Postgres (PGlite). They need no network and touch no hosted
database. Useful single files:

| Test | What it proves |
|---|---|
| `supabase/tests/travel-data.test.ts` | Every data file loads and passes the quality checks |
| `supabase/tests/travel-handoff.test.ts` | An estimate becomes a trip correctly |
| `supabase/tests/travel-rollback.test.ts` | The reverse script works |
| `supabase/tests/release-rehearsal.test.ts` | A backup loads back, and the new migrations apply on the copy |
| `src/travel/sourcesList.test.ts` | The in-app source list matches `sources.csv` |

## Change the database (staging first)

```bash
npx supabase db push --remote=zsvahcukfzilsvxdsilv --dry-run
npx supabase db push --remote=zsvahcukfzilsvxdsilv
npx supabase db query --remote=zsvahcukfzilsvxdsilv --yes -f supabase/tests/staging-smoke.sql
npx supabase db advisors --remote=zsvahcukfzilsvxdsilv
```

The smoke test runs in one transaction that is undone, so nothing is kept. Every line must say `PASS`.
Production is changed only by following `04-release-runbook.md`. Never use `db reset`.

## Rebuild the data files

The data of record is the set of files in `supabase/data/travel/`. Each script writes files only. None connects to a
database. Details and sources are in `supabase/data/travel/README.md`.

| File | How to rebuild |
|---|---|
| `currencies.csv`, `countries.csv` | `node scripts/travel/build-reference-data.mjs` |
| `seasonal.csv` (climate) | `node scripts/travel/build-climate.mjs` |
| `holidays.csv` | `node scripts/travel/build-holidays.mjs`, run from a throwaway folder that has Pyodide. See the README section "Public holidays" |
| `cities.csv`, `destinations.csv`, `sources.csv`, `benchmarks.csv`, `visa.csv` | Edited by hand, from official pages, under the research protocol |
| `src/travel/sourcesList.ts` | `node scripts/travel/build-sources-list.mjs`, after any change to `sources.csv` |

After any change, run `npx vitest run`. A bad row fails the tests.

## Load the data files

```bash
node scripts/travel/build-load-sql.mjs
npx supabase db query --remote=zsvahcukfzilsvxdsilv --yes -f supabase/.temp/travel-load.sql
```

The first command writes `supabase/.temp/travel-load.sql` (git-ignored) and prints the row count per file. The
second loads it in one transaction. If any row is refused, nothing is kept and the rows at fault are listed. Loading
twice is safe. Rows arrive unverified. Exchange rates are not loaded this way: they come from the rates job.

## Add an admin on staging

The account must have signed in once. Put this in `supabase/.temp/add-admin.sql` (git-ignored) with the real
address in place of the placeholder. Never commit an address.

```sql
insert into private.app_admins (user_id, note)
select u.id, 'staging admin'
from auth.users u
where lower(u.email) = lower('<sign-in email>')
on conflict (user_id) do nothing
returning user_id;
```

```bash
npx supabase db query --remote=zsvahcukfzilsvxdsilv --yes -f supabase/.temp/add-admin.sql
rm supabase/.temp/add-admin.sql
```

One row comes back. Profile then shows "Cost data (admin)". To remove an admin, delete that row from
`private.app_admins` with a `where` clause on `user_id`.

A throwaway test user has no email address. For one of those, look up its id in the Supabase dashboard
(Authentication → Users) and use `where u.id = '<user id>'` instead.

## Where the scheduled jobs are

They are created by the migration `supabase/migrations/20261130001700_travel_rates_job.sql`, and they live in the
database's own scheduler (`pg_cron`). There is no code for them outside the database.

| Job name | When (UTC) | What it does |
|---|---|---|
| `splitpro-travel-rates` | 00:20, 06:20, 12:20, 18:20 | Runs `private.travel_refresh_rates()`: fetches exchange rates from Frankfurter. Skips when today's rates are stored |
| `splitpro-cron-log-trim` | 03:40 | Deletes scheduler run records older than 7 days |

See them, and their last runs:

```bash
npx supabase db query --remote=zsvahcukfzilsvxdsilv --read-only "select jobname, schedule, active from cron.job order by jobname"
npx supabase db query --remote=zsvahcukfzilsvxdsilv --read-only "select j.jobname, d.status, d.end_time from cron.job_run_details d join cron.job j using (jobid) order by d.end_time desc limit 10"
```

In the app, an admin sees the result of each run under Cost data → History, and can fetch at once with
Cost data → Rates → "Refresh now". The first rate of each currency is held until an admin releases it.

To remove both jobs, see `supabase/rollback/travel_rollback.sql`.
