// Turns the reviewed travel data files into ONE SQL file that loads them.
//
//   node scripts/travel/build-load-sql.mjs [--data <folder>] [--out <file>]
//
// Reads every data file that exists in supabase/data/travel/ (currencies,
// countries, cities, destinations, sources, benchmarks, observations, visa,
// seasonal, holidays), and writes supabase/.temp/travel-load.sql (git-ignored).
//
// The SQL calls private.travel_load(kind, rows) once per file, in dependency
// order, inside a single transaction. If the loader refuses any file, the SQL
// raises an error that lists the rows at fault, and nothing at all is kept.
// Loading the same files twice is safe: the second run changes nothing.
//
// The load runs as the database owner (no actor), which is the one path that
// may carry benchmarks whose source is SplitPro research. Rows arrive
// unverified; a row the quality checks question is held for review beside the
// live figure. Exchange rates are NOT loaded here: they come from the rates
// job, and the first rate of each currency waits for an admin's cross-check.
//
// This script only WRITES a file. It never connects to a database. The
// database owner runs the result:  supabase db query -f supabase/.temp/travel-load.sql
// No dependencies: plain Node.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEFAULT_DATA_DIR = join(REPO, 'supabase', 'data', 'travel');
export const DEFAULT_OUT_FILE = join(REPO, 'supabase', '.temp', 'travel-load.sql');

/** The ten kinds in the order they must be loaded, with their file and exact header names. */
export const KINDS = [
  { kind: 'currencies', file: 'currencies.csv', columns: ['code', 'name', 'minor_exponent', 'symbol'] },
  { kind: 'countries', file: 'countries.csv',
    columns: ['code', 'name', 'currency_code', 'secondary_currency_code', 'continent', 'visa_information_url', 'visa_link_policy'] },
  { kind: 'cities', file: 'cities.csv',
    columns: ['geonames_id', 'country_code', 'name', 'region', 'latitude', 'longitude', 'timezone', 'destination_type'] },
  { kind: 'destinations', file: 'destinations.csv',
    columns: ['slug', 'name', 'kind', 'city_geonames_id', 'description', 'gateway_airport_iata', 'popular_months', 'tags', 'active'] },
  { kind: 'sources', file: 'sources.csv',
    columns: ['slug', 'name', 'source_type', 'url', 'licence', 'commercial_use_allowed', 'reuse_basis', 'attribution_text',
      'link_policy', 'reliability', 'licence_checked_at', 'notes'] },
  { kind: 'benchmarks', file: 'benchmarks.csv',
    columns: ['destination_slug', 'category', 'subcategory', 'label', 'travel_style', 'unit_type', 'amount_low', 'amount_typical',
      'amount_high', 'currency_code', 'occupancy', 'applies_to', 'season_from', 'season_to', 'geo_scope', 'basis', 'source_slug',
      'source_url', 'valid_until', 'override_reason', 'internal_notes', 'observed_on', 'source_edition', 'source_effective_date'] },
  { kind: 'observations', file: 'observations.csv',
    columns: ['destination_slug', 'category', 'subcategory', 'label', 'travel_style', 'unit_type', 'basis', 'applies_to', 'occupancy',
      'amount', 'amount_low', 'amount_high', 'currency_code', 'source_slug', 'source_url', 'observed_on', 'season_from', 'season_to',
      'notes', 'source_edition', 'source_effective_date'] },
  { kind: 'visa', file: 'visa.csv',
    columns: ['destination_country', 'passport_country', 'entry_mode', 'visa_type', 'fee', 'processing_fee', 'other_mandatory_fee',
      'other_mandatory_fee_label', 'fee_currency', 'has_unquantified_extra', 'unquantified_extra_label', 'stay_days', 'entries',
      'validity_note', 'conditional', 'conditions_note', 'free_form_note', 'valid_from', 'valid_until', 'source_slug',
      'official_source_url', 'source_owner', 'link_policy', 'internal_notes', 'is_default'] },
  { kind: 'seasonal', file: 'seasonal.csv',
    columns: ['destination_slug', 'month', 'season_type', 'demand_level', 'mean_temp_c', 'rainfall_mm', 'climate_source_slug'] },
  { kind: 'holidays', file: 'holidays.csv', columns: ['country_code', 'holiday_date', 'name', 'tentative', 'source_slug'] },
];

