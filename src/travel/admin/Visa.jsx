import React, { useEffect, useState } from 'react';
import { Sheet } from '../../ui/primitives';
import { adminSaveVisaInfo, adminVerifyVisaInfo } from '../data';
import { CountryPicker } from './CountryPicker';
import { Details, Fields, KV, ListState, PageLink, Pill, fmtWhen, toFileRow, useAction, usePaged } from './common';
import {
  ENTRIES_OPTIONS, ENTRY_MODE_OPTIONS, LINK_POLICY_OPTIONS, entriesLabel, entryModeLabel, figureStatus, fmtDay, formatAmount,
  isDecimal, isHttpsOrEmpty, linkPolicyLabel, plural,
} from './format';

const VISA_KEYS = ['destination_country', 'passport_country', 'entry_mode', 'visa_type', 'fee', 'processing_fee', 'other_mandatory_fee',
  'other_mandatory_fee_label', 'fee_currency', 'has_unquantified_extra', 'unquantified_extra_label', 'stay_days', 'entries',
  'validity_note', 'conditional', 'conditions_note', 'free_form_note', 'valid_from', 'valid_until', 'source_slug',
  'official_source_url', 'source_owner', 'link_policy', 'internal_notes', 'is_default'];
const YES_NO = ['has_unquantified_extra', 'conditional', 'is_default'];

const feeText = (amount, currency) => (amount == null || amount === '' ? 'Not stated' : Number(amount) === 0 ? 'Stated as free' : formatAmount(amount, currency));
const validity = (v) => [v.valid_from ? `from ${fmtDay(v.valid_from)}` : '', v.valid_until ? `until ${fmtDay(v.valid_until)}` : '']
  .filter(Boolean).join(' ') || 'No start or end date set';

function startValues(row) {
  const v = {};
  for (const k of VISA_KEYS) v[k] = YES_NO.includes(k) ? !!(row && row[k]) : row && row[k] != null ? String(row[k]) : '';
  if (!row) Object.assign(v, { passport_country: 'IN', entry_mode: 'e_visa' });
  return v;
}

