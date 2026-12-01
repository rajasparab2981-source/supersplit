import React from 'react';
import { entryModeLabel } from '../admin/format';
import { formatDate } from '../engine/dates';
import * as w from '../engine/wording';
import {
  CONFIDENCE_LABELS, STYLE_LABELS, categoryTitle, climateNote, foreign, headline, holidayNote, inr, lineFormula, lineOriginal,
  lineSource, lineTags, linesByCategory, rateLines, upperReferenceSentence,
} from './format';
import { OutLink, StepNav } from './parts';

const STYLES = ['budget', 'comfort', 'luxury'];

/** One line of the breakdown: what it is, how the total is reached, where the figure comes from. */
export function LineRow({ line, sources, onEdit }) {
  const formula = lineFormula(line);
  const source = lineSource(line, sources);
  const original = lineOriginal(line);
  const body = (
    <React.Fragment>
      <span className="list-main">
        <span className="list-title ta-wrap">{line.label}</span>
        {formula && <span className="list-sub ta-wrap">{formula}</span>}
        {line.totalMinor == null && <span className="list-sub ta-wrap te-gap">{line.note || w.NO_BENCHMARK}</span>}
        {line.totalMinor != null && line.note && line.status === 'benchmark' && <span className="list-sub ta-wrap">{line.note}</span>}
        {line.fromPrice && line.unitPriceMinor != null && <span className="list-sub ta-wrap">{w.fromPriceSentence(inr(line.unitPriceMinor))}</span>}
        {line.lowTotalMinor != null && line.highTotalMinor != null && (
          <span className="list-sub ta-wrap">{w.typicalRange(inr(line.lowTotalMinor), inr(line.highTotalMinor))}</span>
        )}
        {source && <span className="list-sub ta-wrap">{source}</span>}
        {original && <span className="list-sub ta-wrap">{original}</span>}
        <span className="ta-pills te-tags">{lineTags(line).map((t) => <span key={t.label} className={`pill ${t.tone}`}>{t.label}</span>)}</span>
      </span>
      <span className="ta-side"><span className="list-amt">{inr(line.totalMinor)}</span></span>
    </React.Fragment>
  );
  return onEdit
    ? <button type="button" className="list-row ta-row" onClick={() => onEdit(line)} aria-label={`Edit ${line.label}`}>{body}</button>
    : <div className="list-row ta-row">{body}</div>;
}

/** The headline card: the chosen style's total (or labelled subtotal), per person and per day. */
export function TotalCard({ result, est }) {
  const { trip } = result;
  return (
    <section className="te-total" aria-label="Estimate total">
      <p className="te-total-label">{headline(est)}</p>
      <p className="te-total-amount">{inr(est.totalMinor)}</p>
      <p className="te-total-sub">
        {STYLE_LABELS[est.style]} · {result.destinationName} · {trip.days} day{trip.days === 1 ? '' : 's'} · {trip.travellers} traveller{trip.travellers === 1 ? '' : 's'}
      </p>
      <div className="te-total-grid">
        <div><span>Per person{est.partial ? ' (subtotal)' : ''}</span><b>{inr(est.perPersonMinor)}</b></div>
        <div><span>Per person per day{est.partial ? ' (subtotal)' : ''}</span><b>{inr(est.perPersonPerDayMinor)}</b></div>
      </div>
      {est.rangeMinor && <p className="te-total-note">{w.typicalRange(inr(est.rangeMinor.low), inr(est.rangeMinor.high))}</p>}
      {est.includesFromPrices && <p className="te-total-note">This total {w.INCLUDES_FROM_PRICES}.</p>}
    </section>
  );
}

