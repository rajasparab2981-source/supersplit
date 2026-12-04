// The unfinished estimate kept on the device: per user, 7 days, gone on sign-out. Storage and clock are stand-ins.
import { describe, expect, it } from 'vitest';
import { DRAFT_MAX_AGE_MS, DRAFT_PREFIX, clearAllDrafts, clearDraft, clearOtherDrafts, draftKey, loadDraft, saveDraft, type StorageLike } from './draft';

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get length() { return data.size; },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, v); },
    removeItem: (k) => { data.delete(k); },
  };
}
const NOW = 1_800_000_000_000;
const draft = (extra: Record<string, unknown> = {}) => ({
  step: 3, inputs: { destination_id: 'd1', adults: 2 }, dateMode: 'dates' as const, estimateId: null, tripId: null, name: null, snapshot: null, ...extra,
});

describe('estimate draft', () => {
  it('is stored under a key that carries the user id, and read back by that user only', () => {
    const s = memoryStorage();
    expect(saveDraft(s, 'user-a', draft(), NOW)).toBe(true);
    expect([...s.data.keys()]).toEqual([`${DRAFT_PREFIX}user-a`]);
    expect(draftKey('user-a')).toBe('splitpro_travel_draft_v1:user-a');
    expect(loadDraft(s, 'user-a', NOW + 1000)).toMatchObject({ v: 1, savedAt: NOW, step: 3, inputs: { destination_id: 'd1', adults: 2 }, dateMode: 'dates' });
    expect(loadDraft(s, 'user-b', NOW + 1000)).toBeNull();
    expect(s.data.size).toBe(1);   // looking as someone else never removes the first person's draft
  });

  it('keeps the ids that make saving again and creating the trip safe to repeat', () => {
    const s = memoryStorage();
    saveDraft(s, 'u', draft({ estimateId: 'est-1', tripId: 'trip-1', name: 'Testville week', dateMode: 'month', snapshot: { v: 1 } }), NOW);
    expect(loadDraft(s, 'u', NOW)).toMatchObject({ estimateId: 'est-1', tripId: 'trip-1', name: 'Testville week', dateMode: 'month', snapshot: { v: 1 } });
  });

  it('is discarded after 7 days, and removed from the device when found too old', () => {
    const s = memoryStorage();
    saveDraft(s, 'u', draft(), NOW);
    expect(loadDraft(s, 'u', NOW + DRAFT_MAX_AGE_MS)).not.toBeNull();          // exactly 7 days: still there
    expect(loadDraft(s, 'u', NOW + DRAFT_MAX_AGE_MS + 1)).toBeNull();
    expect(s.data.size).toBe(0);
  });

  it('a draft dated in the future, damaged, or of another version is removed and never returned', () => {
    for (const text of ['not json', '[]', '{}', JSON.stringify({ v: 2, savedAt: NOW, inputs: {} }), JSON.stringify({ v: 1, savedAt: NOW + 5000, inputs: {} }),
      JSON.stringify({ v: 1, savedAt: 'yesterday', inputs: {} }), JSON.stringify({ v: 1, savedAt: NOW, inputs: 'x' })]) {
      const s = memoryStorage({ [draftKey('u')]: text });
      expect(loadDraft(s, 'u', NOW), text).toBeNull();
      expect(s.data.size, text).toBe(0);
    }
  });

  it('a step outside 1 to 5, or missing, is brought back into range', () => {
    const s = memoryStorage();
    saveDraft(s, 'u', draft({ step: 99 }), NOW);
    expect(loadDraft(s, 'u', NOW)?.step).toBe(5);
    saveDraft(s, 'u', draft({ step: 2.5 }), NOW);
    expect(loadDraft(s, 'u', NOW)?.step).toBe(1);
  });

  it('clearing one user leaves the others; sign-out clears every draft and nothing else', () => {
    const s = memoryStorage({ splitpro_upi_v1: '{}', other_app: 'keep' });
    saveDraft(s, 'user-a', draft(), NOW);
    saveDraft(s, 'user-b', draft(), NOW);
    clearDraft(s, 'user-a');
    expect(loadDraft(s, 'user-a', NOW)).toBeNull();
    expect(loadDraft(s, 'user-b', NOW)).not.toBeNull();
    saveDraft(s, 'user-a', draft(), NOW);
    expect(clearAllDrafts(s)).toBe(2);
    expect([...s.data.keys()].sort()).toEqual(['other_app', 'splitpro_upi_v1']);
    expect(clearAllDrafts(s)).toBe(0);
  });

  it('opening the estimator removes drafts left by other accounts and keeps this one', () => {
    const s = memoryStorage({ other_app: 'x' });
    saveDraft(s, 'user-a', draft(), NOW);
    saveDraft(s, 'user-b', draft(), NOW);
    expect(clearOtherDrafts(s, 'user-b')).toBe(1);
    expect([...s.data.keys()].sort()).toEqual(['other_app', draftKey('user-b')].sort());
    expect(clearOtherDrafts(s, null)).toBe(0);
    expect(clearOtherDrafts(null, 'user-b')).toBe(0);
  });

  it('does nothing, quietly, without storage, without a user, or when storage refuses', () => {
    expect(saveDraft(null, 'u', draft(), NOW)).toBe(false);
    expect(saveDraft(memoryStorage(), null, draft(), NOW)).toBe(false);
    expect(loadDraft(null, 'u', NOW)).toBeNull();
    expect(loadDraft(memoryStorage(), undefined, NOW)).toBeNull();
    expect(clearAllDrafts(null)).toBe(0);
    clearDraft(null, 'u');
    const broken: StorageLike = {
      length: 1, key: () => { throw new Error('blocked'); }, getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('blocked'); },
    };
    expect(saveDraft(broken, 'u', draft(), NOW)).toBe(false);
    expect(loadDraft(broken, 'u', NOW)).toBeNull();
    expect(clearAllDrafts(broken)).toBe(0);
    clearDraft(broken, 'u');
  });

  it('an oversized draft is not written', () => {
    const s = memoryStorage();
    expect(saveDraft(s, 'u', draft({ inputs: { blob: 'x'.repeat(250_000) } }), NOW)).toBe(false);
    expect(s.data.size).toBe(0);
  });
});
