// How the estimator's numbers and labels are written. No React, no network,
// no clock. Every amount shown comes from the engine's result or from what the
// user typed; nothing here makes a number up.

import { fmtINR } from '../../lib/money';
import { formatDate, formatMonthYear, monthName } from '../engine/dates';
import { CATEGORY_ORDER } from '../engine/lines';
import type {
  ConfidenceLevel, EstimateCategory, EstimateInputsDoc, EstimateLine, EstimateResult, LineUnit, RatesDoc, SourceRow,
  StyleEstimate, TravelStyle, UpperReference,
} from '../engine/types';
import * as w from '../engine/wording';
import type { Comparison, LineChange } from './saved';

/** What is shown where there is no figure. Never "0". */
export const NO_FIGURE = '-';

/** INR paise as rupees. Paise are shown whenever there are any, so the lines shown add up to the total shown. */
export function inr(minor: number | null | undefined): string {
  if (minor == null || !Number.isFinite(minor)) return NO_FIGURE;
  return fmtINR(minor / 100, minor % 100 !== 0);
}

/** A published amount in its own currency: "USD 182.00". */
export const foreign = (amountMinor: number, currency: string, exponent: number | null): string =>
  `${currency} ${w.formatMinor(amountMinor, exponent ?? 2)}`;

export const STYLE_LABELS: Readonly<Record<TravelStyle, string>> = { budget: 'Budget', comfort: 'Comfort', luxury: 'Luxury' };

const CATEGORY_TITLES: Readonly<Record<EstimateCategory, string>> = {
  getting_there: 'Getting there', accommodation: 'Accommodation', food: 'Food', local_transport: 'Local transport',
  activities: 'Activities', visa: 'Visa', entry_levy: 'Entry charges', insurance: 'Insurance',
  connectivity: 'SIM and internet', shopping: 'Shopping', misc: 'Other',
};
export const categoryTitle = (c: EstimateCategory): string => CATEGORY_TITLES[c] ?? c;
/** The same, inside a sentence: "accommodation". "SIM" keeps its capitals. */
export const categoryWords = (c: EstimateCategory): string => (c === 'connectivity' ? CATEGORY_TITLES[c] : categoryTitle(c).toLowerCase());

/** The headline label: "Group total", or "Subtotal: excludes accommodation, food" when a required category has no figure. */
export const headline = (est: StyleEstimate): string =>
  (est.partial ? w.subtotalExcludes(est.excludedCategories.map(categoryWords)) : w.GROUP_TOTAL);

const UNIT_WORDS: Readonly<Record<LineUnit, string>> = {
  per_room_per_night: 'per room per night', per_person_per_night: 'per person per night',
  per_person_per_day: 'per person per day', per_group_per_day: 'per vehicle or group per day',
  per_ride: 'per ride', per_journey: 'per journey', per_activity: 'per person',
  per_group: 'for the group', per_person: 'per person', per_trip: 'for the trip', fixed_total: 'in total',
};
export const unitWords = (u: LineUnit | null): string => (u ? UNIT_WORDS[u] : '');

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** What the three whole numbers of a line count, by unit. Null where that number is always 1 and says nothing. */
export function factorNames(unit: LineUnit | null): { quantity: [string, string] | null; people: [string, string] | null; days: [string, string] | null } {
  switch (unit) {
    case 'per_room_per_night': return { quantity: ['room', 'rooms'], people: null, days: ['night', 'nights'] };
    case 'per_person_per_night': return { quantity: null, people: ['person', 'people'], days: ['night', 'nights'] };
    case 'per_person_per_day': return { quantity: null, people: ['person', 'people'], days: ['day', 'days'] };
    case 'per_group_per_day': return { quantity: ['vehicle or group', 'vehicles or groups'], people: null, days: ['day', 'days'] };
    case 'per_ride': return { quantity: ['ride a day', 'rides a day'], people: ['person', 'people'], days: ['day', 'days'] };
    case 'per_journey': return { quantity: ['journey', 'journeys'], people: ['person', 'people'], days: null };
    case 'per_activity': case 'per_person': return { quantity: null, people: ['person', 'people'], days: null };
    default: return { quantity: null, people: null, days: null };
  }
}

