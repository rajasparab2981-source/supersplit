// The hosted database loads "safeupdate" for signed-in callers: an UPDATE or
// DELETE with no WHERE clause is refused there, even inside a SECURITY DEFINER
// function. The local test database has no such guard, so this reads the travel
// migrations and fails on any such statement before it reaches a real project.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = join(__dirname, '..', 'migrations');
const FIRST_TRAVEL = '20261130001200';

function unguarded(sql: string): string[] {
  const noComments = sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  return noComments.split(';')
    .map((s) => s.trim().replace(/\s+/g, ' '))
    .filter((s) => /^(update\s+\S+(\s+\w+)?\s+set\b|delete\s+from\b)/i.test(s) && !/\bwhere\b/i.test(s));
}

describe('travel migrations and the hosted "no UPDATE without WHERE" guard', () => {
  it('the check itself recognises the pattern', () => {
    expect(unguarded('update t set a = 1; delete from t; update t x set a = 1 where true; delete from t where id = 1;'))
      .toEqual(['update t set a = 1', 'delete from t']);
  });

  it('no travel migration updates or deletes without a WHERE clause', () => {
    const files = readdirSync(DIR).filter((f) => f.endsWith('.sql') && f.slice(0, 14) >= FIRST_TRAVEL);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(unguarded(readFileSync(join(DIR, f), 'utf8')), f).toEqual([]);
  });
});
