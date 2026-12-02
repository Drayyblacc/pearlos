import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { getSettings } from "./settings";
import { trackedHtml } from "./mailtrackhtml";

export { trackedHtml };

/** The public address the opened marker is loaded from, or null when opens are not being recorded. */
export async function trackBase() {
  const b = (await getSettings()).mail?.trackBase?.trim().replace(/\/+$/, "");
  return b && /^https:\/\//.test(b) ? b : null;
}

/** Begins a record for one outgoing email. Null when no public address is set, in which case the email goes out as normal. */
export async function startTracking(accountId: string, userId: string, to: string, subject: string) {
  const base = await trackBase();
  if (!base) return null;
  const token = randomBytes(16).toString("base64url");
  const [row] = await db.insert(t.mailTracking).values({ token, accountId, userId, toAddr: to.slice(0, 300), subject: subject.slice(0, 300) }).returning({ id: t.mailTracking.id });
  return {
    pixel: `${base}/o/${token}.gif`,
    sent: (messageId: string) => db.update(t.mailTracking).set({ messageId, sentAt: new Date() }).where(eq(t.mailTracking.id, row.id)),
  };
}

// Mail systems that scan a message as it arrives load its images within moments of sending, and one
// reader opening a message often fetches the image more than once. Neither is the person reading it.
const TOO_SOON_MS = 10_000, SAME_OPEN_MS = 30_000;

/** Counts one open. Says nothing back about whether the token exists, so the address cannot be used to probe. */
export async function recordOpen(token: string) {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) return;
  await db.update(t.mailTracking).set({
    opens: sql`${t.mailTracking.opens} + 1`, lastOpenAt: sql`now()`, firstOpenAt: sql`coalesce(${t.mailTracking.firstOpenAt}, now())`,
  }).where(and(
    eq(t.mailTracking.token, token),
    sql`now() - ${t.mailTracking.sentAt} > make_interval(secs => ${TOO_SOON_MS / 1000})`,
    sql`(${t.mailTracking.lastOpenAt} is null or now() - ${t.mailTracking.lastOpenAt} > make_interval(secs => ${SAME_OPEN_MS / 1000}))`,
  ));
}

export type Opened = { opens: number; firstOpenAt: Date | null; lastOpenAt: Date | null };

/** Open records for the listed messages of one mailbox, by Message-ID. Messages that were not tracked are simply absent. */
export async function opensFor(accountId: string, messageIds: (string | null)[]): Promise<Map<string, Opened>> {
  const ids = [...new Set(messageIds.filter((m): m is string => !!m))];
  if (!ids.length) return new Map();
  const rows = await db.select().from(t.mailTracking).where(and(eq(t.mailTracking.accountId, accountId), inArray(t.mailTracking.messageId, ids)));
  return new Map(rows.map((r) => [r.messageId!, { opens: r.opens, firstOpenAt: r.firstOpenAt, lastOpenAt: r.lastOpenAt }]));
}
