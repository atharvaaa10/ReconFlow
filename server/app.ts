import { fileURLToPath } from "node:url";
import express from "express";
import type { Request } from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import mongoose, { isValidObjectId } from "mongoose";
import multer from "multer";
import { z } from "zod";
import { limits, sourceTypes } from "../shared/imports.ts";
import type { SourceType, UploadSummary } from "../shared/imports.ts";
import { endSession, hashPassword, sessionHash, sha256, startSession, verifyPassword } from "./auth.ts";
import { checkMapping, InputError, mappingSchema, parseCsv, validateCsv } from "./csv.ts";
import { Enrollment, Mapping, Session, Upload, User, Workspace } from "./models.ts";
import { runRoutes } from "./run-routes.ts";
import { createCaseRoutes } from "./case-routes.ts";
import type { InventorySchedule } from "./scheduled-import.ts";
import type { ExplanationProvider } from "./explanations.ts";

const email = z.email().max(254).transform((value) => value.toLowerCase());
const credentials = z.object({ email, password: z.string().min(1).max(128) });
const registration = credentials.extend({
  password: z.string().min(12).max(128),
  enrollmentCode: z.string().trim().max(48).optional(),
});
const workspaceName = z.object({ name: z.string().trim().min(2).max(80) });
const sourceSchema = z.enum(sourceTypes);
const mappingRequest = mappingSchema.extend({ name: z.string().trim().min(2).max(80), source: sourceSchema });
const uploadFile = multer({
  limits: { fileSize: limits.bytes, files: 1, fields: 1, parts: 3, fieldSize: 128 },
  fileFilter: (_req, file, done) => {
    if (!/\.csv$/i.test(file.originalname)) return done(new InputError("Choose a .csv file."));
    done(null, true);
  },
});

