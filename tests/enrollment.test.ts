import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import mongoose from "mongoose";
import { createApp } from "../server/app.ts";
import { hashPassword, sha256 } from "../server/auth.ts";
import { Enrollment, Session, User, models } from "../server/models.ts";

const mongoUri = process.env.TEST_MONGODB_URI;
test("hosted accounts require a valid one-use code tied to the recipient", { skip: !mongoUri }, async (t) => {
  await mongoose.connect(mongoUri!, { dbName: "recon_enroll_" + randomUUID().replaceAll("-", ""), serverSelectionTimeoutMS: 5000 });
  t.after(async () => { try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); } });
  await Promise.all(models.map((model) => model.init()));
  const origin = "https://reconflow.example.test";
  const server = createApp(origin, undefined, { enrollmentRequired: true, trustProxyHops: 1 }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}/api`;
  const password = "synthetic-enrollment-password";
  function send(path: string, email: string, enrollmentCode?: string) {
    return fetch(base + path, { method: "POST", headers: { origin, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, enrollmentCode }) });
  }

  assert.equal((await fetch(base + "/ready")).status, 200);
  assert.deepEqual(await (await fetch(base + "/config")).json(), { enrollmentRequired: true });
  const email = "recipient@example.test";
  const code = randomBytes(24).toString("hex");
  await Enrollment.create({ email, codeHash: sha256(code), expiresAt: new Date(Date.now() + 60_000) });
  assert.equal((await send("/auth/register", email)).status, 403);
  assert.equal((await send("/auth/register", "other@example.test", code)).status, 403);
  const attempts = await Promise.all([send("/auth/register", email, code), send("/auth/register", email, code)]);
  assert.deepEqual(attempts.map((res) => res.status).sort(), [201, 403]);
  assert.match(attempts.find((res) => res.status === 201)?.headers.get("set-cookie") ?? "", /; Secure/);
  assert.ok((await User.findOne({ email }))?.enrollmentVerifiedAt);
  assert.equal((await send("/auth/login", email)).status, 200);

  const legacy = await User.create({ email: "legacy@example.test", passwordHash: await hashPassword(password) });
  const legacyToken = randomBytes(32).toString("hex");
  await Session.create({ tokenHash: sha256(legacyToken), userId: legacy._id, expiresAt: new Date(Date.now() + 60_000) });
  assert.equal((await fetch(base + "/me", { headers: { cookie: `recon_session=${legacyToken}` } })).status, 401);
  assert.equal((await send("/auth/login", legacy.email)).status, 401);
  await Enrollment.create({ email: "expired@example.test", codeHash: sha256(code), expiresAt: new Date(Date.now() - 1000) });
  assert.equal((await send("/auth/register", "expired@example.test", code)).status, 403);
});
