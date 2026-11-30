// The visa line (plan 5.6 as amended by section 19).
//
//   * Only for international trips (the destination's country is not India).
//   * Only priced for the Indian passport, the only passport the app holds
//     rows for. "Another passport" or "skip" gives the official link only.
//     No passport chosen yet: no amount and no statement about entry at all.
//   * The row is chosen by ARRIVAL date. Routes that depend on a condition are
//     notes, never priced. Among the rest, the tourist default whose permitted
//     stay covers the trip is priced; the others are listed as alternatives.
//   * Amount = (fee + processing fee + other mandatory fee) x travellers on
//     that passport, converted with the one money rule. NULL fee = "not
//     stated" (no amount); 0 = "stated as free" (a real zero).
//   * The amount counts only when the row is verified and was checked within
//     the last 60 days. That is re-applied here against today's date, whatever
//     the cached document says.
// Nothing about eligibility is ever stated.

import { dateOnly, datesInMonth, daysBetween } from './dates';
import { toInrPaise } from './fx';
import { lineTotal, newLine } from './lines';
import type { EstimateInputsDoc, EstimateLine, EstimateNote, PassportChoice, RatesDoc, VisaRow, VisaSummary } from './types';
import {
  VISA_AT_LEAST, VISA_CHOOSE_PASSPORT, VISA_FEE_NOT_STATED, VISA_NOT_REQUIRED, VISA_LINK_ONLY, VISA_NEEDS_CONFIRMATION, VISA_NO_INFORMATION,
  VISA_STATED_FREE, VISA_VARIES_IN_MONTH, RATE_UNAVAILABLE, rateStaleNote, rateUnavailableNote, visaStayTooLong,
} from './wording';

/** A visa figure last checked longer ago than this is hidden. */
export const VISA_MAX_AGE_DAYS = 60;
/** The app's home country in this release: "international" means anywhere else. */
export const HOME_COUNTRY = 'IN';

export interface VisaInput {
  doc: EstimateInputsDoc; rates: RatesDoc | null | undefined; today: string;
  /** Arrival date, the trip's calendar days and the group size. */
  startDate: string; tripDays: number; travellers: number;
  /** "YYYY-MM" for a month-only trip: every arrival date in the month is then considered. */
  month?: string | null;
  passportChoice: PassportChoice; passportTravellers?: number | null;
}
export interface VisaOutcome { summary: VisaSummary; line: EstimateLine | null; warnings: EstimateNote[] }

/** Re-applies the database's rule against today's date (the browser caches the document). */
export function visaNeedsConfirmation(row: VisaRow, today: string): boolean {
  if (row.needs_confirmation || row.verification_status !== 'verified') return true;
  const age = daysBetween(dateOnly(row.last_verified_at), today);
  return age == null || age > VISA_MAX_AGE_DAYS;
}

const validOn = (row: VisaRow, date: string): boolean =>
  (row.valid_from == null || row.valid_from <= date) && (row.valid_until == null || date <= row.valid_until);
const coversStay = (row: VisaRow, tripDays: number): boolean => row.stay_days == null || row.stay_days >= tripDays;
/** Latest rule first, then id, so the choice never depends on list order. */
const newestFirst = (a: VisaRow, b: VisaRow): number =>
  (b.valid_from ?? '').localeCompare(a.valid_from ?? '') || a.id.localeCompare(b.id);

const emptySummary = (kind: VisaSummary['kind'], link: string | null): VisaSummary => ({
  kind, visaId: null, link, sourceOwner: null, components: [], currency: null, atLeast: false, atLeastLabel: null,
  variesWithinMonth: false, showScopeSentence: false, notes: [], alternatives: [], conditionalRoutes: [], freeFormNote: null,
});