/**
 * How a line's total is reached: "₹3,000 per room per night x 2 rooms x 6 nights".
 * A number the user changed is always shown, even where it would normally say nothing.
 */
export function lineFormula(line: EstimateLine): string {
  if (line.unitPriceMinor == null) return '';
  if (line.unitType === 'fixed_total') return `${inr(line.unitPriceMinor)} in total`;
  const names = factorNames(line.unitType);
  const parts = [`${inr(line.unitPriceMinor)} ${unitWords(line.unitType)}`.trim()];
  const add = (n: number, name: [string, string] | null, generic: [string, string]) => {
    if (name) parts.push(plural(n, name[0], name[1]));
    else if (n !== 1) parts.push(plural(n, generic[0], generic[1]));
  };
  add(line.quantity, names.quantity, ['time', 'times']);
  add(line.people, names.people, ['person', 'people']);
  add(line.days, names.days, ['day', 'days']);
  return parts.join(' x ');
}

const sourceOf = (sources: SourceRow[], id: string | null): SourceRow | null => (id ? sources.find((s) => s.id === id) ?? null : null);

/**
 * Where a line's figure comes from, in one line: the user's own figure, or the
 * source's name with its "as of" date (the date the page was read; for a visa
 * row, the date it was last checked).
 */
export function lineSource(line: EstimateLine, sources: SourceRow[]): string {
  if (line.status === 'user') return line.category === 'getting_there' && !line.overridden ? w.GETTING_THERE_OWN_FIGURE : `${w.OWN_FIGURE}.`;
  if (line.status !== 'benchmark') return '';
  const source = sourceOf(sources, line.sourceId);
  if (line.category === 'visa') {
    const checked = line.lastVerifiedAt ? `, checked ${formatDate(line.lastVerifiedAt)}` : '';
    return `${source?.name ?? 'Official source'}${checked}.`;
  }
  if (source?.source_type === 'operator_research' && line.observedOn) return w.researchAsOf(line.observedOn);
  const asOf = line.observedOn ? `, as of ${formatMonthYear(line.observedOn)}` : '';
  return `${source?.name ?? 'Source'}${asOf}.`;
}

/** The short labels beside a line: own figure, unverified, wider place, "from", "at least", old rate. */
export function lineTags(line: EstimateLine): { label: string; tone: 'info' | 'warn' | 'mute' }[] {
  const out: { label: string; tone: 'info' | 'warn' | 'mute' }[] = [];
  if (line.status === 'user') out.push({ label: line.totalMinor === 0 ? w.NOT_NEEDED : w.OWN_FIGURE, tone: 'info' });
  if (line.status === 'benchmark' && line.verificationStatus === 'unverified') out.push({ label: w.UNVERIFIED, tone: 'warn' });
  if (line.fromPrice) out.push({ label: 'From price', tone: 'warn' });
  if (line.atLeast) out.push({ label: 'At least', tone: 'warn' });
  if (line.geoScopeLabel) out.push({ label: line.geoScopeLabel, tone: 'mute' });
  if (line.rateStale) out.push({ label: 'Older exchange rate', tone: 'warn' });
  return out;
}

/** The published amount and the rate date of a converted line; "" for a rupee figure. */
export function lineOriginal(line: EstimateLine): string {
  const o = line.original;
  if (!o || o.currency === 'INR' || line.rate == null || !line.rateDate) return '';
  return w.publishedAs(foreign(o.amountMinor, o.currency, o.exponent), line.rateDate);
}

export const CONFIDENCE_LABELS: Readonly<Record<ConfidenceLevel, { label: string; tone: 'ok' | 'info' | 'warn' | 'mute' }>> = {
  high: { label: 'High confidence', tone: 'ok' }, medium: { label: 'Medium confidence', tone: 'info' },
  low: { label: 'Low confidence', tone: 'warn' }, insufficient: { label: 'Insufficient data', tone: 'mute' },
};

