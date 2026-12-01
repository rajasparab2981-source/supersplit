import React, { useRef, useState } from 'react';
import { unitsFor } from '../admin/format';
import { Sheet } from '../../ui/primitives';
import { ASSUMPTIONS } from '../engine/assumptions';
import { OVERRIDE_LIMITS } from '../engine/estimate';
import * as w from '../engine/wording';
import { overrideFor, withAssumption, withOverride, withoutOverride } from './form';
import { STYLE_LABELS, categoryTitle, factorNames, inr, lineFormula, linesByCategory, unitWords } from './format';
import { Choice, Field, MoneyInput, StepNav, WholeInput } from './parts';
import { LineRow, TotalCard } from './StepResult';

const STYLE_OPTIONS = ['budget', 'comfort', 'luxury'].map((value) => ({ value, label: STYLE_LABELS[value] }));
const BENCHMARK_CATEGORIES = ['accommodation', 'food', 'local_transport', 'activities', 'entry_levy', 'insurance', 'connectivity', 'misc'];
/** Lines that are the same figure in every style: an edit to one is offered for all three by default. */
const sharedByDefault = (base) => !base || base.status === 'user' || ['getting_there', 'visa', 'shopping'].includes(base.category);
const title = (name, fallback) => { const t = name ? name[1] : fallback; return t.charAt(0).toUpperCase() + t.slice(1); };

