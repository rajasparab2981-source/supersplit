import { describe, expect, it } from 'vitest';
import { addDays, dateOnly, datesInMonth, daysBetween, formatDate, formatMonthYear, isIsoDate, nominalDates, seasonContains, tripDays } from './dates';

describe('tripDays', () => {
  it('counts calendar days including arrival and departure; nights are days minus one', () => {
    expect(tripDays('2027-01-10', '2027-01-16')).toEqual({ days: 7, nights: 6 });
    expect(tripDays('2027-05-10', '2027-05-10')).toEqual({ days: 1, nights: 0 });   // a day trip
  });
  it('is right across month ends, a year end and a leap day', () => {
    expect(tripDays('2027-01-28', '2027-02-03')).toEqual({ days: 7, nights: 6 });
    expect(tripDays('2027-02-25', '2027-03-03')).toEqual({ days: 7, nights: 6 });    // 2027 is not a leap year
    expect(tripDays('2028-02-27', '2028-03-01')).toEqual({ days: 4, nights: 3 });    // 29 February 2028 exists
    expect(tripDays('2026-12-28', '2027-01-03')).toEqual({ days: 7, nights: 6 });
    expect(tripDays('2027-01-15', '2027-03-15')).toEqual({ days: 60, nights: 59 });
    expect(tripDays('2027-01-01', '2027-12-31')).toEqual({ days: 365, nights: 364 });
    expect(tripDays('2028-01-01', '2028-12-31')).toEqual({ days: 366, nights: 365 });
  });
  it('gives nothing for a missing, impossible or reversed range', () => {
    expect(tripDays('2027-01-16', '2027-01-10')).toBeNull();
    expect(tripDays('2027-01-10', null)).toBeNull();
    expect(tripDays('2027-02-30', '2027-03-02')).toBeNull();
    expect(tripDays('next week', '2027-03-02')).toBeNull();
  });
});

describe('date helpers', () => {
  it('days between dates, either direction', () => {
    expect(daysBetween('2026-11-30', '2026-12-03')).toBe(3);
    expect(daysBetween('2026-12-03', '2026-11-30')).toBe(-3);
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2);
    expect(daysBetween(null, '2027-01-01')).toBeNull();
  });
  it('adds days across month and year ends', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });
  it('knows a real date from an impossible one, and reads the date of a timestamp', () => {
    expect(isIsoDate('2027-02-28')).toBe(true);
    expect(isIsoDate('2027-02-29')).toBe(false);
    expect(isIsoDate('2027-13-01')).toBe(false);
    expect(dateOnly('2026-11-30T08:15:00+00:00')).toBe('2026-11-30');
    expect(dateOnly(null)).toBeNull();
  });
  it('formats dates in fixed English', () => {
    expect(formatDate('2026-11-03')).toBe('3 November 2026');
    expect(formatMonthYear('2026-11-03')).toBe('November 2026');
    expect(formatMonthYear('2027-02')).toBe('February 2027');
  });
});

describe('nominalDates', () => {
  it('uses the 15th of the month as the nominal start', () => {
    expect(nominalDates('2027-02', 5)).toEqual({ start: '2027-02-15', end: '2027-02-19' });
    expect(nominalDates('2027-12', 20)).toEqual({ start: '2027-12-15', end: '2028-01-03' });
    expect(nominalDates('2027-06', 1)).toEqual({ start: '2027-06-15', end: '2027-06-15' });
  });
  it('gives nothing for a bad month or day count', () => {
    expect(nominalDates('2027-13', 5)).toBeNull();
    expect(nominalDates('2027-02', 0)).toBeNull();
    expect(nominalDates('2027-02', 2.5)).toBeNull();
    expect(nominalDates(null, 5)).toBeNull();
  });
  it('lists every date of a month', () => {
    expect(datesInMonth('2027-02')).toHaveLength(28);
    expect(datesInMonth('2028-02')).toHaveLength(29);
    expect(datesInMonth('2027-12').at(-1)).toBe('2027-12-31');
  });
});

describe('seasonContains', () => {
  it('both ends inclusive', () => {
    expect(seasonContains('04-01', '06-30', '2027-04-01')).toBe(true);
    expect(seasonContains('04-01', '06-30', '2027-06-30')).toBe(true);
    expect(seasonContains('04-01', '06-30', '2027-07-01')).toBe(false);
    expect(seasonContains('04-01', '06-30', '2027-03-31')).toBe(false);
  });
  it('a range that wraps the year end', () => {
    expect(seasonContains('11-01', '02-28', '2026-11-01')).toBe(true);
    expect(seasonContains('11-01', '02-28', '2026-12-31')).toBe(true);
    expect(seasonContains('11-01', '02-28', '2027-01-01')).toBe(true);
    expect(seasonContains('11-01', '02-28', '2027-02-28')).toBe(true);
    expect(seasonContains('11-01', '02-28', '2027-03-01')).toBe(false);
    expect(seasonContains('11-01', '02-28', '2027-10-31')).toBe(false);
    expect(seasonContains('11-01', '02-28', '2028-02-29')).toBe(false);   // the range ends on the 28th
  });
  it('both null means all year; a half-open or malformed range contains nothing', () => {
    expect(seasonContains(null, null, '2027-08-08')).toBe(true);
    expect(seasonContains('04-01', null, '2027-04-02')).toBe(false);
    expect(seasonContains('4-1', '6-30', '2027-04-02')).toBe(false);
  });
});
