import React from 'react';
import { adminCoverage, adminList, adminStale } from '../data';
import { Empty, Problem, Skeleton, fmtWhen, useLoad } from './common';
import {
  COVERAGE_ORDER, categoryLabel, coverageStatus, entryModeLabel, fmtDay, levelLabel, logStatus, overdueText, plural,
} from './format';

const count = (kind, filter) => adminList(kind, filter, 1).then((r) => Number(r.total) || 0);

async function loadOverview() {
  const [coverage, stale, figuresUnverified, figuresHeld, readingsPending, readingsFlagged, visaUnverified, ratesHeld, logs] = await Promise.all([
    adminCoverage(), adminStale(),
    count('benchmarks', { status: 'unverified' }), count('benchmarks', { status: 'needs_review' }),
    count('observations', { status: 'pending' }), count('observations', { status: 'flagged' }),
    count('visa', { status: 'unverified' }), count('rates', { status: 'quarantined' }),
    adminList('refresh_logs', { search: 'rates' }, 1),
  ]);
  const runs = logs.rows || [];
  return {
    coverage: coverage || [], stale: stale || { benchmarks: [], visa: [], sources: [] },
    waiting: { figuresUnverified, figuresHeld, readingsPending, readingsFlagged, visaUnverified, ratesHeld },
    lastRun: runs[0] || null,
    lastGood: runs.find((l) => l.status === 'ok' || l.status === 'partial') || null,
  };
}

function Waiting({ n, label, hint, onClick }) {
  return (
    <button type="button" className="list-row" onClick={onClick}>
      <span className="list-main">
        <span className="list-title">{label}</span>
        <span className="list-sub">{hint}</span>
      </span>
      <span className={`pill ${n > 0 ? 'warn' : 'ok'}`}>{n}</span>
    </button>
  );
}

