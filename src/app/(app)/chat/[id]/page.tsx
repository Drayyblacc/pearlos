import { notFound } from "next/navigation";
import { asc, eq, ne, and, gt } from "drizzle-orm";
import { Users, Crown, Lock, Share2 } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { chatShared } from "@/lib/chatdata";
import { canShareChat, canUseChat } from "@/lib/chataccess";
import { ChatSidebar } from "@/components/ChatSidebar";
import { ChatView } from "@/components/ChatView";
import { logActivity } from "@/lib/log";
import { setChatSharing } from "@/actions/chat";

export default async function ChatPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ talk?: string }> }) {
  const user = await requireUser("ai");
  const { id } = await params;
  const { talk } = await searchParams;
  const [conv] = await db.select({ c: t.conversations, owner: t.users.name, ownerRole: t.users.role }).from(t.conversations)
    .innerJoin(t.users, eq(t.users.id, t.conversations.userId)).where(eq(t.conversations.id, id));
  // personal chats: only the person who started them; business chats: them, the owner, and anyone it is shared with
  if (!conv || !canUseChat(user, conv.c)) notFound();
  const mine = conv.c.userId === user.id;
  if (!mine) {
    // log a look at someone else's chat once per half hour, not on every refresh
    const [recent] = await db.select({ id: t.activityLog.id }).from(t.activityLog)
      .where(and(eq(t.activityLog.userId, user.id), eq(t.activityLog.action, "view"), eq(t.activityLog.entityId, id), gt(t.activityLog.createdAt, new Date(Date.now() - 30 * 60_000)))).limit(1);
    if (!recent) await logActivity({ userId: user.id, action: "view", entity: "chat", entityId: id, summary: `${user.name} opened ${conv.owner}'s chat "${conv.c.title}"` });
  }

  const rows = await db.select({ m: t.messages, authorName: t.users.name, authorRole: t.users.role }).from(t.messages)
    .leftJoin(t.users, eq(t.users.id, t.messages.authorId)).where(eq(t.messages.conversationId, id)).orderBy(asc(t.messages.createdAt));
  const msgs = rows.map(({ m, authorName, authorRole }) => ({ ...m, authorName, authorRole }));
  const { s, convs, shared, team, providers } = await chatShared(user);
  const forced = conv.c.scope === "PERSONAL" && s.ai.personalLocalOnly;
  const canShare = canShareChat(user, conv.c);
  const colleagues = canShare
    ? await db.select({ id: t.users.id, name: t.users.name }).from(t.users).where(and(ne(t.users.id, conv.c.userId), ne(t.users.role, "OWNER"), eq(t.users.active, true)))
    : [];
  const sharedNames = colleagues.length
    ? colleagues.filter((c) => conv.c.sharedWith.includes(c.id)).map((c) => c.name)
    : (await db.select({ id: t.users.id, name: t.users.name }).from(t.users)).filter((u) => conv.c.sharedWith.includes(u.id)).map((u) => u.name);
  const multi = conv.c.scope === "BUSINESS" && (!mine || conv.c.sharedWith.length > 0 || msgs.some((m) => m.role === "user" && m.authorId && m.authorId !== conv.c.userId));

  return (
    <div className="chat-layout">
      <ChatSidebar convs={convs} shared={shared} activeId={id} owner={user.role === "OWNER"} team={team} />
      <div style={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
        <div className="share-bar">
          {conv.c.scope === "PERSONAL"
            ? <span className="faint"><Lock size={12} /> Personal chat. Only you can see it and it cannot be shared.</span>
            : <>
                <span>{conv.ownerRole === "OWNER" ? <Crown size={13} style={{ color: "#ffbe55" }} /> : <Users size={13} />} Started by <b>{mine ? "you" : conv.owner}</b></span>
                <span className="faint">{sharedNames.length ? `Shared with ${sharedNames.join(", ")}` : "Not shared with anyone"}{user.role !== "OWNER" ? ". The owner can see every business chat." : ""}</span>
                {!mine && user.role === "OWNER" && <span className="pill" style={{ color: "#ffbe55" }}>You can carry this chat on; your messages show as the owner&apos;s</span>}
                {canShare && colleagues.length > 0 && (
                  <details>
                    <summary className="btn sm"><Share2 /> Share</summary>
                    <form action={setChatSharing} className="share-pop">
                      <input type="hidden" name="id" value={id} />
                      <div className="stat-label" style={{ marginBottom: 6 }}>Who can see and write in this chat</div>
                      {colleagues.map((c) => (
                        <label key={c.id}><input type="checkbox" name="member" value={c.id} defaultChecked={conv.c.sharedWith.includes(c.id)} /> {c.name}</label>
                      ))}
                      <p className="faint" style={{ fontSize: 12, margin: "6px 0 10px" }}>You can change this any time. Untick someone to take their access away.</p>
                      <button className="btn primary sm">Save access</button>
                    </form>
                  </details>
                )}
              </>}
        </div>
        <ChatView key={id} conversationId={id} initial={msgs} scope={conv.c.scope} providers={providers}
          defaultProvider={s.ai.defaultProvider} forcedLocal={forced} userName={user.name}
          me={{ id: user.id, name: user.name, role: user.role }} multi={multi} autoTalk={talk === "1"} />
      </div>
    </div>
  );
}
