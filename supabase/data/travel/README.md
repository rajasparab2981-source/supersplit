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
