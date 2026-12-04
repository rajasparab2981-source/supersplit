import React, { useCallback, useEffect, useRef, useState } from 'react';
import { adminList } from '../data';
import { friendlyError } from './format';

/**
 * One list from the cost data, 100 at a time. Returns the rows so far, the
 * total, and reload / more. A slow answer to an older question is ignored.
 */
export function usePaged(kind, filter, enabled = true) {
  const key = JSON.stringify(filter || {});
  const [state, setState] = useState({ rows: [], total: 0, page: 0, loading: enabled, loadingMore: false, error: null });
  const seq = useRef(0);
  const load = useCallback(async (page) => {
    const mine = ++seq.current;
    setState((s) => (page === 1 ? { ...s, loading: true, error: null } : { ...s, loadingMore: true, error: null }));
    try {
      const res = await adminList(kind, JSON.parse(key), page);
      if (mine !== seq.current) return;
      setState((s) => ({
        rows: page === 1 ? res.rows || [] : [...s.rows, ...(res.rows || [])],
        total: Number(res.total) || 0, page, loading: false, loadingMore: false, error: null,
      }));
    } catch (e) {
      if (mine !== seq.current) return;
      setState((s) => ({ ...s, loading: false, loadingMore: false, error: friendlyError(e) }));
    }
  }, [kind, key]);
  useEffect(() => {
    if (enabled) load(1);
    return () => { seq.current++; };
  }, [load, enabled]);
  return {
    ...state,
    hasMore: state.rows.length < state.total,
    reload: () => load(1),
    more: () => load(state.page + 1),
  };
}

/** Loads one thing when the screen opens. Returns { data, loading, error, reload }. */
export function useLoad(fn, deps = []) {
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const seq = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(async () => {
    const mine = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await fn();
      if (mine === seq.current) setState({ data, loading: false, error: null });
    } catch (e) {
      if (mine === seq.current) setState((s) => ({ ...s, loading: false, error: friendlyError(e) }));
    }
  }, deps);
  useEffect(() => { run(); return () => { seq.current++; }; }, [run]);
  return { ...state, reload: run };
}

/** Runs one change: shows a busy state, a success toast, or the reason it was refused. Returns true when it worked. */
export function useAction(toast) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = useCallback(async (fn, done) => {
    setBusy(true);
    setError(null);
    try {
      const result = await fn();
      const message = typeof done === 'function' ? done(result) : done;
      if (message) toast(message, 'success');
      return { ok: true, result };
    } catch (e) {
      const message = friendlyError(e);
      setError(message);
      toast(message, 'error');
      return { ok: false, error: e };
    } finally {
      setBusy(false);
    }
  }, [toast]);
  return { busy, error, run, clearError: () => setError(null) };
}

export function Skeleton({ rows = 3 }) {
  return (
    <div aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skel skel-card" />)}
    </div>
  );
}

