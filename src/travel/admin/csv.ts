// CSV for the travel DATA FILES (supabase/data/travel/*.csv).
//
// This is not the app's report export (src/lib/csv.ts). A data file must load
// back into the database exactly as it was written, so the writer here is
// PLAIN: no spreadsheet-formula guard, no byte-order mark, LF line ends, and
// quotes only where the format needs them. The reader is the same RFC 4180
// reader as scripts/travel/build-load-sql.mjs.

/** The ten kinds of data file, in the order they must be loaded, with their exact header names. */
export const FILE_KINDS = [
  'currencies', 'countries', 'cities', 'destinations', 'sources', 'benchmarks', 'observations', 'visa', 'seasonal', 'holidays',
] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export const FILE_COLUMNS: Readonly<Record<FileKind, readonly string[]>> = {
  currencies: ['code', 'name', 'minor_exponent', 'symbol'],
  countries: ['code', 'name', 'currency_code', 'secondary_currency_code', 'continent', 'visa_information_url', 'visa_link_policy'],
  cities: ['geonames_id', 'country_code', 'name', 'region', 'latitude', 'longitude', 'timezone', 'destination_type'],
  destinations: ['slug', 'name', 'kind', 'city_geonames_id', 'description', 'gateway_airport_iata', 'popular_months', 'tags', 'active'],
  sources: ['slug', 'name', 'source_type', 'url', 'licence', 'commercial_use_allowed', 'reuse_basis', 'attribution_text',
    'link_policy', 'reliability', 'licence_checked_at', 'notes'],
  benchmarks: ['destination_slug', 'category', 'subcategory', 'label', 'travel_style', 'unit_type', 'amount_low', 'amount_typical',
    'amount_high', 'currency_code', 'occupancy', 'applies_to', 'season_from', 'season_to', 'geo_scope', 'basis', 'source_slug',
    'source_url', 'valid_until', 'override_reason', 'internal_notes', 'observed_on', 'source_edition', 'source_effective_date'],
  observations: ['destination_slug', 'category', 'subcategory', 'label', 'travel_style', 'unit_type', 'basis', 'applies_to', 'occupancy',
    'amount', 'amount_low', 'amount_high', 'currency_code', 'source_slug', 'source_url', 'observed_on', 'season_from', 'season_to',
    'notes', 'source_edition', 'source_effective_date'],
  visa: ['destination_country', 'passport_country', 'entry_mode', 'visa_type', 'fee', 'processing_fee', 'other_mandatory_fee',
    'other_mandatory_fee_label', 'fee_currency', 'has_unquantified_extra', 'unquantified_extra_label', 'stay_days', 'entries',
    'validity_note', 'conditional', 'conditions_note', 'free_form_note', 'valid_from', 'valid_until', 'source_slug',
    'official_source_url', 'source_owner', 'link_policy', 'internal_notes', 'is_default'],
  seasonal: ['destination_slug', 'month', 'season_type', 'demand_level', 'mean_temp_c', 'rainfall_mm', 'climate_source_slug'],
  holidays: ['country_code', 'holiday_date', 'name', 'tentative', 'source_slug'],
};

export const isFileKind = (kind: string): kind is FileKind => (FILE_KINDS as readonly string[]).includes(kind);

/**
 * RFC 4180 text to records (lists of cells).
 * Handles quoted cells, doubled quotes, commas and line breaks inside quotes,
 * CRLF or LF line ends, an optional byte-order mark and a missing final line
 * end. Completely empty lines are skipped. Throws on a malformed quote.
 */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const records: string[][] = [];
  let record: string[] = [];
  let cell = '';
  let quoted = false;      // inside a quoted cell
  let wasQuoted = false;   // the current cell started with a quote
  let line = 1;
  const endCell = (): void => { record.push(cell); cell = ''; wasQuoted = false; };
  const endRecord = (): void => {
    // An empty line is skipped; a quoted empty cell ("") is a real one-cell record.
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
            throw new Error(`Line ${line}: there is text straight after a closing quote mark`);
          }
        }
      } else {
        if (ch === '\n') line++;
        cell += ch;
      }
    } else if (ch === '"') {
      if (cell !== '' || wasQuoted) throw new Error(`Line ${line}: a quote mark appears in the middle of a value`);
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
  if (quoted) throw new Error(`Line ${line}: a quoted value is never closed`);
  if (cell !== '' || wasQuoted || record.length > 0) endRecord();
  return records;
}

/** One cell, quoted only when the format needs it. Nothing is added or changed. */
function plainCell(value: unknown): string {
  const s = value == null ? '' : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Records to plain CSV text: LF line ends, one final line end, no byte-order mark, no formula guard. */
export function writeCsv(records: readonly (readonly unknown[])[]): string {
  // A record that is one empty cell is written as "" so it is not mistaken for an empty line.
  return records.map((r) => (r.length === 1 && (r[0] == null || r[0] === '') ? '""' : r.map(plainCell).join(',')) + '\n').join('');
}

/** A header and its rows (objects keyed by header name) to plain CSV text. A missing value is an empty cell. */
export function writeCsvObjects(columns: readonly string[], rows: readonly Record<string, unknown>[]): string {
  return writeCsv([columns, ...rows.map((r) => columns.map((c) => r[c] ?? ''))]);
}

export interface ParsedFile {
  ok: boolean;
  /** Header names as found in the file. */
  columns: string[];
  /** One object per data row, keyed by header name; every value is text ("" = no value). */
  rows: Record<string, string>[];
  /** Plain sentences saying what is wrong. Empty when ok. */
  problems: string[];
}

/**
 * Reads a data file's text and checks its header against what that kind of
 * file must contain. Column order does not matter; a missing or unexpected
 * column, a repeated header, or a row with the wrong number of values does.
 */
export function readDataFile(kind: string, text: string): ParsedFile {
  const bad = (problems: string[], columns: string[] = []): ParsedFile => ({ ok: false, columns, rows: [], problems });
  if (!isFileKind(kind)) return bad([`"${kind}" is not one of the data files.`]);

  let records: string[][];
  try { records = parseCsv(text); } catch (e) { return bad([`The file could not be read. ${(e as Error).message}.`]); }
  if (records.length === 0) return bad(['The file is empty: it has no header line.']);

  const columns = (records[0] ?? []).map((c) => c.trim());
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const c of columns) {
    if (c === '') problems.push('A column in the header line has no name.');
    else if (seen.has(c)) problems.push(`The column "${c}" appears twice in the header line.`);
    seen.add(c);
  }
  const expected = FILE_COLUMNS[kind];
  const missing = expected.filter((c) => !seen.has(c));
  const extra = columns.filter((c) => c !== '' && !expected.includes(c));
  if (missing.length) problems.push(`Missing column${missing.length === 1 ? '' : 's'}: ${missing.join(', ')}.`);
  if (extra.length) problems.push(`Column${extra.length === 1 ? '' : 's'} this kind of file does not have: ${extra.join(', ')}.`);
  if (problems.length) return bad(problems, columns);

  const rows: Record<string, string>[] = [];
  records.slice(1).forEach((cells, i) => {
    if (cells.length !== columns.length) {
      if (problems.length < 20) problems.push(`Row ${i + 1} has ${cells.length} value${cells.length === 1 ? '' : 's'}; the header line has ${columns.length}.`);
      return;
    }
    const row: Record<string, string> = {};
    columns.forEach((c, j) => { row[c] = cells[j] ?? ''; });
    rows.push(row);
  });
  if (problems.length) return bad(problems, columns);
  return { ok: true, columns, rows, problems: [] };
}
