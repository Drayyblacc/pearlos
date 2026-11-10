import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";

// AES 256 GCM. Key comes from ENCRYPTION_KEY, or falls back to SESSION_SECRET.
const key = () => {
  const v = process.env.ENCRYPTION_KEY || process.env.SESSION_SECRET || "";
  // never encrypt saved passwords and API keys with an empty, guessable key
  if (v.length < 32) throw new Error("SESSION_SECRET (or ENCRYPTION_KEY) is missing or too short, so saved keys cannot be protected.");
  return createHash("sha256").update(v).digest();
};

export function encrypt(plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64url")).join(".");
}

export function decrypt(blob: string) {
  const [iv, tag, enc] = blob.split(".").map((s) => Buffer.from(s, "base64url"));
  const d = createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}
