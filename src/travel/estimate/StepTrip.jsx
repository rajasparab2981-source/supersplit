import React, { useMemo, useState } from 'react';
import { Skeleton } from '../admin/common';
import { formatMonthYear } from '../engine/dates';
import { tripDays } from '../engine/dates';
import { MAX_TRIP_DAYS } from '../engine/estimate';
import { MONTH_OPTIONS, nextOccurrence, tripProblems, withDestination, yearOptions } from './form';
import { Choice, Field, LoadProblem, Problems, StepNav, WholeInput } from './parts';

const placeLine = (d) => [d.city && d.city !== d.name ? d.city : null, d.region, d.country_name].filter(Boolean).join(', ');

/** Pick one destination from SplitPro's own list by typing part of its name. Nothing else can be typed in. */
function DestinationPicker({ list, value, onPick }) {
  const [q, setQ] = useState('');
  const [searching, setSearching] = useState(false);
  const rows = list.data || [];
  const picked = rows.find((d) => d.id === value) || null;
  const term = q.trim().toLowerCase();
  const matches = useMemo(() => {
    const hit = (d) => [d.name, d.city, d.region, d.country_name].some((t) => (t || '').toLowerCase().includes(term));
    return (term ? rows.filter(hit) : rows).slice(0, 8);
  }, [rows, term]);

  if (list.loading && rows.length === 0) return <Skeleton rows={1} />;
  if (list.problem && rows.length === 0) return <LoadProblem problem={list.problem} onRetry={list.reload} />;
  if (rows.length === 0) return <p className="ta-empty">There are no destinations to estimate yet.</p>;

  if (picked && !searching) {
    return (
      <div className="ta-picked">
        <span><b>{picked.name}</b>{placeLine(picked) ? ` · ${placeLine(picked)}` : ''}</span>
        <button type="button" className="ta-toggle" onClick={() => setSearching(true)}>Change</button>
      </div>
    );
  }
  return (
    <div>
      <input id="te-dest" type="search" value={q} placeholder="Type a place name" autoComplete="off" onChange={(e) => setQ(e.target.value)} />
      <div className="ta-results">
        {matches.length === 0 ? <p className="ta-empty">No destination matches that. Only places SplitPro has cost data for can be estimated.</p> : (
          <div className="list-card">
            {matches.map((d) => (
              <button key={d.id} type="button" className="list-row" onClick={() => { onPick(d.id); setSearching(false); setQ(''); }}>
                <span className="list-main">
                  <span className="list-title"><b>{d.name}</b></span>
                  <span className="list-sub">{placeLine(d)}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      {!term && rows.length > matches.length && <p className="ta-hint">Showing {matches.length} of {rows.length} places. Type to find another.</p>}
    </div>
  );
}

/** Step 1: where from, where to, when, and who. */
export function StepTrip({ form, setForm, today, destinations, onNext, onOpenSaved }) {
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const problems = tripProblems(form);
  // Reminders appear only after a first try at moving on, not before anything is typed.
  const [tried, setTried] = useState(false);
  const len = form.dateMode === 'dates' ? tripDays(form.startDate, form.endDate) : null;
  const monthNumber = Number(form.month.slice(5, 7)) || 1;
  const year = Number(form.month.slice(0, 4)) || Number(today.slice(0, 4));

  return (
    <React.Fragment>
      <Field label="From" htmlFor="te-origin" hint="Where the trip starts. Optional.">
        <input id="te-origin" maxLength={80} placeholder="Your city" value={form.origin} onChange={(e) => set({ origin: e.target.value })} />
      </Field>

      <Field label="Destination" htmlFor="te-dest">
        <DestinationPicker list={destinations} value={form.destinationId} onPick={(id) => setForm((f) => withDestination(f, id))} />
      </Field>

      <div className="field">
        <span className="field-label">When</span>
        <Choice label="How to give the dates" value={form.dateMode} onChange={(v) => set({ dateMode: v })}
          options={[{ value: 'dates', label: 'Exact dates' }, { value: 'month', label: 'Month and days' }]} />
      </div>
      {form.dateMode === 'dates' ? (
        <React.Fragment>
          <div className="two-col">
            <Field label="Start date" htmlFor="te-start">
              <input id="te-start" type="date" value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} />
            </Field>
            <Field label="End date" htmlFor="te-end">
              <input id="te-end" type="date" min={form.startDate || undefined} value={form.endDate} onChange={(e) => set({ endDate: e.target.value })} />
            </Field>
          </div>
          {len && len.days <= MAX_TRIP_DAYS && <p className="ta-hint">{len.days} day{len.days === 1 ? '' : 's'}, {len.nights} night{len.nights === 1 ? '' : 's'}. Arrival and departure days both count.</p>}
        </React.Fragment>
      ) : (
        <React.Fragment>
          <div className="two-col">
            <Field label="Month" htmlFor="te-month">
              <select id="te-month" className="plain-select" value={monthNumber} onChange={(e) => set({ month: nextOccurrence(Number(e.target.value), today) })}>
                {MONTH_OPTIONS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </Field>
            <Field label="Year" htmlFor="te-year">
              <select id="te-year" className="plain-select" value={year} onChange={(e) => set({ month: `${e.target.value}-${form.month.slice(5, 7)}` })}>
                {yearOptions(today).map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Number of days" htmlFor="te-days" hint={`${formatMonthYear(form.month)}. Without exact dates, the 15th is used wherever a date is needed.`}>
            <WholeInput id="te-days" value={form.days} min={1} max={MAX_TRIP_DAYS} placeholder="For example 5" onChange={(v) => set({ days: v })} />
          </Field>
        </React.Fragment>
      )}

      <div className="two-col">
        <Field label="Adults" htmlFor="te-adults">
          <WholeInput id="te-adults" value={form.adults} min={1} max={500} onChange={(v) => set({ adults: v })} />
        </Field>
        <Field label="Children" htmlFor="te-children">
          <WholeInput id="te-children" value={form.children} min={0} max={500} placeholder="0" onChange={(v) => set({ children: v })} />
        </Field>
      </div>

      {tried && <Problems items={problems} />}
      <StepNav onNext={() => (problems.length > 0 ? setTried(true) : onNext())} nextLabel="Next: your preferences" />
      <button type="button" className="btn btn-ghost btn-full te-secondary" onClick={onOpenSaved}>Saved estimates</button>
    </React.Fragment>
  );
}
