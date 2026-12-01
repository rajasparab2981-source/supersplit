// Travel cost data: the browser's doors into the database.
//
// Thin, typed wrappers over the database functions. Nothing here decides who
// may do what: every admin function checks the caller in the database, and
// refuses anyone who is not an app administrator. Errors are thrown as an
// Error with `.code` (the database's five-character code), like src/db/db.ts.
//
// Writes wait at most 10 seconds and are never retried automatically, so a
// change can never be applied twice by this file. Reads used by the estimator
// retry once after a timeout.

import { supabase } from '../db/db';
import type { EstimateInputsDoc, RatesDoc } from './engine/types';
import { clearAllDrafts } from './estimate/draft';

export type CodedError = Error & { code?: string };

export const TIMEOUT_CODE = 'TIMEOUT';
const TIMEOUT_MS = 10_000;

function coded(message: string, code?: string): CodedError {
  const e = new Error(message) as CodedError;
  e.code = code;
  return e;
}

/** One call to a database function, with a time limit. Never retries. */
async function call<T>(fn: string, args: Record<string, unknown> = {}, timeoutMs = TIMEOUT_MS): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const { data, error } = await supabase.rpc(fn, args).abortSignal(ctl.signal);
    if (ctl.signal.aborted) throw coded('This took too long and was stopped.', TIMEOUT_CODE);
    if (error) throw coded(error.message, error.code);
    return data as T;
  } catch (e) {
    if (ctl.signal.aborted) throw coded('This took too long and was stopped.', TIMEOUT_CODE);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** A read that may be asked again once when the first try timed out. */
async function readWithRetry<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  try {
    return await call<T>(fn, args);
  } catch (e) {
    if ((e as CodedError)?.code !== TIMEOUT_CODE) throw e;
    return call<T>(fn, args);
  }
}

// ---------- Session caches, cleared when the signed-in person changes ----------
let adminCheck: Promise<boolean> | null = null;
const destinationDocs = new Map<string, { version: number; doc: EstimateInputsDoc }>();
let knownVersion: number | null = null;
let watching = false;
let watchedUser: string | null | undefined;

export function clearTravelCaches(): void {
  adminCheck = null;
  destinationDocs.clear();
  knownVersion = null;
}

/** Starts listening for sign-in changes the first time it is needed (never at import time). */
function watchAuth(): void {
  if (watching) return;
  watching = true;
  try {
    supabase.auth.onAuthStateChange((event, session) => {
      const user = session?.user?.id ?? null;
      if (event === 'SIGNED_OUT' || (watchedUser !== undefined && user !== watchedUser)) clearTravelCaches();
      if (event === 'SIGNED_OUT') clearAllDrafts();   // also covers a session that ended without the Sign out button
      watchedUser = user;
    });
  } catch {
    watching = false;   // no client (tests): nothing to listen to
  }
}

/**
 * Whether to SHOW the admin area. Not a security check: the database decides.
 * Resolves false on any error, so the app works before the travel migrations
 * exist. A failed check is not remembered, so it is asked again next time.
 */
export function isAppAdmin(): Promise<boolean> {
  watchAuth();
  if (!adminCheck) {
    const mine: Promise<boolean> = call<boolean>('am_i_app_admin')
      .then((v) => v === true)
      .catch(() => { if (adminCheck === mine) adminCheck = null; return false; });
    adminCheck = mine;
  }
  return adminCheck;
}

// ---------- What the estimator reads (phase 5) ----------
export interface DestinationListRow {
  id: string; slug: string; name: string; kind: string; city: string | null; region: string | null;
  country_code: string; country_name: string; currency_code: string; gateway_airport_iata: string | null;
  tags: string[]; popular_months: number[]; coverage: Record<string, string>;
}

export const travelDestinationsList = (): Promise<DestinationListRow[]> =>
  readWithRetry<DestinationListRow[]>('travel_destinations_list');

/** Latest accepted rates. Never cached; also tells this file when a cached destination is out of date. */
export async function travelRatesLatest(): Promise<RatesDoc> {
  watchAuth();
  const doc = await readWithRetry<RatesDoc>('travel_rates_latest');
  if (typeof doc?.data_version === 'number') knownVersion = doc.data_version;
  return doc;
}

/**
 * Everything the estimator needs for one destination. Kept for the session,
 * and read again when travelRatesLatest() has reported a different data version.
 */
export async function travelEstimateInputs(destinationId: string, opts: { force?: boolean } = {}): Promise<EstimateInputsDoc> {
  watchAuth();
  const hit = destinationDocs.get(destinationId);
  if (hit && !opts.force && (knownVersion == null || hit.version === knownVersion)) return hit.doc;
  const doc = await readWithRetry<EstimateInputsDoc>('travel_estimate_inputs', { p_destination: destinationId });
  destinationDocs.set(destinationId, { version: Number(doc.data_version), doc });
  return doc;
}

