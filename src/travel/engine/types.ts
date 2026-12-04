// Types for the travel estimation engine (plan sections 5, 6 and 19).
//
// The first half mirrors, key for key, the two JSON documents the database
// serves (see the contract comments above public.travel_estimate_inputs and
// public.travel_rates_latest). The second half is what the user asks for and
// what the engine answers. Nothing here does any work.

import type { SectionId } from '../../lib/tripPlan';

export type { SectionId };

// ---------- Shared vocabularies ----------
export type TravelStyle = 'budget' | 'comfort' | 'luxury';
export type RowStyle = TravelStyle | 'any';
export const TRAVEL_STYLES: readonly TravelStyle[] = ['budget', 'comfort', 'luxury'];

export type BenchmarkCategory =
  | 'accommodation' | 'food' | 'local_transport' | 'activities'
  | 'entry_levy' | 'insurance' | 'connectivity' | 'misc';

export type UnitType =
  | 'per_person' | 'per_person_per_day' | 'per_person_per_night' | 'per_room_per_night'
  | 'per_group' | 'per_group_per_day' | 'per_ride' | 'per_journey' | 'per_activity' | 'per_trip';

export type Basis = 'observed' | 'from_price' | 'ceiling';
export type AppliesTo = 'any' | 'adult' | 'child';
export type GeoScope = 'exact' | 'city_or_region' | 'country';
export type SourceType = 'official' | 'open_statistics' | 'allowance_table' | 'operator_research' | 'community' | 'api';
export type LinkPolicy = 'deep_link' | 'home_page_only' | 'name_only';
/** The only statuses a user is ever served. */
export type ServedStatus = 'verified' | 'unverified';

// ---------- travel_estimate_inputs(destination) ----------
export interface DestinationInfo {
  id: string; slug: string; name: string; kind: string; description: string | null;
  city: string | null; region: string | null; country_code: string; country_name: string;
  currency_code: string; gateway_airport_iata: string | null; tags: string[]; popular_months: number[];
  latitude: number | null; longitude: number | null; timezone: string | null;
}
export interface CountryInfo {
  code: string; name: string; currency_code: string; secondary_currency_code: string | null;
  /** Null unless the country's link policy allows a link. */
  visa_information_url: string | null;
}
export interface CurrencyRow { code: string; minor_exponent: number; symbol: string | null }

export interface BenchmarkRow {
  id: string; category: BenchmarkCategory; subcategory: string; label: string | null;
  travel_style: RowStyle; unit_type: UnitType;
  /** Integer minor units of currency_code. Typical is the only value used in totals. */
  amount_low_minor: number | null; amount_typical_minor: number | null; amount_high_minor: number | null;
  currency_code: string;
  /** People one unit sleeps (accommodation) or one vehicle carries (local transport). */
  occupancy: number | null;
  applies_to: AppliesTo;
  /** "MM-DD"; both null = all year. */
  season_from: string | null; season_to: string | null;
  geo_scope: GeoScope; basis: Basis;
  source_id: string; link: string | null;
  verification_status: ServedStatus;
  last_verified_at: string | null; valid_until: string | null; observation_count: number; created_at: string;
  /** The date the page was read ("as of"). */
  observed_on: string | null;
  /** For dated tables (official maximums). */
  source_edition: string | null; source_effective_date: string | null;
}
export interface UnderReviewRow { category: BenchmarkCategory; subcategory: string }
export interface SourceRow {
  id: string; name: string; source_type: SourceType; licence: string | null;
  attribution_text: string | null; link_policy: LinkPolicy; url: string | null;
}
export interface SeasonalRow {
  month: number; season_type: string | null; demand_level: string | null;
  mean_temp_c: number | null; rainfall_mm: number | null; climate_source_id: string | null; last_verified_at: string | null;
}
export interface HolidayRow { date: string; name: string; tentative: boolean; source_id: string | null }
export interface VisaRow {
  id: string; passport_country: string; entry_mode: string; visa_type: string | null;
  /** null = not stated, 0 = stated as free. All three are null when needs_confirmation is true. */
  fee_minor: number | null; processing_fee_minor: number | null; other_mandatory_fee_minor: number | null;
  other_mandatory_fee_label: string | null; fee_currency: string | null;
  has_unquantified_extra: boolean; unquantified_extra_label: string | null;
  stay_days: number | null; entries: string | null; validity_note: string | null;
  conditional: boolean; conditions_note: string | null; free_form_note: string | null;
  valid_from: string | null; valid_until: string | null; is_default: boolean;
  source_id: string; source_owner: string | null; link: string | null;
  verification_status: ServedStatus; last_verified_at: string | null; needs_confirmation: boolean;
}
export type StyleDefaults = Partial<Record<TravelStyle, Partial<Record<LevelCategory, string>>>>;

