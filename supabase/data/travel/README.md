# Travel reference data

Data files for the travel cost estimator. All files are UTF-8 CSV with a header row and RFC 4180 quoting. An empty
cell means "no value". None of the files in this section contains a price.

## Currencies and countries (Unicode CLDR)

`currencies.csv` (153 rows) and `countries.csv` (249 rows) are generated. Do not edit them by hand: change the script
and run it again.

| | |
|---|---|
| Source | Unicode CLDR, JSON distribution, <https://github.com/unicode-org/cldr-json> |
| Version | CLDR 49, tag `49.0.0` (published 2026-10-22), pinned in the script |
| Generated on | 2026-11-30 |
| Script | `scripts/travel/build-reference-data.mjs` |
| Licence | Unicode License v3 (SPDX `Unicode-3.0`). The notice is in `THIRD_PARTY_NOTICES.md` at the repository root |

No ISO or SIX file is used or copied.

### Source files

All under `https://raw.githubusercontent.com/unicode-org/cldr-json/49.0.0/cldr-json/`:

| File | Used for |
|---|---|
| `cldr-core/supplemental/currencyData.json` | Which currency each territory uses now (`region`), and minor units (`fractions`, `_digits`) |
| `cldr-localenames-full/main/en/territories.json` | English country names and continent names |
| `cldr-numbers-full/main/en/currencies.json` | English currency names and symbols |
| `cldr-core/supplemental/territoryContainment.json` | Which continent each territory is in |

### How to regenerate

```
node scripts/travel/build-reference-data.mjs
```

Needs Node 22 or later and internet access; no packages. The script downloads the four files, writes the two CSVs,
prints a report and runs checks. The CSVs hold no date, so a second run against the same tag produces identical
files. To move to a newer CLDR release, change `CLDR_TAG` in the script, run it, read the report, and update this
section and `THIRD_PARTY_NOTICES.md`.

The script exits with code 0 when every check passes. Its expectation for IDR is CLDR's value (0): see "Minor units
follow CLDR" below.

### Rules

`countries.csv`

- One row for every two-letter territory code in CLDR's currency table that sits under 001 (World) in CLDR's
  territory containment and has a current legal-tender currency: an entry with no `_to` date and not marked
  `_tender="false"`.
- `name`: CLDR's English name, using the short variant where CLDR has one. That gives, for example, "UK", "US",
  "Hong Kong", "Macao", "Myanmar", "Bosnia" and "Palestine". Names are exactly as CLDR writes them, including "&"
  and the typographic apostrophe in "Côte d’Ivoire".
- `currency_code`: the first current tender CLDR lists for the territory.
- `continent`: derived from CLDR in the same run. The script walks `territoryContainment` down from 001; the five
  children of 001 (Africa, Americas, Asia, Europe, Oceania) are the continents, and each territory gets the English
  name of the one it sits under. Groupings (EU, UN and so on) and deprecated views are ignored. This is CLDR's (the
  UN M.49) view, so Türkiye, Cyprus, Georgia, Armenia and Azerbaijan are in Asia and Russia is in Europe.
- `visa_information_url` is empty and `visa_link_policy` is `name_only` for every row. These are SplitPro's
  columns, filled in later by an admin.

`currencies.csv`

- Every currency that is a current tender (first or otherwise) of a country in `countries.csv`, plus USD and EUR.
- `minor_exponent`: `_digits` from CLDR's `fractions` table; currencies not listed there take CLDR's default of 2.
  CLDR's separate cash-rounding fields are not used.
- `symbol`: CLDR's narrow symbol where one exists, otherwise its standard symbol. For 53 currencies CLDR's standard
  symbol is simply the code itself (for example `AED`), and that is what the file holds.

### Minor units follow CLDR

**Decision (30 November 2026): `minor_exponent` follows CLDR as generated.** CLDR's `_digits` is the number of
decimals in practical use, which is not always the ISO 4217 figure. IDR (Indonesian rupiah) has 0 decimals in CLDR 49
where ISO 4217 says 2; the file holds CLDR's value, and the script and the tests expect 0. In this release CLDR also
gives 0 where ISO 4217 gives 2 for AFN, ALL, COP, HUF, IQD, IRR, KPW, LAK, LBP, MGA, MMK, SOS, SYP and YER. (This list
was compared from memory of ISO 4217, not from an ISO file; check it before relying on it.) The other fifteen
expected currencies and all fifteen expected countries matched.

