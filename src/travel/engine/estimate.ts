// The estimation engine (plan section 5 as amended by section 19).
//
// estimateTrip() is pure: the same request, documents and date always give the
// same answer. It never reads the clock, the network or a database.
//
// Rules in one place:
//   * Three styles are always calculated. Each reads its OWN level per
//     category; a style without data says "no benchmark" and is never derived
//     from another style.
//   * Figures are "a number or nothing". Nothing is never zero.
//   * Units never mix: each unit has one quantity formula (quantitiesFor).
//   * Money: the unit price is converted to rupees once (fx.ts), the line is
//     unit x quantity x people x days with the Planner's estimate(), the
//     subtotal is the sum of the lines, contingency is
//     round(subtotal x percent / 100) on all categories.

import { ASSUMPTION_KEYS, applyAssumptionOverrides, type AppliedAssumptions } from './assumptions';
import { styleConfidence } from './confidence';
import { nominalDates, tripDays } from './dates';
import { convertUnit, toInrPaise } from './fx';
import { CATEGORY_ORDER, humanise, lineTotal, newLine } from './lines';
import { unitAllowedForCategory } from './quality';
import { activitySubcategory, chooseRows, subcategoriesOf, upperReferences } from './rows';
import {
  TRAVEL_STYLES,
  type AssumptionKey, type BenchmarkCategory, type BenchmarkRow, type EstimateCategory, type EstimateFailure,
  type EstimateInputsDoc, type EstimateLine, type EstimateNote, type EstimateRequest, type EstimateResult,
  type LevelCategory, type LineOverride, type LineUnit, type RatesDoc, type StyleEstimate, type TravelStyle,
  type TripShape, type UnitType,
} from './types';
import { HOME_COUNTRY, visaOutcome } from './visa';
import {
  DAY_POLICY, GETTING_THERE_OWN_FIGURE, NO_BENCHMARK, NO_BENCHMARK_FOR_DATES, RATE_UNAVAILABLE, SEASON_BOUNDARY_NOTE,
  UNDER_REVIEW, childrenAtAdultRate, monthOnlyNote, rateStaleNote, rateUnavailableNote, widerFigureLabel,
} from './wording';

/** Section 19: the one default level per style, used only if the document carries none. */
export const DEFAULT_LEVELS: Readonly<Record<TravelStyle, Record<LevelCategory, string>>> = {
  budget: { accommodation: 'budget_hotel', food: 'local_restaurants', local_transport: 'public_transport' },
  comfort: { accommodation: 'standard_hotel', food: 'mid_range', local_transport: 'public_transport' },
  luxury: { accommodation: 'premium_hotel', food: 'premium_dining', local_transport: 'taxi' },
};
export const DEFAULT_CONTINGENCY_PCT = 10;
/** The longest trip the Planner can store a line for. */
export const MAX_TRIP_DAYS = 366;
export const MAX_TRAVELLERS = 500;

type Scope = 'all' | 'adults' | 'children';

interface Ctx {
  request: EstimateRequest; doc: EstimateInputsDoc; rates: RatesDoc | null | undefined; today: string;
  trip: TripShape; assumptions: AppliedAssumptions;
  notes: Map<string, EstimateNote>; warnings: Map<string, EstimateNote>;
}
const remember = (into: Map<string, EstimateNote>, code: string, text: string) => { into.set(`${code}|${text}`, { code, text }); };

/** A typed figure: a positive number of paise, or nothing. Empty, zero, negative and NaN are all "nothing". */
const figure = (v: number | null | undefined): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : null;

const PER_PERSON_UNITS: readonly LineUnit[] = ['per_person', 'per_person_per_day', 'per_person_per_night', 'per_ride', 'per_journey', 'per_activity'];

// ---------- Quantities: the unit table of plan 5.5 ----------
interface Quantities { quantity: number; people: number; days: number; assumptionKeys: AssumptionKey[] }

