import React from 'react';
import { levelLabel } from '../admin/format';
import { subcategoriesOf } from '../engine/rows';
import * as w from '../engine/wording';
import { GETTING_THERE_MODES, LEVEL_CHOICES, ROOM_SHARING, prefsProblems, travellersOf, withLevel } from './form';
import { STYLE_LABELS, inr, lineFormula } from './format';
import { Choice, Field, MoneyInput, Problems, StepNav, WholeInput } from './parts';

const STYLE_OPTIONS = ['budget', 'comfort', 'luxury'].map((value) => ({ value, label: STYLE_LABELS[value] }));

/** The attractions SplitPro holds a ticket price for at this destination, one per attraction. */
function attractionsOf(doc) {
  const seen = new Set();
  const out = [];
  for (const b of doc.benchmarks) {
    if (b.category !== 'activities' || b.basis === 'ceiling' || seen.has(b.subcategory)) continue;
    seen.add(b.subcategory);
    out.push({ id: b.id, subcategory: b.subcategory, label: b.label || levelLabel(b.subcategory) });
  }
  return out;
}

/** What the engine currently makes of one line, said under the field that feeds it. */
function LineHint({ est, lineKey }) {
  const line = est?.lines.find((l) => l.key === lineKey);
  if (!line) return null;
  if (line.totalMinor == null) return <p className="ta-hint te-gap">{line.note || w.NO_BENCHMARK}. This line has no figure yet.</p>;
  return <p className="ta-hint">{line.status === 'user' ? `${w.OWN_FIGURE}: ` : 'SplitPro figure: '}{lineFormula(line)} = {inr(line.totalMinor)}</p>;
}

