// Calendar arithmetic for the estimator (plan 5.3 and section 19).
//
// Everything works on "YYYY-MM-DD" text and UTC day numbers, so a time zone or
// a daylight-saving change can never move a date. Today's date is always
// passed in; nothing here reads the clock. This file deliberately does not
// reuse the Planner's tripLength.

const DAY_MS = 86_400_000;
const ISO = /^(\d{4})-(\d{2})-(\d{2})/;

/** Whole days since 1970-01-01 for a real calendar date, or null ("2027-02-30" is not a date). */
export function dayNumber(iso: string | null | undefined): number | null {
  if (typeof iso !== 'string') return null;
  const m = ISO.exec(iso);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const t = Date.UTC(y, mo - 1, d);   // Date.UTC months are 0-based
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return Math.round(t / DAY_MS);
}

export const isIsoDate = (iso: string | null | undefined): iso is string => dayNumber(iso) != null;

/** The date part of a date or an ISO timestamp ("2026-11-30T08:00:00Z" -> "2026-11-30"), or null. */
export function dateOnly(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const d = value.slice(0, 10);
  return isIsoDate(d) ? d : null;
}

/** Days from `from` to `to` (negative when `to` is earlier); null when either is not a date. */
export function daysBetween(from: string | null | undefined, to: string | null | undefined): number | null {
  const a = dayNumber(from), b = dayNumber(to);
  return a == null || b == null ? null : b - a;
}

export function addDays(iso: string, n: number): string {
  const base = dayNumber(iso);
  if (base == null) throw new RangeError(`Not a date: ${iso}`);
  return new Date((base + n) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Plan 5.3: days are calendar days including arrival and departure; nights
 * are days minus one. Null when a date is missing or the end is before the start.
 */
export function tripDays(start: string | null | undefined, end: string | null | undefined): { days: number; nights: number } | null {
  const diff = daysBetween(start, end);
  if (diff == null || diff < 0) return null;
  return { days: diff + 1, nights: diff };
}

const YEAR_MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/**
 * A month-and-days trip uses the 15th of that month as its nominal start
 * wherever a date is needed (plan 5.3). Null for a bad month or day count.
 */
export function nominalDates(yearMonth: string | null | undefined, days: number | null | undefined): { start: string; end: string } | null {
  if (typeof yearMonth !== 'string' || !YEAR_MONTH.test(yearMonth)) return null;
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 1) return null;
  const start = `${yearMonth}-15`;
  return { start, end: addDays(start, days - 1) };
}

/** Every date of a "YYYY-MM" month, in order. */
export function datesInMonth(yearMonth: string): string[] {
  if (!YEAR_MONTH.test(yearMonth)) return [];
  const out: string[] = [];
  for (let d = `${yearMonth}-01`; d.slice(0, 7) === yearMonth; d = addDays(d, 1)) out.push(d);
  return out;
}

const MONTH_DAY = /^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

/**
 * Is the date inside a month-day season? Both ends are inclusive. A range
 * whose start is after its end wraps the year end ("11-01" to "02-28" covers
 * November to February). Both null = all year. A malformed range contains nothing.
 */
export function seasonContains(seasonFrom: string | null, seasonTo: string | null, date: string): boolean {
  if (seasonFrom == null && seasonTo == null) return true;
  if (seasonFrom == null || seasonTo == null || !MONTH_DAY.test(seasonFrom) || !MONTH_DAY.test(seasonTo)) return false;
  if (!isIsoDate(date)) return false;
  const md = date.slice(5, 10);
  return seasonFrom <= seasonTo ? md >= seasonFrom && md <= seasonTo : md >= seasonFrom || md <= seasonTo;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026-11-30" -> "30 November 2026" (fixed English, independent of the device's locale). */
export function formatDate(iso: string): string {
  const d = dateOnly(iso);
  if (!d) return iso;
  return `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
}
/** "2026-11-30" or "2026-11" -> "November 2026". */
export function formatMonthYear(iso: string): string {
  const m = /^(\d{4})-(0[1-9]|1[0-2])/.exec(iso);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
}
/** "2026-11-30" or "2026-11" -> "November". */
export function monthName(iso: string): string {
  const m = /^(\d{4})-(0[1-9]|1[0-2])/.exec(iso);
  return m ? MONTHS[Number(m[2]) - 1]! : iso;
}
