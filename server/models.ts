import mongoose, { Schema } from "mongoose";

const id = Schema.Types.ObjectId;
const userSchema = new Schema({
  email: { type: String, required: true, unique: true },
  passwordHash: { type: String, required: true },
  enrollmentVerifiedAt: Date,
}, { timestamps: true });
const memberSchema = new Schema({
  userId: { type: id, required: true },
  role: { type: String, enum: ["admin", "reviewer"], required: true },
}, { _id: false });
const accessChange = new Schema({
  actorId: { type: id, required: true },
  memberId: { type: id, required: true },
  action: { type: String, enum: ["grant_reviewer", "revoke_reviewer"], required: true },
  at: { type: Date, required: true },
}, { _id: false });
const workspaceSchema = new Schema({
  accessChanges: { type: [accessChange], default: [] },
  name: { type: String, required: true },
  members: { type: [memberSchema], required: true },
}, { timestamps: true });
workspaceSchema.index({ "members.userId": 1 });
const sessionSchema = new Schema({
  tokenHash: { type: String, required: true, unique: true },
  userId: { type: id, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
});
const enrollmentSchema = new Schema({
  email: { type: String, required: true, unique: true },
  codeHash: { type: String, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
});
const uploadSchema = new Schema({
  workspaceId: { type: id, required: true },
  authorId: { type: id, required: true },
  source: { type: String, required: true },
  filename: { type: String, required: true },
  content: { type: Buffer, required: true },
  checksum: { type: String, required: true },
  scheduledKey: String,
  rowCount: { type: Number, required: true },
  status: { type: String, enum: ["draft", "finalized"], required: true },
  normalized: Schema.Types.Mixed,
  finalizedMapping: Schema.Types.Mixed,
  validation: Schema.Types.Mixed,
}, { timestamps: true });
uploadSchema.index({ workspaceId: 1, createdAt: -1 });
uploadSchema.index({ workspaceId: 1, scheduledKey: 1 }, { unique: true, partialFilterExpression: { scheduledKey: { $type: "string" } } });
const mappingSchema = new Schema({
  workspaceId: { type: id, required: true },
  source: { type: String, required: true },
  name: { type: String, required: true },
  columns: { type: Schema.Types.Mixed, required: true },
  settings: { type: Schema.Types.Mixed, required: true },
  version: { type: Number, required: true },
}, { timestamps: true });
mappingSchema.index({ workspaceId: 1, source: 1, name: 1 }, { unique: true });

export const User = mongoose.model("User", userSchema);
export const Workspace = mongoose.model("Workspace", workspaceSchema);
export const Session = mongoose.model("Session", sessionSchema);
export const Enrollment = mongoose.model("Enrollment", enrollmentSchema);
export const Upload = mongoose.model("Upload", uploadSchema);
export const Mapping = mongoose.model("Mapping", mappingSchema);
const scheduleSchema = new Schema({
  workspaceId: { type: id, required: true, unique: true },
  status: { type: String, enum: ["imported", "unchanged", "failed"], required: true },
  checkedAt: { type: Date, required: true },
  lastSuccessAt: Date,
  uploadId: id,
  message: String,
});
export const Schedule = mongoose.model("Schedule", scheduleSchema);
export const models = [User, Workspace, Session, Upload, Mapping, Enrollment, Schedule];