function VisaNote({ visa, doc }) {
  if (visa.kind === 'not_applicable') return null;
  const exponent = doc.currencies.find((c) => c.code === visa.currency)?.minor_exponent ?? 2;
  // Before a choice, and for any passport but the Indian one, only the official source is shown.
  const linkOnly = visa.kind === 'choose_passport' || visa.kind === 'link_only';
  const link = <OutLink url={visa.link}>Official source{visa.sourceOwner ? `: ${visa.sourceOwner}` : ''}</OutLink>;
  return (
    <React.Fragment>
      <div className="section-head"><h2>Visa</h2></div>
      <div className="note-card">
        {visa.notes.map((n) => <p key={n}>{n}{/[.!?]$/.test(n) ? '' : '.'}</p>)}
        {visa.components.length > 0 && (
          <p>{visa.components.map((c) => `${c.label}: ${foreign(c.amountMinor, visa.currency || '', exponent)}`).join('. ')}. Per traveller on this passport.</p>
        )}
        {visa.atLeast && visa.atLeastLabel && <p>Not included: {visa.atLeastLabel}.</p>}
        {visa.freeFormNote && <p>{visa.freeFormNote}</p>}
        {visa.alternatives.length > 0 && (
          <p>Other routes held: {visa.alternatives.map((a) => `${a.visaType || entryModeLabel(a.entryMode)}${a.stayDays ? ` (up to ${a.stayDays} days)` : ''}`).join('; ')}.</p>
        )}
        {visa.conditionalRoutes.map((r) => (
          <p key={r.visaId}>Depends on a condition, so it is not priced: {r.visaType || 'another route'}{r.conditionsNote ? `. ${r.conditionsNote}` : ''} <OutLink url={r.link}>Official page</OutLink></p>
        ))}
        {!linkOnly && <p>{visa.showScopeSentence ? w.VISA_SENTENCE : w.VISA_CAVEAT}</p>}
        {visa.kind !== 'choose_passport' && (visa.link ? <p>{link}</p> : visa.sourceOwner ? <p>Official source: {visa.sourceOwner}</p> : null)}
      </div>
    </React.Fragment>
  );
}