/** The lines of one style, grouped by category in the engine's display order. */
export function linesByCategory(est: StyleEstimate): { category: EstimateCategory; lines: EstimateLine[]; total: number | null }[] {
  return CATEGORY_ORDER
    .map((category) => ({ category, lines: est.lines.filter((l) => l.category === category), total: est.categoryTotals[category] ?? null }))
    .filter((g) => g.lines.length > 0);
}

/** The sentence for one official maximum. The US State Department table has its own fixed wording. */
export function upperReferenceSentence(ref: UpperReference, sources: SourceRow[]): string {
  const source = sourceOf(sources, ref.sourceId);
  const amount = w.formatMinor(ref.amountMinor, ref.exponent ?? 2);
  if (ref.currency === 'USD' && /state department/i.test(source?.name ?? '') && ref.sourceEdition && ref.sourceEffectiveDate && ref.kind !== 'other') {
    return w.usStateDeptSentence({ edition: ref.sourceEdition, rowEffectiveDate: ref.sourceEffectiveDate, amountUsd: amount.replace(/\.00$/, ''), kind: ref.kind });
  }
  const what = ref.kind === 'lodging' ? 'per night' : ref.kind === 'meals_and_incidentals' ? 'for meals and incidentals, per day' : unitWords(ref.unitType);
  return w.officialMaximumSentence(`${ref.currency} ${amount} ${what}`.trim());
}

/** The exchange-rate sentences for the rates this style actually used, one per rate date. */
export function rateLines(est: StyleEstimate): string[] {
  const dates = [...new Set(est.lines.filter((l) => l.totalMinor != null && l.rateDate).map((l) => l.rateDate as string))].sort();
  return dates.map((d) => w.rateLabel(d));
}

/** The holiday sentence and the list under it. Null when no public holiday falls in the trip. */
export function holidayNote(result: EstimateResult, month: string | null | undefined): { sentence: string; items: string[] } | null {
  const items = result.holidays.items;
  if (items.length === 0) return null;
  if (result.holidays.mode === 'month' && month) return { sentence: w.holidaysInMonth(month, items.map((h) => h.name)), items: [] };
  return { sentence: w.HOLIDAY_ON_THESE_DATES, items: items.map((h) => w.holidayLine(h.date, h.name, h.tentative)) };
}

const words = (code: string | null): string | null => (code ? code.replace(/_/g, ' ').trim().toLowerCase() || null : null);

/** The climate sentence for the trip's first month, or null when none is held. */
export function climateNote(doc: EstimateInputsDoc, startDate: string): string | null {
  const month = Number(startDate.slice(5, 7));
  const row = doc.seasonal.find((s) => s.month === month);
  if (!row) return null;
  return w.climateSentence({ month: monthName(startDate), meanTempC: row.mean_temp_c, rainfallMm: row.rainfall_mm, season: words(row.season_type), demand: words(row.demand_level) });
}

// ---------- Reopened estimates ----------
export function changeSentence(c: LineChange): string {
  switch (c.kind) {
    case 'changed': return w.lineChanged(c.label, inr(c.before), inr(c.after));
    case 'no_benchmark': return w.lineLostBenchmark(c.label, inr(c.before));
    case 'now_priced': return w.lineNowPriced(c.label, inr(c.after));
    case 'removed': return w.lineRemoved(c.label);
    case 'added': return w.lineAdded(c.label);
  }
}
/** What to say on reopening: nothing when nothing changed. */
export function changeNotice(c: Comparison | null): { title: string; lines: string[] } | null {
  if (!c || c.changes.length === 0) return null;
  return { title: c.versionChanged ? w.RECALCULATED_NEW_DATA : w.RECALCULATED_NEW_RATES, lines: c.changes.map(changeSentence) };
}

// ---------- Data sources ----------
export interface SourceEntry {
  id: string; name: string; type: string; licence: string | null; attribution: string | null;
  /** Who publishes it, where that is held separately from the name (visa rows). */
  owner: string | null;
  /** Null when the source's own rules allow its name only. */
  url: string | null;
  /** True when the link goes to the source's home page, not the exact page. */
  homePageOnly: boolean;
  usedFor: string[];
}
const SOURCE_TYPE_LABELS: Readonly<Record<string, string>> = {
  official: 'Official source', open_statistics: 'Open statistics', allowance_table: 'Official allowance table',
  operator_research: 'SplitPro research', community: 'Community', api: 'Data service',
};
const httpsOnly = (url: string | null | undefined): string | null => (typeof url === 'string' && /^https:\/\/\S+$/.test(url) ? url : null);

