import { useEffect, useState } from "react";
import { sourceLabels } from "../shared/imports.ts";
import { findingGroups, findingLabels, workflowLabels } from "../shared/runs.ts";
import type { Finding, FindingGroup, FindingPage, FindingStatus, RunDetail, RunSummary } from "../shared/runs.ts";
import { api, message } from "./api.ts";

export const statusLabels: Record<FindingStatus, string> = {
  matched: "Matched", amount_mismatch: "Amount mismatch", pending: "Pending deposit",
  missing_deposit: "Overdue deposit", unmatched_deposit: "Unmatched deposit",
  missing_refund: "Missing refund", extra_refund: "Extra refund", candidate: "Candidate match",
  quantity_mismatch: "Quantity mismatch", ambiguous: "Ambiguous", insufficient_evidence: "Insufficient evidence",
  missing_capture: "Missing capture", missing_order: "Missing order",
  duplicate_entry: "Duplicate entry", conflicting_entry: "Conflicting entry",
};

export function RunBadge({ status }: { status: RunSummary["status"] }) {
  return <span className={`status ${status === "completed" ? "finalized" : ""}`}>{status[0].toUpperCase() + status.slice(1)}</span>;
}

export function FindingBadge({ status }: { status: FindingStatus }) {
  return <span className={`status ${status === "matched" ? "finalized" : ""}`}>{statusLabels[status]}</span>;
}

export function PageButtons({ page, pages, change }: { page: number; pages: number; change: (page: number) => void }) {
  if (pages <= 1) return null;
  return <div className="pagination">
    <button className="secondary" type="button" disabled={page <= 1} onClick={() => change(page - 1)}>Previous</button>
    <span>Page {page} of {pages}</span>
    <button className="secondary" type="button" disabled={page >= pages} onClick={() => change(page + 1)}>Next</button>
  </div>;
}

export function findingValue(finding: Pick<Finding, "units" | "expectedMinor" | "observedMinor" | "differenceMinor">, metric: "expected" | "observed" | "difference", currency: string) {
  if (finding.units) {
    const units = finding.units[metric];
    return units === null ? "Unknown" : `${units.toLocaleString()} units`;
  }
  const value = finding[`${metric}Minor`];
  return value === null ? "Unknown" : new Intl.NumberFormat(undefined, { style: "currency", currency }).format(value / 100);
}

function Findings({ base, run }: { base: string; run: RunDetail }) {
  const [group, setGroup] = useState<FindingGroup>(run.workflow === "inventory" ? "inventory" : run.workflow === "refunds" ? "refunds" : "payouts");
  const [page, setPage] = useState(1);
  const [results, setResults] = useState<FindingPage>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void api<FindingPage>(`${base}/runs/${run.id}/findings?group=${group}&page=${page}`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setResults(result); })
      .catch((reason) => { if (!controller.signal.aborted) setError(message(reason)); });
    return () => controller.abort();
  }, [base, run.id, group, page]);

  function select(item: FindingGroup, next: number) {
    if (group === item && page === next) return;
    setResults(undefined); setError(""); setGroup(item); setPage(next);
  }

  const groups = findingGroups.filter((item) => item === "quality" || (run.workflow === "inventory" ? item === "inventory"
    : item !== "inventory" && (run.workflow === "both" || (run.workflow === "payouts" ? item !== "refunds" : item === "refunds"))));
  const filenames = Object.fromEntries(run.snapshots.map((snapshot) => [snapshot.source, snapshot.filename]));
  return <div className="run-findings">
    <h3>Findings</h3>
    <div className="finding-filters" role="group" aria-label="Finding group">
      {groups.map((item) => <button className="secondary" type="button" key={item} aria-pressed={group === item} onClick={() => select(item, 1)}>
        {findingLabels[item]} · {run.resultSummary?.[item]?.total ?? 0}
      </button>)}
    </div>
    {error && <p role="alert" className="error">{error}</p>}
    {results ? <>
      <p className="muted hint">{run.resultSummary?.[group]?.matched ?? 0} matched · {run.resultSummary?.[group]?.needsAttention ?? 0} need attention</p>
      {results.items.length ? <div className="table-scroll"><table>
        <thead><tr><th scope="col">Reference</th><th scope="col">Status</th><th scope="col">Expected</th><th scope="col">Observed</th><th scope="col">Difference</th></tr></thead>
        <tbody>{results.items.map((item, index) => <tr key={`${group}-${page}-${index}`}>
          <td><details><summary>{item.reference}</summary><p>{item.detail}</p>
            {!!item.identifiers.length && <p className="muted">Entries {item.identifiers.slice(0, 15).join(", ")}{item.identifiers.length > 15 ? "…" : ""}</p>}
            <ul>{item.evidence.slice(0, 30).map((row, i) => <li key={i}>{filenames[row.source]} · line {row.line}</li>)}</ul>
            {item.evidence.length > 30 && <p className="muted">Showing 30 of {item.evidence.length} source references.</p>}
          </details></td>
          <td><FindingBadge status={item.status} /></td>
          <td>{findingValue(item, "expected", run.currency)}</td><td>{findingValue(item, "observed", run.currency)}</td><td>{findingValue(item, "difference", run.currency)}</td>
        </tr>)}</tbody>
      </table></div> : <p className="muted">No findings in this group.</p>}
      <PageButtons page={results.page} pages={results.pages} change={(next) => select(group, next)} />
    </> : !error && <p className="muted" role="status">Loading findings…</p>}
  </div>;
}

export function RunResults({ base, run, retry, disabled, review }: {
  base: string; run: RunDetail; retry: () => void; disabled: boolean; review: (runId: string) => void;
}) {
  const active = run.status === "queued" || run.status === "running";
  return <section className="card run-results">
    <div className="card-head"><div><p className="eyebrow">{workflowLabels[run.workflow]}</p><h2>Run details</h2></div><RunBadge status={run.status} /></div>
    <p>{run.from} through {run.through} · {run.location ?? run.currency} · {run.timeZone}</p>
    {run.bankCoverageThrough && <p className="muted">Bank export covers through {run.bankCoverageThrough}.</p>}
    <details className="run-inputs"><summary>Input files and engine version</summary>
      <p>Reconciliation engine v{run.algorithmVersion}</p>
      <ul>{run.snapshots.map((item) => <li key={item.id}>{item.filename} · {sourceLabels[item.source]} · {item.rowCount} rows <small>SHA-256 {item.checksum}</small></li>)}</ul>
    </details>
    {active && <div aria-live="polite" className="run-progress"><label>Processing progress<progress max={100} value={run.progress} /></label><span>{run.progress}% · Attempt {run.attempts}</span></div>}
    {run.status === "failed" && <><p className="error">{run.error ?? "The run could not finish."}</p><button className="secondary retry-button" type="button" disabled={disabled} onClick={retry}>Retry run</button></>}
    {run.status === "completed" && <>
      <button type="button" className="secondary retry-button" onClick={() => review(run.id)}>Review run exceptions</button>
      <Findings key={run.id} base={base} run={run} />
    </>}
  </section>;
}
