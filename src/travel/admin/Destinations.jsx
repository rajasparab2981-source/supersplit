import React, { useEffect, useState } from 'react';
import { Sheet } from '../../ui/primitives';
import { adminSaveDestination } from '../data';
import { CountryPicker } from './CountryPicker';
import { Details, Fields, ListState, Pill, YesNo, useAction, usePaged } from './common';
import { DEST_KIND_OPTIONS, MONTHS, destinationKindLabel, plural, slugify } from './format';

function DestinationForm({ row, busy, error, onSave, onCancel }) {
  const editing = !!row;
  const [v, setV] = useState(() => ({
    name: row?.name || '', slug: row?.slug || '', kind: row?.kind || 'city', description: row?.description || '',
    gateway_airport_iata: row?.gateway_airport_iata || '', tags: (row?.tags || []).join(', '),
    city_name: '', region: '', latitude: '', longitude: '', timezone: '',
  }));
  const [months, setMonths] = useState(row?.popular_months || []);
  const [active, setActive] = useState(row ? !!row.active : true);
  const [newCity, setNewCity] = useState(!editing);
  const [country, setCountry] = useState(null);

  const onChange = (next) => {
    if (!editing && next.name !== v.name && (v.slug === '' || v.slug === slugify(v.name))) next = { ...next, slug: slugify(next.name) };
    setV(next);
  };
  const toggleMonth = (m) => setMonths((list) => (list.includes(m) ? list.filter((x) => x !== m) : [...list, m].sort((a, b) => a - b)));

  const main = [
    { key: 'name', label: 'Name users see', maxLength: 80 },
    editing
      ? { key: 'slug', label: 'Short web name', readOnly: true }
      : { key: 'slug', label: 'Short web name', maxLength: 60, plain: true, hint: 'Lower-case letters and digits with hyphens between words. It cannot be changed later.' },
    { key: 'kind', label: 'Kind of place', type: 'select', options: DEST_KIND_OPTIONS },
    { key: 'description', label: 'Short description (optional)', type: 'area', maxLength: 300 },
    { key: 'gateway_airport_iata', label: 'Main airport code (optional)', maxLength: 3, plain: true, placeholder: 'Three letters' },
    { key: 'tags', label: 'Tags (optional)', maxLength: 300, hint: 'Single words separated by commas, for example beach, family.' },
  ];
  const city = [
    { key: 'city_name', label: 'City or main town', maxLength: 80, hint: 'For a region, island group or country, the town most visitors arrive in.' },
    { key: 'region', label: 'State or region (optional)', maxLength: 80 },
    { key: 'latitude', label: 'Latitude (optional)', plain: true, placeholder: '0.0000' },
    { key: 'longitude', label: 'Longitude (optional)', plain: true, placeholder: '0.0000' },
    { key: 'timezone', label: 'Time zone (optional)', plain: true, placeholder: 'Continent/City' },
  ];

  const problems = [];
  if (!v.name.trim()) problems.push('Give the place a name.');
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v.slug.trim()) || v.slug.trim().length < 2) problems.push('The short web name needs lower-case letters or digits, with single hyphens between words.');
  if (v.gateway_airport_iata.trim() !== '' && !/^[A-Za-z]{3}$/.test(v.gateway_airport_iata.trim())) problems.push('An airport code is three letters.');
  if (newCity) {
    if (!country) problems.push('Choose the country.');
    if (!v.city_name.trim()) problems.push('Give the city or main town.');
    for (const k of ['latitude', 'longitude']) if (v[k].trim() !== '' && !/^-?\d{1,3}(\.\d+)?$/.test(v[k].trim())) problems.push('Latitude and longitude are plain numbers, such as 15.4957.');
  }

  const save = () => {
    const p = {
      slug: v.slug.trim(), name: v.name.trim(), kind: v.kind, description: v.description.trim(),
      gateway_airport_iata: v.gateway_airport_iata.trim().toUpperCase(), popular_months: months,
      tags: v.tags.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean), active,
    };
    if (newCity) {
      p.city = { country_code: country.code, name: v.city_name.trim() };
      for (const k of ['region', 'latitude', 'longitude', 'timezone']) if (v[k].trim()) p.city[k] = v[k].trim();
    }
    onSave(p);
  };

  return (
    <div className="ta-form">
      <Fields defs={main} values={v} onChange={onChange} idPrefix="ta-dest" />
      <div className="field">
        <span className="field-label" id="ta-dest-months">Popular months (optional)</span>
        <div className="ta-months" role="group" aria-labelledby="ta-dest-months">
          {MONTHS.map((name, i) => (
            <button key={name} type="button" className={`chip selectable ${months.includes(i + 1) ? 'active soft' : ''}`}
              aria-pressed={months.includes(i + 1)} onClick={() => toggleMonth(i + 1)}>{name}</button>
          ))}
        </div>
        <p className="ta-hint">Your own note for travellers. It changes no amount.</p>
      </div>
      <div className="field">
        <span className="field-label">Show this place to users?</span>
        <YesNo value={active} onChange={setActive} yes="Shown" no="Hidden" label="Show this place to users" />
      </div>

      <div className="section-head"><h2>Where it is</h2></div>
      {editing && !newCity ? (
        <div className="ta-picked">
          <span><b>{row.city_name}</b>{row.region ? `, ${row.region}` : ''}, {row.country_name}</span>
          <button type="button" className="ta-toggle" onClick={() => setNewCity(true)}>Change</button>
        </div>
      ) : (
        <React.Fragment>
          <div className="field">
            <label className="field-label" htmlFor="ta-dest-country">Country</label>
            <CountryPicker id="ta-dest-country" value={country} onPick={(c) => setCountry({ code: c.code, name: c.name })} />
          </div>
          <Fields defs={city} values={v} onChange={onChange} idPrefix="ta-dest" />
          <p className="ta-hint">If this city is already stored it is used as it is. Otherwise it is created with these details.</p>
          {editing && <button type="button" className="ta-toggle" onClick={() => setNewCity(false)}>Keep the current city</button>}
        </React.Fragment>
      )}

      {problems.length > 0 && <ul className="ta-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {error && <p className="ta-error" role="alert">{error}</p>}
      <div className="spacer-2" />
      <button type="button" className="btn btn-primary btn-full" disabled={busy || problems.length > 0} onClick={save}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Add place'}</button>
      <div className="spacer-1" />
      <button type="button" className="btn btn-ghost btn-full" onClick={onCancel}>Cancel</button>
      {editing && <Details items={[['Place reference', row.id], ['City reference', row.city_id], ['Country code', row.country_code]]} />}
    </div>
  );
}

