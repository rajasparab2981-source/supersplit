import React, { useState } from 'react';
import { Sheet } from '../../ui/primitives';
import { adminAddObservation, adminPublishBenchmark, adminReviewObservation } from '../data';
import { Details, KV, ListState, PageLink, Pill, fmtWhen, useAction, usePaged } from './common';
import { FigureForm } from './FigureForm';
import {
  appliesLabel, basisLabel, categoryLabel, flagTexts, fmtDay, formatAmount, isThreeReadingsRefusal, levelLabel, plural,
  publishPreview, readingStatus, savedMessage, seasonText, sourceTypeLabel, styleLabel, unitWords,
} from './format';

const readingTitle = (o) => o.label || levelLabel(o.subcategory);
const VIEWS = [['review', 'To review'], ['approved', 'Approved'], ['rejected', 'Rejected']];

function ReadingRow({ o, onOpen, selected, onToggle }) {
  return (
    <div className="list-row ta-row ta-pick">
      {onToggle && (
        <button type="button" className={`ta-check ${selected ? 'on' : ''}`} role="checkbox" aria-checked={selected}
          aria-label={`Select ${readingTitle(o)}`} onClick={() => onToggle(o)} />
      )}
      <button type="button" className="ta-rowbtn" onClick={() => onOpen(o)}>
        <span className="list-main">
          <span className="list-title"><b>{readingTitle(o)}</b></span>
          <span className="list-sub">{o.destination_name} · {categoryLabel(o.category)} · {basisLabel(o.basis)}</span>
          <span className="list-sub">{o.source_name} · read on {fmtDay(o.observed_on)}{o.benchmark_id ? ' · used in a figure' : ''}</span>
        </span>
        <span className="ta-side">
          <span className="list-amt">{formatAmount(o.amount, o.original_currency)}</span>
          <span className="ta-unit">{unitWords(o.unit_type)}</span>
          <Pill status={readingStatus(o.status)} />
        </span>
      </button>
    </div>
  );
}

function ReadingSheet({ row, toast, onClose, onChanged }) {
  const [note, setNote] = useState('');
  const act = useAction(toast);
  if (!row) return null;
  const flags = flagTexts(row.flags);
  const flagged = row.status === 'flagged';
  const decide = async (decision) => {
    const res = await act.run(() => adminReviewObservation(row.id, decision, note.trim()),
      decision === 'approved' ? 'Reading approved.' : 'Reading rejected.');
    if (res.ok) { onChanged(); onClose(); }
  };
  return (
    <Sheet open onClose={onClose} title={readingTitle(row)}>
      <div className="ta-head">
        <p className="ta-amount">{formatAmount(row.amount, row.original_currency)}</p>
        <p className="ta-unit">{unitWords(row.unit_type)}</p>
        <Pill status={readingStatus(row.status)} />
      </div>
      {flags.length > 0 && (
        <div className="note-card">
          <p><b>The checks questioned this reading:</b></p>
          <ul className="ta-problems">{flags.map((f) => <li key={f}>{f}</li>)}</ul>
        </div>
      )}
      <div className="ta-kvs">
        <KV label="Place">{row.destination_name}</KV>
        <KV label="Category">{categoryLabel(row.category)}</KV>
        <KV label="Level">{levelLabel(row.subcategory)}</KV>
        <KV label="Name">{row.label}</KV>
        <KV label="Kind of figure">{basisLabel(row.basis)}</KV>
        <KV label="Low end">{formatAmount(row.amount_low, row.original_currency)}</KV>
        <KV label="High end">{formatAmount(row.amount_high, row.original_currency)}</KV>
        <KV label="Travel style">{styleLabel(row.travel_style)}</KV>
        <KV label="Applies to">{appliesLabel(row.applies_to)}</KV>
        <KV label="People per room or vehicle">{row.occupancy}</KV>
        <KV label="Season">{seasonText(row.season_from, row.season_to)}</KV>
        <KV label="Source">{row.source_name} ({sourceTypeLabel(row.source_type)})</KV>
        <KV label="Page address"><PageLink url={row.source_url} /></KV>
        <KV label="Read on">{fmtDay(row.observed_on)}</KV>
        <KV label="Table edition">{row.source_edition}</KV>
        <KV label="Row effective from">{fmtDay(row.source_effective_date)}</KV>
        <KV label="Notes">{row.notes}</KV>
        <KV label="Decided on">{fmtWhen(row.reviewed_at)}</KV>
        <KV label="Used in a figure">{row.benchmark_id ? 'Yes' : ''}</KV>
      </div>
      <div className="field" style={{ marginTop: 14 }}>
        <label className="field-label" htmlFor="ta-review-note">
          {flagged ? 'Note (needed to approve a flagged reading: say why it is right)' : 'Note (optional)'}
        </label>
        <textarea id="ta-review-note" rows={2} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      {act.error && <p className="ta-error" role="alert">{act.error}</p>}
      <div className="ta-actions">
        {row.status !== 'approved' && (
          <button type="button" className="btn btn-primary btn-full" disabled={act.busy || (flagged && !note.trim())} onClick={() => decide('approved')}>Approve</button>
        )}
        {row.status !== 'rejected' && (
          <button type="button" className="btn btn-danger btn-full" disabled={act.busy} onClick={() => decide('rejected')}>Reject</button>
        )}
      </div>
      <p className="ta-hint">Approving publishes nothing. A reading that is already part of a figure cannot be decided again until that figure is retired.</p>
      <Details items={[['Reading number', row.id], ['Short code', row.subcategory], ['Figure reference', row.benchmark_id]]} />
    </Sheet>
  );
}

