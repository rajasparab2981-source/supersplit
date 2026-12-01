import React from 'react';
import * as w from '../engine/wording';
import { rateSourceLines, sourceEntries } from './format';
import { OutLink } from './parts';

/** Where the figures on the estimate come from: owner, licence, credit line and link, from the data the server returned. */
export function SourcesScreen({ doc, rates, result, onBack }) {
  const entries = sourceEntries(doc, result);
  const rateLines = rateSourceLines(result, rates);
  return (
    <React.Fragment>
      <div className="section-head"><h2>Data sources</h2><button type="button" onClick={onBack}>Back</button></div>
      <p className="ta-lead">{w.SOURCES_INTRO}</p>
      {entries.length === 0 && rateLines.length === 0 && <p className="ta-empty">{w.NO_SOURCES}</p>}
      {entries.map((s) => (
        <div key={s.id} className="ta-kvs te-source">
          <div className="ta-kv"><span className="ta-kv-label">Source</span><span className="ta-kv-value">{s.name}</span></div>
          {s.owner && <div className="ta-kv"><span className="ta-kv-label">Owner</span><span className="ta-kv-value">{s.owner}</span></div>}
          <div className="ta-kv"><span className="ta-kv-label">Kind</span><span className="ta-kv-value">{s.type}</span></div>
          <div className="ta-kv"><span className="ta-kv-label">Used for</span><span className="ta-kv-value">{s.usedFor.join(', ')}</span></div>
          {s.licence && <div className="ta-kv"><span className="ta-kv-label">Licence or terms</span><span className="ta-kv-value">{s.licence}</span></div>}
          {s.attribution && <div className="ta-kv"><span className="ta-kv-label">Credit</span><span className="ta-kv-value">{s.attribution}</span></div>}
          {s.url && <div className="ta-kv"><span className="ta-kv-label">{s.homePageOnly ? 'Home page' : 'Link'}</span><span className="ta-kv-value"><OutLink url={s.url}>{s.url}</OutLink></span></div>}
        </div>
      ))}
      {rateLines.length > 0 && (
        <div className="note-card">
          {rateLines.map((l) => <p key={l}>{l}</p>)}
          <p>{w.CONVERTED_AMOUNT_CAVEAT}</p>
        </div>
      )}
      <div className="note-card">
        <p>{w.ESTIMATE_NOT_A_QUOTE}</p>
        <p>Figures you typed yourself are labelled "{w.OWN_FIGURE}" and have no source.</p>
      </div>
      <div className="spacer-2" />
      <button type="button" className="btn btn-ghost btn-full" onClick={onBack}>Back to the estimate</button>
    </React.Fragment>
  );
}
