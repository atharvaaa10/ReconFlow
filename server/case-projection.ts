import { ReviewCase } from "./case-model.ts";
import { Run, RunFinding } from "./run-models.ts";

export async function projectNextCompletedRun() {
  const run = await Run.findOne({
    status: "completed", publishedAttempt: { $type: "string" }, casesProjected: { $ne: true },
  }).sort({ completedAt: 1, _id: 1 }).select("workspaceId workflow currency publishedAttempt completedAt").lean();
  if (!run) return false;
  const timestamp = run.completedAt ?? new Date();
  const input = RunFinding.find({
    workspaceId: run.workspaceId, runId: run._id, attemptToken: run.publishedAttempt,
    "data.status": { $nin: ["matched", "pending"] },
  }).select("data").lean().cursor();
  let operations: Parameters<typeof ReviewCase.bulkWrite>[0] = [];
  async function flush() {
    if (!operations.length) return;
    try {
      await ReviewCase.bulkWrite(operations, { ordered: false, timestamps: false });
    } catch (error) {
      // Concurrent projectors can race on the finding ID. Retry the upserts against the existing documents.
      if (!error || typeof error !== "object" || !("code" in error) || error.code !== 11000) throw error;
      await ReviewCase.bulkWrite(operations, { ordered: false, timestamps: false });
    }
    operations = [];
  }
  for await (const item of input) {
    operations.push({ updateOne: { filter: { _id: item._id, workspaceId: run.workspaceId }, upsert: true, timestamps: false,
      update: { $setOnInsert: {
        workspaceId: run.workspaceId, runId: run._id, workflow: run.workflow, currency: run.currency,
        finding: item.data, status: "open", assigneeId: null, events: [], createdAt: timestamp, updatedAt: timestamp,
      } },
    } });
    if (operations.length === 200) await flush();
  }
  await flush();
  await Run.updateOne({ _id: run._id, publishedAttempt: run.publishedAttempt }, { $set: { casesProjected: true } }, { timestamps: false });
  return true;
}
