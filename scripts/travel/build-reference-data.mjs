#!/usr/bin/env node
// Builds the currency and country reference files for the travel cost
// estimator from Unicode CLDR (Unicode License v3, see THIRD_PARTY_NOTICES.md).
//
//   node scripts/travel/build-reference-data.mjs
//
// Writes supabase/data/travel/currencies.csv and countries.csv, then checks
// them and prints a report. Exits 1 if a check fails (the files are still
// written so they can be inspected). No dependencies; needs Node 22+ (fetch).
//
// Nothing here is typed in by hand except the small, documented lists below.
// If a value looks wrong, it is what CLDR says: report it, do not edit the CSV.
// The CSVs contain no build date, so a re-run against the same tag is
// byte-for-byte identical.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------- Pinned source ----------
// https://github.com/unicode-org/cldr-json/releases/tag/49.0.0 (published 2026-10-22)
const CLDR_TAG = '49.0.0';
const BASE = `https://raw.githubusercontent.com/unicode-org/cldr-json/${CLDR_TAG}/cldr-json`;
const FILES = {
  currencyData: 'cldr-core/supplemental/currencyData.json',
  territories: 'cldr-localenames-full/main/en/territories.json',
  currencyNames: 'cldr-numbers-full/main/en/currencies.json',
  containment: 'cldr-core/supplemental/territoryContainment.json',
};
const USER_AGENT = 'splitpro-reference-data-build';
const TIMEOUT_MS = 15_000;
const RETRIES = 2;
const RETRY_PAUSE_MS = 2_000;

// ---------- SplitPro's own documented choices (not CLDR data) ----------

// Two-letter codes in CLDR's currency table that are not countries.
const NOT_A_COUNTRY = {
  EU: 'European Union (aggregate)',
  ZZ: 'Unknown Region (placeholder)',
};
// ISO 3166 "exceptionally reserved" codes that CLDR lists separately but that
// are parts of a country already in the file. GeoNames, which supplies the
// cities, files them under the parent code.
const PART_OF_ANOTHER_CODE = {
  AC: 'Ascension Island, part of SH',
  TA: 'Tristan da Cunha, part of SH',
  DG: 'Diego Garcia, part of IO',
  EA: 'Ceuta and Melilla, part of ES',
  IC: 'Canary Islands, part of ES',
  CP: 'Clipperton Island, part of FR',
  CQ: 'Sark, part of GG',
};
// Kept on purpose: XK (Kosovo) is a user-assigned code, but CLDR and GeoNames
// both treat it as a territory and it is a real destination.

// Editorial second currency. NOT from CLDR.
const SECONDARY_CURRENCY = {
  MV: 'USD', // the Maldives prices resorts in US dollars
};

// Always present even if no listed country used them.
const ALWAYS_CURRENCIES = ['USD', 'EUR'];

// public.currencies.minor_exponent only allows these.
const ALLOWED_EXPONENTS = new Set([0, 2, 3]);

const VISA_LINK_POLICY = 'name_only';

// ---------- Expectations checked after the build (task step 5) ----------
// Minor units follow CLDR's practical-use digits, not ISO 4217: IDR is 0 in CLDR (ISO says 2).
const EXPECT_CURRENCIES = {
  INR: 2, THB: 2, IDR: 0, AED: 2, SGD: 2, MYR: 2, VND: 0, LKR: 2, NPR: 2, GBP: 2,
  EUR: 2, JPY: 0, MVR: 2, HKD: 2, TRY: 2, USD: 2,
};
const EXPECT_COUNTRIES = {
  IN: 'INR', TH: 'THB', ID: 'IDR', AE: 'AED', SG: 'SGD', MY: 'MYR', VN: 'VND', LK: 'LKR',
  NP: 'NPR', GB: 'GBP', FR: 'EUR', JP: 'JPY', MV: 'MVR', HK: 'HKD', TR: 'TRY',
};

// ---------- Helpers ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(path) {
  const url = `${BASE}/${path}`;
  let lastError;
  for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
    if (attempt > 0) await sleep(RETRY_PAUSE_MS * attempt);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return JSON.parse(await res.text());
    } catch (err) {
      lastError = err;
      console.error(`  attempt ${attempt + 1} failed for ${path}: ${err.message}`);
    }
  }
  throw new Error(`Could not download ${url}: ${lastError.message}`);
}

// RFC 4180: quote a cell when it holds a comma, a quote or a line break.
const cell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (header, rows) =>
  [header, ...rows.map((r) => header.map((h) => r[h]))].map((line) => line.map(cell).join(',')).join('\n') + '\n';

