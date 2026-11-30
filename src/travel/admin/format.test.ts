// Wording and small helpers of the cost data screens. Amounts here are made-up test values, not prices.
import { describe, expect, it } from 'vitest';
import {
  FIGURE_CATEGORIES, basisLabel, categoryLabel, changedFields, codify, coverageStatus, figureAmount, figureRange, figureStatus,
  flagText, fmtDay, formatAmount, formatMinor, friendlyError, historyAction, humanise, isDecimal, isHttpsOrEmpty,
  isThreeReadingsRefusal, jobLabel, latestPerCurrency, levelLabel, levelsFor, logStatus, minorToDecimal, needsReadings, overdueText,
  publishPreview, rateStatus, readingStatus, refreshMessage, rupeesPerUnit, savedMessage, seasonText, slugify, unitWords, unitsFor,
} from './format';

describe('amounts', () => {
  it('shows a stored decimal with its currency and thousands separators', () => {
    expect(formatAmount('3000.50', 'XTS')).toBe('XTS 3,000.50');
    expect(formatAmount('1234567', 'XXX')).toBe('XXX 1,234,567');
    expect(formatAmount('0.500', 'XTS')).toBe('XTS 0.500');
    expect(formatAmount('12', null)).toBe('12');
    expect(formatAmount(null, 'XTS')).toBe('');
    expect(formatAmount('', 'XTS')).toBe('');
  });

  it('turns minor units into decimals by the number of decimal places of the currency', () => {
    expect(minorToDecimal(300050, 2)).toBe('3000.50');
    expect(minorToDecimal(5, 2)).toBe('0.05');
    expect(minorToDecimal(1500, 0)).toBe('1500');
    expect(minorToDecimal(1500, 3)).toBe('1.500');
    expect(minorToDecimal(0, 2)).toBe('0.00');
    expect(minorToDecimal(null, 2)).toBe('');
    expect(formatMinor(300050, 'XTS', 2)).toBe('XTS 3,000.50');
    expect(formatMinor(1500, 'XXX', 0)).toBe('XXX 1,500');
    expect(formatMinor(1234567, 'XTS', 3)).toBe('XTS 1,234.567');
  });

  it('words the headline amount by the kind of figure', () => {
    expect(figureAmount({ basis: 'observed', currency_code: 'XTS', amount_typical: '100.00' })).toBe('XTS 100.00');
    expect(figureAmount({ basis: 'from_price', currency_code: 'XTS', amount_typical: '100.00' })).toBe('from XTS 100.00');
    expect(figureAmount({ basis: 'ceiling', currency_code: 'XTS', amount_high: '250.00' })).toBe('up to XTS 250.00');
    expect(figureAmount({ basis: 'observed', currency_code: 'XTS' })).toBe('');
    expect(figureRange({ basis: 'observed', currency_code: 'XTS', amount_low: '80.00', amount_high: '120.00' })).toBe('XTS 80.00 to 120.00');
    expect(figureRange({ basis: 'observed', currency_code: 'XTS', amount_low: '80.00', amount_high: '80.00' })).toBe('');
    expect(figureRange({ basis: 'ceiling', currency_code: 'XTS', amount_low: null, amount_high: '250.00' })).toBe('');
  });

  it('previews what publishing readings will store: lowest, middle, highest', () => {
    expect(publishPreview(['30.00', '10.00', '20.00'])).toEqual({ low: '10.00', middle: '20.00', high: '30.00' });
    expect(publishPreview(['10.00', '20.00', '40.00', '30.00'])).toEqual({ low: '10.00', middle: '25.00', high: '40.00' });
    expect(publishPreview(['10.01', '10.02'])).toEqual({ low: '10.01', middle: '10.02', high: '10.02' });   // halves round up
    expect(publishPreview(['7'])).toEqual({ low: '7', middle: '7', high: '7' });
    expect(publishPreview(['100', '9'])).toEqual({ low: '9', middle: '55', high: '100' });                  // numeric, not text, order
    expect(publishPreview([])).toBeNull();
    expect(publishPreview(['10.00', null])).toBeNull();
  });

  it('accepts only ordinary decimals', () => {
    for (const ok of ['0', '12', '3000.50', '0.005']) expect(isDecimal(ok), ok).toBe(true);
    for (const bad of ['', '-1', '1,000', '1.', '.5', '1.2345', 'abc', '1e3']) expect(isDecimal(bad), bad).toBe(false);
  });
});

