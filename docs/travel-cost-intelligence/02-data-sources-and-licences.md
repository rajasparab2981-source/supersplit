# Travel Cost Intelligence: data sources and licences

Research date: 29 November 2026. Method: one researcher per topic read the primary pages (terms, licence files,
official documentation) and called the public endpoints; a second, independent reviewer then re-opened the same pages
and tried to disprove each claim. Corrections from that second pass are already applied below.

This is a reading of published terms, **not legal advice**. Terms change; the re-check dates in section 8 matter.

The test applied to every source: free of charge, no paid plan, and usable in a **commercial** app (SplitPro has a
paid tier, which the stricter sources count as commercial).

## 1. Summary

| Need | Decision | Why |
|---|---|---|
| Exchange rates | **Frankfurter v2** (primary), stored once a day | Free, no key, commercial use explicitly allowed, covers all 16 currencies |
| Climate and seasons | **NASA POWER**, fetched once and stored | Free, no key, no non-commercial restriction |
| Public holidays | **python-holidays** (MIT), exported once a year and stored | Covers all 15 countries including India |
| Countries, cities, time zones | **GeoNames** dumps (CC BY 4.0), stored | One attribution, commercial use allowed |
| Currency codes and decimals | **Unicode CLDR** (Unicode License v3), stored | Clean licence for codes and minor units |
| Airports | **OurAirports** (public domain), stored | No obligations |
| Visa fees, metro fares, attraction tickets | **Official pages**, recorded by hand as dated facts with a link | No API exists; facts plus citation is the compliant pattern |
| Hotel and meal amounts | **No open source of typical tourist prices exists, at any travel style.** The user types their own figure, or SplitPro's own documented research is used and labelled as such. Official government allowance ceilings may be shown beside it as an upper reference only | See section 6 |
| Relative price levels between countries | **World Bank ICP** (CC BY 4.0) as background context only. Not used to produce any figure in the first release | Index, not prices |

**Rejected, although named in the brief:** Open-Meteo's free service and the Nager.Date hosted service. Both restrict
free use to non-commercial projects. Details in sections 3 and 4.

**Nothing is called from the user's browser.** Every source is either stored in SplitPro's own database or fetched
server-side, so the estimator keeps working when a source is down.

## 2. Exchange rates

| Source | Commercial use | Verdict | Conditions |
|---|---|---|---|
| **Frankfurter v2** `api.frankfurter.dev/v2` | Yes, including paid products (stated in its FAQ) | **Use (primary)** | Use the default blended feed only. Never show per-provider figures. No key, no quota, no service guarantee. Credit is optional; suggested wording: "Exchange rates: Frankfurter (frankfurter.dev)". |
| ExchangeRate-API open endpoint `open.er-api.com` | Yes, with conditions | Fallback 1 | Must show the link "Rates By Exchange Rate API" wherever its rates are displayed. No redistribution. Can be withdrawn without notice. |
| ECB daily reference file | Yes, cite the ECB | Fallback 2 (cross-check) | 29 currencies against EUR, includes INR. Lacks AED, VND, LKR, NPR, MVR. |
| fawazahmed0 currency-api (CC0) | Yes | Fallback 3 | Upstream origin undisclosed: accept a value only if it is within about 1 to 5 % of the last stored rate. |
| Frankfurter v1 | Yes | Do not use | Deprecated; only 11 of our 16 currencies. |
| FBIL / RBI reference rates | **No** | Do not use | Commercial use needs a paid subscription; database building is prohibited. |
| exchangerate.host | Unclear | Do not use | Now needs a key; 100 requests a month. |
| Central Bank of the UAE table | **No** | Do not copy | Site terms allow personal or non-commercial reuse only. The peg figure as a fact is fine. |

Coverage check on the live service: INR, THB, IDR, AED, SGD, MYR, VND, LKR, NPR, GBP, EUR, JPY, MVR, HKD, TRY and USD
are all returned by Frankfurter v2.

Rules that follow from the research:

