import React, { useState } from 'react';
import { ConfirmSheet, Sheet } from '../../ui/primitives';
import { adminRetireBenchmark, adminSaveBenchmark, adminVerifyBenchmark } from '../data';
import { Details, KV, ListState, PageLink, Pill, fmtWhen, useAction, usePaged } from './common';
import { FigureForm } from './FigureForm';
import {
  FIGURE_CATEGORIES, FIGURE_STATUS_OPTIONS, appliesLabel, basisLabel, categoryLabel, changedFields, figureAmount, figureRange,
  figureStatus, flagTexts, fmtDay, formatAmount, historyAction, isHttpsOrEmpty, levelLabel, needsReadings, plural, savedMessage,
  scopeLabel,
  seasonText, sourceTypeLabel, styleLabel, unitWords,
} from './format';

export const figureTitle = (b) => b.label || levelLabel(b.subcategory);

function FigureHistory({ id }) {
  const list = usePaged('benchmark_history', { benchmark_id: id });
  return (
    <ListState list={list} empty="No changes are recorded for this figure.">
      <div className="list-card">
        {list.rows.map((h) => {
          const changes = changedFields(h.old_row, h.new_row).filter((c) => c.field !== 'review_flags');
          return (
            <div key={h.id} className="list-row">
              <span className="list-main">
                <span className="list-title"><b>{historyAction(h.action, h.old_row, h.new_row)}</b></span>
                <span className="list-sub">{fmtWhen(h.at)}{h.import_batch ? ' · from an import' : ''}</span>
                {changes.length > 0 && <span className="list-sub ta-wrap">Changed: {changes.map((c) => c.label).join(', ')}</span>}
              </span>
            </div>
          );
        })}
      </div>
    </ListState>
  );
}