describe('units, categories and levels in words', () => {
  it('says each unit in words', () => {
    expect(unitWords('per_room_per_night')).toBe('per room per night');
    expect(unitWords('per_person_per_day')).toBe('per person per day');
    expect(unitWords('per_ride')).toBe('per person per ride');
    expect(unitWords('per_group')).toBe('for the whole group, once');
    expect(unitWords('per_something_new')).toBe('per something new');
    expect(unitWords(null)).toBe('');
  });

  it('offers only the units and levels a category allows', () => {
    expect(unitsFor('accommodation').map((o) => o.value)).toEqual(['per_room_per_night', 'per_person_per_night']);
    expect(unitsFor('food').map((o) => o.value)).toEqual(['per_person_per_day']);
    expect(unitsFor('entry_levy').map((o) => o.value)).toEqual(['per_person']);
    expect(unitsFor('nothing')).toEqual([]);
    expect(levelsFor('food')?.map((o) => o.value)).toContain('street_food');
    expect(levelsFor('activities')).toBeNull();
  });

  it('labels categories, levels and kinds of figure', () => {
    expect(categoryLabel('local_transport')).toBe('Getting around');
    expect(categoryLabel('flights')).toBe('Getting there');
    expect(FIGURE_CATEGORIES.map((o) => o.value)).toEqual(['accommodation', 'food', 'local_transport', 'activities', 'entry_levy', 'insurance', 'connectivity', 'misc']);
    expect(levelLabel('budget_hotel')).toBe('Budget hotel');
    expect(levelLabel('city_museum_pass')).toBe('City museum pass');
    expect(basisLabel('observed')).toBe('Typical');
    expect(basisLabel('from_price')).toBe('From price');
    expect(basisLabel('ceiling')).toBe('Official maximum');
    expect(humanise('constructor')).toBe('Constructor');   // never an inherited property
    expect(needsReadings('operator_research')).toBe(true);
    expect(needsReadings('official')).toBe(false);
  });
});

describe('status labels', () => {
  it('labels figure, reading, coverage, rate and log statuses with a tone', () => {
    expect(figureStatus('verified')).toEqual({ label: 'Verified', tone: 'ok' });
    expect(figureStatus('unverified')).toEqual({ label: 'Unverified', tone: 'warn' });
    expect(figureStatus('needs_review')).toEqual({ label: 'Held for review', tone: 'bad' });
    expect(figureStatus('retired')).toEqual({ label: 'Retired', tone: 'mute' });
    expect(readingStatus('flagged').tone).toBe('bad');
    expect(readingStatus('pending').label).toBe('Waiting');
    expect(coverageStatus('partial')).toEqual({ label: 'Partial', tone: 'info' });
    expect(coverageStatus('manual_only')).toEqual({ label: 'You type it', tone: 'mute' });
    expect(rateStatus('quarantined').label).toBe('Held');
    expect(logStatus('failed').tone).toBe('bad');
    expect(figureStatus('something_else')).toEqual({ label: 'Something else', tone: 'mute' });
    expect(figureStatus(null).label).toBe('Unknown');
  });

  it('explains quality flags in plain words', () => {
    expect(flagText('jump_over_50pct')).toBe('more than 50% away from the current figure');
    expect(flagText('missing_source_link')).toMatch(/no page address/);
    expect(flagText('brand_new_flag')).toBe('brand new flag');
  });

  it('names jobs', () => {
    expect(jobLabel('rates:frankfurter_v2')).toBe('Exchange rates');
    expect(jobLabel('import:benchmarks')).toBe('Import: benchmarks');
    expect(jobLabel('')).toBe('Update');
  });
});

describe('dates', () => {
  it('formats a date or timestamp without depending on the time zone', () => {
    expect(fmtDay('2026-11-30')).toBe('30 Nov 2026');
    expect(fmtDay('2027-01-05T23:59:59.000Z')).toBe('5 Jan 2027');
    expect(fmtDay(null)).toBe('');
    expect(fmtDay('2026-13-01')).toBe('');
  });

  it('words a season and an overdue count', () => {
    expect(seasonText('11-01', '02-28')).toBe('1 Nov to 28 Feb');
    expect(seasonText(null, null)).toBe('All year');
    expect(overdueText(1)).toBe('1 day overdue');
    expect(overdueText(12)).toBe('12 days overdue');
    expect(overdueText(0)).toBe('due today');
  });
});

