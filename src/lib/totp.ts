import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";

/** Authenticator app codes (TOTP, the standard six digits that change every 30 seconds) and one time backup codes. */
const ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32(buf: Buffer) {
  let bits = 0, value = 0, out = "";
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += ALPHA[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += ALPHA[(value << (5 - bits)) & 31];
  return out;
}
function unbase32(s: string) {
  let bits = 0, value = 0; const out: number[] = [];
  for (const ch of s.toUpperCase().replace(/[^A-Z2-7]/g, "")) { value = (value << 5) | ALPHA.indexOf(ch); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export const newSecret = () => base32(randomBytes(20));
export const stepNow = () => Math.floor(Date.now() / 30000);
export function codeAt(secret: string, step: number) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", unbase32(secret)).update(msg).digest(), o = h[h.length - 1] & 15;
  return String(((h[o] & 127) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 1_000_000).padStart(6, "0");
}
/** Returns the time step the code belongs to, or 0. One step either side is accepted for clocks that are slightly out; a step already used is refused. */
export function checkCode(secret: string, code: string, lastStep: number) {
  const c = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return 0;
  const now = stepNow();
  for (const s of [now, now - 1, now + 1]) if (s > lastStep && timingSafeEqual(Buffer.from(codeAt(secret, s)), Buffer.from(c))) return s;
  return 0;
}
export const otpUri = (secret: string, account: string, issuer: string) => `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;
export const hashBackup = (code: string) => createHash("sha256").update(code.toLowerCase().replace(/[^a-z0-9]/g, "")).digest("hex");
export function newBackupCodes() {
  const codes = Array.from({ length: 8 }, () => { const s = base32(randomBytes(5)).toLowerCase(); return `${s.slice(0, 4)}-${s.slice(4, 8)}`; });
  return { codes, hashes: codes.map(hashBackup) };
}
