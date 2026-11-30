# SplitPro: existing architecture (audit for Travel Cost Intelligence)

Audit date: 29 November 2026. Branch: `feature/travel-cost-intelligence` (identical to `main` at `00d1ad9` when audited).
Method: four independent read-only readers covered the database, the data layer and existing planner, the app shell and
design system, and build / security / sign-in. Every statement below was taken from a file in this repository.

## 1. What SplitPro is today

| Area | What exists |
|---|---|
| App type | A web app (installable PWA). **There is no native Android project.** |
| Frontend | Vite 8, React 18, TypeScript 7. Screens are `.jsx` (not type-checked), logic is strict `.ts`. |
| Backend | Supabase only: Postgres with row-level security, Auth, Storage, Realtime. No custom server. |
| Server-side code | Postgres functions and triggers only. No Edge Functions, no cron jobs, no Netlify functions, no GitHub Actions. |
| Hosting | Netlify builds from GitHub `main`. Build = `npm ci && npm test && npm run build` on Node 22. Tests gate every deploy. |
| Runtime dependencies | Exactly three: `@supabase/supabase-js`, `react`, `react-dom`. Charts, CSV, icons are hand-written. |
| Database projects | Production `ajcepfpmasykfrdfhtzq` (Mumbai, real data). Staging `zsvahcukfzilsvxdsilv` (Mumbai, test data) for previews and local dev. Supabase free plan. |
| Currency | INR only in the client. `fmtINR` is the only formatter. |

## 2. Database

- 11 ordered migrations in `supabase/migrations/`. API tables and callable functions live in schema `public`; helpers,
  guards and trigger functions live in schema `private`, which the Data API does not expose.
- **Access model.** Row-level security is on for every table. Signed-in users may only `SELECT` rows of groups they
  belong to. `anon` gets nothing. **All writes go through `SECURITY DEFINER` functions** with `set search_path = ''`
  that validate input. The only direct writes are a user's own `profiles` row and receipt files in Storage.
- **Error codes.** `42501` not allowed, `22023` invalid input, `P0002` not found, `40001` version conflict,
  `P0003` Premium required.
- **Money.** Integer minor units in `bigint` columns named `*_minor`, capped at 100,000,000,000. Never floats.
- **Currency columns.** `char(3)` default `'INR'` on `profiles.default_currency`, `groups.currency`,
  `expenses.currency`, `settlements.currency`. **`trips` and `trip_budget_items` have no currency column.**
  There is no exchange-rate table or conversion code anywhere.
- **Premium.** `public.entitlements` (30-day trial, `premium_until`), `private.is_premium()`,
  `private.require_premium()`, `public.my_plan()`. Enforced inside the write functions.
- **Admin.** There is **no application administrator** concept. `admin` exists only as a per-group member role
  (`owner` / `admin` / `member`). Operator work is done as the database owner through the Supabase CLI.
- **Extensions.** Only `pgcrypto` is used. No `pg_cron`, `pg_net` or `http`.
- **Reference data.** The only seeded lookup data is the 14 built-in expense categories.
- **Row cap.** `api.max_rows = 1000` in `supabase/config.jsonc`; an unfiltered select of a larger table is silently cut.

### Conventions a new migration must follow

1. File name `YYYYMMDD00NNNN_name.sql`, sorting after `20261126001100_trip_planner.sql`.
2. New value lists are `text` + `CHECK (... in (...))`, not Postgres enums.
3. Every text column has a length check; functions clean input with `private.clean_text`.
4. For each table: `enable row level security`, `revoke all ... from anon, authenticated`,
   `grant select ... to authenticated`, one `select` policy. `auth.uid()` in a policy is written `(select auth.uid())`.
5. Every function ends with `revoke all ... from public, anon` and `grant execute ... to authenticated`.
6. Index every foreign key. `updated_at` uses the existing `private.touch_updated_at()` trigger.
7. Anything that does not exist in the test database (realtime publication, extensions) is wrapped in an existence check.
8. Each migration ships with tests in `supabase/tests/` and a section in `supabase/tests/staging-smoke.sql`.
9. Release order: staging first (`db push --dry-run`, `db push`, smoke test, advisors), then production with the
   owner's approval. The Supabase CLI on this machine is linked to **production**.

### Test harness