function FigureSheet({ row, lookups, toast, onClose, onChanged }) {
  const [mode, setMode] = useState('view');
  const [page, setPage] = useState('');
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState(null);
  const act = useAction(toast);
  if (!row) return null;

  const held = row.verification_status === 'needs_review';
  const retired = row.verification_status === 'retired';
  const flags = flagTexts(row.review_flags);
  const needsReason = held && !row.override_reason;
  const fromReadings = needsReadings(row.source_type);
  const go = (m) => { act.clearError(); setMode(m); };
  const finish = () => { setConfirm(null); onChanged(); onClose(); };

  const verify = async () => {
    const res = await act.run(() => adminVerifyBenchmark(row.id, page.trim(), reason.trim()),
      held ? 'Figure accepted and marked as checked.' : 'Marked as checked.');
    if (res.ok) finish(); else setConfirm(null);
  };
  const retire = async () => {
    const res = await act.run(() => adminRetireBenchmark(row.id, reason.trim()), 'Figure retired.');
    if (res.ok) finish(); else setConfirm(null);
  };
  const replace = async (fileRow) => {
    const res = await act.run(() => adminSaveBenchmark(fileRow), savedMessage);
    if (res.ok) finish();
  };

  const titles = { view: figureTitle(row), check: 'Mark as checked', replace: 'Replace with a new figure', retire: 'Retire this figure', history: 'History' };
  return (
    <React.Fragment>
      <Sheet open onClose={onClose} title={titles[mode]}>
        {mode === 'view' && (
          <React.Fragment>
            <div className="ta-head">
              <p className="ta-amount">{figureAmount(row) || 'No amount'}</p>
              <p className="ta-unit">{unitWords(row.unit_type)}</p>
              <Pill status={figureStatus(row.verification_status)} />
            </div>
            {held && (
              <div className="note-card">
                <p><b>Held for review.</b> The checks questioned this figure, so users do not see it. The figure it would replace, if there is one, stays in use until you accept this one.</p>
                {flags.length > 0 && <ul className="ta-problems">{flags.map((f) => <li key={f}>{f}</li>)}</ul>}
              </div>
            )}
            {!held && flags.length > 0 && (
              <div className="note-card"><p><b>The checks questioned this figure:</b> {flags.join('; ')}.</p></div>
            )}
            <div className="ta-kvs">
              <KV label="Place">{row.destination_name}</KV>
              <KV label="Category">{categoryLabel(row.category)}</KV>
              <KV label="Level">{levelLabel(row.subcategory)}</KV>
              <KV label="Name">{row.label}</KV>
              <KV label="Kind of figure">{basisLabel(row.basis)}</KV>
              <KV label="Typical amount">{formatAmount(row.amount_typical, row.currency_code)}</KV>
              <KV label="Range">{figureRange(row)}</KV>
              <KV label="Maximum">{row.basis === 'ceiling' ? formatAmount(row.amount_high, row.currency_code) : ''}</KV>
              <KV label="The amount is">{unitWords(row.unit_type)}</KV>
              <KV label="Travel style">{styleLabel(row.travel_style)}</KV>
              <KV label="Applies to">{appliesLabel(row.applies_to)}</KV>
              <KV label="People per room or vehicle">{row.occupancy}</KV>
              <KV label="Season">{seasonText(row.season_from, row.season_to)}</KV>
              <KV label="Area it describes">{scopeLabel(row.geo_scope)}</KV>
              <KV label="Source">{row.source_name} ({sourceTypeLabel(row.source_type)})</KV>
              <KV label="Page address"><PageLink url={row.source_url} /></KV>
              <KV label="Read on">{fmtDay(row.observed_on)}</KV>
              <KV label="Table edition">{row.source_edition}</KV>
              <KV label="Row effective from">{fmtDay(row.source_effective_date)}</KV>
              <KV label="Readings behind it">{row.observation_count > 1 ? plural(row.observation_count, 'reading') : ''}</KV>
              <KV label="Last checked">{row.last_verified_at ? fmtWhen(row.last_verified_at) : 'Never'}</KV>
              <KV label="Page checked"><PageLink url={row.verified_page_url} /></KV>
              <KV label="Valid until">{fmtDay(row.valid_until)}</KV>
              <KV label="Retired on">{fmtWhen(row.retired_at)}</KV>
              <KV label="Reason given">{row.override_reason}</KV>
              <KV label="Notes">{row.internal_notes}</KV>
            </div>
            <div className="ta-actions">
              {!retired && <button type="button" className="btn btn-primary btn-full" onClick={() => go('check')}>{held ? 'Accept and mark as checked' : 'Mark as checked'}</button>}
              {!retired && <button type="button" className="btn btn-ghost btn-full" onClick={() => go('replace')}>Replace with a new figure</button>}
              <button type="button" className="btn btn-ghost btn-full" onClick={() => go('history')}>View history</button>
              {!retired && <button type="button" className="btn btn-danger btn-full" onClick={() => { setReason(''); go('retire'); }}>Retire</button>}
            </div>
            <Details items={[['Figure reference', row.id], ['Short code', row.subcategory], ['Place code', row.destination_slug], ['Source code', row.source_slug]]} />
          </React.Fragment>
        )}

        {mode === 'check' && (
          <React.Fragment>
            <p className="ta-lead">Open the source page, compare it with this figure, then confirm here. Your check is recorded with today's date.</p>
            <div className="field">
              <label className="field-label" htmlFor="ta-check-page">Address of the page you checked (optional)</label>
              <input id="ta-check-page" value={page} maxLength={500} placeholder="https://" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                onChange={(e) => setPage(e.target.value)} />
            </div>
            {held && (
              <div className="field">
                <label className="field-label" htmlFor="ta-check-reason">Why this figure is right{needsReason ? '' : ' (optional: a reason is already stored)'}</label>
                <textarea id="ta-check-reason" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
                <p className="ta-hint">The checks questioned it{flags.length ? `: ${flags.join('; ')}` : ''}. Accepting it retires the figure it replaces.</p>
              </div>
            )}
            {!isHttpsOrEmpty(page) && <p className="ta-error">The page address must start with https://.</p>}
            {act.error && <p className="ta-error" role="alert">{act.error}</p>}
            <button type="button" className="btn btn-primary btn-full" disabled={act.busy || !isHttpsOrEmpty(page) || (needsReason && !reason.trim())}
              onClick={() => (held ? setConfirm('accept') : verify())}>
              {act.busy ? 'Saving…' : held ? 'Accept this figure' : 'Mark as checked'}
            </button>
            <div className="spacer-1" />
            <button type="button" className="btn btn-ghost btn-full" onClick={() => go('view')}>Back</button>
          </React.Fragment>
        )}

        {mode === 'replace' && (fromReadings ? (
          <React.Fragment>
            <div className="note-card"><p>This figure comes from {sourceTypeLabel(row.source_type)}, so a new number cannot be typed in. Record the new readings, approve them, then use <b>Publish as a figure</b> in Readings: that replaces this one.</p></div>
            <div className="spacer-2" />
            <button type="button" className="btn btn-ghost btn-full" onClick={() => go('view')}>Back</button>
          </React.Fragment>
        ) : (
          <React.Fragment>
            <p className="ta-lead">
              A figure is never edited: saving stores a new one and retires this one.
              {held ? ' This figure is held for review, so the figure users see today is kept until the new one is accepted.'
                : ' If a check questions the new figure, it is held for review and this one stays in use until you accept it.'}
            </p>
            <FigureForm variant="figure" initial={row} locked lookups={lookups} busy={act.busy} error={act.error}
              saveLabel="Save the new figure" onSave={replace} onCancel={() => go('view')} />
          </React.Fragment>
        ))}

        {mode === 'retire' && (
          <React.Fragment>
            <p className="ta-lead">Retiring withdraws this figure. Users stop seeing it and will type their own amount instead. It stays in the history.</p>
            <div className="field">
              <label className="field-label" htmlFor="ta-retire-reason">Reason</label>
              <textarea id="ta-retire-reason" rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            {act.error && <p className="ta-error" role="alert">{act.error}</p>}
            <button type="button" className="btn btn-danger btn-full" disabled={act.busy || !reason.trim()} onClick={() => setConfirm('retire')}>Retire this figure</button>
            <div className="spacer-1" />
            <button type="button" className="btn btn-ghost btn-full" onClick={() => go('view')}>Back</button>
          </React.Fragment>
        )}

        {mode === 'history' && (
          <React.Fragment>
            <FigureHistory id={row.id} />
            <div className="spacer-2" />
            <button type="button" className="btn btn-ghost btn-full" onClick={() => go('view')}>Back</button>
          </React.Fragment>
        )}
      </Sheet>
      <ConfirmSheet open={confirm === 'retire'} onClose={() => setConfirm(null)} onConfirm={retire}
        title="Retire this figure?" confirmLabel={act.busy ? 'Retiring…' : 'Retire'}
        message={`${figureTitle(row)} in ${row.destination_name} will no longer be shown to users. A retired figure cannot be brought back; you would enter it again.`} />
      <ConfirmSheet open={confirm === 'accept'} onClose={() => setConfirm(null)} onConfirm={verify} tone="primary"
        title="Accept this figure?" confirmLabel={act.busy ? 'Saving…' : 'Accept'}
        message="Users will start seeing this figure, and the figure it replaces will be retired. This cannot be undone." />
    </React.Fragment>
  );
}

/** Published figures: filter, open one, check it, replace it or retire it. */
export function Figures({ toast, lookups, initial }) {
  const [dest, setDest] = useState(initial?.destination || '');
  const [cat, setCat] = useState('');
  const [status, setStatus] = useState(initial?.status || '');
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);
  const list = usePaged('benchmarks', { destination_id: dest, category: cat, status });
  const add = useAction(toast);

  const create = async (fileRow) => {
    const res = await add.run(() => adminSaveBenchmark(fileRow), savedMessage);
    if (res.ok) { setAdding(false); list.reload(); }
  };

  return (
    <React.Fragment>
      <div className="ta-filters">
        <select aria-label="Place" value={dest} onChange={(e) => setDest(e.target.value)}>
          <option value="">All places</option>
          {lookups.destinations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select aria-label="Category" value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">All categories</option>
          {FIGURE_CATEGORIES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          {FIGURE_STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </div>
      <div className="section-head">
        <h2>{list.loading ? 'Figures' : plural(list.total, 'figure')}</h2>
        <button type="button" onClick={() => { add.clearError(); setAdding(true); }}>Add a figure</button>
      </div>
      <ListState list={list} empty="No figures match. Change the filters, or add a figure from an official page.">
        <div className="list-card">
          {list.rows.map((b) => (
            <button key={b.id} type="button" className="list-row ta-row" onClick={() => setOpen(b)}>
              <span className="list-main">
                <span className="list-title"><b>{figureTitle(b)}</b></span>
                <span className="list-sub">{b.destination_name} · {categoryLabel(b.category)} · {basisLabel(b.basis)}</span>
                <span className="list-sub">{b.source_name} · read on {fmtDay(b.observed_on)}</span>
              </span>
              <span className="ta-side">
                <span className="list-amt">{figureAmount(b) || 'No amount'}</span>
                <span className="ta-unit">{unitWords(b.unit_type)}</span>
                <Pill status={figureStatus(b.verification_status)} />
              </span>
            </button>
          ))}
        </div>
      </ListState>

      {open && <FigureSheet key={open.id} row={open} lookups={lookups} toast={toast} onClose={() => setOpen(null)} onChanged={list.reload} />}
      <Sheet open={adding} onClose={() => setAdding(false)} title="Add a figure">
        <p className="ta-lead">For a figure read from an official page or table. It is saved as unverified until you check it a second time. Figures from SplitPro research are published from readings instead.</p>
        <FigureForm variant="figure" lookups={lookups} busy={add.busy} error={add.error} saveLabel="Save figure" onSave={create} onCancel={() => setAdding(false)} />
      </Sheet>
    </React.Fragment>
  );
}