The only requirement is consistency: every stored amount in a currency uses that currency's `minor_exponent`.
Amounts are always typed, imported and exported as ordinary decimals ("150000" or "3000.50") and converted by the
database, so the choice only affects how a number is stored, never what anyone types or reads. The loader refuses
to change a currency's `minor_exponent` once amounts are stored in it.

### Overrides (SplitPro's own, not CLDR data)

| Country | Column | Value | Reason |
|---|---|---|---|
| MV (Maldives) | `secondary_currency_code` | USD | The Maldives prices resorts in US dollars. Editorial note by SplitPro |

`secondary_currency_code` is empty for every other row.

### Countries with more than one current tender

CLDR lists several current tenders for these. The first one listed is used as `currency_code`; the others are in
`currencies.csv` but not recorded against the country.

| Country | CLDR's current tenders, in order | Used |
|---|---|---|
| BT Bhutan | BTN, INR | BTN |
| HT Haiti | HTG, USD | HTG |
| LS Lesotho | ZAR, LSL | ZAR |
| NA Namibia | NAD, ZAR | NAD |
| PA Panama | PAB, USD | PAB |
| PS Palestine | ILS, JOD | ILS |
| ZW Zimbabwe | ZWG, USD | ZWG |

Note that Lesotho gets the South African rand, not the loti, because CLDR lists the rand first.

### Omissions

No currency and no country was left out because of an unsupported minor-unit value (the database allows 0, 2 or 3;
every current tender in this release has one of those).

Codes in CLDR's currency table that are not in `countries.csv`:

| Code | Why |
|---|---|
| EU European Union | Aggregate, not a country |
| ZZ Unknown Region | Placeholder, not a country |
| AQ Antarctica | CLDR lists no legal-tender currency |
| AC Ascension Island, TA Tristan da Cunha | Sub-territory codes; part of SH |
| DG Diego Garcia | Sub-territory code; part of IO |
| EA Ceuta & Melilla, IC Canary Islands | Sub-territory codes; part of ES |
| CP Clipperton Island | Sub-territory code; part of FR (and no legal-tender currency in CLDR) |
| BU, CS, DD, SU, TP, YD, YU, ZR | Codes of countries that no longer exist; kept by CLDR for currency history only |

The sub-territory list is a fixed list in the script (`PART_OF_ANOTHER_CODE`), chosen by SplitPro: these are ISO 3166
"exceptionally reserved" codes, and GeoNames, which supplies the cities, files those places under the parent country.

Kept on purpose: **XK (Kosovo)**. It is a user-assigned code, not an official ISO one, but CLDR and GeoNames both
treat it as a territory.

The file also includes uninhabited or dependent territories that have a currency in CLDR (for example BV, HM, GS,
TF, UM). They are harmless reference rows.

## Cities, destinations and sources

`cities.csv` (30 rows), `destinations.csv` (30 rows) and `sources.csv` (15 rows) are written by hand from the
research described here. None of them contains a price.

**Every row in these three files still needs a person's review before release.** The values were collected by an
automated assistant reading public pages; nothing here has been checked by a person yet.

Credit required wherever this place data is shown: **Place and time zone data © GeoNames, CC BY 4.0, adapted.**

### How the place data was read

- Date read: **2026-11-30**.
- Each city's GeoNames place page (`https://www.geonames.org/<id>`) was opened as a visitor and the name, first-level
  admin region, latitude, longitude and time zone were taken from it. The GeoNames web-service API, Nominatim,
  Overpass, Google and map APIs were not used.
- The pages were read through a fetch tool that summarises the page, not by a person looking at the screen. A
  transcription slip is therefore possible, most likely in the region names. The coordinates and time zones are the
  values the tool reported from the page.