describe('exchange rates', () => {
  it('keeps the newest rate of each currency, A to Z', () => {
    const rows = [
      { id: 3, quote: 'XTS', rate_date: '2026-11-30' }, { id: 4, quote: 'XXX', rate_date: '2026-11-29' },
      { id: 1, quote: 'XTS', rate_date: '2026-11-28' }, { id: 5, quote: 'AAA', rate_date: '2026-11-01' },
    ];
    expect(latestPerCurrency(rows).map((r) => r.id)).toEqual([5, 3, 4]);
    expect(latestPerCurrency([])).toEqual([]);
  });

  it('turns "units per rupee" into rupees per unit', () => {
    expect(rupeesPerUnit(0.5)).toBe('2');
    expect(rupeesPerUnit('4')).toBe('0.25');
    expect(rupeesPerUnit(3)).toBe('0.3333');
    expect(rupeesPerUnit(0)).toBe('');
    expect(rupeesPerUnit('abc')).toBe('');
  });

  it('reports a refresh in a sentence', () => {
    expect(refreshMessage({ ok: true, skipped: true })).toMatch(/already stored/);
    expect(refreshMessage({ ok: true, accepted: 3, quarantined: 1, rejected: 0, skipped_existing: 2 })).toBe('Rates refreshed: 3 rates accepted, 1 held for your check, 2 already stored.');
    expect(refreshMessage({ ok: false, error: 'The rates service answered with status 500' })).toBe('The rates could not be refreshed. The rates service answered with status 500');
  });
});

describe('history', () => {
  it('lists what changed, leaving out housekeeping values', () => {
    const oldRow = { verification_status: 'unverified', label: 'A', updated_at: '1', verified_by: null, internal_notes: null };
    const newRow = { verification_status: 'verified', label: 'A', updated_at: '2', verified_by: 'u', internal_notes: 'x' };
    expect(changedFields(oldRow, newRow).map((c) => c.label)).toEqual(['Status', 'Notes']);
    expect(changedFields(null, newRow)).toEqual([]);
  });

  it('names the action', () => {
    expect(historyAction('insert', null, { verification_status: 'unverified' })).toBe('Added');
    expect(historyAction('insert', null, { verification_status: 'needs_review' })).toBe('Added, held for review');
    expect(historyAction('update', { verification_status: 'unverified' }, { verification_status: 'retired' })).toBe('Retired');
    expect(historyAction('update', { verification_status: 'needs_review' }, { verification_status: 'verified' })).toBe('Marked as checked');
    expect(historyAction('update', { verification_status: 'verified', last_verified_at: 'a' }, { verification_status: 'verified', last_verified_at: 'b' })).toBe('Checked again');
    expect(historyAction('update', { verification_status: 'unverified', label: 'a' }, { verification_status: 'unverified', label: 'b' })).toBe('Changed');
  });
});

describe('messages', () => {
  it('turns errors into sentences the owner can act on', () => {
    expect(friendlyError({ code: '42501', message: 'permission denied' })).toBe('Only an app administrator can do this.');
    expect(friendlyError({ code: 'TIMEOUT', message: 'x' })).toMatch(/may or may not have been saved/);
    expect(friendlyError({ code: 'PGRST202', message: 'Could not find the function' })).toMatch(/not set up/);
    expect(friendlyError(new TypeError('Failed to fetch'))).toMatch(/offline/);
    expect(friendlyError({ code: '22023', message: 'The reason is too long (max 300 characters)' })).toBe('The reason is too long (max 300 characters)');
    expect(friendlyError(null)).toBe('Something went wrong. Please try again.');
  });

  it('recognises the three-readings refusal', () => {
    expect(isThreeReadingsRefusal(new Error('A figure from SplitPro research needs at least three readings from three different pages (each with its own source_url)'))).toBe(true);
    expect(isThreeReadingsRefusal(new Error('Every reading must be approved before it can be published'))).toBe(false);
  });

  it('says what a save did', () => {
    expect(savedMessage({ action: 'unchanged', status: 'unverified', flags: [] })).toMatch(/Nothing changed/);
    expect(savedMessage({ action: 'inserted', status: 'unverified', flags: [] })).toMatch(/unverified until you check it/);
    expect(savedMessage({ action: 'replaced', status: 'unverified', flags: [] })).toMatch(/old one is retired/);
    expect(savedMessage({ action: 'inserted', status: 'needs_review', flags: ['jump_over_50pct'] }))
      .toBe('Saved, but held for review (more than 50% away from the current figure). Nothing users see has changed yet.');
  });
});

describe('form helpers', () => {
  it('makes a short web name and a short code from a name', () => {
    expect(slugify('Kuala Lumpur')).toBe('kuala-lumpur');
    expect(slugify('  Île-de-France!  ')).toBe('ile-de-france');
    expect(codify('City Museum pass')).toBe('city_museum_pass');
  });

  it('accepts only https addresses, or none', () => {
    expect(isHttpsOrEmpty('')).toBe(true);
    expect(isHttpsOrEmpty('https://example.org/page')).toBe(true);
    expect(isHttpsOrEmpty('http://example.org')).toBe(false);
    expect(isHttpsOrEmpty('example.org')).toBe(false);
    expect(isHttpsOrEmpty('https://example.org/' + 'a'.repeat(500))).toBe(false);
  });
});
