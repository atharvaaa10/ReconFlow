import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { limits, sourceFields } from "../shared/imports.ts";
import type { MappingInput } from "../shared/imports.ts";
import { sha256 } from "./auth.ts";
import { InputError, parseCsv, validateCsv } from "./csv.ts";
import { Schedule, Upload, Workspace } from "./models.ts";

type Config = { directory: string; workspaceId: string; intervalMs: number };
const name = "inventory.csv";
const mapping: MappingInput = {
  columns: Object.fromEntries(sourceFields.inventory.map(({ key }) => [key, key])),
  settings: { currency: "INR", amountFormat: "minor", timeZone: "Asia/Kolkata" },
};
export function scheduleConfig(env = process.env): Config | undefined {
  const directory = env.INVENTORY_DROP_DIR;
  const workspaceId = env.INVENTORY_WORKSPACE_ID;
  if (!directory && !workspaceId) return;
  const seconds = Number(env.INVENTORY_POLL_SECONDS ?? 60);
  if (!directory || !isAbsolute(directory) || !workspaceId || !/^[a-f0-9]{24}$/.test(workspaceId) ||
      !Number.isInteger(seconds) || seconds < 10 || seconds > 86400) {
    throw new Error("Invalid inventory schedule configuration.");
  }
  return { directory, workspaceId, intervalMs: seconds * 1000 };
}

async function readSource(directory: string) {
  const root = await realpath(directory);
  const file = join(root, name);
  const before = await lstat(file);
  if (!before.isFile() || before.nlink !== 1 || dirname(await realpath(file)) !== root) {
    throw new InputError("Place a regular inventory.csv in the configured folder.");
  }
  if (before.size > limits.bytes) throw new InputError("Inventory CSV exceeds the 1 MiB limit.");
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const fileBefore = await handle.stat();
    if (!fileBefore.isFile() || fileBefore.nlink !== 1 || fileBefore.ino !== before.ino || fileBefore.dev !== before.dev) {
      throw new InputError("Inventory CSV changed while opening. Retry after copying finishes.");
    }
    const chunks: Buffer[] = [];
    let total = 0;
    while (total <= limits.bytes) {
      const buffer = Buffer.allocUnsafe(Math.min(65536, limits.bytes + 1 - total));
      const { bytesRead } = await handle.read(buffer);
      if (!bytesRead) break;
      chunks.push(buffer.subarray(0, bytesRead));
      total += bytesRead;
    }
    const after = await handle.stat();
    if (total > limits.bytes) throw new InputError("Inventory CSV exceeds the 1 MiB limit.");
    if (after.mtimeMs !== fileBefore.mtimeMs || total !== fileBefore.size || total !== after.size) {
      throw new InputError("Inventory CSV changed while reading. Retry after copying finishes.");
    }
    return Buffer.concat(chunks, total);
  } finally { await handle.close(); }
}

export function createInventorySchedule(config?: Config) {
  let active: Promise<void> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  async function check() {
    if (!config) return;
    const { workspaceId, directory } = config;
    const workspace = await Workspace.findById(workspaceId).select("members").lean();
    const admin = workspace?.members.find((member) => member.role === "admin");
    if (!admin) return;
    const checkedAt = new Date();
    try {
      const content = await readSource(directory);
      const checksum = sha256(content);
      const scheduledKey = `inventory-v1:${checksum}`;
      const prior = await Upload.findOne({ workspaceId, scheduledKey }).select("_id").lean();
      let uploadId = prior?._id;
      if (!uploadId) {
        const csv = parseCsv(content);
        const { validation, normalized } = validateCsv("inventory", csv, mapping);
        const first = validation.errors[0];
        if (first) throw new InputError(`Line ${first.line} · ${first.field}: ${first.message}`);
        const upload = await Upload.findOneAndUpdate({ workspaceId, scheduledKey }, { $setOnInsert: {
          authorId: admin.userId, source: "inventory", filename: name, content, checksum,
          rowCount: csv.rows.length, status: "finalized", normalized, validation, finalizedMapping: mapping,
        } }, { upsert: true, returnDocument: "after" });
        uploadId = upload?._id;
        if (!uploadId) throw new Error("Upload insert failed");
      }
      await Schedule.updateOne({ workspaceId }, { $set: {
        status: prior ? "unchanged" : "imported", checkedAt, lastSuccessAt: checkedAt, uploadId,
      }, $unset: { message: 1 } }, { upsert: true });
    } catch (error) {
      const message = error instanceof InputError ? error.message : "Could not read or import inventory.csv. Check the folder and retry.";
      await Schedule.updateOne({ workspaceId }, { $set: { status: "failed", checkedAt, message } }, { upsert: true });
    }
  }
  const run = () => active ??= check().finally(() => { active = undefined; });
  return {
    appliesTo: (workspaceId: string) => workspaceId === config?.workspaceId,
    status: async (workspaceId: string) => {
      if (workspaceId !== config?.workspaceId) return;
      const record = await Schedule.findOne({ workspaceId }).select("status checkedAt lastSuccessAt uploadId message -_id").lean();
      return { intervalSeconds: config.intervalMs / 1000, ...record };
    },
    run,
    start() {
      if (!config || timer) return;
      const poll = () => { void run().catch(() => console.error("Scheduled inventory check unavailable.")); };
      poll();
      timer = setInterval(poll, config.intervalMs);
    },
    async stop() { clearInterval(timer); await active; },
  };
}
export type InventorySchedule = ReturnType<typeof createInventorySchedule>;
