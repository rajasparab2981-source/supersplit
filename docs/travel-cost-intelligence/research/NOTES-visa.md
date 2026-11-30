# Visa and entry rules: research notes (Indian ordinary passport, tourism)

Read on **2026-11-30**. Every row in `visa.csv` and `parts/benchmarks-entry-levies.csv` is unverified until a person
confirms it against the official page.

## How the pages were read

- Two tools were used. "Browser" means the page was loaded in a real browser and the visible text was read, with
  collapsed sections (accordions, tabs) opened where a visitor would open them. "Fetch" means a fetch tool loaded the
  page and returned a summary; that is one step further from the screen, so those rows deserve a person's look first.
- No sign-up, log-in or form submission was made. No figure comes from an agent, blog, news site or aggregator.
  Search results were used only to find official addresses; each address was then opened.
- "Document 02" below is `docs/travel-cost-intelligence/02-data-sources-and-licences.md`, section 7.
- Files were generated with LF line endings to match the existing CSVs in this folder.

## Per country

### Thailand (1 row)
- Fetch: `https://newdelhi.thaiembassy.org/en/page/visa` – Indian ordinary passports, tourism, 30 days, effective
  15 September 2026, "until further announcement".
- Fetch: the embassy's notice of 15 Sep 2026 (`/en/content/the-revision-of-thailand-s-visa-exemption-and-voa`) –
  30 days for tourism from 15 September 2026; this notice itself has no "until further announcement" wording.
- Browser: `https://tdac.immigration.go.th/arrival-card/` – all passengers must complete the arrival card, 3 days
  in advance. "No fees required" appears in the page title, not in the body text.
- Not confirmed: visa-on-arrival details. The fetch summary mentioned tourist visa prices on the embassy page (single
  and multiple entry, in INR); they were not recorded because the exemption is the default route and I did not see
  them myself.
- Against document 02: same.
- Time-limited: no end date; "until further announcement".

### Indonesia (1 row) and the Bali levy (1 benchmark row)
- Browser: `https://www.imigrasi.go.id/wna/daftar-visa-indonesia/B1` (Indonesian) – B1 visa on arrival, IDR 500,000
  for 30 days, single entry, extendable once to 60 days in total, e-VOA valid 90 days from issue, verification fee 0.
- Browser: `https://evisa.imigrasi.go.id/` – arrival card required within 3 days before arrival.
- Browser: `https://allindonesia.imigrasi.go.id/` – arrival card site. Nothing on the page says it is free.
- Browser: `https://lovebali.baliprov.go.id/` – Tourist Levy IDR 150,000, "levy for the international tourist".
- Not confirmed: **that India is on the visa-on-arrival country list** (the fee page speaks of "countries subject to
  visa on arrival" and the list page was not opened; the e-visa site's chooser would have needed a form step).
  That the arrival card is free. Who is exempt from the Bali levy and whether it is once per visit.
- Against document 02: same (IDR 500,000; 30 days; levy IDR 150,000).

### United Arab Emirates (3 rows)
- Browser: GDRFA Dubai, "Issuance of a single-entry tourist visa" – 30 days AED 200, 60 days AED 300, plus VAT 5 %;
  no security deposit; extra fees only when the person is already inside the UAE; "total amount may vary"; only
  accredited tourism offices can issue it.
- Stored fees are **computed**: 200 × 1.05 = 210.00 and 300 × 1.05 = 315.00. The page does not print the totals.
- Browser: GDRFA "Visa for Citizens of Certain Countries Resident Outside the UAE" – nationals of India (and six
  other countries) holding a visa or residence permit valid 6 months from the USA, EU member states, UK, Singapore,
  Japan, South Korea, Australia, New Zealand or Canada; 14 days, extendable once; entry within 30 days of issue.
  **The Fees section of this page is empty.** The page also carries a line "60 days, not extendable" without saying
  which case it covers.
- Browser: older GDRFA page "Visa on arrival for citizens of the Republic of India residing in (America, Britain,
  European Union)" – Fees shows only "253", with no currency and no breakdown. Not stored.
- Not confirmed: the fee for the conditional route; what sponsors add; rules for emirates other than Dubai (ICP).
- Against document 02: same (AED 200 + 5 % VAT; nine issuers). New: the 60-day row.

