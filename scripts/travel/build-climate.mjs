#!/usr/bin/env node
// Builds the monthly climate table for the travel cost estimator from the
// NASA POWER climatology point API (key-less). Required credit:
// NASA Langley Research Center POWER Project.
//
//   node scripts/travel/build-climate.mjs
//
// Reads supabase/data/travel/destinations.csv and cities.csv, makes ONE request
// per destination at its city's coordinates (3 second pause between requests),
// and writes supabase/data/travel/seasonal.csv (12 rows per destination).
// No dependencies; needs Node 22+ (fetch). Nothing is written unless every
// destination was fetched and every check passes.
//
// What is stored, and what is not:
//   mean_temp_c  = T2M (temperature at 2 metres, monthly mean), 1 decimal
//   rainfall_mm  = PRECTOTCORR (mm/day) x days in the month (February 28.25), 1 decimal
//   season_type and demand_level are left EMPTY: they are the owner's editorial notes.
//   T2M_MAX / T2M_MIN are NOT used (they are period extremes, not average highs and lows).
//
// Values are area averages on a coarse grid: hill stations and small islands
// are smoothed. If a value looks wrong it is what the API returned: report it,
// do not edit the CSV. Climate is context only and never changes a price.
//
// The script prints the API version, the climatology period and the coordinates
// used; copy them into supabase/data/travel/README.md after each run.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = 'https://power.larc.nasa.gov/api/temporal/climatology/point';
const PARAMETERS = 'T2M,PRECTOTCORR';
const COMMUNITY = 'AG';
const SOURCE_SLUG = 'nasa-power';
const USER_AGENT = 'reference-data-build'; // generic on purpose: no app, person or contact details
const TIMEOUT_MS = 15_000;
const RETRIES = 2;
const RETRY_PAUSE_MS = 5_000;
const PAUSE_BETWEEN_REQUESTS_MS = 3_000;

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAYS = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const HEADER = ['destination_slug', 'month', 'season_type', 'demand_level', 'mean_temp_c', 'rainfall_mm', 'climate_source_slug'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Minimal RFC 4180 reader (quoted cells, doubled quotes, commas and line breaks in quotes).
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (ch !== '\r') cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  const [header, ...body] = rows;
  return body.filter((r) => r.some((c) => c !== '')).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

async function fetchJson(url) {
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
      console.error(`  attempt ${attempt + 1} failed: ${err.message}`);
    }
  }
  throw new Error(`Could not download ${url}: ${lastError.message}`);
}

async function main() {
  const dataDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'supabase', 'data', 'travel');
  const destinations = parseCsv(readFileSync(join(dataDir, 'destinations.csv'), 'utf8'));
  const cities = new Map(parseCsv(readFileSync(join(dataDir, 'cities.csv'), 'utf8')).map((c) => [c.geonames_id, c]));

  const rows = [];
  const problems = [];
  const used = [];
  const versions = new Set();
  const periods = new Set();
  const fillValues = new Set();

  for (const [index, d] of destinations.entries()) {
    const city = cities.get(d.city_geonames_id);
    if (!city || city.latitude === '' || city.longitude === '') {
      problems.push(`${d.slug}: no city coordinates`);
      continue;
    }
    if (index > 0) await sleep(PAUSE_BETWEEN_REQUESTS_MS);
    const url = `${API}?parameters=${PARAMETERS}&community=${COMMUNITY}&longitude=${city.longitude}&latitude=${city.latitude}&format=JSON`;
    console.log(`${d.slug} (${city.name} ${city.latitude}, ${city.longitude})`);
    const json = await fetchJson(url);
    const p = json?.properties?.parameter;
    const h = json?.header ?? {};
    versions.add(`${h.api?.name ?? 'API'} ${h.api?.version ?? '(version not stated)'}`);
    // The climatology endpoint states its period in header.range, e.g.
    // "25-year Meteorological and Solar Monthly & Annual Climatologies (January 2001 - December 2025)".
    periods.add(`${h.range ?? '(period not stated)'}; data source ${(h.sources ?? []).join('+') || '(not stated)'}`);
    if (h.fill_value !== undefined) fillValues.add(Number(h.fill_value));
    const gridPoint = json?.geometry?.coordinates ?? [];
    used.push({ slug: d.slug, city: city.name, lat: city.latitude, lon: city.longitude, grid: gridPoint });
    if (!p?.T2M || !p?.PRECTOTCORR) { problems.push(`${d.slug}: response has no T2M / PRECTOTCORR`); continue; }
    MONTHS.forEach((key, i) => {
      const t = Number(p.T2M[key]);
      const r = Number(p.PRECTOTCORR[key]);
      const bad = (v) => !Number.isFinite(v) || fillValues.has(v) || v === -999;
      if (bad(t) || bad(r)) { problems.push(`${d.slug} month ${i + 1}: missing value (T2M ${p.T2M[key]}, PRECTOTCORR ${p.PRECTOTCORR[key]})`); return; }
      const rain = r * DAYS[i];
      if (t < -60 || t > 60) problems.push(`${d.slug} month ${i + 1}: temperature ${t} out of range`);
      if (rain < 0 || rain > 3000) problems.push(`${d.slug} month ${i + 1}: rainfall ${rain} out of range`);
      rows.push({
        destination_slug: d.slug,
        month: i + 1,
        season_type: '',
        demand_level: '',
        mean_temp_c: t.toFixed(1),
        rainfall_mm: rain.toFixed(1),
        climate_source_slug: SOURCE_SLUG,
      });
    });
  }

  if (rows.length !== destinations.length * 12) problems.push(`expected ${destinations.length * 12} rows, built ${rows.length}`);
  if (versions.size > 1) problems.push(`more than one API version in one run: ${[...versions].join('; ')}`);
  if (periods.size > 1) problems.push(`more than one climatology period in one run: ${[...periods].join('; ')}`);

  console.log(`\nAPI: ${[...versions].join('; ')}`);
  console.log(`Climatology period returned: ${[...periods].join('; ')}`);
  console.log(`Run on: ${new Date().toISOString().slice(0, 10)}`);
  console.log('\nCoordinates used (requested lat, lon -> point the API reports as lon, lat, elevation):');
  for (const u of used) console.log(`  ${u.slug}: ${u.lat}, ${u.lon} -> ${u.grid.join(', ')}`);

  if (problems.length) {
    console.error(`\nFAILED: ${problems.length} problem(s). seasonal.csv was NOT written:`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  const csv = [HEADER, ...rows.map((r) => HEADER.map((k) => r[k]))].map((l) => l.join(',')).join('\n') + '\n';
  writeFileSync(join(dataDir, 'seasonal.csv'), csv, 'utf8');
  console.log(`\nseasonal.csv: ${rows.length} rows written to ${dataDir}`);
}

main().catch((err) => {
  console.error(`\nBuild failed: ${err.message}`);
  process.exit(1);
});
