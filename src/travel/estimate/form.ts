// The estimator's form: what the five steps edit, how it is checked, and how
// it becomes the engine's EstimateRequest. No React, no network, no clock:
// today's date is always passed in.
//
// Money is held as whole paise or nothing (null). An empty field is "no
// figure", never zero.

import { isIsoDate, tripDays } from '../engine/dates';
import { MAX_TRAVELLERS, MAX_TRIP_DAYS } from '../engine/estimate';
import { buildSavedInputs, requestFromSavedInputs, type SavedInputs } from '../engine/handoff';
import { decimalToMinor } from '../engine/quality';
import type {
  AssumptionKey, AssumptionOverrides, EstimateRequest, GettingThereMode, LevelCategory, LevelChoices, LineOverride,
  PassportChoice, RoomSharing, TravelStyle,
} from '../engine/types';

export type DateMode = 'dates' | 'month';

export interface EstimateForm {
  origin: string;
  /** One of SplitPro's destinations, or null until one is picked. */
  destinationId: string | null;
  dateMode: DateMode;
  /** "YYYY-MM-DD" or "" while empty. */
  startDate: string; endDate: string;
  /** "YYYY-MM". */
  month: string;
  days: number | null;
  adults: number | null; children: number | null;
  travelStyle: TravelStyle;
  levels: Partial<Record<TravelStyle, LevelChoices>>;
  roomSharing: RoomSharing;
  rooms: number | null;
  activityIds: string[];
  activityAllowanceMinor: number | null;
  gettingThereMode: GettingThereMode;
  gettingTherePer: 'person' | 'group';
  gettingThereMinor: number | null;
  noTravelCost: boolean;
  shoppingMinor: number | null; insuranceMinor: number | null; connectivityMinor: number | null; tipsMinor: number | null;
  ownNightlyRateMinor: number | null; ownDailyFoodMinor: number | null;
  /** Empty means the default of 10. */
  contingencyPct: number | null;
  /** No silent default: null until the user chooses. */
  passportChoice: PassportChoice;
  passportTravellers: number | null;
  overrides: Partial<Record<TravelStyle, Record<string, LineOverride>>>;
  assumptions: AssumptionOverrides;
}

export const STEPS = ['Plan your trip', 'Your preferences', 'Your estimate', 'Customise', 'Create trip'] as const;
export const LAST_STEP = STEPS.length;

/** The levels a user can choose in step 2 (a dorm bed is a level; official maximums and airport transfers are not choices). */
export const LEVEL_CHOICES: Readonly<Record<LevelCategory, readonly string[]>> = {
  accommodation: ['hostel_dorm_bed', 'budget_hotel', 'standard_hotel', 'premium_hotel', 'luxury_hotel'],
  food: ['street_food', 'local_restaurants', 'mid_range', 'premium_dining'],
  local_transport: ['public_transport', 'metro', 'bus', 'taxi', 'ride_hailing', 'rental_vehicle'],
};
export const GETTING_THERE_MODES: readonly { value: GettingThereMode; label: string }[] = [
  { value: 'flight', label: 'Flight' }, { value: 'train', label: 'Train' }, { value: 'bus', label: 'Bus' },
  { value: 'own_vehicle', label: 'Own vehicle' }, { value: 'other', label: 'Other' },
];
export const ROOM_SHARING: readonly { value: RoomSharing; label: string; hint: string }[] = [
  { value: 'shared', label: 'Shared rooms', hint: 'Travellers share rooms.' },
  { value: 'own', label: 'Own room each', hint: 'One room for every traveller.' },
  { value: 'family', label: 'One family room', hint: 'One room for everyone.' },
];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MONTH_OPTIONS: readonly { value: number; label: string }[] = MONTHS.map((label, i) => ({ value: i + 1, label }));
const pad = (n: number) => String(n).padStart(2, '0');

