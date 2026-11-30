#!/usr/bin/env node
// Builds the public-holiday table for the travel cost estimator from the
// MIT-licensed python-holidays library (https://github.com/vacanza/holidays),
// see THIRD_PARTY_NOTICES.md. No hosted holiday API is used.
//
// The library is Python. This script runs it inside Pyodide (Python compiled to
// WebAssembly) so no Python has to be installed. Pyodide is NOT a dependency of
// this repository and must not be added to its package.json. Install it in a
// throwaway folder outside the repository and run the script FROM that folder:
//
//   mkdir holidays-build && cd holidays-build
//   npm init -y
//   npm install pyodide@314.0.8
//   node <path to repository>/scripts/travel/build-holidays.mjs
//
// The script resolves "pyodide" from the current working directory, never from
// the repository's node_modules. It needs Node 22+ and internet access: Pyodide
// downloads micropip and python-dateutil from its CDN, and micropip downloads
// the pinned pure-Python wheel of `holidays` from PyPI.
//
// Pinned versions (change them here, run, read the report, update the README):
const HOLIDAYS_VERSION = '0.109'; // PyPI `holidays`, released 2026-11-17
// Pyodide used for the committed file: 314.0.8 (Python 3.14.2).
//
// Writes supabase/data/travel/holidays.csv:
//   country_code,holiday_date,name,tentative,source_slug
// Nothing is written unless every check passes. If a date looks wrong it is
// what the library says: report it, do not edit the CSV. A holiday is shown as
// "may be busier" and never changes a price.

import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const COUNTRIES = ['IN', 'TH', 'ID', 'AE', 'SG', 'MY', 'VN', 'LK', 'NP', 'GB', 'FR', 'JP', 'MV', 'HK', 'TR'];
const YEARS = [2026, 2027, 2028];
const FROM = '2026-12-01';
const TO = '2028-12-31';
const SOURCE_SLUG = 'python-holidays';
const HEADER = ['country_code', 'holiday_date', 'name', 'tentative', 'source_slug'];
const MAX_NAME = 120;

// Country-years for which the pinned library version is known to return nothing.
// They are reported on every run and left EMPTY in the file: no other source is
// substituted and no date is typed by hand. Any gap NOT listed here fails the build.
// Remove an entry when a newer library version covers it.
const KNOWN_GAPS = new Set(['LK 2027', 'LK 2028']);

// What is asked of the library, for every country:
//   categories = ("public",)   national public holidays only; no bank, government,
//                              optional, school, half-day or workday categories
//   subdiv     = None          no state, province or nation subdivision. For India this
//                              is the nationwide set; for GB it is the set common to the
//                              whole UK (not the England set).
//   language   = "en_US"       the library's English names
//   observed   = True          the library default; substitute days appear as "(observed)"
// A date the library marks as estimated (it appends its "estimated" label to the
// name, e.g. Islamic-calendar holidays) becomes tentative = true and the marker
// is removed from the name.
const PYTHON = `
import json, re
from datetime import date
import holidays

def build(countries, years, start, end):
    start, end = date.fromisoformat(start), date.fromisoformat(end)
    rows, info = [], {}
    for code in countries:
        h = holidays.country_holidays(code, years=years, language="en_US", categories=("public",), observed=True)
        est = h.tr(h.estimated_label) if getattr(h, "estimated_label", None) else None
        obs_est = h.tr(h.observed_estimated_label) if getattr(h, "observed_estimated_label", None) else None
        obs = h.tr(h.observed_label) if getattr(h, "observed_label", None) else None
        info[code] = {
            "class": type(h).__name__,
            "categories_used": list(h.categories),
            "categories_supported": sorted(type(h).supported_categories),
            "subdivisions_available": len(type(h).subdivisions),
            "default_language": type(h).default_language,
            "estimated_label": est,
            "observed_estimated_label": obs_est,
            "observed_label": obs,
        }
        for d in sorted(h.keys()):
            if d < start or d > end:
                continue
            for name in h.get_list(d):
                rows.append({"country_code": code, "holiday_date": d.isoformat(), "raw_name": name})
    return json.dumps({"version": holidays.__version__, "info": info, "rows": rows})
`;

// "%s (estimated)" -> a function that recognises the label and returns the bare name, or null.
function matcher(label) {
  if (!label || !label.includes('%s')) return () => null;
  const [before, after] = label.split('%s');
  return (name) => (name.startsWith(before) && name.endsWith(after) && name.length > before.length + after.length
    ? name.slice(before.length, name.length - after.length)
    : null);
}