- Name collisions were settled by admin region on the place page: Manali is the one in Kullu district, Himachal
  Pradesh (the GeoNames search for "Manali" in India also lists several places of that name in Tamil Nadu and
  Kerala); Srinagar is the one in Jammu and Kashmir; Udaipur is the one in Rajasthan; Hyderabad is the one in
  Telangana, India.
- **Wikidata was not used** to cross-check any coordinate or id. That check is still open.

"Adapted" means:

- `name` is the plain-letter form for two places whose GeoNames page shows a name with long-vowel marks: "Manāli" is
  stored as Manali and "Rishīkesh" as Rishikesh. "Panjim" is kept as GeoNames names it (the city is also called
  Panaji).
- `region` is the first-level admin region as reported from the page. It is empty for Singapore and Hong Kong, whose
  pages show none.
- Latitude and longitude are the page's values with trailing zeros dropped (at most 5 decimals).
- `destination_type` in `cities.csv`, and `kind`, `description` and `tags` in `destinations.csv`, are SplitPro's own
  editorial values, not GeoNames data. `popular_months` is left empty for the owner to fill.

### The 30 destinations

| Destination (slug) | City row used | GeoNames id | Page | First-level region confirmed |
|---|---|---|---|---|
| goa | Panjim | 1260607 | <https://www.geonames.org/1260607> | Goa |
| mumbai | Mumbai | 1275339 | <https://www.geonames.org/1275339> | Maharashtra |
| delhi | Delhi | 1273294 | <https://www.geonames.org/1273294> | Delhi |
| jaipur | Jaipur | 1269515 | <https://www.geonames.org/1269515> | Rajasthan |
| udaipur | Udaipur | 1253986 | <https://www.geonames.org/1253986> | Rajasthan |
| manali | Manali | 1263967 | <https://www.geonames.org/1263967> | Himachal Pradesh (Kullu) |
| shimla | Shimla | 1256237 | <https://www.geonames.org/1256237> | Himachal Pradesh |
| kerala | Kochi | 1273874 | <https://www.geonames.org/1273874> | Kerala |
| bengaluru | Bengaluru | 1277333 | <https://www.geonames.org/1277333> | Karnataka |
| hyderabad | Hyderabad | 1269843 | <https://www.geonames.org/1269843> | Telangana |
| rishikesh | Rishikesh | 1258128 | <https://www.geonames.org/1258128> | Uttarakhand |
| varanasi | Varanasi | 1253405 | <https://www.geonames.org/1253405> | Uttar Pradesh |
| srinagar | Srinagar | 1255634 | <https://www.geonames.org/1255634> | Jammu and Kashmir |
| pondicherry | Puducherry | 1259425 | <https://www.geonames.org/1259425> | Puducherry |
| andaman | Port Blair | 1259385 | <https://www.geonames.org/1259385> | Andaman and Nicobar |
| bangkok | Bangkok | 1609350 | <https://www.geonames.org/1609350> | Bangkok |
| phuket | Phuket | 1151254 | <https://www.geonames.org/1151254> | Phuket |
| bali | Denpasar | 1645528 | <https://www.geonames.org/1645528> | Bali |
| dubai | Dubai | 292223 | <https://www.geonames.org/292223> | Dubai |
| singapore | Singapore | 1880252 | <https://www.geonames.org/1880252> | none shown |
| kuala-lumpur | Kuala Lumpur | 1735161 | <https://www.geonames.org/1735161> | Kuala Lumpur |
| vietnam | Hanoi | 1581130 | <https://www.geonames.org/1581130> | Hanoi |
| colombo | Colombo | 1248991 | <https://www.geonames.org/1248991> | Western Province |
| kathmandu | Kathmandu | 1283240 | <https://www.geonames.org/1283240> | Bagmati Province |
| london | London | 2643743 | <https://www.geonames.org/2643743> | England |
| paris | Paris | 2988507 | <https://www.geonames.org/2988507> | Île-de-France |
| tokyo | Tokyo | 1850147 | <https://www.geonames.org/1850147> | Tokyo |
| maldives | Male | 1282027 | <https://www.geonames.org/1282027> | Kaafu Atoll |
| hong-kong | Hong Kong | 1819729 | <https://www.geonames.org/1819729> | none shown |
| istanbul | Istanbul | 745044 | <https://www.geonames.org/745044> | Istanbul |