/** The places users can pick: list, add, edit, hide. */
export function Destinations({ toast, onChanged }) {
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [sheet, setSheet] = useState(null); // null | 'new' | a row
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const list = usePaged('destinations', { search: term });
  const act = useAction(toast);

  const save = async (p) => {
    const res = await act.run(() => adminSaveDestination(p), `${p.name} saved.`);
    if (res.ok) { setSheet(null); list.reload(); onChanged(); }
  };

  return (
    <React.Fragment>
      <div className="ta-filters one">
        <input type="search" aria-label="Search places" placeholder="Search by place, city or country" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="section-head">
        <h2>{list.loading ? 'Places' : plural(list.total, 'place')}</h2>
        <button type="button" onClick={() => { act.clearError(); setSheet('new'); }}>Add a place</button>
      </div>
      <ListState list={list} empty="No places match.">
        <div className="list-card">
          {list.rows.map((d) => (
            <button key={d.id} type="button" className="list-row ta-row" onClick={() => { act.clearError(); setSheet(d); }}>
              <span className="list-main">
                <span className="list-title"><b>{d.name}</b></span>
                <span className="list-sub">{destinationKindLabel(d.kind)} · {d.city_name}, {d.country_name}</span>
                <span className="list-sub">Prices in {d.currency_code}{d.gateway_airport_iata ? ` · airport ${d.gateway_airport_iata}` : ''}</span>
              </span>
              <span className="ta-side"><Pill status={d.active ? { label: 'Shown', tone: 'ok' } : { label: 'Hidden', tone: 'mute' }} /></span>
            </button>
          ))}
        </div>
      </ListState>
      <Sheet open={!!sheet} onClose={() => setSheet(null)} title={sheet === 'new' ? 'Add a place' : 'Edit place'}>
        {sheet && <DestinationForm key={sheet === 'new' ? 'new' : sheet.id} row={sheet === 'new' ? null : sheet} busy={act.busy} error={act.error} onSave={save} onCancel={() => setSheet(null)} />}
      </Sheet>
    </React.Fragment>
  );
}
