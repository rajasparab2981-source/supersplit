// From an estimate to a trip (plan 4.4, section 11 and section 19).
//
// buildHandoffPayload() produces the exact JSON public.create_trip_from_estimate
// takes. The server decides each line's label ('cost_database' or 'user') from
// stored data; this file only CITES the benchmark, visa row and rate a figure
// came from, and only for a figure the user has not edited.
//
// What is shown is what is saved: expectedPlannerTotal() repeats the Planner's
// own expression, sum(lines) + round(sum x buffer % / 100), and equals the
// estimate's total to the paisa.

import { estimate } from '../../lib/tripPlan';
import { ASSUMPTION_KEYS, applyAssumptionOverrides } from './assumptions';
import { OVERRIDE_LIMITS, isActiveOverride } from './estimate';
import {
  TRAVEL_STYLES,
  type AssumptionKey, type AssumptionOverrides, type EstimateLine, type EstimateRequest, type EstimateResult, type GettingThere,
  type LevelCategory, type LineOverride, type SectionId, type TravelStyle, type UnitType,
} from './types';

export const HANDOFF_MAX_LINES = 60;
export const HANDOFF_LABEL_MAX = 80;

export interface HandoffLine {
  id: string; section: SectionId; label: string;
  unit_price_minor: number;
  /** Whole numbers, so the browser and the database can never round a line differently. */
  quantity: number; people: number; days: number;
  benchmark_id?: string; visa_id?: string; rate_id?: number | string;
}
export interface HandoffTrip {
  name: string; emoji?: string; destination?: string; start_location?: string;
  /** Left out for a month-only trip: no dates are saved (plan 5.3). */
  start_date?: string; end_date?: string;
  adults: number; children: number; travel_style: TravelStyle; buffer_pct: number;
}
export interface HandoffPayload {
  estimate_id: string; trip_id: string;
  group_id?: string;
  new_group?: { id?: string; name: string; emoji?: string; members?: string[] };
  trip: HandoffTrip;
  partial: boolean;
  lines: HandoffLine[];
}
export interface HandoffOptions {
  estimateId: string;
  /** Client-generated, so a retry is safe. */
  tripId: string;
  /** Makes one client id per line. Passed in: this file never touches crypto. */
  newId: () => string;
  tripName: string; emoji?: string | null;
  /** Exactly one of these two. */
  groupId?: string | null;
  newGroup?: { id?: string; name: string; emoji?: string; members?: string[] } | null;
}

const clip = (text: string, max: number): string => text.replace(/\s+/g, ' ').trim().slice(0, max).trim();
const whole = (n: number): boolean => Number.isInteger(n) && n >= 1;

/** A line the Planner can hold: a figure above zero and whole quantities of at least one. */
export const isHandoffLine = (line: EstimateLine): boolean =>
  line.totalMinor != null && line.totalMinor > 0 && line.unitPriceMinor != null && line.unitPriceMinor > 0
  && Number.isInteger(line.unitPriceMinor) && whole(line.quantity) && whole(line.people) && whole(line.days);

/** The lines that are NOT handed over (no figure, or zero), for the "not included" list on step 5. */
export function handoffSkippedLines(result: EstimateResult, style: TravelStyle): EstimateLine[] {
  return result.styles[style].lines.filter((l) => !isHandoffLine(l));
}

export function buildHandoffPayload(result: EstimateResult, style: TravelStyle, options: HandoffOptions): HandoffPayload {
  const est = result.styles[style];
  const lines: HandoffLine[] = est.lines.filter(isHandoffLine).map((l) => {
    const out: HandoffLine = {
      id: options.newId(), section: l.section, label: clip(l.label, HANDOFF_LABEL_MAX) || 'Estimate line',
      unit_price_minor: l.unitPriceMinor!, quantity: l.quantity, people: l.people, days: l.days,
    };
    // Cite the stored figure only when the line still IS that figure.
    if (l.status === 'benchmark' && !l.overridden) {
      if (l.benchmarkId) out.benchmark_id = l.benchmarkId; else if (l.visaId) out.visa_id = l.visaId;
      if (l.rateId != null && (out.benchmark_id || out.visa_id)) out.rate_id = l.rateId;
    }
    return out;
  });

  const trip: HandoffTrip = {
    name: clip(options.tripName, 80), adults: result.trip.adults, children: result.trip.children,
    travel_style: style, buffer_pct: est.contingencyPct,
    destination: clip(result.destinationName, 80),
  };
  if (options.emoji) trip.emoji = options.emoji;
  if (result.origin) trip.start_location = clip(result.origin, 80);
  if (!result.trip.nominalDates) { trip.start_date = result.trip.startDate; trip.end_date = result.trip.endDate; }

  const payload: HandoffPayload = { estimate_id: options.estimateId, trip_id: options.tripId, trip, partial: est.partial, lines };
  if (options.groupId) payload.group_id = options.groupId;
  else if (options.newGroup) payload.new_group = options.newGroup;
  return payload;
}