function PublishSheet({ picked, toast, onClose, onDone }) {
  const [label, setLabel] = useState('');
  const [reason, setReason] = useState('');
  const [source, setSource] = useState('');
  const act = useAction(toast);
  const [refused, setRefused] = useState(false);

  const first = picked[0];
  const sources = [...new Map(picked.map((o) => [o.source_slug, o.source_name])).entries()];
  const sameThing = picked.every((o) => ['destination_id', 'category', 'subcategory', 'unit_type', 'travel_style', 'applies_to', 'basis',
    'original_currency', 'season_from', 'season_to'].every((k) => (o[k] ?? '') === (first[k] ?? '')));
  const preview = publishPreview(picked.map((o) => o.amount));
  const ceiling = first.basis === 'ceiling';
  const research = picked.some((o) => o.source_type === 'operator_research');
  const pages = new Set(picked.map((o) => (o.source_url || '').trim()).filter(Boolean)).size;
  const tooFew = research && (picked.length < 3 || pages < 3);

  const publish = async () => {
    setRefused(false);
    const p = { observation_ids: picked.map((o) => Number(o.id)) };
    if (label.trim()) p.label = label.trim();
    if (reason.trim()) p.override_reason = reason.trim();
    if (sources.length > 1 && source) p.source_slug = source;
    const res = await act.run(() => adminPublishBenchmark(p), savedMessage);
    if (res.ok) { onDone(); onClose(); } else setRefused(isThreeReadingsRefusal(res.error));
  };

  return (
    <Sheet open onClose={onClose} title="Publish as a figure">
      <p className="ta-lead">{plural(picked.length, 'approved reading')} for <b>{readingTitle(first)}</b> in {first.destination_name}, {unitWords(first.unit_type)}.</p>
      {!sameThing && (
        <div className="note-card"><p><b>These readings do not describe the same thing.</b> The place, category, level, unit, style, who it applies to, kind of figure, currency and season must all match. Go back and change the selection.</p></div>
      )}
      {sameThing && preview && (
        <div className="list-card">
          {!ceiling && <div className="list-row"><span className="list-main"><span className="list-title">Low</span><span className="list-sub">The lowest reading</span></span><span className="list-amt">{formatAmount(preview.low, first.original_currency)}</span></div>}
          {!ceiling && <div className="list-row"><span className="list-main"><span className="list-title"><b>Middle</b></span><span className="list-sub">The figure used in estimates</span></span><span className="list-amt">{formatAmount(preview.middle, first.original_currency)}</span></div>}
          <div className="list-row"><span className="list-main"><span className="list-title">{ceiling ? 'Maximum' : 'High'}</span><span className="list-sub">The highest reading</span></span><span className="list-amt">{formatAmount(preview.high, first.original_currency)}</span></div>
        </div>
      )}
      {(tooFew || refused) && (
        <div className="note-card">
          <p><b>SplitPro research needs three readings.</b> A figure from SplitPro's own research can only be published from at least three approved readings taken from three different pages, each with its own page address. You have {plural(picked.length, 'reading')} from {plural(pages, 'page')}. Until then they stay as readings and nothing is published.</p>
        </div>
      )}
      {sources.length > 1 && (
        <div className="field" style={{ marginTop: 14 }}>
          <label className="field-label" htmlFor="ta-pub-source">These readings come from more than one source. Which one should the figure name?</label>
          <select id="ta-pub-source" value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">Choose a source</option>
            {sources.map(([slug, name]) => <option key={slug} value={slug}>{name}</option>)}
          </select>
        </div>
      )}
      <div className="field" style={{ marginTop: 14 }}>
        <label className="field-label" htmlFor="ta-pub-label">Name shown to users (optional)</label>
        <input id="ta-pub-label" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} />
      </div>
      <div className="field">
        <label className="field-label" htmlFor="ta-pub-reason">Reason, if the checks question it (optional)</label>
        <textarea id="ta-pub-reason" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      <p className="ta-hint">The figure arrives unverified and replaces the current one for the same thing, if there is one. If a check questions it, it is held for review and the current figure stays.</p>
      {act.error && !refused && <p className="ta-error" role="alert">{act.error}</p>}
      <button type="button" className="btn btn-primary btn-full" disabled={act.busy || !sameThing || tooFew || (sources.length > 1 && !source)} onClick={publish}>
        {act.busy ? 'Publishing…' : 'Publish'}
      </button>
    </Sheet>
  );
}

