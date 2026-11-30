// Shared test data for the engine's tests. NOT a test file and NOT real data:
// the destination is "Testville", the currencies are the ISO test codes XTS
// (2 decimals) and XXX (0 decimals) plus INR, and every amount is artificial.

import type {
  BenchmarkRow, EstimateInputsDoc, EstimateRequest, EstimateResult, RateRow, RatesDoc, SourceRow, VisaRow,
} from './types';
import { estimateTrip } from './estimate';

export const TODAY = '2026-11-30';
export const DEST_ID = '00000000-0000-4000-8000-00000000d001';
export const SRC_OFFICIAL = '00000000-0000-4000-8000-00000000a001';
export const SRC_RESEARCH = '00000000-0000-4000-8000-00000000a002';
export const SRC_TABLE = '00000000-0000-4000-8000-00000000a003';
export const SRC_COMMUNITY = '00000000-0000-4000-8000-00000000a004';

export const SOURCES: SourceRow[] = [
  { id: SRC_OFFICIAL, name: 'Testville Transit Authority', source_type: 'official', licence: null, attribution_text: null, link_policy: 'name_only', url: null },
  { id: SRC_RESEARCH, name: 'SplitPro research', source_type: 'operator_research', licence: null, attribution_text: null, link_policy: 'name_only', url: null },
  { id: SRC_TABLE, name: 'Test allowance table', source_type: 'allowance_table', licence: null, attribution_text: null, link_policy: 'name_only', url: null },
  { id: SRC_COMMUNITY, name: 'Test community', source_type: 'community', licence: null, attribution_text: null, link_policy: 'name_only', url: null },
];

let seq = 0;
const nextId = (prefix: string) => `${prefix}-${String(++seq).padStart(4, '0')}`;

/** A benchmark row: rupees, all year, any style, verified today by the official test source, unless told otherwise. */
export function bench(p: Partial<BenchmarkRow> & Pick<BenchmarkRow, 'category' | 'subcategory' | 'unit_type'>): BenchmarkRow {
  return {
    id: nextId('bm'), label: null, travel_style: 'any',
    amount_low_minor: null, amount_typical_minor: 100000, amount_high_minor: null, currency_code: 'INR',
    occupancy: null, applies_to: 'any', season_from: null, season_to: null, geo_scope: 'exact', basis: 'observed',
    source_id: SRC_OFFICIAL, link: null, verification_status: 'verified', last_verified_at: `${TODAY}T06:00:00+00:00`,
    valid_until: null, observation_count: 2, created_at: `${TODAY}T06:00:00+00:00`, observed_on: TODAY,
    source_edition: null, source_effective_date: null,
    ...p,
  };
}

/** A visa row: Indian passport, verified today, the tourist default, unless told otherwise. */
export function visaRow(p: Partial<VisaRow> = {}): VisaRow {
  return {
    id: nextId('visa'), passport_country: 'IN', entry_mode: 'e_visa', visa_type: 'Test e-visa',
    fee_minor: 5000, processing_fee_minor: null, other_mandatory_fee_minor: null, other_mandatory_fee_label: null,
    fee_currency: 'XTS', has_unquantified_extra: false, unquantified_extra_label: null,
    stay_days: 30, entries: 'single', validity_note: null, conditional: false, conditions_note: null, free_form_note: null,
    valid_from: null, valid_until: null, is_default: true, source_id: SRC_OFFICIAL, source_owner: 'Testland immigration',
    link: null, verification_status: 'verified', last_verified_at: `${TODAY}T06:00:00+00:00`, needs_confirmation: false,
    ...p,
  };
}

