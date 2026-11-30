import { describe, expect, it } from 'vitest';
import { convertUnit, pickRate, toInrPaise } from './fx';
import { TODAY, makeDoc, makeRates } from './fixtures';

const currencies = makeDoc().currencies;

describe('the money rule', () => {
  it('unit_inr_paise = round(amount_minor x 10^(2 - exponent) / rate)', () => {
    expect(convertUnit(10000, 2, 0.5)).toBe(20000);        // 100.00 XTS at 0.5 per rupee = 200 rupees
    expect(convertUnit(900, 0, 4)).toBe(22500);            // 900 XXX (no decimals) at 4 per rupee = 225 rupees
    expect(convertUnit(12345, 3, 0.1)).toBe(12345);        // a 3-decimal currency: 12.345 units at 0.1 = 123.45 rupees
    expect(convertUnit(85000, 2, 0.3817)).toBe(Math.round(85000 / 0.3817));
    expect(convertUnit(85000, 2, 0.3817)).toBe(222688);    // 222,687.97... rounds up
  });
  it('a rupee figure needs no rate', () => {
    expect(toInrPaise(300000, 'INR', currencies, null, TODAY)).toEqual({ ok: true, unitInrMinor: 300000, exponent: 2, rate: null, rateDate: null, rateId: null, stale: false });
  });
  it('returns the rate, its date and the id to cite', () => {
    expect(toInrPaise(10000, 'XTS', currencies, makeRates([{ id: 41, quote: 'XTS', rate: 0.5 }]), TODAY))
      .toEqual({ ok: true, unitInrMinor: 20000, exponent: 2, rate: 0.5, rateDate: TODAY, rateId: 41, stale: false });
  });
  it('reads a rate that arrives as text', () => {
    const r = toInrPaise(10000, 'XTS', currencies, makeRates([{ quote: 'XTS', rate: '0.500000000000' }]), TODAY);
    expect(r.ok && r.unitInrMinor).toBe(20000);
  });
});

describe('which rate', () => {
  it('missing: a typed "rate unavailable", never zero or NaN', () => {
    expect(toInrPaise(10000, 'XTS', currencies, makeRates([]), TODAY)).toEqual({ ok: false, reason: 'missing' });
    expect(toInrPaise(10000, 'XTS', currencies, null, TODAY)).toEqual({ ok: false, reason: 'missing' });
    expect(pickRate('XTS', makeRates([{ quote: 'XXX', rate: 4 }]), TODAY)).toEqual({ status: 'unavailable', reason: 'missing' });
  });
  it('a zero, negative or unreadable rate is not a rate', () => {
    for (const rate of [0, -1, Number.NaN, 'abc']) {
      expect(toInrPaise(10000, 'XTS', currencies, makeRates([{ quote: 'XTS', rate }]), TODAY)).toEqual({ ok: false, reason: 'missing' });
    }
  });
  it('a currency whose decimals are unknown cannot be converted', () => {
    expect(toInrPaise(10000, 'ZZZ', currencies, makeRates([{ quote: 'ZZZ', rate: 2 }]), TODAY)).toEqual({ ok: false, reason: 'unknown_currency' });
  });
  it('stale after 3 days by rate date, unavailable after 30', () => {
    const on = (rate_date: string) => pickRate('XTS', makeRates([{ quote: 'XTS', rate: 0.5, rate_date }]), TODAY);
    expect(on('2026-11-30')).toMatchObject({ status: 'ok', ageDays: 0 });
    expect(on('2026-11-27')).toMatchObject({ status: 'ok', ageDays: 3 });
    expect(on('2026-11-26')).toMatchObject({ status: 'stale', ageDays: 4 });
    expect(on('2026-10-31')).toMatchObject({ status: 'stale', ageDays: 30 });
    expect(on('2026-10-30')).toEqual({ status: 'unavailable', reason: 'too_old' });
  });
  it('uses the latest rate dated today or earlier, never one dated in the future', () => {
    const rates = makeRates([
      { id: 1, quote: 'XTS', rate: 0.4, rate_date: '2026-11-20' },
      { id: 2, quote: 'XTS', rate: 0.5, rate_date: '2026-11-29' },
      { id: 3, quote: 'XTS', rate: 0.9, rate_date: '2026-12-01' },
    ]);
    expect(pickRate('XTS', rates, TODAY)).toMatchObject({ status: 'ok', rate: 0.5, rateId: 2, rateDate: '2026-11-29' });
  });
});
