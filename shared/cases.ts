import type { Settings, SourceType } from "./imports.ts";
import type { Finding, Workflow } from "./runs.ts";

export const caseStates = ["open", "investigating", "resolved"] as const;
export const exceptionTypes = [
  "amount_mismatch", "missing_deposit", "unmatched_deposit", "missing_refund", "extra_refund", "candidate",
  "ambiguous", "insufficient_evidence", "missing_capture", "missing_order", "duplicate_entry", "conflicting_entry", "quantity_mismatch",
] as const satisfies readonly Finding["status"][];
export type CaseState = (typeof caseStates)[number];
export type MemberChoice = { id: string; email: string; role: "admin" | "reviewer" };
export type CaseSummary = {
  id: string; runId: string; workflow: Workflow; currency: Settings["currency"];
  finding: Omit<Finding, "evidence" | "identifiers">; status: CaseState;
  assigneeId: string | null; createdAt: string; updatedAt: string;
};
export type CaseEvent = {
  kind: "assigned" | "commented" | "status_changed"; actorEmail: string; at: string;
  text: string;
};
export type CaseEvidence = {
  source: SourceType; line: number; filename: string;
  fields: Record<string, string | number | null> | null;
};
export type CaseDetail = CaseSummary & {
  events: CaseEvent[]; evidence: CaseEvidence[]; evidenceTotal: number;
};
export type CaseAction =
  | { action: "assign"; assigneeId: string | null }
  | { action: "comment"; text: string }
  | { action: "status"; status: CaseState; note?: string };
export type CasePage = {
  items: CaseSummary[]; page: number; pages: number; total: number;
  totals: { group: Finding["group"]; currency: string; unresolved: number; withKnownDifference: number; knownDifferenceMinor: string }[];
};
export type Explanation = {
  mode: "ai" | "fallback"; summary: string; uncertainty: string;
  checks: string[]; citations: { source: SourceType; line: number }[];
};
