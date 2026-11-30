import { describe, expect, it } from 'vitest';
import { CONFIDENCE_SENTENCE, freshnessPoints, independentSourcePoints, levelOf, scoreLine } from './confidence';
import { SOURCES, SRC_COMMUNITY, SRC_RESEARCH, SRC_TABLE, TODAY, bench, fullSet, makeDoc, makeRequest, run, visaRow } from './fixtures';
import type { BenchmarkRow, EstimateRequest } from './types';

const FLIGHT = { mode: 'flight', amountMinor: 1000000, per: 'person' } as const;
const req = (p: Partial<EstimateRequest> = {}) => makeRequest({ gettingThere: FLIGHT, ...p });
const conf = (rows: BenchmarkRow[], p: Partial<EstimateRequest> = {}) => run(req(p), makeDoc({ benchmarks: rows })).styles.budget.confidence;
const hotel = (p: Partial<BenchmarkRow> = {}) => bench({ category: 'accommodation', subcategory: 'budget_hotel', unit_type: 'per_room_per_night', amount_typical_minor: 300000, occupancy: 2, ...p });
const food = (p: Partial<BenchmarkRow> = {}) => bench({ category: 'food', subcategory: 'local_restaurants', unit_type: 'per_person_per_day', amount_typical_minor: 50000, ...p });
const of = (c: ReturnType<typeof conf>, key: string) => c.lines.find((l) => l.key === key)!;

describe('line score', () => {
  it('adds the five factors', () => {
    const c = conf([hotel(), food()]);
    expect(of(c, 'accommodation')).toEqual({
      key: 'accommodation', raw: 96, score: 96, cap: null, capReasons: [],
      parts: { sourceType: 30, verification: 25, freshness: 20, geoScope: 15, independentSources: 6 },
    });
    expect(c).toMatchObject({ level: 'high', score: 96, scoredLines: 2 });
  });
  it('source type, place match and independent sources', () => {
    const c = conf([hotel({ source_id: SRC_TABLE, geo_scope: 'city_or_region', observation_count: 3 }), food({ source_id: SRC_COMMUNITY, geo_scope: 'country', observation_count: 5 })]);
    expect(of(c, 'accommodation').parts).toMatchObject({ sourceType: 22, geoScope: 10, independentSources: 10 });
    expect(of(c, 'food').parts).toMatchObject({ sourceType: 10, geoScope: 5, independentSources: 10 });
    expect([0, 1, 2, 3, 9].map(independentSourcePoints)).toEqual([0, 3, 6, 10, 10]);
  });
  it('freshness against the category target: within 20, up to twice 10, older 0', () => {
    expect(freshnessPoints('2026-09-01', 90, TODAY)).toBe(20);     // exactly 90 days
    expect(freshnessPoints('2026-08-31', 90, TODAY)).toBe(10);
    expect(freshnessPoints('2026-06-03', 90, TODAY)).toBe(10);     // exactly 180 days
    expect(freshnessPoints('2026-06-02', 90, TODAY)).toBe(0);
    expect(freshnessPoints(null, 90, TODAY)).toBe(0);
    // Food is re-checked every 90 days, accommodation every 180: the same age scores differently.
    const old = { observed_on: '2026-08-01', last_verified_at: '2026-08-01T00:00:00+00:00' };   // 121 days
    const c = conf([hotel(old), food(old)]);
    expect(of(c, 'accommodation').parts.freshness).toBe(20);
    expect(of(c, 'food').parts.freshness).toBe(10);
  });
  it('uses observed_on for an unverified row and last_verified_at for a verified one', () => {
    const c = conf([
      hotel({ verification_status: 'verified', observed_on: '2025-01-01', last_verified_at: `${TODAY}T00:00:00+00:00` }),
      food({ verification_status: 'unverified', observed_on: '2025-01-01', last_verified_at: `${TODAY}T00:00:00+00:00` }),
    ]);
    expect(of(c, 'accommodation').parts.freshness).toBe(20);
    expect(of(c, 'food').parts.freshness).toBe(0);
  });
});

