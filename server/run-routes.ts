import express from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { MappingInput, Settings, SourceType } from "../shared/imports.ts";
import { findingGroups, workflows } from "../shared/runs.ts";
import type { RunDetail, RunSnapshot, RunStatus, RunSummary, Workflow } from "../shared/runs.ts";
import { sha256 } from "./auth.ts";
import { InputError } from "./csv.ts";
import { Upload } from "./models.ts";
import { algorithmVersion, inventoryVersion } from "./reconcile.ts";
import { Run, RunFinding } from "./run-models.ts";

const objectId = z.string().regex(/^[a-f0-9]{24}$/);
const date = z.iso.date().refine((value) => value >= "1900-01-01" && value <= "9999-12-31", "Choose a date in 1900 or later.");
const submission = z.object({
  workflow: z.enum(workflows), ordersId: objectId.optional(), settlementsId: objectId.optional(), bankId: objectId.optional(),
  inventoryId: objectId.optional(), location: z.string().trim().min(1).max(120).optional(),
  from: date, through: date, bankCoverageThrough: date.optional(),
}).superRefine((input, ctx) => {
  if (input.from > input.through) ctx.addIssue({ code: "custom", path: ["through"], message: "End date must be on or after the start date." });
  if (input.workflow === "inventory") {
    if (!input.inventoryId || !input.location || input.ordersId || input.settlementsId || input.bankId || input.bankCoverageThrough) {
      ctx.addIssue({ code: "custom", path: ["inventoryId"], message: "Inventory runs require one inventory file and a warehouse." });
    }
    return;
  }
  if (!input.ordersId || !input.settlementsId || input.inventoryId || input.location) {
    ctx.addIssue({ code: "custom", path: ["ordersId"], message: "Select orders and settlements for commerce runs." });
  }
  if (input.workflow !== "refunds" && (!input.bankId || !input.bankCoverageThrough)) {
    ctx.addIssue({ code: "custom", path: ["bankId"], message: "Select a bank export and declare its coverage date." });
  }
  if (input.workflow === "refunds" && (input.bankId || input.bankCoverageThrough)) {
    ctx.addIssue({ code: "custom", path: ["bankId"], message: "Refund-only runs use orders and settlements." });
  }
});
const pageSchema = z.coerce.number().int().min(1).max(10000).default(1);
const historySize = 15;
const findingsSize = 30;

function duplicateKey(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}
type SavedRun = NonNullable<Awaited<ReturnType<typeof Run.findOne>>>;
function runSummary(run: SavedRun): RunSummary {
  return {
    id: run.id, workflow: run.workflow as Workflow, currency: run.currency as Settings["currency"],
    from: run.from, through: run.through, createdAt: run.createdAt.toISOString(), status: run.status as RunStatus,
    progress: run.progress, attempts: run.attempts,
  };
}

function runDetail(run: SavedRun): RunDetail {
  return {
    ...runSummary(run), snapshots: run.snapshots, timeZone: run.timeZone, algorithmVersion: run.algorithmVersion,
    bankCoverageThrough: run.bankCoverageThrough ?? undefined, resultSummary: run.resultSummary,
    completedAt: run.completedAt?.toISOString(), error: run.error ?? undefined, location: run.location ?? undefined,
  };
}

export const runRoutes = express.Router();
const queueLimit = rateLimit({
  windowMs: 60_000, limit: 15, keyGenerator: (_req, res) => String(res.locals.userId),
  message: { message: "Too many run requests. Wait a minute and try again." },
});

runRoutes.get("/", async (req, res) => {
  const page = pageSchema.parse(req.query.page);
  const filter = { workspaceId: res.locals.workspaceId };
  const [runs, total] = await Promise.all([
    Run.find(filter).select("workflow currency from through status progress attempts createdAt")
      .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * historySize).limit(historySize),
    Run.countDocuments(filter),
  ]);
  res.json({ items: runs.map(runSummary), page, pages: Math.max(1, Math.ceil(total / historySize)), total });
});

