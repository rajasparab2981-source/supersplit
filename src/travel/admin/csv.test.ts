// The data-file CSV reader and plain writer.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// The header lists in the loader script are the contract.
import { KINDS } from '../../../scripts/travel/build-load-sql.mjs';
import { FILE_COLUMNS, FILE_KINDS, parseCsv, readDataFile, writeCsv, writeCsvObjects } from './csv';

const DATA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'supabase', 'data', 'travel');

// Quotes, doubled quotes, commas and line breaks inside quotes, a formula-looking cell, non-ASCII text, empty cells.
const TRICKY = [
  'slug,name,notes',
  'plain,Simple name,',
  'comma,"Name, with a comma",x',
  'quote,"She said ""hello""",y',
  'newline,"Line one\nLine two",z',
  'formula,=SUM(A1:A2),-5',
  'unicode,Île-de-France ₹,@home',
  ',,',
  '',
].join('\n');

describe('parseCsv', () => {
  it('reads quoted cells, doubled quotes, and commas and line breaks inside quotes', () => {
    const rows = parseCsv(TRICKY);
    expect(rows).toHaveLength(8);
    expect(rows[2]).toEqual(['comma', 'Name, with a comma', 'x']);
    expect(rows[3]).toEqual(['quote', 'She said "hello"', 'y']);
    expect(rows[4]).toEqual(['newline', 'Line one\nLine two', 'z']);
    expect(rows[5]).toEqual(['formula', '=SUM(A1:A2)', '-5']);
    expect(rows[7]).toEqual(['', '', '']);
  });

  it('accepts a byte-order mark, CRLF line ends and a missing final line end', () => {
    expect(parseCsv('﻿a,b\r\n1,2\r\n3,"4\r\n5"')).toEqual([['a', 'b'], ['1', '2'], ['3', '4\r\n5']]);
    expect(parseCsv('a,b\r1,2')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('skips empty lines but keeps a quoted empty cell', () => {
    expect(parseCsv('a\n\n\nb\n')).toEqual([['a'], ['b']]);
    expect(parseCsv('a\n""\nb\n')).toEqual([['a'], [''], ['b']]);
    expect(parseCsv('')).toEqual([]);
  });

  it('refuses a malformed quote, naming the line', () => {
    expect(() => parseCsv('a,b\n"open,2\n')).toThrow(/never closed/);
    expect(() => parseCsv('a,b\nx"y,2\n')).toThrow(/Line 2/);
    expect(() => parseCsv('a,b\n"x"y,2\n')).toThrow(/after a closing quote/);
  });
});

describe('writeCsv (plain, for data files)', () => {
  it('round-trips a tricky sample exactly', () => {
    expect(writeCsv(parseCsv(TRICKY))).toBe(TRICKY);
    expect(writeCsv(parseCsv('a\n""\nb\n'))).toBe('a\n""\nb\n');
  });

  it('adds no byte-order mark, no formula guard and no CRLF', () => {
    const text = writeCsv([['h1', 'h2'], ['=1+1', '+2'], ['-3', '@x']]);
    expect(text).toBe('h1,h2\n=1+1,+2\n-3,@x\n');
    expect(text.charCodeAt(0)).not.toBe(0xfeff);
    expect(text).not.toContain('\r');
    expect(text).not.toContain("'");
  });

  it('normalises CRLF files to LF without changing any value', () => {
    const crlf = '﻿a,b\r\n1,"x\r\ny"\r\n';
    expect(parseCsv(writeCsv(parseCsv(crlf)))).toEqual(parseCsv(crlf));
  });

  it('writes objects in the given column order, with an empty cell for a missing value', () => {
    expect(writeCsvObjects(['b', 'a', 'c'], [{ a: '1', b: 'two, three' }, { a: null, b: 0, c: 'x' }])).toBe('b,a,c\n"two, three",1,\n0,,x\n');
  });

  it('writes every real data file in the repository back with the same values, and a second pass changes nothing', () => {
    for (const kind of FILE_KINDS) {
      const path = join(DATA_DIR, `${kind}.csv`);
      if (!existsSync(path)) continue;
      const records = parseCsv(readFileSync(path, 'utf8'));
      const written = writeCsv(records);
      expect(parseCsv(written), kind).toEqual(records);
      expect(writeCsv(parseCsv(written)), kind).toBe(written);
      expect(written, kind).not.toContain('\r');
    }
  });
});

describe('the header lists', () => {
  it('match the data file contract used by the loader script, kind for kind and in order', () => {
    expect(FILE_KINDS).toEqual((KINDS as { kind: string }[]).map((k) => k.kind));
    for (const k of KINDS as { kind: keyof typeof FILE_COLUMNS; columns: string[] }[]) expect(FILE_COLUMNS[k.kind], k.kind).toEqual(k.columns);
  });
});

describe('readDataFile', () => {
  const header = FILE_COLUMNS.holidays.join(',');

  it('returns rows as objects keyed by header name, all text', () => {
    const res = readDataFile('holidays', `${header}\nXX,2027-01-01,"New Year, observed",false,some-source\n`);
    expect(res.ok).toBe(true);
    expect(res.rows).toEqual([{ country_code: 'XX', holiday_date: '2027-01-01', name: 'New Year, observed', tentative: 'false', source_slug: 'some-source' }]);
  });

  it('accepts the columns in any order and a file with no rows', () => {
    const res = readDataFile('holidays', 'name,country_code,source_slug,tentative,holiday_date\nA,XX,s,true,2027-01-01\n');
    expect(res.ok).toBe(true);
    expect(res.rows[0]?.country_code).toBe('XX');
    expect(readDataFile('holidays', header + '\n')).toMatchObject({ ok: true, rows: [] });
  });

  it('names missing and unexpected columns', () => {
    const res = readDataFile('holidays', 'country_code,holiday_date,name,price\nXX,2027-01-01,A,1\n');
    expect(res.ok).toBe(false);
    expect(res.rows).toEqual([]);
    expect(res.problems.join(' ')).toMatch(/Missing columns: tentative, source_slug\./);
    expect(res.problems.join(' ')).toMatch(/does not have: price\./);
  });

  it('refuses a repeated header, a short row, an empty file, a broken quote and an unknown kind', () => {
    expect(readDataFile('holidays', `${header},name\n`).problems.join(' ')).toMatch(/appears twice/);
    expect(readDataFile('holidays', `${header}\nXX,2027-01-01\n`).problems[0]).toMatch(/Row 1 has 2 values; the header line has 5/);
    expect(readDataFile('holidays', '').problems[0]).toMatch(/empty/);
    expect(readDataFile('holidays', `${header}\n"XX,1\n`).problems[0]).toMatch(/could not be read/);
    expect(readDataFile('prices', header).ok).toBe(false);
  });

  it('reads every real data file in the repository', () => {
    for (const kind of FILE_KINDS) {
      const path = join(DATA_DIR, `${kind}.csv`);
      if (!existsSync(path)) continue;
      const res = readDataFile(kind, readFileSync(path, 'utf8'));
      expect(res.problems, kind).toEqual([]);
      expect(res.columns, kind).toEqual(FILE_COLUMNS[kind]);
    }
  });
});