`supabase/tests/harness.ts` replays every migration into an in-memory Postgres (PGlite, `pgcrypto` only) behind
hand-written stand-ins for `auth`, `storage` and the three Supabase roles. It has no `auth.jwt()`, no realtime
publication and cannot emulate `pg_cron` or `pg_net`. At least five test databases are built per run, inside the
Netlify build, so a large data seed inside a migration slows every build.

## 3. The Smart Trip Planner that already exists

Migration `20261126001100_trip_planner.sql`, `src/lib/tripPlan.ts`, `PlannerView`, `PlanTripSheet`, `BudgetItemSheet`.

- **Trip details** on `trips`: `destination` and `start_location` (free text), `start_date`, `end_date`, `adults`,
  `children`, `travel_type`, `travel_style` (`budget` / `standard` / `premium` / `luxury`), `status`
  (`planning` / `active` / `completed`), `budget_minor`, `buffer_pct` (default 10), `alert_thresholds`, `prefs`.
- **Planned budget lines** in `trip_budget_items`: one of seven sections (`transport`, `stay`, `food`, `activities`,
  `shopping`, `essentials`, `misc`), `unit_price_minor × quantity × people × days`, with `source`
  (`user` / `personal_history` / `group_history`) and `status` (`accepted` / `suggested`).
  The server recomputes `estimated_minor = round(unit × quantity × people × days)`.
- **Actual spending** is the trip's real expenses. Planned and actual are already separate tables.
- **Comparison** (`planSummary`, `dayPlan`, `peoplePlan`): planned vs actual per section, per day and per person,
  budget alerts at 50 / 75 / 90 / 100 %, and a buffer percentage on top of the plan.
- **Gating.** Reading a plan needs group membership. Changing a plan needs Premium (the trial counts).
- The planner is a **manual** budget tool. Its own header says nothing in it is estimated or invented.

### Brief requirement vs what already exists

| Requirement | Status today |
|---|---|
| Origin, destination | Partly: free text, not linked to any destination table |
| Dates or duration | Partly: two dates; no duration-only trips; no "nights" |
| Adults and children | Covered as counts; no child-specific pricing |
| Travel style | Partly: stored and shown, changes no numbers; no `comfort` value |
| Rooms × nights | Partly: expressible by hand, no rooms or nights fields |
| Food per person per day | Covered by the line formula, manual entry only |
| Local transport, activities, misc | Covered as sections; local and intercity transport share one section |
| Visa | Missing (nearest home: `essentials`) |
| Contingency % | Covered by `trips.buffer_pct` |
| Three-scenario comparison | Missing |
| Per-person total | Covered. Per-day average: missing |
| Editable amounts with live totals | Partly: per saved line only, no draft state |
| Planned saved separately from actual | Covered |
| Planned vs actual | Covered |
| Cost database, estimation engine, confidence, sources, exchange rates, admin, contributions | Missing entirely |

## 4. Client data layer (`src/db/db.ts`)

- One Supabase client, an in-memory snapshot, and a **full reload** (nine queries) on sign-in, after every write, on
  every realtime event, every 30 seconds while visible, and on tab focus.
- No lazy loading, no code splitting, no data cache. The service worker caches only the app shell.
- Reference data must **not** be added to that reload path; it needs its own on-demand module with a cache.
- Loading of optional tables is tolerant of errors, so the app still works before a migration has been applied.

## 5. App shell and design system

- **No router.** `src/App.jsx` (571 lines) holds one `view` object (`home`, `groups`, `trips`, `analytics`, `profile`,
  `premium`, `settlements`, `group`, `trip`, `planner`) and derives the header and active tab from it. An unhandled
  view name falls into the trip branch and breaks the Back button, so both must be extended with any new view.
- No Redux, Context or other state library. Data reaches screens as props; a few screens call `DB` directly.
- No browser-history integration: the phone's Back button does not step inside the app and a reload returns to Home.
- No error boundary and a single JavaScript bundle.
- **Design system:** tokens in `src/styles.css` (light and dark), component classes in `src/redesign.css`
  (`.overview`, `.gcard`, `.list-card`, `.pill`, `.seg`, `.cmp`, `.trip-bar`, `.skel`, `.note-card`, …), desktop
  sidebar at 900px and wider.
- **Entry points for trip planning today:** Home quick action "Plan a trip", the Trips hero button, the Home
  "Trip Planner" service tile.
- **View tests:** `src/views/shell.test.ts` renders screens to a string with a mocked `DB`. Several strings are pinned
  by tests (for example Home must not contain "Budgets" or "Reports").