The name collision search page used for Manali: <https://www.geonames.org/search.html?q=Manali&country=IN>.

### Gateway city for regions, island groups and countries

These six destinations are not a single town, so one representative city was chosen by hand. The choice fixes the
coordinates, the time zone and the gateway airport of the destination. It is SplitPro's choice and can be changed.

| Destination | Gateway city | Reason |
|---|---|---|
| Goa | Panjim (Panaji) | State capital, roughly midway between the northern and southern beach areas |
| Kerala | Kochi | Has the state's main international airport and is the usual starting point for the backwaters and the hill country. Thiruvananthapuram (airport TRV) is the alternative for the far south |
| Andaman | Port Blair | The islands' main town and the site of their airport |
| Bali | Denpasar | Provincial capital, next to the island's international airport |
| Vietnam | Hanoi | The capital, with a major international airport. Ho Chi Minh City (airport SGN) is the equally reasonable alternative for the south; one of the two had to be picked |
| Maldives | Male | The capital, beside the country's main international airport, through which resort transfers start |

### Gateway airports

IATA codes are from OurAirports (`https://davidmegginson.github.io/ourairports-data/airports.csv`, public domain,
downloaded 2026-11-30, not committed). Every airport chosen has `scheduled_service = yes` in that file. Which airport
"serves" a place where there is a choice is a judgement made here, not something the file states.

| Destination | Airport | Note |
|---|---|---|
| goa | GOI Goa Dabolim | Chosen as the older and more central of the state's two airports. GOX (Manohar, Mopa) in the north also has scheduled service; either is used by travellers |
| mumbai | BOM | |
| delhi | DEL | |
| jaipur | JAI | |
| udaipur | UDR | |
| manali | KUU Kullu Manali (Bhuntar) | The nearest airport with scheduled service, but small. Many travellers instead go by road from Chandigarh (IXC) or Delhi. To be confirmed by a person |
| shimla | IXC Chandigarh | Shimla's own airport (SLV) is listed with no scheduled service, so the nearest large airport, from which travellers continue by road or rail, is used |
| kerala | COK Cochin | Follows the gateway city |
| bengaluru | BLR | |
| hyderabad | HYD | |
| rishikesh | DED Dehradun Jolly Grant | Rishikesh has no airport; this is the nearest one with scheduled service |
| varanasi | VNS | |
| srinagar | SXR | |
| pondicherry | MAA Chennai | Pondicherry's own airport (PNY) is listed with scheduled service but is a small regional airport; Chennai, with onward road travel, is taken as the airport travellers normally use. To be confirmed by a person |
| andaman | IXZ Port Blair | |
| bangkok | BKK Suvarnabhumi | DMK (Don Mueang) also has scheduled service |
| phuket | HKT | |
| bali | DPS | |
| dubai | DXB | |
| singapore | SIN | |
| kuala-lumpur | KUL | |
| vietnam | HAN Noi Bai | Follows the gateway city |
| colombo | CMB | |
| kathmandu | KTM | |
| london | LHR Heathrow | London has several airports; Heathrow is chosen as the main long-haul one |
| paris | CDG Charles de Gaulle | ORY (Orly) also serves Paris |
| tokyo | HND Haneda | NRT (Narita) also serves Tokyo. Which one flights from India use was not checked |
| maldives | MLE Velana | |
| hong-kong | HKG | |
| istanbul | IST | SAW (Sabiha Gökçen) also serves Istanbul |

### Not confirmed, or worth a second look

- The Hanoi page reports the time zone **Asia/Bangkok**, not Asia/Ho_Chi_Minh. The file holds what the page shows.
  Both zones are UTC+7 with no daylight saving, so no time shown to a user changes, but a reviewer should look at
  the page.
- Region names for Port Blair ("Andaman and Nicobar"), Colombo ("Western Province"), Kathmandu ("Bagmati Province")
  and Male ("Kaafu Atoll") are as the fetch tool reported them and may differ slightly from the page's exact wording.
- The Phuket row is GeoNames' populated place "Phuket" (Phuket town, in Mueang Phuket district), used to stand for
  the whole island. The Dubai coordinates are GeoNames' point for the city, which is not the old centre.