export function Problem({ message, onRetry }) {
  return (
    <div className="note-card ta-problem" role="alert">
      <p><b>That did not work.</b> {message}</p>
      {onRetry && <button type="button" className="btn btn-ghost" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function Empty({ children }) {
  return <p className="ta-empty">{children}</p>;
}

/** The loading, failed and empty states of a list; renders children only when there is something to show. */
export function ListState({ list, empty, children, skeleton = 3 }) {
  if (list.loading && list.rows.length === 0) return <Skeleton rows={skeleton} />;
  if (list.error && list.rows.length === 0) return <Problem message={list.error} onRetry={list.reload} />;
  if (list.rows.length === 0) return <Empty>{empty}</Empty>;
  return (
    <React.Fragment>
      {children}
      {list.error && <Problem message={list.error} onRetry={list.hasMore ? list.more : list.reload} />}
      {list.hasMore && !list.error && (
        <button type="button" className="btn btn-ghost btn-full ta-more" disabled={list.loadingMore} onClick={list.more}>
          {list.loadingMore ? 'Loading…' : `Load more (${list.rows.length} of ${list.total} shown)`}
        </button>
      )}
    </React.Fragment>
  );
}

export function Pill({ status }) {
  return <span className={`pill ${status.tone}`}>{status.label}</span>;
}

/** A label and its value on one line of a detail sheet. Nothing is shown for an empty value. */
export function KV({ label, children }) {
  if (children == null || children === '' || children === false) return null;
  return (
    <div className="ta-kv">
      <span className="ta-kv-label">{label}</span>
      <span className="ta-kv-value">{children}</span>
    </div>
  );
}

/** A page address, shown as a link that opens in a new tab. */
export function PageLink({ url }) {
  if (!url) return null;
  return /^https:\/\//.test(url)
    ? <a className="ta-link" href={url} target="_blank" rel="noopener noreferrer">{url}</a>
    : <span>{url}</span>;
}

/** Internal reference numbers, tucked away. */
export function Details({ items }) {
  const shown = items.filter(([, v]) => v != null && v !== '');
  if (shown.length === 0) return null;
  return (
    <details className="ta-details">
      <summary>Details</summary>
      {shown.map(([k, v]) => <p key={k}><span>{k}</span> <code>{String(v)}</code></p>)}
    </details>
  );
}

/** A timestamp in the device's own time zone: "30 Nov 2026, 14:05". */
export function fmtWhen(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** A two-way choice drawn as the app's segmented control. */
export function YesNo({ value, onChange, yes = 'Yes', no = 'No', label }) {
  return (
    <div className="seg two" role="group" aria-label={label}>
      <button type="button" aria-pressed={value === true} onClick={() => onChange(true)}>{yes}</button>
      <button type="button" aria-pressed={value === false} onClick={() => onChange(false)}>{no}</button>
    </div>
  );
}

/**
 * A form drawn from a list of field descriptions:
 *   { key, label, type?: text | decimal | whole | date | select | area | yesno, options?, placeholder?, hint?,
 *     maxLength?, readOnly?, yes?, no? }
 * Values are kept as text (yes/no as true/false).
 */
export function Fields({ defs, values, onChange, idPrefix }) {
  return defs.map((d) => {
    const id = `${idPrefix}-${d.key}`;
    const v = values[d.key];
    const set = (next) => onChange({ ...values, [d.key]: next });
    let control;
    if (d.readOnly) {
      control = <p className="ta-readonly" id={id}>{d.display != null ? d.display : (v === '' || v == null ? 'None' : String(v))}</p>;
    } else if (d.type === 'select') {
      control = (
        <select id={id} value={v ?? ''} onChange={(e) => set(e.target.value)}>
          {d.blank != null && <option value="">{d.blank}</option>}
          {(d.options || []).map((o) => <option key={o.value} value={o.value} disabled={!!o.disabled}>{o.label}</option>)}
        </select>
      );
    } else if (d.type === 'area') {
      control = <textarea id={id} rows={3} maxLength={d.maxLength} value={v ?? ''} placeholder={d.placeholder} onChange={(e) => set(e.target.value)} />;
    } else if (d.type === 'yesno') {
      control = <YesNo value={v === true} onChange={set} yes={d.yes} no={d.no} label={d.label} />;
    } else {
      control = (
        <input id={id} type={d.type === 'date' ? 'date' : 'text'} value={v ?? ''} maxLength={d.maxLength}
          inputMode={d.type === 'decimal' ? 'decimal' : d.type === 'whole' ? 'numeric' : undefined}
          placeholder={d.placeholder ?? (d.type === 'decimal' ? '0.00' : undefined)}
          autoCapitalize={d.plain ? 'none' : undefined} autoCorrect={d.plain ? 'off' : undefined} spellCheck={d.plain ? false : undefined}
          onChange={(e) => set(e.target.value)} />
      );
    }
    return (
      <div className="field" key={d.key}>
        <label className="field-label" htmlFor={id}>{d.label}</label>
        {control}
        {d.hint && <p className="ta-hint">{d.hint}</p>}
      </div>
    );
  });
}

/** Keeps only the values that were filled in, trimmed, with yes/no as "true"/"false": the shape the database expects. */
export function toFileRow(values, keys) {
  const out = {};
  for (const k of keys) {
    const v = values[k];
    if (typeof v === 'boolean') out[k] = v ? 'true' : 'false';
    else out[k] = v == null ? '' : String(v).trim();
  }
  return out;
}
