import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { currentUser } from "@/lib/auth";
import { canOpen } from "@/lib/permissions";
import { encrypt } from "@/lib/crypto";
import { gmailServers, googleExchange, sealToken } from "@/lib/google";
import { testMailAccount } from "@/lib/mail";
import { logActivity } from "@/lib/log";

/** Google sends the person back here. The Gmail address they approved becomes a mailbox like any other. */
export async function GET(req: Request) {
  const user = await currentUser();
  const app = process.env.APP_URL;
  if (!user) return NextResponse.redirect(`${app}/login`);
  const back = (why: string) => NextResponse.redirect(`${app}/inbox/accounts?google=${why}`);
  const sp = new URL(req.url).searchParams;
  const jar = await cookies();
  const state = jar.get("g_state")?.value;
  jar.delete("g_state");
  if (sp.get("error")) return back("declined");
  if (!sp.get("code") || !state || sp.get("state") !== state) return back("state");
  let g: Awaited<ReturnType<typeof googleExchange>>;
  try { g = await googleExchange(sp.get("code")!); } catch { return back("exchange"); }
  // without the long lived token the mailbox would stop working within the hour
  if (!g.refreshToken) return back("notoken");

  // kept for the Calendar page, which uses the same Google sign in
  const cal = { userId: user.id, email: g.email, accessToken: sealToken(g.accessToken), refreshToken: sealToken(g.refreshToken), expiresAt: g.expiresAt };
  await db.insert(t.googleAccounts).values(cal).onConflictDoUpdate({ target: t.googleAccounts.userId, set: cal });
  if (!canOpen(user, "inbox")) return NextResponse.redirect(`${app}/calendar`);

  const box = { ...gmailServers(), email: g.email, username: g.email, auth: "google", passwordEnc: encrypt(g.refreshToken) };
  try { await testMailAccount(box); } catch (e) {
    await logActivity({ userId: user.id, action: "update", entity: "email", summary: `${user.name} signed in with Google as ${g.email} but the mailbox would not open: ${(e as Error).message.slice(0, 200)}` });
    return back("mailbox");
  }
  const [mine] = await db.select().from(t.mailAccounts).where(and(eq(t.mailAccounts.userId, user.id), eq(t.mailAccounts.email, g.email)));
  let id = mine?.id;
  if (mine) await db.update(t.mailAccounts).set({ ...box, lastError: null }).where(eq(t.mailAccounts.id, mine.id));
  else [{ id }] = await db.insert(t.mailAccounts).values({ ...box, userId: user.id, label: user.name, scope: "PERSONAL" }).returning({ id: t.mailAccounts.id });
  await logActivity({ userId: user.id, action: mine ? "update" : "create", entity: "email", entityId: id, summary: `${user.name} ${mine ? "signed in again to" : "connected"} a Gmail mailbox with Google` });
  return NextResponse.redirect(`${app}/inbox?src=${id}&google=1`);
}
