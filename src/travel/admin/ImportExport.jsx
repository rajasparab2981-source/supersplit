import React, { useRef, useState } from 'react';
import { downloadText } from '../../lib/csv';
import { ConfirmSheet } from '../../ui/primitives';
import { adminExport, adminImportRows } from '../data';
import { FILE_COLUMNS, FILE_KINDS, readDataFile, writeCsvObjects } from './csv';
import { friendlyError, plural } from './format';

const KIND_LABELS = {
  currencies: 'Currencies', countries: 'Countries', cities: 'Cities', destinations: 'Places', sources: 'Sources',
  benchmarks: 'Figures', observations: 'Readings', visa: 'Visa entries', seasonal: 'Seasons and climate', holidays: 'Public holidays',
};
const PREVIEW_ROWS = 5;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

const rowSummary = (row, columns) => columns.map((c) => row[c]).filter((x) => x !== '').slice(0, 4).join(' · ') || '(empty row)';

/** Load a whole data file, or download one. */
export function ImportExport({ toast, onChanged }) {
  const [kind, setKind] = useState('benchmarks');
  const [file, setFile] = useState(null);     // { name, parsed }
  const [report, setReport] = useState(null); // what the database answered
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);     // 'import' | 'export' | null
  const [confirm, setConfirm] = useState(false);
  const [exported, setExported] = useState(null);
  const input = useRef(null);

  const reset = () => { setFile(null); setReport(null); setError(null); if (input.current) input.current.value = ''; };
  const pickKind = (k) => { setKind(k); setExported(null); reset(); };

  const pickFile = async (e) => {
    const f = e.target.files && e.target.files[0];
    setReport(null);
    setError(null);
    if (!f) { setFile(null); return; }
    if (f.size > MAX_FILE_BYTES) { setFile({ name: f.name, parsed: { ok: false, columns: [], rows: [], problems: ['The file is larger than 5 MB. Split it into smaller files.'] } }); return; }
    try {
      setFile({ name: f.name, parsed: readDataFile(kind, await f.text()) });
    } catch {
      setFile({ name: f.name, parsed: { ok: false, columns: [], rows: [], problems: ['The file could not be opened.'] } });
    }
  };

  const runImport = async () => {
    setConfirm(false);
    setBusy('import');
    setError(null);
    setReport(null);
    try {
      const res = await adminImportRows(kind, file.parsed.rows);
      setReport(res);
      if (res.ok) { toast(`Import finished: ${plural(res.processed, 'row')} read.`, 'success'); onChanged(); }
      else toast('Nothing was imported: some rows need fixing.', 'error');
    } catch (e) {
      const text = friendlyError(e);
      setError(text);
      toast(text, 'error');
    } finally { setBusy(null); }
  };

  const runExport = async () => {
    setBusy('export');
    setError(null);
    setExported(null);
    try {
      const doc = await adminExport(kind);
      const columns = Array.isArray(doc.columns) && doc.columns.length ? doc.columns : FILE_COLUMNS[kind];
      downloadText(`${kind}.csv`, writeCsvObjects(columns, doc.rows || []));
      const text = `${plural((doc.rows || []).length, 'row')} written to ${kind}.csv.`;
      setExported(text);
      toast(text, 'success');
    } catch (e) {
      const text = friendlyError(e);
      setError(text);
      toast(text, 'error');
    } finally { setBusy(null); }
  };

  const parsed = file?.parsed;
  return (
    <React.Fragment>
      <div className="field" style={{ marginTop: 6 }}>
        <label className="field-label" htmlFor="ta-io-kind">Kind of data</label>
        <select id="ta-io-kind" value={kind} onChange={(e) => pickKind(e.target.value)}>
          {FILE_KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]} ({k}.csv)</option>)}
        </select>
      </div>

      <div className="section-head"><h2>Import a file</h2></div>
      <div className="note-card">
        <p><b>All or nothing.</b> If any row has a mistake, nothing at all is stored and the rows at fault are listed, so a file is never half-loaded.</p>
        <p>Imported figures arrive unverified. A row the checks question is held for review and the current figure stays. Importing the same file twice changes nothing.</p>
      </div>
      <div className="field" style={{ marginTop: 14 }}>
        <label className="field-label" htmlFor="ta-io-file">Choose a .csv file</label>
        <input id="ta-io-file" ref={input} type="file" accept=".csv,text/csv" onChange={pickFile} />
      </div>

      {parsed && !parsed.ok && (
        <div className="note-card ta-problem" role="alert">
          <p><b>{file.name} cannot be imported as {KIND_LABELS[kind].toLowerCase()}.</b></p>
          <ul className="ta-problems">{parsed.problems.map((p) => <li key={p}>{p}</li>)}</ul>
          <details className="ta-details"><summary>Columns this file must have</summary><p>{FILE_COLUMNS[kind].join(', ')}</p></details>
        </div>
      )}

      {parsed && parsed.ok && (
        <React.Fragment>
          <p className="ta-lead"><b>{file.name}</b>: {plural(parsed.rows.length, 'row')}, and the columns are right.{parsed.rows.length > PREVIEW_ROWS ? ` The first ${PREVIEW_ROWS} are shown.` : ''}</p>
          {parsed.rows.length > 0 && (
            <div className="list-card">
              {parsed.rows.slice(0, PREVIEW_ROWS).map((r, i) => (
                <details key={i} className="ta-preview">
                  <summary><span className="list-title"><b>Row {i + 1}</b></span><span className="list-sub">{rowSummary(r, parsed.columns)}</span></summary>
                  {parsed.columns.filter((c) => r[c] !== '').map((c) => <p key={c}><span>{c}</span> {r[c]}</p>)}
                </details>
              ))}
            </div>
          )}
          <div className="spacer-2" />
          <button type="button" className="btn btn-primary btn-full" disabled={busy !== null || parsed.rows.length === 0} onClick={() => setConfirm(true)}>
            {busy === 'import' ? 'Importing…' : `Import ${plural(parsed.rows.length, 'row')}`}
          </button>
        </React.Fragment>
      )}

      {report && report.ok && (
        <div className="note-card" role="status">
          <p><b>Imported.</b> {plural(report.processed, 'row')} read: {report.inserted} added, {report.updated} changed, {report.unchanged} already the same, {report.retired} retired.</p>
          {report.flagged > 0 && <p><b>{plural(report.flagged, 'row')} held for review</b> because a check questioned {report.flagged === 1 ? 'it' : 'them'}. Look under Figures (status “Held for review”) or Readings.</p>}
        </div>
      )}
      {report && !report.ok && (
        <div className="note-card ta-problem" role="alert">
          <p><b>Nothing was imported.</b> {plural((report.errors || []).length, 'row')} need fixing. Correct the file and import it again.</p>
          <ul className="ta-problems">
            {(report.errors || []).slice(0, 50).map((er, i) => (
              <li key={i}>{/^row \d+/i.test(er.message || '') ? er.message.replace(/^row/, 'Row') : `${er.row ? `Row ${er.row}: ` : ''}${er.message}`}</li>
            ))}
          </ul>
          {(report.errors || []).length > 50 && <p>Only the first 50 are listed.</p>}
        </div>
      )}

      <div className="section-head"><h2>Export a file</h2></div>
      <p className="muted-note">Downloads everything currently stored for this kind as {kind}.csv, in the same layout an import expects. Retired figures and rejected readings are left out.</p>
      <button type="button" className="btn btn-ghost btn-full" disabled={busy !== null} onClick={runExport}>
        {busy === 'export' ? 'Preparing…' : `Export ${KIND_LABELS[kind].toLowerCase()}`}
      </button>
      {exported && <p className="ta-hint" role="status">{exported}</p>}
      {error && <p className="ta-error" role="alert">{error}</p>}

      <ConfirmSheet open={confirm} onClose={() => setConfirm(false)} onConfirm={runImport} tone="primary"
        title={`Import ${parsed?.rows?.length || 0} rows?`} confirmLabel="Import"
        message={`${file?.name || 'This file'} will be loaded as ${KIND_LABELS[kind].toLowerCase()}. Rows that differ from what is stored replace it. If any row has a mistake, nothing is stored.`} />
    </React.Fragment>
  );
}