/** Step 2: how the group travels, and the figures only the user knows. */
export function StepPrefs({ form, setForm, doc, result, onBack, onNext }) {
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const style = form.travelStyle;
  const est = result?.styles[style] || null;
  const levels = est?.levels || {};
  const dorm = levels.accommodation === 'hostel_dorm_bed';
  const dayTrip = result ? result.trip.nights === 0 : false;
  const international = doc.destination.country_code !== 'IN';
  const attractions = attractionsOf(doc);
  const picked = new Set(form.activityIds);
  const toggleActivity = (id) => set({ activityIds: picked.has(id) ? form.activityIds.filter((x) => x !== id) : [...form.activityIds, id] });
  const travellers = travellersOf(form);
  const problems = prefsProblems(form);

  // Levels SplitPro holds a figure for at this destination are marked, so the user can pick one that prices.
  const held = (category) => subcategoriesOf(doc, category);
  const levelSelect = (category, id) => (
    <select id={id} className="plain-select" value={levels[category] || ''} onChange={(e) => setForm((f) => withLevel(f, style, category, e.target.value))}>
      {LEVEL_CHOICES[category].map((v) => <option key={v} value={v}>{levelLabel(v)}{held(category).includes(v) ? ' (figure held)' : ''}</option>)}
    </select>
  );

  return (
    <React.Fragment>
      <div className="field">
        <span className="field-label">Travel style</span>
        <Choice label="Travel style" value={style} options={STYLE_OPTIONS} onChange={(v) => set({ travelStyle: v })} />
        <p className="ta-hint">{w.LEVEL_PER_STYLE}</p>
      </div>

      <h3 className="te-group">Stay</h3>
      {dayTrip ? <p className="ta-hint">A day trip has no nights, so there is no stay to price.</p> : (
        <React.Fragment>
          <Field label={`Accommodation level (${STYLE_LABELS[style]})`} htmlFor="te-acc">{levelSelect('accommodation', 'te-acc')}</Field>
          {!dorm && (
            <React.Fragment>
              <Field label="Room sharing" htmlFor="te-sharing" hint={ROOM_SHARING.find((r) => r.value === form.roomSharing)?.hint}>
                <select id="te-sharing" className="plain-select" value={form.roomSharing} onChange={(e) => set({ roomSharing: e.target.value })}>
                  {ROOM_SHARING.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
              </Field>
              <Field label="Number of rooms (optional)" htmlFor="te-rooms" hint="Leave empty to work it out from the room sharing above.">
                <WholeInput id="te-rooms" value={form.rooms} min={1} max={500} placeholder="Worked out for you" onChange={(v) => set({ rooms: v })} />
              </Field>
            </React.Fragment>
          )}
          <Field label={dorm ? 'Your own rate per bed per night (optional)' : 'Your own rate per room per night (optional)'} htmlFor="te-own-night" hint={w.OWN_FIGURE_HINT}>
            <MoneyInput id="te-own-night" value={form.ownNightlyRateMinor} onChange={(v) => set({ ownNightlyRateMinor: v })} />
          </Field>
          <LineHint est={est} lineKey="accommodation" />
        </React.Fragment>
      )}

      <h3 className="te-group">Food</h3>
      <Field label={`Food level (${STYLE_LABELS[style]})`} htmlFor="te-food">{levelSelect('food', 'te-food')}</Field>
      <Field label="Your own food figure per person per day (optional)" htmlFor="te-own-food">
        <MoneyInput id="te-own-food" value={form.ownDailyFoodMinor} onChange={(v) => set({ ownDailyFoodMinor: v })} />
      </Field>
      <LineHint est={est} lineKey="food" />

      <h3 className="te-group">Getting around</h3>
      <Field label={`Local transport (${STYLE_LABELS[style]})`} htmlFor="te-transport">{levelSelect('local_transport', 'te-transport')}</Field>
      <LineHint est={est} lineKey="local_transport" />

      <h3 className="te-group">Activities</h3>
      {attractions.length === 0 ? <p className="ta-hint">No ticket prices are held for this destination yet. You can type an allowance instead.</p> : (
        <div className="list-card" role="group" aria-label="Attractions to include">
          {attractions.map((a) => (
            <button key={a.id} type="button" className="list-row te-tick" role="checkbox" aria-checked={picked.has(a.id)} onClick={() => toggleActivity(a.id)}>
              <span className={`te-box${picked.has(a.id) ? ' on' : ''}`} aria-hidden="true" />
              <span className="list-main"><span className="list-title ta-wrap">{a.label}</span></span>
            </button>
          ))}
        </div>
      )}
      <Field label="Activities allowance per person per day (optional)" htmlFor="te-act-allow" hint="Your own figure, added on top of any attraction you tick.">
        <MoneyInput id="te-act-allow" value={form.activityAllowanceMinor} onChange={(v) => set({ activityAllowanceMinor: v })} />
      </Field>

      <h3 className="te-group">Getting there</h3>
      <p className="ta-hint te-lead">SplitPro does not look up fares. Type what the return journey costs you and it is used in all three styles.</p>
      <Field label="How you travel" htmlFor="te-gt-mode">
        <select id="te-gt-mode" className="plain-select" value={form.gettingThereMode} onChange={(e) => set({ gettingThereMode: e.target.value })}>
          {GETTING_THERE_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </select>
      </Field>
      <button type="button" className="list-row te-tick te-lone" role="checkbox" aria-checked={form.noTravelCost} onClick={() => set({ noTravelCost: !form.noTravelCost })}>
        <span className={`te-box${form.noTravelCost ? ' on' : ''}`} aria-hidden="true" />
        <span className="list-main"><span className="list-title ta-wrap">No travel cost for this trip</span></span>
      </button>
      {!form.noTravelCost && (
        <React.Fragment>
          <Field label="Return fare (your own figure)" htmlFor="te-gt-amount">
            <MoneyInput id="te-gt-amount" value={form.gettingThereMinor} placeholder="For example 12000" onChange={(v) => set({ gettingThereMinor: v })} />
          </Field>
          <div className="field">
            <span className="field-label">This figure is</span>
            <Choice label="What the fare covers" value={form.gettingTherePer} onChange={(v) => set({ gettingTherePer: v })}
              options={[{ value: 'person', label: 'Per person' }, { value: 'group', label: 'For the whole group' }]} />
          </div>
          <LineHint est={est} lineKey="getting_there" />
        </React.Fragment>
      )}

      <h3 className="te-group">Allowances</h3>
      <Field label="Shopping allowance per person, whole trip (optional)" htmlFor="te-shop">
        <MoneyInput id="te-shop" value={form.shoppingMinor} onChange={(v) => set({ shoppingMinor: v })} />
      </Field>
      <details className="te-more">
        <summary>Insurance, SIM and tips</summary>
        <Field label="Travel insurance per person (optional)" htmlFor="te-ins">
          <MoneyInput id="te-ins" value={form.insuranceMinor} onChange={(v) => set({ insuranceMinor: v })} />
        </Field>
        <Field label="SIM and internet per person (optional)" htmlFor="te-sim">
          <MoneyInput id="te-sim" value={form.connectivityMinor} onChange={(v) => set({ connectivityMinor: v })} />
        </Field>
        <Field label="Tips per person (optional)" htmlFor="te-tips">
          <MoneyInput id="te-tips" value={form.tipsMinor} onChange={(v) => set({ tipsMinor: v })} />
        </Field>
      </details>
      <Field label="Contingency (%)" htmlFor="te-cont" hint="A margin for surprises, added on top of every category. Leave empty for 10%.">
        <WholeInput id="te-cont" value={form.contingencyPct} min={0} max={100} placeholder="10" onChange={(v) => set({ contingencyPct: v })} />
      </Field>

      {international && (
        <React.Fragment>
          <h3 className="te-group">Passport</h3>
          <p className="ta-hint te-lead">{w.PASSPORT_WHY}</p>
          <div className="te-stack" role="group" aria-label="Passport">
            {[['IN', 'Indian passport'], ['other', 'Another passport'], ['skip', 'Skip this']].map(([value, label]) => (
              <button key={value} type="button" className={`chip selectable ${form.passportChoice === value ? 'active soft' : ''}`} aria-pressed={form.passportChoice === value}
                onClick={() => set({ passportChoice: form.passportChoice === value ? null : value })}>{label}</button>
            ))}
          </div>
          {form.passportChoice === 'IN' && (
            <Field label="Travellers on this passport" htmlFor="te-pass-n" hint={`Leave empty if all ${travellers} travellers hold it.`}>
              <WholeInput id="te-pass-n" value={form.passportTravellers} min={1} max={Math.max(1, travellers)} placeholder="All" onChange={(v) => set({ passportTravellers: v })} />
            </Field>
          )}
          {(form.passportChoice === 'other' || form.passportChoice === 'skip') && <p className="ta-hint">{w.PASSPORT_NOT_INDIAN}</p>}
        </React.Fragment>
      )}

      <Problems items={problems} />
      <StepNav onBack={onBack} onNext={onNext} nextLabel="See my estimate" nextDisabled={problems.length > 0} />
    </React.Fragment>
  );
}
