// The unfinished estimate, kept on this device only.
//
// One draft per signed-in user, under a key that carries the user's id, so a
// second person on the same device never sees it. It is removed on sign-out
// and thrown away after 7 days. Storage and the clock are passed in, so this
// file can be tested without a browser. It imports nothing from the app.

export const DRAFT_PREFIX = 'splitpro_travel_draft_v1:';
export const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** A draft larger than this is not written (it would only be a damaged one). */
export const DRAFT_MAX_CHARS = 200_000;

export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface EstimateDraft {
  v: 1;
  /** Milliseconds since 1970, from the clock passed to saveDraft. */
  savedAt: number;
  /** 1 to 5. */
  step: number;
  /** The form as saved inputs (see form.ts: formToSaved / formFromSaved). */
  inputs: Record<string, unknown>;
  dateMode: 'dates' | 'month';
  /** Set once the estimate has been saved to the account, so saving again updates it. */
  estimateId: string | null;
  /** The trip id reserved for "Create trip", so a retry can never make a second trip. */
  tripId: string | null;
  name: string | null;
  /** What the estimate looked like when it was last calculated (see saved.ts). */
  snapshot: unknown;
}

export const draftKey = (userId: string): string => `${DRAFT_PREFIX}${userId}`;

/** The browser's storage, or null where it is blocked or missing (private mode, tests). */
export function browserStorage(): StorageLike | null {
  try {
    // Only in a browser window: outside one (tests, server rendering) there is nothing to keep a draft in.
    return typeof window === 'undefined' ? null : window.localStorage ?? null;
  } catch {
    return null;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const textOrNull = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** Writes the draft. Returns false when there is nowhere to write, or it did not fit. */
export function saveDraft(storage: StorageLike | null, userId: string | null | undefined, draft: Omit<EstimateDraft, 'v' | 'savedAt'>, now: number): boolean {
  if (!storage || !userId) return false;
  try {
    const text = JSON.stringify({ ...draft, v: 1, savedAt: now } satisfies EstimateDraft);
    if (text.length > DRAFT_MAX_CHARS) return false;
    storage.setItem(draftKey(userId), text);
    return true;
  } catch {
    return false;   // storage full or blocked
  }
}

/**
 * The user's draft, or null. A draft that is older than 7 days, dated in the
 * future, or not in the expected shape is removed and never returned.
 */
export function loadDraft(storage: StorageLike | null, userId: string | null | undefined, now: number): EstimateDraft | null {
  if (!storage || !userId) return null;
  const key = draftKey(userId);
  try {
    const text = storage.getItem(key);
    if (text == null) return null;
    let raw: unknown = null;
    try { raw = JSON.parse(text); } catch { raw = null; }
    const age = isObject(raw) && typeof raw.savedAt === 'number' ? now - raw.savedAt : Number.NaN;
    if (!isObject(raw) || raw.v !== 1 || !isObject(raw.inputs) || !(age >= 0) || age > DRAFT_MAX_AGE_MS) {
      storage.removeItem(key);
      return null;
    }
    const step = typeof raw.step === 'number' && Number.isInteger(raw.step) ? Math.min(5, Math.max(1, raw.step)) : 1;
    return {
      v: 1, savedAt: raw.savedAt as number, step, inputs: raw.inputs,
      dateMode: raw.dateMode === 'month' ? 'month' : 'dates',
      estimateId: textOrNull(raw.estimateId), tripId: textOrNull(raw.tripId), name: textOrNull(raw.name),
      snapshot: raw.snapshot ?? null,
    };
  } catch {
    return null;
  }
}

export function clearDraft(storage: StorageLike | null, userId: string | null | undefined): void {
  if (!storage || !userId) return;
  try { storage.removeItem(draftKey(userId)); } catch { /* storage blocked */ }
}

/** Removes drafts left on this device by any other account (a session that ended without "Sign out"). */
export function clearOtherDrafts(storage: StorageLike | null, userId: string | null | undefined): number {
  if (!storage || !userId) return 0;
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith(DRAFT_PREFIX) && k !== draftKey(userId)) keys.push(k);
    }
    for (const k of keys) storage.removeItem(k);
    return keys.length;
  } catch {
    return 0;
  }
}

/** Sign-out: removes every estimate draft on this device, whoever it belonged to. Returns how many were removed. */
export function clearAllDrafts(storage: StorageLike | null = browserStorage()): number {
  if (!storage) return 0;
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith(DRAFT_PREFIX)) keys.push(k);
    }
    for (const k of keys) storage.removeItem(k);
    return keys.length;
  } catch {
    return 0;
  }
}
