import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { todayISO } from '../../lib/dates';
import { Sheet } from '../../ui/primitives';
import { Skeleton } from '../admin/common';
import {
  createTripFromEstimate, saveTravelEstimate, travelDestinationsList, travelEstimateGet, travelEstimateInputs, travelRatesLatest,
} from '../data';
import { estimateTrip } from '../engine/estimate';
import { buildHandoffPayload } from '../engine/handoff';
import * as w from '../engine/wording';
import { browserStorage, clearDraft, clearOtherDrafts, loadDraft, saveDraft } from './draft';
import { buildRequest, emptyForm, formFromSaved, formToSaved, furthestStep, prefsProblems, tripProblems } from './form';
import { changeNotice, problemOf } from './format';
import { Field, LoadProblem, StepHead, StepNav, useOnline } from './parts';
import { SavedList } from './SavedList';
import { buildSaveRequest, compareWithSnapshot, defaultEstimateName, readSnapshot, snapshotOf } from './saved';
import { SourcesScreen } from './SourcesScreen';
import { StepCreate } from './StepCreate';
import { StepCustomise } from './StepCustomise';
import { StepPrefs } from './StepPrefs';
import { StepResult } from './StepResult';
import { StepTrip } from './StepTrip';

const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;
const newId = () => crypto.randomUUID();

/** What to start from: the user's unfinished estimate if this device holds one, otherwise an empty form. */
function startingPoint(storage, userId, today) {
  clearOtherDrafts(storage, userId);
  const draft = loadDraft(storage, userId, Date.now());
  if (!draft) return { form: emptyForm(today), step: 1, estimateId: null, tripId: null, name: null, snapshot: null, restored: false };
  const form = formFromSaved(draft.inputs, today, draft.dateMode);
  return {
    form, step: Math.min(draft.step, furthestStep(form)), estimateId: draft.estimateId, tripId: draft.tripId, name: draft.name,
    snapshot: draft.snapshot, restored: !!form.destinationId,
  };
}

/**
 * The trip cost estimator: five steps from "where and when" to a trip with
 * planned budget lines. Estimating is free; saving and creating a trip are
 * Premium. Every number shown comes from the engine or from what the user
 * typed. Nothing here reads or writes expenses.
 */