/** Raw readings: review them, then publish approved ones as a figure. */
export function Readings({ toast, lookups }) {
  const [view, setView] = useState('review');
  const [dest, setDest] = useState('');
  const [open, setOpen] = useState(null);
  const [picked, setPicked] = useState([]);
  const [publishing, setPublishing] = useState(false);
  const [adding, setAdding] = useState(false);
  const flagged = usePaged('observations', { destination_id: dest, status: 'flagged' }, view === 'review');
  const pending = usePaged('observations', { destination_id: dest, status: 'pending' }, view === 'review');
  const other = usePaged('observations', { destination_id: dest, status: view }, view !== 'review');
  const add = useAction(toast);

  const reloadAll = () => { setPicked([]); if (view === 'review') { flagged.reload(); pending.reload(); } else other.reload(); };
  const toggle = (o) => setPicked((p) => (p.some((x) => x.id === o.id) ? p.filter((x) => x.id !== o.id) : [...p, o]));
  const create = async (fileRow) => {
    const res = await add.run(() => adminAddObservation(fileRow), 'Reading recorded. It is waiting for review.');
    if (res.ok) { setAdding(false); reloadAll(); }
  };

  return (
    <React.Fragment>
      <div className="seg" role="group" aria-label="Show readings">
        {VIEWS.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={view === id} onClick={() => { setView(id); setPicked([]); }}>{label}</button>
        ))}
      </div>
      <div className="ta-filters one">
        <select aria-label="Place" value={dest} onChange={(e) => { setDest(e.target.value); setPicked([]); }}>
          <option value="">All places</option>
          {lookups.destinations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </div>

      {view === 'review' && (
        <React.Fragment>
          <div className="section-head">
            <h2>Flagged by the checks</h2>
            <button type="button" onClick={() => { add.clearError(); setAdding(true); }}>Add a reading</button>
          </div>
          <ListState list={flagged} empty="No flagged readings." skeleton={1}>
            <div className="list-card">{flagged.rows.map((o) => <ReadingRow key={o.id} o={o} onOpen={setOpen} />)}</div>
          </ListState>
          <div className="section-head"><h2>Waiting for a decision</h2></div>
          <ListState list={pending} empty="Nothing is waiting. New readings appear here when they are recorded or imported." skeleton={2}>
            <div className="list-card">{pending.rows.map((o) => <ReadingRow key={o.id} o={o} onOpen={setOpen} />)}</div>
          </ListState>
        </React.Fragment>
      )}

      {view !== 'review' && (
        <React.Fragment>
          <div className="section-head"><h2>{other.loading ? 'Readings' : plural(other.total, 'reading')}</h2></div>
          {view === 'approved' && <p className="muted-note">Tick the readings that describe the same thing, then publish them as one figure.</p>}
          <ListState list={other} empty={view === 'approved' ? 'No approved readings yet.' : 'No rejected readings.'}>
            <div className="list-card">
              {other.rows.map((o) => (
                <ReadingRow key={o.id} o={o} onOpen={setOpen} selected={picked.some((x) => x.id === o.id)} onToggle={view === 'approved' ? toggle : null} />
              ))}
            </div>
          </ListState>
          {view === 'approved' && picked.length > 0 && (
            <div className="ta-bar">
              <button type="button" className="btn btn-primary btn-full" onClick={() => setPublishing(true)}>Publish as a figure ({picked.length})</button>
            </div>
          )}
        </React.Fragment>
      )}

      {open && <ReadingSheet key={open.id} row={open} toast={toast} onClose={() => setOpen(null)} onChanged={reloadAll} />}
      {publishing && picked.length > 0 && <PublishSheet picked={picked} toast={toast} onClose={() => setPublishing(false)} onDone={reloadAll} />}
      <Sheet open={adding} onClose={() => setAdding(false)} title="Add a reading">
        <p className="ta-lead">One price read from one page, as a visitor sees it. It waits for review and publishes nothing by itself.</p>
        <FigureForm variant="reading" lookups={lookups} busy={add.busy} error={add.error} saveLabel="Save reading" onSave={create} onCancel={() => setAdding(false)} />
      </Sheet>
    </React.Fragment>
  );
}