function VisaForm({ row, lookups, busy, error, onSave, onCancel }) {
  const [v, setV] = useState(() => startValues(row));
  const [country, setCountry] = useState(row ? { code: row.destination_country, name: row.destination_country_name } : null);
  const editing = !!row;

  const defs = [
    editing
      ? { key: 'passport_country', label: 'Passport', readOnly: true }
      : { key: 'passport_country', label: 'Passport (two-letter country code)', maxLength: 2, plain: true, hint: 'IN for Indian passport holders.' },
    { key: 'entry_mode', label: 'How a tourist enters', type: 'select', options: ENTRY_MODE_OPTIONS },
    editing
      ? { key: 'visa_type', label: 'Name of the visa', readOnly: true }
      : { key: 'visa_type', label: 'Name of the visa (optional)', maxLength: 120, hint: 'As the official page names it.' },
    { key: 'fee', label: 'Government fee', type: 'decimal', hint: 'Leave empty when the page does not state a fee. Enter 0 when the page says it is free. Include any tax the page adds.' },
    { key: 'processing_fee', label: 'Processing fee (optional)', type: 'decimal' },
    { key: 'other_mandatory_fee', label: 'Other charge everyone must pay (optional)', type: 'decimal' },
    { key: 'other_mandatory_fee_label', label: 'What that other charge is', maxLength: 120 },
    { key: 'fee_currency', label: 'Currency of the fees', maxLength: 3, plain: true, placeholder: 'Three letters' },
    { key: 'has_unquantified_extra', label: 'Is there a compulsory cost whose amount is not published?', type: 'yesno' },
    { key: 'unquantified_extra_label', label: 'What that cost is', maxLength: 160 },
    { key: 'stay_days', label: 'Days a visitor may stay (optional)', type: 'whole', maxLength: 4 },
    { key: 'entries', label: 'Entries allowed', type: 'select', blank: 'Not stated', options: ENTRIES_OPTIONS },
    { key: 'validity_note', label: 'How long the visa is valid (optional)', maxLength: 300 },
    editing
      ? { key: 'conditional', label: 'Depends on a condition', readOnly: true, display: v.conditional ? 'Yes' : 'No' }
      : { key: 'conditional', label: 'Does this route depend on a condition?', type: 'yesno', hint: 'For example, only for people who hold another country’s visa. A conditional route is shown as a note and never priced.' },
    { key: 'conditions_note', label: 'The condition, in a sentence', type: 'area', maxLength: 400 },
    { key: 'is_default', label: 'Is this the usual route for a tourist?', type: 'yesno', hint: 'When several entries are valid on the same date, this one is priced and the others are listed as alternatives.' },
    { key: 'free_form_note', label: 'Free official forms to fill in before arrival (optional)', maxLength: 300 },
    editing
      ? { key: 'valid_from', label: 'Applies from', readOnly: true, display: fmtDay(v.valid_from) || 'No start date' }
      : { key: 'valid_from', label: 'Applies from (optional)', type: 'date' },
    { key: 'valid_until', label: 'Applies until (optional)', type: 'date' },
    { key: 'source_slug', label: 'Source', type: 'select', blank: 'Choose a source',
      options: lookups.sources.map((s) => ({ value: s.slug, label: s.commercial_use_allowed ? s.name : `${s.name} (not usable)`, disabled: !s.commercial_use_allowed })) },
    { key: 'official_source_url', label: 'Official page address', maxLength: 500, plain: true, placeholder: 'https://' },
    { key: 'source_owner', label: 'Who publishes that page (optional)', maxLength: 160 },
    { key: 'link_policy', label: 'How SplitPro may point to it', type: 'select', blank: 'Same as the source', options: LINK_POLICY_OPTIONS },
    { key: 'internal_notes', label: 'Notes for yourself (optional)', type: 'area', maxLength: 500 },
  ];

  const problems = [];
  if (!country) problems.push('Choose the country being visited.');
  if (!/^[A-Za-z]{2}$/.test(v.passport_country.trim())) problems.push('The passport is a two-letter country code.');
  if (!v.source_slug) problems.push('Choose the source.');
  const fees = ['fee', 'processing_fee', 'other_mandatory_fee'].filter((k) => v[k].trim() !== '');
  if (fees.some((k) => !isDecimal(v[k]))) problems.push('Fees are ordinary numbers such as 0.00, with no currency sign or commas.');
  if (fees.length > 0 && !/^[A-Za-z]{3}$/.test(v.fee_currency.trim())) problems.push('Give the currency of the fees as a three-letter code.');
  if (!isHttpsOrEmpty(v.official_source_url)) problems.push('The page address must start with https://.');
  if (v.stay_days.trim() !== '' && !/^\d{1,4}$/.test(v.stay_days.trim())) problems.push('Days of stay is a whole number.');

  const save = () => {
    const out = toFileRow({ ...v, destination_country: country.code }, VISA_KEYS);
    out.passport_country = out.passport_country.toUpperCase();
    out.fee_currency = out.fee_currency.toUpperCase();
    onSave(out);
  };

  return (
    <div className="ta-form">
      <div className="field">
        <label className="field-label" htmlFor="ta-visa-country">Country being visited</label>
        {editing ? <p className="ta-readonly">{country.name}</p> : <CountryPicker id="ta-visa-country" value={country} onPick={(c) => setCountry({ code: c.code, name: c.name })} />}
      </div>
      <Fields defs={defs} values={v} onChange={setV} idPrefix="ta-visa" />
      {editing && <p className="ta-hint">The country, passport, visa name, condition and start date identify this entry and cannot be changed here. For a different one, add a new entry. Any change sets the entry back to unverified.</p>}
      {problems.length > 0 && <ul className="ta-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {error && <p className="ta-error" role="alert">{error}</p>}
      <button type="button" className="btn btn-primary btn-full" disabled={busy || problems.length > 0} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
      <div className="spacer-1" />
      <button type="button" className="btn btn-ghost btn-full" onClick={onCancel}>Back</button>
    </div>
  );
}

function VisaSheet({ row, lookups, toast, onClose, onChanged }) {
  const [mode, setMode] = useState('view');
  const act = useAction(toast);
  if (!row) return null;
  const retired = row.verification_status === 'retired';
  const verify = async () => {
    const res = await act.run(() => adminVerifyVisaInfo(row.id), 'Marked as checked.');
    if (res.ok) { onChanged(); onClose(); }
  };
  const save = async (fileRow) => {
    const res = await act.run(() => adminSaveVisaInfo(fileRow), 'Visa entry saved. It is unverified until you check it.');
    if (res.ok) { onChanged(); onClose(); }
  };
  return (
    <Sheet open onClose={onClose} title={mode === 'edit' ? 'Edit visa entry' : `${row.destination_country_name}: visa`}>
      {mode === 'view' && (
        <React.Fragment>
          <div className="ta-head">
            <p className="ta-amount">{entryModeLabel(row.entry_mode)}</p>
            <p className="ta-unit">For holders of a {row.passport_country} passport</p>
            <Pill status={figureStatus(row.verification_status)} />
          </div>
          {row.verification_status !== 'verified' && !retired && (
            <div className="note-card"><p>Until this entry is checked, users see the route and the official source but <b>not the fee</b>: it reads “needs confirmation”. The same happens when the last check is more than 60 days old.</p></div>
          )}
          <div className="ta-kvs">
            <KV label="Name of the visa">{row.visa_type}</KV>
            <KV label="Government fee">{feeText(row.fee, row.fee_currency)}</KV>
            <KV label="Processing fee">{feeText(row.processing_fee, row.fee_currency)}</KV>
            <KV label={row.other_mandatory_fee_label || 'Other compulsory charge'}>{row.other_mandatory_fee != null ? feeText(row.other_mandatory_fee, row.fee_currency) : ''}</KV>
            <KV label="A compulsory cost with no published amount">{row.has_unquantified_extra ? row.unquantified_extra_label || 'Yes' : ''}</KV>
            <KV label="Stay allowed">{row.stay_days ? plural(row.stay_days, 'day') : 'Not stated'}</KV>
            <KV label="Entries">{entriesLabel(row.entries)}</KV>
            <KV label="Validity">{row.validity_note}</KV>
            <KV label="Usual route for a tourist">{row.is_default ? 'Yes' : 'No'}</KV>
            <KV label="Depends on a condition">{row.conditional ? row.conditions_note || 'Yes' : 'No'}</KV>
            <KV label="Forms before arrival">{row.free_form_note}</KV>
            <KV label="Applies">{validity(row)}</KV>
            <KV label="Source">{row.source_name}</KV>
            <KV label="Official page"><PageLink url={row.official_source_url} /></KV>
            <KV label="Published by">{row.source_owner}</KV>
            <KV label="How SplitPro may point to it">{linkPolicyLabel(row.link_policy)}</KV>
            <KV label="Last checked">{row.last_verified_at ? fmtWhen(row.last_verified_at) : 'Never'}</KV>
            <KV label="Notes">{row.internal_notes}</KV>
          </div>
          {act.error && <p className="ta-error" role="alert">{act.error}</p>}
          {!retired && (
            <div className="ta-actions">
              <button type="button" className="btn btn-primary btn-full" disabled={act.busy} onClick={verify}>{act.busy ? 'Saving…' : 'Mark as checked'}</button>
              <button type="button" className="btn btn-ghost btn-full" onClick={() => { act.clearError(); setMode('edit'); }}>Edit</button>
            </div>
          )}
          <p className="ta-hint">Mark as checked only after comparing every line above with the official page today.</p>
          <Details items={[['Entry reference', row.id], ['Country code', row.destination_country], ['Source code', row.source_slug]]} />
        </React.Fragment>
      )}
      {mode === 'edit' && <VisaForm row={row} lookups={lookups} busy={act.busy} error={act.error} onSave={save} onCancel={() => setMode('view')} />}
    </Sheet>
  );
}

/** Visa entries, grouped by the country being visited. */
export function Visa({ toast, lookups }) {
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const list = usePaged('visa', { search: term });
  const add = useAction(toast);

  const groups = [];
  for (const v of list.rows) {
    const last = groups[groups.length - 1];
    if (last && last.code === v.destination_country) last.rows.push(v);
    else groups.push({ code: v.destination_country, name: v.destination_country_name, rows: [v] });
  }
  const create = async (fileRow) => {
    const res = await add.run(() => adminSaveVisaInfo(fileRow), 'Visa entry saved. It is unverified until you check it.');
    if (res.ok) { setAdding(false); list.reload(); }
  };

  return (
    <React.Fragment>
      <div className="ta-filters one">
        <input type="search" aria-label="Search visa entries" placeholder="Search by country" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="section-head">
        <h2>{list.loading ? 'Visa entries' : plural(list.total, 'visa entry', 'visa entries')}</h2>
        <button type="button" onClick={() => { add.clearError(); setAdding(true); }}>Add an entry</button>
      </div>
      <ListState list={list} empty="No visa entries match.">
        {groups.map((g) => (
          <React.Fragment key={g.code}>
            <p className="ta-group">{g.name}</p>
            <div className="list-card">
              {g.rows.map((v) => (
                <button key={v.id} type="button" className="list-row ta-row" onClick={() => setOpen(v)}>
                  <span className="list-main">
                    <span className="list-title"><b>{entryModeLabel(v.entry_mode)}</b>{v.conditional ? ' (conditional)' : ''}</span>
                    <span className="list-sub">{v.passport_country} passport{v.visa_type ? ` · ${v.visa_type}` : ''}</span>
                    <span className="list-sub">{validity(v)}</span>
                  </span>
                  <span className="ta-side">
                    <span className="list-amt">{feeText(v.fee, v.fee_currency)}</span>
                    <Pill status={figureStatus(v.verification_status)} />
                  </span>
                </button>
              ))}
            </div>
          </React.Fragment>
        ))}
      </ListState>
      {open && <VisaSheet key={open.id} row={open} lookups={lookups} toast={toast} onClose={() => setOpen(null)} onChanged={list.reload} />}
      <Sheet open={adding} onClose={() => setAdding(false)} title="Add a visa entry">
        <p className="ta-lead">One entry per country, passport, visa name and start date. Enter only what the official page states.</p>
        <VisaForm lookups={lookups} busy={add.busy} error={add.error} onSave={create} onCancel={() => setAdding(false)} />
      </Sheet>
    </React.Fragment>
  );
}
