# Owner's brief: Split Pro's zero-cost Travel Cost Intelligence system

Saved verbatim from the owner's request of 29 November 2026, as the requirements reference for this feature.
Where the brief and the audit disagree (for example "Android application"), see `03-architecture-and-plan.md`.

## 1. Your role

Act as a senior full-stack engineer, software architect, database architect, data engineer, product designer and QA engineer.

You are working on my existing Android application, **Split Pro**, which helps people split expenses with friends and groups.

Your task is to build a new feature called: **Plan My Trip — Smart Travel Cost Estimator**

The feature must help users estimate the total cost of an entire trip BEFORE they travel or make bookings.
This is not a conventional expense tracker or a post-trip spending dashboard. It is a pre-trip budget planning and cost estimation system.

The most important constraint: **Build this system with zero paid API subscriptions and minimal ongoing operating costs.**
Do not purchase or subscribe to paid APIs. Do not assume that commercial API access is available.
Use free public APIs, legally reusable datasets, official public information and an internally managed destination cost database.

## 2. First: audit the existing codebase

Before making any changes: inspect the entire repository; understand the existing application architecture; identify
frontend framework and Android implementation, backend framework, database and current schema, authentication system,
existing trip functionality, existing group and expense functionality, current design system, existing API integrations,
state management, navigation architecture; identify reusable components and existing services; understand how users
currently create trips and groups; check whether there is already a database structure for destinations, trips, groups
or expenses.

Do not duplicate existing functionality. Do not replace the existing backend or database architecture just because you
prefer another technology. Use the existing architecture wherever possible.

Before implementation: create a separate Git branch named `feature/travel-cost-intelligence`; document the existing
architecture; identify potential breaking changes; create a step-by-step implementation plan; identify missing
environment variables and dependencies. Do not modify unrelated features.

## 3. Product vision

The user should be able to enter: starting city; destination city or region; departure date or travel month; number of
travel days; number of travellers; number of adults and children, if supported; travel style; accommodation preference;
food preference; activities and interests; transportation preference; approximate shopping allowance.

Split Pro should calculate the estimated total cost of the trip. The output must include: 1. Budget travel estimate.
2. Comfort travel estimate. 3. Luxury travel estimate. 4. Estimated total group cost. 5. Estimated cost per person.
6. Estimated daily cost per person. 7. Category-wise cost breakdown. 8. Assumptions used. 9. Data sources. 10. Last
verified dates. 11. Confidence level.

The system should work for domestic and international destinations. Initial target: 20–30 destinations. The
architecture must support expanding to hundreds of destinations later.

## 4. Zero-cost data strategy

This is a strict requirement. Do not introduce any mandatory paid API subscription. Use free data sources wherever possible.