- Fetched server-side a few times a day at most; one stored set per rate date, with the rate, the source, the rate
  date and the fetch time.
- History is kept; a stored day is never rewritten.
- Label shown to users: "Indicative reference rate as of <date>. Card, ATM and cash rates differ."
- Never describe a rate as an RBI or FBIL reference rate.
- **Maldives:** the official rate is far from the informal one, and resorts price in US dollars. Store Maldives prices
  in USD and say so.
- A foreign price converted to rupees is not what an Indian traveller finally pays: bank mark-ups and the tax collected
  at source on overseas spending apply. The estimate says this in its assumptions.
- Residual risk: Frankfurter's permission is a web FAQ, not a contract, and one of about 70 INR inputs (FBIL) has
  aggressive terms on derived use. Keep a dated copy of the Frankfurter FAQ and licence pages.

## 3. Climate and seasonality

| Source | Commercial use | Verdict |
|---|---|---|
| **NASA POWER** climatology | Yes (CC BY 4.0; no restriction on use) | **Use.** Fetch once per destination with a build-time script, store the table. |
| Open-Meteo free hosted service | **No**: non-commercial only; apps with subscriptions are named as commercial | **Do not use**, not even for a one-off seeding run |
| Open-Meteo self-hosted | Yes | Not realistic for 30 rows |
| Meteostat | Yes with attribution | Optional later cross-check for mountain towns |
| WorldClim | **No** without permission | Do not use |
| India Meteorological Department supplied data | **No** | Paid; undertaking bars commercial use |
| Wikipedia climate tables | Share-alike | Human sanity check only |

Rules: store **mean temperature and monthly rainfall only** (the "max / min" fields are period extremes, not average
highs and lows). Label values as area averages; hill stations and small islands are smoothed by the coarse grid.
Record the period and version. Required credit: NASA Langley Research Center POWER Project.
Climate is shown as context ("monsoon months"). **It is never used to change a price.**

## 4. Public holidays

| Source | Commercial use | Verdict |
|---|---|---|
| **python-holidays** library (MIT) | Yes | **Use.** Export a per-year table, store it, pin the library version. |
| Nager.Date hosted service | **No**: commercial use needs paid sponsorship. Also lacks India, Thailand, UAE, Malaysia, Sri Lanka, Nepal, Maldives | **Do not use** |
| India DoPT holiday memorandum | Facts with citation | Use to verify India each year |
| GOV.UK bank holidays (OGL v3), Hong Kong and France official lists | Yes with attribution | Use to verify those countries |
| date-holidays (JavaScript) | Share-alike data | Cross-check only, do not ship |
| Calendarific, Google holiday calendars, OpenHolidays | No / no licence / 1 of 15 countries | Do not use |

Rules: holidays whose date depends on moon sighting are marked tentative. The table must be regenerated and checked
every year; coverage of the coming year is weaker for Thailand, the Maldives and Islamic holidays generally.
A holiday is shown as "may be busier". **No price change is ever inferred from a holiday.**

## 5. Geography

| Field | Source | Licence | Obligation |
|---|---|---|---|
| City name, coordinates, region, time zone | GeoNames dumps | CC BY 4.0 | Visible credit to GeoNames |
| Country code, currency code, currency decimals | Unicode CLDR | Unicode License v3 | Keep the licence notice in the repository |
| Airports and IATA codes | OurAirports | Public domain | None |
| Region and island entries, cross-checks | Wikidata | CC0 | None |
| Time zone rules | IANA tz database | Public domain | None |

Not used live: **Nominatim** (no autocomplete allowed, one request a second for the whole app, cautions commercial
apps), **Overpass** public servers (app back-ends are named as misuse), **REST Countries** (free plan is
non-commercial), GeoNames web services (public username, shared quota, plain HTTP).

Rules: destination search is a local filter over SplitPro's own table. Each of the first 30 rows is reviewed by a
person, because names collide (Manali and Srinagar both have namesakes). Regions such as Goa, Kerala, Andaman, Bali
and the Maldives get a hand-chosen gateway point and airport.
If SplitPro ever draws a map of India, Indian mapping rules on boundaries apply; no map is planned.

