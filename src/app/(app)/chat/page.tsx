import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { MessageSquare } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { chatShared, memberChats } from "@/lib/chatdata";
import { ChatSidebar } from "@/components/ChatSidebar";
import { ago } from "@/lib/format";
import { newConversation } from "@/actions/chat";
import { Act } from "@/components/Act";

export default async function ChatHome({ searchParams }: { searchParams: Promise<{ member?: string; talk?: string }> }) {
  const user = await requireUser("ai");
  const { member, talk } = await searchParams;
  if (talk === "1") {
    // the Talk button: carry on in the most recent own business chat, or start one, with the microphone open
    const [latest] = await db.select({ id: t.conversations.id }).from(t.conversations)
      .where(and(eq(t.conversations.userId, user.id), eq(t.conversations.scope, "BUSINESS"))).orderBy(desc(t.conversations.updatedAt)).limit(1);
    const id = latest?.id ?? (await db.insert(t.conversations).values({ userId: user.id, scope: "BUSINESS" }).returning())[0].id;
    redirect(`/chat/${id}?talk=1`);
  }
  const { convs, shared, team } = await chatShared(user);
  const viewing = member && user.role === "OWNER" ? (await db.select().from(t.users).where(eq(t.users.id, member)))[0] : null;
  const theirs = viewing ? await memberChats(viewing.id) : [];
  return (
    <div className="chat-layout">
      <ChatSidebar convs={convs} shared={shared} owner={user.role === "OWNER"} team={team} />
      <div className="card" style={{ display: "grid", placeItems: "center" }}>
        {viewing ? (
          <div style={{ width: "100%", maxWidth: 640 }}>
            <div className="eyebrow">Team chats</div>
            <h2 className="h1">{viewing.name}</h2>
            <p className="sub" style={{ marginBottom: 16 }}>Every business chat this person has had with the assistant. Open one to read it or carry it on; your messages show as the owner&apos;s.</p>
            {theirs.length === 0 && <div className="empty">No chats yet.</div>}
            {theirs.map((c) => <Link key={c.id} href={`/chat/${c.id}`} className="row between chat-link"><span>{c.title}</span><span className="faint">{ago(c.updatedAt)}</span></Link>)}
          </div>
        ) : (
          <div style={{ textAlign: "center" }}>
            <div className="orb" style={{ width: 120, height: 120, margin: "0 auto 20px" }} />
            <h2 className="h1">Ask anything.</h2>
            <p className="sub" style={{ marginBottom: 18 }}>Start a chat. Speak or type.</p>
            <Act action={newConversation} fields={{ scope: "BUSINESS" }} className="btn primary"><MessageSquare /> New chat</Act>
          </div>
        )}
      </div>
    </div>
  );
}
