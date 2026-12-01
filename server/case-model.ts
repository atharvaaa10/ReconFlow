import mongoose, { Schema } from "mongoose";
import { caseStates } from "../shared/cases.ts";

const id = Schema.Types.ObjectId;
const eventSchema = new Schema({
  kind: { type: String, enum: ["assigned", "commented", "status_changed"], required: true },
  actorEmail: { type: String, required: true },
  at: { type: Date, required: true },
  text: { type: String, required: true },
}, { _id: false });

const caseSchema = new Schema({
  workspaceId: { type: id, required: true },
  runId: { type: id, required: true },
  workflow: { type: String, required: true },
  currency: { type: String, required: true },
  finding: { type: Schema.Types.Mixed, required: true },
  status: { type: String, enum: caseStates, required: true },
  assigneeId: { type: id, default: null },
  events: { type: [eventSchema], default: [] },
}, { timestamps: true });
caseSchema.index({ workspaceId: 1, createdAt: -1, _id: -1 });
caseSchema.index({ workspaceId: 1, runId: 1, status: 1 });
caseSchema.index({ workspaceId: 1, status: 1, "finding.group": 1 });

export const ReviewCase = mongoose.model("ReviewCase", caseSchema);
