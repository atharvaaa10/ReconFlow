import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { sourceFields, sourceLabels, sourceTypes } from "../shared/imports.ts";
import type { MappingInput, SavedMapping, SourceType, UploadDetail, UploadSummary, Validation } from "../shared/imports.ts";
import { api, ApiError, json, message } from "./api.ts";
import { ScheduledImport } from "./scheduled-import.tsx";

const defaultSettings: MappingInput["settings"] = { currency: "INR", amountFormat: "decimal", timeZone: "Asia/Kolkata" };
const initialMapping = (file: UploadDetail): MappingInput => file.finalizedMapping ?? ({
  columns: Object.fromEntries(sourceFields[file.source].filter((field) => file.headers.includes(field.key)).map((field) => [field.key, field.key])),
  settings: defaultSettings,
});

function ImportDetails({ base, file, onFinalized }: { base: string; file: UploadDetail; onFinalized: (file: UploadDetail) => void }) {
  const [mapping, setMapping] = useState<MappingInput>(() => initialMapping(file));
  const [saved, setSaved] = useState<SavedMapping[]>([]);
  const [savedId, setSavedId] = useState("");
  const [profile, setProfile] = useState("");
  const [validation, setValidation] = useState(file.validation);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const draft = file.status === "draft";
  const mappingsPath = `${base}/mappings?source=${file.source}`;

  useEffect(() => {
    let active = true;
    void api<SavedMapping[]>(mappingsPath).then((items) => { if (active) setSaved(items); })
      .catch((reason) => { if (active) setError(message(reason)); });
    return () => { active = false; };
  }, [mappingsPath]);

  function selectProfile(id: string) {
    setSavedId(id);
    setError("");
    const selection = saved.find((item) => item.id === id);
    if (!selection) {
      setMapping(initialMapping(file));
      setProfile("");
      return;
    }
    const absent = Object.values(selection.columns).filter((column) => !file.headers.includes(column));
    const columns = Object.fromEntries(Object.entries(selection.columns).filter(([, column]) => file.headers.includes(column)));
    setMapping({ columns, settings: selection.settings });
    setProfile(selection.name);
    if (absent.length) setError(`This file is missing saved columns: ${absent.join(", ")}.`);
  }

  async function saveProfile() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const item = await api<SavedMapping>(base + "/mappings", json("PUT", { ...mapping, source: file.source, name: profile }));
      setSaved((items) => [...items.filter((existing) => existing.id !== item.id), item].sort((a, b) => a.name.localeCompare(b.name)));
      setSavedId(item.id);
      setNotice(`Saved ${item.name}, version ${item.version}.`);
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  async function finalize(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    setValidation(undefined);
    try {
      const result = await api<{ validation: Validation }>(`${base}/uploads/${file.id}/finalize`, json("POST", mapping));
      setValidation(result.validation);
      onFinalized({ ...file, status: "finalized", finalizedMapping: mapping, validation: result.validation });
    } catch (reason) {
      setError(message(reason));
      if (reason instanceof ApiError && reason.body && typeof reason.body === "object" && "validation" in reason.body) {
        setValidation(reason.body.validation as Validation);
      }
    } finally { setBusy(false); }
  }

  return <section className="card detail">
    <div className="card-head"><div><p className="eyebrow">{sourceLabels[file.source]}</p><h2>{file.filename}</h2></div><Status value={file.status} /></div>
    <p className="muted">{file.rowCount.toLocaleString()} data rows. Preview shows the first {file.preview.length}.</p>
    <div className="table-scroll"><table>
      <thead><tr><th scope="col">Line</th>{file.headers.map((column) => <th scope="col" key={column}>{column}</th>)}</tr></thead>
      <tbody>{file.preview.map(({ line, values }) => <tr key={line}><td>{line}</td>{values.map((value, i) => <td key={i} title={value.length > 48 ? value : undefined}>{value.length > 48 ? value.slice(0, 48) + "…" : value || "—"}</td>)}</tr>)}</tbody>
    </table></div>
    <form onSubmit={finalize} className="mapping">
      <h3>{draft ? "Map columns" : "Finalized mapping"}</h3>
      {draft && saved.length > 0 && <label>Saved mapping
        <select value={savedId} onChange={(e) => selectProfile(e.target.value)}><option value="">Use CSV headers</option>{saved.map((item) => <option key={item.id} value={item.id}>{item.name} · v{item.version}</option>)}</select>
      </label>}
      <fieldset disabled={!draft || busy}>
        <legend>CSV fields</legend>
        <div className="field-grid">{sourceFields[file.source].map((field) => <label key={field.key}>{field.label}{field.optional && <span className="muted"> optional</span>}
          <select required={!field.optional} value={mapping.columns[field.key] ?? ""} onChange={(event) => {
            const { value } = event.target;
            setMapping((current) => {
              const columns = { ...current.columns };
              if (value) columns[field.key] = value;
              else delete columns[field.key];
              return { ...current, columns };
            });
          }}>
            <option value="">{field.optional ? "Skip this field" : "Choose a column"}</option>
            {file.headers.map((header) => <option key={header}>{header}</option>)}
          </select>
        </label>)}</div>
      </fieldset>
      <fieldset disabled={!draft || busy}>
        <legend>Normalization</legend>
        <div className="field-grid three">
          {file.source !== "inventory" && <label>Currency<select value={mapping.settings.currency} onChange={(e) => setMapping({ ...mapping, settings: { ...mapping.settings, currency: e.target.value as MappingInput["settings"]["currency"] } })}><option>INR</option><option>USD</option><option>EUR</option></select></label>}
          {file.source !== "inventory" && <label>Amount format<select value={mapping.settings.amountFormat} onChange={(e) => setMapping({ ...mapping, settings: { ...mapping.settings, amountFormat: e.target.value as MappingInput["settings"]["amountFormat"] } })}><option value="decimal">Decimal · 123.45</option><option value="minor">Minor units · 12345</option></select></label>}
          <label>Reporting time zone<input required value={mapping.settings.timeZone} onChange={(e) => setMapping({ ...mapping, settings: { ...mapping.settings, timeZone: e.target.value } })} /></label>
        </div>
        <p className="muted hint">{file.source === "inventory" ? "Use local dates and whole-unit quantities." : "Timestamp columns must include a UTC offset. The reporting time zone is saved with the import."}</p>
      </fieldset>
      {draft && <div className="mapping-actions">
        <label>Mapping name<input placeholder="For example, store orders" maxLength={80} value={profile} onChange={(e) => setProfile(e.target.value)} /></label>
        <button type="button" className="secondary" disabled={busy || profile.trim().length < 2} onClick={saveProfile}>Save mapping</button>
        <button type="submit" disabled={busy}>{busy ? "Working…" : "Validate and finalize"}</button>
      </div>}
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="success">{notice}</p>}
    </form>
    {validation && <div className="validation" aria-live="polite">
      <h3>Validation results</h3>
      <p>{validation.validRows.toLocaleString()} of {validation.rowCount.toLocaleString()} rows valid · {validation.errorCount.toLocaleString()} errors</p>
      {validation.errors.length > 0 && <div className="table-scroll"><table><thead><tr><th>Line</th><th>Field</th><th>Issue</th></tr></thead>
        <tbody>{validation.errors.map((entry, i) => <tr key={i}><td>{entry.line}</td><td>{entry.field}</td><td>{entry.message}</td></tr>)}</tbody>
      </table></div>}
      {validation.errorCount > validation.errors.length && <p className="muted">Showing the first {validation.errors.length} errors.</p>}
    </div>}
  </section>;
}