// ---------- Saved estimates and the hand-off to a trip (phase 5) ----------
// A user can read their own saved estimates straight from the table (the
// database lets each person see only their own rows). Every change goes
// through a function. Nothing here touches expenses.

/** What the list screen shows; `inputs` and `result` are read only when one is opened. */
export interface SavedEstimateRow {
  id: string; name: string | null; destination_id: string | null; chosen_style: string | null;
  total_inr_minor: number | null; data_version: number | null; trip_id: string | null; created_at: string; updated_at: string;
}
export interface SavedEstimate extends SavedEstimateRow { inputs: unknown; result: unknown }
export interface SaveEstimateRequest {
  id: string; destination_id: string; name: string; inputs: Record<string, unknown>; result: Record<string, unknown>;
  chosen_style: string; total_inr_minor?: number | null; data_version?: number | null;
}
export interface HandoffResult { trip_id: string; group_id: string; budget_minor: number | null; lines: number }

const ESTIMATE_COLUMNS = 'id, name, destination_id, chosen_style, total_inr_minor, data_version, trip_id, created_at, updated_at';

/** One read of the caller's own saved estimates, with the same time limit and error shape as `call`. */
async function readEstimates<T>(columns: string, id?: string): Promise<T[]> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    let query = supabase.from('travel_estimates').select(columns);
    if (id) query = query.eq('id', id);
    const { data, error } = await query.order('updated_at', { ascending: false }).limit(30).abortSignal(ctl.signal);
    if (ctl.signal.aborted) throw coded('This took too long and was stopped.', TIMEOUT_CODE);
    if (error) throw coded(error.message, error.code);
    return (data ?? []) as T[];
  } catch (e) {
    if (ctl.signal.aborted) throw coded('This took too long and was stopped.', TIMEOUT_CODE);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** The caller's saved estimates, newest first (at most 30 exist). */
export const travelEstimatesList = (): Promise<SavedEstimateRow[]> => readEstimates<SavedEstimateRow>(ESTIMATE_COLUMNS);

/** One saved estimate with its inputs and its stored result, or null when it is gone. */
export const travelEstimateGet = async (id: string): Promise<SavedEstimate | null> =>
  (await readEstimates<SavedEstimate>(`${ESTIMATE_COLUMNS}, inputs, result`, id))[0] ?? null;

/** Saves (or saves again, by id) one estimate. Premium: the database refuses otherwise (code P0003). */
export const saveTravelEstimate = (p: SaveEstimateRequest): Promise<string> => call<string>('save_travel_estimate', { p });
export const deleteTravelEstimate = (id: string): Promise<void> => call<void>('delete_travel_estimate', { p_id: id });

/**
 * Turns a saved estimate into a trip with planned lines, in one all-or-nothing
 * call. Safe to send again with the same trip id: the database returns the
 * trip it already made. Never retried here.
 */
export const createTripFromEstimate = (p: object): Promise<HandoffResult> =>
  call<HandoffResult>('create_trip_from_estimate', { p });

// ---------- Admin: lists ----------
export type AdminListKind =
  | 'destinations' | 'cities' | 'countries' | 'currencies' | 'sources' | 'benchmarks' | 'benchmark_history'
  | 'observations' | 'visa' | 'seasonal' | 'holidays' | 'rates' | 'refresh_logs' | 'contributions';

export interface AdminFilter {
  destination_id?: string; status?: string; category?: string; source_id?: string; benchmark_id?: string; search?: string;
}
export interface Paged<T> { rows: T[]; total: number; page: number; page_size: number }

export interface AdminDestination {
  id: string; slug: string; name: string; kind: string; description: string | null; gateway_airport_iata: string | null;
  popular_months: number[]; tags: string[]; active: boolean; city_id: string; city_name: string; region: string | null;
  city_geonames_id: number | null; latitude: number | null; longitude: number | null; timezone: string | null;
  country_code: string; country_name: string; currency_code: string; created_at: string; updated_at: string;
}
export interface AdminCountry {
  code: string; name: string; currency_code: string; secondary_currency_code: string | null; continent: string | null;
  visa_information_url: string | null; visa_link_policy: string;
}
export interface AdminSource {
  id: string; slug: string; name: string; source_type: string; url: string | null; licence: string | null;
  commercial_use_allowed: boolean; reuse_basis: string; attribution_text: string | null; link_policy: string;
  reliability: number; licence_checked_at: string | null; notes: string | null; created_at: string; updated_at: string;
}
export interface AdminBenchmark {
  id: string; destination_id: string; destination_slug: string; destination_name: string;
  category: string; subcategory: string; label: string | null; travel_style: string; unit_type: string;
  amount_low: string | null; amount_typical: string | null; amount_high: string | null; currency_code: string;
  occupancy: number | null; applies_to: string; season_from: string | null; season_to: string | null;
  geo_scope: string; basis: string; source_id: string; source_slug: string; source_name: string; source_type: string;
  source_url: string | null; observed_on: string; source_edition: string | null; source_effective_date: string | null;
  verified_page_url: string | null; verification_status: string; last_verified_at: string | null;
  valid_until: string | null; observation_count: number; override_reason: string | null; internal_notes: string | null;
  review_flags: string[] | null; retired_at: string | null; created_at: string; updated_at: string;
}
export interface AdminObservation {
  id: number; destination_id: string; destination_slug: string; destination_name: string;
  category: string; subcategory: string; label: string | null; travel_style: string; unit_type: string; basis: string;
  applies_to: string; occupancy: number | null; amount: string | null; amount_low: string | null; amount_high: string | null;
  original_currency: string; source_id: string; source_slug: string; source_name: string; source_type: string;
  source_url: string | null; observed_on: string; source_edition: string | null; source_effective_date: string | null;
  season_from: string | null; season_to: string | null; status: string; flags: string[] | null;
  benchmark_id: string | null; notes: string | null; reviewed_at: string | null; created_at: string;
}
export interface AdminVisa {
  id: string; destination_country: string; destination_country_name: string; passport_country: string;
  entry_mode: string; visa_type: string | null; fee: string | null; processing_fee: string | null;
  other_mandatory_fee: string | null; other_mandatory_fee_label: string | null; fee_currency: string | null;
  has_unquantified_extra: boolean; unquantified_extra_label: string | null; stay_days: number | null;
  entries: string | null; validity_note: string | null; conditional: boolean; conditions_note: string | null;
  is_default: boolean; free_form_note: string | null; valid_from: string | null; valid_until: string | null;
  source_id: string; source_slug: string; source_name: string; official_source_url: string | null;
  source_owner: string | null; link_policy: string | null; verification_status: string;
  last_verified_at: string | null; internal_notes: string | null; created_at: string; updated_at: string;
}
export interface AdminRate {
  id: number; base: string; quote: string; rate: number | string; rate_date: string; source: string;
  status: string; status_note: string | null; retrieved_at: string;
}
export interface AdminRefreshLog {
  id: number; source_id: string | null; job: string; started_at: string; completed_at: string | null;
  records_processed: number; records_updated: number; records_rejected: number; status: string;
  error_message: string | null;
}
export interface AdminHistory {
  id: number; benchmark_id: string; action: string; old_row: Record<string, unknown> | null;
  new_row: Record<string, unknown>; import_batch: string | null; at: string;
}

export interface AdminListRows {
  destinations: AdminDestination; countries: AdminCountry; sources: AdminSource; benchmarks: AdminBenchmark;
  observations: AdminObservation; visa: AdminVisa; rates: AdminRate; refresh_logs: AdminRefreshLog;
  benchmark_history: AdminHistory;
  cities: Record<string, unknown>; currencies: Record<string, unknown>; seasonal: Record<string, unknown>;
  holidays: Record<string, unknown>; contributions: Record<string, unknown>;
}

/** One page (100 at a time) of any part of the cost data. */
export function adminList<K extends AdminListKind>(kind: K, filter: AdminFilter = {}, page = 1): Promise<Paged<AdminListRows[K]>> {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(filter)) if (typeof v === 'string' && v.trim() !== '') clean[k] = v;
  return call<Paged<AdminListRows[K]>>('admin_list', { p_kind: kind, p_filter: clean, p_page: page });
}

