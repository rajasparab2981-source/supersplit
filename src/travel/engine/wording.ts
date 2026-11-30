// Every fixed sentence the estimator shows (plan section 10 and section 19).
// The exact text is pinned by wording.test.ts: change a sentence here and the
// test must be changed with it, on purpose.

import { formatDate, formatMonthYear, monthName } from './dates';

// ---------- The estimate as a whole ----------
export const ESTIMATE_NOT_A_QUOTE = 'Estimate, not a quote. Prices change; check before you book.';

/** `rateDate` is "YYYY-MM-DD". */
export const rateLabel = (rateDate: string): string =>
  `Indicative reference rate as of ${formatDate(rateDate)}. Card, ATM and cash rates differ.`;

export const CONVERTED_AMOUNT_CAVEAT =
  'A foreign amount converted to rupees is not the final cost to an Indian traveller: bank mark-ups and tax collected at source apply.';

export const CONFIDENCE_SENTENCE =
  'This rates how well each figure is sourced and how recently it was checked. It is not a prediction of what you will pay.';

export const ownFiguresText = (userLines: number, linesWithFigure: number): string =>
  `${userLines} of ${linesWithFigure} lines are your own figures`;

export const DAY_POLICY =
  'Days are calendar days including arrival and departure. Nights are days minus one. Food and local transport count every calendar day in full.';

// ---------- Lines ----------
export const GETTING_THERE_OWN_FIGURE = 'Getting there: your own figure.';

/** `observedOn` is the date the page was read. */
export const researchAsOf = (observedOn: string): string => `SplitPro research, as of ${formatMonthYear(observedOn)}.`;

/** `amount` is already formatted, e.g. "₹1,200". */
export const fromPriceSentence = (amount: string): string => `From ${amount}: the lowest posted price; yours may be higher.`;
export const INCLUDES_FROM_PRICES = "includes 'from' prices; the real cost may be higher";

/** Plain decimal text for minor units: (12550, 2) -> "125.50"; (9000, 0) -> "9,000". */
export function formatMinor(amountMinor: number, exponent: number): string {
  const fixed = (amountMinor / 10 ** exponent).toFixed(exponent);
  const [whole, frac] = fixed.split('.') as [string, string | undefined];
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac ? `${grouped}.${frac}` : grouped;
}

// ---------- Official maximums (upper references) ----------
/** Section 10, for any official allowance table. `amount` is already formatted with its currency. */
export const officialMaximumSentence = (amount: string): string =>
  `Official maximum allowance for government travellers: up to ${amount}. Not a typical price.`;

/**
 * Section 19, for the US State Department table. `edition` is the table's
 * month and year ("November 2026"), `rowEffectiveDate` the row's own date
 * ("YYYY-MM-DD"), `amountUsd` plain text such as "182".
 */
export function usStateDeptSentence(p: { edition: string; rowEffectiveDate: string; amountUsd: string; kind: 'lodging' | 'meals_and_incidentals' }): string {
  const what = p.kind === 'lodging' ? `up to US$ ${p.amountUsd} per night` : `up to US$ ${p.amountUsd} for meals and incidentals, per day`;
  return `US State Department maximum allowance for its own travellers (${p.edition} table, row effective ${formatDate(p.rowEffectiveDate)}): ${what}. Not a typical price.`;
}

// ---------- Visa ----------
export const VISA_SCOPE =
  'For Indian ordinary passport holders travelling as tourists. Government fee only; service or agent charges are extra.';
export const VISA_CAVEAT =
  'Rules and fees change without notice. Check the official source before you book or travel. Entry is decided at the border.';
/** The whole visa sentence of section 10. */
export const VISA_SENTENCE = `${VISA_SCOPE} ${VISA_CAVEAT}`;
export const VISA_NEEDS_CONFIRMATION = 'Needs confirmation: see the official source';
export const VISA_CHOOSE_PASSPORT = 'Choose a passport to see visa information.';
export const VISA_LINK_ONLY = 'Check the official source for visa requirements.';
export const VISA_NO_INFORMATION = 'No visa information held: see the official source';
export const VISA_FEE_NOT_STATED = 'Fee not stated: see the official source';
export const VISA_NOT_REQUIRED = 'The official source states that no visa is required.';
export const VISA_STATED_FREE = 'Stated as free by the official source.';
export const VISA_AT_LEAST = 'At least: a mandatory charge exists whose amount is not published.';
export const VISA_VARIES_IN_MONTH = 'Visa rules change within this month. The higher cost is shown; check the rule for your arrival date.';
export const visaStayTooLong = (tripDays: number, stayDays: number): string =>
  `This trip (${tripDays} days) is longer than the permitted stay (${stayDays} days): see the official source`;
/** Free official pre-arrival forms: paid look-alike sites exist. */
export const FREE_ON_OFFICIAL_SITE = 'Free on the official site.';

// ---------- Holidays ----------
export const HOLIDAY_ON_THESE_DATES = 'Public holiday on these dates: may be busier.';
/** For a month-only trip: never "on these dates". `yearMonth` is "YYYY-MM". */
export const holidaysInMonth = (yearMonth: string, names: string[]): string =>
  `Public holidays in ${monthName(yearMonth)}: ${names.join(', ')}; may be busier.`;

// ---------- Climate ----------
export const CLIMATE_AREA_AVERAGE =
  'Climate figures are long-term averages for the surrounding area, not a forecast. Hill stations and small islands can differ.';

// ---------- Notes the engine attaches ----------
export const SEASON_BOUNDARY_NOTE = 'This trip crosses a season boundary. The season of the start date is used for every night.';
export const monthOnlyNote = (yearMonth: string): string =>
  `No exact dates given: the 15th of ${formatMonthYear(yearMonth)} is used wherever a date is needed.`;
export const childrenAtAdultRate = (what: string): string => `${what}: children are counted at the adult rate (no child price is held).`;
export const NO_BENCHMARK = 'No benchmark';
export const NO_BENCHMARK_FOR_DATES = 'No benchmark for these dates';
export const UNDER_REVIEW = 'Under review, no benchmark';
export const RATE_UNAVAILABLE = 'Exchange rate unavailable: not included in the total';
export const rateStaleNote = (currency: string, rateDate: string): string =>
  `The ${currency} rate is from ${formatDate(rateDate)} and may be out of date.`;
export const rateUnavailableNote = (label: string, currency: string): string =>
  `${label}: no usable ${currency} exchange rate, so this figure is not included in the total.`;

/** "Thailand-wide figure" (section 19: a wider row is labelled with the place it describes). */
export const widerFigureLabel = (place: string): string => `${place}-wide figure`;
