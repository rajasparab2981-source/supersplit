// The browser's doors into the travel database: caching, time limits and error shape.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Answer = { data?: unknown; error?: { message: string; code?: string } | null } | 'hang';
const h = vi.hoisted(() => ({
  calls: [] as { fn: string; args: Record<string, unknown> }[],
  answers: {} as Record<string, Answer[]>,
  authListener: null as null | ((event: string, session: { user: { id: string } } | null) => void),
}));

vi.mock('../db/db', () => ({
  supabase: {
    rpc: (fn: string, args: Record<string, unknown>) => ({
      abortSignal: (signal: AbortSignal) => {
        h.calls.push({ fn, args });
        const next = (h.answers[fn] ?? []).shift() ?? { data: null, error: null };
        if (next === 'hang') {
          return new Promise((resolve) => {
            signal.addEventListener('abort', () => resolve({ data: null, error: { message: 'AbortError: The operation was aborted', code: '' } }));
          });
        }
        return Promise.resolve({ data: next.data ?? null, error: next.error ?? null });
      },
    }),
    // A read of one table: every step returns the same builder, and the read happens at abortSignal().
    from: (table: string) => {
      const args: Record<string, unknown> = { table };
      const builder = {
        select: (columns: string) => { args.columns = columns; return builder; },
        eq: (column: string, value: unknown) => { args[`eq:${column}`] = value; return builder; },
        order: (column: string, how: unknown) => { args.order = [column, how]; return builder; },
        limit: (n: number) => { args.limit = n; return builder; },
        abortSignal: (signal: AbortSignal) => {
          const fn = `from:${table}`;
          h.calls.push({ fn, args });
          const next = (h.answers[fn] ?? []).shift() ?? { data: [], error: null };
          if (next === 'hang') {
            return new Promise((resolve) => {
              signal.addEventListener('abort', () => resolve({ data: null, error: { message: 'AbortError: The operation was aborted', code: '' } }));
            });
          }
          return Promise.resolve({ data: next.data ?? null, error: next.error ?? null });
        },
      };
      return builder;
    },
    auth: { onAuthStateChange: (cb: typeof h.authListener) => { h.authListener = cb; return { data: { subscription: { unsubscribe() {} } } }; } },
  },
}));

import {
  TIMEOUT_CODE, adminList, adminListAll, adminRetireBenchmark, adminVerifyBenchmark, clearTravelCaches, createTripFromEstimate,
  deleteTravelEstimate, isAppAdmin, saveTravelEstimate, travelEstimateGet, travelEstimateInputs, travelEstimatesList, travelRatesLatest,
} from './data';

const count = (fn: string) => h.calls.filter((c) => c.fn === fn).length;

beforeEach(() => {
  h.calls.length = 0;
  h.answers = {};
  clearTravelCaches();
  vi.useRealTimers();
});

describe('isAppAdmin', () => {
  it('asks once and remembers a yes', async () => {
    h.answers.am_i_app_admin = [{ data: true }];
    expect(await isAppAdmin()).toBe(true);
    expect(await isAppAdmin()).toBe(true);
    expect(count('am_i_app_admin')).toBe(1);
  });

  it('is false for a no, and for anything that is not exactly true', async () => {
    h.answers.am_i_app_admin = [{ data: false }];
    expect(await isAppAdmin()).toBe(false);
    clearTravelCaches();
    h.answers.am_i_app_admin = [{ data: 'yes' }];
    expect(await isAppAdmin()).toBe(false);
  });

  it('is false when the function does not exist yet, and asks again next time', async () => {
    h.answers.am_i_app_admin = [{ error: { message: 'Could not find the function public.am_i_app_admin', code: 'PGRST202' } }, { data: true }];
    expect(await isAppAdmin()).toBe(false);
    expect(await isAppAdmin()).toBe(true);
    expect(count('am_i_app_admin')).toBe(2);
  });

  it('is forgotten on sign-out and when a different person signs in', async () => {
    h.answers.am_i_app_admin = [{ data: true }, { data: false }, { data: true }];
    expect(await isAppAdmin()).toBe(true);
    expect(h.authListener).toBeTypeOf('function');
    h.authListener?.('SIGNED_IN', { user: { id: 'u1' } });      // first sight of the session: nothing to forget
    h.authListener?.('TOKEN_REFRESHED', { user: { id: 'u1' } });
    expect(await isAppAdmin()).toBe(true);
    expect(count('am_i_app_admin')).toBe(1);
    h.authListener?.('SIGNED_OUT', null);
    expect(await isAppAdmin()).toBe(false);
    h.authListener?.('SIGNED_IN', { user: { id: 'u2' } });
    expect(await isAppAdmin()).toBe(true);
    expect(count('am_i_app_admin')).toBe(3);
  });
});