## 6. Prices and costs

### 6.1 What cannot be used

| Source | Why not |
|---|---|
| Numbeo | Commercial or internal business use needs a paid licence (from USD 260 a month for the API); scraping is prohibited |
| Kaggle and GitHub copies of Numbeo | A "CC0" label on scraped data grants nothing; the risk is the same as scraping Numbeo |
| Budget Your Trip, LivingCost, Expatistan | Non-commercial only, no licence, or terms unreadable |
| Booking sites and hotel price indexes | No right to collect or store their prices |

### 6.2 What can be used

| Source | Licence | What it gives | How SplitPro may use it |
|---|---|---|---|
| **US State Department foreign per diem** | Public domain (cite the Department; state no affiliation) | **Maximum** lodging and meals-and-incidentals rates in US dollars, by country and post, some with seasons. Named rows exist for Goa, Mumbai, New Delhi, Bengaluru, Hyderabad, Trivandrum and all 15 international destinations. Ten Indian leisure towns only get the India "Other" row, set in 2018 | An **upper reference** only: "US government maximum allowance, <month> table, row effective <date>". Never typical, average or mid-range. Never in a total. The "Other" row is never attached to a town as if it were a local price. Row ages vary from 2005 to 2026, so the row's own date is always shown |
| **HMRC overseas expense rates** (GOV.UK) | Open Government Licence v3 | Room, lunch, dinner, drinks and local travel per city in local currency, for 16 of the 30 destinations (four Indian metros, none of the leisure towns, no Phuket, Bali or Maldives) | **Rates date from April 2019** and the page shows no later update. Too old to show as a price (the Istanbul figures are unusable). Kept as a research cross-check only; not shown to users |
| **World Bank ICP 2021** price level index, "Restaurants and hotels" | CC BY 4.0 | One index per country (World = 100): India 39, Thailand 42, Malaysia 30, Singapore 70, UAE 111, UK 131, Japan 148, France 158 | Background context between countries only. It is a 2021 national average for residents, not tourist pricing (the Maldives scores below the world average). Not used to produce any figure in the first release |
| MoSPI consumer price index | Government Open Data Licence, India | Inflation index | Not used in the first release: research is re-read, not aged by an index |
| Singapore, Hong Kong, Japan, UK and Malaysia open-data portals | Open licences with attribution (Singapore and Hong Kong add an indemnity clause) | Occasional official hotel aggregates | Sanity anchors only |
| Wikidata entry fees | CC0 | Sparse attraction fees | Hints only |
| Wikivoyage | CC BY-SA 4.0 | Budget guidance in prose | A lead for human research. Individual facts may be restated; prose is never copied |
| **Official pages** of transit operators and attraction operators | Varies; mostly all rights reserved | Posted fares and ticket prices | Recorded sparingly by a person as dated facts with a link. No scraping, no copied text |
| Indian state tourism corporation tariff pages (Goa, Himachal, Rajasthan, Kerala, Uttarakhand, J&K, Puducherry) | **No open licence found**; ordinary copyright notices, and J&K's terms bar commercial reuse | Tariffs of government-run lodges | Link out as an official reference. Not copied into the database unless the corporation gives written permission |

### 6.3 The honest position per category

| Category | Initial data |
|---|---|
| Visa and entry fees | Official pages (section 7). Good coverage |
| Local transport | Official fare charts for cities with a metro; otherwise no benchmark |
| Activities | Official ticket pages for flagship attractions; "from" prices where pricing depends on the date |
| Accommodation, every level and place | **No open data of typical prices.** The user types a nightly figure, or SplitPro's own documented research is shown and labelled "SplitPro research". Where a named State Department row exists it appears beside the line as "official maximum allowance: up to X", outside the total |
| Food per day, every level and place | The same: user figure or SplitPro research; State Department meals ceiling as an upper reference where a named row exists |
| Flights | No compliant free source of live fares. Entered by the user; never presented as a live quotation |
| Shopping, tips, small purchases | A user allowance |

