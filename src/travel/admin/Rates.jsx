import React, { useState } from 'react';
import { ConfirmSheet, Sheet } from '../../ui/primitives';
import { adminRefreshRates, adminReleaseRate, adminVoidRate } from '../data';
import { Details, KV, ListState, Pill, fmtWhen, useAction, usePaged } from './common';
import { fmtDay, friendlyError, humanise, latestPerCurrency, rateStatus, refreshMessage, rupeesPerUnit } from './format';

const rateLine = (r) => `1 INR = ${r.rate} ${r.quote}`;

function RateSheet({ row, toast, onClose, onChanged }) {
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState(false);
  const act = useAction(toast);
  if (!row) return null;
  const held = row.status === 'quarantined';
  const voided = row.status === 'voided';
  const per = rupeesPerUnit(row.rate);
  const done = (res) => { setConfirm(false); if (res.ok) { onChanged(); onClose(); } };
  const release = async () => done(await act.run(() => adminReleaseRate(row.id, note.trim()), `${row.quote} rate released. It is now in use.`));
  const voidIt = async () => done(await act.run(() => adminVoidRate(row.id, note.trim()), `${row.quote} rate voided.`));
  return (
    <React.Fragment>
      <Sheet open onClose={onClose} title={`${row.quote} rate`}>
        <div className="ta-head">
          <p className="ta-amount">{rateLine(row)}</p>
          {per && <p className="ta-unit">1 {row.quote} is about ₹{per}</p>}
          <Pill status={rateStatus(row.status)} />
        </div>
        {held && (
          <div className="note-card">
            <p><b>Held for your check.</b> {row.status_note || 'This rate was set aside instead of being used.'}</p>
            <p>Compare it with a rate you trust for {fmtDay(row.rate_date)}. If it is right, release it; if not, void it. A rate is never typed in or changed.</p>
          </div>
        )}
        <div className="ta-kvs">
          <KV label="Rate date">{fmtDay(row.rate_date)}</KV>
          <KV label="Fetched">{fmtWhen(row.retrieved_at)}</KV>
          <KV label="From">{humanise(row.source)}</KV>
          <KV label="Note">{held ? '' : row.status_note}</KV>
        </div>
        {!voided && (
          <React.Fragment>
            <div className="field" style={{ marginTop: 14 }}>
              <label className="field-label" htmlFor="ta-rate-note">Note (needed): what you compared it with, or why it is wrong</label>
              <textarea id="ta-rate-note" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            {act.error && <p className="ta-error" role="alert">{act.error}</p>}
            <div className="ta-actions">
              {held && <button type="button" className="btn btn-primary btn-full" disabled={act.busy || !note.trim()} onClick={release}>{act.busy ? 'Saving…' : 'Release'}</button>}
              <button type="button" className="btn btn-danger btn-full" disabled={act.busy || !note.trim()} onClick={() => setConfirm(true)}>Void</button>
            </div>
          </React.Fragment>
        )}
        <Details items={[['Rate number', row.id]]} />
      </Sheet>
      <ConfirmSheet open={confirm} onClose={() => setConfirm(false)} onConfirm={voidIt}
        title={`Void this ${row.quote} rate?`} confirmLabel={act.busy ? 'Saving…' : 'Void'}
        message={`It is taken out of use and cannot be brought back. ${held ? 'Estimates keep using the last rate that was accepted.' : 'Estimates fall back to the previous accepted rate, if there is one.'}`} />
    </React.Fragment>
  );
}

function RateRows({ rows, onOpen }) {
  return (
    <div className="list-card">
      {rows.map((r) => (
        <button key={r.id} type="button" className="list-row ta-row" onClick={() => onOpen(r)}>
          <span className="list-main">
            <span className="list-title"><b>{r.quote}</b></span>
            <span className="list-sub">{rateLine(r)}</span>
            <span className="list-sub">Rate for {fmtDay(r.rate_date)}</span>
          </span>
          <span className="ta-side"><Pill status={rateStatus(r.status)} /></span>
        </button>
      ))}
    </div>
  );
}

/** Exchange rates: the latest per currency, the ones held back, and "Refresh now". */
export function Rates({ toast }) {
  const held = usePaged('rates', { status: 'quarantined' });
  const accepted = usePaged('rates', { status: 'accepted' });
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { text, bad }
  const reload = () => { held.reload(); accepted.reload(); };

  const refresh = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await adminRefreshRates();
      const text = refreshMessage(res);
      setMessage({ text, bad: !res.ok });
      toast(text, res.ok ? 'success' : 'error');
      reload();
    } catch (e) {
      const text = friendlyError(e);
      setMessage({ text, bad: true });
      toast(text, 'error');
    } finally { setBusy(false); }
  };

  const latest = latestPerCurrency(accepted.rows);
  return (
    <React.Fragment>
      <div className="note-card" style={{ marginTop: 6 }}>
        <p>Rates are fetched automatically four times a day and shown to users as an indicative reference. The first rate for a currency, and any rate that jumps, is held here until you have compared it with a rate you trust.</p>
      </div>
      <div className="spacer-2" />
      <button type="button" className="btn btn-soft btn-full" disabled={busy} onClick={refresh}>{busy ? 'Refreshing…' : 'Refresh now'}</button>
      {message && <p className={message.bad ? 'ta-error' : 'ta-hint'} role="status">{message.text}</p>}

      <div className="section-head"><h2>Held for your check</h2></div>
      <ListState list={held} empty="No rates are being held." skeleton={1}>
        <RateRows rows={held.rows} onOpen={setOpen} />
      </ListState>

      <div className="section-head"><h2>Latest rate in use, per currency</h2></div>
      <ListState list={accepted} empty="No rate is in use yet. Refresh, then release the held rates after checking them.">
        <RateRows rows={latest} onOpen={setOpen} />
      </ListState>
      {accepted.hasMore && <p className="muted-note">Load more to look further back, in case a currency has had no rate for a while.</p>}

      {open && <RateSheet key={open.id} row={open} toast={toast} onClose={() => setOpen(null)} onChanged={reload} />}
    </React.Fragment>
  );
}