function quantitiesFor(ctx: Ctx, unit: LineUnit, category: EstimateCategory, scope: Scope, occupancy: number | null): Quantities {
  const { trip, assumptions, request } = ctx;
  const people = scope === 'adults' ? trip.adults : scope === 'children' ? trip.children : trip.travellers;
  const num = (key: AssumptionKey, fallback: number) => { const v = assumptions[key].value; return typeof v === 'number' ? v : fallback; };
  switch (unit) {
    case 'per_room_per_night': {
      // Section 19: own room = one each; family room = 1; shared = ceil(travellers / occupancy),
      // occupancy from the row, else the assumption. The user's own room count wins.
      const typed = request.rooms;
      if (typeof typed === 'number' && Number.isInteger(typed) && typed >= 1) return { quantity: typed, people: 1, days: trip.nights, assumptionKeys: [] };
      const sharing = request.roomSharing ?? 'shared';
      if (sharing === 'own') return { quantity: trip.travellers, people: 1, days: trip.nights, assumptionKeys: [] };
      if (sharing === 'family') return { quantity: 1, people: 1, days: trip.nights, assumptionKeys: [] };
      const fromRow = occupancy != null && occupancy >= 1;
      const per = fromRow ? occupancy : num('room_occupancy', 2);
      return { quantity: Math.ceil(trip.travellers / per), people: 1, days: trip.nights, assumptionKeys: fromRow ? [] : ['room_occupancy'] };
    }
    case 'per_person_per_night': return { quantity: 1, people, days: trip.nights, assumptionKeys: [] };
    case 'per_person_per_day': return { quantity: 1, people, days: trip.days, assumptionKeys: [] };
    case 'per_group_per_day': {
      if (category !== 'local_transport') return { quantity: 1, people: 1, days: trip.days, assumptionKeys: [] };
      // Section 19: vehicles = ceil(travellers / capacity), capacity from the row or the assumption.
      const fromRow = occupancy != null && occupancy >= 1;
      const capacity = fromRow ? occupancy : num('people_per_vehicle', 4);
      return { quantity: Math.ceil(trip.travellers / capacity), people: 1, days: trip.days, assumptionKeys: fromRow ? [] : ['people_per_vehicle'] };
    }
    case 'per_ride': return { quantity: num('rides_per_person_per_day', 2), people, days: trip.days, assumptionKeys: ['rides_per_person_per_day'] };
    case 'per_journey': return { quantity: num('airport_journeys_per_person', 2), people, days: 1, assumptionKeys: ['airport_journeys_per_person'] };
    case 'per_activity': {
      // "All travellers" unless the user set a number; adults are counted first.
      const v = assumptions.participants_per_activity.value;
      const taking = v === 'all' ? people
        : scope === 'children' ? Math.min(Math.max(v - trip.adults, 0), trip.children)
        : Math.min(v, people);
      return { quantity: 1, people: taking, days: 1, assumptionKeys: ['participants_per_activity'] };
    }
    case 'per_person': return { quantity: 1, people, days: 1, assumptionKeys: [] };
    case 'per_group': case 'per_trip': case 'fixed_total': return { quantity: 1, people: 1, days: 1, assumptionKeys: [] };
  }
}

/** The unit a line takes when no benchmark fixes one (so an own figure still has a unit). */
function defaultUnit(category: EstimateCategory, level: string | null): UnitType {
  switch (category) {
    case 'accommodation': return level === 'hostel_dorm_bed' ? 'per_person_per_night' : 'per_room_per_night';
    case 'food': case 'local_transport': return 'per_person_per_day';
    case 'activities': return 'per_activity';
    default: return 'per_person';
  }
}

const scopeSuffix = (scope: Scope) => (scope === 'adults' ? ' (adults)' : scope === 'children' ? ' (children)' : '');
const appliesOf = (scope: Scope): EstimateLine['appliesTo'] => scope;

// ---------- Line builders ----------
interface LineSpec { key: string; category: EstimateCategory; label: string; level?: string | null }

