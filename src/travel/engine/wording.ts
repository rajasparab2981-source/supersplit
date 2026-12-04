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

// ---------- The estimator's screens (phase 5) ----------
const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export const OWN_FIGURE = 'Your own figure';
export const UNVERIFIED = 'Unverified';
export const NOT_NEEDED = 'Not needed';
export const STYLE_INCOMPLETE = 'Incomplete';
export const GROUP_TOTAL = 'Group total';
/** Plan 5.8: the headline of a partial estimate. `categories` are already in words. */
export const subtotalExcludes = (categories: string[]): string => `Subtotal: excludes ${categories.join(', ')}`;
export const contingencyLine = (pct: number): string => `Contingency: ${pct}% on every category above`;
export const typicalRange = (low: string, high: string): string => `Typical range: ${low} to ${high}`;
/** `amount` is already formatted with its currency ("USD 45.00"); `rateDate` is "YYYY-MM-DD". */
export const publishedAs = (amount: string, rateDate: string): string =>
  `Published as ${amount}. Converted at the rate of ${formatDate(rateDate)}.`;
export const PLANNED_ONLY ='These are planned figures only. What you really spend is tracked separately once you add expenses.';
/** Shown with every official maximum. */
export const REFERENCE_ONLY = 'Shown for reference only. It is never added to a total.';
export const MISSING_INFORMATION = 'These lines have no figure, so they are not in the total. Add your own figure in Customise.';
export const OWN_FIGURE_HINT = 'Hotels and meals often have no figure here yet. Type your own and it is used in all three styles.';
export const LEVEL_PER_STYLE = 'A level you change here applies to this style only. The other two styles keep their own.';
export const PASSPORT_WHY = 'Choose a passport to see visa information. Nothing is assumed.';
export const PASSPORT_NOT_INDIAN = 'Visa costs are shown for the Indian passport only. For any other passport, check the official source.';

// Loading and saving
export const OFFLINE = 'You are offline. Connect to the internet and try again.';
export const TIMED_OUT = 'This is taking too long. Check your connection and try again.';
export const NOT_SET_UP = 'Trip cost estimates are not available yet.';
export const SOMETHING_WRONG = 'Something went wrong. Please try again.';
export const PREMIUM_TO_SAVE = 'Estimating is free. Saving an estimate and creating a trip from it are part of Premium.';
export const PREMIUM_REFUSED = 'This needs Premium. Your estimate is still here.';
export const RETRY_IS_SAFE = 'Trying again is safe: the trip is never created twice.';

// Reopening a draft or a saved estimate
export const RECALCULATED_NEW_DATA = 'The cost data has been updated since you last opened this. It was recalculated with today\'s figures.';
export const RECALCULATED_NEW_RATES = 'This was recalculated with today\'s exchange rates.';
export const DRAFT_RESTORED = 'Your unfinished estimate was restored. It is kept on this device for 7 days.';
export const lineChanged = (label: string, before: string, after: string): string => `${label}: was ${before}, now ${after}`;
export const lineLostBenchmark = (label: string, before: string): string => `${label}: was ${before}, now no benchmark`;
export const lineNowPriced = (label: string, after: string): string => `${label}: had no figure, now ${after}`;
export const lineRemoved = (label: string): string => `${label}: no longer part of this estimate`;
export const lineAdded = (label: string): string => `${label}: new line`;

// Create trip
export const groupFit = (members: number, adults: number, children: number): string =>
  `${count(members, 'member')}; estimate is for ${count(adults, 'adult')} and ${count(children, 'child', 'children')}`;
export const PEOPLE_TAB_LIMITATION =
  'Known limit: the People tab in the Planner splits each line across the members of the group. That can differ from the number of travellers in this estimate.';
export const PARTIAL_HANDOFF = 'This estimate is not complete. The trip is created with the lines listed here and no overall budget.';
export const NO_DATES_SAVED = 'No dates are saved to the trip, because only a month was given.';
export const ALREADY_A_TRIP =
  'A trip was already created from this saved estimate. "Create trip" opens that trip. To plan a different trip, start a new estimate.';
export const NOTHING_TO_SAVE ='There is no line with a figure yet, so there is nothing to save to a trip.';
export const tooManyLines = (max: number): string => `A trip can be created with up to ${max} lines. Mark some lines as not needed in Customise.`;
export const COMFORT_SAVED_AS_STANDARD = 'The Planner calls the Comfort style "Standard".';
export const NEW_GROUP_MEMBERS = 'You are added to the new group. Other travellers are added as names; invite them later from the group.';

// Climate and season
/** `month` is "January"; any part that is not held is left out. Null when nothing is held. */
export function climateSentence(p: { month: string; meanTempC: number | null; rainfallMm: number | null; season: string | null; demand: string | null }): string | null {
  const parts: string[] = [];
  if (p.meanTempC != null) parts.push(`about ${Math.round(p.meanTempC)}°C on average`);
  if (p.rainfallMm != null) parts.push(`about ${Math.round(p.rainfallMm)} mm of rain`);
  if (p.season) parts.push(`${p.season} season`);
  if (p.demand) parts.push(`${p.demand} demand`);
  return parts.length > 0 ? `${p.month}: ${parts.join(', ')}.` : null;
}
export const holidayLine = (date: string, name: string, tentative: boolean): string =>
  `${formatDate(date)}: ${name}${tentative ? ' (date not confirmed)' : ''}`;

// Data sources
export const SOURCES_INTRO = 'Every figure SplitPro shows comes from one of these sources, or from you.';
export const ratesSource = (name: string, rateDate: string): string => `Exchange rates: ${name}, rate date ${formatDate(rateDate)}.`;
export const NO_SOURCES = 'This estimate uses only your own figures, so there are no sources to list.';