### Singapore (1 row)
- Fetch: ICA visa requirements page – India needs an entry visa; apply through an authorised visa agent or a mission.
  No fee on that page.
- Browser: ICA's India detail page (`/visitor/visitor_entryvisa/visa-detail-page/india`) showed a **maintenance
  notice** today, so ICA's own fee could not be read.
- Browser: `https://new-delhi.mfa.gov.sg/consular-services/visa-information/` (High Commission in New Delhi) – visa
  processing fee INR 2100 per application; authorised visa agents are permitted to charge a service fee of Rs 1300 on
  top. Length of stay is decided at the checkpoint.
- Fetch: ICA SG Arrival Card page – submitting it is free; within 3 days before arrival.
- Fetch: ICA terms of use – links only to the home page and only after written notice; other links, framing, caching
  and any monitoring or copying of pages need written permission.
- **Differs from document 02**, which has S$30. The row stores what the mission in India states in rupees
  (INR 2100 + INR 1300). A search result suggested the Chennai consulate page words the fee differently (S$30 plus a
  smaller agent fee); that page was not opened.
- Link policy: `name_only` for both Singapore sources. The mfa.gov.sg terms were not read; the stricter choice is used.

### Malaysia (2 rows)
- Browser: `imi.gov.my` "Visa Requirement by Country" – India: visa exempt until 31 December 2026.
- Browser: `https://malaysiavisa.imi.gov.my/` – notice dated 17 Nov 2026: the exemption for Indian nationals ends;
  a visa is required for entry from 1 January 2027; applications open on MyVISA from 1 December 2026.
- Browser: `https://malaysiavisa.imi.gov.my/faq` (page says last updated 11 November 2026) – exemption runs
  1 December 2023 to 31 December 2026 (single-entry social visits); visa fee "based on nationality"; processing
  charge RM105.00; convenience charge 0.8 % and 1.7 % of the transaction for card / e-wallet payments (the table
  does not make clear which rate belongs to which method); multiple-entry visas limited since 1 September 2026.
- Browser: `imi.gov.my` "Visa Fees" – India: RM 50.00 (single/multiple entry visa). The page carries no date.
- Not confirmed: the permitted stay, both under the exemption and under the eVISA (the FAQ says it depends on
  nationality). That MDAC is free (neither the MDAC site nor imi.gov.my says so on the pages read), so no free-form
  note. That RM 50 is what MyVISA will actually charge Indians from December (the portal shows it only inside the
  application).
- Against document 02: same (RM 50 + RM 105 + card/wallet charge; change on 1 January 2027).
- Time-limited: **exemption ends 31 December 2026**; applications for 2027 travel open 1 December 2026, so a person
  can see the real checkout figures from tomorrow.

### Vietnam (2 rows)
- Browser: `https://evisa.gov.vn/` – e-visa valid for a maximum of 90 days, single or multiple entry; USD 25 single,
  USD 50 multiple; fee not refunded if refused; a pre-arrival form is recommended (not required).
- Not confirmed: the page is general and does not name India; the list of visa-exempt nationalities was not opened.
- Against document 02: same.

### Sri Lanka (1 row)
- Fetch: `https://www.eta.gov.lk/slvisa/visainfo/fees.jsp?locale=en_US` – from 25 May 2026 nationals of 40 countries
  including India get a 30-day tourist ETA free of charge. The page still lists the paid rates (South Asian countries
  USD 20; on arrival USD 25) for other cases.
- Not confirmed: number of entries for the free ETA; any end date.
- Against document 02: same.
- `entry_mode` is `e_visa` with fee 0. `free_registration` would also be defensible; lead to decide.

### Nepal (1 row)
- Browser: `https://tia.immigration.gov.np/arrival-information` (Tribhuvan airport immigration office) – Indian
  citizen: no visa required; passport or Voter ID card; minors: birth certificate.
- Browser: the Department's own pages (`/visa-information`, `/visa-fees-and-documents`, `/visa-exemption`, `/faq`)
  do not mention Indian nationals. They list the general on-arrival tourist fees (15 days USD 30, 30 days USD 50,
  90 days USD 125), which do not apply to this row.
- The Nepal embassy's visa page (New Delhi) has an invalid certificate and was not read.
- Not confirmed: documents accepted at land crossings; any limit on length of stay.
- Against document 02: same. Fee is left empty (no fee stated), not 0.

