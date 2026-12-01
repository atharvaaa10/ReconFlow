import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { caseStates, exceptionTypes } from "../shared/cases.ts";
import type { CaseAction, CaseDetail, CasePage, CaseState, Explanation, MemberChoice } from "../shared/cases.ts";
import { findingGroups, findingLabels, workflowLabels, workflows } from "../shared/runs.ts";
import { api, json, message } from "./api.ts";
import { FindingBadge, PageButtons, statusLabels } from "./run-results.tsx";

const stateLabel: Record<CaseState, string> = { open: "Open", investigating: "Investigating", resolved: "Resolved" };
const labelDate = (time: string) => new Date(time).toLocaleString();
function money(amount: number | null, currency: string) {
  return amount === null ? "Unknown" : new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount / 100);
}
function totalMoney(amount: string, currency: string) {
  const minor = BigInt(amount);
  const formatter = new Intl.NumberFormat(undefined, { style: "currency", currency });
  return formatter.formatToParts(minor / 100n).map((part) => part.type === "fraction"
    ? new Intl.NumberFormat(undefined, { useGrouping: false, minimumIntegerDigits: 2 }).format(minor % 100n)
    : part.value).join("");
}

function CaseReview({ base, id, members, onChange, close }: {
  base: string; id: string; members: MemberChoice[]; onChange: () => void; close: () => void;
}) {
  const [item, setItem] = useState<CaseDetail>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [note, setNote] = useState("");
  const [comment, setComment] = useState("");
  const [answer, setAnswer] = useState<Explanation>();
  const [explaining, setExplaining] = useState(false);
  const [assignment, setAssignment] = useState<string>();
  const path = `${base}/cases/${id}`;

  useEffect(() => {
    const controller = new AbortController();
    void api<CaseDetail>(path, { signal: controller.signal }).then((detail) => {
      if (!controller.signal.aborted) { setItem(detail); setAssignment(undefined); }
    }).catch((reason) => { if (!controller.signal.aborted) setError(message(reason)); });
    return () => controller.abort();
  }, [path, revision]);

  async function update(action: CaseAction) {
    setBusy(true);
    setError("");
    try {
      await api(path + "/actions", json("POST", action));
      if (action.action === "comment") setComment("");
      if (action.action === "status") setNote("");
      setRevision((value) => value + 1);
      onChange();
    } catch (reason) {
      setError(message(reason));
      setRevision((value) => value + 1);
    } finally { setBusy(false); }
  }
  async function getExplanation() {
    setExplaining(true);
    setAnswer(undefined);
    setError("");
    try { setAnswer(await api<Explanation>(path + "/explain", { method: "POST" })); }
    catch (reason) { setError(message(reason)); }
    finally { setExplaining(false); }
  }
  const currentAssignee = assignment ?? item?.assigneeId ?? "";
  const finding = item?.finding;
  return <section className="card case-detail" id="case-detail" aria-labelledby="case-title">
    <div className="card-head"><h2 id="case-title">{finding?.reference ?? "Case details"}</h2>
      <button className="secondary" type="button" onClick={close}>Close details</button></div>
    {error && <p className="error" role="alert">{error}</p>}
    {!item || !finding ? !error && <p role="status">Loading case…</p> : <>
      <p className="case-tags"><FindingBadge status={finding.status} /> <span className="status">{stateLabel[item.status]}</span></p>
      <p>{finding.detail}</p>
      <dl className="case-amounts">
        <div><dt>Expected</dt><dd>{money(finding.expectedMinor, item.currency)}</dd></div>
        <div><dt>Observed</dt><dd>{money(finding.observedMinor, item.currency)}</dd></div>
        <div><dt>Difference</dt><dd>{money(finding.differenceMinor, item.currency)}</dd></div>
      </dl>
      <div className="review-controls">
        <form className="inline-form" onSubmit={(event) => {
          event.preventDefault();
          void update({ action: "assign", assigneeId: currentAssignee || null });
        }}>
          <label>Assignee<select value={currentAssignee} onChange={(event) => setAssignment(event.target.value)}>
            <option value="">Unassigned</option>
            {item.assigneeId && !members.some((member) => member.id === item.assigneeId) && <option value={item.assigneeId}>Former member</option>}
            {members.map((member) => <option key={member.id} value={member.id}>{member.email}</option>)}
          </select></label>
          <button className="secondary" disabled={busy || currentAssignee === (item.assigneeId ?? "")}>Save assignment</button>
        </form>
        <label>Resolution note<textarea value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} /></label>
        <div className="finding-filters">
          {item.status === "resolved" ? <button type="button" disabled={busy} onClick={() => void update({ action: "status", status: "open", note })}>Reopen</button>
            : <>
              {item.status === "open" && <button className="secondary" type="button" disabled={busy} onClick={() => void update({ action: "status", status: "investigating", note })}>Start investigation</button>}
              <button type="button" disabled={busy || !note.trim()} onClick={() => void update({ action: "status", status: "resolved", note })}>Resolve</button>
            </>}
        </div>
      </div>
      <section className="case-section"><div className="card-head"><h3>Explanation</h3>
        <button className="secondary" disabled={explaining} onClick={() => void getExplanation()}>{explaining ? "Checking evidence…" : "Explain finding"}</button>
      </div>
        {answer && <div className="case-explanation" aria-live="polite">
          <p className="eyebrow">{answer.mode === "ai" ? "AI-assisted explanation" : "Rules-based explanation"}</p>
          {answer.mode === "fallback" && <p className="muted">The local AI model is unavailable or could not produce a verified response.</p>}
          <p>{answer.summary}</p><p>{answer.uncertainty}</p>
          <ul>{answer.checks.map((check) => <li key={check}>{check}</li>)}</ul>
          {answer.citations.length > 0 && <p>{answer.citations.map((citation) => <a className="case-citation"
            key={`${citation.source}-${citation.line}`} href={`#evidence-${citation.source}-${citation.line}`} onClick={() => {
              const row = document.getElementById(`evidence-${citation.source}-${citation.line}`);
              if (row instanceof HTMLDetailsElement) row.open = true;
            }}>
            {citation.source} · line {citation.line}</a>)}</p>}
        </div>}
      </section>
      <section className="case-section"><h3>Source evidence</h3>
        {item.evidence.map((row) => <details id={`evidence-${row.source}-${row.line}`} key={`${row.source}-${row.line}`}>
          <summary>{row.filename} · line {row.line}</summary>
          {row.fields ? <dl className="evidence-fields">{Object.entries(row.fields).map(([key, value]) =>
            <div key={key}><dt>{key.replaceAll("_", " ")}</dt><dd>{value ?? "—"}</dd></div>)}</dl>
            : <p className="muted">This row is unavailable.</p>}
        </details>)}
        {item.evidenceTotal > item.evidence.length && <p className="muted">Showing {item.evidence.length} of {item.evidenceTotal} source rows. The CSV includes all file references.</p>}
      </section>
      <section className="case-section"><h3>Activity</h3>
        {item.events.length ? <ol className="activity-list">{item.events.map((event, index) => <li key={index}>
          <p>{event.text}</p><small>{event.actorEmail} · {labelDate(event.at)}</small>
        </li>)}</ol> : <p className="muted">No review activity yet.</p>}
        <form onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void update({ action: "comment", text: comment }); }}>
          <label>Comment<textarea required maxLength={1000} value={comment} onChange={(event) => setComment(event.target.value)} /></label>
          <button className="secondary" disabled={busy || !comment.trim()}>Add comment</button>
        </form>
      </section>
    </>}
  </section>;
}