/** The Planner's total for a payload: sum of the lines plus round(sum x buffer % / 100). */
export function expectedPlannerTotal(payload: Pick<HandoffPayload, 'lines' | 'trip'>): number {
  const planned = payload.lines.reduce((t, l) => t + estimate(l.unit_price_minor, l.quantity, l.people, l.days), 0);
  return planned + Math.round((planned * payload.trip.buffer_pct) / 100);
}

/** One step-4 edit as it is saved (snake case, empty parts left out). */
export interface SavedOverride {
  unit_minor?: number; unit_type?: UnitType; fixed_total_minor?: number; not_needed?: boolean; all_styles?: boolean;
  quantity?: number; people?: number; days?: number;
}
export type SavedLevels = Partial<Record<TravelStyle, Partial<Record<LevelCategory, string>>>>;
export type SavedOverrides = Partial<Record<TravelStyle, Record<string, SavedOverride>>>;
export type SavedInputValue = string | number | string[] | SavedLevels | SavedOverrides | Partial<Record<AssumptionKey, number>>;
export type SavedInputs = Record<string, SavedInputValue>;

/** The most edited lines one style can save (the server refuses more). */
export const SAVED_OVERRIDES_MAX = 60;
/** A line key the server accepts. */
export const SAVED_LINE_KEY = /^[a-z0-9_:-]{1,100}$/;
const LEVEL_CATEGORIES: readonly LevelCategory[] = ['accommodation', 'food', 'local_transport'];
const LEVEL_CODE = /^[a-z0-9_]{1,40}$/;
const paise = (v: number | null | undefined): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : null;
const wholeIn = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null;

function savedOverride(o: LineOverride): SavedOverride {
  const out: SavedOverride = {};
  if (o.notNeeded === true) out.not_needed = true;
  else if (paise(o.fixedTotalMinor) != null) out.fixed_total_minor = paise(o.fixedTotalMinor)!;
  else {
    if (paise(o.unitMinor) != null) { out.unit_minor = paise(o.unitMinor)!; if (o.unitType) out.unit_type = o.unitType; }
    const q = wholeIn(o.quantity, 1, OVERRIDE_LIMITS.quantity), p = wholeIn(o.people, 1, OVERRIDE_LIMITS.people), d = wholeIn(o.days, 1, OVERRIDE_LIMITS.days);
    if (q != null) out.quantity = q;
    if (p != null) out.people = p;
    if (d != null) out.days = d;
  }
  if (o.allStyles === true) out.all_styles = true;
  return out;
}

/**
 * The `inputs` object for save_travel_estimate: exactly the keys the server
 * keeps (it drops anything else), with empty values left out. The flat level
 * keys are those of the chosen style; `levels` holds every level the user
 * changed, per style, so a reopened estimate is the same in all three columns.
 * Own figures, edited lines and edited assumptions are saved too.
 */