/** A published figure, converted with the money rule. A missing rate leaves the line without a figure. */
function benchmarkLine(ctx: Ctx, spec: LineSpec, row: BenchmarkRow, scope: Scope): EstimateLine {
  const q = quantitiesFor(ctx, row.unit_type, spec.category, scope, row.occupancy);
  const dest = ctx.doc.destination;
  const line = newLine({
    key: scope === 'children' ? `${spec.key}:child` : spec.key, category: spec.category, label: spec.label + scopeSuffix(scope),
    unitType: row.unit_type, quantity: q.quantity, people: q.people, days: q.days, assumptionKeys: q.assumptionKeys,
    benchmarkId: row.id, basis: row.basis, fromPrice: row.basis === 'from_price',
    sourceId: row.source_id, verificationStatus: row.verification_status, observedOn: row.observed_on,
    lastVerifiedAt: row.last_verified_at, observationCount: row.observation_count, geoScope: row.geo_scope,
    // Section 19: a wider row is labelled with the place it describes.
    geoScopeLabel: row.geo_scope === 'country' ? widerFigureLabel(dest.country_name)
      : row.geo_scope === 'city_or_region' ? widerFigureLabel(dest.region ?? dest.city ?? dest.country_name) : null,
    appliesTo: appliesOf(scope), level: spec.level ?? null,
  });
  const amount = row.amount_typical_minor!;
  const conv = toInrPaise(amount, row.currency_code, ctx.doc.currencies, ctx.rates, ctx.today);
  if (!conv.ok) {
    // Plan 5.7: excluded from the total with a visible warning; counts as a missing figure.
    remember(ctx.warnings, 'rate_unavailable', rateUnavailableNote(line.label, row.currency_code));
    return { ...line, status: 'rate_unavailable', note: RATE_UNAVAILABLE };
  }
  if (conv.stale && conv.rateDate) remember(ctx.warnings, 'rate_stale', rateStaleNote(row.currency_code, conv.rateDate));
  line.status = 'benchmark';
  line.unitPriceMinor = conv.unitInrMinor;
  line.totalMinor = lineTotal(conv.unitInrMinor, line);
  line.original = { amountMinor: amount, currency: row.currency_code, exponent: conv.exponent };
  line.rate = conv.rate; line.rateDate = conv.rateDate; line.rateId = conv.rateId; line.rateStale = conv.stale;
  // The typical range, converted at the same rate (shown only; never in a total).
  if (row.amount_low_minor != null && row.amount_high_minor != null) {
    const inr = (minor: number) => (conv.rate == null ? minor : convertUnit(minor, conv.exponent, conv.rate));
    line.lowTotalMinor = lineTotal(inr(row.amount_low_minor), line);
    line.highTotalMinor = lineTotal(inr(row.amount_high_minor), line);
  }
  return line;
}

/** No figure: "no benchmark", "no benchmark for these dates" or "under review". Never a number. */
function emptyLine(ctx: Ctx, spec: LineSpec, scope: Scope, status: 'missing' | 'under_review', note: string): EstimateLine {
  const unit = defaultUnit(spec.category, spec.level ?? null);
  const q = quantitiesFor(ctx, unit, spec.category, scope, null);
  return newLine({
    key: scope === 'children' ? `${spec.key}:child` : spec.key, category: spec.category, label: spec.label + scopeSuffix(scope),
    status, note, unitType: unit, quantity: q.quantity, people: q.people, days: q.days, assumptionKeys: q.assumptionKeys,
    appliesTo: appliesOf(scope), level: spec.level ?? null,
  });
}

/** The user's own figure at a unit. */
function userLine(ctx: Ctx, spec: LineSpec, unit: LineUnit, unitMinor: number, note: string | null = null): EstimateLine {
  const q = quantitiesFor(ctx, unit, spec.category, 'all', null);
  const line = newLine({
    key: spec.key, category: spec.category, label: spec.label, status: 'user', unitType: unit,
    quantity: q.quantity, people: q.people, days: q.days, assumptionKeys: q.assumptionKeys,
    unitPriceMinor: unitMinor, level: spec.level ?? null, note,
  });
  line.totalMinor = lineTotal(unitMinor, line);
  return line;
}

/**
 * The lines of one (category, subcategory) for one style: one line, or two
 * (adults, children) when a child row exists (plan 5.3).
 * `always` = show a "no benchmark" line when nothing is held.
 */