async function main() {
  // Resolve Pyodide from the folder the script is run in, not from the repository.
  const requireFromCwd = createRequire(join(process.cwd(), 'noop.js'));
  let pyodidePath;
  try {
    pyodidePath = requireFromCwd.resolve('pyodide');
  } catch {
    throw new Error('pyodide is not installed in the current folder. See the header of this script for the two commands.');
  }
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  if (pyodidePath.toLowerCase().startsWith(repoRoot.toLowerCase())) {
    throw new Error('pyodide was resolved inside the repository. Run this script from a throwaway folder outside it.');
  }
  const pyodideVersion = requireFromCwd('pyodide/package.json').version;
  const pyodideModule = await import(pathToFileURL(pyodidePath).href);
  const loadPyodide = pyodideModule.loadPyodide ?? pyodideModule.default?.loadPyodide;
  if (typeof loadPyodide !== 'function') throw new Error(`no loadPyodide export in ${pyodidePath}`);

  const quiet = () => {};
  const py = await loadPyodide({ stdout: quiet, stderr: quiet });
  await py.loadPackage('micropip', { messageCallback: quiet });
  await py.pyimport('micropip').install(`holidays==${HOLIDAYS_VERSION}`);
  py.runPython(PYTHON);
  const build = py.globals.get('build');
  const result = JSON.parse(build(py.toPy(COUNTRIES), py.toPy(YEARS), FROM, TO));
  const pythonVersion = py.runPython('import sys; sys.version.split()[0]');

  const problems = [];
  const gaps = [];
  if (result.version !== HOLIDAYS_VERSION) problems.push(`library reports version ${result.version}, expected ${HOLIDAYS_VERSION}`);

  const seen = new Set();
  const rows = [];
  for (const r of result.rows) {
    const info = result.info[r.country_code];
    let name = r.raw_name;
    let tentative = false;
    const bareObservedEstimated = matcher(info.observed_estimated_label)(name);
    const bareEstimated = matcher(info.estimated_label)(name);
    if (bareObservedEstimated !== null && info.observed_label) {
      name = info.observed_label.replace('%s', bareObservedEstimated);
      tentative = true;
    } else if (bareEstimated !== null) {
      name = bareEstimated;
      tentative = true;
    }
    name = name.trim();
    if (/estimated/i.test(name)) problems.push(`${r.country_code} ${r.holiday_date}: "estimated" still in the name "${name}"`);
    if (name.length < 1 || name.length > MAX_NAME) problems.push(`${r.country_code} ${r.holiday_date}: name length ${name.length}`);
    if (/[^\x20-\x7E -ɏ‘’]/.test(name)) problems.push(`${r.country_code} ${r.holiday_date}: name is not in Latin letters: "${name}"`);
    const key = `${r.country_code}|${r.holiday_date}|${name}`;
    if (seen.has(key)) continue; // the same holiday listed twice for one day
    seen.add(key);
    rows.push({ country_code: r.country_code, holiday_date: r.holiday_date, name, tentative: String(tentative), source_slug: SOURCE_SLUG });
  }
  rows.sort((a, b) => COUNTRIES.indexOf(a.country_code) - COUNTRIES.indexOf(b.country_code)
    || a.holiday_date.localeCompare(b.holiday_date) || a.name.localeCompare(b.name));

  // ---------- Report ----------
  console.log(`python-holidays ${result.version} on Pyodide ${pyodideVersion} (Python ${pythonVersion})`);
  console.log(`Dates kept: ${FROM} to ${TO}\n`);
  console.log('country  2026(Dec)  2027  2028  total  tentative  categories used (supported) / subdivisions available');
  for (const code of COUNTRIES) {
    const mine = rows.filter((r) => r.country_code === code);
    const n = (y) => mine.filter((r) => r.holiday_date.startsWith(String(y))).length;
    const info = result.info[code];
    console.log(
      `${code}       ${String(n(2026)).padStart(9)}  ${String(n(2027)).padStart(4)}  ${String(n(2028)).padStart(4)}  ${String(mine.length).padStart(5)}  `
      + `${String(mine.filter((r) => r.tentative === 'true').length).padStart(9)}  ${info.categories_used.join('+')} (${info.categories_supported.join(', ')}) / ${info.subdivisions_available}`,
    );
    for (const y of [2027, 2028]) {
      if (n(y) > 0 && KNOWN_GAPS.has(`${code} ${y}`)) problems.push(`${code} ${y} is listed in KNOWN_GAPS but the library now returns holidays: remove it from the list`);
      if (n(y) > 0) continue;
      if (KNOWN_GAPS.has(`${code} ${y}`)) gaps.push(`${code} ${y}`);
      else problems.push(`${code}: the library returns no public holiday for ${y}`);
    }
  }
  console.log(`\nTotal rows: ${rows.length}`);
  if (gaps.length) console.log(`\nWARNING, known gaps (the library has no data; nothing was substituted): ${gaps.join(', ')}`);

  if (problems.length) {
    console.error(`\nFAILED: ${problems.length} problem(s). holidays.csv was NOT written:`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }

  const cell = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const csv = [HEADER, ...rows.map((r) => HEADER.map((k) => r[k]))].map((l) => l.map(cell).join(',')).join('\n') + '\n';
  const out = join(repoRoot, 'supabase', 'data', 'travel', 'holidays.csv');
  writeFileSync(out, csv, 'utf8');
  console.log(`\nholidays.csv: ${rows.length} rows written to ${out}`);
}

main().catch((err) => {
  console.error(`\nBuild failed: ${err.message}`);
  process.exit(1);
});
