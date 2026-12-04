# Travel Cost Intelligence: target architecture and implementation plan

Status: **version 2, approved by the owner on 30 November 2026. Phase 1 is in progress.** Section 19 lists the
amendments made after the final check; where it differs from the text above, section 19 applies.
Version 1 was reviewed by five independent reviewers (security, money and units, completeness against the brief, data
honesty, feasibility); 75 findings survived a second check and are resolved in this version.
Reads with `00-brief.md` (requirements), `01-existing-architecture.md` (what exists) and
`02-data-sources-and-licences.md` (what data may be used).

## 1. What is being built

A pre-trip cost estimator inside SplitPro. The user says where from, where to, when, how many people and how they like
to travel. SplitPro shows a Budget, a Comfort and a Luxury estimate, per group, per person and per day, with the
category breakdown, the assumptions, the sources, the dates they were checked and a confidence level. The user can
change any figure and then turn the estimate into a normal SplitPro trip with a planned budget.

It **feeds** the Smart Trip Planner that already exists; it does not replace or duplicate it.

### Where this plan departs from the brief, and why

| Brief | This plan | Reason |
|---|---|---|
| "Existing Android application" | Built in the web app; carries over when the Android version is made | There is no Android project |
| Open-Meteo for climate | NASA POWER, fetched once and stored | Open-Meteo's free service is non-commercial only |
| Nager.Date for holidays | python-holidays (MIT), exported yearly and stored | Nager needs paid sponsorship for commercial use and lacks India and six other countries |
| OpenStreetMap for places | GeoNames, CLDR, OurAirports and Wikidata, stored | Simpler licences; OSM's live services forbid this kind of use |
| Points of interest | Not in the first release | No compliant ranked source; flagship attraction tickets are entered by hand instead |
| Frankfurter at frankfurter.app | Frankfurter v2 at api.frankfurter.dev | The old address covers only 11 of our 16 currencies |
| Cost-of-living datasets for hotels and meals | None exists that is free and legal. Hotels and meals come from the user or from SplitPro's own labelled research | See document 02, section 6 |
| Flights: airports and cabin class | A typed "getting there" figure per person; cabin class is a label only | No compliant free source of fares |
| Benchmark `confidence_score` stored | Calculated when the estimate is made | It depends on today's date |
| City `local_currency` | Country currency plus an optional second currency | Avoids two sources of truth |
| Source `attribution_required` | `attribution_text` (empty means none) | Carries the exact credit wording |
| Seasonal `holiday_indicator` | A table of holiday dates checked against the trip's actual dates | Month-level flags are too coarse |
| Destination `peak_season`, `off_season` | Derived from the monthly season notes | Avoids duplicate fields |
| A "scaled" fallback figure | Not in the first release | A derived number is not a sourced number |

## 2. Principles

1. **No invented numbers.** Every published figure has a source, a basis and a verification status. A gap is shown as a gap.
2. **Deterministic.** The same inputs and data always give the same estimate. No AI calls.
3. **Units never mix.** Every amount carries a unit type; each unit type has exactly one formula.
4. **What is shown is what is saved.** The estimate total and the planned budget it creates agree to the paisa.
5. **Planned and actual stay separate.** The estimate becomes planned budget lines; real expenses remain expenses.
6. **Zero paid services.** Everything runs on what SplitPro already has.
7. **The live app must not break.** Database changes are additive; new code sits in its own folder.
8. **Works when sources are down.** Users only ever read SplitPro's own database.
9. **House rules.** All writes through checked functions, staging first, tests gate deploys, production only with the owner's approval.

## 3. Architecture

```
            build-time scripts (run by the developer, never by users)
            GeoNames / CLDR / OurAirports / NASA POWER / python-holidays
                                   |
                                   v  reviewed data files in the repository
 Frankfurter --every 6 h, server--> +--------------------------------------+
 official pages --admin, by hand--> |  Supabase Postgres (existing project) |
 users (opt-in, switched off) ----> |  reference tables + estimates         |
                                    +-------------------+------------------+
                                                        | read functions only
                                                        v
   Browser:  travel data module (cache)  ->  estimation engine (pure TypeScript)
             Estimator screens  ->  "Create trip"  ->  existing trips + planned budget lines
             Admin screens (admins only)
```

| Brief's logical service | Where it lives |
|---|---|
| DestinationService, CostBenchmarkService | Read functions in Postgres + `src/travel/data.ts` |
| ExchangeRateService | `exchange_rates`, `private.travel_apply_rates()`, scheduled job, `src/travel/engine/fx.ts` |
| SeasonalityService | `travel_seasonal_data`, `travel_public_holidays`, `src/travel/engine/season.ts` |
| TravelEstimateService | `src/travel/engine/estimate.ts` |
| ConfidenceService | `src/travel/engine/confidence.ts` |
| DataValidationService | Database constraints, `private.travel_check_row()`, `src/travel/engine/quality.ts` for import previews |
| DataRefreshService | `private.travel_refresh_rates()`, `travel_refresh_logs`, scripts in `scripts/travel/` |
| UserContributionService | `travel_contributions` and its functions, shipped switched off |
| TripBudgetIntegrationService | `public.create_trip_from_estimate()` |

Each external source sits behind one small adapter that returns a normalised shape, so a source can be swapped without
touching the engine. GeoNames is the geographic source; OpenStreetMap's live services are not called.

## 4. Database design

New objects come from new migrations; no existing table is restructured. Names are prefixed `travel_` except
`currencies` and `exchange_rates`, which later multi-currency work will reuse. Every table has `created_at` and
`updated_at` unless stated. Columns that point at a user (`created_by`, `reviewed_by`, `verified_by`, `actor`) are
set to null when that user is deleted; a user's own estimates and contributions are deleted with them.
Migrations are written to Postgres 17 syntax (the hosted version), although the test engine reports a newer one.

### 4.1 Tables