function duplicateKey(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

function uploadSummary(upload: {
  _id: { toString(): string }; filename: string; source: string; status: string; rowCount: number; createdAt: Date;
}): UploadSummary {
  return {
    id: upload._id.toString(), filename: upload.filename, source: upload.source as SourceType,
    status: upload.status as UploadSummary["status"], rowCount: upload.rowCount, createdAt: upload.createdAt.toISOString(),
  };
}

export function createApp(publicOrigin: string, explanationProvider?: ExplanationProvider,
  { enrollmentRequired = false, trustProxyHops = 0, schedule }: {
    enrollmentRequired?: boolean; trustProxyHops?: number; schedule?: InventorySchedule;
  } = {}) {
  const app = express();
  const secure = new URL(publicOrigin).protocol === "https:";
  app.disable("x-powered-by");
  if (trustProxyHops) app.set("trust proxy", trustProxyHops);
  app.use(helmet());
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.get("origin") !== publicOrigin) {
      return next(new InputError("Request must come from the application origin.", 403));
    }
    next();
  });
  app.use("/api", express.json({ limit: "32kb" }));
  const authLimiter = rateLimit({ windowMs: 60_000, limit: 12, message: { message: "Wait a minute before trying again." } });
  const importLimiter = rateLimit({
    windowMs: 60_000, limit: 30, keyGenerator: (_req, res) => String(res.locals.userId),
    message: { message: "Too many imports or validations. Try again in a minute." },
  });

  app.get("/api/health", (_req, res) => { res.json({ status: "ok" }); });
  app.get("/api/config", (_req, res) => { res.json({ enrollmentRequired }); });
  app.get("/api/ready", async (_req, res) => {
    try {
      if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) throw new Error();
      await mongoose.connection.db.command({ ping: 1 }, { timeoutMS: 3000 });
      res.json({ status: "ready" });
    } catch { res.status(503).json({ status: "unavailable" }); }
  });
  app.post("/api/auth/register", authLimiter, async (req, res) => {
    const input = registration.parse(req.body);
    let enrollmentVerifiedAt: Date | undefined;
    if (enrollmentRequired) {
      if (!input.enrollmentCode || !/^[a-f0-9]{48}$/.test(input.enrollmentCode)) {
        throw new InputError("A valid enrollment code is required.", 403);
      }
      const code = await Enrollment.findOneAndDelete({
        email: input.email, codeHash: sha256(input.enrollmentCode), expiresAt: { $gt: new Date() },
      });
      if (!code) throw new InputError("A valid enrollment code is required.", 403);
      enrollmentVerifiedAt = new Date();
    }
    try {
      const user = await User.create({ email: input.email, passwordHash: await hashPassword(input.password), enrollmentVerifiedAt });
      await startSession(req, res, user.id, secure);
      res.status(201).json({ email: user.email });
    } catch (error) {
      if (duplicateKey(error)) throw new InputError("This email already has an account.", 409);
      throw error;
    }
  });
  app.post("/api/auth/login", authLimiter, async (req, res) => {
    const input = credentials.parse(req.body);
    const user = await User.findOne({ email: input.email });
    const valid = await verifyPassword(input.password, user?.passwordHash);
    if (!user || !valid || (enrollmentRequired && !user.enrollmentVerifiedAt)) {
      throw new InputError("Email or password is incorrect.", 401);
    }
    await startSession(req, res, user.id, secure);
    res.json({ email: user.email });
  });
  app.post("/api/auth/logout", async (req, res) => {
    await endSession(req, res, secure);
    res.status(204).end();
  });

  app.use("/api", async (req, res, next) => {
    const tokenHash = sessionHash(req);
    const session = tokenHash && await Session.findOne({ tokenHash, expiresAt: { $gt: new Date() } });
    if (!session) throw new InputError("Sign in to continue.", 401);
    if (enrollmentRequired && !await User.exists({ _id: session.userId, enrollmentVerifiedAt: { $type: "date" } })) {
      throw new InputError("Sign in with an enrolled account.", 401);
    }
    res.locals.userId = session.userId.toString();
    next();
  });
  app.get("/api/me", async (_req, res) => {
    const user = await User.findById(res.locals.userId).select("email");
    if (!user) throw new InputError("Sign in to continue.", 401);
    res.json({ email: user.email });
  });

  app.get("/api/workspaces", async (_req, res) => {
    const userId = res.locals.userId;
    const workspaces = await Workspace.find({ "members.userId": userId }).select("name members").sort({ name: 1 });
    res.json(workspaces.map((workspace) => ({
      id: workspace.id, name: workspace.name,
      role: workspace.members.find((member) => member.userId.toString() === userId)?.role,
    })));
  });
  app.post("/api/workspaces", async (req, res) => {
    const { name } = workspaceName.parse(req.body);
    const workspace = await Workspace.create({ name, members: [{ userId: res.locals.userId, role: "admin" }] });
    res.status(201).json({ id: workspace.id, name: workspace.name, role: "admin" });
  });

  const scoped = express.Router({ mergeParams: true });
  app.use("/api/workspaces/:workspaceId", scoped);
  scoped.use(async (req, res, next) => {
    const workspaceId = req.params.workspaceId;
    if (!isValidObjectId(workspaceId)) throw new InputError("Workspace not found.", 404);
    const workspace = await Workspace.findOne({ _id: workspaceId, "members.userId": res.locals.userId }).select("members");
    if (!workspace) throw new InputError("Workspace not found.", 404);
    res.locals.workspaceId = workspace.id;
    res.locals.role = workspace.members.find((member) => member.userId.toString() === res.locals.userId)?.role;
    next();
  });

  function requireAdmin(role: unknown) {
    if (role !== "admin") throw new InputError("Workspace admins manage members.", 403);
  }
  scoped.get("/members", async (_req, res) => {
    requireAdmin(res.locals.role);
    const workspace = await Workspace.findById(res.locals.workspaceId).select("members").orFail();
    const users = await User.find({ _id: { $in: workspace.members.map((member) => member.userId) } }).select("email");
    const emails = new Map(users.map((user) => [user.id, user.email]));
    res.json(workspace.members.map((member) => ({ id: member.userId.toString(), role: member.role, email: emails.get(member.userId.toString()) })));
  });
  scoped.post("/members", async (req, res) => {
    requireAdmin(res.locals.role);
    const input = z.object({ email }).parse(req.body);
    const user = await User.findOne({ ...input, ...(enrollmentRequired ? { enrollmentVerifiedAt: { $type: "date" } } : {}) }).select("email");
    if (!user) throw new InputError("Ask the reviewer to register with this email first.", 404);
    const result = await Workspace.updateOne(
      { _id: res.locals.workspaceId, "members.userId": { $ne: user._id } },
      { $push: {
        members: { userId: user._id, role: "reviewer" },
        accessChanges: { actorId: res.locals.userId, memberId: user._id, action: "grant_reviewer", at: new Date() },
      } },
    );
    if (!result.modifiedCount) throw new InputError("This account is already a workspace member.", 409);
    res.status(201).json({ id: user.id, email: user.email, role: "reviewer" });
  });
  scoped.delete("/members/:memberId", async (req, res) => {
    requireAdmin(res.locals.role);
    if (!isValidObjectId(req.params.memberId)) throw new InputError("Reviewer not found.", 404);
    const result = await Workspace.updateOne(
      { _id: res.locals.workspaceId, members: { $elemMatch: { userId: req.params.memberId, role: "reviewer" } } },
      {
        $pull: { members: { userId: req.params.memberId, role: "reviewer" } },
        $push: { accessChanges: { actorId: res.locals.userId, memberId: req.params.memberId, action: "revoke_reviewer", at: new Date() } },
      },
    );
    if (!result.modifiedCount) throw new InputError("Reviewer not found.", 404);
    res.status(204).end();
  });

  scoped.get("/samples/:source", (req, res) => {
    const source = sourceSchema.parse(req.params.source);
    const phase = source === "inventory" ? "phase-5" : "phase-0";
    const path = fileURLToPath(new URL(`../fixtures/${phase}/${source}.csv`, import.meta.url));
    res.download(path, `${source}.csv`);
  });
  scoped.get("/uploads", async (req, res) => {
    const { source, status } = z.object({ source: sourceSchema.optional(), status: z.enum(["draft", "finalized"]).optional() }).parse(req.query);
    const filter = { workspaceId: res.locals.workspaceId, ...(source ? { source } : {}), ...(status ? { status } : {}) };
    const uploads = await Upload.find(filter)
      .select("filename source status rowCount createdAt").sort({ createdAt: -1 }).limit(50);
    res.json(uploads.map(uploadSummary));
  });
  scoped.post("/uploads", importLimiter, uploadFile.single("file"), async (req, res) => {
    const source = sourceSchema.parse(req.body?.source);
    if (!req.file) throw new InputError("Choose a CSV file.");
    const csv = parseCsv(req.file.buffer);
    const filename = req.file.originalname.replace(/[\u0000-\u001f]/g, "").slice(0, 180);
    const upload = await Upload.create({
      workspaceId: res.locals.workspaceId, authorId: res.locals.userId, source, filename,
      content: req.file.buffer, checksum: sha256(req.file.buffer), rowCount: csv.rows.length, status: "draft",
    });
    res.status(201).json({ ...uploadSummary(upload), headers: csv.headers, preview: csv.rows.slice(0, 5) });
  });

  function uploadFilter(req: Request, workspaceId: string) {
    if (!isValidObjectId(req.params.uploadId)) throw new InputError("Import not found.", 404);
    return { _id: req.params.uploadId, workspaceId };
  }

  scoped.get("/uploads/:uploadId", async (req, res) => {
    const upload = await Upload.findOne(uploadFilter(req, res.locals.workspaceId)).select("-normalized");
    if (!upload) throw new InputError("Import not found.", 404);
    const csv = parseCsv(upload.content);
    res.json({
      ...uploadSummary(upload), headers: csv.headers, preview: csv.rows.slice(0, 5),
      finalizedMapping: upload.finalizedMapping, validation: upload.validation,
    });
  });

  scoped.post("/uploads/:uploadId/finalize", importLimiter, async (req, res) => {
    const filter = uploadFilter(req, res.locals.workspaceId);
    const input = mappingSchema.parse(req.body);
    const upload = await Upload.findOne(filter).select("-normalized");
    if (!upload) throw new InputError("Import not found.", 404);
    if (upload.status !== "draft") throw new InputError("This import has already been finalized.", 409);
    const { validation, normalized } = validateCsv(sourceSchema.parse(upload.source), parseCsv(upload.content), input);
    if (validation.errorCount) return res.status(422).json({ message: "Correct the listed rows or adjust the mapping.", validation });
    const result = await Upload.updateOne({ ...filter, status: "draft" }, {
      $set: { status: "finalized", normalized, finalizedMapping: input, validation },
    });
    if (!result.modifiedCount) throw new InputError("This import has already been finalized.", 409);
    res.json({ validation });
  });
  scoped.get("/mappings", async (req, res) => {
    const source = sourceSchema.parse(req.query.source);
    const mappings = await Mapping.find({ workspaceId: res.locals.workspaceId, source }).sort({ name: 1 }).limit(100);
    res.json(mappings.map(({ id, name, columns, settings, version }) => ({ id, name, columns, settings, version, source })));
  });
  scoped.put("/mappings", async (req, res) => {
    const { name, source, columns, settings } = mappingRequest.parse(req.body);
    checkMapping(source, { columns, settings });
    const query = { workspaceId: res.locals.workspaceId, name, source };
    const update = { $set: { columns, settings }, $inc: { version: 1 } };
    const options = { returnDocument: "after" as const, upsert: true, setDefaultsOnInsert: false };
    const mapping = await Mapping.findOneAndUpdate(query, update, options).catch((error: unknown) => {
      if (!duplicateKey(error)) throw error;
      return Mapping.findOneAndUpdate(query, update, options);
    });
    if (!mapping) throw new InputError("Mapping could not be saved. Try again.", 409);
    res.json({ id: mapping.id, name, source, columns, settings, version: mapping.version });
  });

  scoped.get("/scheduled-import", async (_req, res) => {
    res.json({ ...(await schedule?.status(String(res.locals.workspaceId))), enabled: schedule?.appliesTo(String(res.locals.workspaceId)) ?? false,
      canRetry: res.locals.role === "admin" });
  });
  scoped.post("/scheduled-import/retry", importLimiter, async (_req, res) => {
    requireAdmin(res.locals.role);
    const workspaceId = String(res.locals.workspaceId);
    if (!schedule?.appliesTo(workspaceId)) throw new InputError("Scheduled import is disabled.", 404);
    await schedule.run();
    res.json({ ...await schedule.status(workspaceId), enabled: true, canRetry: true });
  });
  scoped.use("/runs", runRoutes);
  scoped.use("/cases", createCaseRoutes(explanationProvider));
  app.use("/api", (_req, _res, next) => next(new InputError("Endpoint not found.", 404)));
  app.use(express.static(fileURLToPath(new URL("../dist/", import.meta.url))));
  const handleError: express.ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof InputError) return res.status(error.status).json({ message: error.message });
    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      return res.status(400).json({ message: issue ? `${issue.path.join(".") || "Input"}: ${issue.message}` : "Check the submitted fields." });
    }
    if (error instanceof multer.MulterError) return res.status(400).json({
      message: error.code === "LIMIT_FILE_SIZE" ? "CSV files must be 1 MiB or smaller." : "Upload one CSV and select its source.",
    });
    if (error?.status === 400 || error?.status === 413) return res.status(error.status).json({ message: "Invalid or oversized request." });
    console.error("API request failed", { error: error instanceof Error ? error.name : "UnknownError" });
    return res.status(500).json({ message: "The request could not be completed." });
  };
  app.use(handleError);
  return app;
}