function benchmarkLines(ctx: Ctx, style: TravelStyle, spec: LineSpec, category: BenchmarkCategory, subcategory: string, always: boolean): EstimateLine[] {
  const { trip, doc, today } = ctx;
  const choice = chooseRows(doc, category, subcategory, style, trip.startDate, today);
  if (choice.status === 'under_review') return [emptyLine(ctx, spec, 'all', 'under_review', UNDER_REVIEW)];
  if (choice.status === 'none') {
    return always ? [emptyLine(ctx, spec, 'all', 'missing', choice.reason === 'no_rows_for_dates' ? NO_BENCHMARK_FOR_DATES : NO_BENCHMARK)] : [];
  }
  const { adult, child } = choice;
  const perPerson = PER_PERSON_UNITS.includes((adult ?? child)!.unit_type);

  // Section 19: a trip that crosses a season boundary uses the season of its start date, and says so.
  const atEnd = chooseRows(doc, category, subcategory, style, trip.endDate, today);
  const endId = atEnd.status === 'ok' ? atEnd.adult?.id ?? atEnd.child?.id ?? null : null;
  if (endId !== (adult?.id ?? child?.id ?? null)) remember(ctx.notes, 'season_boundary', SEASON_BOUNDARY_NOTE);

  if (child && perPerson && trip.children > 0) {
    return [
      adult ? benchmarkLine(ctx, spec, adult, 'adults') : emptyLine(ctx, spec, 'adults', 'missing', NO_BENCHMARK),
      benchmarkLine(ctx, spec, child, 'children'),
    ];
  }
  if (!adult) return always ? [emptyLine(ctx, spec, 'all', 'missing', NO_BENCHMARK)] : [];
  if (perPerson && trip.children > 0) remember(ctx.notes, 'children_at_adult_rate', childrenAtAdultRate(spec.label));
  return [benchmarkLine(ctx, spec, adult, 'all')];
}

// ---------- Overrides (plan 5.8) ----------
/** The largest whole numbers a planned line can hold (the hand-off function's own limits). */
export const OVERRIDE_LIMITS = { quantity: 100_000, people: 500, days: 366 } as const;

/** A typed whole number from 1 to `max`, or nothing. */
const wholeNumber = (v: number | null | undefined, max: number): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max ? v : null;

const hasQuantities = (o: LineOverride): boolean =>
  wholeNumber(o.quantity, OVERRIDE_LIMITS.quantity) != null || wholeNumber(o.people, OVERRIDE_LIMITS.people) != null
  || wholeNumber(o.days, OVERRIDE_LIMITS.days) != null;

/** Does this edit change anything? An empty edit is no edit. */
export const isActiveOverride = (o: LineOverride | null | undefined): o is LineOverride =>
  !!o && (o.notNeeded === true || figure(o.fixedTotalMinor) != null || figure(o.unitMinor) != null || hasQuantities(o));
const isActive = isActiveOverride;

/** The edit for this style and line: its own, else one from another style flagged "all styles". */
function findOverride(request: EstimateRequest, style: TravelStyle, key: string): LineOverride | null {
  const own = request.overrides?.[style]?.[key];
  if (isActive(own)) return own;
  for (const other of TRAVEL_STYLES) {
    const o = other === style ? null : request.overrides?.[other]?.[key];
    if (isActive(o) && o.allStyles === true) return o;
  }
  return null;
}

const BENCHMARK_CATEGORIES: readonly string[] = ['accommodation', 'food', 'local_transport', 'activities', 'entry_levy', 'insurance', 'connectivity', 'misc'];

/**
 * A user figure replaces the UNIT amount in rupees at the line's unit, or is
 * one fixed total (1 x 1 x 1). An empty edit is no edit: it never becomes
 * zero. A deliberate zero needs notNeeded. The user's own quantity, people or
 * days replace the engine's whole numbers and leave the unit price alone.
 */
