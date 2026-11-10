import { NextResponse } from "next/server";
import { and, asc, eq, gt } from "drizzle-orm";
import { db, t } from "@/db";
import { currentUser } from "@/lib/auth";
import { canOpen } from "@/lib/permissions";
import { canUseChat } from "@/lib/chataccess";

/** New messages in a chat since a point in time, so people in a shared chat see each other without reloading. */
export async function GET(req: Request) {
  const user = await currentUser();
  if (!user || !canOpen(user, "ai")) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const url = new URL(req.url);
  const id = url.searchParams.get("c") ?? "";
  const after = new Date(url.searchParams.get("after") ?? 0);
  const [conv] = await db.select().from(t.conversations).where(eq(t.conversations.id, id));
  if (!conv || !canUseChat(user, conv)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const rows = await db.select({ m: t.messages, authorName: t.users.name, authorRole: t.users.role }).from(t.messages)
    .leftJoin(t.users, eq(t.users.id, t.messages.authorId))
    .where(and(eq(t.messages.conversationId, id), gt(t.messages.createdAt, isNaN(after.getTime()) ? new Date(0) : after)))
    .orderBy(asc(t.messages.createdAt)).limit(100);
  return NextResponse.json({ messages: rows.map(({ m, authorName, authorRole }) => ({ ...m, authorName, authorRole })) }, { headers: { "cache-control": "no-store" } });
}