/**
 * RFC 4180 CSV to an array of records (arrays of strings).
 * Handles quoted cells, doubled quotes, commas and line breaks inside quotes,
 * CRLF or LF line ends, an optional byte-order mark and a missing final line end.
 * Lines that are completely empty are skipped. Throws on a malformed quote.
 */
export function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const records = [];
  let record = [];
  let cell = '';
  let quoted = false;        // inside a quoted cell
  let wasQuoted = false;     // the current cell started with a quote
  let line = 1;
  const endCell = () => { record.push(cell); cell = ''; wasQuoted = false; };
  const endRecord = () => {
    // A completely empty line is skipped; a quoted empty cell ("") is a real one-cell record.
    const blank = record.length === 0 && cell === '' && !wasQuoted;
    endCell();
    if (!blank) records.push(record);
    record = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else {
          quoted = false;
          const next = text[i + 1];
          if (next !== undefined && next !== ',' && next !== '\n' && next !== '\r') {
            throw new Error(`CSV line ${line}: text after a closing quote`);
          }
        }
      } else {
        if (ch === '\n') line++;
        cell += ch;
      }
    } else if (ch === '"') {
      if (cell !== '' || wasQuoted) throw new Error(`CSV line ${line}: a quote in the middle of an unquoted cell`);
      quoted = true;
      wasQuoted = true;
    } else if (ch === ',') {
      endCell();
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRecord();
      line++;
    } else {
      cell += ch;
    }
  }
  if (quoted) throw new Error(`CSV line ${line}: a quoted cell is never closed`);
  if (cell !== '' || wasQuoted || record.length > 0) endRecord();
  return records;
}

/**
 * CSV text to { columns, rows }, where each row is an object keyed by the header
 * names with string values ("" = no value). Throws when a record has a different
 * number of cells from the header, or a header name is empty or repeated.
 */
export function csvToObjects(text, name = 'file') {
  const records = parseCsv(text);
  if (records.length === 0) throw new Error(`${name}: the file is empty (no header row)`);
  const columns = records[0].map((c) => c.trim());
  const seen = new Set();
  for (const c of columns) {
    if (c === '') throw new Error(`${name}: a header name is empty`);
    if (seen.has(c)) throw new Error(`${name}: header "${c}" appears twice`);
    seen.add(c);
  }
  const rows = records.slice(1).map((cells, i) => {
    if (cells.length !== columns.length) {
      throw new Error(`${name}: data row ${i + 1} has ${cells.length} cells, the header has ${columns.length}`);
    }
    return Object.fromEntries(columns.map((c, j) => [c, cells[j]]));
  });
  return { columns, rows };
}

/** Read the data files that exist. Returns [{ kind, file, rows }] in load order. Throws on a wrong header. */
export function readDataFiles(dataDir = DEFAULT_DATA_DIR) {
  const out = [];
  for (const { kind, file, columns } of KINDS) {
    const path = join(dataDir, file);
    if (!existsSync(path)) continue;
    const parsed = csvToObjects(readFileSync(path, 'utf8'), file);
    const missing = columns.filter((c) => !parsed.columns.includes(c));
    const extra = parsed.columns.filter((c) => !columns.includes(c));
    if (missing.length || extra.length) {
      throw new Error(`${file}: the header does not match the data file contract`
        + (missing.length ? `; missing: ${missing.join(', ')}` : '')
        + (extra.length ? `; not expected: ${extra.join(', ')}` : ''));
    }
    out.push({ kind, file, rows: parsed.rows });
  }
  return out;
}

/** A dollar-quote tag that occurs nowhere in the given texts. */
function freeTag(base, texts) {
  for (let n = 0; ; n++) {
    const tag = n === 0 ? base : `${base}_${n}`;
    // Look for the bare tag, not just "$tag$": cautious, and it also rules out "$tag" + "$" split across pieces.
    if (!texts.some((t) => t.includes(tag))) return tag;
  }
}

/**
 * The SQL that loads the given files: [{ kind, file?, rows }] in load order.
 * One transaction and, inside it, ONE statement that does all the loading, so
 * a refusal undoes everything however the SQL is sent.
 */