function applyOverride(ctx: Ctx, line: EstimateLine, o: LineOverride | null): EstimateLine {
  if (!o) return line;
  // The figure is now the user's: nothing of the benchmark's provenance may be shown with it.
  const mine: EstimateLine = {
    ...line, status: 'user', overridden: true, original: null, rate: null, rateDate: null, rateId: null, rateStale: false,
    basis: null, fromPrice: false, atLeast: false, sourceId: null, verificationStatus: null, observedOn: null,
    lastVerifiedAt: null, observationCount: null, geoScope: null, geoScopeLabel: null, lowTotalMinor: null, highTotalMinor: null, note: null,
  };
  if (o.notNeeded === true) return { ...mine, unitPriceMinor: 0, totalMinor: 0, note: 'Not needed' };
  const fixed = figure(o.fixedTotalMinor);
  if (fixed != null) {
    return { ...mine, unitType: 'fixed_total', quantity: 1, people: 1, days: 1, assumptionKeys: [], unitPriceMinor: fixed, totalMinor: fixed };
  }
  let out: EstimateLine = line;
  const unitMinor = figure(o.unitMinor);
  if (unitMinor != null) {
    // Where there is no benchmark the user may pick a unit allowed for the category.
    const picked = o.unitType && BENCHMARK_CATEGORIES.includes(line.category)
      && unitAllowedForCategory(line.category, o.unitType, { subcategory: line.level }).ok ? o.unitType : null;
    const unit: LineUnit = picked ?? (line.unitType && line.unitType !== 'fixed_total' ? line.unitType : defaultUnit(line.category, line.level));
    if (unit !== line.unitType) {
      const scope: Scope = line.appliesTo;
      Object.assign(mine, quantitiesFor(ctx, unit, line.category, scope, null), { unitType: unit });
    }
    out = { ...mine, unitPriceMinor: unitMinor, totalMinor: lineTotal(unitMinor, mine) };
  }
  if (!hasQuantities(o)) return out;

  // The range was built from the same whole numbers, so its unit ends divide out exactly.
  const before = out.quantity * out.people * out.days;
  const unitEnd = (total: number | null) => (total != null && before > 0 ? total / before : null);
  const lowUnit = unitEnd(out.lowTotalMinor), highUnit = unitEnd(out.highTotalMinor);
  const next: EstimateLine = {
    ...out,
    quantity: wholeNumber(o.quantity, OVERRIDE_LIMITS.quantity) ?? out.quantity,
    people: wholeNumber(o.people, OVERRIDE_LIMITS.people) ?? out.people,
    days: wholeNumber(o.days, OVERRIDE_LIMITS.days) ?? out.days,
  };
  next.totalMinor = next.unitPriceMinor != null ? lineTotal(next.unitPriceMinor, next) : null;
  next.lowTotalMinor = lowUnit != null ? lineTotal(lowUnit, next) : null;
  next.highTotalMinor = highUnit != null ? lineTotal(highUnit, next) : null;
  return next;
}

// ---------- One style ----------
function levelsFor(ctx: Ctx, style: TravelStyle): Record<LevelCategory, string> {
  const pick = (c: LevelCategory) => ctx.request.levels?.[style]?.[c] || ctx.doc.style_defaults?.[style]?.[c] || DEFAULT_LEVELS[style][c];
  return { accommodation: pick('accommodation'), food: pick('food'), local_transport: pick('local_transport') };
}

function noTravelCost(request: EstimateRequest): boolean {
  return request.gettingThere?.noTravelCost === true || request.gettingThere?.amountMinor === 0;
}

