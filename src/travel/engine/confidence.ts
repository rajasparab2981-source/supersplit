// Confidence (plan section 6 as amended by section 19).
//
// It rates how well each figure is sourced and how recently it was checked.
// It is NOT a prediction of what the user will pay.
//
// Each benchmark line gets up to 100 points. A cap then clamps the line to
// the top of its band BEFORE the amount-weighted average is taken, so an
// estimate can never rank above the best cap among its lines.
// The user's own figures and the visa line are not scored, so typing a real
// flight price never lowers the level. Official maximums are never scored
// (they are not lines at all).

import { dateOnly, daysBetween } from './dates';
import type { ConfidenceLevel, EstimateCategory, EstimateLine, LineConfidence, SourceRow, SourceType, StyleConfidence } from './types';
import { CONFIDENCE_SENTENCE, ownFiguresText } from './wording';

export { CONFIDENCE_SENTENCE };

export const SOURCE_TYPE_POINTS: Readonly<Record<SourceType, number>> = {
  official: 30, open_statistics: 22, allowance_table: 22, api: 22, operator_research: 15, community: 10,
};
export const LOW_CAP = 49;
export const MEDIUM_CAP = 74;

/** Section 19 re-check targets in days, used when the document does not carry one. */
export const DEFAULT_FRESHNESS_TARGETS: Readonly<Record<string, number>> = {
  exchange_rates: 3, visa: 30, entry_levy: 30, food: 90, activities: 90, ceiling: 90,
  local_transport: 180, accommodation: 180, insurance: 180, connectivity: 180, misc: 180,
  source_licence: 183, climate: 365, holidays: 365,
};

export function freshnessTarget(category: EstimateCategory | string, targets: Record<string, number> | null | undefined): number {
  const t = targets?.[category];
  return typeof t === 'number' && t > 0 ? t : DEFAULT_FRESHNESS_TARGETS[category] ?? 180;
}

/** Within the target 20, up to twice the target 10, older (or no date) 0. */
export function freshnessPoints(checkedOn: string | null, targetDays: number, today: string): number {
  const age = daysBetween(dateOnly(checkedOn), today);
  if (age == null) return 0;
  if (age <= targetDays) return 20;
  return age <= targetDays * 2 ? 10 : 0;
}

export const independentSourcePoints = (count: number | null): number =>
  count == null || count < 1 ? 0 : count === 1 ? 3 : count === 2 ? 6 : 10;

/** Scored: a benchmark figure that is in the total, not edited, and not the visa line. */
export const isScoredLine = (line: EstimateLine): boolean =>
  line.status === 'benchmark' && !line.overridden && line.category !== 'visa' && line.totalMinor != null;

export interface ConfidenceContext { sources: SourceRow[]; freshnessTargets: Record<string, number> | null | undefined; today: string }

/** One line's points and caps, or null when the line is not scored. */
export function scoreLine(line: EstimateLine, ctx: ConfidenceContext): LineConfidence | null {
  if (!isScoredLine(line)) return null;
  const sourceType = ctx.sources.find((s) => s.id === line.sourceId)?.source_type ?? null;
  const verified = line.verificationStatus === 'verified';

  // Freshness: the date the page was read for an unverified row, the last
  // verification for a verified one.
  const checkedOn = verified ? (line.lastVerifiedAt ?? line.observedOn) : line.observedOn;
  const parts = {
    sourceType: sourceType ? SOURCE_TYPE_POINTS[sourceType] ?? 0 : 0,
    verification: verified ? 25 : 8,
    freshness: freshnessPoints(checkedOn, freshnessTarget(line.category, ctx.freshnessTargets), ctx.today),
    geoScope: line.geoScope === 'exact' ? 15 : line.geoScope === 'city_or_region' ? 10 : line.geoScope === 'country' ? 5 : 0,
    independentSources: independentSourcePoints(line.observationCount),
  };
  const raw = parts.sourceType + parts.verification + parts.freshness + parts.geoScope + parts.independentSources;

  const capReasons: string[] = [];
  let cap: 'low' | 'medium' | null = null;
  const medium = (why: string) => { capReasons.push(why); if (cap == null) cap = 'medium'; };
  if (!verified) { capReasons.push('unverified'); cap = 'low'; }
  if (sourceType === 'operator_research' || sourceType === 'community') medium('research_or_community_source');
  if (sourceType !== 'official' && (line.observationCount ?? 0) < 2) medium('fewer_than_two_independent_sources');
  if (line.assumptionKeys.length > 0) medium('depends_on_quantity_assumption');

  const limit = cap === 'low' ? LOW_CAP : cap === 'medium' ? MEDIUM_CAP : 100;
  return { key: line.key, raw, score: Math.min(raw, limit), cap, capReasons, parts };
}

export function levelOf(score: number): ConfidenceLevel {
  return score >= 75 ? 'high' : score >= 50 ? 'medium' : score >= 25 ? 'low' : 'insufficient';
}

/** One style's level: the amount-weighted average of its scored lines. */
export function styleConfidence(lines: EstimateLine[], ctx: ConfidenceContext): StyleConfidence {
  const withFigure = lines.filter((l) => l.totalMinor != null);
  const userLines = withFigure.filter((l) => l.status === 'user').length;
  const scored: { c: LineConfidence; weight: number }[] = [];
  for (const l of lines) {
    const c = scoreLine(l, ctx);
    if (c) scored.push({ c, weight: l.totalMinor ?? 0 });
  }
  const base = {
    lines: scored.map((s) => s.c), linesWithFigure: withFigure.length, userLines, scoredLines: scored.length,
    ownFiguresText: ownFiguresText(userLines, withFigure.length),
  };
  // Section 19: "Insufficient data" when fewer than two lines are scored.
  if (scored.length < 2) return { level: 'insufficient', score: null, ...base };

  const weightSum = scored.reduce((t, s) => t + s.weight, 0);
  const score = weightSum > 0
    ? scored.reduce((t, s) => t + s.c.score * s.weight, 0) / weightSum
    : scored.reduce((t, s) => t + s.c.score, 0) / scored.length;   // every scored line is free: plain average
  return { level: levelOf(score), score, ...base };
}