/** The editor for one line. Every change is applied at once, so the total behind the sheet is always current. */
function LineEditor({ line, base, edit, onChange, onReset }) {
  const [mode, setMode] = useState(edit?.fixedTotalMinor != null ? 'fixed_total' : edit?.unitType || '');
  const hasBenchmark = base?.status === 'benchmark' && base.totalMinor != null;
  const o = edit || {};
  const names = factorNames(line.unitType);
  const notNeeded = o.notNeeded === true;
  const fixed = mode === 'fixed_total';
  const price = fixed ? o.fixedTotalMinor ?? null : o.unitMinor ?? null;

  // Where there is no published figure, the user says what their price is for.
  const unitChoices = hasBenchmark ? [] : [
    ...(BENCHMARK_CATEGORIES.includes(line.category)
      ? unitsFor(line.category).filter((u) => line.category !== 'accommodation' || (line.level === 'hostel_dorm_bed') === (u.value === 'per_person_per_night'))
      : []),
    { value: 'fixed_total', label: 'one total for the whole trip' },
  ];
  const setPrice = (v) => onChange(fixed ? { fixedTotalMinor: v, unitMinor: null, unitType: null } : { unitMinor: v, fixedTotalMinor: null, unitType: mode || null });
  const changeMode = (next) => {
    setMode(next);
    if (next === 'fixed_total') onChange({ fixedTotalMinor: price, unitMinor: null, unitType: null });
    else onChange({ unitMinor: price, fixedTotalMinor: null, unitType: next || null });
  };

  return (
    <div className="ta-form">
      <div className="ta-head">
        <p className="ta-amount">{inr(line.totalMinor)}</p>
        <p className="ta-unit">{lineFormula(line) || line.note || w.NO_BENCHMARK}</p>
      </div>
      <div className="note-card te-base">
        {hasBenchmark
          ? <p><b>SplitPro figure:</b> {lineFormula(base)} = {inr(base.totalMinor)}</p>
          : base?.status === 'user'
            ? <p><b>From your preferences:</b> {lineFormula(base)} = {inr(base.totalMinor)}</p>
            : <p><b>No SplitPro figure.</b> {base?.note || w.NO_BENCHMARK}. Type your own below.</p>}
      </div>

      <button type="button" className="list-row te-tick te-lone" role="checkbox" aria-checked={notNeeded} onClick={() => onChange({ notNeeded: !notNeeded })}>
        <span className={`te-box${notNeeded ? ' on' : ''}`} aria-hidden="true" />
        <span className="list-main">
          <span className="list-title ta-wrap">Not needed</span>
          <span className="list-sub ta-wrap">Counts this line as zero. An empty price is never read as zero.</span>
        </span>
      </button>

      {!notNeeded && (
        <React.Fragment>
          {unitChoices.length > 0 && (
            <Field label="Your price is" htmlFor="te-edit-unit">
              <select id="te-edit-unit" className="plain-select" value={mode} onChange={(e) => changeMode(e.target.value)}>
                <option value="">{unitWords(base?.unitType ?? null) || 'the usual unit'}</option>
                {unitChoices.filter((u) => u.value !== base?.unitType).map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
              </select>
            </Field>
          )}
          <Field label={fixed ? 'Your total for this line' : `Your price ${unitWords(line.unitType === 'fixed_total' ? null : line.unitType)}`.trim()} htmlFor="te-edit-price"
            hint={hasBenchmark ? 'Leave empty to keep the SplitPro figure.' : 'Leave empty to leave this line without a figure.'}>
            <MoneyInput id="te-edit-price" value={price} placeholder={hasBenchmark && base.unitPriceMinor != null ? String(base.unitPriceMinor / 100) : 'Your own figure'} onChange={setPrice} />
          </Field>
          {!fixed && (
            <div className="te-three">
              <Field label={title(names.quantity, 'quantity')} htmlFor="te-edit-q">
                <WholeInput id="te-edit-q" value={o.quantity ?? null} min={1} max={OVERRIDE_LIMITS.quantity} placeholder={String(base?.quantity ?? line.quantity)} onChange={(v) => onChange({ quantity: v })} />
              </Field>
              <Field label={title(names.people, 'people')} htmlFor="te-edit-p">
                <WholeInput id="te-edit-p" value={o.people ?? null} min={1} max={OVERRIDE_LIMITS.people} placeholder={String(base?.people ?? line.people)} onChange={(v) => onChange({ people: v })} />
              </Field>
              <Field label={title(names.days, 'days')} htmlFor="te-edit-d">
                <WholeInput id="te-edit-d" value={o.days ?? null} min={1} max={OVERRIDE_LIMITS.days} placeholder={String(base?.days ?? line.days)} onChange={(v) => onChange({ days: v })} />
              </Field>
            </div>
          )}
          {!fixed && <p className="ta-hint">Whole numbers only. Leave one empty to keep the number shown in grey.</p>}
        </React.Fragment>
      )}

      <button type="button" className="list-row te-tick te-lone" role="checkbox" aria-checked={o.allStyles === true} onClick={() => onChange({ allStyles: !(o.allStyles === true) })}>
        <span className={`te-box${o.allStyles === true ? ' on' : ''}`} aria-hidden="true" />
        <span className="list-main">
          <span className="list-title ta-wrap">Apply to all three styles</span>
          <span className="list-sub ta-wrap">Otherwise this change is for the style you are editing only.</span>
        </span>
      </button>

      <div className="ta-actions">
        <button type="button" className="btn btn-ghost btn-full" disabled={!edit} onClick={onReset}>
          {hasBenchmark ? 'Reset to the SplitPro figure' : base?.status === 'user' ? 'Back to the figure from your preferences' : 'Clear my figure'}
        </button>
      </div>
      <div className="spacer-2" />
    </div>
  );
}

/** Step 4: change any line, or the numbers the estimate assumes. Totals follow at once. */
export function StepCustomise({ form, setForm, doc, result, baseResult, onBack, onNext }) {
  const style = result.chosenStyle;
  const est = result.styles[style];
  const [editing, setEditing] = useState(null);   // the key of the line being edited
  const before = useRef(null);                     // the edits as they were when the sheet opened, for Cancel
  const line = editing ? est.lines.find((l) => l.key === editing) || null : null;
  const base = editing ? baseResult?.styles[style].lines.find((l) => l.key === editing) || null : null;
  const edit = editing ? overrideFor(form, style, editing) : null;

  const open = (l) => { before.current = form.overrides; setEditing(l.key); };
  const cancel = () => { const saved = before.current; if (saved) setForm((f) => ({ ...f, overrides: saved })); setEditing(null); };
  const change = (patch) => setForm((f) => {
    const current = overrideFor(f, style, editing);
    const next = { ...(current || (sharedByDefault(base) ? { allStyles: true } : {})), ...patch };
    // An edit for all three styles replaces any single-style edit of the same line.
    return withOverride(next.allStyles ? withoutOverride(f, editing) : f, style, editing, next);
  });
  const reset = () => setForm((f) => withoutOverride(f, editing));

  const assumptions = result.assumptions;

  return (
    <React.Fragment>
      <div className="field">
        <span className="field-label">Style you are editing</span>
        <Choice label="Style to edit" value={style} options={STYLE_OPTIONS} onChange={(v) => setForm((f) => ({ ...f, travelStyle: v }))} />
      </div>
      <TotalCard result={result} est={est} />
      <p className="ta-hint">Tap a line to change its price, quantity, people or days. Your own figures are labelled as yours.</p>

      {linesByCategory(est).map((g) => (
        <React.Fragment key={g.category}>
          <p className="ta-group te-cat"><span>{categoryTitle(g.category)}</span><span>{inr(g.total)}</span></p>
          <div className="list-card">
            {g.lines.map((l) => <LineRow key={l.key} line={l} sources={doc.sources} onEdit={open} />)}
          </div>
        </React.Fragment>
      ))}
      <div className="ta-kvs">
        <div className="ta-kv"><span className="ta-kv-label">Subtotal</span><span className="ta-kv-value">{inr(est.subtotalMinor)}</span></div>
        <div className="ta-kv"><span className="ta-kv-label te-wide">{w.contingencyLine(est.contingencyPct)}</span><span className="ta-kv-value">{inr(est.contingencyMinor)}</span></div>
      </div>

      {assumptions.length > 0 && (
        <React.Fragment>
          <div className="section-head"><h2>Assumptions</h2></div>
          <p className="ta-hint te-lead">These numbers are SplitPro's assumptions, not sourced data. Change any of them; leave one empty to go back to the default.</p>
          {assumptions.map((a) => {
            const def = ASSUMPTIONS[a.key];
            return (
              <Field key={a.key} label={a.label} htmlFor={`te-as-${a.key}`}>
                <WholeInput id={`te-as-${a.key}`} value={form.assumptions[a.key] ?? null} min={def.min} max={def.max}
                  placeholder={def.value === 'all' ? 'All travellers' : String(def.value)} onChange={(v) => setForm((f) => withAssumption(f, a.key, v))} />
              </Field>
            );
          })}
        </React.Fragment>
      )}

      <StepNav onBack={onBack} backLabel="Back to the estimate" onNext={onNext} nextLabel="Next: create trip" />

      <Sheet open={!!line} onClose={cancel} title={line?.label || 'Edit line'} onSave={() => setEditing(null)} saveLabel="Done">
        {line && <LineEditor key={line.key} line={line} base={base} edit={edit} onChange={change} onReset={reset} />}
      </Sheet>
    </React.Fragment>
  );
}