export function EstimateView({ userId, groups = [], memberCounts = {}, premium, toast, onOpenPlan, onTripCreated }) {
  const [today] = useState(() => todayISO());
  const storage = useMemo(() => browserStorage(), []);
  const start = useMemo(() => startingPoint(storage, userId, today), []); // eslint-disable-line react-hooks/exhaustive-deps
  const online = useOnline();

  const [form, setFormState] = useState(start.form);
  // Any edit by the user: after one, a difference from the stored snapshot is theirs, not a data change.
  const touched = useRef(false);
  const setForm = useCallback((update) => { touched.current = true; setFormState(update); }, []);
  const [step, setStep] = useState(start.step);
  const [screen, setScreen] = useState('steps');   // steps | saved | sources
  const [ids, setIds] = useState({ estimateId: start.estimateId, tripId: start.tripId, name: start.name, hasTrip: false });
  const [baseline, setBaseline] = useState(() => readSnapshot(start.snapshot));   // compared once with today's result
  const [notice, setNotice] = useState(null);
  const [naming, setNaming] = useState(null);       // the name being typed in the "Save estimate" sheet
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createProblem, setCreateProblem] = useState(null);
  const lastSnapshot = useRef(start.snapshot);
  const finished = useRef(false);

  const go = useCallback((n) => { setScreen('steps'); setStep(n); window.scrollTo(0, 0); }, []);

  // ----- The list of destinations -----
  const [destinations, setDestinations] = useState({ data: null, loading: true, problem: null });
  const loadDestinations = useCallback(async () => {
    setDestinations((s) => ({ ...s, loading: true, problem: null }));
    try {
      const rows = await travelDestinationsList();
      setDestinations({ data: rows || [], loading: false, problem: null });
    } catch (e) {
      setDestinations((s) => ({ ...s, loading: false, problem: problemOf(e, isOnline()) }));
    }
  }, []);
  useEffect(() => { loadDestinations(); }, [loadDestinations]);
  const destinationName = (id) => (destinations.data || []).find((d) => d.id === id)?.name || '';

  // ----- Today's rates and the destination's cost data, read when step 2 is reached -----
  const [data, setData] = useState({ id: null, doc: null, rates: null, loading: false, problem: null });
  const seq = useRef(0);
  const loadData = useCallback(async (destinationId) => {
    const mine = ++seq.current;
    setData((s) => ({ ...s, loading: true, problem: null }));
    try {
      // Rates first: they also tell the data layer whether its copy of the destination is out of date.
      const rates = await travelRatesLatest();
      const doc = await travelEstimateInputs(destinationId);
      if (mine === seq.current) setData({ id: destinationId, doc, rates, loading: false, problem: null });
    } catch (e) {
      if (mine === seq.current) setData({ id: null, doc: null, rates: null, loading: false, problem: problemOf(e, isOnline()) });
    }
  }, []);
  const needsData = step >= 2 && !!form.destinationId;
  useEffect(() => {
    if (needsData && data.id !== form.destinationId) loadData(form.destinationId);
    return () => { seq.current++; };
  }, [needsData, form.destinationId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ----- The estimate: recalculated from scratch on every change -----
  const ready = !!data.doc && data.id === form.destinationId;
  const request = useMemo(() => buildRequest(form), [form]);
  const result = useMemo(() => (ready ? estimateTrip(request, data.doc, data.rates, today) : null), [ready, request, data.doc, data.rates, today]);
  const ok = !!result && result.ok;
  // The same estimate without the user's line edits: what "reset" goes back to.
  const baseResult = useMemo(() => {
    if (!ready || step !== 4) return null;
    const r = estimateTrip({ ...request, overrides: null }, data.doc, data.rates, today);
    return r.ok ? r : null;
  }, [ready, step, request, data.doc, data.rates, today]);

  // A reopened draft or saved estimate: say once which lines changed since it was last calculated.
  useEffect(() => {
    if (!ok || !baseline) return;
    if (!touched.current) setNotice(changeNotice(compareWithSnapshot(baseline, result)));
    setBaseline(null);
  }, [ok, baseline, result]);

  // ----- The draft: kept on this device for the signed-in user -----
  useEffect(() => {
    if (finished.current) return;
    if (ok) lastSnapshot.current = snapshotOf(result);
    saveDraft(storage, userId, {
      step, inputs: formToSaved(form), dateMode: form.dateMode, estimateId: ids.estimateId, tripId: ids.tripId, name: ids.name,
      snapshot: lastSnapshot.current ?? null,
    }, Date.now());
  }, [storage, userId, form, step, ids, ok, result]);
  useEffect(() => { if (start.restored) toast(w.DRAFT_RESTORED); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const startOver = () => {
    clearDraft(storage, userId);
    lastSnapshot.current = null;
    touched.current = false;
    setFormState(emptyForm(today));
    setIds({ estimateId: null, tripId: null, name: null, hasTrip: false });
    setBaseline(null); setNotice(null); setCreateProblem(null);
    go(1);
  };

  // ----- Saved estimates -----
  const save = async (name) => {
    if (!ok) return;
    const id = ids.estimateId || newId();
    setSaving(true);
    try {
      const sent = buildSaveRequest({ id, name, form, result });
      await saveTravelEstimate(sent);
      setIds((s) => ({ ...s, estimateId: id, name: sent.name }));
      setNaming(null);
      toast('Estimate saved', 'success');
    } catch (e) {
      toast(problemOf(e, isOnline()).message, 'error');
    } finally { setSaving(false); }
  };
  const askToSave = () => (premium ? setNaming(ids.name || (ok ? defaultEstimateName(result) : '')) : onOpenPlan());

  const openSaved = async (row) => {
    try {
      const full = await travelEstimateGet(row.id);
      if (!full) { toast('That estimate is no longer there.', 'error'); return; }
      const next = formFromSaved(full.inputs, today);
      if (!next.destinationId && full.destination_id) next.destinationId = full.destination_id;
      lastSnapshot.current = full.result ?? null;
      touched.current = false;
      setFormState(next);
      setIds({ estimateId: full.id, tripId: null, name: full.name, hasTrip: !!full.trip_id });
      setBaseline(readSnapshot(full.result));
      setNotice(null); setCreateProblem(null);
      go(Math.min(3, furthestStep(next)));
    } catch (e) {
      toast(problemOf(e, isOnline()).message, 'error');
    }
  };

  // ----- Create trip -----
  const create = async ({ tripName, groupId, newGroup }) => {
    if (!ok || creating) return;
    // Both ids are fixed before the first try and kept in the draft, so trying again can never make a second trip.
    const estimateId = ids.estimateId || newId();
    const tripId = ids.tripId || newId();
    setIds((s) => ({ ...s, estimateId, tripId, name: s.name || tripName }));
    setCreating(true);
    setCreateProblem(null);
    try {
      await saveTravelEstimate(buildSaveRequest({ id: estimateId, name: ids.name || tripName, form, result }));
      const payload = buildHandoffPayload(result, result.chosenStyle, { estimateId, tripId, newId, tripName, groupId, newGroup });
      const made = await createTripFromEstimate(payload);
      finished.current = true;
      clearDraft(storage, userId);
      toast(`"${tripName}" created`, 'success');
      await onTripCreated(made.group_id, made.trip_id);
    } catch (e) {
      setCreateProblem(problemOf(e, isOnline()));
    } finally { setCreating(false); }
  };

  // ----- Screens -----
  let body;
  if (screen === 'saved') {
    body = <SavedList online={online} premium={premium} toast={toast} onOpen={openSaved} onBack={() => setScreen('steps')} destinationName={destinationName} />;
  } else if (screen === 'sources' && ok && ready) {
    body = <SourcesScreen doc={data.doc} rates={data.rates} result={result} onBack={() => { setScreen('steps'); window.scrollTo(0, 0); }} />;
  } else if (step === 1 || !form.destinationId) {
    body = (
      <React.Fragment>
        <StepHead step={1} onGo={go} />
        <StepTrip form={form} setForm={setForm} today={today} destinations={{ ...destinations, reload: loadDestinations }}
          onNext={() => go(2)} onOpenSaved={() => setScreen('saved')} />
      </React.Fragment>
    );
  } else if (!ready) {
    body = (
      <React.Fragment>
        <StepHead step={step} onGo={go} />
        {data.problem
          ? <LoadProblem problem={data.problem} onRetry={() => loadData(form.destinationId)} />
          : <Skeleton rows={3} />}
        <StepNav onBack={() => go(1)} backLabel="Back to the trip details" />
      </React.Fragment>
    );
  } else if (!ok) {
    body = (
      <React.Fragment>
        <StepHead step={step} onGo={go} />
        <div className="note-card ta-problem" role="alert"><p><b>This trip cannot be estimated yet.</b> {result.message}</p></div>
        <StepNav onBack={() => go(1)} backLabel="Back to the trip details" />
      </React.Fragment>
    );
  } else {
    body = (
      <React.Fragment>
        <StepHead step={step} onGo={go} />
        {step === 2 && <StepPrefs form={form} setForm={setForm} doc={data.doc} result={result} onBack={() => go(1)} onNext={() => go(3)} />}
        {step === 3 && (
          <StepResult form={form} setForm={setForm} doc={data.doc} result={result} today={today} notice={notice} premium={premium} saving={saving}
            onBack={() => go(2)} onCustomise={() => go(4)} onCreate={() => go(5)} onSave={askToSave}
            onOpenSources={() => { setScreen('sources'); window.scrollTo(0, 0); }} onOpenSaved={() => setScreen('saved')} />
        )}
        {step === 4 && <StepCustomise form={form} setForm={setForm} doc={data.doc} result={result} baseResult={baseResult} onBack={() => go(3)} onNext={() => go(5)} />}
        {step === 5 && (
          <React.Fragment>
            {ids.hasTrip && <div className="note-card" role="status"><p>{w.ALREADY_A_TRIP}</p></div>}
            <StepCreate form={form} result={result} groups={groups} memberCounts={memberCounts} premium={premium} busy={creating} problem={createProblem}
              onBack={() => go(4)} onCreate={create} onOpenPlan={onOpenPlan} />
          </React.Fragment>
        )}
      </React.Fragment>
    );
  }

  const canStartOver = screen === 'steps' && (!!form.destinationId || step > 1);
  // A step may be shown only while the ones before it are complete.
  const allowed = tripProblems(form).length > 0 ? 1 : prefsProblems(form).length > 0 ? 2 : 5;
  useEffect(() => { if (step > allowed) setStep(allowed); }, [step, allowed]);

  return (
    // No fade-in here: an animated wrapper would trap the sheets (position: fixed) inside it.
    <div className="ta te">
      {!online && <div className="note-card ta-problem te-offline" role="status"><p><b>You are offline.</b> You can keep typing. Figures load again when the connection is back.</p></div>}
      {body}
      {canStartOver && <button type="button" className="ta-toggle te-over" onClick={startOver}>Start a new estimate</button>}
      <div className="spacer-fab" />

      <Sheet open={naming != null} onClose={() => setNaming(null)} title="Save estimate" onSave={() => save(naming || '')}
        saveLabel={saving ? 'Saving…' : 'Save'} canSave={!saving && !!(naming || '').trim()}>
        <Field label="Name" htmlFor="te-save-name" hint="Saved to your account. Opening it later recalculates it with that day's figures.">
          <input id="te-save-name" maxLength={80} value={naming || ''} onChange={(e) => setNaming(e.target.value)} />
        </Field>
        <div className="spacer-2" />
      </Sheet>
    </div>
  );
}
