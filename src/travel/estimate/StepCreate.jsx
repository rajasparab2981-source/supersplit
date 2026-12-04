import React, { useMemo, useState } from 'react';
import { SECTIONS, estimate } from '../../lib/tripPlan';
import { formatDate, formatMonthYear } from '../engine/dates';
import { HANDOFF_MAX_LINES, buildHandoffPayload, expectedPlannerTotal, handoffSkippedLines } from '../engine/handoff';
import * as w from '../engine/wording';
import { MAX_NAMED_TRAVELLERS, parseTravellerNames } from './form';
import { STYLE_LABELS, headline, inr } from './format';
import { Choice, Field, LoadProblem, Problems, StepNav } from './parts';

const SECTION_LABEL = Object.fromEntries(SECTIONS.map((s) => [s.id, s.label]));

/**
 * Step 5: turn the estimate into a trip with planned budget lines. Shows
 * exactly what will be saved and what will not. Nothing here is an expense.
 */
export function StepCreate({ form, result, groups, memberCounts, premium, busy, problem, onBack, onCreate, onOpenPlan }) {
  const style = result.chosenStyle;
  const est = result.styles[style];
  const { trip } = result;
  const [tripName, setTripName] = useState(`${result.destinationName} trip`.slice(0, 60));
  const [mode, setMode] = useState(groups.length > 0 ? 'existing' : 'new');
  const [groupId, setGroupId] = useState(groups[0]?.id || '');
  const [groupName, setGroupName] = useState('');
  const [others, setOthers] = useState('');
  const [agreed, setAgreed] = useState(false);

  const names = parseTravellerNames(others);
  const options = mode === 'existing' ? { groupId } : { newGroup: { name: groupName.trim(), ...(names.length > 0 ? { members: names } : {}) } };
  // The same builder the real call uses, so what is listed here is what is sent.
  const preview = useMemo(() => {
    let n = 0;
    return buildHandoffPayload(result, style, { estimateId: 'preview', tripId: 'preview', newId: () => `preview-${++n}`, tripName: tripName || 'Trip' });
  }, [result, style, tripName]);
  const skipped = handoffSkippedLines(result, style);
  const planned = preview.lines.reduce((t, l) => t + estimate(l.unit_price_minor, l.quantity, l.people, l.days), 0);

  const problems = [];
  if (!tripName.trim()) problems.push('Give the trip a name.');
  if (mode === 'existing' && !groupId) problems.push('Choose a group.');
  if (mode === 'new' && !groupName.trim()) problems.push('Give the new group a name.');
  if (names.length > MAX_NAMED_TRAVELLERS) problems.push(`Up to ${MAX_NAMED_TRAVELLERS} other travellers can be named here. Add the rest in the group later.`);
  if (preview.lines.length === 0) problems.push(w.NOTHING_TO_SAVE);
  if (preview.lines.length > HANDOFF_MAX_LINES) problems.push(w.tooManyLines(HANDOFF_MAX_LINES));
  if (est.partial && !agreed && preview.lines.length > 0) problems.push('Tick the box above to confirm you want a trip from an incomplete estimate.');

  const members = memberCounts[groupId] || 0;

  return (
    <React.Fragment>
      {!premium && (
        <div className="plan-banner te-premium" role="button" tabIndex={0} onClick={onOpenPlan} onKeyDown={(e) => { if (e.key === 'Enter') onOpenPlan(); }}>
          <span className="plan-star" aria-hidden="true">★</span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span className="plan-title">Creating a trip needs Premium</span>
            <span className="plan-sub">{w.PREMIUM_TO_SAVE} Your estimate is kept on this device while you look.</span>
          </span>
        </div>
      )}

      <Field label="Trip name" htmlFor="te-trip-name">
        <input id="te-trip-name" maxLength={60} value={tripName} onChange={(e) => setTripName(e.target.value)} />
      </Field>

      <div className="field">
        <span className="field-label">Who is going? (group)</span>
        <Choice label="Group" value={mode} onChange={setMode}
          options={[{ value: 'existing', label: 'A group I have' }, { value: 'new', label: 'A new group' }]} />
      </div>
      {mode === 'existing' ? (
        groups.length === 0 ? <p className="ta-hint">You have no groups yet. Choose "A new group".</p> : (
          <Field label="Group" htmlFor="te-group" hint={groupId ? w.groupFit(members, trip.adults, trip.children) : null}>
            <select id="te-group" className="plain-select" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
              {groups.map((g) => <option key={g.id} value={g.id}>{g.emoji} {g.name}</option>)}
            </select>
          </Field>
        )
      ) : (
        <React.Fragment>
          <Field label="New group name" htmlFor="te-group-name">
            <input id="te-group-name" maxLength={40} placeholder="For example Goa friends" value={groupName} onChange={(e) => setGroupName(e.target.value)} />
          </Field>
          <Field label="Other travellers (optional)" htmlFor="te-others" hint={w.NEW_GROUP_MEMBERS}>
            <textarea id="te-others" rows={3} maxLength={2500} placeholder="One name per line" value={others} onChange={(e) => setOthers(e.target.value)} />
          </Field>
          <p className="ta-hint">{w.groupFit(names.length + 1, trip.adults, trip.children)}</p>
        </React.Fragment>
      )}
      <p className="ta-hint">{w.PEOPLE_TAB_LIMITATION}</p>

      <div className="section-head"><h2>What will be saved</h2></div>
      <div className="ta-kvs">
        <div className="ta-kv"><span className="ta-kv-label">Destination</span><span className="ta-kv-value">{preview.trip.destination}</span></div>
        {preview.trip.start_location && <div className="ta-kv"><span className="ta-kv-label">From</span><span className="ta-kv-value">{preview.trip.start_location}</span></div>}
        <div className="ta-kv"><span className="ta-kv-label">Dates</span>
          <span className="ta-kv-value">{preview.trip.start_date ? `${formatDate(preview.trip.start_date)} to ${formatDate(preview.trip.end_date)}` : `None (${formatMonthYear(form.month)}, ${trip.days} days)`}</span></div>
        <div className="ta-kv"><span className="ta-kv-label">Travellers</span><span className="ta-kv-value">{trip.adults} adult{trip.adults === 1 ? '' : 's'}, {trip.children} child{trip.children === 1 ? '' : 'ren'}</span></div>
        <div className="ta-kv"><span className="ta-kv-label">Style</span><span className="ta-kv-value">{STYLE_LABELS[style]}</span></div>
      </div>
      {!preview.trip.start_date && <p className="ta-hint">{w.NO_DATES_SAVED}</p>}
      {style === 'comfort' && <p className="ta-hint">{w.COMFORT_SAVED_AS_STANDARD}</p>}

      <p className="ta-group">Planned budget lines ({preview.lines.length})</p>
      {preview.lines.length === 0 ? <p className="ta-empty">{w.NOTHING_TO_SAVE}</p> : (
        <div className="list-card">
          {preview.lines.map((l) => (
            <div key={l.id} className="list-row ta-row">
              <span className="list-main">
                <span className="list-title ta-wrap">{l.label}</span>
                <span className="list-sub ta-wrap">{SECTION_LABEL[l.section] || l.section} · {inr(l.unit_price_minor)} x {l.quantity} x {l.people} x {l.days} (price x quantity x people x days)</span>
              </span>
              <span className="ta-side"><span className="list-amt">{inr(estimate(l.unit_price_minor, l.quantity, l.people, l.days))}</span></span>
            </div>
          ))}
        </div>
      )}
      <div className="ta-kvs">
        <div className="ta-kv"><span className="ta-kv-label">Planned lines</span><span className="ta-kv-value">{inr(planned)}</span></div>
        <div className="ta-kv"><span className="ta-kv-label">Contingency</span><span className="ta-kv-value">{preview.trip.buffer_pct}% (saved as the plan's buffer, not as a line)</span></div>
        <div className="ta-kv"><span className="ta-kv-label te-wide">{est.partial ? headline(est) : 'Overall budget'}</span>
          <span className="ta-kv-value">{est.partial ? `${inr(expectedPlannerTotal(preview))} (no overall budget is set)` : inr(expectedPlannerTotal(preview))}</span></div>
      </div>

      {skipped.length > 0 && (
        <React.Fragment>
          <p className="ta-group">Not included</p>
          <div className="note-card">
            <ul>{skipped.map((l) => <li key={l.key}>{l.label}: {l.totalMinor == null ? (l.note || w.NO_BENCHMARK) : 'zero, so there is nothing to plan'}</li>)}</ul>
          </div>
        </React.Fragment>
      )}

      {est.partial && preview.lines.length > 0 && (
        <button type="button" className="list-row te-tick te-lone" role="checkbox" aria-checked={agreed} onClick={() => setAgreed(!agreed)}>
          <span className={`te-box${agreed ? ' on' : ''}`} aria-hidden="true" />
          <span className="list-main">
            <span className="list-title ta-wrap">Create the trip anyway</span>
            <span className="list-sub ta-wrap">{w.PARTIAL_HANDOFF}</span>
          </span>
        </button>
      )}
      <p className="ta-hint">{w.PLANNED_ONLY}</p>

      {problem && <LoadProblem problem={problem} />}
      {problem?.kind === 'timeout' && <p className="ta-hint">{w.RETRY_IS_SAFE}</p>}
      <Problems items={problems} />
      <StepNav onBack={onBack} onNext={() => (premium ? onCreate({ tripName: tripName.trim(), ...options }) : onOpenPlan())}
        nextLabel={busy ? 'Creating…' : premium ? 'Create trip' : 'See Premium'} nextDisabled={premium && problems.length > 0} busy={busy} />
    </React.Fragment>
  );
}
