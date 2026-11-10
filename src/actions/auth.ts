"use server";
import { redirect } from "next/navigation";
import { and, eq, gt, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { clientInfo, currentUser, hashPassword, login, logout, startSession, verifyLogin } from "@/lib/auth";
import { decrypt } from "@/lib/crypto";
import { checkCode, hashBackup } from "@/lib/totp";
import { logActivity } from "@/lib/log";
import { getSettings, saveSettings } from "@/lib/settings";

export type FormState = { error?: string; ok?: string; needCode?: boolean } | undefined;

export async function loginAction(_: FormState, fd: FormData): Promise<FormState> {
  const email = String(fd.get("email") ?? "").toLowerCase().trim().slice(0, 254);
  // lock an email out for 15 minutes after 8 failed attempts
  const [fails] = await db.select({ n: sql<number>`count(*)::int` }).from(t.activityLog).where(and(
    eq(t.activityLog.action, "login_failed"), eq(t.activityLog.entityId, email), gt(t.activityLog.createdAt, sql`now() - interval '15 minutes'`)));
  if (fails.n >= 8) return { error: "Too many attempts. Try again in 15 minutes." };
  // and stop one address from guessing across many emails
  const { ip } = await clientInfo();
  if (ip) {
    const [byIp] = await db.select({ n: sql<number>`count(*)::int` }).from(t.activityLog).where(and(
      eq(t.activityLog.action, "login_failed"), eq(t.activityLog.ip, ip), gt(t.activityLog.createdAt, sql`now() - interval '15 minutes'`)));
    if (byIp.n >= 30) return { error: "Too many attempts. Try again in 15 minutes." };
  }
  const user = await verifyLogin(email, String(fd.get("password") ?? ""));
  if (!user) {
    await logActivity({ action: "login_failed", entity: "auth", entityId: email, summary: `Failed login attempt for ${email.slice(0, 120)}`, actorType: "SYSTEM" });
    return { error: "Wrong email or password." };
  }
  // second step: a code from the authenticator app, or one of the backup codes
  if (user.totpEnabled && user.totpSecret) {
    const code = String(fd.get("code") ?? "").trim();
    if (!code) return { needCode: true };
    const step = checkCode(decrypt(user.totpSecret), code, user.totpLastStep);
    const backup = !step && user.totpBackup.includes(hashBackup(code)) ? hashBackup(code) : "";
    if (!step && !backup) {
      await logActivity({ action: "login_failed", entity: "auth", entityId: email, summary: `Wrong sign in code for ${email.slice(0, 120)}`, actorType: "SYSTEM" });
      return { needCode: true, error: "That code is not right. Codes change every 30 seconds." };
    }
    await db.update(t.users).set(step ? { totpLastStep: step } : { totpBackup: user.totpBackup.filter((h) => h !== backup) }).where(eq(t.users.id, user.id));
    if (backup) await logActivity({ userId: user.id, action: "login", entity: "auth", summary: `${user.name} used a backup code to sign in (${user.totpBackup.length - 1} left)` });
  }
  await startSession(user);
  await logActivity({ userId: user.id, action: "login", entity: "auth", summary: `${user.name} signed in` });
  redirect("/");
}

export async function logoutAction() {
  const u = await currentUser();
  if (u) await logActivity({ userId: u.id, action: "logout", entity: "auth", summary: `${u.name} signed out` });
  await logout();
  redirect("/login");
}

export async function ownerExists() {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(t.users);
  return r.n > 0;
}

/** First run only: creates the owner account. Disabled once any user exists. */
export async function setupAction(_: FormState, fd: FormData): Promise<FormState> {
  if (await ownerExists()) return { error: "Setup already done. Sign in instead." };
  const name = String(fd.get("name") ?? "").trim();
  const email = String(fd.get("email") ?? "").trim().toLowerCase();
  const password = String(fd.get("password") ?? "");
  const company = String(fd.get("company") ?? "").trim();
  if (!name || !email.includes("@")) return { error: "Enter your name and a valid email." };
  if (password.length < 10) return { error: "Use a password of at least 10 characters." };
  const [u] = await db
    .insert(t.users)
    .values({ name, email, passwordHash: await hashPassword(password), role: "OWNER", modules: [] })
    .returning();
  const s = await getSettings();
  if (company) s.company.name = company;
  await saveSettings(s);
  await logActivity({ userId: u.id, action: "create", entity: "user", entityId: u.id, summary: `Owner account created for ${name}`, actorType: "SYSTEM" });
  await login(email, password);
  redirect("/");
}