// ---------- Build ----------
async function main() {
  console.log(`CLDR JSON tag ${CLDR_TAG}`);
  const [currencyJson, territoryJson, namesJson, containmentJson] = await Promise.all(
    [FILES.currencyData, FILES.territories, FILES.currencyNames, FILES.containment].map(fetchJson),
  );
  const regions = currencyJson.supplemental.currencyData.region;
  const fractions = currencyJson.supplemental.currencyData.fractions;
  const territoryNames = territoryJson.main.en.localeDisplayNames.territories;
  const currencyNames = namesJson.main.en.numbers.currencies;
  const containment = containmentJson.supplemental.territoryContainment;
  const cldrVersion = currencyJson.supplemental.version?._cldrVersion ?? '(not stated in file)';
  console.log(`CLDR version stated in currencyData.json: ${cldrVersion}`);

  // Continent: walk CLDR territoryContainment down from 001 (World). The five
  // children of 001 are the continents; a territory's continent is the one it
  // sits under. Keys with a "-status-" suffix and groupings (EU, UN...) are
  // alternative views of the same territories and are skipped.
  const continentOf = new Map();
  const walk = (code, continent) => {
    const node = containment[code];
    if (!node) {
      if (/^[A-Z]{2}$/.test(code)) continentOf.set(code, continent);
      return;
    }
    for (const child of node._contains) walk(child, continent);
  };
  for (const top of containment['001']._contains) walk(top, territoryNames[top]);

  // Current legal tender: no end date and not marked as non-tender.
  const today = new Date().toISOString().slice(0, 10);
  const datedInFuture = [];
  const currentTenders = (code) =>
    (regions[code] ?? []).flatMap((entry) => {
      const [currency, info] = Object.entries(entry)[0];
      if (info._from && info._from > today) datedInFuture.push(`${code} ${currency} from ${info._from}`);
      return info._to === undefined && info._tender !== 'false' ? [currency] : [];
    });
  const digitsOf = (currency) => Number((fractions[currency] ?? fractions.DEFAULT)._digits);

  const skipped = []; // { code, name, reason }
  const multiTender = []; // { code, name, tenders }
  const countries = [];
  for (const code of Object.keys(regions).sort()) {
    const name = territoryNames[`${code}-alt-short`] ?? territoryNames[code];
    const skip = (reason) => skipped.push({ code, name: name ?? '', reason });
    if (!/^[A-Z]{2}$/.test(code)) { skip('not a two-letter code'); continue; }
    if (NOT_A_COUNTRY[code]) { skip(`not a country: ${NOT_A_COUNTRY[code]}`); continue; }
    if (PART_OF_ANOTHER_CODE[code]) { skip(`sub-territory code: ${PART_OF_ANOTHER_CODE[code]}`); continue; }
    if (!continentOf.has(code)) { skip('not a territory under 001 in CLDR territoryContainment'); continue; }
    if (!name) { skip('no English name in CLDR'); continue; }
    const tenders = currentTenders(code);
    if (tenders.length === 0) { skip('no current legal-tender currency in CLDR'); continue; }
    const usable = tenders.filter((c) => ALLOWED_EXPONENTS.has(digitsOf(c)));
    if (usable.length === 0) {
      skip(`its only current currencies have unsupported minor units: ${tenders.map((c) => `${c} (${digitsOf(c)})`).join(', ')}`);
      continue;
    }
    if (tenders.length > 1) multiTender.push({ code, name, tenders, chosen: usable[0] });
    countries.push({
      code,
      name,
      currency_code: usable[0],
      secondary_currency_code: SECONDARY_CURRENCY[code] ?? '',
      continent: continentOf.get(code) ?? '',
      visa_information_url: '',
      visa_link_policy: VISA_LINK_POLICY,
      _tenders: tenders,
    });
  }

  // Currencies: every current tender of a listed country, plus USD and EUR.
  const wanted = new Set(ALWAYS_CURRENCIES);
  for (const c of countries) {
    for (const t of c._tenders) wanted.add(t);
    if (c.secondary_currency_code) wanted.add(c.secondary_currency_code);
  }
  const omittedCurrencies = [];
  const currencies = [];
  for (const code of [...wanted].sort()) {
    const digits = digitsOf(code);
    if (!ALLOWED_EXPONENTS.has(digits)) { omittedCurrencies.push(`${code} (minor units ${digits})`); continue; }
    const n = currencyNames[code];
    if (!n?.displayName) { omittedCurrencies.push(`${code} (no English name in CLDR)`); continue; }
    currencies.push({
      code,
      name: n.displayName,
      minor_exponent: digits,
      symbol: n['symbol-alt-narrow'] ?? n.symbol ?? '',
    });
  }
  const currencyCodes = new Set(currencies.map((c) => c.code));

  // ---------- Write ----------
  const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'supabase', 'data', 'travel');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'currencies.csv'), toCsv(['code', 'name', 'minor_exponent', 'symbol'], currencies), 'utf8');
  writeFileSync(
    join(outDir, 'countries.csv'),
    toCsv(
      ['code', 'name', 'currency_code', 'secondary_currency_code', 'continent', 'visa_information_url', 'visa_link_policy'],
      countries,
    ),
    'utf8',
  );

  // ---------- Report and checks ----------
  const problems = [];
  console.log(`\ncurrencies.csv: ${currencies.length} rows`);
  console.log(`countries.csv:  ${countries.length} rows`);

  console.log('\nBy continent:');
  const byContinent = {};
  for (const c of countries) byContinent[c.continent || '(none)'] = (byContinent[c.continent || '(none)'] ?? 0) + 1;
  for (const [k, v] of Object.entries(byContinent).sort()) console.log(`  ${k}: ${v}`);

  console.log(`\nCodes in CLDR's currency table left out of countries.csv (${skipped.length}):`);
  for (const s of skipped) console.log(`  ${s.code} ${s.name} - ${s.reason}`);

  console.log(`\nCurrencies left out (${omittedCurrencies.length}):`);
  for (const o of omittedCurrencies) console.log(`  ${o}`);

  console.log(`\nCountries with more than one current tender; the first usable one is used (${multiTender.length}):`);
  for (const m of multiTender) console.log(`  ${m.code} ${m.name}: ${m.tenders.join(', ')} -> ${m.chosen}`);

  console.log('\nSecondary-currency overrides (SplitPro editorial, not CLDR):');
  for (const [k, v] of Object.entries(SECONDARY_CURRENCY)) console.log(`  ${k} -> ${v}`);

  if (datedInFuture.length) {
    console.log(`\nWARNING: entries that start after today (${today}); they are treated as current because they have no end date:`);
    for (const d of datedInFuture) console.log(`  ${d}`);
  }

  // Shape checks against the database constraints.
  for (const c of currencies) {
    if (!/^[A-Z]{3}$/.test(c.code)) problems.push(`currency ${c.code}: bad code`);
    if (c.name.trim().length < 1 || c.name.length > 80) problems.push(`currency ${c.code}: name length`);
    if ([...c.symbol].length > 8) problems.push(`currency ${c.code}: symbol longer than 8`);
  }
  for (const c of countries) {
    if (c.name.trim().length < 1 || c.name.length > 80) problems.push(`country ${c.code}: name length`);
    if (!currencyCodes.has(c.currency_code)) problems.push(`country ${c.code}: currency ${c.currency_code} not in currencies.csv`);
    if (c.secondary_currency_code && !currencyCodes.has(c.secondary_currency_code)) {
      problems.push(`country ${c.code}: secondary currency ${c.secondary_currency_code} not in currencies.csv`);
    }
    if (c.continent.length > 40) problems.push(`country ${c.code}: continent longer than 40`);
  }
  for (const [list, label] of [[currencies, 'currency'], [countries, 'country']]) {
    const seen = new Set();
    for (const r of list) {
      if (seen.has(r.code)) problems.push(`duplicate ${label} ${r.code}`);
      seen.add(r.code);
    }
  }
  for (const k of Object.keys(SECONDARY_CURRENCY)) {
    if (!countries.some((c) => c.code === k)) problems.push(`override for ${k} but ${k} is not in countries.csv`);
  }

  console.log('\nExpected currencies and minor units:');
  for (const [code, digits] of Object.entries(EXPECT_CURRENCIES)) {
    const row = currencies.find((c) => c.code === code);
    const ok = row && row.minor_exponent === digits;
    console.log(`  ${ok ? 'ok  ' : 'DIFF'} ${code} expected ${digits}, CLDR ${row ? row.minor_exponent : 'missing'}`);
    if (!ok) problems.push(`currency ${code}: expected minor units ${digits}, got ${row ? row.minor_exponent : 'missing'}`);
  }
  console.log('\nExpected countries and currencies:');
  for (const [code, currency] of Object.entries(EXPECT_COUNTRIES)) {
    const row = countries.find((c) => c.code === code);
    const ok = row && row.currency_code === currency;
    console.log(`  ${ok ? 'ok  ' : 'DIFF'} ${code} expected ${currency}, CLDR ${row ? row.currency_code : 'missing'}`);
    if (!ok) problems.push(`country ${code}: expected ${currency}, got ${row ? row.currency_code : 'missing'}`);
  }

  if (problems.length) {
    console.error(`\nFAILED: ${problems.length} problem(s). Do not hand-edit the CSVs; report these:`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log(`\nAll checks passed. Files written to ${outDir}`);
}

main().catch((err) => {
  console.error(`\nBuild failed: ${err.message}`);
  process.exit(1);
});
