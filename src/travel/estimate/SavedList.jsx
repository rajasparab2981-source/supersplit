import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ConfirmSheet } from '../../ui/primitives';
import { Skeleton } from '../admin/common';
import { deleteTravelEstimate, travelEstimatesList } from '../data';
import { formatDate } from '../engine/dates';
import * as w from '../engine/wording';
import { STYLE_LABELS, inr, problemOf } from './format';
import { LoadProblem } from './parts';

/** The user's saved estimates: open one (it is recalculated with today's figures) or delete it. */
export function SavedList({ online, premium, toast, onOpen, onBack, destinationName }) {
  const [state, setState] = useState({ rows: [], loading: true, problem: null });
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(null);   // the id being opened or deleted
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setState((s) => ({ ...s, loading: true, problem: null }));
    try {
      const rows = await travelEstimatesList();
      if (mine === seq.current) setState({ rows: rows || [], loading: false, problem: null });
    } catch (e) {
      if (mine === seq.current) setState((s) => ({ ...s, loading: false, problem: problemOf(e, typeof navigator === 'undefined' || navigator.onLine !== false) }));
    }
  }, []);
  useEffect(() => { load(); return () => { seq.current++; }; }, [load]);

  const open = async (row) => {
    setBusy(row.id);
    try { await onOpen(row); } finally { setBusy(null); }
  };
  const remove = async () => {
    const row = confirm;
    setBusy(row.id);
    try {
      await deleteTravelEstimate(row.id);
      toast('Estimate deleted', 'success');
      setConfirm(null);
      load();
    } catch (e) {
      toast(problemOf(e, online).message, 'error');
      setConfirm(null);
    } finally { setBusy(null); }
  };

  return (
    <React.Fragment>
      <div className="section-head"><h2>Saved estimates</h2><button type="button" onClick={onBack}>Back</button></div>
      <p className="ta-lead">Opening one recalculates it with today's figures and exchange rates. You can keep up to 30.</p>
      {!premium && <p className="ta-hint">{w.PREMIUM_TO_SAVE}</p>}
      {state.loading && state.rows.length === 0 ? <Skeleton rows={2} />
        : state.problem && state.rows.length === 0 ? <LoadProblem problem={state.problem} onRetry={load} />
          : state.rows.length === 0 ? <p className="ta-empty">Nothing saved yet. Use "Save estimate" on the estimate screen.</p> : (
            <div className="list-card">
              {state.rows.map((r) => (
                <div key={r.id} className="list-row ta-pick">
                  <button type="button" className="ta-rowbtn" disabled={busy === r.id} onClick={() => open(r)}>
                    <span className="list-main">
                      <span className="list-title ta-wrap"><b>{r.name || destinationName(r.destination_id) || 'Estimate'}</b></span>
                      <span className="list-sub ta-wrap">
                        {[destinationName(r.destination_id), STYLE_LABELS[r.chosen_style], `saved ${formatDate(r.updated_at)}`].filter(Boolean).join(' · ')}
                      </span>
                      {r.trip_id && <span className="ta-pills te-tags"><span className="pill ok">Trip created</span></span>}
                    </span>
                    <span className="ta-side"><span className="list-amt">{busy === r.id ? 'Opening…' : inr(r.total_inr_minor)}</span></span>
                  </button>
                  <button type="button" className="te-del" aria-label={`Delete ${r.name || 'estimate'}`} disabled={busy === r.id} onClick={() => setConfirm(r)}>Delete</button>
                </div>
              ))}
            </div>
          )}
      <div className="spacer-2" />
      <button type="button" className="btn btn-ghost btn-full" onClick={onBack}>Back to the estimator</button>
      <ConfirmSheet open={!!confirm} onClose={() => setConfirm(null)} onConfirm={remove} title="Delete this estimate?" confirmLabel="Delete"
        message={`"${confirm?.name || 'Estimate'}" is removed for good. A trip that was created from it stays as it is.`} />
    </React.Fragment>
  );
}
