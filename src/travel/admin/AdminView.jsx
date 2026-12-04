import React, { useCallback, useEffect, useState } from 'react';
import { adminListAll, isAppAdmin } from '../data';
import { Destinations } from './Destinations';
import { Figures } from './Figures';
import { History } from './History';
import { ImportExport } from './ImportExport';
import { Overview } from './Overview';
import { Rates } from './Rates';
import { Readings } from './Readings';
import { Sources } from './Sources';
import { Visa } from './Visa';

export const ADMIN_SECTIONS = [
  { id: 'overview', label: 'Overview' },
  { id: 'figures', label: 'Figures' },
  { id: 'readings', label: 'Readings' },
  { id: 'visa', label: 'Visa' },
  { id: 'destinations', label: 'Destinations' },
  { id: 'sources', label: 'Sources' },
  { id: 'rates', label: 'Rates' },
  { id: 'io', label: 'Import / export' },
  { id: 'history', label: 'History' },
];

/**
 * The owner's cost data area. Who may use it is decided by the database on
 * every call; the check here only keeps the screen tidy for anyone else.
 */
export function AdminView({ toast }) {
  const [section, setSection] = useState('overview');
  const [jump, setJump] = useState(null);       // filters handed from Overview to Figures
  const [allowed, setAllowed] = useState(null); // null = still checking
  const [lookups, setLookups] = useState({ destinations: [], sources: [] });

  const loadLookups = useCallback(async () => {
    // The pickers' lists. A failure here is not fatal: each screen reports its own.
    const [destinations, sources] = await Promise.all([
      adminListAll('destinations').catch(() => null), adminListAll('sources').catch(() => null),
    ]);
    setLookups((old) => ({ destinations: destinations || old.destinations, sources: sources || old.sources }));
  }, []);

  useEffect(() => {
    let live = true;
    isAppAdmin().then((yes) => { if (live) { setAllowed(yes); if (yes) loadLookups(); } });
    return () => { live = false; };
  }, [loadLookups]);

  const go = (id, filters) => { setJump(filters || null); setSection(id); window.scrollTo(0, 0); };
  const pick = (id) => { setJump(null); setSection(id); };

  return (
    // No fade-in here: an animated wrapper would trap the sheets (position: fixed) inside it.
    <div className="ta">
      <div className="an-sections" role="tablist" aria-label="Cost data sections">
        {ADMIN_SECTIONS.map((s) => (
          <button key={s.id} type="button" role="tab" aria-selected={section === s.id}
            className={`chip selectable ${section === s.id ? 'active soft' : ''}`} onClick={() => pick(s.id)}>{s.label}</button>
        ))}
      </div>

      {allowed === null && (
        <div aria-busy="true" aria-label="Loading"><div className="skel skel-card" /><div className="skel skel-card" /><div className="skel skel-card" /></div>
      )}
      {allowed === false && (
        <div className="note-card" style={{ marginTop: 12 }}>
          <p><b>This area is for the app's administrator.</b> Your account cannot see or change the cost data. If that is unexpected, check your connection and open this page again.</p>
        </div>
      )}
      {allowed === true && (
        <React.Fragment>
          {section === 'overview' && <Overview onGo={go} />}
          {section === 'figures' && <Figures key={JSON.stringify(jump)} toast={toast} lookups={lookups} initial={jump} />}
          {section === 'readings' && <Readings toast={toast} lookups={lookups} />}
          {section === 'visa' && <Visa toast={toast} lookups={lookups} />}
          {section === 'destinations' && <Destinations toast={toast} onChanged={loadLookups} />}
          {section === 'sources' && <Sources toast={toast} onChanged={loadLookups} />}
          {section === 'rates' && <Rates toast={toast} />}
          {section === 'io' && <ImportExport toast={toast} onChanged={loadLookups} />}
          {section === 'history' && <History lookups={lookups} />}
        </React.Fragment>
      )}
      <div className="spacer-fab" />
    </div>
  );
}