/**
 * The sources behind what the estimate shows, each with what it is used for.
 * Built only from the document the server returned: a source that nothing on
 * screen rests on is not listed.
 */
export function sourceEntries(doc: EstimateInputsDoc, result: EstimateResult): SourceEntry[] {
  const used = new Map<string, Set<string>>();
  const note = (id: string | null | undefined, what: string) => {
    if (!id) return;
    if (!used.has(id)) used.set(id, new Set());
    used.get(id)!.add(what);
  };
  for (const est of Object.values(result.styles)) for (const l of est.lines) if (l.status === 'benchmark') note(l.sourceId, categoryTitle(l.category));
  for (const u of result.upperReferences) note(u.sourceId, 'Official maximums (reference only)');
  const visaRow = result.visa.visaId ? doc.visa.find((v) => v.id === result.visa.visaId) ?? null : null;
  if (visaRow) note(visaRow.source_id, 'Visa');
  for (const s of doc.seasonal) note(s.climate_source_id, 'Climate');
  for (const h of result.holidays.items) note(h.source_id, 'Public holidays');
  return doc.sources.filter((s) => used.has(s.id)).map((s) => ({
    id: s.id, name: s.name, type: SOURCE_TYPE_LABELS[s.source_type] ?? 'Source', licence: s.licence, attribution: s.attribution_text,
    owner: visaRow && visaRow.source_id === s.id && visaRow.source_owner && visaRow.source_owner !== s.name ? visaRow.source_owner : null,
    url: s.link_policy === 'name_only' ? null : httpsOnly(s.url), homePageOnly: s.link_policy === 'home_page_only',
    usedFor: [...used.get(s.id)!],
  }));
}

/** One sentence per exchange-rate feed that a shown figure was converted with. */
/** The stored code of a rate feed, as a name a person can read. */
export const rateSourceName = (source: string | null | undefined): string =>
  /^frankfurter/i.test(String(source ?? '')) ? 'Frankfurter' : String(source || 'reference feed').replace(/_/g, ' ');

export function rateSourceLines(result: EstimateResult, rates: RatesDoc | null | undefined): string[] {
  const ids = new Set<string>();
  for (const est of Object.values(result.styles)) for (const l of est.lines) if (l.totalMinor != null && l.rateId != null) ids.add(String(l.rateId));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of rates?.rates ?? []) {
    if (!ids.has(String(r.id))) continue;
    const line = w.ratesSource(rateSourceName(r.source), r.rate_date);
    if (!seen.has(line)) { seen.add(line); out.push(line); }
  }
  return out;
}

// ---------- Problems ----------
export type ProblemKind = 'offline' | 'timeout' | 'premium' | 'not_set_up' | 'other';
/** What went wrong with a call, in words a traveller can act on. `online` is the browser's own view of the connection. */
export function problemOf(e: unknown, online = true): { kind: ProblemKind; message: string } {
  const err = (e ?? {}) as { message?: unknown; code?: unknown };
  const message = typeof err.message === 'string' ? err.message : '';
  if (!online || /failed to fetch|networkerror|load failed|network request failed/i.test(message)) return { kind: 'offline', message: w.OFFLINE };
  // 'TIMEOUT' is TIMEOUT_CODE in ../data (not imported: this file stays free of the network layer).
  if (err.code === 'TIMEOUT') return { kind: 'timeout', message: w.TIMED_OUT };
  if (err.code === 'P0003') return { kind: 'premium', message: w.PREMIUM_REFUSED };
  if (err.code === 'PGRST202' || err.code === '42883' || err.code === '42P01' || err.code === 'PGRST205') return { kind: 'not_set_up', message: w.NOT_SET_UP };
  return { kind: 'other', message: message || w.SOMETHING_WRONG };
}
