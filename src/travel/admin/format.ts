// Plain-English wording and small pure helpers for the cost data screens.
// No React, no network, no clock: everything here is covered by format.test.ts.

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'mute';
export interface Option { value: string; label: string }

const own = <T>(map: Readonly<Record<string, T>>, key: string | null | undefined): T | undefined =>
  (key != null && Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined);
const lookup = (map: Readonly<Record<string, string>>, key: string | null | undefined, fallback?: string): string =>
  own(map, key) ?? fallback ?? humanise(key);

/** "budget_hotel" -> "Budget hotel". */
export function humanise(code: string | null | undefined): string {
  const s = String(code ?? '').replace(/[_-]+/g, ' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

const options = (map: Readonly<Record<string, string>>): Option[] => Object.entries(map).map(([value, label]) => ({ value, label }));

// ---------- Categories, levels, units ----------
const CATEGORIES: Readonly<Record<string, string>> = {
  accommodation: 'Stay', food: 'Food', local_transport: 'Getting around', activities: 'Things to do',
  entry_levy: 'Entry charge', insurance: 'Insurance', connectivity: 'SIM and data', misc: 'Other',
  visa: 'Visa', flights: 'Getting there',
};
export const categoryLabel = (c: string | null | undefined): string => lookup(CATEGORIES, c);
/** The eight categories a figure can belong to (visa and flights are not figures). */
export const FIGURE_CATEGORIES: Option[] = options(CATEGORIES).filter((o) => o.value !== 'visa' && o.value !== 'flights');
/** The order coverage is shown in. */
export const COVERAGE_ORDER = ['accommodation', 'food', 'local_transport', 'activities', 'entry_levy', 'visa', 'flights'] as const;

const LEVELS: Readonly<Record<string, string>> = {
  hostel_dorm_bed: 'Hostel dorm bed', budget_hotel: 'Budget hotel', standard_hotel: 'Standard hotel',
  premium_hotel: 'Premium hotel', luxury_hotel: 'Luxury hotel', upper_reference: 'Official maximum',
  street_food: 'Street food', local_restaurants: 'Local restaurants', mid_range: 'Mid-range dining',
  premium_dining: 'Premium dining', public_transport: 'Public transport', metro: 'Metro', bus: 'Bus', taxi: 'Taxi',
  ride_hailing: 'Ride-hailing', rental_vehicle: 'Rental vehicle', airport_transfer: 'Airport transfer',
};
export const levelLabel = (s: string | null | undefined): string => lookup(LEVELS, s);

const LEVELS_BY_CATEGORY: Readonly<Record<string, readonly string[]>> = {
  accommodation: ['hostel_dorm_bed', 'budget_hotel', 'standard_hotel', 'premium_hotel', 'luxury_hotel', 'upper_reference'],
  food: ['street_food', 'local_restaurants', 'mid_range', 'premium_dining', 'upper_reference'],
  local_transport: ['public_transport', 'metro', 'bus', 'taxi', 'ride_hailing', 'rental_vehicle', 'airport_transfer'],
};
/** The fixed levels of a category, or null when the category has no fixed list (a short code is typed). */
export function levelsFor(category: string): Option[] | null {
  const list = LEVELS_BY_CATEGORY[category];
  return list ? list.map((value) => ({ value, label: levelLabel(value) })) : null;
}

const UNITS: Readonly<Record<string, string>> = {
  per_room_per_night: 'per room per night', per_person_per_night: 'per person per night',
  per_person_per_day: 'per person per day', per_group_per_day: 'for the whole group per day',
  per_ride: 'per person per ride', per_journey: 'per person per journey', per_activity: 'per person per ticket',
  per_group: 'for the whole group, once', per_person: 'per person, once', per_trip: 'for the whole trip, once',
};
/** The unit in words: "per room per night". */
export const unitWords = (u: string | null | undefined): string => lookup(UNITS, u, String(u ?? '').replace(/_/g, ' '));

const UNITS_BY_CATEGORY: Readonly<Record<string, readonly string[]>> = {
  accommodation: ['per_room_per_night', 'per_person_per_night'],
  food: ['per_person_per_day'],
  local_transport: ['per_person_per_day', 'per_group_per_day', 'per_ride', 'per_journey'],
  activities: ['per_activity', 'per_person_per_day', 'per_group_per_day', 'per_group'],
  entry_levy: ['per_person'],
  insurance: ['per_person', 'per_person_per_day'],
  connectivity: ['per_person', 'per_person_per_day'],
  misc: ['per_person', 'per_person_per_day', 'per_group', 'per_trip'],
};
/** The units a category may be priced in. */
export const unitsFor = (category: string): Option[] =>
  (UNITS_BY_CATEGORY[category] ?? []).map((value) => ({ value, label: unitWords(value) }));

// ---------- Other fixed lists ----------
const BASIS: Readonly<Record<string, string>> = { observed: 'Typical', from_price: 'From price', ceiling: 'Official maximum' };
export const basisLabel = (b: string | null | undefined): string => lookup(BASIS, b);
export const BASIS_OPTIONS: Option[] = options(BASIS);

const STYLES: Readonly<Record<string, string>> = { any: 'Any style', budget: 'Budget', comfort: 'Comfort', luxury: 'Luxury' };
export const styleLabel = (s: string | null | undefined): string => lookup(STYLES, s);
export const STYLE_OPTIONS: Option[] = options(STYLES);

const APPLIES: Readonly<Record<string, string>> = { any: 'Everyone', adult: 'Adults only', child: 'Children only' };
export const appliesLabel = (a: string | null | undefined): string => lookup(APPLIES, a);
export const APPLIES_OPTIONS: Option[] = options(APPLIES);

const SCOPES: Readonly<Record<string, string>> = {
  exact: 'This place exactly', city_or_region: 'The wider city or region', country: 'The whole country',
};
export const scopeLabel = (g: string | null | undefined): string => lookup(SCOPES, g);
export const SCOPE_OPTIONS: Option[] = options(SCOPES);

const SOURCE_TYPES: Readonly<Record<string, string>> = {
  official: 'Official', open_statistics: 'Open statistics', allowance_table: 'Official allowance table',
  operator_research: 'SplitPro research', community: 'Community', api: 'Data service',
};
export const sourceTypeLabel = (t: string | null | undefined): string => lookup(SOURCE_TYPES, t);
export const SOURCE_TYPE_OPTIONS: Option[] = options(SOURCE_TYPES);
/** Figures from these sources cannot be typed in; they are published from checked readings. */
export const needsReadings = (sourceType: string | null | undefined): boolean =>
  sourceType === 'operator_research' || sourceType === 'community';

const LINK_POLICIES: Readonly<Record<string, string>> = {
  deep_link: 'Link to the exact page', home_page_only: 'Link to the home page only', name_only: 'Name only, no link',
};
export const linkPolicyLabel = (p: string | null | undefined): string => (p ? lookup(LINK_POLICIES, p) : 'Same as the source');
export const LINK_POLICY_OPTIONS: Option[] = options(LINK_POLICIES);

const REUSE: Readonly<Record<string, string>> = {
  open_licence: 'Open licence', public_domain: 'Public domain', facts_with_citation: 'Facts, with a credit',
  written_permission: 'Written permission', not_reusable: 'Not reusable',
};
export const reuseLabel = (r: string | null | undefined): string => lookup(REUSE, r);
export const REUSE_OPTIONS: Option[] = options(REUSE).filter((o) => o.value !== 'not_reusable');

const ENTRY_MODES: Readonly<Record<string, string>> = {
  visa_free: 'No visa needed', free_registration: 'Free registration before travel', e_visa: 'E-visa (online)',
  visa_on_arrival: 'Visa on arrival', visa_in_advance: 'Visa needed in advance', unknown: 'Not known',
};
export const entryModeLabel = (m: string | null | undefined): string => lookup(ENTRY_MODES, m);
export const ENTRY_MODE_OPTIONS: Option[] = options(ENTRY_MODES);

const ENTRIES: Readonly<Record<string, string>> = { single: 'Single entry', double: 'Two entries', multiple: 'Multiple entries' };
export const entriesLabel = (e: string | null | undefined): string => (e ? lookup(ENTRIES, e) : 'Not stated');
export const ENTRIES_OPTIONS: Option[] = options(ENTRIES);

const DEST_KINDS: Readonly<Record<string, string>> = { city: 'City', region: 'Region', island: 'Island', country: 'Country' };
export const destinationKindLabel = (k: string | null | undefined): string => lookup(DEST_KINDS, k);
export const DEST_KIND_OPTIONS: Option[] = options(DEST_KINDS);

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

// ---------- Status labels ----------
export interface StatusLabel { label: string; tone: Tone }
const status = (map: Readonly<Record<string, StatusLabel>>, key: string | null | undefined): StatusLabel =>
  own(map, key) ?? { label: humanise(key) || 'Unknown', tone: 'mute' };

const FIGURE_STATUS: Readonly<Record<string, StatusLabel>> = {
  verified: { label: 'Verified', tone: 'ok' }, unverified: { label: 'Unverified', tone: 'warn' },
  needs_review: { label: 'Held for review', tone: 'bad' }, retired: { label: 'Retired', tone: 'mute' },
};
/** A figure's or a visa entry's status. */
export const figureStatus = (s: string | null | undefined): StatusLabel => status(FIGURE_STATUS, s);
export const FIGURE_STATUS_OPTIONS: Option[] = Object.entries(FIGURE_STATUS).map(([value, v]) => ({ value, label: v.label }));

const READING_STATUS: Readonly<Record<string, StatusLabel>> = {
  pending: { label: 'Waiting', tone: 'warn' }, flagged: { label: 'Flagged', tone: 'bad' },
  approved: { label: 'Approved', tone: 'ok' }, rejected: { label: 'Rejected', tone: 'mute' },
};
export const readingStatus = (s: string | null | undefined): StatusLabel => status(READING_STATUS, s);

const COVERAGE: Readonly<Record<string, StatusLabel>> = {
  verified: { label: 'Verified', tone: 'ok' }, unverified: { label: 'Unverified', tone: 'warn' },
  partial: { label: 'Partial', tone: 'info' }, manual_only: { label: 'You type it', tone: 'mute' },
};
export const coverageStatus = (s: string | null | undefined): StatusLabel => status(COVERAGE, s);

const RATE_STATUS: Readonly<Record<string, StatusLabel>> = {
  accepted: { label: 'In use', tone: 'ok' }, quarantined: { label: 'Held', tone: 'warn' }, voided: { label: 'Voided', tone: 'mute' },
};
export const rateStatus = (s: string | null | undefined): StatusLabel => status(RATE_STATUS, s);

const LOG_STATUS: Readonly<Record<string, StatusLabel>> = {
  ok: { label: 'Done', tone: 'ok' }, partial: { label: 'Done, some held or refused', tone: 'warn' },
  failed: { label: 'Failed', tone: 'bad' }, skipped: { label: 'Nothing to do', tone: 'mute' },
  running: { label: 'Running', tone: 'info' },
};
export const logStatus = (s: string | null | undefined): StatusLabel => status(LOG_STATUS, s);

/** "rates:frankfurter_v2" -> "Exchange rates"; "import:benchmarks" -> "Import: benchmarks". */
export function jobLabel(job: string | null | undefined): string {
  const j = String(job ?? '');
  if (j.startsWith('rates')) return 'Exchange rates';
  const [head, ...rest] = j.split(':');
  const tail = rest.join(':').replace(/_/g, ' ');
  return tail ? `${humanise(head)}: ${tail}` : humanise(head) || 'Update';
}

// ---------- Quality flags ----------
const FLAGS: Readonly<Record<string, string>> = {
  duplicate: 'the same reading is already stored (same place, source and date)',
  unexpected_currency: "the currency is not the country's own currency, its second currency or US dollars",
  jump_over_50pct: 'more than 50% away from the current figure',
  outside_0_2x_5x: 'less than a fifth, or more than five times, the current figure',
  no_rate_for_sanity_check: 'no exchange rate is stored for this currency yet, so the amount could not be sense-checked',
  first_figure_outside_sanity_band: 'the first figure for this place, and outside the usual range for its category',
  missing_source_link: 'no page address was given for the source',
  source_withdrawn: 'its source was marked as not usable',
};
/** One quality flag, in plain words. */
export const flagText = (flag: string): string => lookup(FLAGS, flag, humanise(flag).toLowerCase());
export const flagTexts = (flags: readonly string[] | null | undefined): string[] => (flags ?? []).map(flagText);

// ---------- Amounts ----------
const groupThousands = (digits: string): string => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** A decimal amount as stored ("3000.50") with its currency: "THB 3,000.50". Empty when there is no amount. */
export function formatAmount(decimal: string | number | null | undefined, currency: string | null | undefined): string {
  if (decimal == null || String(decimal).trim() === '') return '';
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(decimal).trim());
  const code = (currency ?? '').trim();
  if (!m) return [code, String(decimal)].filter(Boolean).join(' ');
  const body = `${m[1] ?? ''}${groupThousands(m[2] ?? '')}${m[3] ? '.' + m[3] : ''}`;
  return code ? `${code} ${body}` : body;
}

/** Minor units to decimal text by the currency's number of decimal places: (300050, 2) -> "3000.50". */
export function minorToDecimal(minor: number | string | null | undefined, exponent: number): string {
  if (minor == null || minor === '' || !/^-?\d+$/.test(String(minor))) return '';
  const neg = String(minor).startsWith('-');
  const digits = String(minor).replace('-', '').padStart(exponent + 1, '0');
  const whole = exponent > 0 ? digits.slice(0, -exponent) : digits;
  return `${neg ? '-' : ''}${whole}${exponent > 0 ? '.' + digits.slice(-exponent) : ''}`;
}

/** Minor units with the currency, by its number of decimal places: (300050, "THB", 2) -> "THB 3,000.50". */
export const formatMinor = (minor: number | string | null | undefined, currency: string, exponent: number): string =>
  formatAmount(minorToDecimal(minor, exponent), currency);

/** True for an ordinary non-negative decimal such as "0", "12" or "3000.50". */
export const isDecimal = (text: string): boolean => /^\d{1,12}(\.\d{1,3})?$/.test(text.trim());

interface AmountRow {
  basis?: string | null; currency_code?: string | null;
  amount_low?: string | null; amount_typical?: string | null; amount_high?: string | null;
}
/** The headline amount of a figure: the typical price, "from" a lowest price, or "up to" an official maximum. */
export function figureAmount(row: AmountRow): string {
  if (row.basis === 'ceiling') return row.amount_high ? `up to ${formatAmount(row.amount_high, row.currency_code)}` : '';
  const typical = formatAmount(row.amount_typical, row.currency_code);
  return row.basis === 'from_price' && typical ? `from ${typical}` : typical;
}
/** The low-to-high range of a figure, when both ends are stored and differ. */
export function figureRange(row: AmountRow): string {
  if (row.basis === 'ceiling' || !row.amount_low || !row.amount_high || row.amount_low === row.amount_high) return '';
  return `${formatAmount(row.amount_low, row.currency_code)} to ${formatAmount(row.amount_high, null)}`;
}

/**
 * What publishing a set of readings will store: the lowest, the middle one
 * (for an even number, halfway between the two middle readings) and the highest.
 */
export function publishPreview(amounts: readonly (string | null | undefined)[]): { low: string; middle: string; high: string } | null {
  const texts = amounts.map((a) => String(a ?? '').trim());
  if (texts.length === 0 || texts.some((t) => !/^\d+(\.\d+)?$/.test(t))) return null;
  const places = Math.max(...texts.map((t) => (t.split('.')[1] ?? '').length));
  const minor = texts
    .map((t) => { const [w, f = ''] = t.split('.'); return Number(w + f.padEnd(places, '0')); })
    .sort((a, b) => a - b);
  const at = (i: number): number => minor[i] ?? 0;
  const mid = minor.length % 2 === 1 ? at((minor.length - 1) / 2) : Math.round((at(minor.length / 2 - 1) + at(minor.length / 2)) / 2);
  return { low: minorToDecimal(at(0), places), middle: minorToDecimal(mid, places), high: minorToDecimal(at(minor.length - 1), places) };
}

// ---------- Dates ----------
/** "2026-11-30" (or a timestamp starting with it) -> "30 Nov 2026". Empty when there is no date. */
export function fmtDay(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return '';
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

/** A season stored as month-day pairs: ("11-01", "02-28") -> "1 Nov to 28 Feb"; none -> "All year". */
export function seasonText(from: string | null | undefined, to: string | null | undefined): string {
  const part = (md: string | null | undefined): string => {
    const m = /^(\d{2})-(\d{2})$/.exec(String(md ?? ''));
    return m && Number(m[1]) >= 1 && Number(m[1]) <= 12 ? `${Number(m[2])} ${MONTHS[Number(m[1]) - 1]}` : '';
  };
  const a = part(from);
  const b = part(to);
  return a && b ? `${a} to ${b}` : 'All year';
}

export const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;

/** "12 days overdue", "due today". */
export const overdueText = (days: number): string => (days > 0 ? `${plural(days, 'day')} overdue` : 'due today');

// ---------- Exchange rates ----------
interface RateLike { quote: string; rate_date: string }
/** From rates sorted newest first: the first (newest) one of each currency, A to Z. */
export function latestPerCurrency<T extends RateLike>(rates: readonly T[]): T[] {
  const best = new Map<string, T>();
  for (const r of rates) {
    const have = best.get(r.quote);
    if (!have || r.rate_date > have.rate_date) best.set(r.quote, r);
  }
  return [...best.values()].sort((a, b) => a.quote.localeCompare(b.quote));
}

/** A rate is stored as "units of the currency for 1 rupee". This gives rupees for one unit, to 4 significant figures. */
export function rupeesPerUnit(rate: number | string | null | undefined): string {
  const r = Number(rate);
  if (!Number.isFinite(r) || r <= 0) return '';
  return String(Number((1 / r).toPrecision(4)));
}

// ---------- History ----------
const FIELD_LABELS: Readonly<Record<string, string>> = {
  verification_status: 'Status', amount_low_minor: 'Low amount', amount_typical_minor: 'Typical amount',
  amount_high_minor: 'High amount', currency_code: 'Currency', label: 'Name', source_url: 'Page address',
  observed_on: 'Read on', valid_until: 'Valid until', last_verified_at: 'Last checked', verified_page_url: 'Page checked',
  override_reason: 'Reason given', internal_notes: 'Notes', observation_count: 'Number of readings', occupancy: 'People per room or vehicle',
  geo_scope: 'Area covered', source_edition: 'Table edition', source_effective_date: 'Effective date', review_flags: 'Check results',
  source_id: 'Source', retired_at: 'Retired on',
};
const QUIET_FIELDS = new Set(['updated_at', 'created_at', 'verified_by', 'created_by', 'retired_at', 'last_verified_at']);

export interface FieldChange { field: string; label: string; from: unknown; to: unknown }
/** Which stored values differ between two versions of a figure (housekeeping values are left out). */
export function changedFields(oldRow: Record<string, unknown> | null | undefined, newRow: Record<string, unknown> | null | undefined): FieldChange[] {
  if (!oldRow || !newRow) return [];
  const out: FieldChange[] = [];
  for (const field of Object.keys(newRow)) {
    if (QUIET_FIELDS.has(field)) continue;
    if (JSON.stringify(oldRow[field] ?? null) !== JSON.stringify(newRow[field] ?? null)) {
      out.push({ field, label: lookup(FIELD_LABELS, field), from: oldRow[field] ?? null, to: newRow[field] ?? null });
    }
  }
  return out;
}

/** One line saying what a history entry was. */
export function historyAction(action: string, oldRow: Record<string, unknown> | null | undefined, newRow: Record<string, unknown> | null | undefined): string {
  if (action === 'insert' || !oldRow) return newRow?.verification_status === 'needs_review' ? 'Added, held for review' : 'Added';
  const was = oldRow.verification_status;
  const now = newRow?.verification_status;
  if (was !== now) {
    if (now === 'retired') return 'Retired';
    if (now === 'verified') return 'Marked as checked';
    if (now === 'needs_review') return 'Held for review';
    if (now === 'unverified') return 'Set back to unverified';
  }
  if (now === 'verified' && oldRow.last_verified_at !== newRow?.last_verified_at) return 'Checked again';
  return 'Changed';
}

// ---------- Errors ----------
interface ErrorLike { code?: string; message?: string }
/** A database or network error as a sentence the owner can act on. */
export function friendlyError(e: unknown): string {
  const err = (e ?? {}) as ErrorLike;
  const message = typeof err.message === 'string' ? err.message : '';
  if (err.code === 'TIMEOUT') return 'This took too long and was stopped. It may or may not have been saved: check the list before trying again.';
  if (err.code === '42501') return 'Only an app administrator can do this.';
  if (err.code === 'PGRST202' || err.code === '42883') return 'The cost data tools are not set up on this database yet.';
  if (/failed to fetch|networkerror|load failed/i.test(message)) return 'You seem to be offline. Check your connection and try again.';
  return message || 'Something went wrong. Please try again.';
}

/** True when a publish was refused by the three-readings rule for SplitPro research. */
export const isThreeReadingsRefusal = (e: unknown): boolean =>
  /at least three readings/i.test(String((e as ErrorLike | null)?.message ?? ''));

// ---------- Text helpers for forms ----------
/** "Gateway of India!" -> "gateway-of-india" (for a new place's short web name). */
export function slugify(name: string): string {
  return name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}
/** "Elephanta Caves ferry" -> "elephanta_caves_ferry" (a figure's short code). */
export const codify = (name: string): string => slugify(name).replace(/-/g, '_').slice(0, 64);
/** True for an address the database accepts: https and at most 500 characters. Empty is allowed. */
export const isHttpsOrEmpty = (url: string): boolean => url.trim() === '' || (/^https:\/\/\S+$/.test(url.trim()) && url.trim().length <= 500);

// ---------- What a save came back with, as one sentence ----------
interface SaveLike { action?: string; status?: string; flags?: readonly string[] | null }
/** The result of saving or publishing a figure. */
export function savedMessage(res: SaveLike | null | undefined): string {
  if (res?.action === 'unchanged') return 'Nothing changed: this figure is already stored.';
  if (res?.status === 'needs_review') {
    const why = flagTexts(res.flags).join('; ');
    return `Saved, but held for review${why ? ` (${why})` : ''}. Nothing users see has changed yet.`;
  }
  return res?.action === 'replaced' ? 'New figure saved. The old one is retired.' : 'Figure saved. It is unverified until you check it.';
}

interface RefreshLike {
  ok?: boolean; skipped?: boolean; error?: string; accepted?: number; quarantined?: number; rejected?: number; skipped_existing?: number;
}
/** The result of "Refresh now" for exchange rates. */
export function refreshMessage(res: RefreshLike | null | undefined): string {
  if (!res) return '';
  if (res.skipped) return "Today's rates are already stored, so nothing was fetched.";
  if (!res.ok) return `The rates could not be refreshed. ${res.error ?? ''}`.trim();
  const parts = [`${plural(res.accepted ?? 0, 'rate')} accepted`];
  if (res.quarantined) parts.push(`${res.quarantined} held for your check`);
  if (res.rejected) parts.push(`${res.rejected} refused`);
  if (res.skipped_existing) parts.push(`${res.skipped_existing} already stored`);
  return `Rates refreshed: ${parts.join(', ')}.`;
}