export interface EstimateInputsDoc {
  data_version: number;
  destination: DestinationInfo;
  country: CountryInfo;
  currencies: CurrencyRow[];
  benchmarks: BenchmarkRow[];
  under_review: UnderReviewRow[];
  sources: SourceRow[];
  seasonal: SeasonalRow[];
  holidays: HolidayRow[];
  visa: VisaRow[];
  freshness_targets: Record<string, number>;
  style_defaults: StyleDefaults;
}

// ---------- travel_rates_latest() ----------
/** rate = units of `quote` for 1 INR. A numeric column can arrive as a number or as text. */
export interface RateRow { id: number | string; quote: string; rate: number | string; rate_date: string; source: string }
export interface RatesDoc { as_of: string; data_version: number; rates: RateRow[] }

// ---------- What the user asks for (plan 5.1 as amended by section 19) ----------
/** The three categories where the level (subcategory) is chosen, one per style. */
export type LevelCategory = 'accommodation' | 'food' | 'local_transport';
export type LevelChoices = Partial<Record<LevelCategory, string>>;
export type PassportChoice = 'IN' | 'other' | 'skip' | null;
export type RoomSharing = 'own' | 'shared' | 'family';
export type GettingThereMode = 'flight' | 'train' | 'bus' | 'own_vehicle' | 'other';

export interface GettingThere {
  mode: GettingThereMode;
  /** The user's return fare in INR paise. Empty (null / undefined) is "not given", never zero. */
  amountMinor?: number | null;
  per: 'person' | 'group';
  /** "No travel cost": the category is then not required. A typed 0 means the same. */
  noTravelCost?: boolean;
}

export type AssumptionKey =
  | 'rides_per_person_per_day' | 'airport_journeys_per_person' | 'participants_per_activity'
  | 'people_per_vehicle' | 'room_occupancy';
export type AssumptionOverrides = Partial<Record<AssumptionKey, number | null>>;

/** A step-4 edit of one line. Empty fields mean "no edit", never zero. */
export interface LineOverride {
  /** Replaces the UNIT amount, in INR paise, at the line's unit. */
  unitMinor?: number | null;
  /** Where there is no benchmark: the unit this figure is for (must be allowed for the category). */
  unitType?: UnitType | null;
  /** Or one fixed total for the line, in INR paise (saved as 1 x 1 x 1). */
  fixedTotalMinor?: number | null;
  /** The only way to a deliberate zero. */
  notNeeded?: boolean;
  /** Apply this edit to all three styles, not just the one edited. */
  allStyles?: boolean;
  /**
   * The user's own whole numbers for the line (quantity, people, days). Each
   * replaces the engine's number for that part only and leaves the unit price
   * alone. They are ignored with a fixed total or "not needed".
   */
  quantity?: number | null; people?: number | null; days?: number | null;
}

