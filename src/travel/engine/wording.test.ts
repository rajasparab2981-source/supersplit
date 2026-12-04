import { describe, expect, it } from 'vitest';
import * as w from './wording';

// The exact text is the contract. A change here is a change to what users read.
describe('fixed wording', () => {
  it('the estimate', () => {
    expect(w.ESTIMATE_NOT_A_QUOTE).toBe('Estimate, not a quote. Prices change; check before you book.');
    expect(w.rateLabel('2026-11-30')).toBe('Indicative reference rate as of 30 November 2026. Card, ATM and cash rates differ.');
    expect(w.CONVERTED_AMOUNT_CAVEAT).toBe('A foreign amount converted to rupees is not the final cost to an Indian traveller: bank mark-ups and tax collected at source apply.');
    expect(w.CONFIDENCE_SENTENCE).toBe('This rates how well each figure is sourced and how recently it was checked. It is not a prediction of what you will pay.');
    expect(w.ownFiguresText(5, 9)).toBe('5 of 9 lines are your own figures');
    expect(w.DAY_POLICY).toBe('Days are calendar days including arrival and departure. Nights are days minus one. Food and local transport count every calendar day in full.');
  });
  it('lines', () => {
    expect(w.GETTING_THERE_OWN_FIGURE).toBe('Getting there: your own figure.');
    expect(w.researchAsOf('2026-11-03')).toBe('SplitPro research, as of November 2026.');
    expect(w.fromPriceSentence('₹1,200')).toBe('From ₹1,200: the lowest posted price; yours may be higher.');
    expect(w.INCLUDES_FROM_PRICES).toBe("includes 'from' prices; the real cost may be higher");
    expect(w.widerFigureLabel('Testland')).toBe('Testland-wide figure');
  });
  it('official maximums', () => {
    expect(w.officialMaximumSentence('XTS 182')).toBe('Official maximum allowance for government travellers: up to XTS 182. Not a typical price.');
    expect(w.usStateDeptSentence({ edition: 'November 2026', rowEffectiveDate: '2026-10-01', amountUsd: '182', kind: 'lodging' }))
      .toBe('US State Department maximum allowance for its own travellers (November 2026 table, row effective 1 October 2026): up to US$ 182 per night. Not a typical price.');
    expect(w.usStateDeptSentence({ edition: 'November 2026', rowEffectiveDate: '2026-10-01', amountUsd: '95', kind: 'meals_and_incidentals' }))
      .toBe('US State Department maximum allowance for its own travellers (November 2026 table, row effective 1 October 2026): up to US$ 95 for meals and incidentals, per day. Not a typical price.');
  });
  it('visa', () => {
    expect(w.VISA_SCOPE).toBe('For Indian ordinary passport holders travelling as tourists. Government fee only; service or agent charges are extra.');
    expect(w.VISA_CAVEAT).toBe('Rules and fees change without notice. Check the official source before you book or travel. Entry is decided at the border.');
    expect(w.VISA_SENTENCE).toBe('For Indian ordinary passport holders travelling as tourists. Government fee only; service or agent charges are extra. Rules and fees change without notice. Check the official source before you book or travel. Entry is decided at the border.');
    expect(w.VISA_NEEDS_CONFIRMATION).toBe('Needs confirmation: see the official source');
    expect(w.FREE_ON_OFFICIAL_SITE).toBe('Free on the official site.');
    expect(w.visaStayTooLong(45, 30)).toBe('This trip (45 days) is longer than the permitted stay (30 days): see the official source');
  });
  it('holidays and climate', () => {
    expect(w.HOLIDAY_ON_THESE_DATES).toBe('Public holiday on these dates: may be busier.');
    expect(w.holidaysInMonth('2027-01', ['Test Day', 'Another Test Day'])).toBe('Public holidays in January: Test Day, Another Test Day; may be busier.');
    expect(w.holidaysInMonth('2027-01', ['Test Day'])).not.toContain('on these dates');
    expect(w.CLIMATE_AREA_AVERAGE).toBe('Climate figures are long-term averages for the surrounding area, not a forecast. Hill stations and small islands can differ.');
  });
  it('the estimator screens', () => {
    expect(w.subtotalExcludes(['accommodation', 'food'])).toBe('Subtotal: excludes accommodation, food');
    expect(w.contingencyLine(10)).toBe('Contingency: 10% on every category above');
    expect(w.typicalRange('₹1,000', '₹2,000')).toBe('Typical range: ₹1,000 to ₹2,000');
    expect(w.REFERENCE_ONLY).toBe('Shown for reference only. It is never added to a total.');
    expect(w.PLANNED_ONLY).toBe('These are planned figures only. What you really spend is tracked separately once you add expenses.');
    expect(w.PREMIUM_TO_SAVE).toBe('Estimating is free. Saving an estimate and creating a trip from it are part of Premium.');
    expect(w.OFFLINE).toBe('You are offline. Connect to the internet and try again.');
    expect(w.PASSPORT_NOT_INDIAN).toBe('Visa costs are shown for the Indian passport only. For any other passport, check the official source.');
    expect(w.groupFit(4, 2, 1)).toBe('4 members; estimate is for 2 adults and 1 child');
    expect(w.groupFit(1, 1, 0)).toBe('1 member; estimate is for 1 adult and 0 children');
    expect(w.PEOPLE_TAB_LIMITATION).toBe('Known limit: the People tab in the Planner splits each line across the members of the group. That can differ from the number of travellers in this estimate.');
    expect(w.lineChanged('Food', '₹500', '₹600')).toBe('Food: was ₹500, now ₹600');
    expect(w.lineLostBenchmark('Food', '₹500')).toBe('Food: was ₹500, now no benchmark');
    expect(w.tooManyLines(60)).toBe('A trip can be created with up to 60 lines. Mark some lines as not needed in Customise.');
    expect(w.ratesSource('Test feed', '2026-11-30')).toBe('Exchange rates: Test feed, rate date 30 November 2026.');
  });
  it('climate and holiday lines leave out what is not held', () => {
    expect(w.climateSentence({ month: 'January', meanTempC: 24.4, rainfallMm: 12, season: 'peak', demand: 'high' }))
      .toBe('January: about 24°C on average, about 12 mm of rain, peak season, high demand.');
    expect(w.climateSentence({ month: 'January', meanTempC: null, rainfallMm: 0, season: null, demand: null })).toBe('January: about 0 mm of rain.');
    expect(w.climateSentence({ month: 'January', meanTempC: null, rainfallMm: null, season: null, demand: null })).toBeNull();
    expect(w.holidayLine('2027-01-26', 'Test Day', false)).toBe('26 January 2027: Test Day');
    expect(w.holidayLine('2027-01-26', 'Test Day', true)).toBe('26 January 2027: Test Day (date not confirmed)');
  });
  it('no sentence uses an em dash', () => {
    for (const [name, value] of Object.entries(w)) if (typeof value === 'string') expect(value, name).not.toContain('—');
  });
  it('formats published amounts as plain text', () => {
    expect(w.formatMinor(18200, 2)).toBe('182.00');
    expect(w.formatMinor(123456789, 2)).toBe('1,234,567.89');
    expect(w.formatMinor(9000, 0)).toBe('9,000');
    expect(w.formatMinor(12345, 3)).toBe('12.345');
  });
});