export function buildSavedInputs(request: EstimateRequest, levels?: Partial<Record<LevelCategory, string>> | null): SavedInputs {
  const own = request.levels?.[request.travelStyle];
  const gt = request.gettingThere;
  const noTravel = gt?.noTravelCost === true;
  const raw: Record<string, string | number | string[] | null | undefined> = {
    origin: request.origin?.trim() || null,
    destination_id: request.destinationId,
    start_date: request.startDate, end_date: request.endDate,
    month: request.startDate ? null : request.month,
    days: request.startDate ? null : request.days,
    adults: request.adults, children: request.children,
    passport_choice: request.passportChoice, passport_travellers: request.passportTravellers,
    travel_style: request.travelStyle,
    accommodation_level: own?.accommodation ?? levels?.accommodation,
    room_sharing: request.roomSharing, rooms: request.rooms,
    food_level: own?.food ?? levels?.food,
    transport_mode: own?.local_transport ?? levels?.local_transport,
    activity_ids: request.activityIds && request.activityIds.length > 0 ? [...request.activityIds] : null,
    activity_allowance_minor: request.activityAllowanceMinor,
    getting_there_mode: gt?.mode,
    // The saved shape has no "no travel cost" key: it is stored as a typed 0.
    getting_there_minor: noTravel ? 0 : gt?.amountMinor,
    getting_there_per: gt?.per,
    shopping_minor: request.shoppingMinor, insurance_minor: request.insuranceMinor,
    connectivity_minor: request.connectivityMinor, tips_minor: request.tipsMinor,
    own_nightly_rate_minor: paise(request.ownNightlyRateMinor), own_daily_food_minor: paise(request.ownDailyFoodMinor),
    contingency_pct: request.contingencyPct,
  };
  const out: SavedInputs = {};
  for (const [k, v] of Object.entries(raw)) if (v != null && v !== '') out[k] = v;

  const savedLevels: SavedLevels = {};
  const savedOverrides: SavedOverrides = {};
  for (const style of TRAVEL_STYLES) {
    const picked: Partial<Record<LevelCategory, string>> = {};
    for (const c of LEVEL_CATEGORIES) { const v = request.levels?.[style]?.[c]; if (typeof v === 'string' && LEVEL_CODE.test(v)) picked[c] = v; }
    if (Object.keys(picked).length > 0) savedLevels[style] = picked;

    const edits: Record<string, SavedOverride> = {};
    for (const [key, o] of Object.entries(request.overrides?.[style] ?? {})) {
      if (Object.keys(edits).length >= SAVED_OVERRIDES_MAX) break;
      if (SAVED_LINE_KEY.test(key) && isActiveOverride(o)) edits[key] = savedOverride(o);
    }
    if (Object.keys(edits).length > 0) savedOverrides[style] = edits;
  }
  if (Object.keys(savedLevels).length > 0) out.levels = savedLevels;
  if (Object.keys(savedOverrides).length > 0) out.overrides = savedOverrides;

  const applied = applyAssumptionOverrides(request.assumptions);
  const savedAssumptions: Partial<Record<AssumptionKey, number>> = {};
  for (const key of ASSUMPTION_KEYS) { const a = applied[key]; if (a.overridden && typeof a.value === 'number') savedAssumptions[key] = a.value; }
  if (Object.keys(savedAssumptions).length > 0) out.assumptions = savedAssumptions;
  return out;
}

const UNIT_TYPES: readonly string[] = ['per_person', 'per_person_per_day', 'per_person_per_night', 'per_room_per_night',
  'per_group', 'per_group_per_day', 'per_ride', 'per_journey', 'per_activity', 'per_trip'];
const GETTING_THERE_MODES: readonly string[] = ['flight', 'train', 'bus', 'own_vehicle', 'other'];
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
const money = (v: unknown): number | null => wholeIn(v, 1, 100_000_000_000);

/**
 * The reverse of buildSavedInputs: a request rebuilt from saved inputs, field
 * by field. Anything missing, of the wrong type or out of range is left out
 * (never guessed), so old or damaged saved data cannot break the engine.
 * Null when there is no destination to estimate for.
 */
