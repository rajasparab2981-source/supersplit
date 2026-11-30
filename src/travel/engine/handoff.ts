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
import type { EstimateLine, EstimateRequest, EstimateResult, LevelCategory, SectionId, TravelStyle } from './types';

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

/**
 * The `inputs` object for save_travel_estimate: exactly the keys the server
 * keeps (it drops anything else), with empty values left out. The levels saved
 * are those of the chosen style.
 */
export function buildSavedInputs(request: EstimateRequest, levels?: Partial<Record<LevelCategory, string>> | null): Record<string, string | number | string[]> {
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
    contingency_pct: request.contingencyPct,
  };
  const out: Record<string, string | number | string[]> = {};
  for (const [k, v] of Object.entries(raw)) if (v != null && v !== '') out[k] = v;
  return out;
}
