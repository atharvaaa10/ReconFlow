import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { cpus } from "node:os";
import { performance } from "node:perf_hooks";
import { sourceFields, commerceSourceTypes as sourceTypes } from "../shared/imports.ts";
import type { Settings } from "../shared/imports.ts";
import { parseCsv, validateCsv } from "../server/csv.ts";
import { reconcile } from "../server/reconcile.ts";
import type { Row } from "../server/reconcile.ts";

const copies = Number(process.argv[2] ?? 400);
if (!Number.isInteger(copies) || copies < 1 || copies > 1000) {
  throw new Error("Choose an integer number of fixture copies from 1 to 1000.");
}
const settings: Settings = { currency: "INR", amountFormat: "decimal", timeZone: "Asia/Kolkata" };
const original = await Promise.all(sourceTypes.map(async (source) => {
  const bytes = await readFile(new URL(`../fixtures/phase-0/${source}.csv`, import.meta.url));
  const columns = Object.fromEntries(sourceFields[source].map(({ key }) => [key, key]));
  const { normalized, validation } = validateCsv(source, parseCsv(bytes), { columns, settings });
  assert.equal(validation.errorCount, 0);
  return normalized;
}));
const keys = new Set(["record_id", "entry_id", "deposit_id", "order_id", "batch_id", "deposit_ref", "refund_ref"]);
function repeat(rows: Row[]) {
  return Array.from({ length: copies }, (_, index) => rows.map((row) => ({
    line: row.line + index * rows.length,
    fields: Object.fromEntries(Object.entries(row.fields).map(([key, value]) => [
      key, value !== null && keys.has(key) ? `${index}-${value}` : value,
    ])),
  }))).flat();
}
const [orders, settlements, bank] = original.map(repeat);
const rows = orders.length + settlements.length + bank.length;
const period = { workflow: "both" as const, from: "2026-11-01", through: "2026-11-15",
  bankCoverageThrough: "2026-11-15", timeZone: settings.timeZone };
const inputs = { orders, settlements, bank };
reconcile(inputs, period);
const trials = Array.from({ length: 5 }, () => {
  const start = performance.now();
  const result = reconcile(inputs, period);
  const elapsed = performance.now() - start;
  assert.equal(result.findings.length, 23 * copies);
  assert.equal(result.summary.payouts.total, 8 * copies);
  assert.equal(result.summary.refunds.total, 6 * copies);
  return elapsed;
}).sort((a, b) => a - b);
const median = trials[2];
console.log(JSON.stringify({
  runtime: process.version, cpu: cpus()[0]?.model, copies, inputRows: rows, findings: 23 * copies,
  trialsMs: trials.map((time) => Math.round(time * 10) / 10),
  medianMs: Math.round(median * 10) / 10, rowsPerSecond: Math.round(rows / (median / 1000)),
}, null, 2));
