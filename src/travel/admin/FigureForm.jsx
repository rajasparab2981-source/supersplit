import React, { useMemo, useState } from 'react';
import { Fields, toFileRow } from './common';
import {
  APPLIES_OPTIONS, BASIS_OPTIONS, FIGURE_CATEGORIES, SCOPE_OPTIONS, STYLE_OPTIONS, appliesLabel, basisLabel, categoryLabel,
  codify, isDecimal, isHttpsOrEmpty, levelLabel, levelsFor, needsReadings, seasonText, styleLabel, unitWords, unitsFor,
} from './format';

const FIGURE_KEYS = ['destination_slug', 'category', 'subcategory', 'label', 'travel_style', 'unit_type', 'amount_low', 'amount_typical',
  'amount_high', 'currency_code', 'occupancy', 'applies_to', 'season_from', 'season_to', 'geo_scope', 'basis', 'source_slug',
  'source_url', 'valid_until', 'override_reason', 'internal_notes', 'observed_on', 'source_edition', 'source_effective_date'];
const READING_KEYS = ['destination_slug', 'category', 'subcategory', 'label', 'travel_style', 'unit_type', 'basis', 'applies_to', 'occupancy',
  'amount', 'amount_low', 'amount_high', 'currency_code', 'source_slug', 'source_url', 'observed_on', 'season_from', 'season_to',
  'notes', 'source_edition', 'source_effective_date'];

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Starting values: blank, or copied from an existing figure (to replace it). */
export function startValues(variant, from) {
  const keys = variant === 'reading' ? READING_KEYS : FIGURE_KEYS;
  const v = {};
  for (const k of keys) v[k] = from && from[k] != null ? String(from[k]) : '';
  if (!from) Object.assign(v, { travel_style: 'any', applies_to: 'any', basis: 'observed', observed_on: today() });
  if (variant === 'figure' && !v.geo_scope) v.geo_scope = 'exact';
  return v;
}

function problemsIn(v, variant) {
  const out = [];
  const main = variant === 'reading' ? 'amount' : v.basis === 'ceiling' ? 'amount_high' : 'amount_typical';
  if (!v.destination_slug) out.push('Choose the place.');
  if (!v.category) out.push('Choose the category.');
  if (!/^[a-z0-9_]{1,64}$/.test(v.subcategory.trim())) out.push('Give the level (or a short code of lower-case letters, digits and underscores).');
  if (!v.unit_type) out.push('Choose what the amount is for.');
  if (!v[main].trim()) out.push('Enter the amount.');
  for (const k of ['amount', 'amount_low', 'amount_typical', 'amount_high']) {
    if (v[k] != null && v[k].trim() !== '' && !isDecimal(v[k])) out.push('Amounts are ordinary numbers such as 0.00, with no currency sign or commas.');
  }
  if (!/^[A-Za-z]{3}$/.test(v.currency_code.trim())) out.push('The currency is a three-letter code.');
  if (!v.source_slug) out.push('Choose the source.');
  if (!isHttpsOrEmpty(v.source_url)) out.push('The page address must start with https://.');
  if (variant === 'reading' && !v.observed_on) out.push('Say when the page was read.');
  if ((v.season_from.trim() === '') !== (v.season_to.trim() === '')) out.push('A season needs both a start and an end (or leave both empty for all year).');
  for (const k of ['season_from', 'season_to']) {
    if (v[k].trim() !== '' && !/^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/.test(v[k].trim())) out.push('Season dates are written month-day, for example 11-01.');
  }
  return [...new Set(out)];
}

/**
 * The form for a published figure ("figure") or a single reading ("reading").
 * With `locked`, the values that identify the figure cannot be changed: saving
 * then replaces that figure instead of creating a different one.
 */