/** The document for Testville. `country` 'TT' (a made-up country) is international; pass 'IN' for a domestic trip. */
export function makeDoc(p: { benchmarks?: BenchmarkRow[]; visa?: VisaRow[]; country?: string } & Partial<Omit<EstimateInputsDoc, 'benchmarks' | 'visa' | 'country'>> = {}): EstimateInputsDoc {
  const { benchmarks = [], visa = [], country = 'TT', ...rest } = p;
  return {
    data_version: 7,
    destination: {
      id: DEST_ID, slug: 'testville', name: 'Testville', kind: 'city', description: null, city: 'Testville', region: 'Test Region',
      country_code: country, country_name: country === 'IN' ? 'India' : 'Testland', currency_code: country === 'IN' ? 'INR' : 'XTS',
      gateway_airport_iata: null, tags: [], popular_months: [], latitude: null, longitude: null, timezone: null,
    },
    country: { code: country, name: country === 'IN' ? 'India' : 'Testland', currency_code: country === 'IN' ? 'INR' : 'XTS', secondary_currency_code: null, visa_information_url: 'https://visa.example' },
    currencies: [
      { code: 'INR', minor_exponent: 2, symbol: '₹' }, { code: 'XTS', minor_exponent: 2, symbol: null }, { code: 'XXX', minor_exponent: 0, symbol: null },
    ],
    benchmarks, under_review: [], sources: SOURCES, seasonal: [], holidays: [], visa,
    freshness_targets: { visa: 30, entry_levy: 30, food: 90, activities: 90, ceiling: 90, local_transport: 180, accommodation: 180, insurance: 180, connectivity: 180, misc: 180 },
    style_defaults: {
      budget: { accommodation: 'budget_hotel', food: 'local_restaurants', local_transport: 'public_transport' },
      comfort: { accommodation: 'standard_hotel', food: 'mid_range', local_transport: 'public_transport' },
      luxury: { accommodation: 'premium_hotel', food: 'premium_dining', local_transport: 'taxi' },
    },
    ...rest,
  };
}

/** Rates dated today unless told otherwise. rate = units of the currency for 1 INR. */
export function makeRates(list: Partial<RateRow>[] = [{ quote: 'XTS', rate: 0.5 }, { quote: 'XXX', rate: 4 }]): RatesDoc {
  return {
    as_of: `${TODAY}T08:00:00+00:00`, data_version: 7,
    rates: list.map((r, i) => ({ id: 900 + i, quote: 'XTS', rate: 1, rate_date: TODAY, source: 'test_feed', ...r })),
  };
}

/** A request: one adult, 10 to 16 January 2027 (7 days, 6 nights), Budget, no passport chosen. */
export function makeRequest(p: Partial<EstimateRequest> = {}): EstimateRequest {
  return {
    destinationId: DEST_ID, startDate: '2027-01-10', endDate: '2027-01-16', adults: 1, children: 0,
    passportChoice: null, travelStyle: 'budget', ...p,
  };
}

/** Runs the engine and insists on a result (a failure is a broken test set-up). */
export function run(request: EstimateRequest, doc: EstimateInputsDoc, rates: RatesDoc | null = makeRates(), today = TODAY): EstimateResult {
  const r = estimateTrip(request, doc, rates, today);
  if (!r.ok) throw new Error(`estimateTrip failed: ${r.error}`);
  return r;
}

/** The three hotel levels and three food levels in rupees: a complete set for every style. */
export function fullSet(): BenchmarkRow[] {
  return [
    bench({ category: 'accommodation', subcategory: 'budget_hotel', unit_type: 'per_room_per_night', amount_typical_minor: 300000, occupancy: 2 }),
    bench({ category: 'accommodation', subcategory: 'standard_hotel', unit_type: 'per_room_per_night', amount_typical_minor: 600000, occupancy: 2 }),
    bench({ category: 'accommodation', subcategory: 'premium_hotel', unit_type: 'per_room_per_night', amount_typical_minor: 1200000, occupancy: 2 }),
    bench({ category: 'food', subcategory: 'local_restaurants', unit_type: 'per_person_per_day', amount_typical_minor: 50000 }),
    bench({ category: 'food', subcategory: 'mid_range', unit_type: 'per_person_per_day', amount_typical_minor: 100000 }),
    bench({ category: 'food', subcategory: 'premium_dining', unit_type: 'per_person_per_day', amount_typical_minor: 200000 }),
  ];
}
