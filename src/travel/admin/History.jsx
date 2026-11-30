import React, { useState } from 'react';
import { ListState, Pill, fmtWhen, usePaged } from './common';
import { categoryLabel, changedFields, historyAction, jobLabel, levelLabel, logStatus } from './format';

function FigureChanges({ lookups }) {
  const list = usePaged('benchmark_history', {});
  const placeName = (id) => lookups.destinations.find((d) => d.id === id)?.name || '';
  return (
    <ListState list={list} empty="No figure has been added or changed yet.">
      <div className="list-card">
        {list.rows.map((h) => {
          const row = h.new_row || {};
          const changes = h.action === 'update' ? changedFields(h.old_row, h.new_row).filter((c) => c.field !== 'review_flags') : [];
          return (
            <div key={h.id} className="list-row">
              <span className="list-main">
                <span className="list-title"><b>{historyAction(h.action, h.old_row, h.new_row)}</b>: {row.label || levelLabel(row.subcategory)}</span>
                <span className="list-sub">{[placeName(row.destination_id), categoryLabel(row.category)].filter(Boolean).join(' · ')}</span>
                <span className="list-sub ta-wrap">
                  {fmtWhen(h.at)}{h.import_batch ? ' · from an import' : ''}{changes.length ? ` · changed: ${changes.map((c) => c.label).join(', ')}` : ''}
                </span>
              </span>
            </div>
          );
        })}
      </div>
    </ListState>
  );
}

function RunLog() {
  const list = usePaged('refresh_logs', {});
  return (
    <ListState list={list} empty="Nothing has been refreshed or imported yet.">
      <div className="list-card">
        {list.rows.map((l) => (
          <div key={l.id} className="list-row ta-row">
            <span className="list-main">
              <span className="list-title"><b>{jobLabel(l.job)}</b></span>
              <span className="list-sub">{fmtWhen(l.started_at)}</span>
              <span className="list-sub ta-wrap">
                {l.status === 'failed' && l.error_message ? l.error_message
                  : `${l.records_processed} read, ${l.records_updated} stored, ${l.records_rejected} refused`}
              </span>
            </span>
            <span className="ta-side"><Pill status={logStatus(l.status)} /></span>
          </div>
        ))}
      </div>
    </ListState>
  );
}

/** What changed, and what the automatic jobs and imports did. */
export function History({ lookups }) {
  const [tab, setTab] = useState('figures');
  return (
    <React.Fragment>
      <div className="seg two" role="group" aria-label="Show">
        <button type="button" aria-pressed={tab === 'figures'} onClick={() => setTab('figures')}>Changes to figures</button>
        <button type="button" aria-pressed={tab === 'log'} onClick={() => setTab('log')}>Refreshes and imports</button>
      </div>
      <div className="spacer-2" />
      {tab === 'figures' ? <FigureChanges lookups={lookups} /> : <RunLog />}
    </React.Fragment>
  );
}
