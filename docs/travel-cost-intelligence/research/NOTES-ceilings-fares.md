# Notes: ceilings, fares and tickets (parts files)

All pages were read on **2026-11-30** in a real browser, from the text a visitor sees (including tabs and
"see prices" panels opened by a click). No figure comes from news, blogs, agents, aggregators, search snippets or
hidden page data. Everything enters as unverified; a person should re-read each page before publishing.

Files: `benchmarks-ceilings.csv` (42 rows), `benchmarks-fares-tickets.csv` (12 rows),
`sources-fares-tickets.csv` (12 rows).

## A. Ceilings: U.S. Department of State foreign per diem

- Page: https://allowances.state.gov/web920/per_diem.asp (country chosen in the lookup form; the result page
  `per_diem_action.asp` cannot be linked directly, so `source_url` is the lookup page).
- Every result page showed **Publication Date: 12/01/2026**, so `source_edition` is "December 2026 table". The
  December table was already live on 30 November.
- Each destination has two rows (lodging, meals and incidentals); Mumbai has two seasons, so four rows.

| Destination | Post row used | Season | Lodging | M&IE | Row effective | Footnote |
|---|---|---|---|---|---|---|
| goa | Goa | all year | 209 | 86 | 2026-09-01 | none |
| mumbai | Mumbai | 02-01 to 03-31 | 278 | 114 | 2026-12-01 | none |
| mumbai | Mumbai | 04-01 to 01-31 | 215 | 107 | 2026-12-01 | none |
| delhi | New Delhi | all year | 187 | 113 | 2026-06-01 | none |
| bengaluru | Bengaluru | all year | 305 | 135 | 2026-06-01 | none |
| hyderabad | Hyderabad | all year | 222 | 116 | 2023-03-01 | none |
| bangkok | Bangkok | all year | 259 | 115 | 2026-08-01 | 62 |
| phuket | Phuket | all year | 245 | 109 | 2024-03-01 | none |
| bali | Bali | all year | 235 | 111 | 2019-04-01 | none |
| dubai | Dubai | all year | 383 | 173 | 2023-03-01 | 2 |
| singapore | Singapore | all year | 302 | 162 | 2026-01-01 | none |
| kuala-lumpur | Kuala Lumpur | all year | 210 | 84 | 2026-07-01 | 23 |
| vietnam | Hanoi | all year | 236 | 126 | 2025-05-01 | none |
| colombo | Colombo | all year | 233 | 65 | 2026-07-01 | none |
| kathmandu | Kathmandu | all year | 204 | 99 | 2026-06-01 | none |
| london | London | all year | 424 | 174 | 2025-06-01 | 13 |
| paris | Paris | all year | 487 | 165 | 2026-11-01 | 6 |
| tokyo | Tokyo City | all year | 346 | 122 | 2026-06-01 | 9 |
| maldives | Male | all year | 329 | 134 | 2022-04-01 | none |
| hong-kong | Hong Kong | all year | 355 | 180 | 2015-03-01 | none |
| istanbul | Istanbul | all year | 344 | 173 | 2024-11-01 | none |

Footnotes opened and read (`footnote.asp?Footnote=N`), gist recorded in `internal_notes`:

- 62 (Bangkok): Bangkok includes the Samut Prakan / Suvarnabhumi Airport area.
- 2 (Dubai, and every UAE row): about danger pay for U.S. federal civilian employees detailed four or more hours in
  a day; it does not change the lodging or meals rates. Odd to find on a UAE row; recorded as read.
- 23 (Kuala Lumpur): covers the Federal Territory of Kuala Lumpur, surrounding Selangor and Putrajaya (Klang Valley).
- 13 (London): the City and 32 boroughs including Heathrow (Greater London).
- 6 (Paris): City of Paris plus Essonne, Hauts-de-Seine, Seine-St-Denis, Val-de-Marne, Val-d'Oise and Yvelines.
- 9 (Tokyo City): the 23 special wards, plus Haneda Airport.

Skipped or needing a person:

