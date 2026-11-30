import { createHash, randomBytes, scrypt as derive, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { Session } from "./models.ts";

const sessionLifetime = 7 * 24 * 60 * 60 * 1000;
const cookieName = "recon_session";
export const sha256 = (input: string | Buffer) => createHash("sha256").update(input).digest("hex");
const dummyHash = "0".repeat(32) + ":" + "0".repeat(128);

function scrypt(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${(await scrypt(password, salt)).toString("hex")}`;
}

export async function verifyPassword(password: string, saved = dummyHash) {
  const [salt, hash] = saved.split(":");
  const key = await scrypt(password, salt);
  return timingSafeEqual(key, Buffer.from(hash, "hex"));
}

export function sessionHash(req: Request) {
  const token = req.headers.cookie?.split(";").map((pair) => pair.trim()).find((pair) => pair.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
  return token && /^[a-f0-9]{64}$/.test(token) ? sha256(token) : null;
}

function cookieOptions(secure: boolean) {
  return { httpOnly: true, sameSite: "strict" as const, secure, path: "/" };
}

export async function startSession(req: Request, res: Response, userId: string, secure: boolean) {
  const previous = sessionHash(req);
  if (previous) await Session.deleteOne({ tokenHash: previous });
  const token = randomBytes(32).toString("hex");
  await Session.create({ userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + sessionLifetime) });
  res.cookie(cookieName, token, { ...cookieOptions(secure), maxAge: sessionLifetime });
}

export async function endSession(req: Request, res: Response, secure: boolean) {
  const tokenHash = sessionHash(req);
  if (tokenHash) await Session.deleteOne({ tokenHash });
  res.clearCookie(cookieName, cookieOptions(secure));
}