export function Cases({ base, runId, clearRun }: { base: string; runId?: string; clearRun: () => void }) {
  const [workflow, setWorkflow] = useState("");
  const [group, setGroup] = useState("");
  const [type, setType] = useState("");
  const [status, setStatus] = useState("");
  const [age, setAge] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState("");
  const [listing, setListing] = useState<CasePage>();
  const [members, setMembers] = useState<MemberChoice[]>([]);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries({ workflow, group, type, status, maxAgeDays: age, runId })) {
    if (value) params.set(name, value);
  }
  const exportQuery = params.toString();
  params.set("page", String(page));
  const query = params.toString();

  useEffect(() => {
    const controller = new AbortController();
    void api<CasePage>(`${base}/cases?${query}`, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setListing(data); })
      .catch((reason) => { if (!controller.signal.aborted) setError(message(reason)); });
    return () => controller.abort();
  }, [base, query, revision]);
  useEffect(() => {
    const controller = new AbortController();
    void api<MemberChoice[]>(base + "/cases/assignees", { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setMembers(data); })
      .catch((reason) => { if (!controller.signal.aborted) setError(message(reason)); });
    return () => controller.abort();
  }, [base]);
  function apply(setter: (value: string) => void, value: string) {
    setter(value); setPage(1); setListing(undefined); setError("");
  }

  async function download() {
    setError("");
    try {
      const response = await fetch(`/api${base}/cases/export?${exportQuery}`);
      if (!response.ok) throw new Error((await response.json()).message ?? "Export failed.");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "reconflow-exceptions.csv";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) { setError(message(reason)); }
  }

  return <>
    <header className="page-heading"><p className="eyebrow">Reconciliation</p><h1>Exceptions</h1><p>Investigate and resolve findings from completed runs.</p></header>
    {error && <p className="error" role="alert">{error}</p>}
    <section className="card">
      <div className="card-head"><h2>Review queue</h2><button className="secondary" onClick={() => void download()}>Export CSV</button></div>
      {runId && <p className="hint">Showing one run. <button className="text-button" onClick={() => { setListing(undefined); setPage(1); clearRun(); }}>Show all runs</button></p>}
      <div className="field-grid case-filters">
        <label>Workflow<select value={workflow} onChange={(e) => apply(setWorkflow, e.target.value)}><option value="">Any workflow</option>
          {workflows.map((value) => <option key={value} value={value}>{workflowLabels[value]}</option>)}</select></label>
        <label>Finding group<select value={group} onChange={(e) => apply(setGroup, e.target.value)}><option value="">Any group</option>
          {findingGroups.map((value) => <option key={value} value={value}>{findingLabels[value]}</option>)}</select></label>
        <label>Finding type<select value={type} onChange={(e) => apply(setType, e.target.value)}><option value="">Any type</option>
          {exceptionTypes.map((value) => <option key={value} value={value}>{statusLabels[value]}</option>)}</select></label>
        <label>Case status<select value={status} onChange={(e) => apply(setStatus, e.target.value)}><option value="">Any status</option>
          {caseStates.map((value) => <option key={value} value={value}>{stateLabel[value]}</option>)}</select></label>
        <label>Case age<select value={age} onChange={(e) => apply(setAge, e.target.value)}><option value="">Any age</option>
          {[7, 30, 90].map((value) => <option key={value} value={value}>Last {value} days</option>)}</select></label>
      </div>
      {listing && !!listing.totals.length && <div className="case-totals">
        <h3>Unresolved impact</h3>
        <p className="muted">Known absolute differences by type and currency. Related findings can overlap.</p>
        <ul>{listing.totals.map((total) => <li key={`${total.group}-${total.currency}`}>
          {findingLabels[total.group]} · {total.unresolved} unresolved · {total.withKnownDifference
            ? totalMoney(total.knownDifferenceMinor, total.currency) + ` across ${total.withKnownDifference} with known differences`
            : "Amount unknown"}
        </li>)}</ul>
      </div>}
      {listing?.items.length ? <>
        <p className="muted hint">{listing.total} {listing.total === 1 ? "case" : "cases"}</p>
        <div className="table-scroll"><table>
          <thead><tr><th>Reference</th><th>Finding</th><th>Status</th><th>Assignee</th><th>Difference</th></tr></thead>
          <tbody>{listing.items.map((item) => <tr key={item.id}>
            <td><a aria-current={selected === item.id ? "true" : undefined} href="#case-detail" onClick={() => setSelected(item.id)}>{item.finding.reference}</a></td>
            <td><FindingBadge status={item.finding.status} /></td><td>{stateLabel[item.status]}</td>
            <td>{item.assigneeId ? members.find((member) => member.id === item.assigneeId)?.email ?? "Former member" : "Unassigned"}</td>
            <td>{money(item.finding.differenceMinor, item.currency)}</td>
          </tr>)}</tbody>
        </table></div>
        <PageButtons page={listing.page} pages={listing.pages} change={(value) => { setListing(undefined); setPage(value); }} />
      </> : <p className="muted hint" role="status">{listing ? "No matching cases. New runs may take a moment to appear." : "Loading cases…"}</p>}
      <button className="text-button hint" onClick={() => { setError(""); setRevision((value) => value + 1); }}>Refresh queue</button>
    </section>
    {selected && <CaseReview key={selected} base={base} id={selected} members={members}
      onChange={() => setRevision((value) => value + 1)} close={() => setSelected("")} />}
  </>;
}
