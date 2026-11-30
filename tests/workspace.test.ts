import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import mongoose from "mongoose";
import { createApp } from "../server/app.ts";
import { models, Upload, Workspace } from "../server/models.ts";
import { sourceFields } from "../shared/imports.ts";

const mongoUri = process.env.TEST_MONGODB_URI;
const origin = "http://127.0.0.1:5173";

test("HTTP workflow isolates uploads and mappings, validates rows, and enforces reviewer access", { skip: !mongoUri }, async (t) => {
  const dbName = `recon_test_${randomUUID().replaceAll("-", "")}`;
  await mongoose.connect(mongoUri!, { dbName, serverSelectionTimeoutMS: 5000 });
  t.after(async () => {
    try { await mongoose.connection.dropDatabase(); }
    finally { await mongoose.disconnect(); }
  });
  await Promise.all(models.map((model) => model.init()));
  const server = createApp(origin).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const api = `http://127.0.0.1:${address.port}/api`;

  function client() {
    let cookie = "";
    return async (path: string, method = "GET", data?: unknown, source = origin) => {
      const response = await fetch(api + path, {
        method,
        headers: {
          origin: source, cookie,
          ...(data && !(data instanceof FormData) ? { "Content-Type": "application/json" } : {}),
        },
        body: data instanceof FormData ? data : data === undefined ? undefined : JSON.stringify(data),
      });
      const newCookie = response.headers.get("set-cookie");
      if (newCookie) {
        assert.match(newCookie, /HttpOnly/);
        assert.match(newCookie, /SameSite=Strict/);
        cookie = newCookie.split(";")[0];
      }
      const body = response.status === 204 ? null : await response.json();
      return { status: response.status, body };
    };
  }

  const admin = client();
  const reviewer = client();
  const password = "synthetic-test-password";
  assert.equal((await admin("/me")).status, 401);
  assert.equal((await admin("/auth/register", "POST", { email: "admin@example.test", password })).status, 201);
  assert.equal((await reviewer("/auth/register", "POST", { email: "reviewer@example.test", password })).status, 201);
  assert.equal((await admin("/workspaces", "POST", { name: "Blocked" }, "http://other.example.test")).status, 403);
  const created = await admin("/workspaces", "POST", { name: "North Store" });
  assert.equal(created.status, 201);
  const own = await reviewer("/workspaces", "POST", { name: "South Store" });
  assert.equal(own.status, 201);
  const path = `/workspaces/${created.body.id}`;
  const otherPath = `/workspaces/${own.body.id}`;
  const upload = async (csv: string, filename: string) => {
    const data = new FormData();
    data.append("source", "orders");
    data.append("file", new Blob([csv], { type: "text/csv" }), filename);
    const response = await admin(path + "/uploads", "POST", data);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body;
  };
  const csv = await readFile(new URL("../fixtures/phase-0/orders.csv", import.meta.url), "utf8");
  const first = await upload(csv, "orders.csv");
  const uploadPath = `/uploads/${first.id}`;
  assert.equal(first.preview[0].line, 2);
  assert.equal((await reviewer(path + "/uploads")).status, 404);
  assert.equal((await reviewer(otherPath + uploadPath)).status, 404);
  assert.equal((await admin(path + "/members", "POST", { email: "reviewer@example.test" })).status, 201);
  assert.equal((await reviewer(path + uploadPath)).status, 200);
  assert.equal((await reviewer(path + "/members")).status, 403);

  const mapping = {
    columns: Object.fromEntries(sourceFields.orders.map(({ key }) => [key, key])),
    settings: { amountFormat: "decimal", currency: "INR", timeZone: "Asia/Kolkata" },
  };
  const saved = await admin(path + "/mappings", "PUT", { ...mapping, source: "orders", name: "Standard orders" });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.version, 1);
  assert.equal((await reviewer(otherPath + "/mappings?source=orders")).body.length, 0);
  assert.equal((await reviewer(path + "/mappings?source=orders")).body[0].id, saved.body.id);
  const invalid = await upload(csv.replace("1000.00", "1000.001"), "invalid.csv");
  const failed = await reviewer(`${path}/uploads/${invalid.id}/finalize`, "POST", mapping);
  assert.equal(failed.status, 422);
  assert.equal(failed.body.validation.errors[0].line, 2);
  assert.equal((await Upload.findById(invalid.id))?.status, "draft");
  assert.equal((await reviewer(path + uploadPath + "/finalize", "POST", mapping)).status, 200);
  assert.equal((await reviewer(path + uploadPath + "/finalize", "POST", mapping)).status, 409);
  assert.equal((await Upload.findById(first.id))?.normalized[0].fields.order_id, "00100");
  const members = await admin(path + "/members");
  const target = members.body.find((member: { role: string }) => member.role === "reviewer");
  assert.equal((await admin(path + "/members/" + target.id, "DELETE")).status, 204);
  assert.equal((await reviewer(path + uploadPath)).status, 404);
  const workspace = await Workspace.findById(created.body.id);
  assert.deepEqual(workspace?.accessChanges.map((change) => change.action), ["grant_reviewer", "revoke_reviewer"]);
  assert.equal((await reviewer("/auth/logout", "POST")).status, 204);
  assert.equal((await reviewer("/me")).status, 401);
  assert.equal((await reviewer("/auth/login", "POST", { email: "reviewer@example.test", password })).status, 200);
});
