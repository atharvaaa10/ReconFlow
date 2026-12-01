import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { sourceFields, commerceSourceTypes as sourceTypes } from "../shared/imports.ts";
import type { Settings } from "../shared/imports.ts";
import { parseCsv, validateCsv } from "../server/csv.ts";
import { reconcile } from "../server/reconcile.ts";

test("the published fixture oracle agrees with every payout, refund and duplicate result", async () => {
  const fixture = (name: string) => readFile(new URL(`../fixtures/phase-0/${name}`, import.meta.url));
  const oracle = JSON.parse((await fixture("expected-results.json")).toString());
  const settings: Settings = { currency: "INR", amountFormat: "decimal", timeZone: oracle.timezone };
  const [orders, settlements, bank] = await Promise.all(sourceTypes.map(async (source) => {
    const parsed = parseCsv(await fixture(source + ".csv"));
    const columns = Object.fromEntries(sourceFields[source].map(({ key }) => [key, key]));
    const { validation, normalized } = validateCsv(source, parsed, { columns, settings });
    assert.equal(validation.errorCount, 0);
    return normalized;
  }));
  const inputs = { orders, settlements, bank };
  const period = { from: "2026-11-01", through: "2026-11-15", timeZone: oracle.timezone, bankCoverageThrough: oracle.bankCoverageThrough };
  const first = reconcile(inputs, { ...period, workflow: "both" });
  const { findings, summary } = first;
  assert.deepEqual(reconcile(inputs, { ...period, workflow: "both" }), first);
  assert.deepEqual(findings.filter((item) => item.group === "payouts").map((item) => ({
    batchId: item.reference, status: item.status, expectedMinor: item.expectedMinor,
    observedMinor: item.observedMinor, differenceMinor: item.differenceMinor,
  })), oracle.payouts);
  assert.deepEqual(findings.filter((item) => item.group === "refunds").map((item) => ({
    recordId: item.status === "extra_refund" ? null : item.reference,
    status: item.status, expectedMinor: item.expectedMinor, observedMinor: item.observedMinor,
    [item.status === "ambiguous" ? "candidateEntryIds" : "entryIds"]: item.identifiers,
  })), oracle.refunds);
  assert.deepEqual(findings.filter((item) => item.group === "quality").map((item) => ({
    type: item.status, source: item.evidence[0].source + ".csv", entryId: item.reference,
    sourceLines: item.evidence.map((row) => row.line), retainedLine: item.evidence[0].line,
  })), oracle.importFindings);
  assert.deepEqual(summary.orders, { total: 8, matched: 8, needsAttention: 0 });
  assert.deepEqual(summary.payouts, { total: 8, matched: 5, needsAttention: 2 });
  assert.deepEqual(summary.refunds, { total: 6, matched: 2, needsAttention: 4 });
  const refundsOnly = reconcile({ ...inputs, bank: [] }, { ...period, workflow: "refunds" });
  assert.equal(refundsOnly.summary.payouts.total, 0);
  assert.deepEqual(refundsOnly.findings.filter((item) => item.group === "refunds"), findings.filter((item) => item.group === "refunds"));
  const payoutsOnly = reconcile(inputs, { ...period, workflow: "payouts" });
  assert.equal(payoutsOnly.summary.refunds.total, 0);

  const conflicted = { ...inputs, settlements: [...settlements, {
    line: 100, fields: { ...settlements.find((row) => row.fields.entry_id === "PAY-100")!.fields, amount_minor: 100001 },
  }] };
  const result = reconcile(conflicted, { ...period, workflow: "both" });
  assert.equal(result.findings.find((item) => item.group === "payouts" && item.reference === "BAT-100")?.status, "insufficient_evidence");
  assert.equal(result.findings.find((item) => item.group === "orders" && item.reference === "00100")?.status, "insufficient_evidence");
  assert.equal(result.findings.filter((item) => item.status === "conflicting_entry").length, 1);
});

test("date boundaries use the reporting time zone and bank cutoff independently", () => {
  const result = reconcile({
    orders: [{ line: 2, fields: { record_id: "O", record_type: "order", order_id: "O", occurred_at: "2026-11-14T20:00:00.000Z", amount_minor: 125 } }],
    settlements: [{ line: 2, fields: { entry_id: "S", batch_id: "B", entry_type: "capture", order_id: "O", deposit_ref: "D",
      expected_deposit_date: "2026-11-16", occurred_at: "2026-11-14T20:00:00.000Z", amount_minor: 125 } }],
    bank: [{ line: 2, fields: { deposit_id: "P", deposit_ref: "D", posted_at: "2026-11-15T20:00:00.000Z", amount_minor: 125 } }],
  }, { workflow: "payouts", from: "2026-11-15", through: "2026-11-15", timeZone: "Asia/Kolkata", bankCoverageThrough: "2026-11-16" });
  assert.equal(result.findings.find((item) => item.reference === "B")?.status, "matched");
  assert.equal(result.findings.find((item) => item.reference === "O")?.status, "matched");
});