function buildLines(ctx: Ctx, style: TravelStyle, levels: Record<LevelCategory, string>, visaLine: EstimateLine | null): EstimateLine[] {
  const { request, trip, doc, today } = ctx;
  const lines: EstimateLine[] = [];

  // Getting there: the user's own return fare; the same figure in all three styles.
  if (!noTravelCost(request)) {
    const gt = request.gettingThere;
    const spec: LineSpec = { key: 'getting_there', category: 'getting_there', label: gt ? `Getting there (${humanise(gt.mode).toLowerCase()})` : 'Getting there' };
    const unit: UnitType = gt?.per === 'group' ? 'per_group' : 'per_person';
    const amount = figure(gt?.amountMinor);
    lines.push(amount != null ? userLine(ctx, spec, unit, amount, GETTING_THERE_OWN_FIGURE)
      : newLine({ ...spec, unitType: unit, ...quantitiesFor(ctx, unit, 'getting_there', 'all', null), note: 'Add your own figure' }));
  }

  // Accommodation: none on a day trip. The user's own nightly rate (step 2) wins in every style.
  if (trip.nights > 0) {
    const level = levels.accommodation;
    const spec: LineSpec = { key: 'accommodation', category: 'accommodation', label: `Stay: ${humanise(level)}`, level };
    const own = figure(request.ownNightlyRateMinor);
    if (own != null) lines.push(userLine(ctx, spec, defaultUnit('accommodation', level), own));
    else lines.push(...benchmarkLines(ctx, style, spec, 'accommodation', level, true));
  }

  // Food: every calendar day in full.
  {
    const level = levels.food;
    const spec: LineSpec = { key: 'food', category: 'food', label: `Food: ${humanise(level)}`, level };
    const own = figure(request.ownDailyFoodMinor);
    if (own != null) lines.push(userLine(ctx, spec, 'per_person_per_day', own));
    else lines.push(...benchmarkLines(ctx, style, spec, 'food', level, true));
  }

  // Local transport: the chosen daily mode, plus an airport transfer on top when one is held.
  {
    const level = levels.local_transport;
    lines.push(...benchmarkLines(ctx, style, { key: 'local_transport', category: 'local_transport', label: `Local transport: ${humanise(level)}`, level }, 'local_transport', level, true));
    if (level !== 'airport_transfer') {
      lines.push(...benchmarkLines(ctx, style, { key: 'airport_transfer', category: 'local_transport', label: 'Airport transfer', level: 'airport_transfer' }, 'local_transport', 'airport_transfer', false));
    }
  }

  // Activities are additive: every selected attraction is its own line.
  const seen = new Set<string>();
  for (const id of request.activityIds ?? []) {
    const found = activitySubcategory(doc, id, today);
    if (!found) {
      if (!seen.has(`gone:${id}`)) lines.push(newLine({ key: `activity:${id}`, category: 'activities', label: 'Activity', unitType: 'per_activity', ...quantitiesFor(ctx, 'per_activity', 'activities', 'all', null), note: NO_BENCHMARK }));
      seen.add(`gone:${id}`);
      continue;
    }
    if (seen.has(found.subcategory)) continue;
    seen.add(found.subcategory);
    const spec: LineSpec = { key: `activity:${found.subcategory}`, category: 'activities', label: found.label ?? humanise(found.subcategory), level: found.subcategory };
    lines.push(...benchmarkLines(ctx, style, spec, 'activities', found.subcategory, true));
  }
  const allowance = figure(request.activityAllowanceMinor);
  if (allowance != null) lines.push(userLine(ctx, { key: 'activity_allowance', category: 'activities', label: 'Activities allowance' }, 'per_person_per_day', allowance));

  // Visa: the same line in every style.
  if (visaLine) lines.push({ ...visaLine, assumptionKeys: [...visaLine.assumptionKeys] });

  // Entry levies: charges every visitor pays, whatever their passport.
  for (const sub of subcategoriesOf(doc, 'entry_levy')) {
    const label = doc.benchmarks.find((r) => r.category === 'entry_levy' && r.subcategory === sub)?.label ?? humanise(sub);
    lines.push(...benchmarkLines(ctx, style, { key: `entry_levy:${sub}`, category: 'entry_levy', label, level: sub }, 'entry_levy', sub, false));
  }

  // Typed allowances, per person for the whole trip; default "not needed" (no line).
  const allowances: [string, EstimateCategory, string, number | null | undefined][] = [
    ['insurance', 'insurance', 'Travel insurance', request.insuranceMinor],
    ['connectivity', 'connectivity', 'SIM and internet', request.connectivityMinor],
    ['shopping', 'shopping', 'Shopping allowance', request.shoppingMinor],
    ['tips', 'misc', 'Tips', request.tipsMinor],
  ];
  for (const [key, category, label, value] of allowances) {
    const amount = figure(value);
    if (amount != null) lines.push(userLine(ctx, { key, category, label }, 'per_person', amount));
  }

  return lines.map((l) => applyOverride(ctx, l, findOverride(request, style, l.key)));
}

