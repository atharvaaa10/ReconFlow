import { once } from "node:events";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { CaseDetail, CaseEvidence, CaseSummary, MemberChoice } from "../shared/cases.ts";
import { caseStates, exceptionTypes } from "../shared/cases.ts";
import type { Finding, RunSnapshot } from "../shared/runs.ts";
import { findingGroups, workflows } from "../shared/runs.ts";
import { ReviewCase } from "./case-model.ts";
import { caseCsvRow, reportHeader } from "./case-report.ts";
import { InputError } from "./csv.ts";
import { explain, ollamaProvider } from "./explanations.ts";
import type { ExplanationProvider } from "./explanations.ts";
import { Upload, User, Workspace } from "./models.ts";
import type { Row } from "./reconcile.ts";
import { Run } from "./run-models.ts";

const id = z.string().regex(/^[a-f0-9]{24}$/);
const filters = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  status: z.enum(caseStates).optional(), group: z.enum(findingGroups).optional(), workflow: z.enum(workflows).optional(),
  type: z.enum(exceptionTypes).optional(),
  runId: id.optional(), maxAgeDays: z.coerce.number().int().min(1).max(365).optional(),
});
const actions = z.discriminatedUnion("action", [
  z.object({ action: z.literal("assign"), assigneeId: id.nullable() }),
  z.object({ action: z.literal("comment"), text: z.string().trim().min(1).max(1000) }),
  z.object({ action: z.literal("status"), status: z.enum(caseStates), note: z.string().trim().max(1000).optional() }),
]);
const pageSize = 25;
const evidenceLimit = 30;
const eventLimit = 200;
const sort = { createdAt: -1, _id: -1 } as const;
type SavedCase = NonNullable<Awaited<ReturnType<typeof ReviewCase.findOne>>>;

function summary(item: SavedCase): CaseSummary {
  const { evidence: _evidence, identifiers: _identifiers, ...finding } = item.finding as Finding;
  return {
    id: item.id, runId: item.runId.toString(), status: item.status, finding, currency: item.currency as CaseSummary["currency"],
    workflow: item.workflow as CaseSummary["workflow"], assigneeId: item.assigneeId?.toString() ?? null,
    createdAt: item.createdAt.toISOString(), updatedAt: item.updatedAt.toISOString(),
  };
}

function queryFor(workspaceId: string, parsed: z.infer<typeof filters>) {
  return {
    workspaceId,
    ...(parsed.status ? { status: parsed.status } : {}),
    ...(parsed.group ? { "finding.group": parsed.group } : {}),
    ...(parsed.type ? { "finding.status": parsed.type } : {}),
    ...(parsed.workflow ? { workflow: parsed.workflow } : {}),
    ...(parsed.runId ? { runId: parsed.runId } : {}),
    ...(parsed.maxAgeDays ? { createdAt: { $gte: new Date(Date.now() - parsed.maxAgeDays * 86_400_000) } } : {}),
  };
}

async function getCase(workspaceId: string, candidate: unknown) {
  const item = await ReviewCase.findOne({ _id: id.parse(candidate), workspaceId });
  if (!item) throw new InputError("Case not found.", 404);
  return item;
}

async function evidenceFor(item: SavedCase): Promise<CaseEvidence[]> {
  const workspaceId = item.workspaceId;
  const run = await Run.findOne({ _id: item.runId, workspaceId, status: "completed" }).select("snapshots").lean();
  const snapshots = new Map((run?.snapshots as RunSnapshot[] | undefined)?.map((file) => [file.source, file]));
  const references = (item.finding as Finding).evidence.slice(0, evidenceLimit);
  const uploadIds = [...new Set(references.map((row) => snapshots.get(row.source)?.id).filter(Boolean))];
  const uploads = await Upload.find({ _id: { $in: uploadIds }, workspaceId, status: "finalized" })
    .select("normalized source checksum").lean();
  const bySource = new Map(uploads.map((file) => [file.source, {
    checksum: file.checksum, rows: new Map((file.normalized as Row[]).map((row) => [row.line, row.fields])),
  }]));
  return references.map((row) => {
    const snapshot = snapshots.get(row.source);
    const file = bySource.get(row.source);
    const fields = file && file.checksum === snapshot?.checksum ? file.rows.get(row.line) : null;
    return { ...row, filename: snapshot?.filename ?? row.source, fields: fields ?? null };
  });
}

