import React from 'react';
import { OutLink } from './estimate/parts';
import { SOURCES_LIST } from './sourcesList';

export const SOURCES_LIST_INTRO =
  'These are the sources SplitPro\'s travel cost data comes from, with the licence or terms each one is used under. An estimate also lists the sources behind its own figures.';
export const SOURCES_LIST_NOTICES =
  'The full licence notices for Unicode CLDR (Unicode License v3) and python-holidays (MIT licence) are kept in the file THIRD_PARTY_NOTICES.md in the SplitPro code.';
export const SOURCES_LIST_NO_PRICES =
  'Hotel and meal prices have no open source. On an estimate those lines are your own figures unless they are labelled otherwise.';

/** "Data sources and licences", opened from Profile: the whole source registry, with no estimate needed. */
export function SourcesListScreen({ onBack, sources = SOURCES_LIST }) {
  return (
    <div className="fade-in">
      <div className="section-head"><h2>Data sources and licences</h2><button type="button" onClick={onBack}>Back</button></div>
      <p className="ta-lead">{SOURCES_LIST_INTRO}</p>
      {sources.map((s) => (
        <div key={s.slug} className="ta-kvs te-source">
          <div className="ta-kv"><span className="ta-kv-label">Source</span><span className="ta-kv-value">{s.name}</span></div>
          <div className="ta-kv"><span className="ta-kv-label">Kind</span><span className="ta-kv-value">{s.kind}</span></div>
          {s.licence && <div className="ta-kv"><span className="ta-kv-label">Licence or terms</span><span className="ta-kv-value">{s.licence}</span></div>}
          {s.attribution && <div className="ta-kv"><span className="ta-kv-label">Credit</span><span className="ta-kv-value">{s.attribution}</span></div>}
          {s.url && <div className="ta-kv"><span className="ta-kv-label">{s.homePageOnly ? 'Home page' : 'Link'}</span><span className="ta-kv-value"><OutLink url={s.url}>{s.url}</OutLink></span></div>}
        </div>
      ))}
      <div className="note-card">
        <p>{SOURCES_LIST_NOTICES}</p>
        <p>{SOURCES_LIST_NO_PRICES}</p>
      </div>
      <div className="spacer-2" />
      <button type="button" className="btn btn-ghost btn-full" onClick={onBack}>Back to Profile</button>
      <div className="spacer-fab" />
    </div>
  );
}
