import { randomBytes } from "node:crypto";
import mongoose from "mongoose";
import { z } from "zod";
import { sha256 } from "./auth.ts";
import { Enrollment, User } from "./models.ts";

const input = z.email().max(254).safeParse(process.argv[2]?.trim().toLowerCase());
if (!input.success || !process.env.MONGODB_URI) {
  console.error("Supply one recipient email and configure MONGODB_URI.");
  process.exitCode = 1;
} else {
  try {
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
    await Enrollment.init();
    if (await User.exists({ email: input.data })) throw new Error("An account already uses that address.");
    const code = randomBytes(24).toString("hex");
    await Enrollment.updateOne({ email: input.data }, {
      $set: { codeHash: sha256(code), expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) },
    }, { upsert: true });
    console.log("Send this single-use code directly to the verified recipient. It expires in 24 hours.");
    console.log(code);
  } catch (error) {
    console.error(error instanceof Error && error.message === "An account already uses that address."
      ? error.message : "Enrollment creation failed. Check the database configuration.");
    process.exitCode = 1;
  } finally { await mongoose.disconnect(); }
}