/** Every page of a short list (for pickers). Stops after maxPages pages. */
export async function adminListAll<K extends AdminListKind>(kind: K, filter: AdminFilter = {}, maxPages = 5): Promise<AdminListRows[K][]> {
  const out: AdminListRows[K][] = [];
  for (let page = 1; page <= maxPages; page++) {
    const res = await adminList(kind, filter, page);
    out.push(...res.rows);
    if (out.length >= res.total || res.rows.length === 0) break;
  }
  return out;
}

// ---------- Admin: overview ----------
export type CoverageState = 'verified' | 'unverified' | 'partial' | 'manual_only';
export interface CoverageRow {
  destination_id: string; slug: string; name: string; country_code: string; international: boolean;
  coverage: Record<string, CoverageState>;
}
export interface StaleBenchmark {
  id: string; destination_id: string; destination_slug: string; destination_name: string; category: string;
  subcategory: string; label: string | null; basis: string; verification_status: string; last_checked_at: string;
  recheck_days: number; days_overdue: number;
}
export interface StaleVisa {
  id: string; destination_country: string; passport_country: string; entry_mode: string; visa_type: string | null;
  verification_status: string; last_checked_at: string; recheck_days: number; days_overdue: number;
  valid_until: string | null; days_until_end: number | null; reasons: string[];
}
export interface StaleSource { id: string; slug: string; name: string; licence_checked_at: string; recheck_days: number; days_overdue: number }
export interface StaleDoc { benchmarks: StaleBenchmark[]; visa: StaleVisa[]; sources: StaleSource[] }