runRoutes.post("/", queueLimit, async (req, res) => {
  const input = submission.parse(req.body);
  const key = z.uuid().parse(req.get("Idempotency-Key"));
  const fingerprint = sha256(JSON.stringify(input));
  const query = { workspaceId: res.locals.workspaceId, requestKey: key };
  function repeat(run: SavedRun) {
    if (run.requestFingerprint !== fingerprint) throw new InputError("This request key was used for different run inputs.", 409);
    res.json(runDetail(run));
  }
  const existing = await Run.findOne(query);
  if (existing) return repeat(existing);

  const sources: [SourceType, string][] = input.workflow === "inventory"
    ? [["inventory", input.inventoryId!]] : [["orders", input.ordersId!], ["settlements", input.settlementsId!]];
  if (input.bankId) sources.push(["bank-deposits", input.bankId]);
  const files = await Upload.find({
    _id: { $in: sources.map(([, id]) => id) }, workspaceId: res.locals.workspaceId, status: "finalized",
  }).select("source filename checksum rowCount finalizedMapping").lean();
  const byId = new Map(files.map((file) => [file._id.toString(), file]));
  const snapshots = sources.map(([source, id]): RunSnapshot => {
    const file = byId.get(id);
    if (!file || file.source !== source || !file.finalizedMapping?.settings) {
      throw new InputError("Select a finalized import of the correct source from this workspace.");
    }
    const mapping = file.finalizedMapping as MappingInput;
    return { id, source, filename: file.filename, checksum: file.checksum, rowCount: file.rowCount, mapping, mappingChecksum: sha256(JSON.stringify(mapping)) };
  });
  const { currency, timeZone } = snapshots[0].mapping.settings;
  if (snapshots.some((item) => item.mapping.settings.currency !== currency)) {
    throw new InputError("Select imports with the same currency.");
  }
  if (snapshots.some((item) => item.mapping.settings.timeZone !== timeZone)) {
    throw new InputError("Select imports with the same reporting time zone.");
  }
  try {
    const run = await Run.create({
      ...query, authorId: res.locals.userId, requestFingerprint: fingerprint, snapshots, currency, timeZone,
      from: input.from, through: input.through, workflow: input.workflow, bankCoverageThrough: input.bankCoverageThrough,
      algorithmVersion: input.workflow === "inventory" ? inventoryVersion : algorithmVersion, location: input.location, status: "queued",
    });
    res.status(201).json(runDetail(run));
  } catch (error) {
    if (!duplicateKey(error)) throw error;
    const prior = await Run.findOne(query);
    if (!prior) throw error;
    repeat(prior);
  }
});

runRoutes.get("/:runId", async (req, res) => {
  const _id = objectId.parse(req.params.runId);
  const run = await Run.findOne({ _id, workspaceId: res.locals.workspaceId });
  if (!run) throw new InputError("Run not found.", 404);
  res.json(runDetail(run));
});

runRoutes.get("/:runId/findings", async (req, res) => {
  const _id = objectId.parse(req.params.runId);
  const group = z.enum(findingGroups).parse(req.query.group);
  const page = pageSchema.parse(req.query.page);
  const workspaceId = res.locals.workspaceId;
  const run = await Run.findOne({ _id, workspaceId }).select("status resultSummary publishedAttempt");
  if (!run) throw new InputError("Run not found.", 404);
  if (run.status !== "completed" || !run.publishedAttempt) throw new InputError("Results will be available when this run completes.", 409);
  const total = (run.resultSummary?.[group]?.total ?? 0) as number;
  const records = await RunFinding.find({ workspaceId, runId: _id, attemptToken: run.publishedAttempt, group })
    .select("data").sort("ordinal").skip((page - 1) * findingsSize).limit(findingsSize).lean();
  res.json({ items: records.map((row) => row.data), page, pages: Math.max(1, Math.ceil(total / findingsSize)), total });
});

runRoutes.post("/:runId/retry", queueLimit, async (req, res) => {
  const _id = objectId.parse(req.params.runId);
  const filter = { _id, workspaceId: res.locals.workspaceId };
  const run = await Run.findOneAndUpdate({ ...filter, status: "failed", algorithmVersion: { $in: [algorithmVersion, inventoryVersion] } }, {
    $set: { status: "queued", progress: 0, attempts: 0 }, $unset: { error: 1, leaseUntil: 1, attemptToken: 1 },
  }, { returnDocument: "after" });
  if (!run) {
    if (!await Run.exists(filter)) throw new InputError("Run not found.", 404);
    throw new InputError("Only failed runs on the current engine version can be retried.", 409);
  }
  res.json(runDetail(run));
});
