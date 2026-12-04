import React, { useEffect, useState } from 'react';
import { ConfirmSheet, Sheet } from '../../ui/primitives';
import { adminSaveSource } from '../data';
import { Details, Fields, ListState, Pill, toFileRow, useAction, usePaged } from './common';
import {
  LINK_POLICY_OPTIONS, REUSE_OPTIONS, SOURCE_TYPE_OPTIONS, fmtDay, isHttpsOrEmpty, linkPolicyLabel, plural, reuseLabel, slugify,
  sourceTypeLabel,
} from './format';

const SOURCE_KEYS = ['slug', 'name', 'source_type', 'url', 'licence', 'commercial_use_allowed', 'reuse_basis', 'attribution_text',
  'link_policy', 'reliability', 'licence_checked_at', 'notes'];
const RELIABILITY = [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: n === 1 ? '1 (least reliable)' : n === 5 ? '5 (most reliable)' : String(n) }));

export const usable = (s) => !!s.commercial_use_allowed;
const usableStatus = (s) => (usable(s) ? { label: 'Usable', tone: 'ok' } : { label: 'Not usable', tone: 'bad' });

function SourceForm({ row, busy, error, onSave, onCancel }) {
  const editing = !!row;
  const [v, setV] = useState(() => {
    const out = {};
    for (const k of SOURCE_KEYS) out[k] = row && row[k] != null ? String(row[k]) : '';
    out.commercial_use_allowed = row ? usable(row) : true;
    if (!row) Object.assign(out, { source_type: 'official', reuse_basis: 'facts_with_citation', link_policy: 'name_only', reliability: '3' });
    if (out.reuse_basis === 'not_reusable') out.reuse_basis = 'facts_with_citation';
    return out;
  });
  const onChange = (next) => {
    if (!editing && next.name !== v.name && (v.slug === '' || v.slug === slugify(v.name))) next = { ...next, slug: slugify(next.name) };
    setV(next);
  };
  const allowed = v.commercial_use_allowed === true;

  const defs = [
    { key: 'name', label: 'Name of the source', maxLength: 120 },
    editing
      ? { key: 'slug', label: 'Short code', readOnly: true }
      : { key: 'slug', label: 'Short code', maxLength: 60, plain: true, hint: 'Lower-case letters and digits with hyphens. Data files refer to the source by this code; it cannot be changed later.' },
    { key: 'source_type', label: 'Kind of source', type: 'select', options: SOURCE_TYPE_OPTIONS },
    { key: 'url', label: 'Home page address (optional)', maxLength: 500, plain: true, placeholder: 'https://' },
    { key: 'licence', label: 'Licence or terms, in a few words (optional)', maxLength: 200 },
    { key: 'commercial_use_allowed', label: 'May SplitPro use figures from this source?', type: 'yesno', yes: 'Yes, usable', no: 'No, not usable',
      hint: 'Choose No when the terms forbid commercial reuse. Every figure, reading and visa entry that rests on the source is then withdrawn in the same step, and the source can no longer be picked.' },
    ...(allowed ? [{ key: 'reuse_basis', label: 'What allows the reuse', type: 'select', options: REUSE_OPTIONS }] : []),
    { key: 'notes', label: allowed ? 'Notes (optional)' : 'Why it is not usable', type: 'area', maxLength: 500 },
    { key: 'attribution_text', label: 'Credit line to show (optional)', type: 'area', maxLength: 400 },
    { key: 'link_policy', label: 'How SplitPro may point to it', type: 'select', options: LINK_POLICY_OPTIONS },
    { key: 'reliability', label: 'How much you trust it', type: 'select', options: RELIABILITY },
    { key: 'licence_checked_at', label: 'Licence page last read on (optional)', type: 'date', hint: 'It comes up for a re-read about every six months.' },
  ];

  const problems = [];
  if (!v.name.trim()) problems.push('Give the source a name.');
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v.slug.trim()) || v.slug.trim().length < 2) problems.push('The short code needs lower-case letters or digits, with single hyphens between words.');
  if (!isHttpsOrEmpty(v.url)) problems.push('The address must start with https://.');
  if (!allowed && !v.notes.trim()) problems.push('Say why the source is not usable, so the reason is on record.');

  const save = () => {
    const out = toFileRow(v, SOURCE_KEYS);
    if (!allowed) out.reuse_basis = 'not_reusable';
    onSave(out, editing && usable(row) && !allowed);
  };

  return (
    <div className="ta-form">
      <Fields defs={defs} values={v} onChange={onChange} idPrefix="ta-src" />
      {problems.length > 0 && <ul className="ta-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {error && <p className="ta-error" role="alert">{error}</p>}
      <button type="button" className="btn btn-primary btn-full" disabled={busy || problems.length > 0} onClick={save}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Add source'}</button>
      <div className="spacer-1" />
      <button type="button" className="btn btn-ghost btn-full" onClick={onCancel}>Cancel</button>
      {editing && <Details items={[['Source reference', row.id], ['Short code', row.slug]]} />}
    </div>
  );
}

