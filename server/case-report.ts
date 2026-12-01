import type { CaseSummary } from "../shared/cases.ts";

export function csvCell(input: string | number | null) {
  const value = String(input ?? "");
  const safe = typeof input === "string" && /^[\s\u0000-\u001f]*[=+\-@]|^[\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export const reportHeader = ["case_id", "run_id", "workflow", "group", "reference", "finding_status",
  "case_status", "currency", "expected_minor", "observed_minor", "difference_minor", "source_lines", "created_at", "expected_units", "observed_units", "difference_units"]
  .map(csvCell).join(",") + "\r\n";

export function caseCsvRow(item: CaseSummary, sourceLines: string) {
  const { finding } = item;
  return [item.id, item.runId, item.workflow, finding.group, finding.reference, finding.status, item.status,
    finding.units ? null : item.currency, finding.expectedMinor, finding.observedMinor, finding.differenceMinor, sourceLines, item.createdAt,
    finding.units?.expected ?? null, finding.units?.observed ?? null, finding.units?.difference ?? null]
    .map(csvCell).join(",") + "\r\n";
}