A missing benchmark is shown as missing and the user types their own figure. No number is invented, scaled from
another level by a fixed percentage, or copied from an unlicensed source.

**What this means for launch.** Visa and entry fees, metro fares, attraction tickets, exchange rates, seasons and
holidays can be supplied from official and open sources. Hotel and food figures, which are usually the largest part of
a trip after travel, cannot. They come from the user, or from SplitPro's own research carried out under the research
protocol in the plan and labelled as SplitPro's own figure with a capped confidence level. How much of that research to
do before launch is the owner's decision.

## 7. Visas and official fees (Indian ordinary passport, tourism)

Values read on official pages on 29 November 2026 and re-read by a second reviewer on 30 November 2026. The second
pass confirmed most figures and corrected several; corrections are applied here. **Every row still enters the database
as "unverified" until an administrator confirms it against the official page.**

| Country | What the official page states | Time-limited? |
|---|---|---|
| Thailand | No visa for tourism, 30 days. A free Digital Arrival Card is required within 3 days before arrival | Yes: changed to 30 days on 15 Sep 2026, "until further announcement" |
| Indonesia (Bali) | Visa on arrival or e-VOA, IDR 500,000, 30 days. Separate Bali tourist levy IDR 150,000 | No |
| United Arab Emirates (Dubai) | Visa needed in advance; government fee AED 200 for 30 days plus 5 % VAT; issued through sponsors, so the price paid is higher. Visa on arrival only for holders of certain other countries' visas or residence permits (nine issuers) | No |
| Singapore | Entry visa, S$30 processing fee | No. ICA terms require permission for deep links and for monitoring its pages |
| Malaysia | **Trips up to 31 Dec 2026:** no visa. **Trips from 1 Jan 2027:** visa required; RM 50 visa fee plus RM 105 processing charge plus a card or wallet charge | **Yes: the rule changes on 1 Jan 2027.** The row must be date-aware |
| Vietnam | E-visa, USD 25 single entry, USD 50 multiple entry | No |
| Sri Lanka | ETA required, free of charge for Indian nationals, 30 days | Free since 25 May 2026, no end date stated |
| Nepal | No visa, no fee; identity document required | No |
| United Kingdom | Standard Visitor visa, £135. GOV.UK content is under the Open Government Licence and has a public content API, so this row can be checked automatically | Fees usually change in spring |
| France (Schengen) | Short-stay visa, €90; service-centre fee extra. France-Visas content is under Licence Ouverte 2.0 (commercial reuse with credit) | No |
| Japan | Visa required; INR 500 from 1 July 2026; service-centre fee extra | Re-check by March 2027 |
| Maldives | Visa on arrival; the immigration page states no fee or duration | No |
| Hong Kong | Free online pre-arrival registration; up to 14 days | No |
| Turkey | Visa required; **no official page states the fee** | Store no number; link only |

Lessons from the second pass, now rules:

- A visa row has a **valid-from and a valid-until date**, and the estimator picks the row for the trip's dates.
- Fees beyond the visa fee itself (processing charges, mandatory levies) are stored separately and added, otherwise the
  cost is understated (Malaysia from 2027 would be understated about threefold).
- Free official pre-arrival forms are mentioned as "free on the official site", because paid look-alike sites exist.
- A figure is read from what a visitor sees on the page, never from hidden page data. (One attraction price read from
  embedded data was half the live price.)
- A website's own "last updated" stamp is not stored as proof of freshness; SplitPro stores its own checked-on date.
- Linking rules differ per site: Singapore's ICA and LTA require written permission to deep-link; Delhi Metro's two
  policy pages contradict each other. Each row therefore stores a link policy (deep link, home page only, name only).
  Free written permission from those bodies removes the doubt.

Wording rules built into the app:

- Always scoped: "For Indian ordinary passport holders travelling as tourists." Any other passport gets the official
  link only, no fee.