### United Kingdom (4 rows)
- Fetch: `https://www.gov.uk/standard-visitor/apply-standard-visitor-visa` – Standard Visitor £135 (6 months);
  long-term 2 years £506, 5 years £903, 10 years £1,128 (6 months per visit). No visa application centre charge is
  mentioned.
- Browser: Immigration Rules, Appendix Visitor: Visa national list – India is listed.
- The "Check if you need a UK visa" tool needs an answer to a further question and was not used.
- Against document 02: £135 same. New: the three long-term rows. `stay_days` 180 stands for "6 months".

### France (1 row)
- Browser: `https://france-visas.gouv.fr/en/faq` – application fee €90 short stay, €99 long stay; reductions or
  exemptions for some applicants (children among them); not refunded.
- Browser: `https://france-visas.gouv.fr/en/inde` – fees are collected in rupees at the chancery rate; VFS basic
  service fees exist; no amount shown.
- Browser: the site footer states content is under "licence etalab-2.0".
- The fee-table document (`/documents/d/france-visas/frais-de-visa-anglais`) refused the fetch tool.
- Not confirmed: the VFS service fee amount; on a France-Visas page, that Indian nationals need a visa (the wizard
  was not used); the page's last-update date, which the credit line needs.
- Against document 02: same.

### Japan (1 row)
- Browser: `https://www.in.emb-japan.go.jp/itpr_en/visa.html` – "VISA fee (from 1 July 2026)", Indian nationals,
  single or multiple visa 500 INR; VFS service fee also charged; applications through VFS.
- Not confirmed: VFS fee amount; length of stay.
- Against document 02: same. Document 02 asks for a re-check by March 2027.

### Maldives (1 row)
- Browser: `https://www.immigration.gov.mv/visa/tourist-visa` (shows "updated 10/09/2026") – tourist visa granted on
  arrival, no pre-approval; Traveller Declaration (IMUGA) within 96 hours before arrival, submission free of charge.
  No fee and no length of stay for the visa are stated.
- Against document 02: same.

### Hong Kong (1 row)
- Fetch: Immigration Department pre-arrival registration page – required for Indian nationals, free of charge,
  14 days per visit, registration valid 6 months for multiple visits.
- Against document 02: same. Fee 0 is stored with HKD only because a zero needs a currency.

### Turkey (2 rows)
- Fetch: `https://www.mfa.gov.tr/visa-information-for-foreigners.en.mfa` – ordinary passport holders need a visa;
  those with a valid Schengen, USA, UK or Ireland visa or residence permit may get a single-entry e-Visa valid one
  month, subject to further conditions the page does not list. No fee; the page points to a separate fee document.
- `https://www.evisa.gov.tr/en/info/` gave only navigation to the fetch tool. In the browser its FAQ address ended
  on a different site (dtvgroup.com.tr), so nothing was taken from it.
- Against document 02: same (no fee stored).
- The default row has `has_unquantified_extra = true` with no fee. If the app would render that as "at least" with
  nothing after it, the lead may prefer `false`; the note says why it is set.

## Needs a person's check before verification

1. **Singapore fee**: INR 2100 + INR 1300 (mission in India) against document 02's S$30. Re-read ICA's India page
   when it is back from maintenance and decide which figure the app shows. Compare the three Indian mission pages.
2. **Malaysia from 1 January 2027**: start an application on MyVISA after 1 December 2026 far enough to see the fee
   breakdown for India (visa fee RM 50?), the surcharge per payment method, and the stay granted.
3. **Malaysia exemption** and **MDAC**: permitted stay; whether an official page says MDAC is free.
4. **Indonesia**: confirm India on the visa-on-arrival list; whether the arrival card is stated as free.
5. **UAE**: the 210.00 and 315.00 totals are computed; confirm VAT applies to the whole fee. Fee for the conditional
   route (new page: empty; old page: bare "253").
6. **Rows read through the fetch tool only** (Thailand, Sri Lanka, United Kingdom fee table, Hong Kong, Turkey): look
   at the page.
7. **Turkey**: open the Ministry's fee document; check the e-Visa site by hand.
8. **France**: VFS service fee; the page's last-update date for the credit line.
9. **Link policies**: only ICA's terms were read. Every other new source is `home_page_only` (Singapore's mission:
   `name_only`) as the cautious default.
10. **Nepal**: documents for land crossings.