/** The answer for one arrival date, Indian passport. */
function onArrival(p: VisaInput, arrival: string): VisaOutcome {
  const { doc, today } = p;
  const countryLink = doc.country.visa_information_url;
  const rows = doc.visa.filter((r) => r.passport_country === HOME_COUNTRY && validOn(r, arrival)
    && (r.valid_until == null || r.valid_until >= today));
  const conditional = rows.filter((r) => r.conditional).sort(newestFirst);
  const open = rows.filter((r) => !r.conditional).sort(newestFirst);
  const conditionalRoutes = conditional.map((r) => ({ visaId: r.id, visaType: r.visa_type, conditionsNote: r.conditions_note, link: r.link }));

  const people = Number.isInteger(p.passportTravellers) && p.passportTravellers! >= 1 && p.passportTravellers! <= p.travellers
    ? p.passportTravellers! : p.travellers;
  const base = (row: VisaRow | null): EstimateLine => newLine({
    key: 'visa', category: 'visa', label: row?.visa_type ? `Visa: ${row.visa_type}` : 'Visa',
    unitType: 'per_person', quantity: 1, people, days: 1, visaId: row?.id ?? null, sourceId: row?.source_id ?? null,
    verificationStatus: row?.verification_status ?? null, lastVerifiedAt: row?.last_verified_at ?? null,
  });

  if (open.length === 0) {
    const summary = { ...emptySummary('no_information', countryLink), conditionalRoutes, notes: [VISA_NO_INFORMATION] };
    return { summary, line: { ...base(null), note: VISA_NO_INFORMATION }, warnings: [] };
  }

  // Section 19: the tourist default whose permitted stay covers the trip.
  const defaults = open.filter((r) => r.is_default);
  const pool = defaults.length > 0 ? defaults : open;
  const fits = pool.find((r) => coversStay(r, p.tripDays));
  const row = fits ?? pool[0]!;
  const summary: VisaSummary = {
    ...emptySummary('priced', row.link ?? countryLink),
    visaId: row.id, sourceOwner: row.source_owner, showScopeSentence: true, conditionalRoutes,
    alternatives: open.filter((r) => r.id !== row.id).map((r) => ({ visaId: r.id, visaType: r.visa_type, entryMode: r.entry_mode, stayDays: r.stay_days })),
    freeFormNote: row.free_form_note,
  };
  const noAmount = (kind: VisaSummary['kind'], text: string): VisaOutcome => ({
    summary: { ...summary, kind, notes: [text] }, line: { ...base(row), status: 'missing', note: text }, warnings: [],
  });

  if (!fits) return noAmount('stay_too_long', visaStayTooLong(p.tripDays, row.stay_days!));
  if (visaNeedsConfirmation(row, today)) return noAmount('needs_confirmation', VISA_NEEDS_CONFIRMATION);
  // A visa-free row has no fee to state: that is "no visa needed", not a gap.
  // (A visa-on-arrival or e-visa row with no stated fee stays a gap.)
  if (row.fee_minor == null && row.entry_mode === 'visa_free' && !row.has_unquantified_extra) {
    const free = base(row);
    free.status = 'benchmark';
    free.unitPriceMinor = 0;
    free.totalMinor = 0;
    free.note = VISA_NOT_REQUIRED;
    return { summary: { ...summary, notes: [VISA_NOT_REQUIRED] }, line: free, warnings: [] };
  }
  if (row.fee_minor == null || row.fee_currency == null) return noAmount('fee_not_stated', VISA_FEE_NOT_STATED);

  // Every stated component, each with its label. NULL processing or other fee = none stated.
  const components = [{ label: 'Visa fee', amountMinor: row.fee_minor }];
  if (row.processing_fee_minor != null) components.push({ label: 'Processing fee', amountMinor: row.processing_fee_minor });
  if (row.other_mandatory_fee_minor != null) components.push({ label: row.other_mandatory_fee_label ?? 'Other mandatory fee', amountMinor: row.other_mandatory_fee_minor });
  const amount = components.reduce((t, c) => t + c.amountMinor, 0);
  summary.components = components;
  summary.currency = row.fee_currency;
  summary.atLeast = row.has_unquantified_extra;
  summary.atLeastLabel = row.has_unquantified_extra ? row.unquantified_extra_label : null;
  if (summary.atLeast) summary.notes.push(VISA_AT_LEAST);
  if (amount === 0) summary.notes.push(VISA_STATED_FREE);

  const conv = toInrPaise(amount, row.fee_currency, doc.currencies, p.rates, today);
  if (!conv.ok) {
    const line = { ...base(row), status: 'rate_unavailable' as const, note: RATE_UNAVAILABLE };
    return {
      summary: { ...summary, kind: 'rate_unavailable' }, line,
      warnings: [{ code: 'rate_unavailable', text: rateUnavailableNote(line.label, row.fee_currency) }],
    };
  }
  const line = base(row);
  line.status = 'benchmark';
  line.unitPriceMinor = conv.unitInrMinor;
  line.totalMinor = lineTotal(conv.unitInrMinor, line);
  line.original = { amountMinor: amount, currency: row.fee_currency, exponent: conv.exponent };
  line.rate = conv.rate; line.rateDate = conv.rateDate; line.rateId = conv.rateId; line.rateStale = conv.stale;
  line.atLeast = row.has_unquantified_extra;
  line.note = amount === 0 ? VISA_STATED_FREE : null;
  const warnings = conv.stale && conv.rateDate ? [{ code: 'rate_stale', text: rateStaleNote(row.fee_currency, conv.rateDate) }] : [];
  return { summary, line, warnings };
}

/** The visa answer for a trip: the summary for the screen, the line for the estimate (or none). */
export function visaOutcome(p: VisaInput): VisaOutcome {
  const countryLink = p.doc.country.visa_information_url;
  // "International" means the destination's country differs from India.
  if (p.doc.destination.country_code === HOME_COUNTRY) return { summary: emptySummary('not_applicable', null), line: null, warnings: [] };
  // No passport chosen: no amount, no entry statement, and nothing counted as missing.
  if (p.passportChoice == null) return { summary: { ...emptySummary('choose_passport', countryLink), notes: [VISA_CHOOSE_PASSPORT] }, line: null, warnings: [] };
  // Another passport, or skipped: the official source only.
  if (p.passportChoice !== 'IN') return { summary: { ...emptySummary('link_only', countryLink), notes: [VISA_LINK_ONLY] }, line: null, warnings: [] };

  const nominal = onArrival(p, p.startDate);
  if (!p.month) return nominal;

  // Month-only trip (plan 5.3): where the answer differs inside the month, the
  // higher cost is shown and flagged.
  let pick = nominal, varies = false;
  for (const day of datesInMonth(p.month)) {
    const o = onArrival(p, day);
    if (o.summary.visaId !== nominal.summary.visaId || o.summary.kind !== nominal.summary.kind) varies = true;
    if ((o.line?.totalMinor ?? -1) > (pick.line?.totalMinor ?? -1)) pick = o;
  }
  if (!varies) return nominal;
  return { ...pick, summary: { ...pick.summary, variesWithinMonth: true, notes: [...pick.summary.notes, VISA_VARIES_IN_MONTH] } };
}