export const adminCoverage = (): Promise<CoverageRow[]> => call<CoverageRow[]>('admin_coverage');
export const adminStale = (): Promise<StaleDoc> => call<StaleDoc>('admin_stale');

// ---------- Admin: figures ----------
/** Values keyed by the data files' header names; amounts are ordinary decimals as text. */
export type FileRow = Record<string, string>;
export interface SaveFigureResult {
  id: string; action: 'inserted' | 'replaced' | 'unchanged'; status: 'unverified' | 'needs_review' | string;
  flags: string[]; retired: number; observation_count?: number; readings?: number;
}

export const adminSaveBenchmark = (p: FileRow): Promise<SaveFigureResult> => call<SaveFigureResult>('admin_save_benchmark', { p });
export const adminVerifyBenchmark = (id: string, pageChecked: string | null, reason: string | null): Promise<void> =>
  call<void>('admin_verify_benchmark', { p_id: id, p_page_checked: pageChecked || null, p_override_reason: reason || null });
export const adminRetireBenchmark = (id: string, reason: string): Promise<void> =>
  call<void>('admin_retire_benchmark', { p_id: id, p_reason: reason });

// ---------- Admin: readings ----------
export const adminAddObservation = (p: FileRow): Promise<number> => call<number>('admin_add_observation', { p });
export const adminReviewObservation = (id: number, decision: 'approved' | 'rejected', note: string | null): Promise<void> =>
  call<void>('admin_review_observation', { p_id: id, p_decision: decision, p_note: note || null });
export interface PublishRequest {
  observation_ids: number[]; override_reason?: string; source_slug?: string; source_url?: string; label?: string;
  geo_scope?: string; valid_until?: string; internal_notes?: string; source_edition?: string; source_effective_date?: string;
}
export const adminPublishBenchmark = (p: PublishRequest): Promise<SaveFigureResult> =>
  call<SaveFigureResult>('admin_publish_benchmark', { p });

// ---------- Admin: visa, seasons, places, sources ----------
export const adminSaveVisaInfo = (p: FileRow): Promise<string> => call<string>('admin_save_visa_info', { p });
export const adminVerifyVisaInfo = (id: string): Promise<void> => call<void>('admin_verify_visa_info', { p_id: id });
export const adminSaveSeasonal = (p: FileRow): Promise<void> => call<void>('admin_save_seasonal', { p });

export interface NewCity {
  country_code: string; name: string; region?: string; latitude?: string; longitude?: string; timezone?: string;
}
export interface DestinationInput {
  slug: string; name: string; kind?: string; description?: string; gateway_airport_iata?: string;
  popular_months?: number[]; tags?: string[]; active?: boolean; city_id?: string; city?: NewCity;
}
export const adminSaveDestination = (p: DestinationInput): Promise<string> => call<string>('admin_save_destination', { p });
export const adminSaveSource = (p: FileRow): Promise<string> => call<string>('admin_save_source', { p });

// ---------- Admin: exchange rates ----------
export interface RefreshResult {
  ok: boolean; skipped?: boolean; error?: string; accepted?: number; quarantined?: number; ignored?: number;
  rejected?: number; skipped_existing?: number;
}
export const adminRefreshRates = (): Promise<RefreshResult> => call<RefreshResult>('admin_refresh_rates');
export const adminReleaseRate = (id: number, note: string): Promise<void> => call<void>('admin_release_rate', { p_id: id, p_note: note });
export const adminVoidRate = (id: number, note: string): Promise<void> => call<void>('admin_void_rate', { p_id: id, p_note: note });

// ---------- Admin: whole files ----------
export interface ImportReport {
  ok: boolean; kind: string; processed: number; inserted: number; updated: number; unchanged: number;
  retired: number; flagged: number; errors: { row: number; message: string }[]; batch?: string | null;
}
export interface ExportDoc { kind: string; columns: string[]; rows: FileRow[] }

export const adminImportRows = (kind: string, rows: FileRow[]): Promise<ImportReport> =>
  call<ImportReport>('admin_import_rows', { p_kind: kind, p_rows: rows });
export const adminExport = (kind: string): Promise<ExportDoc> => call<ExportDoc>('admin_export', { p_kind: kind });

// ---------- Admin: contributions (switched off at launch; no screen yet) ----------
export const adminReviewContribution = (id: string, decision: 'approved' | 'rejected'): Promise<void> =>
  call<void>('admin_review_contribution', { p_id: id, p_decision: decision });