## 6. Build, security and privacy

- **Content-Security-Policy** (in `netlify.toml`): `connect-src 'self' https://*.supabase.co wss://*.supabase.co`.
  A browser call to any other host is blocked on Netlify, and the failure does not show in local development.
  `img-src 'self' data: blob:` blocks remote images. `geolocation=()` disables location.
- **Environment variables:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_APP_ENV`. Only publishable keys are
  committed. The fallback is staging, never production.
- **Builds cost credits.** Every push to `main` and every push to an open pull request runs a full build. There is no
  rule that skips builds for documentation-only or data-only commits.
- **Sign-in:** Google and email link on production; an anonymous test user on staging only, with a new user id on
  every sign-in.
- **Backups:** none automatic (free plan). Netlify rollback does not undo database changes, so migrations must be
  additive and work with the app version that is already live.
- **Legal pages:** the privacy policy lists only Supabase, Netlify and Google as providers and promises no tracking.
  The terms say planner estimates are "your own figures, not quotes or predictions from us". Both need updating for
  this feature.

## 7. What is reusable for the new feature

| Need | Reuse |
|---|---|
| Line arithmetic | `estimate()` in `src/lib/tripPlan.ts` and the identical server rule |
| Money helpers | `toPaise`, `toRupees`, `splitEvenly`, `allocateByWeights`, `fmtINR` |
| Dates | `tripLength`, `todayISO`, `fmtDate`, `dayLabel` |
| Planned budget, contingency, planned vs actual | `trip_budget_items`, `trips.buffer_pct`, `planSummary` and the Planner screen |
| Provenance and "suggested" state on lines | `trip_budget_items.source` and `.status` |
| Guards | `private.require_user`, `require_member`, `require_premium`, `clean_text` |
| Global read-only table pattern | `categories` (built-in rows readable by every signed-in user) |
| Per-user table pattern | `entitlements` (a user reads only their own row) |
| Tests | `supabase/tests/harness.ts`, `staging-smoke.sql`, `tripPlan.test.ts`, `shell.test.ts` |
| Legal page pattern | `public/<name>/index.html` for a data-sources and attribution page |

## 8. Collisions and risks found

1. **Travel style.** The brief's Budget / Comfort / Luxury does not match the stored `budget` / `standard` /
   `premium` / `luxury`. Writing `comfort` is rejected by the database.
2. **Line source.** Estimator-created lines need a new `source` value; the current check rejects it.
3. **Sections.** There is no `visa` or `flights` section; categories must map onto the seven existing sections.
4. **Currency.** Plans carry no currency and the client is INR-only; foreign prices must be converted before hand-off.
5. **A trip needs a group.** An estimate can exist without one; turning it into a trip must pick or create a group.
6. **Hand-off is slow and not atomic** with the existing functions (one call and one full reload per line, and a
   failure midway leaves a half-built trip). A single server function is needed.
7. **Premium.** Every plan write requires Premium, so "create trip from estimate" fails for free users unless the
   rule is decided explicitly.
8. **`trips.prefs` is unsafe for estimate data**: the existing edit form replaces it wholesale.
9. **No admin and no scheduler** exist to build the admin panel and the daily rate refresh on.
10. **CSP** blocks third-party calls from the browser.
11. **Wizard state is easy to lose** (tab switch, Premium page, reload, phone Back button).
12. **Legal pages** contradict an app-generated estimate and do not cover third-party sources or contributions.

## 9. Pre-existing issues noticed (not part of this feature)

| Issue | Evidence | Status |
|---|---|---|
| Receipt photos may be blocked on the live site: they load from a Supabase signed URL, but `img-src` does not allow `*.supabase.co` | `src/views/ExpensesTab.jsx:158`, `netlify.toml:43` | Not verified in a browser |
| "Copied" toast after sharing a receipt would render underneath the full-screen receipt | `.receipt-screen` z-index 400 vs `.toast-stack` 100 | Not verified in a browser |
| `README.md` and `DEPLOY.md` still describe the retired version 1 setup in places | `README.md:59-62`, `DEPLOY.md:24` | Documentation only |
| The privacy policy omits the trip-planning fields that already exist | `public/privacy/index.html` section 2 | Documentation only |
| Runbook to-do "Replace the Google client secret" is still unchecked | `supabase/SWITCHOVER.md:19` | Owner action |
