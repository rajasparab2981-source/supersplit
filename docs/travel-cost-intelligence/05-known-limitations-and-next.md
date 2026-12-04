# Travel Cost Intelligence: known limitations and what could come next

Written for the first release, 4 December 2026. Each point below was checked against the code and the data files on
that date.

## Known limitations

### Prices

- **No hotel or meal prices.** No open source of typical tourist prices exists that SplitPro may use. So the
  accommodation and food lines are the figures you type yourself. The data files hold no hotel or meal benchmark at
  all.
- **Official maximums are a reference only.** For 20 of the 30 destinations the app shows the US State Department's
  maximum allowance for its own travellers, for a room and for meals. It is an upper reference. It is not a typical
  price, and it is never added to a total. The ten Indian leisure towns (for example Jaipur, Manali, Kerala) have no
  such row.
- **Getting there is your own figure.** There is no flight or train price data.
- **Metro fares for 4 cities only**: Delhi, Singapore, Dubai and Tokyo. Other places have no local transport
  benchmark.
- **Few attraction tickets.** Eight attractions have a ticket price, and one of them is a "from" price (the lowest
  posted price). One entry levy is stored (Bali).
- **The three-style comparison is often incomplete.** Budget, Comfort and Luxury only show a number when the data
  covers them. With hotels and food missing, most comparisons depend on your own figures.
- **One level per category.** "A mix of dining" or "an occasional taxi" is not modelled. You pick one level.
- **A trip that crosses a season boundary** uses the season of its start date for every night. The app says so.
- **Everything loads as unverified.** Figures show as "Unverified" until the admin has checked them on production.

### Visas

- **Indian ordinary passports only.** All 22 visa rows are for Indian ordinary passport holders travelling as
  tourists. Any other passport gets the official source only, with no fee.
- **Fees are hidden until verified.** A visa amount shows only when an admin has verified the row. After 60 days
  without a new check, or past the row's end date, the amount is hidden again and the app says "Needs confirmation".
- **Turkey and the Maldives have no fee stored**, because the official pages state none.
- **Malaysia changes on 1 January 2027.** Two rows exist, one for each side of that date.
- **Visa information is not advice.** Entry is decided at the border.
- **The visa line is planned under "Essentials".** There is no visa expense category, so what you actually spend on a
  visa is counted under whichever category you pick for that expense.

### Climate, holidays and exchange rates

- **No climate note for Manali, Shimla and Srinagar.** The climate data is an area average on a coarse grid, and for
  these three hill towns it was clearly wrong. It is withheld. For other hill stations and small islands the values
  are smoothed.
- **Holidays whose date depends on moon sighting are tentative.** The table must be rebuilt every year.
- **Exchange rates are indicative reference rates.** Card, ATM and cash rates differ. A rupee figure converted from a
  foreign price is not the final cost: bank charges and tax collected at source apply.
- **The first rate of each currency is held** until an admin releases it. A rate that jumps is held too. If the
  rate service is down, the app uses the last accepted rate and shows its date. A rate older than 30 days is not
  used at all.

### Trips and the Planner

- **The Planner's People tab splits each line across the group's members.** That can differ from the number of
  travellers in the estimate. Step 5 says so.
- **Saved estimates are capped at 30 per user**, and saving needs Premium.
- **An unfinished estimate lives on one device only.** It is removed at sign-out and after 7 days. It does not follow
  you to another device.
- **Offline shows a message only.** The estimator needs a connection. It does not work offline.

### Admin area

- **A visa row cannot be retired from the admin screen.** A figure can be retired; a visa row cannot. The way to end
  a visa row is to set its "valid until" date.
- **History shows which fields changed, not the old and new amounts.**
- **Nothing prevents two default visa rows** for the same country and dates. The database does not check it. The
  admin must keep one default per country and date range.
- **State tourism tariff pages are link-only.** No figure is recorded from them without written permission.

### Contributions

- **Contributions are switched off.** The tables and functions exist, but submitting is refused and there is no
  screen. They stay off until the consent wording has had a legal review.

### App and hosting

- **Single code bundle.** The whole app, including the estimator and the admin area, is one file of about 780 kB
  (about 220 kB compressed). Splitting it is deferred, because the current service worker could store an error page
  as a script after a split.
- **Free-plan pause.** If the Supabase project is paused, the whole app is offline until the owner restores it. This
  was true before this feature.
- **The command-line tool on the development computer is linked to production.** The plan asked for it to be linked
  to staging. Until that is changed, every command must name its project in full.

### Issues that were there before, and are not fixed by this release

- Receipt photos may be blocked by the image rule in the security policy.
- The service worker stores any visited page as the app shell.
- `trips.prefs` accepts unlimited data.
- The planned-lines query is cut at 1,000 rows.

## Open items before or soon after release

- **Evidence copies are missing.** The plan asks for a dated copy of the Frankfurter FAQ and licence pages in
  `docs/travel-cost-intelligence/evidence/`. See the README in that folder.
- **Written permissions.** Singapore ICA and LTA, and Delhi Metro, restrict linking. They are shown by name only. A
  free written permission would allow a link.
- **The release backup export has been tested on the in-memory test database only.** The runbook tries it on staging
  first.

## What could come next

1. **SplitPro research for hotels and food**, for a first handful of destinations chosen by the owner, under the
   research protocol (three observations per figure, labelled "SplitPro research").
2. **More official fares and tickets**: more metro cities, airport transfers, more attractions.
3. **Visa rows for other passports**, and a way to retire a visa row in the admin screen.
4. **A database rule for one default visa row** per country and date range.
5. **Amounts in the admin history**: show the old and the new value.
6. **A visa expense category**, so visa spending shows under its own heading in the Planner.
7. **People tab by traveller count**, so the split matches the estimate.
8. **Split the code bundle**, after the service worker is fixed.
9. **Fix the service worker** so it stores only the app shell, and allow receipt photos in the security policy.
10. **Contributions**, after the legal review of the consent wording. India's data protection rules take full effect
    around May 2027.
11. **A second exchange-rate source** as a cross-check or fallback.
12. **Link the command-line tool to staging**, and update `README.md` to match.
13. **A Premium page row and an announcement**, after the owner has verified the rows on production.

## From the security review (4 December 2026)

An independent review of everything this release adds found nothing serious. Four small points were fixed. These
were left as they are:

- On the hosted database, the web-fetch functions that the exchange-rate job uses cannot be closed to other roles,
  because the platform owns them. They sit in a schema that is not reachable from the app, so this is safe as long as
  that schema is never added to the "Exposed schemas" setting in Supabase.
- A trip created from an estimate takes each line's name and section from the estimate. The "SplitPro cost data"
  label only vouches for the unit price. Renaming or moving the line afterwards removes the label.
- The admin's file export is plain text with no spreadsheet guard, so it loads back unchanged. Open exports from
  other people with care.
- "Refresh now" for exchange rates can be pressed repeatedly while the rate service is failing. Admin only.
- Before contributions are ever switched on, hide the reviewer's id from the contributor.