/** Where figures come from, and whether each source may be used. */
export function Sources({ toast, onChanged }) {
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [sheet, setSheet] = useState(null); // null | 'new' | a row
  const [withdraw, setWithdraw] = useState(null); // the values waiting for a yes
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const list = usePaged('sources', { search: term });
  const act = useAction(toast);

  const send = async (fileRow) => {
    const res = await act.run(() => adminSaveSource(fileRow), `${fileRow.name} saved.`);
    setWithdraw(null);
    if (res.ok) { setSheet(null); list.reload(); onChanged(); }
  };
  const save = (fileRow, withdraws) => (withdraws ? setWithdraw(fileRow) : send(fileRow));

  return (
    <React.Fragment>
      <div className="ta-filters one">
        <input type="search" aria-label="Search sources" placeholder="Search sources" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="section-head">
        <h2>{list.loading ? 'Sources' : plural(list.total, 'source')}</h2>
        <button type="button" onClick={() => { act.clearError(); setSheet('new'); }}>Add a source</button>
      </div>
      <ListState list={list} empty="No sources match.">
        <div className="list-card">
          {list.rows.map((s) => (
            <button key={s.id} type="button" className="list-row ta-row" onClick={() => { act.clearError(); setSheet(s); }}>
              <span className="list-main">
                <span className="list-title"><b>{s.name}</b></span>
                <span className="list-sub">{sourceTypeLabel(s.source_type)} · {usable(s) ? reuseLabel(s.reuse_basis) : 'cannot be picked for a figure'}</span>
                <span className="list-sub ta-wrap">
                  {usable(s)
                    ? `${s.licence || 'No licence noted'} · ${linkPolicyLabel(s.link_policy)}${s.licence_checked_at ? ` · licence read ${fmtDay(s.licence_checked_at)}` : ''}`
                    : `Why: ${s.notes || s.licence || 'no reason noted'}`}
                </span>
              </span>
              <span className="ta-side"><Pill status={usableStatus(s)} /></span>
            </button>
          ))}
        </div>
      </ListState>
      <Sheet open={!!sheet} onClose={() => setSheet(null)} title={sheet === 'new' ? 'Add a source' : 'Edit source'}>
        {sheet && <SourceForm key={sheet === 'new' ? 'new' : sheet.id} row={sheet === 'new' ? null : sheet} busy={act.busy} error={act.error} onSave={save} onCancel={() => setSheet(null)} />}
      </Sheet>
      <ConfirmSheet open={!!withdraw} onClose={() => setWithdraw(null)} onConfirm={() => send(withdraw)}
        title="Mark this source as not usable?" confirmLabel={act.busy ? 'Saving…' : 'Mark as not usable'}
        message="Every figure, reading and visa entry that rests on this source is withdrawn straight away, its holidays and climate notes are removed, and users stop seeing them. Marking the source usable again later does not bring any of it back." />
    </React.Fragment>
  );
}
