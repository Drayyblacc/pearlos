"use server";
import { createHash, randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { clientInfo, hashPassword } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { alertSender } from "@/lib/notify";
import { sendMail } from "@/lib/mail";
import { APP_NAME } from "@/lib/brand";

export type ResetState = { error?: string; ok?: string } | undefined;

const fingerprint = (token: string) => createHash("sha256").update(token).digest("hex");
const LINK_MINUTES = 30;
// the same words whether or not the address has an account, so the form cannot be used to find out who has one
const SENT = `If that address has an account here, a link is on its way to it. The link works once and for ${LINK_MINUTES} minutes. Check the junk folder if it does not arrive.`;

/** Whether this server can send a reset link at all: it needs a connected mailbox to send from. */
export async function resetByEmailReady() {
  return !!(await alertSender());
}

export async function requestReset(_: ResetState, fd: FormData): Promise<ResetState> {
  const email = String(fd.get("email") ?? "").toLowerCase().trim().slice(0, 254);
  if (!email.includes("@")) return { error: "Enter the email address you sign in with." };
  const sender = await alertSender();
  if (!sender) return { error: "Reset by email is not set up on this server, because no mailbox is connected to send from. Ask the owner to reset your password." };
  // three links an hour for one address, and twelve an hour from one place, so the form cannot be used to flood a mailbox or to guess
  const { ip } = await clientInfo();
  const recent = (col: typeof t.activityLog.entityId | typeof t.activityLog.ip, v: string) => db.select({ n: sql<number>`count(*)::int` }).from(t.activityLog)
    .where(and(eq(t.activityLog.action, "reset_requested"), eq(col, v), gt(t.activityLog.createdAt, sql`now() - interval '1 hour'`))).then((r) => r[0].n);
  if ((await recent(t.activityLog.entityId, email)) >= 3 || (ip && (await recent(t.activityLog.ip, ip)) >= 12)) return { ok: SENT };
  await logActivity({ action: "reset_requested", entity: "auth", entityId: email, summary: `A password reset link was asked for ${email.slice(0, 120)}`, actorType: "SYSTEM" });

  const [user] = await db.select().from(t.users).where(eq(t.users.email, email));
  if (user && user.active) {
    const token = randomBytes(32).toString("base64url");
    // a new link retires any earlier one that was never used
    await db.update(t.passwordResets).set({ usedAt: new Date() }).where(and(eq(t.passwordResets.userId, user.id), isNull(t.passwordResets.usedAt)));
    await db.insert(t.passwordResets).values({ userId: user.id, tokenHash: fingerprint(token), expiresAt: new Date(Date.now() + LINK_MINUTES * 60_000) });
    // the address comes from this server's own setting, never from the request, so a forged request cannot point the link somewhere else
    const link = `${process.env.APP_URL}/reset?token=${token}`;
    const text = `Hello ${user.name},\n\nSomeone asked to reset the password for your ${APP_NAME} account. If that was you, open this link and choose a new password:\n\n${link}\n\nThe link works once and stops working after ${LINK_MINUTES} minutes.\n\nIf you did not ask for this, ignore this email. Your password stays as it is.`;
    // not waited for: an address with an account must not take visibly longer to answer than one without
    void sendMail(sender, { to: user.email, subject: `[${APP_NAME}] Reset your password`, text }, { keepCopy: false, signature: null, fromName: APP_NAME })
      .catch((e) => logActivity({ action: "update", entity: "auth", entityId: email, summary: `The reset email to ${email.slice(0, 120)} could not be sent: ${(e as Error).message.slice(0, 200)}`, actorType: "SYSTEM" }).catch(() => {}));
  }
  return { ok: SENT };
}

/** The account a link belongs to, or null when the link is wrong, used or out of time. */
async function linkOwner(token: string) {
  if (!/^[A-Za-z0-9_-]{40,50}$/.test(token)) return null;
  const [row] = await db.select({ r: t.passwordResets, u: t.users }).from(t.passwordResets).innerJoin(t.users, eq(t.users.id, t.passwordResets.userId))
    .where(and(eq(t.passwordResets.tokenHash, fingerprint(token)), isNull(t.passwordResets.usedAt), gt(t.passwordResets.expiresAt, new Date())));
  return row && row.u.active ? row : null;
}
export async function resetLinkValid(token: string) { return !!(await linkOwner(token)); }

export async function resetPassword(_: ResetState, fd: FormData): Promise<ResetState> {
  const token = String(fd.get("token") ?? "");
  const password = String(fd.get("password") ?? ""), again = String(fd.get("again") ?? "");
  const row = await linkOwner(token);
  if (!row) return { error: "This link has been used or has run out of time. Ask for a new one." };
  if (password.length < 10) return { error: "Use a password of at least 10 characters." };
  if (password !== again) return { error: "The two passwords are not the same." };
  // the link is spent first, so two windows racing each other cannot both use it
  const spent = await db.update(t.passwordResets).set({ usedAt: new Date() }).where(and(eq(t.passwordResets.id, row.r.id), isNull(t.passwordResets.usedAt))).returning({ id: t.passwordResets.id });
  if (!spent.length) return { error: "This link has been used or has run out of time. Ask for a new one." };
  await db.update(t.users).set({ passwordHash: await hashPassword(password) }).where(eq(t.users.id, row.u.id));
  // everyone signed in as this person is signed out, in case the old password was known to someone else
  await db.update(t.sessions).set({ revoked: true }).where(eq(t.sessions.userId, row.u.id));
  await logActivity({ userId: row.u.id, action: "update", entity: "auth", summary: `${row.u.name} set a new password using a reset link. All their sessions were signed out` });
  // two step sign in is left exactly as it was: the new password alone still does not get anyone in
  redirect("/login?reset=1");
}
