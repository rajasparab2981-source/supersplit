import React, { useEffect, useState } from 'react';
import { ListState, usePaged } from './common';

/** Pick one country from the full list, by typing part of its name. `value` is { code, name } or null. */
export function CountryPicker({ id, value, onPick }) {
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [searching, setSearching] = useState(!value);
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const list = usePaged('countries', { search: term }, searching && term.length >= 2);

  if (value && !searching) {
    return (
      <div className="ta-picked">
        <span><b>{value.name}</b> ({value.code})</span>
        <button type="button" className="ta-toggle" onClick={() => setSearching(true)}>Change</button>
      </div>
    );
  }
  return (
    <div>
      <input id={id} type="search" value={q} placeholder="Type a country name" autoComplete="off" onChange={(e) => setQ(e.target.value)} />
      {term.length >= 2 && (
        <div className="ta-results">
          <ListState list={list} empty="No country matches that." skeleton={1}>
            <div className="list-card">
              {list.rows.map((c) => (
                <button key={c.code} type="button" className="list-row" onClick={() => { onPick(c); setSearching(false); setQ(''); }}>
                  <span className="list-main">
                    <span className="list-title">{c.name}</span>
                    <span className="list-sub">{c.code} · currency {c.currency_code}</span>
                  </span>
                </button>
              ))}
            </div>
          </ListState>
        </div>
      )}
    </div>
  );
}