describe('caps', () => {
  it('unverified is never above Low; an estimate whose lines are all unverified is Low', () => {
    const c = conf(fullSet().map((b) => ({ ...b, verification_status: 'unverified' as const })));
    expect(of(c, 'accommodation')).toMatchObject({ raw: 79, score: 49, cap: 'low', capReasons: ['unverified'] });
    expect(c).toMatchObject({ level: 'low', score: 49 });
  });
  it('research or community data, a single non-official source, or a quantity assumption: never above Medium', () => {
    const c = conf([
      hotel({ source_id: SRC_RESEARCH, observation_count: 3 }),                       // 15+25+20+15+10 = 85
      food({ source_id: SRC_TABLE, observation_count: 1 }),                           // 22+25+20+15+3 = 85
      bench({ category: 'local_transport', subcategory: 'public_transport', unit_type: 'per_ride', amount_typical_minor: 4000 }),   // official, 96
    ]);
    expect(of(c, 'accommodation')).toMatchObject({ raw: 85, score: 74, cap: 'medium', capReasons: ['research_or_community_source'] });
    expect(of(c, 'food')).toMatchObject({ raw: 85, score: 74, cap: 'medium', capReasons: ['fewer_than_two_independent_sources'] });
    expect(of(c, 'local_transport')).toMatchObject({ raw: 96, score: 74, cap: 'medium', capReasons: ['depends_on_quantity_assumption'] });
    // Every line would be High on its points; the clamp comes BEFORE the average.
    expect(c).toMatchObject({ level: 'medium', score: 74 });
  });
  it('a single official source is not capped', () => {
    expect(of(conf([hotel({ observation_count: 1 }), food()]), 'accommodation')).toMatchObject({ raw: 93, score: 93, cap: null });
  });
  it('a capped line is clamped before the amount-weighted average', () => {
    // Stay: official, 96 points, 18,000 rupees. Food: research, 85 points clamped to 74, 3,500 rupees.
    const c = conf([hotel(), food({ source_id: SRC_RESEARCH, observation_count: 3 })]);
    expect(c.score).toBeCloseTo((96 * 1800000 + 74 * 350000) / 2150000, 10);
    expect(c.score).not.toBeCloseTo((96 * 1800000 + 85 * 350000) / 2150000, 3);
    expect(c.level).toBe('high');
  });
});

describe('estimate level', () => {
  it('bands', () => {
    expect([100, 75, 74.9, 50, 49.9, 25, 24.9, 0].map(levelOf)).toEqual(['high', 'high', 'medium', 'medium', 'low', 'low', 'insufficient', 'insufficient']);
  });
  it('"Insufficient data" when fewer than two lines are scored', () => {
    expect(conf([hotel()])).toMatchObject({ level: 'insufficient', score: null, scoredLines: 1 });
    expect(conf([])).toMatchObject({ level: 'insufficient', score: null, scoredLines: 0, linesWithFigure: 1, userLines: 1 });
  });
  it('a typed flight never lowers the level: user lines are not scored', () => {
    const cheap = conf(fullSet(), { gettingThere: { ...FLIGHT, amountMinor: 100 } });
    const dear = conf(fullSet(), { gettingThere: { ...FLIGHT, amountMinor: 900000000 }, shoppingMinor: 5000000 });
    expect(dear.level).toBe(cheap.level);
    expect(dear.score).toBe(cheap.score);
    expect(dear.lines.map((l) => l.key)).toEqual(['accommodation', 'food']);
    expect(dear).toMatchObject({ linesWithFigure: 4, userLines: 2, scoredLines: 2, ownFiguresText: '2 of 4 lines are your own figures' });
  });
  it('an edited line and the visa line are not scored', () => {
    const r = run(req({ passportChoice: 'IN', overrides: { budget: { food: { unitMinor: 70000 } } } }), makeDoc({ benchmarks: fullSet(), visa: [visaRow()] }));
    const c = r.styles.budget.confidence;
    expect(c.lines.map((l) => l.key)).toEqual(['accommodation']);
    expect(c).toMatchObject({ level: 'insufficient', linesWithFigure: 4, userLines: 2, scoredLines: 1 });
    expect(r.styles.comfort.confidence.lines.map((l) => l.key)).toEqual(['accommodation', 'food']);
    const visa = r.styles.budget.lines.find((l) => l.key === 'visa')!;
    expect(scoreLine(visa, { sources: SOURCES, freshnessTargets: {}, today: TODAY })).toBeNull();
  });
  it('exports the fixed sentence', () => {
    expect(CONFIDENCE_SENTENCE).toBe('This rates how well each figure is sourced and how recently it was checked. It is not a prediction of what you will pay.');
  });
});
