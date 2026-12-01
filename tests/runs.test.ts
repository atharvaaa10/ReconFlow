import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import mongoose from "mongoose";
import { createApp } from "../server/app.ts";
import { ReviewCase } from "../server/case-model.ts";
import { projectNextCompletedRun } from "../server/case-projection.ts";
import { sha256 } from "../server/auth.ts";
import { parseCsv, validateCsv } from "../server/csv.ts";
import { models, Upload } from "../server/models.ts";
import { Run, RunFinding, runModels } from "../server/run-models.ts";
import { maxAttempts, processNextRun } from "../server/run-worker.ts";
import { sourceFields, commerceSourceTypes as sourceTypes } from "../shared/imports.ts";
import type { MappingInput } from "../shared/imports.ts";
import type { RunInput } from "../shared/runs.ts";

const mongoUri = process.env.TEST_MONGODB_URI;
const origin = "http://127.0.0.1:5173";

test("run creation is idempotent and a reclaimed worker publishes only a complete scoped result", { skip: !mongoUri }, async (t) => {
  const dbName = `recon_runs_test_${randomUUID().replaceAll("-", "")}`;
  await mongoose.connect(mongoUri!, { dbName, serverSelectionTimeoutMS: 5000 });
  t.after(async () => {
    try { await mongoose.connection.dropDatabase(); }
    finally { await mongoose.disconnect(); }
  });
  await Promise.all([...models, ...runModels, ReviewCase].map((model) => model.init()));
  const server = createApp(origin).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const api = `http://127.0.0.1:${address.port}/api`;
  let cookie = "";

  async function call(path: string, method = "GET", input?: unknown, key?: string) {
    const response = await fetch(api + path, {
      method, headers: {
        origin, cookie, ...(input ? { "Content-Type": "application/json" } : {}), ...(key ? { "Idempotency-Key": key } : {}),
      }, body: input ? JSON.stringify(input) : undefined,
    });
    const session = response.headers.get("set-cookie");
    if (session) cookie = session.split(";")[0];
    const body = response.status === 204 ? null : response.headers.get("content-type")?.includes("text/csv")
      ? await response.text() : await response.json();
    return { status: response.status, body };
  }
  async function register(email: string) {
    assert.equal((await call("/auth/register", "POST", { email, password: "synthetic-runs-test-password" })).status, 201);
  }
  await register("run-owner@example.test");
  const ownerCookie = cookie;
  const workspace = await call("/workspaces", "POST", { name: "Run fixtures" });
  assert.equal(workspace.status, 201);
  const workspaceId = workspace.body.id;
  const path = `/workspaces/${workspaceId}/runs`;
  const authorId = new mongoose.Types.ObjectId();
  const [ordersId, settlementsId, bankId] = await Promise.all(sourceTypes.map(async (source) => {
    const content = await readFile(new URL(`../fixtures/phase-0/${source}.csv`, import.meta.url));
    const mapping: MappingInput = {
      columns: Object.fromEntries(sourceFields[source].map(({ key }) => [key, key])),
      settings: { currency: "INR", amountFormat: "decimal", timeZone: "Asia/Kolkata" },
    };
    const { normalized, validation } = validateCsv(source, parseCsv(content), mapping);
    const uploaded = await Upload.create({
      workspaceId, authorId, source, status: "finalized", content, filename: source + ".csv",
      checksum: sha256(content), rowCount: normalized.length, finalizedMapping: mapping, normalized, validation,
    });
    return uploaded.id;
  }));

  const input: RunInput = { workflow: "both", from: "2026-11-01", through: "2026-11-15", bankCoverageThrough: "2026-11-15", ordersId, settlementsId, bankId };
  const key = randomUUID();
  const created = await Promise.all([call(path, "POST", input, key), call(path, "POST", input, key)]);
  assert.deepEqual(created.map((item) => item.status).sort(), [200, 201]);
  assert.equal(created[0].body.id, created[1].body.id);
  const runId = created[0].body.id;
  const runPath = `${path}/${runId}`;
  const findingsPath = runPath + "/findings?group=payouts";
  const casesPath = `/workspaces/${workspaceId}/cases`;
  assert.equal(created[0].body.snapshots[0].mapping.settings.currency, "INR");
  assert.equal(created[0].body.snapshots[0].checksum.length, 64);
  assert.equal(created[0].body.snapshots[0].mappingChecksum.length, 64);
  assert.equal((await call(path, "POST", { ...input, from: "2026-11-02" }, key)).status, 409);
  assert.equal((await call(path, "POST", { ...input, ordersId: bankId }, randomUUID())).status, 400);
  assert.equal((await call(findingsPath)).status, 409);

  await Run.updateOne({ _id: runId }, { $set: { status: "running", attempts: 1, attemptToken: "expired-attempt", progress: 65, leaseUntil: new Date(0) } });
  await RunFinding.create({ runId, workspaceId, attemptToken: "expired-attempt", group: "payouts", ordinal: 0, data: { reference: "partial" } });
  assert.equal((await call(findingsPath)).status, 409);
  assert.equal(await projectNextCompletedRun(), false);
  const work = await Promise.all([processNextRun(), processNextRun()]);
  assert.equal(work.filter(Boolean).length, 1);
  const completed = await call(runPath);
  assert.equal(completed.body.status, "completed");
  assert.equal(completed.body.attempts, 2);
  assert.equal(completed.body.progress, 100);
  const stored = await Run.findById(runId);
  assert.notEqual(stored?.publishedAttempt, "expired-attempt");
  await RunFinding.create({ runId, workspaceId, attemptToken: "expired-attempt", group: "payouts", ordinal: 0, data: { reference: "late partial" } });
  const findings = await call(findingsPath);
  assert.equal(findings.status, 200);
  assert.equal(findings.body.items.length, 8);
  assert.equal(findings.body.items.some((item: { reference: string }) => /partial/.test(item.reference)), false);
  assert.equal(await projectNextCompletedRun(), true);
  await Run.updateOne({ _id: runId }, { $unset: { casesProjected: 1 } });
  assert.equal(await projectNextCompletedRun(), true);
  assert.equal(await projectNextCompletedRun(), false);
  const projected = await call(casesPath + "?runId=" + runId);
  assert.equal(projected.body.total, 7);
  const queue = await call(casesPath + "?runId=" + runId + "&group=payouts&type=amount_mismatch");
  assert.equal(queue.body.total, 1, JSON.stringify(queue.body));
  assert.deepEqual(queue.body.totals, [{
    group: "payouts", currency: "INR", unresolved: 1, withKnownDifference: 1, knownDifferenceMinor: "500",
  }]);
  const review = casesPath + "/" + queue.body.items[0].id;
  const detail = await call(review);
  assert.equal(detail.body.finding.reference, "BAT-200");
  assert.ok(detail.body.evidence.some((row: { filename: string; line: number; fields?: { amount_minor?: number } }) =>
    row.filename === "bank-deposits.csv" && row.line === 3 && row.fields?.amount_minor === 170500));
  assert.equal((await call(review + "/explain", "POST")).body.mode, "fallback");
  const owner = (await call(casesPath + "/assignees")).body[0].id;
  assert.equal((await call(review + "/actions", "POST", { action: "assign", assigneeId: owner })).status, 204);
  assert.equal((await call(review + "/actions", "POST", { action: "comment", text: "Checked the settlement." })).status, 204);
  assert.equal((await call(review + "/actions", "POST", { action: "status", status: "resolved" })).status, 400);
  assert.equal((await call(review + "/actions", "POST", { action: "status", status: "resolved", note: "Recorded the fee difference." })).status, 204);
  const resolved = await call(casesPath + "?status=resolved");
  assert.equal(resolved.body.total, 1);
  assert.deepEqual(resolved.body.totals, []);
  const csv = await call(casesPath + "/export?status=resolved");
  assert.match(csv.body, /BAT-200.*"-500".*bank-deposits:3/);
  assert.doesNotMatch(csv.body, /BAT-500/);
  assert.equal((await call(review + "/actions", "POST", { action: "status", status: "open" })).status, 204);
  const reopened = await call(review);
  assert.equal(reopened.body.status, "open");
  assert.equal(reopened.body.assigneeId, owner);
  assert.deepEqual(reopened.body.events.map((event: { kind: string }) => event.kind),
    ["assigned", "commented", "status_changed", "status_changed"]);
  await Run.updateOne({ _id: runId }, { $unset: { casesProjected: 1 } });
  await projectNextCompletedRun();
  assert.equal((await call(review)).body.events.length, 4);

  const replay = await call(path, "POST", input, randomUUID());
  assert.equal(replay.status, 201);
  assert.notEqual(replay.body.id, runId);
  await Run.updateOne({ _id: replay.body.id }, { $set: { status: "running", attempts: maxAttempts, attemptToken: "expired-limit", leaseUntil: new Date(0) } });
  assert.equal(await processNextRun(), false);
  const replayPath = `${path}/${replay.body.id}`;
  assert.equal((await call(replayPath)).body.status, "failed");
  assert.equal((await call(replayPath + "/retry", "POST")).body.status, "queued");
  assert.equal(await processNextRun(), true);
  assert.deepEqual((await call(replayPath + "/findings?group=payouts")).body, findings.body);
  assert.equal((await call(path)).body.total, 2);
  assert.equal((await call(runPath + "/retry", "POST")).status, 409);

  cookie = ""; // Use a separate browser session for the unrelated workspace.
  await register("other-workspace@example.test");
  assert.equal((await call(runPath)).status, 404);
  const other = await call("/workspaces", "POST", { name: "Unrelated" });
  const otherPath = `/workspaces/${other.body.id}/runs`;
  assert.equal((await call(otherPath + "/" + runId + "/findings?group=payouts")).status, 404);
  assert.equal((await call(otherPath, "POST", input, randomUUID())).status, 400);
  const otherCases = `/workspaces/${other.body.id}/cases`;
  const foreignCase = otherCases + "/" + queue.body.items[0].id;
  assert.equal((await call(foreignCase)).status, 404);
  assert.equal((await call(foreignCase + "/explain", "POST")).status, 404);
  assert.equal((await call(foreignCase + "/actions", "POST", { action: "comment", text: "Unauthorized" })).status, 404);
  assert.doesNotMatch((await call(otherCases + "/export")).body, /BAT-200/);
  cookie = ownerCookie;
  assert.equal((await call(runPath)).body.status, "completed");
});
