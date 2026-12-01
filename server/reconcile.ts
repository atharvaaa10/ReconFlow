import type { SourceType } from "../shared/imports.ts";
import { findingGroups } from "../shared/runs.ts";
import type { Evidence, Finding, FindingGroup, FindingStatus, FindingSummary, Workflow } from "../shared/runs.ts";

import { compareInventory } from "./inventory.ts";

export const algorithmVersion = "1.0.0";
export const inventoryVersion = "inventory-1.0.0";
export type Row = { line: number; fields: Record<string, string | number | null> };
type Inputs = { orders: Row[]; settlements: Row[]; bank: Row[]; inventory?: Row[] };
type Period = { workflow: Workflow; from: string; through: string; timeZone: string; bankCoverageThrough?: string; location?: string };

function groupBy<T>(rows: T[], keyFor: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyFor(row);
    const existing = groups.get(key);
    if (existing) existing.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

const field = (row: Row, key: string) => row.fields[key] as string;
const amount = (row: Row) => row.fields.amount_minor as number;
const sum = (rows: Row[]) => rows.reduce((total, row) => total + amount(row), 0);
const evidence = (source: SourceType, rows: Row[]): Evidence[] => rows.map(({ line }) => ({ source, line }));
const refs = (rows: Row[], key: string) => rows.map((row) => field(row, key));
const composite = (...parts: (string | number)[]) => JSON.stringify(parts);

function finding(group: FindingGroup, reference: string, status: FindingStatus, detail: string,
  sourceRows: Evidence[], expectedMinor: number | null = null, observedMinor: number | null = null, identifiers: string[] = []): Finding {
  return {
    group, reference, status, detail, evidence: sourceRows, expectedMinor, observedMinor, identifiers,
    differenceMinor: expectedMinor === null || observedMinor === null ? null : observedMinor - expectedMinor,
  };
}

function uniqueRows(source: SourceType, rows: Row[], idField: string, findings: Finding[]) {
  const rowsKept: Row[] = [];
  const conflicting: Row[] = [];
  for (const [key, matches] of groupBy(rows, (row) => field(row, idField))) {
    const first = matches[0];
    if (matches.length === 1) {
      rowsKept.push(first);
      continue;
    }
    const same = matches.every((row) => Object.entries(first.fields).every(([name, value]) => row.fields[name] === value));
    if (same) rowsKept.push(first);
    else conflicting.push(...matches);
    findings.push(finding("quality", key, same ? "duplicate_entry" : "conflicting_entry",
      same ? `Identical records repeated. Line ${first.line} was retained for calculations.`
        : "This identifier has conflicting records. Affected conclusions require review.",
      evidence(source, matches)));
  }
  return { rows: rowsKept, conflicting };
}

function dateReader(timeZone: string) {
  const formatter = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const dates = new Map<string, string>();
  return (timestamp: string) => {
    let date = dates.get(timestamp);
    if (!date) {
      const parts = formatter.formatToParts(new Date(timestamp));
      date = ["year", "month", "day"].map((unit) => parts.find(({ type }) => type === unit)?.value).join("-");
      dates.set(timestamp, date);
    }
    return date;
  };
}

type Deduped = ReturnType<typeof uniqueRows>;
type DateReader = ReturnType<typeof dateReader>;

function comparePayouts(orderData: Deduped, settlementData: Deduped, bankData: Deduped, period: Period, localDate: DateReader, findings: Finding[]) {
  const inPeriod = (row: Row, key = "occurred_at") => {
    const date = localDate(field(row, key));
    return date >= period.from && date <= period.through;
  };
  const referenceKey = (row: Row) => field(row, "deposit_ref");
  const orderKey = (row: Row) => field(row, "order_id");
  const batches = groupBy(settlementData.rows, (row) => field(row, "batch_id"));
  const blockedBatches = groupBy(settlementData.conflicting, (row) => field(row, "batch_id"));
  const bankCovered = bankData.rows.filter((row) => localDate(field(row, "posted_at")) <= period.bankCoverageThrough!);
  const bankByRef = groupBy(bankCovered, referenceKey);
  const blockedDeposits = groupBy(bankData.conflicting, referenceKey);
  const selectedRefs = new Set([...settlementData.rows, ...settlementData.conflicting].map(referenceKey));
  const batchesByReference = new Map<string, Set<string>>();
  for (const row of [...settlementData.rows, ...settlementData.conflicting]) {
    const id = field(row, "batch_id");
    const key = referenceKey(row);
    const ids = batchesByReference.get(key) ?? new Set<string>();
    ids.add(id);
    batchesByReference.set(key, ids);
  }

  for (const batchId of new Set([...batches.keys(), ...blockedBatches.keys()])) {
    const rows = batches.get(batchId) ?? [];
    const conflicted = blockedBatches.get(batchId) ?? [];
    const allRows = [...rows, ...conflicted];
    if (!allRows.some((row) => inPeriod(row))) continue;
    const batchEvidence = evidence("settlements", allRows);
    const depositRef = referenceKey(allRows[0]);
    const due = field(allRows[0], "expected_deposit_date");
    const observed = bankByRef.get(depositRef) ?? [];
    const blocked = blockedDeposits.get(depositRef) ?? [];
    if (conflicted.length || allRows.some((row) => referenceKey(row) !== depositRef || field(row, "expected_deposit_date") !== due)
      || (batchesByReference.get(depositRef)?.size ?? 0) > 1 || observed.length > 1 || blocked.length) {
      findings.push(finding("payouts", batchId, "insufficient_evidence", "Batch or deposit identifiers do not resolve to one consistent payout.",
        [...batchEvidence, ...evidence("bank-deposits", [...observed, ...blocked])]));
      continue;
    }
    const expected = rows.reduce((total, row) => {
      const type = field(row, "entry_type");
      return total + amount(row) * (type === "capture" || type === "adjustment_credit" ? 1 : -1);
    }, 0);
    if (!observed.length) {
      const pending = due > period.bankCoverageThrough!;
      findings.push(finding("payouts", batchId, pending ? "pending" : "missing_deposit",
        pending ? `Expected deposit on ${due}, after the declared bank coverage.` : `No bank credit for ${depositRef}, due ${due}.`,
        batchEvidence, expected));
      continue;
    }
    const paid = amount(observed[0]);
    findings.push(finding("payouts", batchId, paid === expected ? "matched" : "amount_mismatch",
      paid === expected ? "Recorded settlement entries agree with the bank credit." : "Net settlement and bank credit differ.",
      [...batchEvidence, ...evidence("bank-deposits", observed)], expected, paid));
  }

  for (const [ref, rows] of bankByRef) {
    if (!selectedRefs.has(ref) && rows.some((row) => inPeriod(row, "posted_at"))) {
      const blocked = blockedDeposits.get(ref) ?? [];
      findings.push(finding("payouts", ref, rows.length > 1 || blocked.length ? "insufficient_evidence" : "unmatched_deposit",
        "The bank reference has no corresponding batch in this settlement export.",
        evidence("bank-deposits", [...rows, ...blocked]), null, rows.length === 1 && !blocked.length ? amount(rows[0]) : null));
    }
  }

  const orders = groupBy(orderData.rows.filter((row) => field(row, "record_type") === "order"), orderKey);
  const badOrders = groupBy(orderData.conflicting.filter((row) => field(row, "record_type") === "order"), orderKey);
  const captures = groupBy(settlementData.rows.filter((row) => field(row, "entry_type") === "capture"), orderKey);
  const badCaptures = groupBy(settlementData.conflicting.filter((row) => field(row, "entry_type") === "capture"), orderKey);
  for (const id of new Set([...orders.keys(), ...captures.keys(), ...badOrders.keys(), ...badCaptures.keys()])) {
    const order = orders.get(id) ?? [];
    const payments = captures.get(id) ?? [];
    const orderIssues = badOrders.get(id) ?? [];
    const paymentIssues = badCaptures.get(id) ?? [];
    const orderRows = [...order, ...orderIssues];
    const paymentRows = [...payments, ...paymentIssues];
    if (![...orderRows, ...paymentRows].some((row) => inPeriod(row))) continue;
    const proof = [...evidence("orders", orderRows), ...evidence("settlements", paymentRows)];
    if (order.length > 1 || orderIssues.length || paymentIssues.length) {
      findings.push(finding("orders", id, "insufficient_evidence", "Order or capture identifiers require review.", proof));
      continue;
    }
    const expected = order.length ? amount(order[0]) : null;
    const observed = payments.length ? sum(payments) : null;
    const status = expected === null ? "missing_order" : observed === null ? "missing_capture" : expected === observed ? "matched" : "amount_mismatch";
    const details = {
      missing_order: "A capture references an order absent from the order export.",
      missing_capture: "The order has no capture in the settlement export.",
      matched: "The order gross amount agrees with its recorded captures.",
      amount_mismatch: "The order gross amount differs from its recorded captures.",
    };
    findings.push(finding("orders", id, status, details[status], proof, expected, observed));
  }
}

function compareRefunds(orderData: Deduped, settlementData: Deduped, period: Period, localDate: DateReader, findings: Finding[]) {
  const isRefund = (row: Row) => field(row, "record_type") === "refund";
  const isSettlementRefund = (row: Row) => field(row, "entry_type") === "refund";
  const due = (row: Row) => {
    const date = localDate(field(row, "occurred_at"));
    return date >= period.from && date <= period.through;
  };
  const exact = (row: Row) => composite(field(row, "order_id"), field(row, "refund_ref"));
  const soft = (row: Row) => composite(field(row, "order_id"), amount(row), localDate(field(row, "occurred_at")));
  const byOrder = (row: Row) => field(row, "order_id");
  const orders = groupBy(orderData.rows.filter(isRefund), byOrder);
  const payments = groupBy(settlementData.rows.filter(isSettlementRefund), byOrder);
  const badOrders = groupBy(orderData.conflicting.filter(isRefund), byOrder);
  const badPayments = groupBy(settlementData.conflicting.filter(isSettlementRefund), byOrder);
  for (const id of new Set([...orders.keys(), ...payments.keys(), ...badOrders.keys(), ...badPayments.keys()])) {
    const expected = orders.get(id) ?? [];
    const observed = payments.get(id) ?? [];
    const conflictedOrders = badOrders.get(id) ?? [];
    const conflictedPayments = badPayments.get(id) ?? [];
    if (conflictedOrders.length || conflictedPayments.length) {
      const relatedOrders = [...expected, ...conflictedOrders];
      const relatedPayments = [...observed, ...conflictedPayments];
      if ([...relatedOrders, ...relatedPayments].some(due)) {
        findings.push(finding("refunds", id, "insufficient_evidence", "Conflicting source records prevent a reliable refund comparison.",
          [...evidence("orders", relatedOrders), ...evidence("settlements", relatedPayments)]));
      }
      continue;
    }
    const claimed = new Set<Row>();
    const actualByRef = groupBy(observed.filter((row) => field(row, "refund_ref")), exact);
    const referenced = expected.filter((row) => field(row, "refund_ref"));
    function compare(left: Row[], right: Row[], fallback: boolean) {
      for (const row of right) claimed.add(row);
      if (!left.some(due)) return;
      const names = refs(left, "record_id");
      const reference = names.length === 1 ? names[0] : `${id} · ${names.length} expectations`;
      const proof = [...evidence("orders", left), ...evidence("settlements", right)];
      const value = sum(left);
      const identifiers = refs(right, "entry_id");
      if (left.length > 1 || right.length > 1) {
        findings.push(finding("refunds", reference, "ambiguous", "Several records could represent the same refund. Review the source rows.",
          proof, left.length === 1 ? value : null, null, identifiers));
      } else if (!right.length) {
        findings.push(finding("refunds", reference, "missing_refund", "No matching refund in the settlement export.", proof, value));
      } else {
        const paid = amount(right[0]);
        const status = fallback ? "candidate" : value === paid ? "matched" : "amount_mismatch";
        const detail = fallback ? "One candidate agrees on order, amount, and local date. A reviewer must confirm it."
          : status === "matched" ? "The referenced refund agrees with the expected amount." : "The referenced refund has a different amount.";
        findings.push(finding("refunds", reference, status, detail, proof, value, paid, identifiers));
      }
    }
    for (const [key, left] of groupBy(referenced, exact)) compare(left, actualByRef.get(key) ?? [], false);
    const fallbackObserved = groupBy(observed.filter((row) => !claimed.has(row)), soft);
    for (const [key, left] of groupBy(expected.filter((row) => !field(row, "refund_ref")), soft)) {
      compare(left, fallbackObserved.get(key) ?? [], true);
    }
    for (const row of observed) {
      if (!claimed.has(row) && due(row)) {
        const reference = field(row, "entry_id");
        findings.push(finding("refunds", reference, "extra_refund", "A settlement refund has no corresponding expected refund.",
          evidence("settlements", [row]), null, amount(row), [reference]));
      }
    }
  }
}

export function reconcile(inputs: Inputs, period: Period) {
  const findings: Finding[] = [];
  if (period.workflow === "inventory") {
    const data = uniqueRows("inventory", inputs.inventory ?? [], "record_id", findings);
    findings.push(...compareInventory(data, period.from, period.through, period.location ?? ""));
  } else {
    const localDate = dateReader(period.timeZone);
    const orders = uniqueRows("orders", inputs.orders, "record_id", findings);
    const settlements = uniqueRows("settlements", inputs.settlements, "entry_id", findings);
    if (period.workflow !== "refunds") {
      const bank = uniqueRows("bank-deposits", inputs.bank, "deposit_id", findings);
      comparePayouts(orders, settlements, bank, period, localDate, findings);
    }
    if (period.workflow !== "payouts") compareRefunds(orders, settlements, period, localDate, findings);
  }
  const summary = Object.fromEntries(findingGroups.map((group) => [group, { total: 0, matched: 0, needsAttention: 0 }])) as FindingSummary;
  for (const item of findings) {
    const counts = summary[item.group];
    counts.total++;
    if (item.status === "matched") counts.matched++;
    else if (item.status !== "pending") counts.needsAttention++;
  }
  return { findings, summary };
}