export interface EstimateRequest {
  origin?: string | null;
  destinationId: string;
  /** Either both dates ... */
  startDate?: string | null; endDate?: string | null;
  /** ... or a year-month ("YYYY-MM") and a number of days. */
  month?: string | null; days?: number | null;
  adults: number; children: number;
  /** No silent default: null means the user has not chosen yet. */
  passportChoice: PassportChoice;
  /** Travellers on that passport; empty means all. */
  passportTravellers?: number | null;
  travelStyle: TravelStyle;
  /** A level changed in step 2 applies to that style only. */
  levels?: Partial<Record<TravelStyle, LevelChoices>>;
  roomSharing?: RoomSharing | null;
  /** The user's own room count; wins over the sharing rule. */
  rooms?: number | null;
  /** Ids of the activity benchmarks the user selected. */
  activityIds?: string[] | null;
  /** Or a typed allowance, INR paise per person per day. */
  activityAllowanceMinor?: number | null;
  gettingThere?: GettingThere | null;
  /** Typed allowances in INR paise, per person for the whole trip; all three styles. */
  shoppingMinor?: number | null;
  insuranceMinor?: number | null; connectivityMinor?: number | null; tipsMinor?: number | null;
  /** Own figures from step 2, INR paise; all three styles. */
  ownNightlyRateMinor?: number | null; ownDailyFoodMinor?: number | null;
  /** Whole percent, default 10. */
  contingencyPct?: number | null;
  /** Step-4 edits, keyed by the style edited and then the line key. */
  overrides?: Partial<Record<TravelStyle, Record<string, LineOverride | null | undefined>>> | null;
  assumptions?: AssumptionOverrides | null;
}

// ---------- What the engine answers ----------
export type EstimateCategory = BenchmarkCategory | 'getting_there' | 'visa' | 'shopping';
/** Plan 5.8: a figure is a number or nothing, with one of these statuses. */
export type LineStatus = 'benchmark' | 'user' | 'missing' | 'rate_unavailable' | 'under_review';
export type LineUnit = UnitType | 'fixed_total';

export interface OriginalAmount { amountMinor: number; currency: string; exponent: number }

export interface EstimateLine {
  /** Stable across styles, so one edit can apply to all three (e.g. "accommodation", "activity:<subcategory>"). */
  key: string;
  category: EstimateCategory;
  /** The Planner section this line is saved under. */
  section: SectionId;
  label: string;
  status: LineStatus;
  unitType: LineUnit | null;
  /** INR paise; null when there is no figure. */
  unitPriceMinor: number | null;
  /** Whole numbers, per the unit table in plan 5.5. */
  quantity: number; people: number; days: number;
  /** estimate(unit, quantity, people, days) from the Planner; null when there is no figure. */
  totalMinor: number | null;
  /** The published figure before conversion. */
  original: OriginalAmount | null;
  rate: number | null; rateDate: string | null; rateId: number | string | null;
  /** The rate is more than 3 days old. */
  rateStale: boolean;
  benchmarkId: string | null; visaId: string | null;
  /** A user edit replaced the figure; the ids above are kept only so the line can be reset. */
  overridden: boolean;
  basis: Basis | null;
  /** The lowest posted price: the line reads "from". */
  fromPrice: boolean;
  /** A mandatory extra exists whose amount is not published: the line reads "at least". */
  atLeast: boolean;
  sourceId: string | null;
  verificationStatus: ServedStatus | null;
  observedOn: string | null; lastVerifiedAt: string | null;
  observationCount: number | null;
  geoScope: GeoScope | null;
  /** "Thailand-wide figure" when the row describes a wider place than the destination. */
  geoScopeLabel: string | null;
  /** The typical range for the whole line, in INR paise, when the row has both ends. */
  lowTotalMinor: number | null; highTotalMinor: number | null;
  appliesTo: 'all' | 'adults' | 'children';
  /** Quantity assumptions this line's total rests on (confidence is capped for these). */
  assumptionKeys: AssumptionKey[];
  /** The level (subcategory) the line was priced for, where that applies. */
  level: string | null;
  note: string | null;
}

export interface UpperReference {
  /** The category line it is shown beside. */
  category: BenchmarkCategory;
  kind: 'lodging' | 'meals_and_incidentals' | 'other';
  benchmarkId: string;
  /** In the currency published; never converted, never in a total. */
  amountMinor: number; currency: string; exponent: number | null;
  unitType: UnitType;
  sourceId: string; sourceEdition: string | null; sourceEffectiveDate: string | null; observedOn: string | null;
  label: string | null;
}