- State what the source says and the date checked. Never "you are eligible" or "visa-free for you".
- Always add: rules and fees change without notice; check the official source; entry is decided at the border.
- "Government fee only; service or agent charges are extra."
- Links open in a new tab, never in a frame. No links to agents. No passport number or document details are collected;
  only the passport nationality is asked, for the visa line.
- Past its end date, or more than 60 days after it was last checked, the number is hidden and only the link is shown.

Sample official fares and tickets found (a feasibility check only; same "unverified until confirmed" status): Delhi,
Mumbai and Bengaluru metro charts, Bangkok BTS, Singapore MRT, Dubai RTA; Amber Fort, the Louvre, Tokyo Skytree
("from" price), Gardens by the Bay, the Tower of London.

What the second pass found about them:

- **Official Indian metro pages lag real fares by months** (Delhi and Bengaluru both show older charts than the fares
  reported in force). A fare chart is stored with its low and high and an admin-chosen typical fare for a stated
  distance band; it stays unverified, and therefore low confidence, until confirmed.
- Singapore fares rise on 26 December 2026; cite the Public Transport Council page, not the LTA file.
- The Burj Khalifa posts no price outside its booking engine: no stored figure, link only.
- Reuse terms are unverified for most attraction and transit operators. The default is all rights reserved: facts
  only, source named in plain text where the linking rule is unknown.

## 8. Re-check calendar

| Data | Re-check |
|---|---|
| Exchange rates | Daily, automatic. Shown as stale after 3 days |
| Visa and entry rules | Every 30 days, and 14 days before any stored end date. **Malaysia before 31 Dec 2026** |
| Metro and transit fares | Every 6 months; Singapore each January |
| Attraction tickets | Every 3 months |
| State Department upper-reference rows | The table changes monthly and has no feed; re-read every 3 months |
| Public holidays | Yearly regeneration and check (India list appears around July) |
| Climate table | Yearly; the averaging period rolls forward |
| Licence and terms pages of every source | Twice a year. Keep a dated copy of the Frankfurter pages |

## 9. Credits the app must show

A "Data sources and licences" page, linked from Profile and from the estimate screen:

- Place and time zone data © GeoNames, CC BY 4.0, adapted.
- Climate normals: NASA Langley Research Center POWER Project, with version, period and access date.
- Contains public sector information licensed under the Open Government Licence v3.0 (GOV.UK visa fees).
- France-Visas, with the date of its last update (Licence Ouverte 2.0), where the French visa fee is shown.
- Source: U.S. Department of State, Office of Allowances, Foreign Per Diem Rates, with the table month and the row's
  effective date; "not affiliated with or endorsed by the U.S. Government" (where an upper reference is shown).
- Exchange rates: Frankfurter (frankfurter.dev). If a fallback rate is displayed: "Rates By Exchange Rate API" with
  its link.
- Each official fare, ticket and visa figure names the issuing body and the date checked.
- Repository notices: Unicode CLDR licence, python-holidays MIT notice.

## 10. Still unverified

- ISO's own terms for its code lists (pages blocked); codes are taken from CLDR and GeoNames instead.
- US State Department per diem: public-domain status is taken from the state.gov copyright page; the allowances site
  carries no statement of its own. Footnoted rows (Bangkok, Dubai, Kuala Lumpur, London, Paris, Tokyo) are not entered
  until the footnote has been read.
- HMRC rates: the April 2019 effective date is inferred from the page's archive note. The table covers 16 cities in 15
  of the 30 destinations, mostly in local currency with some room rates in US dollars or euros.
- World Bank climate portal, UN Tourism, Expatistan and Budget Your Trip terms (pages blocked). All treated as closed.
- Whether NASA POWER's unpublished rate limit affects a 30-request seeding run (a delay between requests is used).
- Legal position on restating posted prices as facts was read from official summaries, not statute text. Singapore
  ICA and some other sites restrict even linking. Get legal advice before any bulk collection.
- India's data-protection rules take full effect around May 2027 and require a clear, standalone consent notice
  before user contributions are collected.