- **A. Currency conversion.** Use Frankfurter (https://www.frankfurter.app/). Fetch exchange rates where supported.
  Cache rates locally. Store original currency. Store converted INR value. Store exchange rate and retrieval timestamp.
  Handle API failures gracefully. Never assume a failed API call means the exchange rate is zero.
- **B. Geographic and destination information.** Use OpenStreetMap and legally reusable geographic datasets. Country and
  city information, destination coordinates, points of interest where permitted, location discovery, region and city
  classification. Respect OpenStreetMap attribution, licensing and usage policies. Do not overload public services.
- **C. Weather and seasonality.** Investigate Open-Meteo. Use it only where permitted by its usage terms. Destination
  climate information, monthly weather patterns, seasonal indicators, rainy season and temperature context. Do not use
  weather information to fabricate prices.
- **D. Public holidays.** Investigate Nager.Date. Use public holiday information to identify potentially busy travel
  periods. Do not automatically claim that a holiday increases prices by a particular percentage without supporting evidence.
- **E. Cost-of-living information.** Investigate free, legally reusable cost-of-living datasets: publicly licensed
  datasets, government statistics, open research datasets, manually verified public information, community-contributed
  data with suitable licensing. Do not assume a dataset is commercially reusable merely because it is publicly
  downloadable. Check licensing before importing. Do not use non-commercial datasets for commercial features unless
  permission is obtained.
- **F. Official sources.** Where possible, use official sources for visa fees, public transportation fares, government
  tourism information, attraction admission prices, national park fees, airport transportation. Do not scrape websites
  without permission. Do not use Google Maps paid endpoints or paid travel APIs as mandatory dependencies.

## 5. Database architecture

Build a structured, scalable destination cost database. Use the existing database technology. If the project already
uses Supabase/PostgreSQL, extend it. Do not create a second unrelated database. Create or adapt these logical entities:

- **A. Countries:** id, country_name, country_code, currency_code, continent, visa_information_url, created_at, updated_at.
- **B. Cities:** id, country_id, city_name, region, latitude, longitude, timezone, local_currency, destination_type, created_at, updated_at.
- **C. Destinations:** id, city_id, destination_name, description, popular_months, peak_season, off_season, destination_tags, active_status.
- **D. Cost benchmarks (the most important table):** id, destination_id, category, subcategory, travel_style, amount_low,
  amount_typical, amount_high, currency_code, unit_type, season, occupancy, source_id, verification_status,
  confidence_score, last_verified_at, created_at, updated_at. Supported unit types must include: per person; per person
  per day; per room per night; per group; per ride; per journey; per activity; per trip. Never mix these units during calculations.
- **E. Data sources:** id, source_name, source_type, source_url, licence_type, commercial_usage_allowed, reliability_rating, attribution_required, last_checked_at.
- **F. Price observations** (store historical observations instead of continuously overwriting the original data): id,
  destination_id, category, subcategory, original_amount, original_currency, normalized_amount, normalized_currency,
  unit_type, source_id, observation_date, applicable_season, verification_status, notes.
- **G. Exchange rates:** id, base_currency, target_currency, exchange_rate, source, retrieved_at.
- **H. Data refresh logs:** id, source_id, refresh_started_at, refresh_completed_at, records_processed, records_updated, records_rejected, status, error_message.
- **I. Seasonal data:** id, destination_id, month, season_type, holiday_indicator, demand_level, source, last_verified_at.
- **J. Visa information:** id, destination_country, passport_country, visa_type, visa_fee, currency, processing_fee,
  validity, official_source_url, last_verified_at. Visa requirements must depend on the traveller's passport nationality,
  not simply their departure city.

Use appropriate foreign keys, indexes, unique constraints, timestamps and migrations.

## 6. Initial destination database

Populate an initial set of approximately 20–30 destinations.

India: Goa, Mumbai, Delhi, Jaipur, Udaipur, Manali, Shimla, Kerala, Bengaluru, Hyderabad, Rishikesh, Varanasi, Srinagar, Pondicherry, Andaman.
International: Bangkok, Phuket, Bali, Dubai, Singapore, Kuala Lumpur, Vietnam, Colombo, Kathmandu, London, Paris, Tokyo, Maldives, Hong Kong, Istanbul.

IMPORTANT: Do not fill every destination with fabricated prices. Only insert price information supported by a source,
licensed dataset or documented manual research. If data is unavailable: leave it unavailable; mark the category
incomplete; display an appropriate fallback; never silently insert random numbers. Build the database so new
destinations can be added without code changes.

## 7. Cost categories

1. **Flights.** Inputs: starting airport, destination airport, travel dates, number of passengers, cabin class. If live
   flight prices are unavailable, allow users to manually enter flight estimates. Do not present historical or generic
   estimates as live flight quotations.
2. **Accommodation.** Inputs: number of nights, number of travellers, room sharing preference, rooms required,
   accommodation type (hostel, budget hotel, standard hotel, premium hotel, luxury hotel). Calculate room costs
   correctly. Example: 4 travellers, 2 rooms, ₹3,000 per room per night, 6 nights = 2 × ₹3,000 × 6 = ₹36,000. Do not
   calculate this as ₹3,000 × 4 × 6.
3. **Food and drinks.** Inputs: number of travellers, number of days, food preference, restaurant preference (street
   food, local restaurants, mid-range dining, premium dining). Use per-person-per-day benchmarks.
4. **Local transportation.** Public transport, metro, bus, taxi, ride-hailing, rental vehicles. Use verified fare data
   where available. Where exact fares are unavailable, provide an indicative benchmark or user-editable allowance.
5. **Activities and experiences.** Sightseeing, museums, adventure activities, tours, nightlife, theme parks, beaches,
   local experiences. Support both per-person and group-level pricing.
6. **Visa and documentation.** Visa fees, processing charges, travel insurance, passport-related costs where
   applicable. Clearly identify whether a visa fee is verified or requires confirmation.
7. **Miscellaneous.** SIM/eSIM, shopping, tips, small purchases, additional expenses.
8. **Contingency.** Allow users to configure a contingency percentage. Default: 10%. Allow the user to change it.
   Clearly show which categories are included in contingency calculations. Avoid double counting.

## 8. Travel style engine

Create three travel scenarios.
- **Budget:** hostels or economical stays; public transport; local food; low-cost attractions; limited discretionary spending.
- **Comfort:** standard hotels; a mix of local restaurants and mid-range dining; public transport and occasional taxis;
  popular activities; moderate discretionary spending.
- **Luxury:** premium hotels; private transportation where relevant; premium dining; high-end activities; higher
  discretionary allowance.

Every scenario must be calculated from actual database values or transparent rules. Do not simply multiply the budget
estimate by arbitrary percentages to generate comfort and luxury scenarios. Use the appropriate category-specific
benchmark. Allow users to customise every category. When the user changes an amount, immediately recalculate: category
total, group total, per-person cost, daily per-person cost, contingency.

## 9. Calculation engine

Build a modular and testable estimation engine. Suggested logic: Flights: flight estimate × number of passengers.
Accommodation: price per room per night × number of rooms × number of nights. Food: daily food benchmark × travellers ×
travel days. Transport: estimated transport cost based on trip duration, travellers and chosen transport mode.
Activities: activity cost × applicable participants. Visa: visa fee × eligible travellers. Insurance: insurance estimate
× travellers. Miscellaneous: user allowance or destination benchmark. Contingency: configured percentage × eligible
estimated categories.

Final output: Total trip estimate = sum of all applicable categories. Per-person estimate = total ÷ number of
travellers. Daily per-person estimate = total ÷ travellers ÷ travel days.

Use a clearly documented policy for whether arrival and departure days count as full food and activity days. Ensure:
currency conversion works; rounding is consistent; missing values are handled; no category is counted twice; per-room
and per-person values remain distinct; group and individual costs are correctly allocated.

## 10. Data quality and accuracy engine

The app must not pretend to provide exact prices when it only has indicative benchmarks. Build a confidence system.
Possible factors: source reliability; number of independent observations; data age; destination match; unit
consistency; verification status; whether the value is a live quote or a general benchmark. Return: high confidence,
medium confidence, low confidence, insufficient data. Define and document the scoring method. Do not assign high
confidence simply because a number exists.

Data freshness targets (targets, not guarantees): exchange rates daily; weather when planning relevant dates; public
holidays periodically; food benchmarks monthly/quarterly; transport fares on official changes or periodic review; visa
information on official changes; hotel benchmarks periodic manual/API refresh; activity prices periodic verification.

Outlier detection: duplicate detection; unexpected currency detection; negative price detection; unusual price changes;
invalid unit detection; stale records; missing data detection. Flag suspicious data for human review. Never
automatically publish a questionable price.

## 11. Admin panel

Build an admin interface integrated into the existing application architecture. The admin should be able to: 1. add
destinations; 2. edit destination details; 3. add cost benchmarks; 4. edit category prices; 5. add source URLs; 6. mark
records verified or unverified; 7. approve or reject price observations; 8. view outdated records; 9. view missing
destination categories; 10. view data refresh logs; 11. review suspicious prices; 12. import destination data using
CSV; 13. export database information; 14. view data coverage by destination.

Create a destination completeness indicator. Example: Bangkok: Flights: manual input supported. Accommodation: verified
benchmark. Food: verified benchmark. Transport: verified benchmark. Activities: partial data. Visa: requires
nationality-specific verification.

Do not expose admin controls to ordinary users. Use the existing authentication and authorisation framework.

## 12. User experience

The Trip Planner should feel like a natural part of Split Pro. Follow the existing design system. Do not redesign the entire app.

- **Screen 1: Plan your trip.** From, destination, departure date, return date or duration, travellers.
- **Screen 2: Your travel preferences.** Budget / Comfort / Luxury, accommodation type, food preference,
  transportation preference, activities, shopping allowance.
- **Screen 3: Your estimated trip budget.** Total group estimate, per-person estimate, daily estimate, category
  breakdown, Budget / Comfort / Luxury comparison, confidence level, data sources and update dates, missing
  information, customise budget option.
- **Screen 4: Customise your estimate.** Allow the user to edit individual category estimates. Show totals updating immediately.
- **Screen 5: Create a group trip.** Provide an option "Create Trip in Split Pro". Transfer: trip name, destination,
  dates, group members, planned budget, category allocations, per-person budget. Create a clean connection to the
  existing group expense system.

IMPORTANT: The estimated budget and actual expenses must remain separate. Do not automatically mark planned costs as
actual expenses. When a user creates the trip: save the planned budget; create category allocations; allow actual
expenses to be recorded separately; later compare planned vs actual spending.

## 13. User contributions and future data improvement

Build the foundation for a user-contributed data system. After a completed trip, users may optionally submit: actual
accommodation spend, food spend, transport spend, activity spend, total daily spend. Requirements: ask for user consent;
store submissions separately; avoid exposing individual spending publicly; aggregate data only where sufficient
observations exist; do not automatically trust a single contribution; detect outliers; allow admin review; preserve
privacy. Do not make this a mandatory part of the initial user flow.

## 14. Backend and API architecture

Create modular services. Suggested logical services: DestinationService, CostBenchmarkService, ExchangeRateService,
SeasonalityService, TravelEstimateService, ConfidenceService, DataValidationService, DataRefreshService,
UserContributionService, TripBudgetIntegrationService. Use adapters for external sources. Every external data source
must be replaceable without rewriting the estimation engine.

Requirements: server-side API calls where appropriate; caching; retry logic; rate limiting; timeouts; error handling;
logging; environment variable management; input validation; authentication; authorisation. Never expose secret keys in
Android application code. Do not create unnecessary paid infrastructure. If a free API is unavailable, continue using
the internal database. The estimator must still work when external APIs are unavailable.

## 15. Testing

Write automated tests. At minimum test:
- **Calculation:** one traveller; multiple travellers; multiple hotel rooms; different trip durations; different
  currencies; contingency calculations; per-person calculations; per-day calculations.
- **Data quality:** missing prices; outdated prices; duplicate records; incorrect units; invalid currency; outlier
  observations; low-confidence benchmarks.
- **Product:** Budget scenario; Comfort scenario; Luxury scenario; category customisation; recalculation; group trip
  creation; planned versus actual expense separation.
- **Integration:** exchange rate API failure; cache fallback; destination with incomplete data; no internet
  connectivity; user manually entering prices.

The app must not crash when external services are unavailable.

## 16. Performance and cost control

Strictly avoid unnecessary operating expenses. Cache external data. Avoid making external API calls on every screen
refresh. Avoid refreshing all destinations unnecessarily. Use scheduled updates only where needed. Use the existing
backend and database. Avoid unnecessary third-party dependencies. Avoid paid AI API calls. Do not use an LLM to generate
unsupported prices. Keep the estimation engine deterministic. The initial product must work with a very small user base
and scale gradually.

## 17. Implementation phases

Do not attempt a massive unreviewed rewrite. Implement in phases.
1. Architecture and database: repository audit, database migrations, destination schema, benchmark schema, source registry, initial seed data, data quality rules.
2. Data integrations: currency conversion, free public data adapters, licensed dataset import pipeline, caching, refresh logs, fallback logic.
3. Estimation engine: category calculations, Budget/Comfort/Luxury scenarios, currency normalisation, confidence scoring, missing data handling.
4. Admin panel: destination management, price management, verification workflow, data coverage, CSV import/export.
5. User-facing Trip Planner: trip details, preferences, cost estimates, customisation, budget comparison.
6. Split Pro integration: convert estimate into group trip, save planned category budgets, preserve existing expense functionality, planned vs actual comparison.
7. QA and release preparation: automated tests, manual testing, performance testing, security review, documentation, final Git commit.

## 18. Strict development rules

1. Do not break existing Split Pro features. 2. Do not rewrite unrelated modules. 3. Do not remove existing
functionality. 4. Do not hardcode API credentials. 5. Do not introduce paid APIs as mandatory dependencies. 6. Do not
scrape websites without permission. 7. Do not use unlicensed datasets. 8. Do not invent destination prices. 9. Do not
display mock data as verified real-world data. 10. Do not label indicative estimates as live quotations. 11. Do not mix
planned and actual expenses. 12. Do not make assumptions about visa eligibility without passport nationality. 13. Do not
claim integrations work until they have been tested. 14. Do not silently ignore failed migrations or tests. 15. Do not
modify production data without an explicit migration and backup strategy.

If a requirement cannot be completed because a data source is unavailable, implement the appropriate interface,
document the limitation and continue with the internal database.

## 19. Final deliverables

1. Architecture overview. 2. Database schema. 3. Migration files. 4. Initial destination dataset. 5. List of data
sources and their licences. 6. Backend services. 7. External data adapters. 8. Cost estimation engine. 9. Confidence
scoring system. 10. Admin panel. 11. User-facing Trip Planner. 12. Split Pro group trip integration. 13. Automated
tests. 14. Setup instructions. 15. Environment variables. 16. API usage and licensing documentation. 17. Known
limitations. 18. Future improvement recommendations.

Also provide a summary showing: what was implemented; what was tested; what is working; what remains incomplete;
whether any paid services are required; expected ongoing operating costs; any risks to existing functionality.

The final goal is to make Split Pro's Trip Planner useful, transparent and reliable without introducing recurring paid
API expenses.

**Start by auditing the existing repository. Do not begin by generating new UI screens or rewriting the application.**