export function requestFromSavedInputs(saved: unknown): EstimateRequest | null {
  if (!isObject(saved)) return null;
  const destinationId = text(saved.destination_id);
  if (!destinationId) return null;
  const style = TRAVEL_STYLES.find((s) => s === saved.travel_style) ?? 'comfort';
  const startDate = text(saved.start_date), endDate = text(saved.end_date);
  const exact = !!startDate && !!endDate;
  const passport = saved.passport_choice === 'IN' || saved.passport_choice === 'other' || saved.passport_choice === 'skip' ? saved.passport_choice : null;
  const sharing = saved.room_sharing === 'own' || saved.room_sharing === 'shared' || saved.room_sharing === 'family' ? saved.room_sharing : null;

  const levels: SavedLevels = {};
  const overrides: Partial<Record<TravelStyle, Record<string, LineOverride>>> = {};
  for (const s of TRAVEL_STYLES) {
    const picked: Partial<Record<LevelCategory, string>> = {};
    const savedLevels = isObject(saved.levels) ? saved.levels[s] : null;
    const from = isObject(savedLevels) ? savedLevels : {};
    for (const c of LEVEL_CATEGORIES) { const v = text(from[c]); if (v && LEVEL_CODE.test(v)) picked[c] = v; }
    if (Object.keys(picked).length > 0) levels[s] = picked;

    const edits: Record<string, LineOverride> = {};
    const savedEdits = isObject(saved.overrides) ? saved.overrides[s] : null;
    for (const [key, v] of Object.entries(isObject(savedEdits) ? savedEdits : {})) {
      if (!isObject(v) || !SAVED_LINE_KEY.test(key) || Object.keys(edits).length >= SAVED_OVERRIDES_MAX) continue;
      const o: LineOverride = {};
      if (v.not_needed === true) o.notNeeded = true;
      if (money(v.fixed_total_minor) != null) o.fixedTotalMinor = money(v.fixed_total_minor);
      if (money(v.unit_minor) != null) o.unitMinor = money(v.unit_minor);
      if (typeof v.unit_type === 'string' && UNIT_TYPES.includes(v.unit_type)) o.unitType = v.unit_type as UnitType;
      if (wholeIn(v.quantity, 1, OVERRIDE_LIMITS.quantity) != null) o.quantity = wholeIn(v.quantity, 1, OVERRIDE_LIMITS.quantity);
      if (wholeIn(v.people, 1, OVERRIDE_LIMITS.people) != null) o.people = wholeIn(v.people, 1, OVERRIDE_LIMITS.people);
      if (wholeIn(v.days, 1, OVERRIDE_LIMITS.days) != null) o.days = wholeIn(v.days, 1, OVERRIDE_LIMITS.days);
      if (v.all_styles === true) o.allStyles = true;
      if (isActiveOverride(o)) edits[key] = o;
    }
    if (Object.keys(edits).length > 0) overrides[s] = edits;
  }
  // Saved before per-style levels were kept: the flat keys are the chosen style's levels.
  if (!isObject(saved.levels)) {
    const flat: Partial<Record<LevelCategory, string>> = {};
    const pairs: [LevelCategory, unknown][] = [['accommodation', saved.accommodation_level], ['food', saved.food_level], ['local_transport', saved.transport_mode]];
    for (const [c, v] of pairs) { const t = text(v); if (t && LEVEL_CODE.test(t)) flat[c] = t; }
    if (Object.keys(flat).length > 0) levels[style] = flat;
  }

  const assumptions: AssumptionOverrides = {};
  if (isObject(saved.assumptions)) {
    for (const key of ASSUMPTION_KEYS) { const v = wholeIn(saved.assumptions[key], 1, 500); if (v != null) assumptions[key] = v; }
  }

  const mode = typeof saved.getting_there_mode === 'string' && GETTING_THERE_MODES.includes(saved.getting_there_mode)
    ? saved.getting_there_mode as GettingThere['mode'] : null;
  const fare = saved.getting_there_minor;
  // A typed 0 was saved for "no travel cost".
  const gettingThere: GettingThere | null = mode || typeof fare === 'number'
    ? { mode: mode ?? 'flight', per: saved.getting_there_per === 'group' ? 'group' : 'person', amountMinor: money(fare), ...(fare === 0 ? { noTravelCost: true } : {}) }
    : null;

  const activityIds = Array.isArray(saved.activity_ids) ? saved.activity_ids.filter((v): v is string => typeof v === 'string').slice(0, 50) : [];
  return {
    origin: text(saved.origin), destinationId,
    startDate: exact ? startDate : null, endDate: exact ? endDate : null,
    month: exact ? null : text(saved.month), days: exact ? null : wholeIn(saved.days, 1, 366),
    adults: wholeIn(saved.adults, 1, 500) ?? 1, children: wholeIn(saved.children, 0, 500) ?? 0,
    passportChoice: passport, passportTravellers: wholeIn(saved.passport_travellers, 1, 500),
    travelStyle: style, levels, roomSharing: sharing, rooms: wholeIn(saved.rooms, 1, 500),
    activityIds, activityAllowanceMinor: money(saved.activity_allowance_minor),
    gettingThere,
    shoppingMinor: money(saved.shopping_minor), insuranceMinor: money(saved.insurance_minor),
    connectivityMinor: money(saved.connectivity_minor), tipsMinor: money(saved.tips_minor),
    ownNightlyRateMinor: money(saved.own_nightly_rate_minor), ownDailyFoodMinor: money(saved.own_daily_food_minor),
    contingencyPct: wholeIn(saved.contingency_pct, 0, 100),
    overrides, assumptions,
  };
}