/** Where the cost data stands: what is waiting, what is covered, what needs another look. */
export function Overview({ onGo }) {
  const { data, loading, error, reload } = useLoad(loadOverview, []);
  if (loading && !data) return <Skeleton rows={4} />;
  if (error && !data) return <Problem message={error} onRetry={reload} />;
  const { coverage, stale, waiting, lastRun, lastGood } = data;
  const staleCount = stale.benchmarks.length + stale.visa.length + stale.sources.length;

  return (
    <React.Fragment>
      {error && <Problem message={error} onRetry={reload} />}

      <div className="section-head"><h2>Waiting for you</h2><button type="button" onClick={reload}>Refresh</button></div>
      <div className="list-card">
        <Waiting n={waiting.figuresHeld} label="Figures held for review" hint="A check questioned them; users do not see them" onClick={() => onGo('figures', { status: 'needs_review' })} />
        <Waiting n={waiting.figuresUnverified} label="Figures not yet checked" hint="Shown to users as unverified" onClick={() => onGo('figures', { status: 'unverified' })} />
        <Waiting n={waiting.readingsFlagged + waiting.readingsPending} label="Readings to review"
          hint={`${waiting.readingsFlagged} flagged, ${waiting.readingsPending} waiting`} onClick={() => onGo('readings')} />
        <Waiting n={waiting.visaUnverified} label="Visa entries not yet checked" hint="Their fees are hidden until checked" onClick={() => onGo('visa')} />
        <Waiting n={waiting.ratesHeld} label="Exchange rates held" hint="Waiting for your cross-check" onClick={() => onGo('rates')} />
      </div>

      <div className="section-head"><h2>Exchange rates</h2></div>
      <div className="list-card">
        <button type="button" className="list-row" onClick={() => onGo('rates')}>
          <span className="list-main">
            <span className="list-title">Last successful refresh</span>
            <span className="list-sub">{lastGood ? fmtWhen(lastGood.started_at) : 'None yet'}</span>
            {lastRun && lastRun !== lastGood && (
              <span className="list-sub ta-wrap">Latest try, {fmtWhen(lastRun.started_at)}: {logStatus(lastRun.status).label.toLowerCase()}{lastRun.error_message ? ` (${lastRun.error_message})` : ''}</span>
            )}
          </span>
          {lastRun && <span className={`pill ${logStatus(lastRun.status).tone}`}>{logStatus(lastRun.status).label}</span>}
        </button>
      </div>

      <div className="section-head"><h2>Needs another look</h2></div>
      {staleCount === 0 && <Empty>Nothing is overdue for a re-check.</Empty>}
      {stale.benchmarks.length > 0 && (
        <React.Fragment>
          <p className="ta-group">Figures past their re-check date ({stale.benchmarks.length})</p>
          <div className="list-card">
            {stale.benchmarks.map((b) => (
              <button key={b.id} type="button" className="list-row ta-row" onClick={() => onGo('figures', { destination: b.destination_id })}>
                <span className="list-main">
                  <span className="list-title"><b>{b.label || levelLabel(b.subcategory)}</b></span>
                  <span className="list-sub">{b.destination_name} · {categoryLabel(b.category)}</span>
                  <span className="list-sub">Last checked {fmtDay(b.last_checked_at)} · re-check every {plural(b.recheck_days, 'day')}</span>
                </span>
                <span className="ta-side"><span className="pill warn">{overdueText(b.days_overdue)}</span></span>
              </button>
            ))}
          </div>
        </React.Fragment>
      )}
      {stale.visa.length > 0 && (
        <React.Fragment>
          <p className="ta-group">Visa entries to re-check or about to end ({stale.visa.length})</p>
          <div className="list-card">
            {stale.visa.map((v) => {
              const ending = (v.reasons || []).includes('ending_soon');
              const overdue = (v.reasons || []).includes('overdue');
              return (
                <button key={v.id} type="button" className="list-row ta-row" onClick={() => onGo('visa')}>
                  <span className="list-main">
                    <span className="list-title"><b>{v.destination_country}</b>: {entryModeLabel(v.entry_mode)}</span>
                    <span className="list-sub">{v.passport_country} passport{v.visa_type ? ` · ${v.visa_type}` : ''}</span>
                    <span className="list-sub ta-wrap">
                      {[ending ? (v.days_until_end < 0 ? `Ended ${fmtDay(v.valid_until)}` : `Ends ${fmtDay(v.valid_until)}`) : '',
                        overdue ? `last checked ${fmtDay(v.last_checked_at)}` : ''].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="ta-side">
                    {ending && <span className="pill bad">{v.days_until_end < 0 ? 'Ended' : v.days_until_end === 0 ? 'Ends today' : `${plural(v.days_until_end, 'day')} left`}</span>}
                    {overdue && <span className="pill warn">{overdueText(v.days_overdue)}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        </React.Fragment>
      )}
      {stale.sources.length > 0 && (
        <React.Fragment>
          <p className="ta-group">Sources whose licence page is due a re-read ({stale.sources.length})</p>
          <div className="list-card">
            {stale.sources.map((s) => (
              <button key={s.id} type="button" className="list-row ta-row" onClick={() => onGo('sources')}>
                <span className="list-main">
                  <span className="list-title"><b>{s.name}</b></span>
                  <span className="list-sub">Licence last read {fmtDay(s.licence_checked_at)}</span>
                </span>
                <span className="ta-side"><span className="pill warn">{overdueText(s.days_overdue)}</span></span>
              </button>
            ))}
          </div>
        </React.Fragment>
      )}

      <div className="section-head"><h2>Coverage by place</h2></div>
      {coverage.length === 0 ? <Empty>No places are shown to users yet. Add one under Destinations.</Empty> : (
        <div className="list-card">
          {coverage.map((c) => (
            <button key={c.destination_id} type="button" className="list-row ta-cover" onClick={() => onGo('figures', { destination: c.destination_id })}>
              <span className="list-title"><b>{c.name}</b></span>
              <span className="ta-pills">
                {COVERAGE_ORDER.filter((k) => k !== 'visa' || c.international).map((k) => {
                  const s = coverageStatus(c.coverage?.[k]);
                  return <span key={k} className={`pill ${s.tone}`}>{categoryLabel(k)}: {s.label}</span>;
                })}
              </span>
            </button>
          ))}
        </div>
      )}
      <p className="muted-note">Verified: every figure has been checked. Unverified: figures exist, at least one not yet checked. Partial: something is held for review, or only an official maximum exists. You type it: no figure, so the user enters their own. Getting there is always typed by the user.</p>
    </React.Fragment>
  );
}