describe('errors and time limits', () => {
  it('throws an Error carrying the database code', async () => {
    h.answers.admin_retire_benchmark = [{ error: { message: 'This figure is already retired', code: '22023' } }];
    await expect(adminRetireBenchmark('id', 'why')).rejects.toMatchObject({ message: 'This figure is already retired', code: '22023' });
  });

  it('stops a write after 10 seconds and does not send it again', async () => {
    vi.useFakeTimers();
    h.answers.admin_verify_benchmark = ['hang', { data: null }];
    const attempt = expect(adminVerifyBenchmark('id', null, null)).rejects.toMatchObject({ code: TIMEOUT_CODE });
    await vi.advanceTimersByTimeAsync(10_000);
    await attempt;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(count('admin_verify_benchmark')).toBe(1);
  });

  it('asks a read once more after a timeout, and only once', async () => {
    vi.useFakeTimers();
    h.answers.travel_rates_latest = ['hang', { data: { as_of: 'now', data_version: 4, rates: [] } }];
    const first = travelRatesLatest();
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await first).data_version).toBe(4);
    expect(count('travel_rates_latest')).toBe(2);

    h.answers.travel_rates_latest = ['hang', 'hang', { data: {} }];
    const second = expect(travelRatesLatest()).rejects.toMatchObject({ code: TIMEOUT_CODE });
    await vi.advanceTimersByTimeAsync(20_000);
    await second;
    expect(count('travel_rates_latest')).toBe(4);
  });

  it('does not retry a read that failed for another reason', async () => {
    h.answers.travel_rates_latest = [{ error: { message: 'Sign in first', code: '42501' } }];
    await expect(travelRatesLatest()).rejects.toMatchObject({ code: '42501' });
    expect(count('travel_rates_latest')).toBe(1);
  });
});

describe('the destination document', () => {
  it('is kept per destination and read again when the data version moves', async () => {
    h.answers.travel_estimate_inputs = [{ data: { data_version: 7, tag: 'a7' } }, { data: { data_version: 7, tag: 'b7' } }, { data: { data_version: 8, tag: 'a8' } }];
    expect(await travelEstimateInputs('a')).toMatchObject({ tag: 'a7' });
    expect(await travelEstimateInputs('a')).toMatchObject({ tag: 'a7' });
    expect(await travelEstimateInputs('b')).toMatchObject({ tag: 'b7' });
    expect(count('travel_estimate_inputs')).toBe(2);

    h.answers.travel_rates_latest = [{ data: { as_of: 'now', data_version: 7, rates: [] } }, { data: { as_of: 'now', data_version: 8, rates: [] } }];
    await travelRatesLatest();
    expect(await travelEstimateInputs('a')).toMatchObject({ tag: 'a7' });   // same version: no new read
    await travelRatesLatest();
    expect(await travelEstimateInputs('a')).toMatchObject({ tag: 'a8' });   // version moved: read again
    expect(count('travel_estimate_inputs')).toBe(3);
    expect(h.calls.filter((c) => c.fn === 'travel_estimate_inputs')[2]?.args).toEqual({ p_destination: 'a' });
  });
});