/** Step 3: the estimate, with everything it rests on. Planned figures only. */
export function StepResult({ form, setForm, doc, result, today, notice, premium, saving, onBack, onCustomise, onCreate, onSave, onOpenSources, onOpenSaved }) {
  const style = result.chosenStyle;
  const est = result.styles[style];
  const sources = doc.sources;
  const groups = linesByCategory(est);
  const missing = est.lines.filter((l) => l.totalMinor == null);
  const confidence = CONFIDENCE_LABELS[est.confidence.level];
  const holidays = holidayNote(result, form.dateMode === 'month' ? form.month : null);
  const climate = climateNote(doc, result.trip.startDate);
  const rates = rateLines(est);

  return (
    <React.Fragment>
      {notice && (
        <div className="note-card te-notice" role="status">
          <p><b>{notice.title}</b></p>
          <ul>{notice.lines.map((l) => <li key={l}>{l}</li>)}</ul>
        </div>
      )}

      <TotalCard result={result} est={est} />
      <p className="te-quote">{w.ESTIMATE_NOT_A_QUOTE}</p>

      <div className="section-head"><h2>The three styles</h2></div>
      <div className="te-styles" role="group" aria-label="Travel style">
        {STYLES.map((s) => {
          const other = result.styles[s];
          return (
            <button key={s} type="button" className={`te-style${s === style ? ' on' : ''}`} aria-pressed={s === style} onClick={() => setForm((f) => ({ ...f, travelStyle: s }))}>
              <span className="te-style-name">{STYLE_LABELS[s]}</span>
              <span className="te-style-amt">{other.comparable ? inr(other.totalMinor) : w.STYLE_INCOMPLETE}</span>
            </button>
          );
        })}
      </div>
      <p className="ta-hint">A style shows a total only when it covers the same categories as the others. Tap a style to see it.</p>

      <div className="section-head"><h2>Breakdown</h2><button type="button" onClick={onCustomise}>Customise</button></div>
      {groups.map((g) => (
        <React.Fragment key={g.category}>
          <p className="ta-group te-cat"><span>{categoryTitle(g.category)}</span><span>{inr(g.total)}</span></p>
          <div className="list-card">
            {g.lines.map((l) => <LineRow key={l.key} line={l} sources={sources} />)}
          </div>
          {result.upperReferences.filter((u) => u.category === g.category).map((u) => (
            <div key={u.benchmarkId} className="note-card te-ceiling">
              <p>{upperReferenceSentence(u, sources)}</p>
              <p>{w.REFERENCE_ONLY}</p>
            </div>
          ))}
        </React.Fragment>
      ))}
      {result.upperReferences.filter((u) => !groups.some((g) => g.category === u.category)).map((u) => (
        <div key={u.benchmarkId} className="note-card te-ceiling">
          <p>{upperReferenceSentence(u, sources)}</p>
          <p>{w.REFERENCE_ONLY}</p>
        </div>
      ))}
      <div className="ta-kvs">
        <div className="ta-kv"><span className="ta-kv-label">Subtotal</span><span className="ta-kv-value">{inr(est.subtotalMinor)}</span></div>
        <div className="ta-kv"><span className="ta-kv-label te-wide">{w.contingencyLine(est.contingencyPct)}</span><span className="ta-kv-value">{inr(est.contingencyMinor)}</span></div>
        <div className="ta-kv"><span className="ta-kv-label te-wide">{headline(est)}</span><span className="ta-kv-value">{inr(est.totalMinor)}</span></div>
      </div>

      {missing.length > 0 && (
        <React.Fragment>
          <div className="section-head"><h2>Missing information</h2></div>
          <div className="note-card">
            <p>{w.MISSING_INFORMATION}</p>
            <ul>{missing.map((l) => <li key={l.key}>{l.label}: {l.note || w.NO_BENCHMARK}</li>)}</ul>
          </div>
        </React.Fragment>
      )}

      <div className="section-head"><h2>Confidence</h2></div>
      <div className="note-card">
        <p><span className={`pill ${confidence.tone}`}>{confidence.label}</span></p>
        <p>{w.CONFIDENCE_SENTENCE}</p>
        {est.confidence.linesWithFigure > 0 && <p>{est.confidence.ownFiguresText}.</p>}
      </div>

      <div className="section-head"><h2>Assumptions</h2><button type="button" onClick={onCustomise}>Change</button></div>
      <div className="note-card">
        {result.assumptions.length > 0 && (
          <ul>{result.assumptions.map((a) => <li key={a.key}>{a.label}: <b>{a.value === 'all' ? 'all travellers' : a.value}</b>{a.overridden ? ' (your number)' : ''}</li>)}</ul>
        )}
        <p>{result.dayPolicy}</p>
        {result.notes.map((n) => <p key={n.text}>{n.text}</p>)}
      </div>

      {result.warnings.length > 0 && (
        <div className="note-card ta-problem" role="status">
          {result.warnings.map((n) => <p key={n.text}>{n.text}</p>)}
        </div>
      )}

      {(climate || holidays) && (
        <React.Fragment>
          <div className="section-head"><h2>Season and holidays</h2></div>
          <div className="note-card">
            {climate && <p>{climate}</p>}
            {climate && <p>{w.CLIMATE_AREA_AVERAGE}</p>}
            {holidays && <p>{holidays.sentence}</p>}
            {holidays && holidays.items.length > 0 && <ul>{holidays.items.map((h) => <li key={h}>{h}</li>)}</ul>}
          </div>
        </React.Fragment>
      )}

      <VisaNote visa={result.visa} doc={doc} />

      <div className="note-card te-foot">
        {rates.map((r) => <p key={r}>{r}</p>)}
        {rates.length > 0 && <p>{w.CONVERTED_AMOUNT_CAVEAT}</p>}
        <p>{w.PLANNED_ONLY}</p>
        <p>Calculated on {formatDate(today)} from the figures SplitPro holds today.</p>
      </div>

      <div className="ta-actions">
        <button type="button" className="btn btn-primary btn-full" onClick={onCreate}>Create a trip from this</button>
        <button type="button" className="btn btn-soft btn-full" onClick={onCustomise}>Customise the lines</button>
        <button type="button" className="btn btn-ghost btn-full" disabled={saving} onClick={onSave}>{saving ? 'Saving…' : 'Save estimate'}</button>
        {!premium && <p className="ta-hint">{w.PREMIUM_TO_SAVE}</p>}
        <button type="button" className="btn btn-ghost btn-full" onClick={onOpenSources}>Data sources</button>
        <button type="button" className="btn btn-ghost btn-full" onClick={onOpenSaved}>Saved estimates</button>
      </div>
      <StepNav onBack={onBack} backLabel="Back to preferences" />
    </React.Fragment>
  );
}