/** The next time this month comes round: this year while it has not passed, otherwise next year. `month` is 1 to 12. */
export function nextOccurrence(month: number, today: string): string {
  const year = Number(today.slice(0, 4)), current = Number(today.slice(5, 7));
  return `${month >= current ? year : year + 1}-${pad(month)}`;
}
/** The years a month-only trip can be in: this year and the next two. */
export const yearOptions = (today: string): number[] => { const y = Number(today.slice(0, 4)); return [y, y + 1, y + 2]; };
/** The month after today's, as the starting suggestion. */
export function defaultMonth(today: string): string {
  const current = Number(today.slice(5, 7));
  return nextOccurrence(current === 12 ? 1 : current + 1, today);
}

export function emptyForm(today: string): EstimateForm {
  return {
    origin: '', destinationId: null, dateMode: 'dates', startDate: '', endDate: '', month: defaultMonth(today), days: null,
    adults: 2, children: 0, travelStyle: 'comfort', levels: {}, roomSharing: 'shared', rooms: null,
    activityIds: [], activityAllowanceMinor: null,
    gettingThereMode: 'flight', gettingTherePer: 'person', gettingThereMinor: null, noTravelCost: false,
    shoppingMinor: null, insuranceMinor: null, connectivityMinor: null, tipsMinor: null,
    ownNightlyRateMinor: null, ownDailyFoodMinor: null, contingencyPct: null,
    passportChoice: null, passportTravellers: null, overrides: {}, assumptions: {},
  };
}

// ---------- Typed text ----------
export type MoneyParse = { ok: true; minor: number | null } | { ok: false };
/** "2,500.50" or "₹ 2500" -> 250050 paise. Empty is "no figure" (null), never zero. */
export function parseRupees(text: string | null | undefined): MoneyParse {
  // A trailing point is someone part-way through typing "2500.50": read it as 2500 so far.
  const t = String(text ?? '').replace(/[₹,\s]/g, '').replace(/^(\d+)\.$/, '$1');
  const r = decimalToMinor(t, 2);
  return r.ok ? { ok: true, minor: r.minor } : { ok: false };
}
/** Paise as the text a field shows: 250000 -> "2500", 250050 -> "2500.50". */
export const rupeeText = (minor: number | null | undefined): string =>
  minor == null ? '' : minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2);

export type WholeParse = { ok: true; value: number | null } | { ok: false };
/** A whole number inside a range. Empty is "nothing" (null). */
export function parseWhole(text: string | null | undefined, min: number, max: number): WholeParse {
  const t = String(text ?? '').trim();
  if (t === '') return { ok: true, value: null };
  if (!/^\d{1,7}$/.test(t)) return { ok: false };
  const n = Number(t);
  return n >= min && n <= max ? { ok: true, value: n } : { ok: false };
}

// ---------- Checks ----------
/** What still stops step 1, in plain words. Empty when the step is complete. */
export function tripProblems(form: EstimateForm): string[] {
  const out: string[] = [];
  if (!form.destinationId) out.push('Choose a destination from the list.');
  if (form.dateMode === 'dates') {
    if (!form.startDate || !form.endDate) out.push('Give a start date and an end date, or switch to month and days.');
    else {
      const len = tripDays(form.startDate, form.endDate);
      if (!len) out.push('The end date is before the start date.');
      else if (len.days > MAX_TRIP_DAYS) out.push(`A trip can be up to ${MAX_TRIP_DAYS} days long.`);
    }
  } else {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(form.month)) out.push('Choose a month and a year.');
    if (form.days == null) out.push('Say how many days the trip lasts.');
    else if (!Number.isInteger(form.days) || form.days < 1 || form.days > MAX_TRIP_DAYS) out.push(`The number of days must be between 1 and ${MAX_TRIP_DAYS}.`);
  }
  const adults = form.adults, children = form.children ?? 0;
  if (adults == null || !Number.isInteger(adults) || adults < 1) out.push('A trip needs at least one adult.');
  if (!Number.isInteger(children) || children < 0) out.push('Children must be a whole number, or empty for none.');
  if ((adults ?? 0) + children > MAX_TRAVELLERS) out.push(`An estimate can cover up to ${MAX_TRAVELLERS} travellers.`);
  return out;
}

export const travellersOf = (form: EstimateForm): number => (form.adults ?? 0) + (form.children ?? 0);