- **kerala: skipped.** The destination's city is Kochi; the table's only Kerala post is Trivandrum (182 / 56,
  effective 2005-01-01). No "Other" row used anywhere.
- **Ten Indian destinations with no named post** (jaipur, udaipur, manali, shimla, rishikesh, varanasi, srinagar,
  pondicherry, andaman, plus kerala): no row.
- **vietnam:** the row is Hanoi's, attached because the destination's city is Hanoi. The destination is a whole
  country, so the on-screen label should say Hanoi. A person should confirm this is acceptable under "exact".
- **mumbai:** both season rows carry effective date 12/01/2026, one day after the read. The second season
  (04-01 to 01-31) wraps the year end.
- **bali / maldives:** the table has duplicate rows with identical values (Bali and Denpasar; Maldives and Male).
- **hong-kong (2015), bali (2019), maldives (2022), hyderabad and dubai (2023)** are old rows; the row date must
  be shown.
- No `valid_until` set on ceilings; the plan re-reads them every three months.

## B. Metro and urban rail fares

"Typical" rule used for every distance chart: **the band that contains 8 km**. For Dubai's three zone bands, the
middle band. This is a choice for the admin to confirm or change.

| Destination | Page opened | Low / typical / high | Notes |
|---|---|---|---|
| delhi | https://www.delhimetrorail.com/fare | INR 11 / 32 (5-12 km) / 64 | Monday-Saturday column. Page shown in Hindi. No effective date printed |
| singapore | https://www.ptc.gov.sg/fares/public-transport-fares-and-passes/ (Adult fares > Basic bus and train services > MRT and LRT) | SGD 1.28 / 1.75 (7.3-8.2 km) / 2.57 | Adult card fares. `valid_until` 2026-12-25: PTC's own release of 29 Sep 2026 says adult card fares rise 12-13 cents from 26 Dec 2026 |
| dubai | https://www.rta.ae/wps/portal/rta/ae/public-transport/Nol-Fares | AED 4 / 6 (2 adjacent zones) / 8.50 | nol Red Ticket (regular), the single-trip ticket. Silver card fares on the same page are 3 / 5 / 7.5 |
| tokyo | https://www.tokyometro.jp/en/ticket/regular/index.html | JPY 180 / 210 (7-11 km) / 330 | Regular paper ticket. IC fares 178-324. Tokyo Metro lines only |

Skipped:

- **mumbai:** the Maha Mumbai Metro fare page (mmmocl.co.in/fare_table) is a station-to-station calculator with no
  band table; Mumbai Metro One's ticket page showed no fare figures. No bands to name.
- **bengaluru:** the BMRCL fare-rules page (english.bmrc.co.in/fare-rules, served in Kannada) has ticket rules and
  group discounts but no distance-band fare chart.
- **hyderabad:** the fare chart exists only as a PDF linked from ltmetro.com/fare-ticketing ("View Fare Chart",
  dated May 2025). It could not be opened without downloading a file, so nothing was recorded. A person can read it.
- **bangkok (BTS):** the Single Journey Card page states fares start at 17 baht and go up to 47 baht, but the route
  and fare page is a station-pair tool with no named bands, so no typical could be named. Left out under the rule.
- **london (TfL):** the Tube and rail fares page gives adult prices only as downloadable PDFs and a station-pair
  single fare finder behind a consent wall; no zone 1 single fare is visible in the page text. Not recorded.
- **paris:** ratp.fr and iledefrance-mobilites.fr both refused automated access (bot check). Not bypassed. Not recorded.
- **hong-kong (MTR):** mtr.com.hk returned a maintenance notice. Not recorded.
- **kuala-lumpur (Rapid KL):** the fare page returned no readable content. Not recorded.

Charts that look stale: none seen today. Earlier research found the Delhi page lagging; today it shows an 11-64
rupee chart, but it prints no effective date, so the source is rated reliability 4 and a person should confirm.

## C. Attraction tickets

