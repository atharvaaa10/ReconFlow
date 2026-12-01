import type { MappingInput, Settings, SourceType } from "./imports.ts";

export const workflows = ["both", "payouts", "refunds", "inventory"] as const;
export type Workflow = (typeof workflows)[number];
export const workflowLabels: Record<Workflow, string> = { both: "Payouts and refunds", payouts: "Payouts", refunds: "Refunds", inventory: "Inventory" };
export const findingGroups = ["payouts", "refunds", "orders", "quality", "inventory"] as const;
export type FindingGroup = (typeof findingGroups)[number];
export const findingLabels: Record<FindingGroup, string> = { payouts: "Payouts", refunds: "Refunds", orders: "Order captures", quality: "Import quality", inventory: "Inventory" };

export type RunInput = {
  workflow: Workflow;
  ordersId?: string;
  settlementsId?: string;
  inventoryId?: string;
  location?: string;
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
  | "missing_capture" | "missing_order" | "duplicate_entry" | "conflicting_entry" | "quantity_mismatch";
export type Finding = {
  group: FindingGroup;
  reference: string;
  status: FindingStatus;
  expectedMinor: number | null;
  observedMinor: number | null;
  differenceMinor: number | null;
  units?: { expected: number | null; observed: number | null; difference: number | null };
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
  resultSummary?: Partial<FindingSummary>; completedAt?: string; error?: string; location?: string;
};
export type FindingPage = { items: Finding[]; page: number; pages: number; total: number };