/** What still stops step 2. Empty figures are fine: they simply stay gaps. */
export function prefsProblems(form: EstimateForm): string[] {
  const out: string[] = [];
  const travellers = travellersOf(form);
  if (form.passportChoice === 'IN' && form.passportTravellers != null && (form.passportTravellers < 1 || form.passportTravellers > travellers)) {
    out.push(`Travellers on this passport must be between 1 and ${travellers}.`);
  }
  if (form.contingencyPct != null && (!Number.isInteger(form.contingencyPct) || form.contingencyPct < 0 || form.contingencyPct > 100)) {
    out.push('Contingency must be a whole number from 0 to 100.');
  }
  if (form.rooms != null && (!Number.isInteger(form.rooms) || form.rooms < 1 || form.rooms > MAX_TRAVELLERS)) out.push('Rooms must be a whole number of at least 1.');
  return out;
}

/** The furthest step this form may be shown at (a restored draft never lands past what it can support). */
export function furthestStep(form: EstimateForm): number {
  if (tripProblems(form).length > 0) return 1;
  if (prefsProblems(form).length > 0) return 2;
  return LAST_STEP;
}

/** The most other travellers that can be named when a group is created with the trip (the server's own limit). */
export const MAX_NAMED_TRAVELLERS = 50;
/** Names typed one per line or separated by commas: trimmed, without repeats, at most 40 characters each. */
export function parseTravellerNames(text: string | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of String(text ?? '').split(/[\n,]/)) {
    const name = part.replace(/\s+/g, ' ').trim().slice(0, 40).trim();
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

// ---------- To and from the engine ----------
/** The engine's request for this form. `destinationId` is "" until a destination is picked. */
export function buildRequest(form: EstimateForm): EstimateRequest {
  const exact = form.dateMode === 'dates';
  return {
    origin: form.origin.trim() || null,
    destinationId: form.destinationId ?? '',
    startDate: exact ? form.startDate || null : null, endDate: exact ? form.endDate || null : null,
    month: exact ? null : form.month || null, days: exact ? null : form.days,
    adults: form.adults ?? 0, children: form.children ?? 0,
    passportChoice: form.passportChoice,
    passportTravellers: form.passportChoice === 'IN' ? form.passportTravellers : null,
    travelStyle: form.travelStyle, levels: form.levels,
    roomSharing: form.roomSharing, rooms: form.rooms,
    activityIds: form.activityIds, activityAllowanceMinor: form.activityAllowanceMinor,
    gettingThere: form.noTravelCost
      ? { mode: form.gettingThereMode, per: form.gettingTherePer, amountMinor: null, noTravelCost: true }
      // A typed 0 is not a fare: only the "No travel cost" switch says the journey is free.
      : { mode: form.gettingThereMode, per: form.gettingTherePer, amountMinor: form.gettingThereMinor || null },
    shoppingMinor: form.shoppingMinor, insuranceMinor: form.insuranceMinor, connectivityMinor: form.connectivityMinor, tipsMinor: form.tipsMinor,
    ownNightlyRateMinor: form.ownNightlyRateMinor, ownDailyFoodMinor: form.ownDailyFoodMinor,
    contingencyPct: form.contingencyPct,
    overrides: form.overrides, assumptions: form.assumptions,
  };
}

/** The form as saved inputs: the shape the server keeps, and the shape a draft is stored in. */
export const formToSaved = (form: EstimateForm, levels?: LevelChoices | null): SavedInputs => buildSavedInputs(buildRequest(form), levels);

const NO_DESTINATION = 'none';
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * A form rebuilt from saved inputs (a saved estimate or a draft). Every field
 * is checked on the way in, so stored data that is old or damaged gives an
 * emptier form, never a fault.
 */
export function formFromSaved(saved: unknown, today: string, dateMode?: DateMode | null): EstimateForm {
  const s = isObject(saved) ? saved : {};
  const hasDestination = typeof s.destination_id === 'string' && s.destination_id.trim() !== '';
  const req = requestFromSavedInputs({ ...s, destination_id: hasDestination ? s.destination_id : NO_DESTINATION })!;
  const base = emptyForm(today);
  const start = typeof s.start_date === 'string' && isIsoDate(s.start_date) ? s.start_date.slice(0, 10) : '';
  const end = typeof s.end_date === 'string' && isIsoDate(s.end_date) ? s.end_date.slice(0, 10) : '';
  const month = req.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(req.month) ? req.month : null;
  const gt = req.gettingThere;
  return {
    ...base,
    origin: req.origin ?? '',
    destinationId: hasDestination ? req.destinationId : null,
    dateMode: dateMode === 'month' || dateMode === 'dates' ? dateMode : month && !(start && end) ? 'month' : 'dates',
    startDate: start, endDate: end, month: month ?? base.month, days: req.days ?? null,
    adults: req.adults, children: req.children, travelStyle: req.travelStyle,
    levels: req.levels ?? {}, roomSharing: req.roomSharing ?? 'shared', rooms: req.rooms ?? null,
    activityIds: req.activityIds ?? [], activityAllowanceMinor: req.activityAllowanceMinor ?? null,
    gettingThereMode: gt?.mode ?? base.gettingThereMode, gettingTherePer: gt?.per ?? base.gettingTherePer,
    gettingThereMinor: gt?.amountMinor ?? null, noTravelCost: gt?.noTravelCost === true,
    shoppingMinor: req.shoppingMinor ?? null, insuranceMinor: req.insuranceMinor ?? null,
    connectivityMinor: req.connectivityMinor ?? null, tipsMinor: req.tipsMinor ?? null,
    ownNightlyRateMinor: req.ownNightlyRateMinor ?? null, ownDailyFoodMinor: req.ownDailyFoodMinor ?? null,
    contingencyPct: req.contingencyPct ?? null,
    passportChoice: req.passportChoice, passportTravellers: req.passportTravellers ?? null,
    overrides: (req.overrides ?? {}) as EstimateForm['overrides'], assumptions: req.assumptions ?? {},
  };
}

// ---------- Small edits, always returning a new form ----------
/** Sets one level for one style; an empty value goes back to that style's default. */
export function withLevel(form: EstimateForm, style: TravelStyle, category: LevelCategory, value: string): EstimateForm {
  const own: LevelChoices = { ...(form.levels[style] ?? {}) };
  if (value) own[category] = value; else delete own[category];
  return { ...form, levels: { ...form.levels, [style]: own } };
}

/** Sets (or, with null, removes) the edit of one line in one style. */
export function withOverride(form: EstimateForm, style: TravelStyle, key: string, edit: LineOverride | null): EstimateForm {
  const own: Record<string, LineOverride> = { ...(form.overrides[style] ?? {}) };
  if (edit) own[key] = edit; else delete own[key];
  return { ...form, overrides: { ...form.overrides, [style]: own } };
}

/** Removes every edit of a line, in every style (so "reset" also undoes an edit made for all three). */
export function withoutOverride(form: EstimateForm, key: string): EstimateForm {
  const overrides: EstimateForm['overrides'] = {};
  for (const [style, edits] of Object.entries(form.overrides) as [TravelStyle, Record<string, LineOverride>][]) {
    const rest = { ...edits };
    delete rest[key];
    overrides[style] = rest;
  }
  return { ...form, overrides };
}

/** The edit that applies to a line in a style: its own, else one flagged for all styles. */
export function overrideFor(form: EstimateForm, style: TravelStyle, key: string): LineOverride | null {
  const own = form.overrides[style]?.[key];
  if (own) return own;
  for (const edits of Object.values(form.overrides)) { const o = edits?.[key]; if (o?.allStyles) return o; }
  return null;
}

export function withAssumption(form: EstimateForm, key: AssumptionKey, value: number | null): EstimateForm {
  const next: AssumptionOverrides = { ...form.assumptions };
  if (value == null) delete next[key]; else next[key] = value;
  return { ...form, assumptions: next };
}

/** A new destination: its attractions and line edits belonged to the old one. */
export function withDestination(form: EstimateForm, destinationId: string | null): EstimateForm {
  if (destinationId === form.destinationId) return form;
  return { ...form, destinationId, activityIds: [], overrides: {}, passportChoice: null, passportTravellers: null };
}
