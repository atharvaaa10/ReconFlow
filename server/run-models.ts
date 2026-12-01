import mongoose, { Schema } from "mongoose";

const objectId = Schema.Types.ObjectId;
const runSchema = new Schema({
  workspaceId: { type: objectId, required: true },
  authorId: { type: objectId, required: true },
  requestKey: { type: String, required: true },
  requestFingerprint: { type: String, required: true },
  workflow: { type: String, required: true },
  currency: { type: String, required: true },
  from: { type: String, required: true },
  through: { type: String, required: true },
  location: String,
  timeZone: { type: String, required: true },
  bankCoverageThrough: String,
  algorithmVersion: { type: String, required: true },
  snapshots: { type: Schema.Types.Mixed, required: true },
  status: { type: String, enum: ["queued", "running", "completed", "failed"], required: true },
  progress: { type: Number, default: 0, required: true },
  attempts: { type: Number, default: 0, required: true },
  attemptToken: String,
  leaseUntil: Date,
  publishedAttempt: String,
  completedAt: Date,
  resultSummary: Schema.Types.Mixed,
  error: String,
  casesProjected: Boolean,
}, { timestamps: true });
runSchema.index({ workspaceId: 1, requestKey: 1 }, { unique: true });
runSchema.index({ workspaceId: 1, createdAt: -1, _id: -1 });
runSchema.index({ status: 1, leaseUntil: 1, createdAt: 1 });
runSchema.index({ status: 1, casesProjected: 1, completedAt: 1 });

const findingSchema = new Schema({
  runId: { type: objectId, required: true },
  workspaceId: { type: objectId, required: true },
  attemptToken: { type: String, required: true },
  group: { type: String, required: true },
  ordinal: { type: Number, required: true },
  data: { type: Schema.Types.Mixed, required: true },
});
findingSchema.index({ runId: 1, attemptToken: 1, ordinal: 1 }, { unique: true });
findingSchema.index({ workspaceId: 1, runId: 1, attemptToken: 1, group: 1, ordinal: 1 });

export const Run = mongoose.model("Run", runSchema);
export const RunFinding = mongoose.model("RunFinding", findingSchema);
export const runModels = [Run, RunFinding];