| Destination | Ticket | Page opened | Figure | Basis |
|---|---|---|---|---|
| jaipur | Amber Fort general ticket, Indian adult | https://obms-tourist.rajasthan.gov.in/place-details/Amber-Fort (Prices tab, clicked; checked by screenshot) | INR 200 | observed |
| paris | Louvre general admission, non-EEA rate | https://www.louvre.fr/en/visit/hours-admission | EUR 32 | observed |
| tokyo | Skytree Tembo Deck, adult 15+ | https://en.tokyo-skytree.jp/ticket/ | from JPY 1,800 | from_price |
| singapore | Gardens by the Bay Flower Dome + Cloud Forest, non-resident adult | https://www.gardensbythebay.com.sg/en/things-to-do/attractions/flower-dome.html | SGD 46 | observed |
| london | Tower of London adult, no donation | https://www.hrp.org.uk/tower-of-london/visit/tickets-and-prices/ ("See ticket prices" panel) | GBP 38 | observed |
| bangkok | Grand Palace, foreign visitor | https://www.royalgrandpalace.th/en/visit/practical-information | THB 500 | observed |
| kuala-lumpur | Petronas Twin Towers, general adult, normal admission | https://www.petronastwintowers.com.my/plan-your-visit/admission-ticketing/ ("Admission Rate" panel) | MYR 127 weekday / 137 weekend | observed |
| istanbul | Topkapi Palace combined ticket, foreign visitor | https://www.millisaraylar.gov.tr/en/palaces/topkapi-palace | TRY 2,750 | observed |

Points for a person:

- **Amber Fort:** the Prices tab shows bare numbers (no currency symbol); rupees assumed. Indian Adult 200,
  Foreigner Adult 1000. The composite ticket (550) was not used.
- **Louvre:** the page now has two rates: EEA 22 and non-EEA 32. The non-EEA rate is recorded because the traveller
  is resident in India. No effective date was visible in the page text.
- **Gardens by the Bay:** the Non-Resident tab was confirmed as the active tab. The double-conservatory ticket is
  currently sold as "Flower Dome & Cloud Forest (featuring Jurassic World: The Experience)", a temporary feature, so
  the price may change when it ends.
- **Grand Palace:** one foreigner price, no adult/child split, stored as adult.
- **Petronas:** low = typical = weekday price, high = weekend price.
- **Topkapi:** only a combined ticket (palace + Hagia Irene + Harem) is listed. Turkish prices change often.
- **Skytree:** only "from" prices are posted; a 500 yen fee is added for counter or machine purchases.

Skipped:

- **Burj Khalifa:** not re-checked today; earlier research found no price outside the booking engine.
- **Delhi monuments (ASI):** the ASI ticketing address redirects to a booking engine on another domain
  (eticket.webfront.in) that shows prices only inside the booking flow; it also announced that online booking for
  Delhi monuments is suspended from 4 Dec 2026 to 21 Mar 2027. Nothing recorded.
- **Hong Kong Peak Tram:** thepeak.com.hk shows no prices outside its web store.
- **Hagia Sophia, Kathmandu Durbar Square:** not attempted.

## D. Sources and linking

- All twelve new sources default to `name_only`. Only the Singapore Public Transport Council's Terms of Use were
  opened today: linking is at the linker's own risk and may be objected to, and commercial reuse of website content
  needs prior written permission. Individual fares are recorded as facts with a citation; a person should decide
  whether to ask for written permission.
- Delhi Metro: terms not re-opened; kept `name_only` because of the contradiction found earlier.
- Historic Royal Palaces is a charity, not GOV.UK; the Open Government Licence is not assumed.

## E. Process notes

- One attempt to open the Hyderabad fare chart PDF in the browser triggered a file-save prompt on the user's
  screen. Nothing was saved by the agent and the address was not retried.
- A TfL fares PDF was fetched by the fetch tool into the session's tool-results folder but could not be read; no
  figure was taken from it.
- Validation run on all three CSV files: headers, enums, ceiling shape, amount order, currency decimals,
  destination and source slugs, CSV quoting, field lengths and duplicate keys all passed.