function requiredCategories(ctx: Ctx): EstimateCategory[] {
  // Plan 5.8: getting there (unless "no travel cost"), accommodation when there is a night, food.
  const out: EstimateCategory[] = [];
  if (!noTravelCost(ctx.request)) out.push('getting_there');
  if (ctx.trip.nights > 0) out.push('accommodation');
  out.push('food');
  return out;
}

function contingencyPct(request: EstimateRequest): number {
  const p = request.contingencyPct;
  if (typeof p !== 'number' || !Number.isFinite(p)) return DEFAULT_CONTINGENCY_PCT;
  return Math.min(100, Math.max(0, Math.round(p)));   // whole percentages only
}

function buildStyle(ctx: Ctx, style: TravelStyle, visaLine: EstimateLine | null): StyleEstimate {
  const levels = levelsFor(ctx, style);
  const lines = buildLines(ctx, style, levels, visaLine);
  const pct = contingencyPct(ctx.request);

  const categoryTotals: Partial<Record<EstimateCategory, number>> = {};
  let subtotal = 0;
  for (const l of lines) {
    if (l.totalMinor == null) continue;
    categoryTotals[l.category] = (categoryTotals[l.category] ?? 0) + l.totalMinor;
    subtotal += l.totalMinor;
  }
  // A category is covered when it has lines and every one of them has a figure.
  const covered = CATEGORY_ORDER.filter((c) => {
    const own = lines.filter((l) => l.category === c);
    return own.length > 0 && own.every((l) => l.totalMinor != null);
  });
  const excluded = requiredCategories(ctx).filter((c) => !covered.includes(c));

  const contingency = Math.round((subtotal * pct) / 100);
  const total = subtotal + contingency;
  const { travellers, days } = ctx.trip;

  // Typical range: only when every benchmark line in the total has both ends.
  const priced = lines.filter((l) => l.totalMinor != null);
  const ranged = priced.filter((l) => l.status === 'benchmark');
  let range: StyleEstimate['rangeMinor'] = null;
  if (ranged.length > 0 && ranged.every((l) => l.lowTotalMinor != null && l.highTotalMinor != null)) {
    const low = priced.reduce((t, l) => t + (l.status === 'benchmark' ? l.lowTotalMinor! : l.totalMinor!), 0);
    const high = priced.reduce((t, l) => t + (l.status === 'benchmark' ? l.highTotalMinor! : l.totalMinor!), 0);
    range = { low: low + Math.round((low * pct) / 100), high: high + Math.round((high * pct) / 100) };
  }

  return {
    style, levels, lines, categoryTotals, coveredCategories: covered,
    subtotalMinor: subtotal, contingencyPct: pct, contingencyMinor: contingency, totalMinor: total,
    perPersonMinor: Math.round(total / travellers), perPersonPerDayMinor: Math.round(total / (travellers * days)),
    rangeMinor: range,
    partial: excluded.length > 0, excludedCategories: excluded,
    missingLineKeys: lines.filter((l) => l.totalMinor == null).map((l) => l.key),
    includesFromPrices: priced.some((l) => l.fromPrice),
    comparable: false,   // decided once all three styles exist
    confidence: styleConfidence(lines, { sources: ctx.doc.sources, freshnessTargets: ctx.doc.freshness_targets, today: ctx.today }),
  };
}

// ---------- The trip's shape ----------
const fail = (error: EstimateFailure['error'], message: string): EstimateFailure => ({ ok: false, error, message });

