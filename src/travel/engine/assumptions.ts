// The ONE home of quantity assumptions (plan 5.2 and section 19).
//
// Some formulas need a quantity that no source supplies. These are SplitPro
// assumptions, not sourced data. Each is shown by value on the estimate and
// can be changed by the user. Nothing else in the engine may hard-code one.

import type { AssumptionKey, AssumptionOverrides } from './types';

export interface Assumption {
  key: AssumptionKey;
  /** 'all' = every traveller. */
  value: number | 'all';
  label: string;
  min: number; max: number;
}

export const ASSUMPTIONS: Readonly<Record<AssumptionKey, Assumption>> = {
  rides_per_person_per_day: {
    key: 'rides_per_person_per_day', value: 2, min: 1, max: 20,
    label: 'Public transport rides per person per day',
  },
  airport_journeys_per_person: {
    key: 'airport_journeys_per_person', value: 2, min: 1, max: 10,
    label: 'Airport journeys per person (arrival and departure)',
  },
  participants_per_activity: {
    key: 'participants_per_activity', value: 'all', min: 1, max: 500,
    label: 'Travellers taking part in each activity',
  },
  people_per_vehicle: {
    key: 'people_per_vehicle', value: 4, min: 1, max: 20,
    label: 'People per vehicle (taxi, ride-hailing or rental)',
  },
  room_occupancy: {
    key: 'room_occupancy', value: 2, min: 1, max: 20,
    label: 'People per shared room',
  },
};

export const ASSUMPTION_KEYS = Object.keys(ASSUMPTIONS) as AssumptionKey[];

export type AppliedAssumptions = Record<AssumptionKey, { value: number | 'all'; label: string; overridden: boolean }>;

/**
 * The assumptions with the user's changes applied. A change must be a whole
 * number inside the assumption's range; anything else (empty, zero, a
 * fraction, text) leaves the default in place.
 */
export function applyAssumptionOverrides(overrides?: AssumptionOverrides | null): AppliedAssumptions {
  const out = {} as AppliedAssumptions;
  for (const key of ASSUMPTION_KEYS) {
    const a = ASSUMPTIONS[key];
    const o = overrides?.[key];
    const usable = typeof o === 'number' && Number.isInteger(o) && o >= a.min && o <= a.max;
    out[key] = { value: usable ? o : a.value, label: a.label, overridden: usable && o !== a.value };
  }
  return out;
}
