import Link from "next/link";
import { Plus, Lock, Trash2, Users } from "lucide-react";
import { newConversation, deleteConversation } from "@/actions/chat";
import { Act } from "@/components/Act";

type C = { id: string; title: string; scope: string; sharedWith?: string[] };
export function ChatSidebar({ convs, shared = [], activeId, owner, team }: {
  convs: C[]; shared?: (C & { by: string })[]; activeId?: string; owner: boolean; team?: { id: string; name: string }[];
}) {
  return (
    <div className="card chat-list" style={{ padding: 12 }}>
      <div className="stack" style={{ gap: 6, marginBottom: 12 }}>
        <Act action={newConversation} fields={{ scope: "BUSINESS" }} className="btn primary sm"><Plus /> New business chat</Act>
        {owner && <Act action={newConversation} fields={{ scope: "PERSONAL" }} className="btn sm"><Lock /> New personal chat</Act>}
      </div>
      <div className="eyebrow" style={{ padding: "6px 4px" }}>Your chats</div>
      {convs.length === 0 && <div className="faint" style={{ padding: 8 }}>No chats yet.</div>}
      {convs.map((c) => (
        <div key={c.id} className="row" style={{ gap: 4 }}>
          <Link href={`/chat/${c.id}`} className={`chat-link ${c.id === activeId ? "active" : ""}`} style={{ flex: 1 }} title={c.scope === "PERSONAL" ? "Personal, only you" : c.sharedWith?.length ? "Shared with colleagues" : "Business"}>
            {c.scope === "PERSONAL" && <Lock size={11} style={{ marginRight: 6 }} />}
            {c.scope === "BUSINESS" && !!c.sharedWith?.length && <Users size={11} style={{ marginRight: 6, color: "var(--cyan, #48d6e8)" }} />}
            {c.title}
          </Link>
          {c.id === activeId && owner && <form action={deleteConversation}><input type="hidden" name="id" value={c.id} /><button className="icon-btn" title="Delete chat"><Trash2 /></button></form>}
        </div>
      ))}
      {shared.length > 0 && (
        <>
          <div className="eyebrow" style={{ padding: "16px 4px 6px" }}>Shared with you</div>
          {shared.map((c) => (
            <Link key={c.id} href={`/chat/${c.id}`} className={`chat-link ${c.id === activeId ? "active" : ""}`} title={`Started by ${c.by}`}>
              <Users size={11} style={{ marginRight: 6, color: "var(--cyan, #48d6e8)" }} />{c.title}<span className="faint" style={{ marginLeft: 6, fontSize: 11 }}>{c.by}</span>
            </Link>
          ))}
        </>
      )}
      {team && team.length > 0 && (
        <>
          <div className="eyebrow" style={{ padding: "16px 4px 6px" }}>Team chats</div>
          {team.map((u) => <Link key={u.id} href={`/chat?member=${u.id}`} className="chat-link">{u.name}</Link>)}
        </>
      )}
    </div>
  );
}
