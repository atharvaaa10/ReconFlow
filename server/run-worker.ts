import { randomUUID } from "node:crypto";
import type { RunSnapshot, Workflow } from "../shared/runs.ts";
import { sha256 } from "./auth.ts";
import { projectNextCompletedRun } from "./case-projection.ts";
import { Upload } from "./models.ts";
import { algorithmVersion, inventoryVersion, reconcile } from "./reconcile.ts";
import type { Row } from "./reconcile.ts";
import { Run, RunFinding } from "./run-models.ts";

export const leaseMs = 60_000;
export const maxAttempts = 3;
const retryMessage = "Processing was interrupted. Retry this run to process the same inputs.";
const unavailableMessage = "The original run inputs or engine version are unavailable.";

export async function processNextRun() {
  const now = new Date();
  await Run.updateMany({ status: "running", leaseUntil: { $lte: now }, attempts: { $gte: maxAttempts } }, {
    $set: { status: "failed", error: retryMessage },
    $unset: { attemptToken: 1, leaseUntil: 1 },
  });
  const token = randomUUID();
  const run = await Run.findOneAndUpdate({
    attempts: { $lt: maxAttempts },
    $or: [{ status: "queued" }, { status: "running", leaseUntil: { $lte: now } }],
  }, {
    $inc: { attempts: 1 },
    $set: { status: "running", progress: 10, attemptToken: token, leaseUntil: new Date(now.getTime() + leaseMs) },
    $unset: { error: 1 },
  }, { sort: { createdAt: 1, _id: 1 }, returnDocument: "after" }).lean();
  if (!run) return false;

  const owned = () => ({ _id: run._id, status: "running" as const, attemptToken: token, leaseUntil: { $gt: new Date() } });
  const progress = async (value: number) => {
    const update = await Run.updateOne(owned(), { $set: { progress: value, leaseUntil: new Date(Date.now() + leaseMs) } });
    return update.matchedCount === 1;
  };
  try {
    const snapshots = run.snapshots as RunSnapshot[];
    const files = await Upload.find({ _id: { $in: snapshots.map((item) => item.id) }, workspaceId: run.workspaceId, status: "finalized" })
      .select("source checksum finalizedMapping normalized").lean();
    const selection = new Map(files.map((file) => [file._id.toString(), file]));
    const version = run.workflow === "inventory" ? inventoryVersion : algorithmVersion;
    if (run.algorithmVersion !== version || snapshots.some((item) => {
      const file = selection.get(item.id);
      return !file || file.source !== item.source || file.checksum !== item.checksum || !Array.isArray(file.normalized)
        || !file.finalizedMapping || sha256(JSON.stringify(file.finalizedMapping)) !== item.mappingChecksum;
    })) {
      await Run.updateOne(owned(), { $set: { status: "failed", error: unavailableMessage }, $unset: { attemptToken: 1, leaseUntil: 1 } });
      return true;
    }
    if (!await progress(35)) return true;
    const data = new Map(files.map((file) => [file.source, file.normalized as Row[]]));
    const { findings, summary } = reconcile({
      orders: data.get("orders") ?? [], settlements: data.get("settlements") ?? [], bank: data.get("bank-deposits") ?? [], inventory: data.get("inventory"),
    }, {
      workflow: run.workflow as Workflow, from: run.from, through: run.through, timeZone: run.timeZone,
      bankCoverageThrough: run.bankCoverageThrough ?? undefined, location: run.location ?? undefined,
    });
    const batchSize = 200;
    for (let offset = 0; offset < findings.length; offset += batchSize) {
      if (!await progress(65 + Math.floor(30 * offset / findings.length))) return true;
      await RunFinding.insertMany(findings.slice(offset, offset + batchSize).map((data, index) => ({
        workspaceId: run.workspaceId, runId: run._id, attemptToken: token, group: data.group, ordinal: offset + index, data,
      })));
    }
    const published = await Run.updateOne(owned(), {
      $set: { status: "completed", progress: 100, publishedAttempt: token, completedAt: new Date(), resultSummary: summary },
      $unset: { attemptToken: 1, leaseUntil: 1, error: 1 },
    });
    if (published.modifiedCount) {
      // The result endpoint reads only the published attempt. Cleanup can be retried independently of publication.
      await RunFinding.deleteMany({ workspaceId: run.workspaceId, runId: run._id, attemptToken: { $ne: token } });
    }
  } catch (error) {
    console.error("Reconciliation worker attempt failed", { error: error instanceof Error ? error.name : "UnknownError" });
    const retry = run.attempts < maxAttempts;
    await Run.updateOne(owned(), {
      $set: retry ? { status: "queued", progress: 0 } : { status: "failed", error: retryMessage },
      $unset: { attemptToken: 1, leaseUntil: 1 },
    });
  }
  return true;
}

export function startWorker() {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  let active: Promise<void> | undefined;
  async function tick() {
    try {
      await processNextRun();
      await projectNextCompletedRun();
    }
    catch (error) { console.error("Reconciliation queue unavailable", { error: error instanceof Error ? error.name : "UnknownError" }); }
    if (!stopped) timer = setTimeout(poll, 1000);
  }
  function poll() { active = tick(); }
  poll();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await active;
  };
}