function shapeOf(request: EstimateRequest, doc: EstimateInputsDoc): TripShape | EstimateFailure {
  const { adults, children } = request;
  if (!Number.isInteger(adults) || adults < 1 || !Number.isInteger(children) || children < 0 || adults + children > MAX_TRAVELLERS) {
    return fail('invalid_travellers', 'A trip needs at least one adult and whole numbers of travellers.');
  }
  let startDate: string, endDate: string, nominal = false;
  const real = tripDays(request.startDate, request.endDate);
  if (real && request.startDate && request.endDate) {
    startDate = request.startDate.slice(0, 10); endDate = request.endDate.slice(0, 10);
  } else {
    // Plan 5.3: a month-and-days trip uses the 15th as its nominal start.
    const n = request.startDate || request.endDate ? null : nominalDates(request.month, request.days);
    if (!n) return fail('invalid_dates', 'Give a start and end date, or a month and a number of days.');
    startDate = n.start; endDate = n.end; nominal = true;
  }
  const len = tripDays(startDate, endDate)!;
  if (len.days > MAX_TRIP_DAYS) return fail('invalid_dates', `A trip can be up to ${MAX_TRIP_DAYS} days long.`);
  return {
    startDate, endDate, nominalDates: nominal, days: len.days, nights: len.nights,
    adults, children, travellers: adults + children, international: doc.destination.country_code !== HOME_COUNTRY,
  };
}

/**
 * The estimate for one request: all three styles, each with its lines, totals,
 * gaps and confidence. `today` is "YYYY-MM-DD" and is the only clock.
 */
export function estimateTrip(request: EstimateRequest, doc: EstimateInputsDoc, rates: RatesDoc | null | undefined, today: string): EstimateResult | EstimateFailure {
  if (request.destinationId !== doc.destination.id) return fail('wrong_destination', 'The data loaded is for a different destination.');
  const trip = shapeOf(request, doc);
  if ('ok' in trip) return trip;

  const ctx: Ctx = { request, doc, rates, today, trip, assumptions: applyAssumptionOverrides(request.assumptions), notes: new Map(), warnings: new Map() };
  if (trip.nominalDates && request.month) remember(ctx.notes, 'month_only', monthOnlyNote(request.month));

  const visa = visaOutcome({
    doc, rates, today, startDate: trip.startDate, tripDays: trip.days, travellers: trip.travellers,
    month: trip.nominalDates ? request.month : null, passportChoice: request.passportChoice, passportTravellers: request.passportTravellers,
  });
  for (const w of visa.warnings) remember(ctx.warnings, w.code, w.text);

  const styles = {} as Record<TravelStyle, StyleEstimate>;
  for (const s of TRAVEL_STYLES) styles[s] = buildStyle(ctx, s, visa.line);

  // Section 19: the reference set is the required categories plus every
  // optional category present in the chosen style. Another style shows a
  // number only if it covers that set; a partial style is never ranked.
  const required = requiredCategories(ctx);
  const chosen = styles[request.travelStyle];
  const reference = CATEGORY_ORDER.filter((c) => required.includes(c) || chosen.coveredCategories.includes(c));
  for (const s of TRAVEL_STYLES) styles[s].comparable = reference.every((c) => styles[s].coveredCategories.includes(c));
  const ranking = TRAVEL_STYLES.filter((s) => styles[s].comparable)
    .sort((a, b) => styles[a].totalMinor - styles[b].totalMinor || TRAVEL_STYLES.indexOf(a) - TRAVEL_STYLES.indexOf(b));

  // Only the assumptions some figure actually rests on (a line with no figure uses none).
  const used = new Set<AssumptionKey>();
  for (const s of TRAVEL_STYLES) for (const l of styles[s].lines) if (l.totalMinor != null) for (const k of l.assumptionKeys) used.add(k);

  const inTrip = (d: string) => (trip.nominalDates ? d.slice(0, 7) === request.month : d >= trip.startDate && d <= trip.endDate);

  return {
    ok: true,
    dataVersion: doc.data_version, destinationId: doc.destination.id, destinationName: doc.destination.name,
    origin: request.origin?.trim() || null,
    trip, chosenStyle: request.travelStyle, styles,
    comparison: { referenceCategories: reference, requiredCategories: required, ranking },
    upperReferences: upperReferences(doc, trip.startDate, today),
    visa: visa.summary,
    assumptions: ASSUMPTION_KEYS.filter((k) => used.has(k)).map((k) => ({ key: k, ...ctx.assumptions[k] })),
    dayPolicy: DAY_POLICY,
    notes: [...ctx.notes.values()], warnings: [...ctx.warnings.values()],
    holidays: { mode: trip.nominalDates ? 'month' : 'dates', items: doc.holidays.filter((h) => inTrip(h.date)) },
  };
}
