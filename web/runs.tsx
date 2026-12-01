import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { sourceLabels, sourceTypes } from "../shared/imports.ts";
import type { SourceType, UploadSummary } from "../shared/imports.ts";
import { workflowLabels, workflows } from "../shared/runs.ts";
import type { RunDetail, RunInput, RunSummary, Workflow } from "../shared/runs.ts";
import { api, message } from "./api.ts";
import { PageButtons, RunBadge, RunResults } from "./run-results.tsx";

type History = { items: RunSummary[]; page: number; pages: number; total: number };

export function Runs({ base, review }: { base: string; review: (runId: string) => void }) {
  const [workflow, setWorkflow] = useState<Workflow>("both");
  const [uploads, setUploads] = useState<UploadSummary[]>();
  const [history, setHistory] = useState<History>();
  const [historyPage, setHistoryPage] = useState(1);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [selection, setSelection] = useState<{ id: string }>();
  const [run, setRun] = useState<RunDetail>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState("");
  const [through, setThrough] = useState("");
  const [coverage, setCoverage] = useState("");
  const requestKey = useRef<{ payload: string; key: string } | null>(null);
  const submitting = useRef(false);
  const inventory = workflow === "inventory";
  const requiredSources: SourceType[] = inventory ? ["inventory"] : workflow === "refunds" ? ["orders", "settlements"] : ["orders", "settlements", "bank-deposits"];
  const requiresBank = requiredSources.includes("bank-deposits");

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all(sourceTypes.map((source) => api<UploadSummary[]>(
      `${base}/uploads?status=finalized&source=${source}`, { signal: controller.signal },
    ))).then((lists) => { if (!controller.signal.aborted) setUploads(lists.flat()); })
      .catch((reason) => { if (!controller.signal.aborted) setError(message(reason)); });
    return () => controller.abort();
  }, [base]);
  useEffect(() => {
    const controller = new AbortController();
    void api<History>(`${base}/runs?page=${historyPage}`, { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setHistory(value); })
      .catch((reason) => { if (!controller.signal.aborted) setError(message(reason)); });
    return () => controller.abort();
  }, [base, historyPage, historyRevision]);
  useEffect(() => {
    if (!selection) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const path = `${base}/runs/${selection.id}`;
    async function poll() {
      try {
        const value = await api<RunDetail>(path, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setRun(value);
        if (value.status === "queued" || value.status === "running") timer = setTimeout(poll, 1000);
        else setHistoryRevision((count) => count + 1);
      } catch (reason) {
        if (!controller.signal.aborted) setError(message(reason));
      }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [base, selection]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const values = new FormData(event.currentTarget);
    const value = (name: string) => String(values.get(name) ?? "");
    const input: RunInput = {
      workflow, from, through,
      ...(inventory ? { inventoryId: value("inventory"), location: value("location").trim() }
        : { ordersId: value("orders"), settlementsId: value("settlements") }),
      ...(requiresBank ? { bankId: value("bank-deposits"), bankCoverageThrough: coverage } : {}),
    };
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const payload = JSON.stringify(input);
      if (requestKey.current?.payload !== payload) requestKey.current = { payload, key: crypto.randomUUID() };
      const result = await api<RunDetail>(base + "/runs", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": requestKey.current.key }, body: payload,
      });
      requestKey.current = null;
      setRun(result);
      setSelection({ id: result.id });
      setHistoryPage(1);
      setHistoryRevision((count) => count + 1);
    } catch (reason) { setError(message(reason)); }
    finally { submitting.current = false; setBusy(false); }
  }

  async function retry() {
    if (!run || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await api<RunDetail>(`${base}/runs/${run.id}/retry`, { method: "POST" });
      setRun(result);
      setSelection({ id: result.id });
      setHistoryRevision((count) => count + 1);
    } catch (reason) { setError(message(reason)); }
    finally { submitting.current = false; setBusy(false); }
  }

  function uploadSelect(source: SourceType) {
    const choices = uploads?.filter((upload) => upload.source === source) ?? [];
    return <label>{sourceLabels[source]}<select name={source} required defaultValue="">
      <option value="">{choices.length ? "Select a finalized file" : "No finalized files"}</option>
      {choices.map((item) => <option value={item.id} key={item.id}>{item.filename} · {new Date(item.createdAt).toLocaleString()}</option>)}
    </select></label>;
  }
  const missingInputs = requiredSources.some((source) => !uploads?.some((item) => item.source === source));

  return <>
    <header className="page-heading"><p className="eyebrow">Reconciliation</p><h1>Runs</h1><p>Compare finalized imports and reopen the results any time.</p></header>
    {error && <p className="error" role="alert">{error}</p>}
    <section className="card">
      <h2>New run</h2>
      <form onSubmit={submit} className="run-form">
        <label>Workflow<select value={workflow} onChange={(e) => setWorkflow(e.target.value as Workflow)}>
          {workflows.map((item) => <option key={item} value={item}>{workflowLabels[item]}</option>)}
        </select></label>
        <fieldset><legend>Finalized imports</legend><div className="field-grid three">
          {requiredSources.map((source) => <div key={source}>{uploadSelect(source)}</div>)}
          {inventory && <label>Warehouse<input name="location" required maxLength={120} placeholder="WH-01" /></label>}
        </div></fieldset>
        <fieldset><legend>Reporting dates</legend><div className="field-grid three">
          <label>Start date<input type="date" required value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>End date<input type="date" required min={from || undefined} value={through} onChange={(e) => setThrough(e.target.value)} /></label>
          {requiresBank && <label>Bank export covers through<input type="date" required value={coverage} onChange={(e) => setCoverage(e.target.value)} /></label>}
        </div>
          {requiresBank && <p className="muted hint">Use the last day the bank export covers, even when no deposits posted that day.</p>}
          <button className="text-button hint" type="button" onClick={() => { setFrom("2026-11-01"); setThrough("2026-11-15"); setCoverage("2026-11-15"); }}>Use sample dates</button>
        </fieldset>
        {uploads && missingInputs && <p className="muted">Finalize one file for each selected source on the Imports page.</p>}
        <button type="submit" disabled={busy || missingInputs}>{busy ? "Working…" : "Start reconciliation"}</button>
      </form>
    </section>
    {selection && run?.id === selection.id && <RunResults key={run.id} base={base} run={run} retry={() => void retry()} disabled={busy} review={review} />}
    {selection && run?.id !== selection.id && !error && <p role="status">Loading run…</p>}
    <section className="card"><h2>Run history</h2>
      {history?.items.length ? <div className="table-scroll"><table><thead><tr><th>Created</th><th>Workflow</th><th>Reporting period</th><th>Status</th></tr></thead>
        <tbody>{history.items.map((item) => <tr key={item.id}>
          <td><button className="text-button" onClick={() => { setError(""); setSelection({ id: item.id }); }}>{new Date(item.createdAt).toLocaleString()}</button></td>
          <td>{workflowLabels[item.workflow]}</td><td>{item.from} through {item.through}</td><td><RunBadge status={run?.id === item.id ? run.status : item.status} /></td>
        </tr>)}</tbody></table></div> : <p className="muted">{history ? "Completed and queued runs will appear here." : "Loading run history…"}</p>}
      {history && <PageButtons page={history.page} pages={history.pages} change={setHistoryPage} />}
    </section>
  </>;
}
