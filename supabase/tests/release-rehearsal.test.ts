/// <reference types="node" />
// Release rehearsal (runbook steps 1 and 2), in the in-memory test database only:
//   - the backup made by scripts/release/backup.mjs can be loaded back, complete;
//   - the new travel migrations apply on top of that copy and change no existing row;
//   - the travel data files load on top of it;
//   - the reverse script runs on it.
//
// The first part always runs, on made-up data. The second part runs only where
// a real backup exists (backups/release-<date>/backup.json, never in git).
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { buildExportSql, parseExport, parseTableList, readToolOutput, reloadBackup, rowCounts } from '../../scripts/release/backup.mjs';
import { buildLoadSql, readDataFiles } from '../../scripts/travel/build-load-sql.mjs';
import { createTestDb, type TestDb } from './harness';

const ROOT = join(__dirname, '..', '..');
const MIGRATIONS = join(ROOT, 'supabase', 'migrations');
const FIRST_TRAVEL = '20261130001200';
const LIST_SQL = readFileSync(join(ROOT, 'scripts', 'release', 'backup-list.sql'), 'utf8');
const ROLLBACK = readFileSync(join(ROOT, 'supabase', 'rollback', 'travel_rollback.sql'), 'utf8');

interface BackupDoc { format: string; taken_at: string; tables: Record<string, Record<string, unknown>[]> }
const migrationFiles = (travel: boolean) =>
  readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql') && (f.slice(0, 14) >= FIRST_TRAVEL) === travel).sort();
async function apply(pg: PGlite, files: string[]): Promise<void> {
  for (const f of files) {
    try { await pg.exec(readFileSync(join(MIGRATIONS, f), 'utf8')); } catch (e) { throw new Error(`Migration ${f} failed: ${(e as Error).message}`); }
  }
}
/** A database as production is today: every migration before the travel ones. */
async function productionShaped(): Promise<TestDb> {
  const db = await createTestDb({ migrate: false });
  await apply(db.pg, migrationFiles(false));
  await db.pg.exec(`set timezone = 'UTC'`);
  return db;
}
/** What the command-line tool would print for one query: here, the rows as JSON. Only the marked line matters. */
const toolOutput = async (pg: PGlite, sql: string) => `Connecting...\n${JSON.stringify((await pg.query(sql)).rows, null, 2)}\n`;
const exportOf = async (pg: PGlite): Promise<BackupDoc> =>
  parseExport(await toolOutput(pg, buildExportSql(parseTableList(await toolOutput(pg, LIST_SQL))))) as BackupDoc;
const sorted = (rows: Record<string, unknown>[]) => rows.map((r) => JSON.stringify(r, Object.keys(r).sort())).sort();
const one = async <T,>(p: Promise<T[]>) => (await p)[0]!;

/**
 * Runbook step 2 on a copy: load the backup, apply the travel migrations, and
 * prove nothing that was there before has changed. Returns the database.
 */
async function rehearse(doc: BackupDoc): Promise<{ db: TestDb; raw: Record<string, number> }> {
  const db = await productionShaped();
  const { loaded, raw } = await reloadBackup(db.pg, doc);
  expect({ ...loaded, ...raw }).toEqual(rowCounts(doc));

  // The copy holds exactly what the backup holds (sign-in tables are a cut-down stand-in here, so they are not compared).
  const before = await exportOf(db.pg);
  const appTables = Object.keys(loaded).filter((n) => !n.startsWith('auth.'));
  expect(appTables.length).toBeGreaterThan(5);
  for (const name of appTables) expect(sorted(before.tables[name]!), name).toEqual(sorted(doc.tables[name]!));

  // The new migrations, in order, on top of the copy.
  await apply(db.pg, migrationFiles(true));
  const after = await exportOf(db.pg);
  for (const name of appTables) {
    // The one changed table gains one empty column; every other row is identical.
    const expected = name === 'public.trip_budget_items' ? before.tables[name]!.map((r) => ({ ...r, provenance: null })) : before.tables[name]!;
    expect(sorted(after.tables[name]!), name).toEqual(sorted(expected));
  }
  expect((await one(db.admin<{ def: string }>(
    `select pg_get_constraintdef(oid) as def from pg_constraint
     where conrelid = 'public.trip_budget_items'::regclass and conname = 'trip_budget_items_source_check'`))).def).toContain('cost_database');

  // The reviewed data files load on top of the copy, all or nothing.
  await db.pg.exec(buildLoadSql(readDataFiles()));
  expect(Number((await one(db.admin<{ n: string }>('select count(*) as n from travel_destinations'))).n)).toBeGreaterThan(0);

  // And the reverse script runs on it, leaving the earlier rows as they were.
  await db.pg.exec(ROLLBACK);
  const reversed = await exportOf(db.pg);
  for (const name of appTables) {
    const expected = name === 'public.trip_budget_items' ? before.tables[name]!.map((r) => ({ ...r, provenance: null })) : before.tables[name]!;
    expect(sorted(reversed.tables[name]!), name).toEqual(sorted(expected));
  }
  return { db, raw };
}

