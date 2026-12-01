import React, { useEffect, useRef, useState } from 'react';
import { STEPS, parseRupees, parseWhole, rupeeText } from './form';

/** True while the browser says it has a connection. */
export function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}

/**
 * A rupee amount. Holds what was typed; hands back whole paise, or null for an
 * empty or unreadable field (never zero by accident).
 */
export function MoneyInput({ id, value, onChange, placeholder = 'Optional', label }) {
  const [text, setText] = useState(rupeeText(value));
  const last = useRef(value ?? null);
  useEffect(() => {
    if ((value ?? null) !== last.current) { last.current = value ?? null; setText(rupeeText(value)); }
  }, [value]);
  const bad = !parseRupees(text).ok;
  const change = (e) => {
    const t = e.target.value;
    setText(t);
    const parsed = parseRupees(t);
    const next = parsed.ok ? parsed.minor : null;
    last.current = next;
    onChange(next);
  };
  return (
    <React.Fragment>
      <div className={`te-money${bad ? ' bad' : ''}`}>
        <span aria-hidden="true">₹</span>
        <input id={id} type="text" inputMode="decimal" autoComplete="off" maxLength={15} value={text} placeholder={placeholder}
          aria-label={label} aria-invalid={bad || undefined} onChange={change} />
      </div>
      {bad && <p className="te-bad" role="alert">Type an amount in rupees, like 2500 or 2500.50.</p>}
    </React.Fragment>
  );
}

/** A whole number inside a range. Hands back the number, or null for an empty or unreadable field. */
export function WholeInput({ id, value, onChange, min = 0, max = 999, placeholder, label }) {
  const [text, setText] = useState(value == null ? '' : String(value));
  const last = useRef(value ?? null);
  useEffect(() => {
    if ((value ?? null) !== last.current) { last.current = value ?? null; setText(value == null ? '' : String(value)); }
  }, [value]);
  const bad = !parseWhole(text, min, max).ok;
  const change = (e) => {
    const t = e.target.value;
    setText(t);
    const parsed = parseWhole(t, min, max);
    const next = parsed.ok ? parsed.value : null;
    last.current = next;
    onChange(next);
  };
  return (
    <React.Fragment>
      <input id={id} type="text" inputMode="numeric" autoComplete="off" maxLength={7} value={text} placeholder={placeholder}
        aria-label={label} aria-invalid={bad || undefined} className={bad ? 'te-input-bad' : undefined} onChange={change} />
      {bad && <p className="te-bad" role="alert">Type a whole number from {min} to {max}.</p>}
    </React.Fragment>
  );
}

/** "Step 2 of 5" with the step's name, a progress bar, and the earlier steps as links back. */
export function StepHead({ step, onGo }) {
  return (
    <div className="te-steps">
      <p className="te-step-count">Step {step} of {STEPS.length}</p>
      <h2 className="te-step-title">{STEPS[step - 1]}</h2>
      <div className="te-progress" role="progressbar" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={step} aria-label={`Step ${step} of ${STEPS.length}`}>
        {STEPS.map((name, i) => (
          <button key={name} type="button" className={i + 1 < step ? 'done' : i + 1 === step ? 'now' : ''} disabled={i + 1 >= step}
            aria-label={i + 1 < step ? `Back to step ${i + 1}: ${name}` : `Step ${i + 1}: ${name}`} onClick={() => onGo(i + 1)} />
        ))}
      </div>
    </div>
  );
}

/** A labelled field with an optional hint under it. */
export function Field({ label, htmlFor, hint, children }) {
  return (
    <div className="field">
      <label className="field-label" htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && <p className="ta-hint">{hint}</p>}
    </div>
  );
}

/** A choice of a few options, drawn as the app's segmented control. */
export function Choice({ label, value, options, onChange }) {
  return (
    <div className={`seg${options.length === 2 ? ' two' : ''}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

/** What still needs fixing before the step can move on. */
export function Problems({ items }) {
  if (!items || items.length === 0) return null;
  return <ul className="ta-problems" role="status">{items.map((p) => <li key={p}>{p}</li>)}</ul>;
}

/** The Back and Next buttons under a step. */
export function StepNav({ onBack, backLabel = 'Back', onNext, nextLabel = 'Next', nextDisabled, busy }) {
  return (
    <div className="te-nav">
      {onBack && <button type="button" className="btn btn-ghost" onClick={onBack}>{backLabel}</button>}
      {onNext && <button type="button" className="btn btn-primary" disabled={nextDisabled || busy} onClick={onNext}>{nextLabel}</button>}
    </div>
  );
}

/** A plain message with a retry button: offline, timed out, or anything else that stopped a load. */
export function LoadProblem({ problem, onRetry }) {
  return (
    <div className="note-card ta-problem" role="alert">
      <p><b>{problem.kind === 'offline' ? 'No connection.' : problem.kind === 'timeout' ? 'Still waiting.' : 'That did not work.'}</b> {problem.message}</p>
      {onRetry && <button type="button" className="btn btn-ghost" onClick={onRetry}>Try again</button>}
    </div>
  );
}

/** A link that opens in a new tab; only https addresses become links. */
export function OutLink({ url, children }) {
  if (!url || !/^https:\/\//.test(url)) return null;
  return <a className="ta-link" href={url} target="_blank" rel="noopener noreferrer">{children}</a>;
}
