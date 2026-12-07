import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { db, t } from "@/db";
import { alertSender } from "./notify";
import { sendMail } from "./mail";
import { APP_NAME } from "./brand";

const WELCOME_DAYS = 7;

/** Whether a link to choose a password can be emailed at all: it needs this server's address and a mailbox to send from. */
export async function welcomeReady() {
  return !!process.env.APP_URL && !!(await alertSender());
}

/**
 * Emails a new person a link to choose their own password, so nobody else ever knows it. The link is the same
 * kind a forgotten password uses (kept only as a fingerprint, works once), but lasts a week, not half an hour.
 * Throws when it cannot be sent, so the caller can say who was missed.
 */
export async function sendWelcomeLink(user: { id: string; name: string; email: string }, addedBy: string) {
  const sender = await alertSender();
  if (!sender || !process.env.APP_URL) throw new Error("No mailbox or address is set up to send links from");
  const token = randomBytes(32).toString("base64url");
  await db.update(t.passwordResets).set({ usedAt: new Date() }).where(and(eq(t.passwordResets.userId, user.id), isNull(t.passwordResets.usedAt)));
  await db.insert(t.passwordResets).values({ userId: user.id, tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt: new Date(Date.now() + WELCOME_DAYS * 86_400_000) });
  // the address comes from this server's own setting, never from a request
  const link = `${process.env.APP_URL}/reset?token=${token}`;
  const text = `Hello ${user.name},\n\n${addedBy} has given you an account on ${APP_NAME}. You sign in with this email address. Open this link to choose your password:\n\n${link}\n\nThe link works once and stops working after ${WELCOME_DAYS} days. If it has run out, use "Forgot your password?" on the sign in page to get a new one.\n\nIf the page does not load at all, your device is not yet allowed to reach ${APP_NAME}. Ask ${addedBy} to set that up.`;
  await sendMail(sender, { to: user.email, subject: `[${APP_NAME}] Your account: choose a password`, text }, { keepCopy: false, signature: null, fromName: APP_NAME });
}