describe('release backup: export, check, reload, rehearse (made-up data)', () => {
  let doc: BackupDoc;
  let source: TestDb;
  let asha: string, trip: string;

  it('exports every app table of a production-shaped database, legacy tables included', async () => {
    source = await productionShaped();
    asha = await source.createUser('Asha');
    const group = (await one(source.as<{ g: string }>(asha, `select create_group('Test travellers') as g`))).g;
    trip = (await one(source.as<{ t: string }>(asha, `select create_trip($1, 'Testville trip') as t`, [group]))).t;
    await source.as(asha, 'select save_budget_item($1::jsonb)', [JSON.stringify({ trip_id: trip, section: 'food', label: 'Meals', unit_price_minor: 50000, people: 2, days: 3 })]);
    await source.as(asha, 'select save_budget_item($1::jsonb)', [JSON.stringify({ trip_id: trip, section: 'stay', label: 'Rooms', unit_price_minor: 400000, days: 2, source: 'personal_history' })]);
    // An old table that no migration creates, as production still has.
    await source.pg.exec(`create table public.legacy_groups (id uuid, name text); insert into public.legacy_groups values (gen_random_uuid(), 'Old "group", with ''quotes''')`);

    const tables = parseTableList(await toolOutput(source.pg, LIST_SQL));
    const names = tables.map((t: { schema: string; table: string }) => `${t.schema}.${t.table}`);
    for (const n of ['public.groups', 'public.trips', 'public.trip_budget_items', 'public.profiles', 'public.legacy_groups', 'auth.users']) expect(names).toContain(n);
    for (const n of names) expect(n).toMatch(/^(public|private|auth)\./);

    doc = await exportOf(source.pg);
    expect(doc.format).toBe('splitpro-backup-v1');
    expect(rowCounts(doc)).toMatchObject({ 'public.groups': 1, 'public.trips': 1, 'public.trip_budget_items': 2, 'public.legacy_groups': 1, 'auth.users': 1 });
  }, 120_000);

  it('refuses an export that was cut short or changed, and reads a file PowerShell wrote', async () => {
    const out = await toolOutput(source.pg, buildExportSql(parseTableList(await toolOutput(source.pg, LIST_SQL))));
    expect(() => parseExport(out.slice(0, out.length - 60))).toThrow(/not found|cut short/);
    const i = out.indexOf(':', out.indexOf('SPLITPRO_BACKUP_BEGIN:') + 30) + 200;
    const flipped = out.slice(0, i) + (out[i] === '0' ? '1' : '0') + out.slice(i + 1);
    expect(() => parseExport(flipped)).toThrow(/checksum|JSON|damaged/i);
    expect(() => parseTableList('nothing here')).toThrow(/not found/);

    const dir = mkdtempSync(join(tmpdir(), 'splitpro-backup-test-'));
    try {
      writeFileSync(join(dir, 'utf16.out'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(out, 'utf16le')]));
      writeFileSync(join(dir, 'utf8.out'), out, 'utf8');
      expect(rowCounts(parseExport(readToolOutput(join(dir, 'utf16.out'))))).toEqual(rowCounts(doc));
      expect(rowCounts(parseExport(readToolOutput(join(dir, 'utf8.out'))))).toEqual(rowCounts(doc));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('the backup loads back complete, the travel migrations apply on the copy, and the app still works there', async () => {
    const { db, raw } = await rehearse(doc);
    expect(raw).toEqual({ 'public.legacy_groups': 1 });   // kept as raw rows: no migration makes this table
    // The reloaded user can still use the Planner on the reloaded trip.
    const id = (await one(db.as<{ id: string }>(asha, 'select save_budget_item($1::jsonb) as id',
      [JSON.stringify({ trip_id: trip, section: 'misc', label: 'Added after the rehearsal', unit_price_minor: 1000 })]))).id;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  }, 240_000);

  it('stops when the backup and the migrations disagree about a table', async () => {
    const db = await productionShaped();
    const odd = { ...doc, tables: { ...doc.tables, 'public.groups': doc.tables['public.groups']!.map((r) => ({ ...r, surprise: 1 })) } };
    await expect(reloadBackup(db.pg, odd)).rejects.toThrow(/public\.groups.*only in the backup: surprise/);
  }, 120_000);
});

// The real thing: only where the private backup exists on this computer.
const backupsDir = join(ROOT, 'backups');
const latest = existsSync(backupsDir)
  ? readdirSync(backupsDir).filter((d) => /^release-\d{4}-\d{2}-\d{2}$/.test(d) && existsSync(join(backupsDir, d, 'backup.json'))).sort().pop()
  : undefined;

describe.skipIf(!latest)(`release rehearsal on the real backup (${latest ?? 'no backups/release-<date>/backup.json here'})`, () => {
  it('the real backup loads back complete, the travel migrations apply on the copy, the data files load and the reverse script runs', async () => {
    const doc = JSON.parse(readFileSync(join(backupsDir, latest!, 'backup.json'), 'utf8')) as BackupDoc;
    expect(doc.format).toBe('splitpro-backup-v1');
    const { raw } = await rehearse(doc);
    // Printed for the runbook: row counts only, never row contents.
    console.log(`Rehearsed on ${latest}, taken at ${doc.taken_at}. Rows per table:\n${
      Object.entries(rowCounts(doc)).map(([n, c]) => `  ${n.padEnd(36)} ${String(c).padStart(6)}${n in raw ? '  (kept as raw rows)' : ''}`).join('\n')}`);
  }, 300_000);
});