- Which airport Indian travellers actually use for Manali, Pondicherry, Goa and Tokyo was decided by judgement, not
  from a source.
- `destination_type` "city" for Srinagar and Kochi, and "heritage" for Puducherry, are the closest fits in the fixed
  list and are open to change.
- The reasons given for gateway cities and airports, and the one-line descriptions, are general knowledge written
  by the assistant, not taken from a cited source.

### Source registry (`sources.csv`)

One row per source decided in `docs/travel-cost-intelligence/02-data-sources-and-licences.md`. The licence fields
restate that document; no licence page was re-opened for this file. `licence_checked_at` is 2026-11-29 (the date of
that document) for every row except `splitpro-research`, which is not an outside source and has no licence to check.

- **frankfurter** is recorded as `facts_with_citation`, not `open_licence`: its permission for commercial use is a
  statement in the service's FAQ, not a licence.
- **numbeo**, **open-meteo-free-api** and **nager-date-hosted-api** are recorded with `commercial_use_allowed =
  false` and `reuse_basis = not_reusable` so the registry says why they are not used and the database refuses any
  figure that cites them. Their `reliability` value (3, the default) was not assessed.
- `reliability` for the other rows is a first judgement made here (official bodies 5, established open datasets 4,
  community-maintained data 3), not a figure from document 02.
- `link_policy` is `deep_link` only for GeoNames, GOV.UK and France-Visas, whose open licences document 02 records.
  Everything else is `home_page_only` or `name_only` as the cautious choice.
- Drafted here and not taken from document 02, so to be confirmed: the credit wording for `world-bank-icp`; the
  address given for each source (home pages, apart from the World Bank programme page and the python-holidays
  package page; none was opened to check it resolves); the link policy for `us-state-per-diem`.
