import mongoose from "mongoose";
import { createApp } from "./app.ts";
import { models } from "./models.ts";
import { runModels } from "./run-models.ts";
import { startWorker } from "./run-worker.ts";

const mongoUri = process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/operations_reconciliation";
const publicOrigin = new URL(process.env.PUBLIC_ORIGIN ?? "http://127.0.0.1:5173").origin;
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1";
try {
  await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000 });
  await Promise.all([...models, ...runModels].map((model) => model.init()));
  const stopWorker = startWorker();
  const server = createApp(publicOrigin).listen(port, host, () => {
    console.log(`ReconFlow API listening on http://${host}:${port}`);
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => server.close(() => { void stopWorker().then(() => mongoose.disconnect()); }));
  }
} catch (error) {
  console.error("API startup failed. Check the MongoDB connection and configuration.", error instanceof Error ? error.name : "");
  process.exitCode = 1;
  await mongoose.disconnect();
}
