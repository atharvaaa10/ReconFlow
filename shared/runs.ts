import type { MappingInput, Settings, SourceType } from "./imports.ts";

export const workflows = ["both", "payouts", "refunds"] as const;
export type Workflow = (typeof workflows)[number];
export const workflowLabels: Record<Workflow, string> = { both: "Payouts and refunds", payouts: "Payouts", refunds: "Refunds" };
export const findingGroups = ["payouts", "refunds", "orders", "quality"] as const;
export type FindingGroup = (typeof findingGroups)[number];
export const findingLabels: Record<FindingGroup, string> = { payouts: "Payouts", refunds: "Refunds", orders: "Order captures", quality: "Import quality" };

export type RunInput = {
  workflow: Workflow;
  ordersId: string;
  settlementsId: string;
  bankId?: string;
  from: string;
  through: string;
  bankCoverageThrough?: string;
};
export type RunSnapshot = {
  id: string; source: SourceType; filename: string; checksum: string;
  rowCount: number; mapping: MappingInput; mappingChecksum: string;
};
export type Evidence = { source: SourceType; line: number };
export type FindingStatus =
  | "matched" | "amount_mismatch" | "pending" | "missing_deposit" | "unmatched_deposit"
  | "missing_refund" | "extra_refund" | "candidate" | "ambiguous" | "insufficient_evidence"
  | "missing_capture" | "missing_order" | "duplicate_entry" | "conflicting_entry";
export type Finding = {
  group: FindingGroup;
  reference: string;
  status: FindingStatus;
  expectedMinor: number | null;
  observedMinor: number | null;
  differenceMinor: number | null;
  detail: string;
  evidence: Evidence[];
  identifiers: string[];
};

export type RunStatus = "queued" | "running" | "completed" | "failed";
export type RunSummary = {
  id: string; status: RunStatus; workflow: Workflow; from: string; through: string;
  currency: Settings["currency"]; createdAt: string; progress: number; attempts: number;
};
export type FindingSummary = Record<FindingGroup, { total: number; matched: number; needsAttention: number }>;
export type RunDetail = RunSummary & {
  snapshots: RunSnapshot[]; timeZone: string; bankCoverageThrough?: string; algorithmVersion: string;
  resultSummary?: FindingSummary; completedAt?: string; error?: string;
};
export type FindingPage = { items: Finding[]; page: number; pages: number; total: number };