function Status({ value }: { value: UploadSummary["status"] }) {
  return <span className={`status ${value}`}>{value === "finalized" ? "Finalized" : "Draft"}</span>;
}

export function Imports({ base }: { base: string }) {
  const [source, setSource] = useState<SourceType>("orders");
  const [uploads, setUploads] = useState<UploadSummary[]>([]);
  const [file, setFile] = useState<UploadDetail | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => setUploads(await api<UploadSummary[]>(base + "/uploads")), [base]);
  useEffect(() => { void refresh().catch((reason) => setError(message(reason))); }, [refresh]);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    try {
      setFile(await api<UploadDetail>(base + "/uploads", { method: "POST", body: new FormData(form) }));
      form.reset();
      await refresh();
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  async function open(id: string) {
    setBusy(true);
    setError("");
    try { setFile(await api<UploadDetail>(`${base}/uploads/${id}`)); }
    catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  return <>
    <header className="page-heading"><p className="eyebrow">Data workspace</p><h1>Imports</h1><p>Upload commerce records, map the columns, and check that every row is ready for reconciliation.</p></header>
    <ScheduledImport base={base} onRefresh={refresh} />
    <section className="card">
      <h2>New import</h2>
      <form onSubmit={upload} className="upload-form">
        <label>Record source<select name="source" value={source} onChange={(e) => setSource(e.target.value as SourceType)}>
          {sourceTypes.map((type) => <option key={type} value={type}>{sourceLabels[type]}</option>)}
        </select></label>
        <label>CSV file<input required type="file" name="file" accept=".csv,text/csv" /></label>
        <button disabled={busy} type="submit">{busy ? "Working…" : "Upload and preview"}</button>
      </form>
      <p className="muted hint">UTF-8 CSV · Up to 1 MiB and 10,000 data rows. <a href={`/api${base}/samples/${source}`} download>Download sample CSV</a></p>
      {error && <p role="alert" className="error">{error}</p>}
    </section>
    {file && <ImportDetails key={file.id} base={base} file={file} onFinalized={(value) => {
      setFile(value);
      void refresh().catch((reason) => setError(message(reason)));
    }} />}
    <section className="card">
      <h2>Recent imports</h2>
      {uploads.length ? <div className="table-scroll"><table>
        <thead><tr><th>File</th><th>Source</th><th>Rows</th><th>Status</th></tr></thead>
        <tbody>{uploads.map((item) => <tr key={item.id}>
          <td><button className="text-button" disabled={busy} onClick={() => void open(item.id)}>{item.filename}</button></td>
          <td>{sourceLabels[item.source]}</td><td>{item.rowCount.toLocaleString()}</td><td><Status value={item.status} /></td>
        </tr>)}</tbody>
      </table></div> : <p className="muted">Your uploads will appear here.</p>}
    </section>
  </>;
}
