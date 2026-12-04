// Small shared pieces for building estimate lines.

import { estimate } from '../../lib/tripPlan';
import type { EstimateCategory, EstimateLine, SectionId } from './types';

/**
 * Which Planner section a category is saved under (plan 4.5: no new section;
 * visa, entry levy, insurance and SIM go to Essentials; getting there and
 * local transport to Transport).
 */
export const SECTION_OF: Readonly<Record<EstimateCategory, SectionId>> = {
  getting_there: 'transport', local_transport: 'transport',
  accommodation: 'stay', food: 'food', activities: 'activities', shopping: 'shopping',
  visa: 'essentials', entry_levy: 'essentials', insurance: 'essentials', connectivity: 'essentials',
  misc: 'misc',
};

/** Display and reference order of categories. */
export const CATEGORY_ORDER: readonly EstimateCategory[] = [
  'getting_there', 'accommodation', 'food', 'local_transport', 'activities',
  'visa', 'entry_levy', 'insurance', 'connectivity', 'shopping', 'misc',
];

/** A line with no figure and nothing attached; callers fill in what they know. */
export function newLine(p: Pick<EstimateLine, 'key' | 'category' | 'label'> & Partial<EstimateLine>): EstimateLine {
  return {
    section: SECTION_OF[p.category], status: 'missing', unitType: null, unitPriceMinor: null,
    quantity: 1, people: 1, days: 1, totalMinor: null,
    original: null, rate: null, rateDate: null, rateId: null, rateStale: false,
    benchmarkId: null, visaId: null, overridden: false, basis: null, fromPrice: false, atLeast: false,
    sourceId: null, verificationStatus: null, observedOn: null, lastVerifiedAt: null, observationCount: null,
    geoScope: null, geoScopeLabel: null, lowTotalMinor: null, highTotalMinor: null,
    appliesTo: 'all', assumptionKeys: [], level: null, note: null,
    ...p,
  };
}

/**
 * Plan 5.5 step 2: line total = unit x quantity x people x days, with the
 * Planner's own estimate() so the Planner recomputes exactly the same number.
 */
export const lineTotal = (unitMinor: number, line: Pick<EstimateLine, 'quantity' | 'people' | 'days'>): number =>
  estimate(unitMinor, line.quantity, line.people, line.days);

/** "local_restaurants" -> "Local restaurants". */
export const humanise = (code: string): string => {
  const t = code.replace(/_/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};