export function FigureForm({ variant = 'figure', initial, locked = false, lookups, busy, error, saveLabel, onSave, onCancel }) {
  const [v, setV] = useState(() => startValues(variant, initial));
  const [showAll, setShowAll] = useState(false);

  const onChange = (next) => {
    const out = { ...next };
    if (next.category !== v.category) {
      const levels = levelsFor(next.category);
      const units = unitsFor(next.category);
      out.subcategory = levels ? '' : out.subcategory;
      out.unit_type = units.length === 1 ? units[0].value : '';
    }
    if (next.destination_slug !== v.destination_slug && !v.currency_code) {
      out.currency_code = lookups.destinations.find((d) => d.slug === next.destination_slug)?.currency_code || '';
    }
    if (next.label !== v.label && !levelsFor(out.category) && (v.subcategory === '' || v.subcategory === codify(v.label))) {
      out.subcategory = codify(next.label);
    }
    // An official maximum stores only its top amount, for every style, for exactly the place its table names.
    if (variant === 'figure' && next.basis !== v.basis && next.basis === 'ceiling') {
      Object.assign(out, { amount_low: '', amount_typical: '', travel_style: 'any', geo_scope: 'exact' });
    }
    setV(out);
  };

  const defs = useMemo(() => {
    const levels = levelsFor(v.category);
    const ceiling = v.basis === 'ceiling';
    const sourceOptions = lookups.sources.map((s) => ({
      value: s.slug,
      label: !s.commercial_use_allowed ? `${s.name} (not usable)`
        : variant === 'figure' && needsReadings(s.source_type) ? `${s.name} (publish from readings)` : s.name,
      disabled: !s.commercial_use_allowed || (variant === 'figure' && needsReadings(s.source_type)),
    }));
    const lock = (def, display) => (locked ? { ...def, readOnly: true, display } : def);
    const list = [
      lock({ key: 'destination_slug', label: 'Place', type: 'select', blank: 'Choose a place',
        options: lookups.destinations.map((d) => ({ value: d.slug, label: d.active ? d.name : `${d.name} (hidden)` })) },
      lookups.destinations.find((d) => d.slug === v.destination_slug)?.name || v.destination_slug),
      lock({ key: 'category', label: 'Category', type: 'select', blank: 'Choose a category', options: FIGURE_CATEGORIES }, categoryLabel(v.category)),
      { key: 'label', label: levels ? 'Name (optional)' : 'Name', maxLength: 80, hint: levels ? undefined : 'For example the name of the attraction or the pass.' },
      lock(levels
        ? { key: 'subcategory', label: 'Level', type: 'select', blank: 'Choose a level', options: levels }
        : { key: 'subcategory', label: 'Short code', maxLength: 64, plain: true, hint: 'Lower-case letters, digits and underscores. It identifies this figure, so keep it the same when the price changes.' },
      levelLabel(v.subcategory)),
      lock({ key: 'unit_type', label: 'The amount is', type: 'select', blank: 'Choose', options: unitsFor(v.category) }, unitWords(v.unit_type)),
      lock({ key: 'basis', label: 'Kind of figure', type: 'select', options: BASIS_OPTIONS,
        hint: 'Typical: an ordinary price. From price: the lowest posted price. Official maximum: a cap from an official table, shown for reference and never added to a total.' },
      basisLabel(v.basis)),
    ];
    if (variant === 'reading') {
      list.push({ key: 'amount', label: 'Amount read', type: 'decimal' });
    } else if (!ceiling) {
      list.push({ key: 'amount_typical', label: v.basis === 'from_price' ? 'Lowest posted price' : 'Typical amount', type: 'decimal' });
    }
    if (!ceiling || variant === 'reading') list.push({ key: 'amount_low', label: 'Low end (optional)', type: 'decimal' });
    list.push({ key: 'amount_high', label: ceiling && variant === 'figure' ? 'Maximum amount' : 'High end (optional)', type: 'decimal' });
    list.push(
      { key: 'currency_code', label: 'Currency', maxLength: 3, plain: true, placeholder: 'Three letters', hint: 'The currency the page shows, as a three-letter code.' },
      { key: 'source_slug', label: 'Source', type: 'select', blank: 'Choose a source', options: sourceOptions },
      { key: 'source_url', label: 'Page address', maxLength: 500, plain: true, placeholder: 'https://' },
      { key: 'observed_on', label: 'Read on', type: 'date' },
    );
    if (variant === 'reading') list.push({ key: 'notes', label: 'How it was chosen (optional)', type: 'area', maxLength: 500 });
    if (variant === 'figure') list.push({ key: 'override_reason', label: 'Reason, if the checks question it (optional)', type: 'area', maxLength: 300,
      hint: 'Leave empty normally. If a check questions the figure and you are sure it is right, say why here.' });

    const more = [
      lock({ key: 'travel_style', label: 'Travel style', type: 'select', options: STYLE_OPTIONS }, styleLabel(v.travel_style)),
      lock({ key: 'applies_to', label: 'Applies to', type: 'select', options: APPLIES_OPTIONS }, appliesLabel(v.applies_to)),
      { key: 'occupancy', label: 'People one room sleeps or one vehicle carries (optional)', type: 'whole', maxLength: 2 },
      lock({ key: 'season_from', label: locked ? 'Season' : 'Season starts (optional)', maxLength: 5, plain: true, placeholder: 'MM-DD' }, seasonText(v.season_from, v.season_to)),
      ...(locked ? [] : [{ key: 'season_to', label: 'Season ends (optional)', maxLength: 5, plain: true, placeholder: 'MM-DD' }]),
      { key: 'source_edition', label: 'Table edition (optional)', maxLength: 80, hint: 'For a figure from a dated table.' },
      { key: 'source_effective_date', label: 'Effective date of the table row (optional)', type: 'date' },
    ];
    if (variant === 'figure') {
      more.push(
        { key: 'geo_scope', label: 'Area the figure describes', type: 'select', options: SCOPE_OPTIONS },
        { key: 'valid_until', label: 'Valid until (optional)', type: 'date', hint: 'After this date the figure is no longer shown.' },
        { key: 'internal_notes', label: 'Notes for yourself (optional)', type: 'area', maxLength: 500 },
      );
    }
    return { main: list, more };
  }, [v, lookups, variant, locked]);

  const problems = problemsIn(v, variant);
  const save = () => {
    const keys = variant === 'reading' ? READING_KEYS : FIGURE_KEYS;
    const row = toFileRow(v, keys);
    row.currency_code = row.currency_code.toUpperCase();
    onSave(row);
  };

  return (
    <div className="ta-form">
      <Fields defs={defs.main} values={v} onChange={onChange} idPrefix={`ta-${variant}`} />
      <button type="button" className="ta-toggle" aria-expanded={showAll} onClick={() => setShowAll((s) => !s)}>
        {showAll ? 'Hide the less common details' : 'Show the less common details'}
      </button>
      {showAll && <Fields defs={defs.more} values={v} onChange={onChange} idPrefix={`ta-${variant}`} />}
      {problems.length > 0 && <ul className="ta-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {error && <p className="ta-error" role="alert">{error}</p>}
      <button type="button" className="btn btn-primary btn-full" disabled={busy || problems.length > 0} onClick={save}>
        {busy ? 'Saving…' : saveLabel}
      </button>
      <div className="spacer-1" />
      <button type="button" className="btn btn-ghost btn-full" onClick={onCancel}>Back</button>
    </div>
  );
}
