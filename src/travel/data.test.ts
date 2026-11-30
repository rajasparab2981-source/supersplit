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
    auth: { onAuthStateChange: (cb: typeof h.authListener) => { h.authListener = cb; return { data: { subscription: { unsubscribe() {} } } }; } },
  },
}));

import {
  TIMEOUT_CODE, adminList, adminListAll, adminRetireBenchmark, adminVerifyBenchmark, clearTravelCaches, isAppAdmin,
  travelEstimateInputs, travelRatesLatest,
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
