// Saved estimates and drafts: what is stored about a calculation, and what is
// said when it is opened again.
//
// An estimate is never shown from storage. Reopening always recalculates with
// today's document and rates; the small snapshot kept here exists only to say
// which lines changed since last time.

import type { SaveEstimateRequest } from '../data';
import type { EstimateResult, LevelChoices, LineStatus, TravelStyle } from '../engine/types';
import { formToSaved, type EstimateForm } from './form';

const STATUSES: readonly LineStatus[] = ['benchmark', 'user', 'missing', 'rate_unavailable', 'under_review'];
const STYLES: readonly TravelStyle[] = ['budget', 'comfort', 'luxury'];
/** More lines than this are not kept in a snapshot (the stored result must stay small). */
export const SNAPSHOT_MAX_LINES = 120;

export interface SnapshotLine {
  key: string; label: string; status: LineStatus;
  /** Line total in INR paise, or null when the line had no figure. */
  total: number | null;
}
export interface EstimateSnapshot {
  v: 1;
  data_version: number;
  style: TravelStyle;
  /** The chosen style's total (a subtotal when `partial`). */
  total: number;
  partial: boolean;
  lines: SnapshotLine[];
}

/** What is remembered about a calculation: the chosen style's lines and total. */
export function snapshotOf(result: EstimateResult, style: TravelStyle = result.chosenStyle): EstimateSnapshot {
  const est = result.styles[style];
  return {
    v: 1, data_version: result.dataVersion, style, total: est.totalMinor, partial: est.partial,
    lines: est.lines.slice(0, SNAPSHOT_MAX_LINES).map((l) => ({ key: l.key, label: l.label.slice(0, 120), status: l.status, total: l.totalMinor })),
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const wholeOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);

/** A stored snapshot, checked field by field. Null for anything that is not one. */
export function readSnapshot(raw: unknown): EstimateSnapshot | null {
  if (!isObject(raw) || raw.v !== 1 || !Array.isArray(raw.lines)) return null;
  const style = STYLES.find((s) => s === raw.style);
  const version = wholeOrNull(raw.data_version), total = wholeOrNull(raw.total);
  if (!style || version == null || total == null) return null;
  const lines: SnapshotLine[] = [];
  for (const l of raw.lines.slice(0, SNAPSHOT_MAX_LINES)) {
    if (!isObject(l) || typeof l.key !== 'string' || typeof l.label !== 'string') continue;
    const status = STATUSES.find((s) => s === l.status);
    if (!status) continue;
    lines.push({ key: l.key, label: l.label, status, total: l.total == null ? null : wholeOrNull(l.total) });
  }
  return { v: 1, data_version: version, style, total, partial: raw.partial === true, lines };
}

export type LineChangeKind =
  /** Both had a figure and it differs. */
  | 'changed'
  /** Had a published figure; now has none (retired, under review, expired, or no usable rate). */
  | 'no_benchmark'
  /** Had no figure; now has one. */
  | 'now_priced'
  | 'removed' | 'added';
export interface LineChange { key: string; label: string; kind: LineChangeKind; before: number | null; after: number | null }
export interface Comparison {
  /** The cost data itself was updated (not just the exchange rates). */
  versionChanged: boolean;
  changes: LineChange[];
  totalBefore: number; totalAfter: number;
}

/**
 * What changed between a stored snapshot and today's calculation, for the
 * snapshot's own style. Null when the styles differ and nothing can be compared.
 */
export function compareWithSnapshot(snapshot: EstimateSnapshot | null, result: EstimateResult): Comparison | null {
  if (!snapshot) return null;
  const est = result.styles[snapshot.style];
  const before = new Map(snapshot.lines.map((l) => [l.key, l]));
  const changes: LineChange[] = [];
  for (const l of est.lines) {
    const old = before.get(l.key);
    before.delete(l.key);
    if (!old) { changes.push({ key: l.key, label: l.label, kind: 'added', before: null, after: l.totalMinor }); continue; }
    if (old.total === l.totalMinor) continue;
    const kind: LineChangeKind = l.totalMinor == null ? 'no_benchmark' : old.total == null ? 'now_priced' : 'changed';
    changes.push({ key: l.key, label: l.label, kind, before: old.total, after: l.totalMinor });
  }
  for (const old of before.values()) changes.push({ key: old.key, label: old.label, kind: 'removed', before: old.total, after: null });
  return { versionChanged: snapshot.data_version !== result.dataVersion, changes, totalBefore: snapshot.total, totalAfter: est.totalMinor };
}

/** A name for an estimate nobody has named: "Testville, 7 days". */
export const defaultEstimateName = (result: EstimateResult): string =>
  `${result.destinationName}, ${result.trip.days} day${result.trip.days === 1 ? '' : 's'}`.slice(0, 80);

/** Exactly what save_travel_estimate takes. A partial estimate saves no total: a subtotal is never stored as one. */
export function buildSaveRequest(p: { id: string; name: string; form: EstimateForm; result: EstimateResult }): SaveEstimateRequest {
  const style = p.result.chosenStyle;
  const est = p.result.styles[style];
  const levels: LevelChoices = est.levels;
  const request: SaveEstimateRequest = {
    id: p.id, destination_id: p.result.destinationId,
    name: p.name.replace(/\s+/g, ' ').trim().slice(0, 80) || defaultEstimateName(p.result),
    inputs: formToSaved(p.form, levels), result: { ...snapshotOf(p.result, style) },
    chosen_style: style,
  };
  if (Number.isInteger(p.result.dataVersion) && p.result.dataVersion >= 1) request.data_version = p.result.dataVersion;
  if (!est.partial) request.total_inr_minor = est.totalMinor;
  return request;
}
