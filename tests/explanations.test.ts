import assert from "node:assert/strict";
import { test } from "node:test";
import type { CaseSummary, CaseEvidence } from "../shared/cases.ts";
import { csvCell } from "../server/case-report.ts";
import { explain, ollamaProvider } from "../server/explanations.ts";

const base: CaseSummary = {
  id: "example", runId: "run", workflow: "both", currency: "INR",
  status: "open", assigneeId: null, createdAt: "2026-11-30T00:00:00Z", updatedAt: "2026-11-30T00:00:00Z",
  finding: {
    group: "payouts", reference: "PRIVATE-REFERENCE", status: "amount_mismatch", detail: "Net settlement and bank credit differ.",
    expectedMinor: 171000, observedMinor: 170500, differenceMinor: -500,
  },
};
const rows: CaseEvidence[] = [{
  source: "bank-deposits", line: 3, filename: "private-bank.csv",
  fields: { amount_minor: 170500, deposit_ref: "PRIVATE-BANK-REF" },
}, {
  source: "settlements", line: 6, filename: "private-settlement.csv",
  fields: { amount_minor: 200000, entry_type: "capture", order_id: "PRIVATE-ORDER-ID" },
}];

test("AI ranks checks and cites only validated evidence while computed amounts stay authoritative", async () => {
  const answer = await explain(base, rows, async (context) => {
    assert.doesNotMatch(JSON.stringify(context), /PRIVATE|private-bank|private-settlement/);
    assert.deepEqual(context.evidence[0], { id: 0, source: "bank-deposits", amountMinor: 170500, type: "unknown" });
    return { checks: ["references", "arithmetic"], citations: [1, 0] };
  });
  assert.equal(answer.mode, "ai");
  assert.equal(answer.checks[0], "Compare the order, refund, or deposit references in the source systems.");
  assert.deepEqual(answer.citations, [{ source: "settlements", line: 6 }, { source: "bank-deposits", line: 3 }]);
  assert.match(answer.summary, /1,710\.00.*1,705\.00.*5\.00/);
});

test("unavailable, malformed, or unsupported model output falls back without resolving ambiguity", async () => {
  assert.equal(ollamaProvider(undefined), undefined);
  assert.equal(ollamaProvider("example:cloud"), undefined);
  const ambiguous: CaseSummary = { ...base, finding: { ...base.finding, group: "refunds", status: "ambiguous",
    detail: "Several records could represent the same refund.", observedMinor: null, differenceMinor: null } };
  const fallback = await explain(ambiguous, rows);
  assert.equal(fallback.mode, "fallback");
  assert.match(fallback.uncertainty, /more than one interpretation/);
  assert.match(fallback.summary, /Observed unknown/);
  assert.deepEqual(await explain(ambiguous, rows, async () => { throw new Error("unavailable"); }), fallback);
  assert.deepEqual(await explain(ambiguous, rows, async () => ({ checks: ["dates"], citations: [0] })), fallback);
  assert.deepEqual(await explain(ambiguous, rows, async () => ({ checks: ["candidates"], citations: [2] })), fallback);
  assert.deepEqual(await explain(ambiguous, rows, async () => ({ checks: ["candidates"], citations: [0], text: "invented" })), fallback);
});

test("CSV export escapes values and neutralizes formula-like strings while preserving signed amounts", () => {
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  for (const value of ["=1+2", "+12", " -B2", "@value", "\tplain", "\r\nplain"]) {
    assert.equal(csvCell(value), '"\'' + value + '"');
  }
  assert.equal(csvCell(-500), '"-500"');
  assert.equal(csvCell(null), '""');
});
