import mongoose from "mongoose";
import { createApp } from "./app.ts";
import { models } from "./models.ts";
import { runModels } from "./run-models.ts";
import { createInventorySchedule, scheduleConfig } from "./scheduled-import.ts";
import { startWorker } from "./run-worker.ts";
import { ReviewCase } from "./case-model.ts";

const mongoUri = process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/operations_reconciliation";
const publicOrigin = new URL(process.env.PUBLIC_ORIGIN ?? "http://127.0.0.1:5173").origin;
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1";
const production = process.env.NODE_ENV === "production";
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
try {
  if (production && (!process.env.MONGODB_URI || !publicOrigin.startsWith("https://"))) {
    throw new Error("Production requires MONGODB_URI and an HTTPS PUBLIC_ORIGIN.");
  }
  if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0 || trustProxyHops > 1) {
    throw new Error("TRUST_PROXY_HOPS must be 0 or 1.");
  }
  await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000 });
  await Promise.all([...models, ...runModels, ReviewCase].map((model) => model.init()));
  const schedule = createInventorySchedule(scheduleConfig());
  const stopWorker = startWorker();
  schedule.start();
  const server = createApp(publicOrigin, undefined, { enrollmentRequired: production, trustProxyHops, schedule }).listen(port, host, () => {
    console.log(`ReconFlow API listening on http://${host}:${port}`);
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => server.close(() => { void Promise.all([stopWorker(), schedule.stop()]).then(() => mongoose.disconnect()); }));
  }
} catch (error) {
  console.error("API startup failed. Check MONGODB_URI, PUBLIC_ORIGIN, and TRUST_PROXY_HOPS.",
    error instanceof Error ? error.name : "");
  process.exitCode = 1;
  await mongoose.disconnect();
}