describe('saved estimates and the hand-off', () => {
  it('lists the caller\'s estimates newest first, without the heavy columns', async () => {
    h.answers['from:travel_estimates'] = [{ data: [{ id: 'e1', name: 'Testville week' }] }];
    expect(await travelEstimatesList()).toEqual([{ id: 'e1', name: 'Testville week' }]);
    const args = h.calls[0]!.args;
    expect(args).toMatchObject({ table: 'travel_estimates', order: ['updated_at', { ascending: false }], limit: 30 });
    expect(String(args.columns)).not.toMatch(/\binputs\b|\bresult\b/);
    expect(args).not.toHaveProperty('eq:id');
  });

  it('opens one estimate with its inputs and stored result, or null when it is gone', async () => {
    h.answers['from:travel_estimates'] = [{ data: [{ id: 'e1', inputs: { adults: 2 }, result: { v: 1 } }] }, { data: [] }];
    expect(await travelEstimateGet('e1')).toMatchObject({ id: 'e1', inputs: { adults: 2 } });
    expect(h.calls[0]!.args).toMatchObject({ 'eq:id': 'e1' });
    expect(String(h.calls[0]!.args.columns)).toMatch(/inputs, result$/);
    expect(await travelEstimateGet('e2')).toBeNull();
  });

  it('a read that hangs is stopped and reported as a time-out; a refusal keeps its code', async () => {
    vi.useFakeTimers();
    h.answers['from:travel_estimates'] = ['hang'];
    const hung = expect(travelEstimatesList()).rejects.toMatchObject({ code: TIMEOUT_CODE });
    await vi.advanceTimersByTimeAsync(10_000);
    await hung;
    vi.useRealTimers();
    h.answers['from:travel_estimates'] = [{ error: { message: 'permission denied for table travel_estimates', code: '42501' } }];
    await expect(travelEstimatesList()).rejects.toMatchObject({ code: '42501' });
  });

  it('save, delete and create-trip each make exactly one call with the documented argument, and are never retried', async () => {
    h.answers.save_travel_estimate = [{ data: 'e1' }];
    const request = { id: 'e1', destination_id: 'd1', name: 'Testville week', inputs: { adults: 2 }, result: { v: 1 }, chosen_style: 'comfort' };
    expect(await saveTravelEstimate(request)).toBe('e1');
    expect(h.calls[0]).toEqual({ fn: 'save_travel_estimate', args: { p: request } });

    await deleteTravelEstimate('e1');
    expect(h.calls[1]).toEqual({ fn: 'delete_travel_estimate', args: { p_id: 'e1' } });

    h.answers.create_trip_from_estimate = [{ data: { trip_id: 't1', group_id: 'g1', budget_minor: 500, lines: 1 } }];
    const payload = { estimate_id: 'e1', trip_id: 't1', group_id: 'g1', trip: { name: 'Trip' }, partial: false, lines: [] };
    expect(await createTripFromEstimate(payload)).toEqual({ trip_id: 't1', group_id: 'g1', budget_minor: 500, lines: 1 });
    expect(h.calls[2]).toEqual({ fn: 'create_trip_from_estimate', args: { p: payload } });

    // Premium is decided by the database: its refusal comes through with its code, and nothing is sent twice.
    h.answers.create_trip_from_estimate = [{ error: { message: 'Premium required', code: 'P0003' } }];
    await expect(createTripFromEstimate(payload)).rejects.toMatchObject({ code: 'P0003' });
    vi.useFakeTimers();
    h.answers.save_travel_estimate = ['hang'];
    const hung = expect(saveTravelEstimate(request)).rejects.toMatchObject({ code: TIMEOUT_CODE });
    await vi.advanceTimersByTimeAsync(10_000);
    await hung;
    expect(count('save_travel_estimate')).toBe(2);
    expect(count('create_trip_from_estimate')).toBe(2);
  });
});

describe('admin lists', () => {
  it('sends only the filters that are filled in', async () => {
    h.answers.admin_list = [{ data: { rows: [], total: 0, page: 2, page_size: 100 } }];
    await adminList('benchmarks', { destination_id: '', status: 'verified', category: '  ' }, 2);
    expect(h.calls[0]).toEqual({ fn: 'admin_list', args: { p_kind: 'benchmarks', p_filter: { status: 'verified' }, p_page: 2 } });
  });

  it('reads every page of a short list for the pickers', async () => {
    h.answers.admin_list = [
      { data: { rows: [{ id: 1 }, { id: 2 }], total: 3, page: 1, page_size: 100 } },
      { data: { rows: [{ id: 3 }], total: 3, page: 2, page_size: 100 } },
    ];
    expect(await adminListAll('sources')).toHaveLength(3);
    expect(h.calls.map((c) => c.args.p_page)).toEqual([1, 2]);
  });
});
