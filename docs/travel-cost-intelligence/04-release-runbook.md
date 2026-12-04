# Travel Cost Intelligence: release runbook

This is the step-by-step release of the trip cost estimator. Follow the steps in order. Do not skip one.

It follows the plan (`03-architecture-and-plan.md`, section 15 "Release runbook" and section 19 "Data files,
verification and release"). Where they differ, section 19 applies, and this file already includes it.

## Who does what

- **Owner**: the person who owns SplitPro. Decides, checks, and says yes or no.
- **Assistant**: the developer or coding assistant at the keyboard. Runs the commands and reports what they show.

## The two databases

| Name | Project reference | What it holds |
|---|---|---|
| Production | `ajcepfpmasykfrdfhtzq` | Real people and real expenses |
| Staging | `zsvahcukfzilsvxdsilv` | Test data only |

## Rules for the whole release

1. **Every command names the project in full**, like `--remote=ajcepfpmasykfrdfhtzq`. Never type a bare `--remote`.
   On this computer a bare `--remote` means production.
2. **Read the `Target:` line** of every dry run before going on. It must name the project you meant.
3. `db reset` and squashing migrations are **forbidden**. No table is dropped at any point.
4. If a step shows something this file does not describe, **stop** and tell the owner. Do not retry and do not improvise.
5. The backup folder holds real personal data. It is never committed, pasted into a chat, or emailed.
6. Run the commands in Git Bash from the project folder `C:\dev\SplitPro`. First run
   `export PATH="/c/Program Files/nodejs:$PATH"`.

## Steps that need the owner's explicit yes

The assistant asks, and waits for a clear yes in the chat, before each of these.

| Step | What the yes allows |
|---|---|
| 1 | Reading all production data into a backup on this computer |
| 4 | Pushing the branch and opening the pull request. This spends **build 1** |
| 5c | Applying the six migrations to production |
| 5d | Loading the data files into production |
| 5e | Running the smoke test on production (it changes nothing, but it writes inside a transaction that is undone) |
| 7 | Merging to `main`. This spends **build 2** and puts the new app live |
| 8 | Making the owner's account an admin on production |
| Rollback | Publishing an earlier deploy, and (separately) running the reverse script |

Steps 2, 6, 9 and 10 are done by the owner in person.

## Build budget

- **Two builds**: one preview (step 4), one production (step 7).
- **One more for each fix** pushed after the pull request is open.
- These cost no build: work on this computer, every database command, and publishing an earlier deploy in Netlify.

---

## Step 0. Ready check

Who: assistant.

```bash
git status
git log --oneline -1
npx tsc --noEmit
npx vitest run
npx vite build
```

Look for: `git status` shows nothing to commit, on branch `feature/travel-cost-intelligence`. The type check prints
nothing. All tests pass. The build ends with "built in".

## Step 1. Back up production, and prove the backup loads

Who: assistant runs it. **Owner's yes needed.** The two queries only read. Nothing in production changes.

This computer has no `pg_dump`, so the backup is a plain export of every table, checked by a checksum.

### 1a. Try the export on staging first

These commands were tested on the in-memory test database, not yet on a hosted project. So try them on staging once.

```bash
mkdir -p backups/trial-staging
npx supabase db query --remote=zsvahcukfzilsvxdsilv --read-only -f scripts/release/backup-list.sql > backups/trial-staging/tables.out
node scripts/release/backup.mjs build backups/trial-staging
npx supabase db query --remote=zsvahcukfzilsvxdsilv --read-only -f backups/trial-staging/export.sql > backups/trial-staging/export.out
node scripts/release/backup.mjs unpack backups/trial-staging
```

Look for: the last command prints "Checksum correct" and a list of tables with row counts. If any command fails here,
stop. The backup method must work on staging before production is touched.

### 1b. Export production

Use today's date in the folder name, for example `backups/release-2026-12-05`.

```bash
mkdir -p backups/release-<date>
npx supabase db query --remote=ajcepfpmasykfrdfhtzq --read-only -f scripts/release/backup-list.sql > backups/release-<date>/tables.out
node scripts/release/backup.mjs build backups/release-<date>
npx supabase db query --remote=ajcepfpmasykfrdfhtzq --read-only -f backups/release-<date>/export.sql > backups/release-<date>/export.out
node scripts/release/backup.mjs unpack backups/release-<date>
```

Look for:

- After `build`: the table list. It must include `public.groups`, `public.group_members`, `public.trips`,
  `public.expenses`, `public.settlements`, `public.trip_budget_items`, `public.profiles`, `auth.users`, and any old
  `legacy_` tables that still exist.
- After `unpack`: "Checksum correct", then the row count of every table, then "Wrote ...backup.json".
- The owner compares two or three counts with the live app, for example the number of groups and of expenses.

Not in this backup: receipt photos (they are files, not rows) and sign-in sessions. This release changes neither.

### 1c. Prove the backup loads, and rehearse the migrations on the copy

This runs in the in-memory test database on this computer. **Never load the backup into staging.**

```bash
npx vitest run supabase/tests/release-rehearsal.test.ts
```

Look for:

- A line "release rehearsal on the real backup (release-<date>)" and **5 tests passed, 0 skipped**. If one test is
  skipped, the real backup was not found: check the folder name.
- The printed row counts are the same as in step 1b.

What this one command proves:

1. The backup loads back complete, table by table, with the same rows.
2. Migrations `20261130001200` to `20261130001700` apply on top of that copy, in order.
3. No row that existed before is changed. The only difference is one new empty column on planned budget lines.
4. The travel data files load on top of the copy.
5. The reverse script runs on the copy.

If it fails with "the backup and the migrations disagree about its columns", production is not what the migrations
say. Stop and tell the owner.

## Step 2. Second copy of the backup, off this computer

Who: **owner**, in person.

1. Copy the whole folder `backups/release-<date>` to a place only the owner controls: an external drive, or the
   owner's own private cloud drive.
2. Check that `backup.json` in the copy has the same size as the original.

Do not put it in the Git repository, in a shared folder, in a chat or in an email. It holds friends' names and
expenses.

No production change happens before steps 1 and 2 are done.

## Step 3. Full test run with the backup in place

Who: assistant.

```bash
npx vitest run
```

Look for: every test passes and none is skipped.

## Step 4. One Netlify preview build (build 1)

Who: owner checks Netlify, assistant pushes. **Owner's yes needed.**

### 4a. Owner: confirm branch deploys are off

In Netlify: site **supersplit** → Site configuration → Build & deploy → Branches and deploy contexts.
"Branch deploys" must say **None**. Deploy Previews stay on. If branch deploys are on, every push costs a build.

### 4b. Assistant: check staging is awake and up to date

```bash
npx supabase db push --remote=zsvahcukfzilsvxdsilv --dry-run
```

Look for: the `Target:` line names `zsvahcukfzilsvxdsilv`, and no migration is waiting. If staging is paused, the
owner restores it from the Supabase dashboard first. The preview talks to staging.

### 4c. Assistant: push and open the pull request

```bash
git push -u origin feature/travel-cost-intelligence
gh pr create --base main --head feature/travel-cost-intelligence --title "Travel cost intelligence" --body "Trip cost estimator, admin area and data. See docs/travel-cost-intelligence/04-release-runbook.md."
```

Look for: Netlify starts one "Deploy Preview" and it finishes green. The build runs the tests first.

### 4d. Owner and assistant: check the preview

Open the preview link from the pull request. It uses test data.

- Sign in with the test user button.
- Home → "Plan a trip": go through all five steps for one Indian and one foreign destination.
- Create a trip from an estimate. The Planner total must equal the estimate.
- Profile → "Data sources and licences" opens and lists the sources.
- Profile → Privacy Policy and Terms of Use show "Effective date: 4 December 2026".
- Old features still work: open a group, add an expense, settle up.
- Phone size and desktop size, light and dark theme.
- Assistant: the security headers are present and nothing is blocked.

```bash
curl -sI <preview link> | grep -i -E "content-security-policy|x-frame-options"
```

Look for: both headers printed. In the browser console there is no "Content Security Policy" error.

Each fix pushed after this point costs one more build. Collect fixes and push them together.

## Step 5. Production database

Who: assistant runs, owner watches. **Owner's yes needed before 5c, 5d and 5e.**

At this point the live app is still the old app. The new database objects are additive, so the old app keeps
working.

### 5a. Check the scheduler can be installed (read-only)

```bash
npx supabase db query --remote=ajcepfpmasykfrdfhtzq --read-only "select name from pg_available_extensions where name in ('pg_cron', 'http') order by name"
```

Look for: two rows, `http` and `pg_cron`. If one is missing, stop and tell the owner: the migrations would still
apply, but exchange rates would not refresh by themselves.

### 5b. Dry run

```bash
npx supabase db push --remote=ajcepfpmasykfrdfhtzq --dry-run
```

Look for:

- The `Target:` line names `ajcepfpmasykfrdfhtzq`.
- Exactly six migrations are listed: `20261130001200`, `20261130001300`, `20261130001400`, `20261130001500`,
  `20261130001600`, `20261130001700`. Nothing else.

Read the list to the owner and ask for the yes.

### 5c. Apply

```bash
npx supabase db push --remote=ajcepfpmasykfrdfhtzq
```

The tool shows the `Target:` line again and asks to confirm. If it refuses to ask because no person is typing, add
`--yes` to the same command. Do that only after the owner's yes and after reading the dry run.

Look for: six migrations applied, no error. Then check nothing is left and the two jobs exist:

```bash
npx supabase db push --remote=ajcepfpmasykfrdfhtzq --dry-run
npx supabase db query --remote=ajcepfpmasykfrdfhtzq --read-only "select jobname, schedule, active from cron.job order by jobname"
```

Look for: no migration waiting. Two jobs, both active: `splitpro-cron-log-trim` and `splitpro-travel-rates`.

If a migration stops with an error: stop. Do not run it again. Run the dry run to see which files are still waiting,
and report to the owner.

### 5d. Load the data files

```bash
node scripts/travel/build-load-sql.mjs
npx supabase db query --remote=ajcepfpmasykfrdfhtzq --yes -f supabase/.temp/travel-load.sql
```

Look for, after the first command (it only writes a file):

| File | Rows |
|---|---|
| currencies | 153 |
| countries | 249 |
| cities | 30 |
| destinations | 30 |
| sources | 41 |
| benchmarks | 55 |
| visa | 22 |
| seasonal | 324 |
| holidays | 501 |

Look for, after the second command: one line per file with `ok` true, and `processed` equal to the rows above. Note
any number under `flagged`: those rows wait for review in the admin area. If the load is refused, it prints the rows
at fault and **nothing at all is kept**. Fix the file, do not edit the database.

Every row arrives **unverified**. That is intended. See step 10.

### 5e. Smoke test

```bash
npx supabase db query --remote=ajcepfpmasykfrdfhtzq --yes -f supabase/tests/staging-smoke.sql
```

Look for: every line says `PASS`. The whole test runs in one transaction that is undone at the end, so nothing is
kept. Its test people and its test place ("Smoke Testville") never become visible.

### 5f. Advisors

```bash
npx supabase db advisors --remote=ajcepfpmasykfrdfhtzq
```

Look for: no errors and no warnings. Notices that say "row-level security enabled, no policy" on the travel tables
are expected: those tables are reached only through functions.

## Step 6. Check the live app still works

Who: **owner**, with the assistant.

The live app is still the old one. It now runs on the changed database.

1. Open https://supersplit.netlify.app and sign in.
2. Open a group. Balances are the same as before.
3. Open a trip in the Planner. Edit one planned line, save, and change it back. This uses the one function the
   release changed.
4. Assistant: compare row counts with the backup.

```bash
npx supabase db query --remote=ajcepfpmasykfrdfhtzq --read-only "select (select count(*) from public.groups) as groups, (select count(*) from public.expenses) as expenses, (select count(*) from public.trip_budget_items) as budget_lines"
```

Look for: the same numbers as in step 1b, apart from anything people added since.

If something is wrong here, go to "Rollback", part A.

## Step 7. Merge to `main`: the production build (build 2)

Who: owner says yes, then the owner or the assistant merges. **Owner's yes needed.**

Before merging, write down the deploy that is live now: Netlify → Deploys → the one marked "Published". Today that
is the build of `main@00d1ad9`. It is the one to go back to.

```bash
gh pr merge --merge feature/travel-cost-intelligence
```

Look for: Netlify builds `main` with the production context and publishes it. Then, on the live site:

- Home → "Plan a trip" opens the estimator.
- Profile → "Data sources and licences" opens.
- Privacy Policy and Terms of Use show 4 December 2026.
- Old features work.
- Visa lines say "Needs confirmation" and other figures say "Unverified". That is correct until step 10.

If the new app is broken, go to "Rollback", part B.

## Step 8. Make the owner's account an admin

Who: assistant runs one statement. **Owner's yes needed.** The owner must have signed in to the live app at least
once, so the account exists.

Put this in the file `supabase/.temp/add-admin.sql`. That folder is git-ignored. Replace the placeholder with the
address the owner signs in with. **Never write the real address in any file that is committed.**

```sql
insert into private.app_admins (user_id, note)
select u.id, 'owner'
from auth.users u
where lower(u.email) = lower('<owner sign-in email>')
on conflict (user_id) do nothing
returning user_id;
```

```bash
npx supabase db query --remote=ajcepfpmasykfrdfhtzq --yes -f supabase/.temp/add-admin.sql
rm supabase/.temp/add-admin.sql
```

Look for: exactly one row returned. No row means the address is wrong or that account has never signed in (or it is
already an admin). Then the owner opens Profile: a row "Cost data (admin)" is now there.

## Step 9. Exchange rates: release the first rate of each currency

Who: **owner**, as admin, in the app.

The rates job runs four times a day, at 00:20, 06:20, 12:20 and 18:20 UTC (05:50, 11:50, 17:50 and 23:50 India
time). To fetch now: Profile → Cost data → Rates → "Refresh now".

The **first** rate stored for each currency is held back. It is not used until an admin releases it.

1. Open Cost data → Rates. About fifteen currencies are listed as held (every currency the destinations use, and the US dollar).
2. For each one, compare the rate with a source you trust for the same date.
3. If it is right, write a short note and press **Release**. If it is wrong, press Void and tell the assistant.

A rate is never typed in. Until a currency's first rate is released, amounts in that currency are not turned into
rupees.

After that, rates refresh by themselves. A rate that jumps more than 10 % is held for the admin again.

## Step 10. Verify the loaded rows on production, visa rows first

Who: **owner**, as admin, in the app. This is done by a person, on production.

1. Cost data → Visa. There are 22 rows. For each row, open the official page, compare every fee and the stay, and
   press Verify. If a row is wrong, correct it and then verify it.
2. Malaysia has two rows: no visa up to 31 December 2026, and a paid visa from 1 January 2027. Check both.
3. Then Cost data → Figures: metro fares, attraction tickets, the Bali levy and the official maximums. Compare each
   with its official page and verify it.

Until a visa row is verified, the app shows no visa amount for it, only "Needs confirmation: see the official
source". Other figures show as "Unverified".

**The Premium page row and any announcement wait until this step is done.**

A visa row must be looked at again every 30 days. After 60 days without a check, the app hides its amount again.

---

## Rollback

The preferred path is always the first one that fits. The database objects stay in place: the old app works on the
new database.

### A. Something is wrong before step 7 (the old app is still live)

- A migration failed: stop, run the dry run, report. Do not retry.
- The data load was refused: nothing was kept. Fix the file and load again.
- The old app misbehaves after step 5: tell the owner, then run the reverse script (part C). In this case the old
  app is already live, so part C can run at once.

### B. Something is wrong after step 7 (the new app is live): publish the earlier deploy

Who: **owner**, in Netlify. **Owner's yes needed** if the assistant does it.

1. Netlify → site **supersplit** → Deploys.
2. Pick the deploy written down in step 7 (the last one before the release).
3. Press **Publish deploy**.

The old app is back within seconds. No build is spent. Nothing in the database is undone, and nothing needs to be.
Check whether Netlify has now switched off auto publishing; switch it on again when the fix is ready.

Estimates that people saved stay in the database. Trips made from an estimate stay and work in the old Planner.

### C. The reverse script (only if needed, only after the old app is live)

Normally this is **not** needed. Run it only if the old app has a problem with planned budget lines that part B did
not cure. **Owner's yes needed.**

Do not run it while the new app is live: "Create trip" from an estimate would then be refused.

```bash
npx supabase db query --remote=ajcepfpmasykfrdfhtzq --yes -f supabase/rollback/travel_rollback.sql
```

What it does, in this order, all or nothing:

1. Budget lines made by the estimator are set back to the label `user`. Prices and notes are not touched.
2. The earlier rule on the label and the earlier `save_budget_item` function are restored.
3. Both scheduled jobs are removed, if they exist.

It drops no table and deletes no row. It is safe to run twice. It is tested by
`supabase/tests/travel-rollback.test.ts` and rehearsed on the real backup in step 1c.

Check afterwards:

```bash
npx supabase db query --remote=ajcepfpmasykfrdfhtzq --read-only "select count(*) as estimator_lines from public.trip_budget_items where source = 'cost_database'"
npx supabase db query --remote=ajcepfpmasykfrdfhtzq --read-only "select jobname from cron.job where jobname like 'splitpro-%'"
```

Look for: `0`, and no job listed.

### Never, in any rollback

- `db reset`.
- Squashing, editing or deleting migration files.
- Dropping the new tables.
- Restoring rows from the backup by hand. The release adds things and changes no existing row, so this should never
  be needed. If it ever seems needed, stop and plan it with the owner as its own piece of work.

---

## After the release

- Keep both copies of the backup for at least 30 days.
- Delete `backups/trial-staging`.
- Rows that are due for a re-check are listed in the admin area, on the Overview screen. Visa rows come first, and Malaysia before 31 December 2026.
- From time to time, export the data from the admin area and commit it back to `supabase/data/travel/`, so the files
  stay the record.
