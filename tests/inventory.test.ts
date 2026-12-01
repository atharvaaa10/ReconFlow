import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import mongoose from "mongoose";
import { sourceFields } from "../shared/imports.ts";
import { createApp } from "../server/app.ts";
import { projectNextCompletedRun } from "../server/case-projection.ts";
import { ReviewCase } from "../server/case-model.ts";
import { parseCsv, validateCsv } from "../server/csv.ts";
import { models, Upload, Workspace } from "../server/models.ts";
import { reconcile } from "../server/reconcile.ts";
import { runModels } from "../server/run-models.ts";
import { processNextRun } from "../server/run-worker.ts";
import { createInventorySchedule } from "../server/scheduled-import.ts";

const source = new URL("../fixtures/phase-5/inventory.csv", import.meta.url);
const period = { workflow: "inventory" as const, from: "2026-11-01", through: "2026-11-15", timeZone: "Asia/Kolkata", location: "WH-01" };
const mapping = {
  columns: Object.fromEntries(sourceFields.inventory.map((field) => [field.key, field.key])),
  settings: { currency: "INR", amountFormat: "minor", timeZone: period.timeZone } as const,
};

test("inventory fixture separates matched counts, quantity mismatch, and incomplete movements", async () => {
  const csv = parseCsv(await readFile(source));
  const { validation, normalized: inventory } = validateCsv("inventory", csv, mapping);
  assert.equal(validation.errorCount, 0);
  const inputs = { orders: [], settlements: [], bank: [], inventory };
  const { findings } = reconcile(inputs, period);
  assert.deepEqual(findings.map(({ reference, status, units }) => [reference, status, units]), [
    ["SKU-A", "matched", { expected: 106, observed: 106, difference: 0 }],
    ["SKU-B", "quantity_mismatch", { expected: 18, observed: 16, difference: -2 }],
    ["SKU-C", "insufficient_evidence", { expected: null, observed: 5, difference: null }],
  ]);
  assert.ok(findings.every((finding) => finding.differenceMinor === null));
  assert.equal(reconcile(inputs, { ...period, location: "WH-03" }).findings[0].status, "insufficient_evidence");
  const invalid = validateCsv("inventory", { ...csv, rows: [{ ...csv.rows[0], values: [...csv.rows[0].values.slice(0, 5), "0.5"] }] }, mapping);
  assert.deepEqual(invalid.validation.errors.map(({ line, field }) => [line, field]), [[2, "quantity"]]);
});

const uri = process.env.TEST_MONGODB_URI;
test("scheduled local import retries without rewriting files and feeds the workspace inventory run", { skip: !uri }, async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "reconflow-drop-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await mongoose.connect(uri!, { dbName: "recon_inventory_" + randomUUID().replaceAll("-", ""), serverSelectionTimeoutMS: 5000 });
  t.after(async () => { try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); } });
  await Promise.all([...models, ...runModels, ReviewCase].map((model) => model.init()));
  const content = await readFile(source);
  const path = join(folder, "inventory.csv");
  const origin = "http://127.0.0.1:5173";
  const workspace = await Workspace.create({ name: "Local stock", members: [] });
  const schedule = createInventorySchedule({ directory: folder, workspaceId: workspace.id, intervalMs: 25 });
  const server = createApp(origin, undefined, { schedule }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const api = `http://127.0.0.1:${address.port}/api`;
  let session = "";
  async function request(path: string, method = "GET", body?: unknown) {
    const result = await fetch(api + path, {
      method, headers: { origin, cookie: session, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const cookie = result.headers.get("set-cookie");
    if (cookie) session = cookie.split(";")[0];
    return { status: result.status, body: result.headers.get("content-type")?.includes("text/csv") ? await result.text() : await result.json() };
  }

  assert.equal((await request("/auth/register", "POST", { email: "inventory@example.test", password: "synthetic-inventory-test" })).status, 201);
  const { User } = await import("../server/models.ts");
  const admin = await User.findOne({ email: "inventory@example.test" }).orFail();
  workspace.members.push({ userId: admin._id, role: "admin" });
  await workspace.save();
  const base = "/workspaces/" + workspace.id;
  assert.equal((await request(base + "/scheduled-import/retry", "POST")).body.status, "failed");
  await writeFile(path, content.toString().replace(",100\n", ",bad\n"));
  assert.match((await request(base + "/scheduled-import/retry", "POST")).body.message, /Line 2/);
  await writeFile(path, content);
  schedule.start();
  try {
    await schedule.run();
    const deadline = Date.now() + 2000;
    while ((await schedule.status(workspace.id))?.status !== "unchanged" && Date.now() < deadline) {
      await new Promise((done) => setTimeout(done, 40));
    }
    assert.equal((await schedule.status(workspace.id))?.status, "unchanged");
  } finally { await schedule.stop(); }
  const latest = await request(base + "/scheduled-import");
  assert.ok(latest.body.lastSuccessAt);
  assert.equal(await Upload.countDocuments({ workspaceId: workspace.id }), 1);
  assert.deepEqual(await readFile(path), content);
  const run = await request(base + "/runs", "POST", { ...period, inventoryId: latest.body.uploadId });
  assert.equal(run.status, 201, JSON.stringify(run.body));
  assert.equal(await processNextRun(), true);
  assert.equal(await projectNextCompletedRun(), true);
  const findings = await request(base + "/runs/" + run.body.id + "/findings?group=inventory");
  assert.equal(findings.body.total, 3);
  const queue = await request(base + "/cases?group=inventory");
  assert.equal(queue.body.total, 2);
  assert.equal(queue.body.totals[0].knownDifferenceMinor, "2");
  assert.equal(queue.body.totals[0].currency, "UNITS");
  assert.match((await request(base + "/cases/export?group=inventory")).body, /"18","16","-2"/);

  assert.equal((await request("/auth/register", "POST", { email: "inventory-reviewer@example.test", password: "synthetic-inventory-test" })).status, 201);
  const reviewer = await User.findOne({ email: "inventory-reviewer@example.test" }).orFail();
  assert.equal((await request(base + "/scheduled-import")).status, 404);
  workspace.members.push({ userId: reviewer._id, role: "reviewer" });
  await workspace.save();
  assert.equal((await request(base + "/scheduled-import")).body.canRetry, false);
  assert.equal((await request(base + "/scheduled-import/retry", "POST")).status, 403);
});