export interface UsedAssumption { key: AssumptionKey; value: number | 'all'; label: string; overridden: boolean }
export interface EstimateNote { code: string; text: string }

export type ConfidenceLevel = 'high' | 'medium' | 'low' | 'insufficient';
export interface LineConfidence {
  key: string;
  /** Points before any cap. */
  raw: number;
  /** After clamping to the top of the capped band. */
  score: number;
  cap: 'low' | 'medium' | null;
  capReasons: string[];
  parts: { sourceType: number; verification: number; freshness: number; geoScope: number; independentSources: number };
}
export interface StyleConfidence {
  level: ConfidenceLevel;
  /** Amount-weighted average of the scored lines; null when fewer than two are scored. */
  score: number | null;
  lines: LineConfidence[];
  /** Lines with a figure / of which the user's own / of which scored. */
  linesWithFigure: number; userLines: number; scoredLines: number;
  ownFiguresText: string;
}

export interface StyleEstimate {
  style: TravelStyle;
  levels: Record<LevelCategory, string>;
  lines: EstimateLine[];
  /** Sum of the lines with a figure, per category. */
  categoryTotals: Partial<Record<EstimateCategory, number>>;
  /** Categories whose every line has a figure. */
  coveredCategories: EstimateCategory[];
  subtotalMinor: number;
  contingencyPct: number;
  contingencyMinor: number;
  totalMinor: number;
  perPersonMinor: number;
  perPersonPerDayMinor: number;
  /** Typical range of the total, when every benchmark line has both ends. */
  rangeMinor: { low: number; high: number } | null;
  /** A REQUIRED category has no figure: the total is a labelled subtotal. */
  partial: boolean;
  excludedCategories: EstimateCategory[];
  /** Lines with no figure, required or not ("missing information"). */
  missingLineKeys: string[];
  includesFromPrices: boolean;
  /** Covers the reference set, so its number may be shown beside the chosen style. */
  comparable: boolean;
  confidence: StyleConfidence;
}

export interface VisaSummary {
  kind: 'not_applicable' | 'choose_passport' | 'link_only' | 'no_information' | 'priced'
      | 'needs_confirmation' | 'fee_not_stated' | 'stay_too_long' | 'rate_unavailable';
  visaId: string | null;
  /** The official source, as the link policy allows it (may be null: name only). */
  link: string | null; sourceOwner: string | null;
  components: { label: string; amountMinor: number }[];
  currency: string | null;
  atLeast: boolean; atLeastLabel: string | null;
  /** Month-only trip whose answer differs inside the month: the higher cost is shown. */
  variesWithinMonth: boolean;
  /** Only when a current, verified row was priced. */
  showScopeSentence: boolean;
  notes: string[];
  alternatives: { visaId: string; visaType: string | null; entryMode: string; stayDays: number | null }[];
  conditionalRoutes: { visaId: string; visaType: string | null; conditionsNote: string | null; link: string | null }[];
  freeFormNote: string | null;
}

export interface TripShape {
  startDate: string; endDate: string;
  /** True for a year-month trip: the dates are nominal and are not saved to the trip. */
  nominalDates: boolean;
  days: number; nights: number;
  adults: number; children: number; travellers: number;
  international: boolean;
}

export interface EstimateResult {
  ok: true;
  dataVersion: number;
  destinationId: string; destinationName: string;
  origin: string | null;
  trip: TripShape;
  chosenStyle: TravelStyle;
  styles: Record<TravelStyle, StyleEstimate>;
  /** Section 19: required categories plus every optional category present in the chosen style. */
  comparison: { referenceCategories: EstimateCategory[]; requiredCategories: EstimateCategory[]; ranking: TravelStyle[] };
  upperReferences: UpperReference[];
  visa: VisaSummary;
  assumptions: UsedAssumption[];
  dayPolicy: string;
  notes: EstimateNote[];
  warnings: EstimateNote[];
  holidays: { mode: 'dates' | 'month'; items: HolidayRow[] };
}
export interface EstimateFailure { ok: false; error: 'invalid_dates' | 'invalid_travellers' | 'wrong_destination'; message: string }