export function createCaseRoutes(provider = ollamaProvider(process.env.OLLAMA_MODEL)) {
  const router = express.Router();
  const explanationLimit = rateLimit({
    windowMs: 60_000, limit: 6, keyGenerator: (_req, res) => String(res.locals.userId),
    message: { message: "Too many explanation requests. Try again in a minute." },
  });
  const exportLimit = rateLimit({
    windowMs: 60_000, limit: 10, keyGenerator: (_req, res) => String(res.locals.userId),
    message: { message: "Too many exports. Try again in a minute." },
  });

  router.get("/", async (req, res) => {
    const input = filters.parse(req.query);
    const filter = queryFor(res.locals.workspaceId, input);
    const cast = ReviewCase.find(filter).cast(ReviewCase);
    const [items, total, totals] = await Promise.all([
      ReviewCase.find(filter).select("-events -finding.evidence -finding.identifiers")
        .sort(sort).skip((input.page - 1) * pageSize).limit(pageSize),
      ReviewCase.countDocuments(filter),
      ReviewCase.aggregate([
        { $match: { $and: [cast, { status: { $ne: "resolved" } }] } },
        { $group: {
          _id: { group: "$finding.group", currency: { $cond: [{ $eq: ["$workflow", "inventory"] }, "UNITS", "$currency"] } }, unresolved: { $sum: 1 },
          withKnownDifference: { $sum: { $cond: [{ $isNumber: { $ifNull: ["$finding.units.difference", "$finding.differenceMinor"] } }, 1, 0] } },
          knownDifferenceMinor: { $sum: { $abs: { $toDecimal: { $toLong: { $ifNull: [{ $ifNull: ["$finding.units.difference", "$finding.differenceMinor"] }, 0] } } } } },
        } },
        { $project: { _id: 0, group: "$_id.group", currency: "$_id.currency", unresolved: 1, withKnownDifference: 1,
          knownDifferenceMinor: { $toString: "$knownDifferenceMinor" } } },
        { $sort: { group: 1, currency: 1 } },
      ]),
    ]);
    res.json({ items: items.map(summary), page: input.page, pages: Math.max(1, Math.ceil(total / pageSize)), total, totals });
  });

  router.get("/assignees", async (_req, res) => {
    const workspace = await Workspace.findById(res.locals.workspaceId).select("members").orFail();
    const roles = new Map(workspace.members.map((member) => [member.userId.toString(), member.role as MemberChoice["role"]]));
    const users = await User.find({ _id: { $in: [...roles.keys()] } }).select("email").sort("email");
    res.json(users.map((user): MemberChoice => ({ id: user.id, email: user.email, role: roles.get(user.id)! })));
  });

  router.get("/export", exportLimit, async (req, res) => {
    const filter = queryFor(res.locals.workspaceId, filters.parse(req.query));
    if (await ReviewCase.countDocuments(filter) > 5000) throw new InputError("Narrow the filters to export up to 5,000 cases.");
    res.attachment("reconflow-exceptions.csv").type("text/csv; charset=utf-8");
    const abort = new AbortController();
    const close = () => abort.abort();
    res.on("close", close);
    try {
      const cursor = ReviewCase.find(filter).select("-events -finding.identifiers").sort(sort).limit(5000).cursor();
      try {
        res.write(reportHeader);
        for await (const item of cursor) {
          if (abort.signal.aborted) break;
          const sourceLines = (item.finding as Finding).evidence.map(({ source, line }) => `${source}:${line}`).join(" | ");
          if (!res.write(caseCsvRow(summary(item), sourceLines))) {
            await once(res, "drain", { signal: abort.signal });
          }
        }
      } finally { await cursor.close(); }
      if (!abort.signal.aborted) res.end();
    } catch (error) {
      if (!abort.signal.aborted) throw error;
    } finally {
      res.off("close", close);
    }
  });

  router.get("/:caseId", async (req, res) => {
    const item = await getCase(res.locals.workspaceId, req.params.caseId);
    const detail: CaseDetail = {
      ...summary(item), evidence: await evidenceFor(item), evidenceTotal: (item.finding as Finding).evidence.length,
      events: item.events.map(({ kind, text, at, actorEmail }) => ({ kind, text, actorEmail, at: at.toISOString() })),
    };
    res.json(detail);
  });

  router.post("/:caseId/actions", async (req, res) => {
    const input = actions.parse(req.body);
    const workspaceId = res.locals.workspaceId;
    const item = await getCase(workspaceId, req.params.caseId);
    const actor = await User.findById(res.locals.userId).select("email").orFail();
    const filter = { _id: item._id, workspaceId, "events.199": { $exists: false } };
    const set: { assigneeId?: string | null; status?: CaseSummary["status"] } = {};
    let kind: CaseDetail["events"][number]["kind"];
    let text: string;
    if (input.action === "assign") {
      const member = input.assigneeId
        ? await Workspace.exists({ _id: workspaceId, "members.userId": input.assigneeId }) && await User.findById(input.assigneeId).select("email")
        : null;
      if (input.assigneeId && !member) throw new InputError("Choose a current workspace member.");
      if ((item.assigneeId?.toString() ?? null) === input.assigneeId) throw new InputError("The case already has that assignment.", 409);
      set.assigneeId = input.assigneeId;
      kind = "assigned";
      text = member ? `Assigned to ${member.email}.` : "Assignment cleared.";
    } else if (input.action === "comment") {
      kind = "commented";
      text = input.text;
    } else {
      if (input.status === item.status) throw new InputError("The case already has that status.", 409);
      if (input.status === "resolved" && !input.note) throw new InputError("Add a note explaining how you resolved this case.");
      set.status = input.status;
      kind = "status_changed";
      text = `Status changed from ${item.status} to ${input.status}.` + (input.note ? ` ${input.note}` : "");
    }
    const update = await ReviewCase.updateOne({
      ...filter,
      ...(input.action === "assign" ? { assigneeId: item.assigneeId ?? null } : {}),
      ...(input.action === "status" ? { status: item.status } : {}),
    }, {
      ...(Object.keys(set).length ? { $set: set } : {}),
      $push: { events: { kind, text, actorEmail: actor.email, at: new Date() } },
    });
    if (!update.modifiedCount) throw new InputError(`Case changed or reached its ${eventLimit}-event limit. Refresh before trying again.`, 409);
    res.status(204).end();
  });

  const active = new Set<string>();
  router.post("/:caseId/explain", explanationLimit, async (req, res) => {
    const item = await getCase(res.locals.workspaceId, req.params.caseId);
    const key = String(res.locals.userId);
    if (active.has(key)) throw new InputError("Wait for your current explanation to finish.", 429);
    active.add(key);
    try {
      res.json(await explain(summary(item), await evidenceFor(item), provider));
    } finally { active.delete(key); }
  });

  return router;
}

export type { ExplanationProvider };