export function buildLoadSql(files) {
  const known = KINDS.map((k) => k.kind);
  for (const f of files) {
    if (!known.includes(f.kind)) throw new Error(`Unknown kind "${f.kind}"`);
    if (!Array.isArray(f.rows)) throw new Error(`Rows for "${f.kind}" are not a list`);
  }
  const ordered = [...files].sort((a, b) => known.indexOf(a.kind) - known.indexOf(b.kind));
  const payloads = ordered.map((f) => JSON.stringify(f.rows));
  const jsonTag = freeTag('travel_rows', payloads);
  const bodyTag = freeTag('travel_load_body', payloads);

  const lines = [];
  lines.push('-- Loads the reviewed travel data files through private.travel_load.');
  lines.push('-- GENERATED by scripts/travel/build-load-sql.mjs. Do not edit; do not commit.');
  lines.push('-- All or nothing: if the loader refuses any file, an error lists the rows');
  lines.push('-- at fault and nothing is kept. Safe to run twice.');
  for (const f of ordered) lines.push(`--   ${f.kind}: ${f.rows.length} row(s)${f.file ? ` from ${f.file}` : ''}`);
  lines.push('');
  lines.push('begin;');
  lines.push('');
  lines.push('create temp table travel_load_report (step serial, kind text, ok boolean, processed integer, inserted integer,');
  lines.push('  updated integer, unchanged integer, retired integer, flagged integer) on commit drop;');
  lines.push('');
  lines.push(`do $${bodyTag}$`);
  lines.push('declare');
  lines.push('  res jsonb;');
  lines.push('  detail text;');
  lines.push('begin');
  ordered.forEach((f, i) => {
    if (f.rows.length === 0) {
      lines.push(`  -- ${f.kind}: the file has no rows; nothing to load.`);
      return;
    }
    lines.push(`  res := private.travel_load('${f.kind}', $${jsonTag}$${payloads[i]}$${jsonTag}$::jsonb);`);
    lines.push(`  if (res ->> 'ok') is distinct from 'true' then`);
    lines.push(`    select string_agg(case when e.v ->> 'message' ~ '^row [0-9]' then e.v ->> 'message'`);
    lines.push(`                           else 'row ' || coalesce(e.v ->> 'row', '?') || ': ' || coalesce(e.v ->> 'message', '?') end,`);
    lines.push(`                      E'\\n' order by e.n) filter (where e.n <= 50)`);
    lines.push(`      into detail from jsonb_array_elements(coalesce(res -> 'errors', '[]'::jsonb)) with ordinality as e(v, n);`);
    lines.push(`    raise exception E'Travel data load stopped at "${f.kind}": % row(s) refused. Nothing was loaded.\n%',`);
    lines.push(`      jsonb_array_length(coalesce(res -> 'errors', '[]'::jsonb)), coalesce(detail, res::text)`);
    lines.push(`      using errcode = '22023';`);
    lines.push('  end if;');
    lines.push('  insert into travel_load_report (kind, ok, processed, inserted, updated, unchanged, retired, flagged)');
    lines.push(`  values ('${f.kind}', true, (res ->> 'processed')::int, (res ->> 'inserted')::int, (res ->> 'updated')::int,`);
    lines.push(`          (res ->> 'unchanged')::int, (res ->> 'retired')::int, (res ->> 'flagged')::int);`);
  });
  lines.push(`end $${bodyTag}$;`);
  lines.push('');
  lines.push('select kind, ok, processed, inserted, updated, unchanged, retired, flagged from travel_load_report order by step;');
  lines.push('');
  lines.push('commit;');
  lines.push('');
  return lines.join('\n');
}

/** Read the data folder and write the SQL file. Returns { outFile, files: [{ kind, rows: n }] }. */
export function writeLoadSql({ dataDir = DEFAULT_DATA_DIR, outFile = DEFAULT_OUT_FILE } = {}) {
  const files = readDataFiles(dataDir);
  if (files.length === 0) throw new Error(`No data files found in ${dataDir}`);
  const sql = buildLoadSql(files);
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, sql, 'utf8');
  return { outFile, files: files.map((f) => ({ kind: f.kind, rows: f.rows.length })) };
}

// Run from the command line (not when imported by a test).
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  try {
    const result = writeLoadSql({
      dataDir: opt('--data') ? resolve(opt('--data')) : DEFAULT_DATA_DIR,
      outFile: opt('--out') ? resolve(opt('--out')) : DEFAULT_OUT_FILE,
    });
    for (const f of result.files) console.log(`${f.kind.padEnd(13)} ${String(f.rows).padStart(5)} row(s)`);
    console.log(`Wrote ${result.outFile}`);
    console.log('Nothing was sent to any database. The database owner runs that file.');
  } catch (e) {
    console.error(`Failed: ${e.message}`);
    process.exit(1);
  }
}