| Table (brief's name) | Key columns | Notes |
|---|---|---|
| `currencies` | `code` char(3) PK, `name`, `minor_exponent` (0, 2 or 3), `symbol` | All ISO currencies, from CLDR |
| `travel_countries` (Countries) | `code` char(2) PK, `name`, `currency_code` FK, `secondary_currency_code`, `continent`, `visa_information_url`, `visa_link_policy` | All ISO countries, from CLDR, so a destination in a new country needs no developer |
| `travel_cities` (Cities) | `id` uuid, `country_code` FK, `name`, `region`, `latitude`, `longitude`, `timezone`, `geonames_id` unique nullable, `destination_type` | Created by the admin when a destination is added |
| `travel_destinations` (Destinations) | `id` uuid, `slug` unique, `city_id` FK, `name`, `kind` (city / region / island / country), `description`, `gateway_airport_iata`, `popular_months` int[], `tags` text[], `active` | What the user picks. `popular_months` is SplitPro's own note and changes no amount |
| `travel_data_sources` (Data sources) | `id` uuid, `slug` unique, `name`, `source_type` (official / open_statistics / allowance_table / operator_research / community / api), `url`, `licence`, `commercial_use_allowed` bool, `reuse_basis` (open_licence / public_domain / facts_with_citation / written_permission), `attribution_text`, `link_policy` (deep_link / home_page_only / name_only; default name_only), `reliability` 1–5, `licence_checked_at` | A trigger refuses any benchmark, observation, visa row or seasonal row that cites a source with `commercial_use_allowed = false`. Marking a source unusable retires its dependent rows in the same transaction |
| `travel_cost_benchmarks` (Cost benchmarks) | `id` uuid, `destination_id` FK, `category`, `subcategory`, `travel_style` (budget / comfort / luxury / any), `unit_type`, `amount_low_minor` nullable, `amount_typical_minor` nullable, `amount_high_minor` nullable, `currency_code` FK, `occupancy` smallint nullable, `applies_to` (any / adult / child), `season_from`, `season_to` (month-day, both null = all year), `geo_scope` (exact / city_or_region / country), `basis` (observed / from_price / ceiling), `source_id` FK, `source_url`, `verification_status` (unverified / verified / needs_review / retired), `verified_by`, `last_verified_at`, `valid_until`, `observation_count`, `internal_notes` | The published figures. **Never edited in place:** a change inserts a new row and retires the old one. Rules in 4.2 |
| `travel_benchmark_history` | `id` bigint identity, `benchmark_id`, `action`, `old_row` jsonb, `new_row` jsonb, `actor`, `import_batch`, `at` | Written by a trigger. Admin only. Who changed what, and the way back |
| `travel_price_observations` (Price observations) | `id` bigint identity, `destination_id`, `category`, `subcategory`, `travel_style`, `unit_type`, `basis`, `applies_to`, `occupancy`, `original_amount_minor`, optional low and high, `original_currency`, `normalized_inr_minor`, `rate_used`, `rate_date`, `source_id`, `source_url`, `observed_on`, `season_from`, `season_to`, `status` (pending / approved / rejected / flagged), `flags` text[], `benchmark_id` nullable FK, `notes`, `created_by`, `reviewed_by`, `reviewed_at` | Append-only history. Natural key for reloads: destination, category, subcategory, unit, source, observed_on |
| `exchange_rates` (Exchange rates) | `id` bigint identity, `base` ('INR'), `quote`, `rate` numeric > 0 (quote units per 1 INR), `rate_date`, `source`, `status` (accepted / quarantined / voided), `retrieved_at`; unique (`base`, `quote`, `rate_date`, `source`) | History kept; a number is never rewritten, only its status |
| `travel_refresh_logs` (Data refresh logs) | `id` bigint identity, `source_id`, `job`, `started_at`, `completed_at`, `records_processed`, `records_updated`, `records_rejected`, `status`, `error_message`, `actor` | Written by every refresh and import |
| `travel_seasonal_data` (Seasonal data) | `destination_id`, `month` 1–12, `season_type`, `demand_level`, `mean_temp_c`, `rainfall_mm`, `climate_source_id`, `last_verified_at`; PK (`destination_id`, `month`) | Context only. `season_type` and `demand_level` are SplitPro's editorial notes. **No amount ever depends on this table** |
| `travel_public_holidays` | `country_code`, `holiday_date`, `name`, `tentative` bool, `source_id`; PK (`country_code`, `holiday_date`, `name`) | The holiday indicator for the trip's actual dates |
| `travel_visa_info` (Visa information) | `id` uuid, `destination_country` FK, `passport_country` char(2), `entry_mode` (visa_free / free_registration / e_visa / visa_on_arrival / visa_in_advance / unknown), `visa_type`, `fee_minor` nullable, `processing_fee_minor` nullable, `other_mandatory_fee_minor` nullable with a label, `fee_currency` (one currency for all three), `has_unquantified_extra` bool with a label, `stay_days`, `entries`, `validity_note`, `conditional` bool, `conditions_note`, `free_form_note`, `valid_from`, `valid_until`, `source_id` FK, `official_source_url`, `source_owner`, `link_policy`, `verification_status`, `verified_by`, `last_verified_at` | Keyed by **passport**. Date-aware: several rows per country, chosen by arrival date. **NULL fee means "not stated"; 0 means "stated as free"** |
| `travel_freshness_targets` | `category` PK, `recheck_days` | One place for the re-check targets, read by both the engine and the admin's stale list |
| `travel_style_defaults` | `travel_style`, `category`, `subcategory` | The default level each style starts from, taken from the brief's style definitions |
| `travel_estimates` | `id` uuid, `user_id` FK (cascade), `destination_id`, `inputs` jsonb (fixed list of typed fields), `result` jsonb, `chosen_style`, `total_inr_minor`, `data_version`, `trip_id` nullable FK (set null) | A user sees only their own. Each jsonb is at most 64 KB; at most 30 per user; deleting removes the row |
| `travel_contributions` | `id` uuid, `user_id` FK (cascade), `trip_id` FK, `destination_id`, `travel_month`, `travel_style`, `travellers`, `days`, `rooms`, `nights`, category amounts in INR minor, `consent_version`, `status`, `flags` | One per user per trip. Owner and admins only. Switched off at launch |
| `travel_meta` | single row: `data_version`, `contributions_enabled` (default false), `consent_version` | `data_version` is bumped on every publish |
| `private.app_admins` | `user_id` uuid PK FK (cascade), `note` | All privileges revoked from every API role; row-level security on with no policy |

Allowed values:

- **Benchmark categories:** `accommodation`, `food`, `local_transport`, `activities`, `entry_levy`, `insurance`,
  `connectivity`, `misc`. Visa is **not** a benchmark category; visa cost comes only from `travel_visa_info`.
- **Subcategories** (fixed lists): accommodation `hostel_dorm_bed`, `budget_hotel`, `standard_hotel`, `premium_hotel`,
  `luxury_hotel`; food `street_food`, `local_restaurants`, `mid_range`, `premium_dining`; local transport
  `public_transport`, `metro`, `bus`, `taxi`, `ride_hailing`, `rental_vehicle`; activities: one row per named
  attraction or experience.
- **Unit types and the categories that may use them:**

| Unit | Meaning | Allowed for |
|---|---|---|
| `per_room_per_night` | One room, one night | accommodation |
| `per_person_per_night` | One bed, one night | accommodation (dorm beds) |
| `per_person_per_day` | One person, one day | food, local_transport, activities, insurance, connectivity, misc |
| `per_group_per_day` | The whole group, one day | local_transport (taxi, ride-hailing, rental), activities |
| `per_ride` | **One person's** single fare | local_transport (metro, bus, public transport) |
| `per_journey` | **One person's** one-off journey (airport train) | local_transport |
| `per_activity` | One person's ticket | activities |
| `per_group` | The whole group, once | activities, misc |
| `per_person` | One person, once | entry_levy, insurance, connectivity, misc |
| `per_trip` | The whole trip, once | misc |

### 4.2 Rules on benchmarks

- `amount_typical_minor` is required for basis `observed` and `from_price`, and is the **only** value used in totals.
  Low and high are optional and, where both exist for every line of a style, are shown as a "typical range".
- Basis `from_price`: the figure is the operator's lowest posted price; the line is labelled "from".
- Basis `ceiling`: an official maximum (for example a government allowance cap). It fills `amount_high_minor` only,
  is shown beside the line as "official maximum allowance: up to X", and **never enters a total**.
- One unit per (destination, category, subcategory). One live row per (destination, category, subcategory, style,
  unit, applies_to, season range).
- For accommodation, food and local transport the **level is the subcategory** (dorm bed, budget hotel, …); each
  travel style starts from a default level (table `travel_style_defaults`) that the user can change. `travel_style` on
  a row is an optional refinement and is usually `any`: a metro fare or an attraction ticket does not depend on style.
- Admin entry and CSV import take ordinary decimal amounts ("3000.50"); the server converts using the currency's
  `minor_exponent`. Nobody types minor units.
- Every new or replaced benchmark runs the same checks as an observation (4.6). A row that fails is saved as
  `needs_review` unless the admin gives a reason, which is stored.
- Imports always arrive as `unverified`. `verified` is set only by a separate per-row admin action that records who,
  when and the page checked.
- Users are served rows with status `verified` or `unverified` only. A `needs_review` row is reported to the user as
  "under review, no benchmark".

### 4.3 Access rules

This is a **deliberate exception** to the house pattern of table-level read access.

| Data | Read | Write |
|---|---|---|
| Every `travel_` reference table, `currencies`, `exchange_rates` | **No direct table access for any API role.** Users read through three read functions; admins through admin read functions | Admins, through functions |
| Estimates | The owner (row policy) | The owner, through functions |
| Contributions | The owner (row policy); admins through a function that omits the user id | The owner; admins review |
| `private.app_admins` | Nobody through the API | The database owner only |

Why no direct access: the read functions already return what the app needs; direct access would let anyone page
through the whole cost database (on staging, anyone on the internet), would expose internal notes and rate history,
and would make "hide when stale" and "under review" cosmetic.

- Admin means a row in `private.app_admins` and nothing else. No environment, email or anonymous-user condition
  appears anywhere in SQL or in the browser. The check, `private.require_app_admin()`, is the first statement of every
  admin function.
- First admin: one SQL statement by the database owner per project. On staging, where test users are throwaway, the
  routine is: sign in once as the test user, keep that session, run the documented one-line insert for that user id.
  Database-level admin tests use a fixed fake user in the smoke test.

### 4.4 Functions

Read, any signed-in user (each returns one JSON document, so the 1,000-row API cap does not apply):

- `travel_destinations_list()`: active destinations with their coverage per category.
- `travel_estimate_inputs(destination)`: benchmarks (served statuses only, no internal notes), sources (name, licence,
  attribution, link policy), seasons, holidays for 18 months, **all** current and upcoming visa rows for the
  destination's country, freshness targets, style defaults, data version. Cached in the browser for the session.
  (Quantity assumptions are not data: they live in one reviewed file in the engine.)
- `travel_rates_latest()`: the latest accepted rate per currency with its date. **Not cached with the destination
  document**, so rates never freeze.
- `am_i_app_admin()`.

Write, by the owner of the data:

- `save_travel_estimate(p)`, `delete_travel_estimate(id)`.
- `create_trip_from_estimate(p)`, contract below.
- `submit_travel_contribution(p)`, `delete_travel_contribution(id)`: refuse with 42501 while
  `contributions_enabled` is false, and require the server's current consent version.

Admin only: `admin_list(kind, filter, page)`, `admin_save_destination` (creates the city row when needed),
`admin_save_source`, `admin_save_benchmark`, `admin_verify_benchmark`, `admin_retire_benchmark`,
`admin_add_observation`, `admin_review_observation`, `admin_publish_benchmark` (from approved observations),
`admin_save_visa_info`, `admin_verify_visa_info`, `admin_save_seasonal`, `admin_import_rows(kind, rows)`,
`admin_export(kind)`, `admin_coverage()`, `admin_stale()`, `admin_refresh_rates()`, `admin_release_rate`,
`admin_void_rate`, `admin_review_contribution`.

- `kind` is one of a fixed list (destinations, sources, benchmarks, observations, visa, seasonal, holidays), each with
  its own static statement. No SQL is built from input. Row caps per kind. Imports are all-or-nothing with a per-row
  error report. Every URL column must be `https://` and at most 500 characters. Exports go through the app's existing
  formula-safe CSV writer.
- `admin_publish_benchmark` sets `observation_count` to the number of distinct sources among the linked approved
  observations; it is never typed. One observation publishes with low = typical = high.

Internal, not callable by any API role: `private.travel_apply_rates(payload, source)` (the only code that writes
rates), `private.travel_refresh_rates()` (fetches, then calls it), `private.travel_check_row(row)`,
`private.travel_load(kind, rows)` (the loader behind imports, also used by the database owner to load the reviewed
data files).

#### Contract of `create_trip_from_estimate`

1. Signed in; the estimate is loaded with `user_id = auth.uid()` and returns "not found" for both missing and not-yours.
2. Membership of the chosen group, or a new group is created in the same transaction, optionally with named
   placeholder members (existing add-member rules).
3. Premium is checked inside the function, whichever way the owner decides (section 18).
4. **Safe to retry:** the trip id, optional group id and line ids are supplied by the browser. If the trip already
   exists, or the estimate already has a trip, that trip is returned and nothing is written.
5. At most 60 lines. Status is always `accepted`. Labels are cleaned and limited to 80 characters; notes are built by
   the server and limited to 300.
6. **Source is decided by the server.** A line is saved as `cost_database` only if it cites a benchmark id and the
   cited stored rate, and its rupee unit price matches that benchmark converted at that rate within one paisa.
   Everything else is saved as `user`.
7. `budget_minor` is computed by the server as the sum of the saved lines plus `round(sum × buffer % / 100)`, the same
   expression the Planner uses, and only when no required category is missing. The same total is stored on the estimate.
8. The trip is created with status `planning`. Nothing is written to expenses.

### 4.5 Changes to existing objects

| Change | Why | Safety |
|---|---|---|
| Add `'cost_database'` to the allowed values of `trip_budget_items.source` | Honest label for estimator lines | Additive. The currently deployed app tolerates the new value. The constraint is replaced by its exact name with no "if exists", so a wrong name fails loudly and rolls back; the name is confirmed on both hosted databases with a read-only query first |
| Re-create `save_budget_item` | Stop a client from setting or keeping the label on a typed number | A client-sent `cost_database` is stored as `user` on insert. On update the label is kept only when the unit price is unchanged; otherwise it becomes `user`. Coerced, not refused, so the deployed app keeps working |
| Planner label for these lines | Reads "From a SplitPro estimate (indicative)" | Text only |
| No change to `trips.travel_style` | Comfort is stored as the existing `standard` | None |
| No new budget section | Visa, entry levy, insurance and SIM go to `essentials`; getting there and local transport to `transport` | Known limitation: the Planner's Essentials "actual" only counts medical and utilities expenses, so visa spending shows under another section |
| No currency column on plans | Amounts are converted to rupees before hand-off; the original amount, rate and date go into the line's note | None |

Order of safety: **old app on new database works. New app on old database does not.** So the database is released
first, then the app.

### 4.6 Data-quality checks (on every observation and every benchmark)

Negative amount; unknown or unexpected currency (not the country's currency, its secondary currency or USD); unit not
allowed for the category; duplicate (same place, category, subcategory, unit, source and date); more than 50 % away
from the current figure; outside 0.2× to 5× of the current typical; **first figure for a place with nothing to compare
against, outside a wide per-category sanity band**; missing source link; source not allowed for commercial use.
A failing row is flagged for a person. **Nothing questionable is published automatically.**

## 5. Estimation engine

Pure TypeScript in `src/travel/engine/`, no database or React imports, fully unit-tested.

### 5.1 Inputs

| Input | Unit and meaning |
|---|---|
| From | Free text or a listed city |
| Destination | One of SplitPro's destinations |
| Dates | Start and end date, **or** a month and a number of days |
| Adults, children | Counts |
| Passport | Chosen by the user: "Indian passport", "another passport" or "skip". **No silent default.** Plus "travellers on this passport" (all, once chosen) |
| Travel style | Budget / Comfort / Luxury |
| Accommodation | One of the five levels; room sharing (own room / shared / family room / dorm bed); rooms |
| Food | One of the four levels |
| Local transport | One of the six modes |
| Activities | Named attractions from the list, or a typed allowance per person per day |
| Getting there | **Return fare per person**, typed by the user, with a mode (flight / train / bus), or a per-group figure for own vehicle. Cabin class is a label. The same figure applies to all three styles |
| Shopping allowance | Typed, **per person for the whole trip**; applies to all three styles |
| Insurance, SIM, tips | Optional typed allowances, per person; default "not needed" |
| Contingency | Whole percentage, default 10 |

Each style has a default level per category, taken from the brief's own definitions and stored as a visible rule
(Budget: dorm bed or budget hotel, street food and local restaurants, public transport; Comfort: standard hotel, local
and mid-range dining, public transport; Luxury: premium or luxury hotel, premium dining, taxi or private car). The
user can change any of them in step 2.

### 5.2 Quantity assumptions

Some formulas need a quantity that no source supplies. These are **SplitPro assumptions, not sourced data**. They live
in one reviewed file, are listed by value under "Assumptions" on the estimate, and are editable by the user:

- Rooms = `ceil((adults + children) / occupancy)`, where occupancy comes from the chosen benchmark row, or 2 if none.
  When there are children the app asks instead of assuming.
- Rides per person per day (public transport).
- Airport journeys per person (2: arrival and departure).
- Participants per activity (all travellers).

### 5.3 Day policy

- Days = calendar days including arrival and departure. Nights = days − 1. A day trip has no accommodation line.
- **Food and local transport count every calendar day in full.**
- A month-and-days trip uses the 15th of that month as its nominal start wherever a date is needed, and says so. Where
  the answer would differ within the month (a visa rule change), the higher cost is shown and flagged. No dates are
  saved to the trip at hand-off.
- Children are counted as travellers at the adult rate unless a child row exists; then the category produces two
  lines (adults, children), in the estimate and at hand-off.

### 5.4 Choosing the row

For each (category, subcategory) the engine takes **one** row: rank by style match (the style itself before `any`),
then season range containing the trip's start date before all-year, then `applies_to`. Rows that are retired,
`needs_review`, expired (`valid_until`) or of basis `ceiling` are never chosen. No row for the trip's dates means
"no benchmark for these dates", never another season's row. Subcategories within a category are alternatives: the
user's choice in step 2 picks exactly one.

### 5.5 Money rule (one rule, used everywhere)

1. Convert the **unit** price to rupees once:
   `unit_inr_paise = round(amount_minor × 10^(2 − exponent) ÷ rate)`. A rupee benchmark needs no rate.
2. Line total = `unit × quantity × people × days` using the Planner's existing `estimate()` function and whole numbers
   (or two decimals) for quantity.
3. Category = sum of its lines. Subtotal = sum of categories.
4. Contingency = `round(subtotal × percent ÷ 100)`, whole percentages only, on **all** categories, shown with the list
   of what it covers. This is the Planner's own buffer rule, so nothing is counted twice after hand-off.
5. Total = subtotal + contingency. Per person = `round(total ÷ travellers)`. Per person per day =
   `round(total ÷ (travellers × days))`.
6. Breakdown lines are displayed with paise so the lines shown add up to the total shown.

| Unit | Quantity | People | Days |
|---|---|---|---|
| `per_room_per_night` | rooms | 1 | nights |
| `per_person_per_night` | 1 | travellers | nights |
| `per_person_per_day` | 1 | travellers | days |
| `per_group_per_day` | 1 | 1 | days |
| `per_ride` | rides per day | travellers | days |
| `per_journey` | journeys | travellers | 1 |
| `per_activity` | 1 | participants | 1 |
| `per_group`, `per_trip` | 1 | 1 | 1 |
| `per_person` | 1 | travellers | 1 |

The same three numbers are what the hand-off saves, so the Planner recomputes exactly the same line.
Worked check from the brief: 4 travellers, 2 rooms, ₹3,000 per room per night, 6 nights = 2 × 3,000 × 6 = ₹36,000.
Dorm beds: 4 travellers, ₹800 a bed, 6 nights = 4 × 800 × 6 = ₹19,200.

### 5.6 Visa line

- Shown only for international trips, and only after the user has chosen a passport.
- Amount = (fee + processing fee + other mandatory fee) × travellers on that passport, each part shown with its label,
  computed only when the fee is stated. The row is chosen by arrival date. Where several rows are valid on that date,
  the unconditional one is used; routes that depend on a condition (for example holding another country's visa) are
  listed as notes with the official link and never priced.
- If a mandatory component exists but its amount is not published, the line reads "at least".
- The amount counts **only when the row is verified and current**. Otherwise the line reads "Needs confirmation: see
  the official source" with no amount, and is listed under missing information.
- Trip longer than the permitted stay: the line says so and shows the official link instead of a figure.
- "Another passport" or "skip": the official link only. Nothing about eligibility is ever stated.
- Past its end date, or more than 60 days since it was last checked, the number is hidden. This is applied in the
  engine against today's date as well as in the database, because the browser caches the document.

### 5.7 Currency

Rates are read fresh each session. The engine uses the latest accepted rate dated today or earlier. Older than 3 days
(by rate date): labelled stale. Older than 30 days, or missing: "rate unavailable", the line is excluded from the
total with a visible warning and counts as a missing figure. A missing rate never becomes zero.

### 5.8 Missing figures, overrides and partial totals

- Engine amounts are "number or nothing", with a status: benchmark, your figure, missing, rate unavailable, under
  review. An empty field clears an override and is **never read as zero**; a deliberate zero needs "Not needed". The
  estimator has its own formatter that shows a dash for nothing.
- An override replaces the **unit** amount in rupees at the line's unit. Where there is no benchmark the user picks a
  unit allowed for that category or enters a fixed total. Overrides in step 4 apply to the style being edited.
- **Required categories:** getting there (or "no travel cost"), accommodation when there is at least one night, food.
  Optional: local transport, activities, visa, entry levy, insurance, SIM, shopping, other.
- If a required category has no figure, the headline reads "Subtotal: excludes accommodation, food" and per-person and
  per-day figures carry the same label.
- The three-style comparison shows a number only for styles covering the same categories; otherwise that style reads
  "incomplete". A style with gaps is never ranked against a complete one.
- "Create trip" from a partial estimate lists what is not included, asks for confirmation, and does not set a target.

## 6. Confidence

Scored per line, per style, in `confidence.ts`. It rates how well each figure is sourced and how recently it was
checked. **It is not a prediction of what the user will pay**, and the screen says so.

| Factor | Points |
|---|---|
| Source type (official 30, open statistics 22, SplitPro research 15, community 10) | up to 30 |
| Verification (verified 25, unverified 8) | up to 25 |
| Freshness against the category's re-check target (within target 20, up to twice the target 10, older 0) | up to 20 |
| Place match from `geo_scope` (exact 15, same city or region 10, country 5) | up to 15 |
| Independent sources (1 → 3, 2 → 6, 3 or more → 10) | up to 10 |

Caps:

- Unverified → never above **Low**.
- SplitPro research or community data → never above **Medium**.
- Fewer than two independent sources from a non-official source → never above **Medium**.
- A line that depends on a quantity assumption → never above **Medium**.
- A figure used for a different place than it describes is labelled ("Bangkok figure used for Phuket").

Estimate level = average of the scored lines weighted by amount: **High** ≥ 75, **Medium** 50–74, **Low** 25–49,
**Insufficient data** below 25 or when fewer than two lines have a benchmark. User-typed lines and the visa line are
not scored and are reported separately ("5 of 9 lines are your own figures"), so typing a real flight price never
lowers the level.

Re-check targets (stored in `travel_freshness_targets`): exchange rates 3 days; visa 30; attraction tickets 90;
metro and transit fares 180; accommodation and food research 180; entry levies 180; upper-reference rows 90;
climate and holidays 365.

## 7. Keeping data fresh at zero cost

| Data | Mechanism |
|---|---|
| Exchange rates | A job inside the existing Supabase database, using its built-in scheduler and its built-in synchronous HTTP extension, runs every 6 hours, exits at once if today's rates are already stored, otherwise fetches Frankfurter's default feed and stores the result. Admins also have "Refresh now". First release uses Frankfurter only |
| Geography, climate, holidays | Scripts in `scripts/travel/` produce reviewed data files; nothing is fetched while users use the app |
| Visa, fares, tickets, levies | An admin enters or imports them from the official page, with link and date |
| Hotels and meals | The user's own figure, or SplitPro research entered under the protocol in section 9 |

Rules for the rates job:

- The HTTP extension is installed in the `extensions` schema, never in `public`. The fetch function lives in `private`
  and is not callable by any API role. The address is a fixed constant. Timeout 10 seconds (`http.timeout_msec`).
  The response is read as text, the status checked, then parsed.
- **A payload is validated before anything is stored:** base must be INR; rate date not later than tomorrow and not
  older than 7 days; each rate a finite number above zero; unknown currencies ignored. A rate more than 10 % from the
  last accepted one is stored as `quarantined` and logged while the others are accepted. An admin can release or void
  a row; the number itself is never changed.
- The scheduler and extensions are created inside guarded blocks, so the test database, which has neither, skips them.
  Extension statements carry no version clause. The job-run log is trimmed by a second scheduled job.
- Before anything is built on it: one read-only query on staging to confirm the extensions exist, then one manual
  fetch to confirm the database can reach Frankfurter.
- If the scheduler or extension is not available on the project, the fallback is a developer-run script that fetches
  the rates and loads them through the same validation function.

| Call | Timeout | Retry | Limit |
|---|---|---|---|
| Rates job | 10 s | Next scheduled run | Skips when today's rates are stored |
| Admin "Refresh now" | 10 s | None | Refuses within an hour of a successful refresh |
| Browser → read functions | 10 s | One | Session cache; in the travel data module only, not the shared helper |
| Build-time scripts | 15 s | Two, with a pause | A delay between requests |
| Per user | | | 30 saved estimates; 64 KB each |

Free-plan pausing: a paused Supabase project is offline for **every** feature until the owner restores it from the
dashboard. That risk exists today. Production stays awake through real use; staging will pause between phases and
must be restored before work continues. No missed run is replayed, which is why the job runs four times a day.

The browser never calls a third party, so **the Content-Security-Policy does not change**.

## 8. Data files and how data reaches production

The dataset of record is a set of reviewed files in the repository (`supabase/data/travel/*.csv` and `.json`), not rows
typed into staging. The same files are loaded into staging and, at release, into production, by the database owner,
through `private.travel_load` in one transaction. Loads are idempotent (natural keys), so re-running is safe.
After release, admins maintain data through the admin screens, and exports of that data are committed back to the
files from time to time.

- Migrations contain structure and small rule tables only. No price sits in a migration.
- A test loads every data file into the test database and runs the quality checks, so a bad row fails the build.
- Test fixtures use an obviously fictional destination.
- Production is never filled by copying from staging.

## 9. Research protocol (for every figure SplitPro enters itself)

1. A person reads the page as a visitor sees it. No scraping, no hidden page data, no automated collection.
2. Allowed pages: the operator's or authority's own site. Never booking sites, aggregators, Numbeo or its copies,
   blogs, or agents.
3. At most a handful of figures per site. Facts only: no copied text, tables, images or logos.
4. Each figure is stored as an observation with: amount, currency, unit, level, the page address, the date read, who
   read it, the page's own effective date if printed, and a short note of how it was chosen.
5. A typical figure for a level needs at least three observations from different establishments; the published row
   stores their low, middle and high. Fewer than three stays an observation and is not published.
6. Everything enters as unverified. A second look by the admin sets it to verified.
7. Each row gets a re-check date from the targets in section 6. The interface shows "as of <month year>".
8. SplitPro research is labelled "SplitPro research" wherever it appears and is capped at Medium confidence.

## 10. User experience

One new view, `estimate`, in its own folder `src/travel/`, wrapped in an error boundary so a fault in it cannot blank
the app. **The first release keeps the app's single code bundle.** Splitting the bundle is deferred: with the current
service worker and redirect rule, a split would let an out-of-date session cache an error page as a script.

| Step | Screen | Content |
|---|---|---|
| 1 | Plan your trip | From, destination (search over SplitPro's own list), dates or month and days, adults and children |
| 2 | Your preferences | Style, accommodation level and room sharing, food, local transport, activities, getting-there figure, shopping allowance, passport |
| 3 | Your estimate | Group total (or labelled subtotal), per person, per day; category breakdown with ranges where available; the three styles; confidence with its one-line meaning; assumptions with their values; sources and dates checked; missing information; season, climate and holiday notes; visa note; upper-reference figures |
| 4 | Customise | Edit any line; totals update at once; reset a line to the benchmark; clear a figure |
| 5 | Create trip | Choose a group ("N members; estimate is for A adults and C children") or create one and optionally name the other travellers; shows exactly what will be saved and what is not included |

- Entry points: Home "Plan a trip" opens the estimator. Trips offers "Estimate a trip cost" and keeps "Start a blank
  plan" for the existing form.
- An unfinished estimate is kept on the device, **keyed to the signed-in user, cleared on sign-out, and discarded
  after 7 days**. Reopening a draft or a saved estimate re-applies today's hide-when-stale rules.
- `App.jsx` gets explicit `estimate` and `admin` branches in its header and active-tab logic; returning from the
  Premium page goes back to the estimator; after "Create trip" the app waits for a full reload before opening the
  Planner. The two small decisions (active tab for a view, back target for a view) are covered by a table-driven test
  over every view name. Nothing else in `App.jsx` is refactored.
- If the device is offline, the estimator says so plainly instead of failing.
- Admin area: a second view, `admin`, reached from Profile and shown only when `am_i_app_admin()` is true. Sections:
  destinations, benchmarks, observation review queue, sources, visa rows, rates, coverage, stale records, change
  history, refresh logs, import and export. It uses list rows and detail sheets, so it works on a phone.

Fixed wording, pinned by tests:

- "Estimate, not a quote. Prices change; check before you book."
- "Indicative reference rate as of <date>. Card, ATM and cash rates differ."
- "Getting there: your own figure."
- "SplitPro research, as of <month year>."
- "Official maximum allowance for government travellers: up to X. Not a typical price."
- "From <amount>: the lowest posted price; yours may be higher."
- Visa: "For Indian ordinary passport holders travelling as tourists. Government fee only; service or agent charges
  are extra. Rules and fees change without notice. Check the official source before you book or travel. Entry is
  decided at the border."
- Holidays: "Public holiday on these dates: may be busier."
- Confidence: "This rates how well each figure is sourced and how recently it was checked. It is not a prediction of
  what you will pay."
- A foreign amount converted to rupees is not the final cost to an Indian traveller: bank mark-ups and tax collected
  at source apply.

## 11. Integration with trips

| Estimate | Saved as |
|---|---|
| Trip name, destination, origin, dates (if given), adults, children | The trip's existing planning fields |
| Style | `travel_style` (Comfort → `standard`) |
| Contingency % | `buffer_pct`, not a budget line |
| Total | `budget_minor`, computed by the server from the saved lines; not set for a partial estimate |
| Each line | One planned budget line: section, label, unit price in paise, quantity, people, days; source decided by the server; note with the source name, original amount, rate, rate date, "as of" date and "unverified" where that applies, so group members who never saw the estimate still see what the figure rests on |
| Group members | For an existing group: its members. For a new group: the creator plus any travellers named in step 5 |
| Per-person budget | Not stored. The Planner derives it from the lines, the buffer and the traveller count, as it does today |
| Estimate id | Stored on the estimate as a link to the trip |

After that the existing Planner shows planned against actual. Known limitation, stated on step 5: the Planner's
"People" tab splits lines across group members, which can differ from the traveller count.

## 12. User contributions (foundation only, switched off)

The tables and functions ship, but `contributions_enabled` is false, the functions refuse, and no screen exists until
a legal review of the consent wording is recorded. Rules written now for when it is switched on:

- Offered when a trip is completed or its end date has passed; never required; no Premium needed.
- A standalone consent notice saying what is shared and why; the consent version is held by the server.
- One contribution per user per trip, with rooms and nights so units can be respected.
- Never shown individually to anyone but the contributor. Admins review without seeing who contributed.
- It can influence a benchmark only as an approved observation, and only when at least **five different users** have
  contributed for the same destination, category **and style**. The published figure is a middle value or middle
  range, never the lowest and highest individual amounts. Community data is capped at Medium confidence.
- A user can delete theirs at any time; the consent notice says what happens to an aggregate already published.

## 13. Changes outside the feature

| Change | Reason |
|---|---|
| Privacy policy | Estimator inputs including passport nationality, saved estimates, optional contributions; purpose, retention, deletion |
| Terms | App-generated estimates are indicative; rates may be stale; visa information is not advice |
| New "Data sources and licences" screen inside the app (not a separate web page), opened from Profile and from step 3 | Required credits. An in-app screen avoids the existing service-worker fault that stores any visited page as the app shell |
| Premium page | One new row, added only when the feature works |
| `README.md` and the smoke-test header | The Supabase command-line tool is re-linked to **staging** for the life of this work, so a bare command can never hit production |
| Service worker | No change in the first release |

### Licence obligations register

| Obligation | Where it lives | Phase | Check |
|---|---|---|---|
| GeoNames, NASA POWER, GOV.UK, France-Visas, Frankfurter, State Department credits | "Data sources and licences" screen, built from `attribution_text` | 5 | Test: every source with attribution text appears on the screen |
| Unicode CLDR licence, python-holidays MIT notice | `THIRD_PARTY_NOTICES.md` | 2 | File exists and names both |
| Dated copy of the Frankfurter FAQ and licence pages | `docs/travel-cost-intelligence/evidence/` | 2 | File exists |
| Frankfurter: default feed only, never per-provider data | The fixed address in the fetch function | 2 | Smoke check on the address |
| Link policy per source (Singapore ICA and LTA, Delhi Metro) | `link_policy` on the source, inherited by rows | 1 | Test: a `name_only` row renders no link |
| No figure from a source that forbids commercial use | Trigger on the source reference | 1 | Database test |
| Re-check calendar | `travel_freshness_targets` and the admin's stale list | 4 | Test: an overdue row appears in the list |
| Fixed wording in section 10 | View tests | 5 | Tests pin each sentence |

## 14. Environment variables and dependencies

- **New environment variables: none.** No API key exists in this design.
- **New runtime dependencies: none.**
- **Developer-only:** the holiday export needs a Python interpreter outside the repository; its output and the pinned
  library version are committed. A Postgres client (`pg_dump`) on this computer is recommended for the production
  backup; without it the backup is a tested export-and-reload script.
- **Database features to enable (free plan):** the scheduler and the HTTP extension, confirmed on staging first.

## 15. Phases

Each phase ends with tests passing, a short report, and the owner's approval before the next. All database work goes
to staging. Local development talks to staging and costs no Netlify builds.

| Phase | Work | Done when |
|---|---|---|
| **1. Database and data rules** | Re-link the command-line tool to staging. Migrations: tables, rules, admin guard, read functions, admin and loader functions, quality checks, the `save_budget_item` change. Geography script and data files for currencies, countries, the 15 countries' cities and the 30 destinations (no prices). Source registry. Database tests and staging smoke checks | Tests pass locally; applied to staging; smoke test and advisors clean |
| **2. Data integrations** | Rates function, validation and job (after the staging availability check). Climate and holiday scripts and files. Visa rows, entry levies, sample fares and tickets from official pages, all unverified. Upper-reference rows. Third-party notices and evidence copies | Rates refresh on staging; data files load and pass the checks; refresh logs written |
| **3. Estimation engine** | Units, money rule, day policy, row choice, currency, three styles, visa line, overrides, partial totals, confidence, quality helpers | Every test in section 16 passes |
| **4. Admin panel** | Admin view: lists, add and edit, verify, review queue, publish, coverage, stale, history, import and export | An admin adds a destination in a new country, imports, verifies and publishes on staging without a developer; non-admins are refused by the database |
| **5. Trip Planner screens** | Five steps, draft, three-style comparison, sources and confidence, data-sources page, fixed wording | Works on staging at phone and desktop sizes, both themes |
| **6. Integration** | `create_trip_from_estimate`, Planner label, entry points, contribution foundation (off) | An estimate becomes a trip whose Planner total equals the estimate to the paisa; actual expenses stay separate |
| **7. QA and release** | Full tests, manual pass, performance check (payload size and first load), security review, legal pages, setup instructions, known limitations, future improvements, final summary, release runbook | Owner's approval at each release step |

### Release runbook (phase 7)

1. **Backup first.** Export every table found in the live catalogue (including the old `legacy_` tables) into the
   git-ignored `backups/` folder, and prove the backup can be reloaded into a scratch database. No production change
   happens without this.
2. Rehearse all the new migrations against that copy.
3. One Netlify **preview build** of the branch, to exercise the security headers and the service worker on Netlify
   itself with test data. (Local runs do not apply those headers.)
4. Production database: dry run, read the target line, apply, load the data files, run the smoke test and advisors.
   Every command names the project reference in full.
5. Check the live app still works on the new database (it is the old app at this point).
6. Merge to `main`: the **production build**.
7. Add the owner's account as admin with one SQL statement.

Rollback: the preferred path is Netlify's "publish an earlier deploy", leaving the additive database objects in place;
the old app works on the new database. A reverse script for the one changed check and function is written and tested
in advance. `db reset` and migration squashing are forbidden throughout.

Build budget: **two builds** (one preview, one production), plus one for each fix pushed after the preview.

Until the preview, the branch is not opened as a pull request, so no builds are spent. The work is committed locally
after each phase. Pushing the branch to GitHub for safekeeping is done only after confirming in Netlify that branch
deploys are switched off; otherwise every push would cost a build.

## 16. Tests

- **Calculation:** one traveller; several; several rooms; dorm beds; day trip; long trip; month-and-days trip; mixed
  currencies; zero-decimal currencies; a rate that does not divide evenly; contingency; per person; per day; children
  with and without a child row; the brief's 36,000 example.
- **Estimate equals plan:** for mixed-currency estimates the Planner's total equals the estimate's total to the paisa.
- **Data quality:** missing price; stale price; duplicate; wrong unit for a category; unknown currency; outlier; first
  figure outside the sanity band; low-confidence benchmark; source that forbids commercial use; a 100× slip in an import.
- **Product:** each style reads its own rows; a style without data is "no benchmark", never derived; partial styles
  are labelled and not ranked; overrides recalculate; clearing a field never gives zero; trip creation; planned and
  actual stay separate; a `ceiling` row never enters a total.
- **Visa:** no passport chosen means no amount and no entry statement; Malaysia after 1 January 2027 sums all
  components; a row with no stated fee gives no amount; an unverified or stale row gives no amount; trip longer than
  the permitted stay.
- **Integration:** rates fetch fails → last accepted rate with its date; malformed payload rejected whole; wrong but
  well-formed payload quarantined; reference data unavailable → manual entry still works; offline message.
- **Security:** every `admin_` function refuses a non-admin (driven from the catalogue); no API role can read or write
  any reference table directly; a user cannot read another user's estimates or contributions; signed-out users get
  nothing; forging the `cost_database` label fails; an edited line loses the label; a retry of trip creation creates
  no duplicates; a free user is refused where Premium is required; 61 lines are refused; deleting a user removes their
  estimates and contributions; no HTTP function exists in an exposed schema.
- **Existing features:** every current test stays green.

## 17. Risks and known limitations

| Risk or limitation | Handling |
|---|---|
| **Hotels and food have no open data.** At launch those lines are the user's own figures unless SplitPro research exists | Coverage shown honestly per destination; upper references shown as context; research grows through the admin screens |
| The three-style comparison is often incomplete at launch | Shown as "incomplete", never as a misleading smaller number |
| Free-plan pause | Rates carry their date; four runs a day; admin button; a paused production project is a full outage that pre-dates this feature |
| A source changes its terms | Source registry with re-check dates; marking a source unusable retires its rows |
| Visa information goes out of date | Dated rows; number hidden when stale; official link always shown |
| Legal exposure from restating posted prices and from contributions | Facts with citation only; written permissions where sites restrict linking; contributions switched off until reviewed |
| Existing features break | Additive migrations; own folder; single bundle unchanged in structure; existing tests must stay green; database released before app |
| Netlify credits | Two release builds |
| Size of the work | Seven phases with approval between each; see decision 5 |
| Visa spending appears under another Planner section | Stated on the estimate; fixing it needs new expense categories, a separate change |

Pre-existing issues noticed and **not** fixed here unless the owner asks: receipt photos may be blocked by the image
rule in the security policy; the service worker stores any visited page as the app shell; `trips.prefs` accepts
unlimited data; the planned-lines query is cut at 1,000 rows.

## 18. Decisions needed from the owner

1. **Free or Premium.** Recommended: estimating is free for everyone; saving estimates and "Create trip" need Premium,
   as planning does today.
2. **Who is the admin.** Which sign-in account manages the cost data.
3. **Hotels and food at launch.** Recommended: launch with the user typing these figures and the official upper
   reference shown as context; in parallel, do SplitPro research under the protocol for a first handful of
   destinations chosen by the owner.
4. **Automatic exchange rates** using Supabase's built-in scheduler. Recommended: yes.
5. **Shape of the release.** Recommended: all seven phases, released once, with a preview build first (two builds).
   Alternative: release the estimator first with data maintained from files, and the admin screens in a second release.

## 19. Amendments after the final check (30 November 2026)

A last independent check of version 2 ran while Phase 1 began. It confirmed most findings as resolved and raised the
points below. **Where this section differs from the text above, this section applies.** It will be folded into the body
during the Phase 7 documentation pass.

### Row choice and styles

- For accommodation, food and daily local transport, subcategories are alternatives: exactly one is priced. Each style
  has exactly one default level (table `travel_style_defaults`): Budget: budget hotel, local restaurants, public
  transport. Comfort: standard hotel, mid-range dining, public transport. Luxury: premium hotel, premium dining, taxi.
  The brief's "a mix of dining" and "occasional taxis" are not modelled: one level per category, chosen by the user.
- A level changed in step 2 applies to the selected style only; the other two columns keep their defaults.
- **Activities are additive:** every attraction the user selects is its own line.
- An airport transfer (`airport_transfer`, priced per journey) is added on top of the chosen daily transport mode.
- Style match: the row's style must be the chosen style or `any`; a row of another style is never used.
- A trip that crosses a season boundary uses the season of its start date for every night, and says so.
- Rows describe the destination itself. A row whose `geo_scope` is wider is labelled with the place it describes
  ("Thailand-wide figure"). A figure is never borrowed from another destination.

### Figures that are not a single typical price

- **Fare charts:** stored with low and high from the chart and an admin-chosen typical fare for a distance band named
  in the label, with a note of how it was chosen. Without that, the chart stays an observation and is not published.
- **"From" prices:** the figure is the lowest posted price. The line reads "from", and a total that includes one
  carries the note "includes 'from' prices; the real cost may be higher".
- **Upper references (ceilings):** subcategory `upper_reference`, style `any`, and only for a place the official
  table names (`geo_scope = exact`; the database refuses anything else, so a country "Other" row can never be attached
  to a town). The row stores the table's edition and the row's own effective date. It is shown beside the category line
  in every style, in the currency published, never in a total. The one shown is the row whose season contains the
  trip's start date. Wording: "US State Department maximum allowance for its own travellers (<month year> table, row
  effective <date>): up to US$ X per night. Not a typical price." The meals figure is labelled "meals and incidentals,
  per day". These rows are re-read every three months; the label always shows the table month and row date.
- Benchmarks carry `observed_on` (the date the page was read), used for freshness and for the "as of" label.

### Publishing

- A figure from an official source may be saved directly or published from one observation.
- A figure from **SplitPro research** can only be published from at least **three** approved observations from
  different establishments. A **community** figure needs **five** different users. Direct saves and imports refuse
  those two source types.
- Import outcomes: a structural error (unknown currency, unit not allowed, missing source, bad link) rejects the whole
  import with a per-row report. A quality flag imports that row as `needs_review`. Every other row arrives unverified.
- While a replacement row is `needs_review`, the old row stays live.
- State tourism corporation tariff pages are link-only: no figure is recorded from them without written permission
  stored on the source.

### Visa line

- One live row per (country, passport, visa type, valid-from). Where several rows are valid on the arrival date, the
  row marked as the tourist default whose permitted stay covers the trip is used; the others are listed as
  alternatives. Conditional routes are notes only.
- A NULL processing or other fee means "none stated". If a component exists but is unpublished, the row is marked and
  the line reads "at least". A stored fee includes any tax the official page adds (UAE: with its 5 % VAT).
- Charges every visitor pays whatever their passport (the Bali levy) are `entry_levy` benchmarks, not part of a visa row.
- "International" means the destination's country differs from India (the app's home country in this release).
- Wherever this plan says "official link", read: the official source, shown as a link, a home-page link or a name,
  according to its link policy.

### Hand-off

- **Retry:** an existing trip is returned only when it and its group are not deleted, the caller is still a member and
  it is this estimate's trip. If the linked trip or its group was deleted, the link is cleared and a new trip is
  created. A supplied trip id that exists but is not this estimate's trip is refused.
- **Label:** a line is saved as `cost_database` when it cites a benchmark that is served today, not expired, not a
  ceiling and for the estimate's destination (or, for the visa line, a verified and current visa row), and, for a
  non-rupee amount, an accepted exchange rate no more than 30 days old; and its rupee unit price matches within one
  paisa. A rupee figure needs no rate. Otherwise `user`.
- **Provenance:** planned lines gain one server-written, read-only field (`provenance`) holding the source name, the
  figure's status, the "as of" date, the original amount, the rate and its date. The Planner shows it under the line.
  It is cleared the moment the line's price is changed. The user's own notes field is never touched.
- **Whole numbers:** lines produced by the estimator use whole-number quantities, so the browser and the database can
  never round differently.
- Vehicles for per-group-per-day transport = `ceil(travellers / capacity)`, capacity taken from the row or 4 by
  default, listed under Assumptions and editable.

### Inputs and screens

- Room sharing: own room (rooms = travellers), shared (rooms = `ceil(travellers / occupancy)`), family room (1,
  confirmed by the user). A dorm bed is a level, not a sharing option.
- Month-and-days input is a month **and year**, defaulting to its next occurrence. Holidays are then listed for the
  whole month under their own sentence ("Public holidays in <month>: …; may be busier"), never "on these dates".
- Because hotels and food usually have no benchmark at launch, step 2 offers optional own-figure fields for the
  nightly rate and daily food, and an override can be applied to all three styles at once.
- Three-style comparison: the reference set is the required categories plus every optional category present in the
  chosen style. Another style shows a number only if it covers that set.
- The engine has its own day-difference function with tests across month ends, a year end and a leap day.
- Quantity assumptions live in one engine file only (not in the database): 2 public-transport rides per person per
  day, 2 airport journeys per person, all travellers per activity, 4 people per vehicle. Each is shown and editable.
- Saved estimates get a simple list screen in Phase 5. A reopened draft or saved estimate with an older data version is
  recalculated with today's rates and says which lines changed; a line whose benchmark was retired or is under review
  becomes "no benchmark".

### Confidence

- A cap clamps the line's score to the top of its band (Low 49, Medium 74) **before** the weighted average, so an
  estimate can never rank above the best cap among its lines. An estimate whose lines are all unverified is Low.
- "Insufficient data" applies when fewer than two lines are scored.
- The source's `reliability` number is information for admins; the score uses the source type.
- Ceiling rows are never scored.
- Re-check targets: exchange rates 3 days; visa and entry levies 30; food 90; attraction tickets 90; upper references
  90; local transport 180; accommodation 180; insurance, connectivity and other 180; source licence pages 183;
  climate and holidays 365. The admin's stale list also shows any visa row from 14 days before its end date.

### Exchange rates

- The **first** rate stored for a currency is quarantined and released by an admin after a cross-check. No rate is
  ever typed.
- A rate more than 10 % from the last accepted one is quarantined; 30 % when the last accepted rate is over 7 days old.
- `travel_rates_latest()` returns, per currency, the latest accepted rate dated today or earlier, plus the current
  data version so the browser knows when to re-read a destination.
- The scheduled job skips when a successful fetch for today's rate date is stored. Admin "Refresh now" uses a
  5-second timeout, below the 8-second limit on calls made through the app.

### Data files, verification and release

- **Verification happens on production, by a person.** Files load as unverified. A re-load never downgrades an
  unchanged row and never touches a row's verification. A changed file row replaces the live row as unverified.
- Release runbook additions: the backup is reloaded and the migrations rehearsed in the in-memory test database
  (never in staging); a second copy of the backup is stored off this computer before the production step; and a new
  **step 8: the owner verifies the loaded rows on production against the official pages, visa rows first.** Until then
  visa amounts show "Needs confirmation" and other figures show as unverified. The Premium-page row and any
  announcement wait for this.
- Rollback script order: set estimator lines back to `user`, restore the old check and function, unschedule both jobs.
- Exports used to refresh the data files are plain (no spreadsheet guard, no byte-order mark) and are proven by a
  test that exports, reloads and expects no change.

### Contributions

- Only submitting is gated by the switch and the consent version. A user can always delete their own.
- The switch and the consent version are changed only by the database owner.
- A contribution can become an observation only when at least five different users have approved contributions for
  the same destination, category and style; that observation stores no user id. Deleting a contribution recomputes any
  published community figure that used it, and retires it if fewer than five contributors remain.

### Phases

- Phase 1 done when: tests pass locally; applied to staging; smoke test passes; advisors show no errors or warnings
  (the "row-level security enabled, no policy" notices on the function-only tables are expected and listed).
- Phase 3 done when: the calculation, visa, and engine-level product and data-quality tests pass. Trip creation,
  wording, offline and admin tests belong to phases 4 to 6.

### Fixed in passing

- The existing Planner's trip length was wrong for any trip crossing a month end (28 January to 3 February showed 4
  days). Corrected in `src/lib/tripPlan.ts` with tests; it goes live with this feature's release.
