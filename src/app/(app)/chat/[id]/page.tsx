import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { chatShared } from "@/lib/chatdata";
import { ChatSidebar } from "@/components/ChatSidebar";
import { ChatView } from "@/components/ChatView";
import { logActivity } from "@/lib/log";

export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("ai");
  const { id } = await params;
  const [conv] = await db.select({ c: t.conversations, owner: t.users.name }).from(t.conversations)
    .innerJoin(t.users, eq(t.users.id, t.conversations.userId)).where(eq(t.conversations.id, id));
  if (!conv) notFound();
  const mine = conv.c.userId === user.id;
  // owner may read team members' business chats; nobody can read someone else's personal chat
  if (!mine && !(user.role === "OWNER" && conv.c.scope === "BUSINESS")) notFound();
  if (!mine) await logActivity({ userId: user.id, action: "view", entity: "chat", entityId: id, summary: `${user.name} reviewed ${conv.owner}'s chat "${conv.c.title}"` });

  const msgs = await db.select().from(t.messages).where(eq(t.messages.conversationId, id)).orderBy(asc(t.messages.createdAt));
  const { s, convs, team, providers } = await chatShared(user);
  const forced = conv.c.scope === "PERSONAL" && s.ai.personalLocalOnly;
  return (
    <div className="chat-layout">
      <ChatSidebar convs={convs} activeId={id} owner={user.role === "OWNER"} team={team} />
      <div style={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
        {!mine && <div className="flash">Viewing {conv.owner}&apos;s chat. Read only.</div>}
        <ChatView key={id} conversationId={id} initial={msgs} scope={conv.c.scope} providers={providers}
          defaultProvider={providers.some((p) => p.id === s.ai.defaultProvider) ? s.ai.defaultProvider : providers[0]?.id ?? "ollama"}
          forcedLocal={forced} readOnly={!mine} userName={user.name} />
      </div>
    </div>
  );
}