- The credits for `nasa-power`, `france-visas` and `us-state-per-diem` need a dated part added when shown (data
  version and period; the page's last-update date; the table month and row date). The stored text is the fixed part.
- Not in the registry yet: official visa, transit and attraction bodies (phase 2, each with its own link policy), and
  the fallback exchange-rate sources in document 02, which the first release does not use.

## Monthly climate (`seasonal.csv`, NASA POWER)

`seasonal.csv` (360 rows: 12 per destination, 30 destinations) is generated. Do not edit `mean_temp_c`,
`rainfall_mm` or `climate_source_slug` by hand: change the script and run it again. It contains no price.

| | |
|---|---|
| Source | NASA POWER climatology point API (no key), <https://power.larc.nasa.gov/api/temporal/climatology/point> |
| API version returned | POWER Climatology API `v2.10.2` |
| Climatology period returned | "25-year Meteorological and Solar Monthly & Annual Climatologies (January 2001 - December 2025)"; data source MERRA2 |
| Run on (access date) | 2026-11-30 |
| Request | `parameters=T2M,PRECTOTCORR&community=AG&format=JSON`, one request per destination, 3 seconds apart |
| Script | `scripts/travel/build-climate.mjs` |
| Required credit | **NASA Langley Research Center POWER Project**, shown with the version, period and access date above |

### Columns

- `month`: 1 to 12.
- `mean_temp_c`: `T2M` (air temperature at 2 metres, monthly mean over the period), 1 decimal.
- `rainfall_mm`: `PRECTOTCORR` (corrected precipitation, mm per day) multiplied by the days in the month (February
  counted as 28.25), 1 decimal.
- `T2M_MAX` and `T2M_MIN` are not requested and not stored: they are extremes over the period, not average highs
  and lows.
- `season_type` and `demand_level` are **empty on purpose**. They are the owner's editorial notes, filled by hand
  later; the script writes them empty, so a re-run would blank anything typed into this file. Keep the editorial
  values wherever the owner decides, and re-apply them after a regeneration.
- `climate_source_slug`: `nasa-power` for every row.

### Caveat: area averages on a coarse grid

Every value is the average over a large grid cell (roughly half a degree, about 50 km), not a reading for the town.
**Hill stations and small islands are smoothed.** The API reports the average elevation of the cell it used, which
shows how far off a mountain town can be. Climate is shown as context only ("monsoon months") and is **never used
to change a price**.

Values that look implausible for the town itself. They are what the API returned and were **not** altered:

| Destination | Cell elevation reported | What the file shows | Why it is off |
|---|---|---|---|
| manali | 3,935 m (the town is at about 2,050 m) | January -10.9 °C, July 9.6 °C | The cell is mostly high mountain. Far too cold for the town in every month, by something like 8 to 10 °C |
| shimla | 898 m (the town is at about 2,200 m) | May 29.1 °C, June 30.3 °C, January 10.8 °C | The cell is mostly foothills and plains edge. Too warm for the town in every month, by something like 8 to 10 °C |
| srinagar | 2,631 m (the city is at about 1,585 m) | January -2.3 °C, July 19.0 °C | The cell includes the mountains round the valley. Too cold by a few degrees |
| kathmandu | 1,269 m (the city is at about 1,400 m) | | Close; no obvious problem |
| maldives, andaman, phuket, singapore | near sea level | | Mostly-ocean cells: temperatures look right, rainfall is an ocean-and-land average |

The town elevations and the "too cold / too warm" judgements in this table are the assistant's general knowledge,
not a cited source. Before these three hill destinations are shown to users, a person should compare them with a
station record (document 02 names Meteostat as the optional cross-check for mountain towns). Elsewhere the values
read as expected: Goa has 583 mm in June and 625 mm in July against under 1 mm in January; Mumbai peaks at 834 mm
in July; Dubai is dry all year; Bali, south of the equator, is wettest from December to February.

### Coordinates used

The city coordinates from `cities.csv` (GeoNames), sent as they are. The API echoes them rounded to 3 decimals
with the cell's average elevation.

| Destination | City | Latitude | Longitude | Cell elevation (m) |
|---|---|---|---|---|
| goa | Panjim | 15.49574 | 73.82624 | 76.19 |
| mumbai | Mumbai | 19.07283 | 72.88261 | 97.15 |
| delhi | Delhi | 28.65195 | 77.23149 | 206.37 |
| jaipur | Jaipur | 26.91962 | 75.78781 | 405.74 |
| udaipur | Udaipur | 24.58584 | 73.71346 | 556.23 |
| manali | Manali | 32.2574 | 77.17481 | 3934.93 |
| shimla | Shimla | 31.10442 | 77.16662 | 897.65 |
| kerala | Kochi | 9.93988 | 76.26022 | 47.32 |
| bengaluru | Bengaluru | 12.97194 | 77.59369 | 841.72 |
| hyderabad | Hyderabad | 17.38405 | 78.45636 | 494.59 |
| rishikesh | Rishikesh | 30.10778 | 78.29255 | 564.78 |
| varanasi | Varanasi | 25.31668 | 83.01041 | 77.2 |
| srinagar | Srinagar | 34.08565 | 74.80555 | 2630.66 |
| pondicherry | Puducherry | 11.93381 | 79.82979 | 15.59 |
| andaman | Port Blair | 11.66613 | 92.74635 | 5.87 |
| bangkok | Bangkok | 13.75398 | 100.50144 | 4.48 |
| phuket | Phuket | 7.89059 | 98.3981 | 10.57 |
| bali | Denpasar | -8.65 | 115.21667 | 313.73 |
| dubai | Dubai | 25.07725 | 55.30927 | 20.89 |
| singapore | Singapore | 1.28967 | 103.85007 | 25.8 |
| kuala-lumpur | Kuala Lumpur | 3.1412 | 101.68653 | 231.94 |
| vietnam | Hanoi | 21.0245 | 105.84117 | 87.73 |
| colombo | Colombo | 6.93548 | 79.84868 | 123.66 |
| kathmandu | Kathmandu | 27.70169 | 85.3206 | 1269.39 |
| london | London | 51.50853 | -0.12574 | 73.15 |
| paris | Paris | 48.85341 | 2.3488 | 92.41 |
| tokyo | Tokyo | 35.6895 | 139.69171 | 38.67 |
| maldives | Male | 4.17521 | 73.50916 | 0.01 |
| hong-kong | Hong Kong | 22.27832 | 114.17469 | 53.17 |
| istanbul | Istanbul | 41.01384 | 28.94966 | 59.56 |

For the six destinations that are a region, island group or country (Goa, Kerala, Andaman, Bali, Vietnam,
Maldives) the climate is that of the gateway city's cell only. Vietnam in particular is Hanoi's climate, which is
nothing like the south's.

### How to regenerate

```
node scripts/travel/build-climate.mjs
```

Needs Node 22 or later and internet access; no packages. It takes about two minutes (30 requests, 3 seconds apart,
15 second timeout, 2 retries). The file is written only if every destination was fetched and every check passes. A
second run on the same day produced an identical file. Re-run yearly (document 02, section 8): the averaging period
rolls forward, so the numbers change slightly. After a run, update the version, period, date and tables above from
what the script prints.

## Public holidays (`holidays.csv`, python-holidays)

`holidays.csv` (501 rows) is generated. Do not edit it by hand and do not type in a date: change the script and
run it again. It contains no price. **A holiday is only ever shown as "may be busier". It never changes a price.**

| | |
|---|---|
| Library | python-holidays (`holidays` on PyPI), <https://github.com/vacanza/holidays> |
| Pinned version | `0.109` (released 2026-11-17), wheel `holidays-0.109-py3-none-any.whl` |
| Licence | MIT. The notice is in `THIRD_PARTY_NOTICES.md` at the repository root |
| Generated on | 2026-11-30 |
| Dates covered | 2026-12-01 to 2028-12-31 (December 2026, all of 2027, all of 2028) |
| Run with | Pyodide 314.0.8 (Python 3.14.2 as WebAssembly) under Node; no Python is installed |
| Script | `scripts/travel/build-holidays.mjs` |

No hosted holiday service (Nager.Date or any other) is used.

### What was asked of the library

The same for all fifteen countries: `categories=("public",)`, no subdivision, `language="en_US"`, and the library's
default `observed=True`. When several holidays fall on one day each gets its own row.

| Country | Category used | Categories the library has but were NOT used | Subdivisions |
|---|---|---|---|
| IN India | public | government, optional, optional_women | 36 available, none used: the nationwide public set, no state holidays |
| TH Thailand | public | armed_forces, bank, government, school, workday | none |
| ID Indonesia | public | government | none |
| AE United Arab Emirates | public | government, optional | none |
| SG Singapore | public | | none |
| MY Malaysia | public | | 16 available, none used: nationwide only |
| VN Vietnam | public | | none |
| LK Sri Lanka | public | bank, government, workday | none |
| NP Nepal | public | workday | none |
| GB United Kingdom | public | | 4 available, none used: **the UK-wide set, not the England set** |
| FR France | public | school | 17 available, none used: metropolitan France |
| JP Japan | public | bank | none |
| MV Maldives | public | | none |
| HK Hong Kong | public | optional | none |
| TR Türkiye | public | half_day | none |

### Rows per country

| Country | December 2026 | 2027 | 2028 | Total | Tentative |
|---|---|---|---|---|---|
| IN | 1 | 19 | 19 | 39 | 8 |
| TH | 8 | 30 | 29 | 67 | 0 |
| ID | 1 | 18 | 17 | 36 | 11 |
| AE | 2 | 12 | 12 | 26 | 18 |
| SG | 1 | 12 | 12 | 25 | 6 |
| MY | 1 | 15 | 14 | 30 | 9 |
| VN | 0 | 15 | 16 | 31 | 0 |
| LK | 2 | **0** | **0** | 2 | 0 |
| NP | 2 | 35 | 35 | 72 | 4 |
| GB | 3 | 8 | 7 | 18 | 0 |
| FR | 1 | 11 | 11 | 23 | 0 |
| JP | 0 | 17 | 16 | 33 | 0 |
| MV | 0 | 18 | 18 | 36 | 26 |
| HK | 2 | 15 | 18 | 35 | 0 |
| TR | 0 | 14 | 14 | 28 | 0 |
| **All** | 24 | 239 | 238 | **501** | 82 |

### Columns

- `name`: the library's `en_US` name, at most 120 characters.
- `tentative`: `true` where the library marks the date as estimated. It does that by adding its "estimated" label
  to the name ("Eid al-Fitr (estimated)"); the script reads the label from the library, sets `tentative` and
  removes the marker ("Eid al-Fitr (observed, estimated)" becomes "Eid al-Fitr (observed)", tentative). Otherwise
  `false`.
- Substitute days are the library's own rows and keep its wording: "(observed)", "(in lieu)" for Thailand,
  "Substitute Holiday" for Japan.
- `source_slug`: `python-holidays` for every row.
- No duplicate of (`country_code`, `holiday_date`, `name`).

### Caveats (document 02, section 4)

- **Tentative dates.** Holidays set by a moon sighting (Eid al-Fitr, Eid al-Adha, Islamic New Year, the Prophet's
  Birthday, Ashura and others) are calculated in advance and can move by a day when the authority announces them.
  Show a tentative date as approximate.
- **`tentative = false` does not mean confirmed by a government.** It only means the library did not label the date
  as estimated. In this run Türkiye's and Thailand's lunar holidays for 2027 and 2028, and Singapore's, Malaysia's
  and Indonesia's Islamic holidays for 2027, carry no estimated label. Those are the library's own tables and were
  not checked against an official list here.
- **Sri Lanka has no rows for 2027 or 2028.** Version 0.109 of the library returns nothing for those years (its Sri
  Lanka data appears to stop at 2026). The gap is left empty: no other source was substituted and nothing was typed
  in. It is listed in `KNOWN_GAPS` in the script, which reports it on every run and fails if any other country-year
  comes back empty. Until a newer version covers it, the app has no holiday information for Colombo after December
  2026.
- **Weaker coverage for Thailand, the Maldives and the coming year.** Thailand's cabinet adds special and bridge
  holidays during the year, which no library can know in advance; the Maldives' set is almost entirely
  moon-dependent (26 of its 36 rows are tentative); and for every country the further-out year (2028) is the least
  reliable.
- **United Kingdom: UK-wide set.** With no subdivision the library returns only the holidays shared by England,
  Wales, Scotland and Northern Ireland. Easter Monday and the late-August bank holiday, which England has, are
  therefore **not** in the file. Asking for the England set instead is a one-line change (`subdiv="ENG"`); it was
  not done because the instruction was the UK-wide set where the library allows it.
- **India: the library's nationwide "public" set**, which is wider than the three national holidays and is the
  library's reading of the central list. **Checking it against the official DoPT holiday memorandum is mandatory
  every year** (the list for the next year appears around July). That check has not been done for this file.
- GOV.UK bank holidays and the Hong Kong and France official lists are the references for checking those countries
  (document 02, section 4). Not done for this file.
- **Regenerate and check every year** (document 02, section 8), with a newer pinned version of the library.
- One oddity as generated: Thailand shows three names on 5 December and three "(in lieu)" rows on the following
  Monday. They are one public holiday under three names, as the library lists it.

### How to regenerate

Pyodide is not a dependency of this repository and must not be added to its `package.json`. Use a throwaway folder
outside the repository and run the script from inside that folder:

```
mkdir holidays-build
cd holidays-build
npm init -y
npm install pyodide@314.0.8
node <path to repository>/scripts/travel/build-holidays.mjs
```

Needs Node 22 or later and internet access. The script resolves `pyodide` from the folder it is run in (it refuses
to use a copy inside the repository), Pyodide downloads micropip and python-dateutil from its CDN, and micropip
downloads the pinned `holidays` wheel from PyPI. The file is written only if every check passes; a second run
produced an identical file. To move to a newer library version change `HOLIDAYS_VERSION` in the script, run it,
read the report, and update this section, `KNOWN_GAPS` and `THIRD_PARTY_NOTICES.md` (the copyright lines can
change between versions).

### Rows withheld

Manali, Shimla and Srinagar have no climate rows in `seasonal.csv`. The NASA POWER grid cell for each sits at a very different height from the town, so the values were clearly wrong (Manali far too cold, Shimla far too warm). They are left out until a station-based source is checked; the app shows no climate note for them.
