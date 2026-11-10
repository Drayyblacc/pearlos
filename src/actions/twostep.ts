"use server";
import { revalidatePath } from "next/cache";
import { and, eq, ne } from "drizzle-orm";
import { db, t } from "@/db";
import { checkPassword, currentSessionId, requireUser } from "@/lib/auth";
import { decrypt, encrypt } from "@/lib/crypto";
import { logActivity } from "@/lib/log";
import { checkCode, newBackupCodes, newSecret, otpUri } from "@/lib/totp";
import { qrSvg } from "@/lib/qr";
import { APP_NAME } from "@/lib/brand";

export type TwoStepState = { error?: string; ok?: string; setup?: { svg: string; secret: string }; codes?: string[] } | undefined;

/** Step one of switching it on: makes a new secret and shows it as a QR code. Nothing is enforced until a code is confirmed. */
export async function beginTwoStep(): Promise<TwoStepState> {
  const user = await requireUser();
  if (user.totpEnabled) return { error: "Two step sign in is already on." };
  const secret = newSecret();
  await db.update(t.users).set({ totpSecret: encrypt(secret), totpEnabled: false }).where(eq(t.users.id, user.id));
  return { setup: { svg: qrSvg(otpUri(secret, user.email, APP_NAME)), secret: secret.replace(/(.{4})/g, "$1 ").trim() } };
}

/** Step two: a correct code proves the app is set up, so it is switched on and backup codes are shown once. */
export async function confirmTwoStep(_: TwoStepState, fd: FormData): Promise<TwoStepState> {
  const user = await requireUser();
  if (user.totpEnabled || !user.totpSecret) return { error: "Start again: press Turn on two step sign in." };
  const secret = decrypt(user.totpSecret);
  const step = checkCode(secret, String(fd.get("code") ?? ""), 0);
  if (!step) return { error: "That code is not right. Check the time on your phone is set automatically, then try the next code.", setup: { svg: qrSvg(otpUri(secret, user.email, APP_NAME)), secret: secret.replace(/(.{4})/g, "$1 ").trim() } };
  const { codes, hashes } = newBackupCodes();
  await db.update(t.users).set({ totpEnabled: true, totpLastStep: step, totpBackup: hashes }).where(eq(t.users.id, user.id));
  // other devices are signed out so every session from now on has passed the second step
  const sid = await currentSessionId();
  await db.update(t.sessions).set({ revoked: true }).where(and(eq(t.sessions.userId, user.id), eq(t.sessions.revoked, false), sid ? ne(t.sessions.id, sid) : undefined));
  await logActivity({ userId: user.id, action: "update", entity: "user", entityId: user.id, summary: `${user.name} turned on two step sign in` });
  revalidatePath("/settings");
  return { ok: "Two step sign in is on.", codes };
}

export async function disableTwoStep(_: TwoStepState, fd: FormData): Promise<TwoStepState> {
  const user = await requireUser();
  if (!user.totpEnabled || !user.totpSecret) return { error: "It is not on." };
  if (!(await checkPassword(user, String(fd.get("current") ?? "")))) return { error: "Your password is not right." };
  if (!checkCode(decrypt(user.totpSecret), String(fd.get("code") ?? ""), user.totpLastStep)) return { error: "That code is not right." };
  await db.update(t.users).set({ totpEnabled: false, totpSecret: null, totpBackup: [], totpLastStep: 0 }).where(eq(t.users.id, user.id));
  await logActivity({ userId: user.id, action: "update", entity: "user", entityId: user.id, summary: `${user.name} turned off two step sign in` });
  revalidatePath("/settings");
  return { ok: "Two step sign in is off." };
}

/** The owner can clear it for a colleague who has lost their phone and their backup codes. */
export async function resetTwoStep(fd: FormData) {
  const owner = await requireUser("team");
  if (owner.role !== "OWNER") return;
  const id = String(fd.get("id"));
  const [u] = await db.select().from(t.users).where(eq(t.users.id, id));
  if (!u || u.id === owner.id) return;
  await db.update(t.users).set({ totpEnabled: false, totpSecret: null, totpBackup: [], totpLastStep: 0 }).where(eq(t.users.id, id));
  await db.update(t.sessions).set({ revoked: true }).where(eq(t.sessions.userId, id));
  await logActivity({ userId: owner.id, action: "update", entity: "user", entityId: id, summary: `${owner.name} cleared two step sign in for ${u.name}` });
  revalidatePath(`/team/${id}`);
}
