import { desc, eq, or, sql, and, ilike } from "drizzle-orm";
import { Trash2, Lock, Plus, Search } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { PageHead } from "@/components/ui";
import { MemoryGraph } from "@/components/MemoryGraph";
import { addMemory, deleteMemory } from "@/actions/memory";
import { ago } from "@/lib/format";

export default async function Memory({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requireUser("memory");
  const { q } = await searchParams;
  const owner = user.role === "OWNER";
  const [c] = (await db.execute(sql`select
    (select count(*) from clients)::int as clients, (select count(*) from projects)::int as projects,
    (select count(*) from tasks where personal = false or creator_id = ${user.id})::int as tasks, (select count(*) from invoices)::int as invoices,
    (select count(*) from memory_notes where scope = 'BUSINESS' or user_id = ${user.id})::int as notes,
    (select count(*) from conversations where user_id = ${user.id})::int as chats,
    (select count(*) from messages m join conversations c on c.id = m.conversation_id where c.user_id = ${user.id})::int as messages,
    (select count(*) from expenses where personal = false or user_id = ${user.id})::int as expenses`)) as unknown as Record<string, number>[];
  const sources = Object.entries(c).map(([label, count]) => ({ label, count }));
  const total = sources.reduce((a, s) => a + s.count, 0);
  const visible = or(eq(t.memoryNotes.scope, "BUSINESS"), eq(t.memoryNotes.userId, user.id));
  const notes = await db.select({ m: t.memoryNotes, author: t.users.name }).from(t.memoryNotes).leftJoin(t.users, eq(t.users.id, t.memoryNotes.userId))
    .where(q ? and(visible, ilike(t.memoryNotes.content, `%${q}%`)) : visible).orderBy(desc(t.memoryNotes.updatedAt)).limit(100);

  return (
    <>
      <PageHead eyebrow="Your knowledge, connected" title="Memory" sub="Everything the assistant can draw on. Business notes are shared with the team; personal notes are only yours." />
      <div className="memory-wrap" style={{ marginBottom: 16 }}>
        <div className="card"><div className="eyebrow" style={{ marginBottom: 6 }}>Visual cortex</div><MemoryGraph sources={sources} total={total} /></div>
        <div className="card">
          <div className="card-head"><span className="h2">Memory sources</span></div>
          {sources.map((s) => <div key={s.label} className="row between" style={{ padding: "7px 0", borderBottom: "1px solid var(--line)" }}><span style={{ textTransform: "capitalize" }}>{s.label}</span><span className="muted">{s.count}</span></div>)}
        </div>
      </div>
      <div className="card">
        <div className="card-head"><span className="h2">Memory notes</span>
          <form className="row"><input className="input" name="q" placeholder="Search memory" defaultValue={q} style={{ width: 220 }} /><button className="icon-btn"><Search /></button></form>
        </div>
        <form action={addMemory} className="row wrap" style={{ marginBottom: 16 }}>
          <input className="input" name="content" placeholder="A fact the assistant should always know" required style={{ flex: "3 1 300px" }} />
          <input className="input" name="tags" placeholder="tags, comma separated" style={{ flex: "1 1 160px" }} />
          {owner && <select className="select" name="scope" style={{ flex: "0 1 140px" }}><option value="BUSINESS">Business</option><option value="PERSONAL">Personal</option></select>}
          <button className="btn primary"><Plus /> Save</button>
        </form>
        {notes.length === 0 && <div className="empty">No notes yet.</div>}
        {notes.map(({ m, author }) => (
          <div key={m.id} className="row between" style={{ padding: "10px 0", borderBottom: "1px solid var(--line)", alignItems: "flex-start" }}>
            <div>
              <div>{m.scope === "PERSONAL" && <Lock size={12} style={{ marginRight: 6 }} />}{m.content}</div>
              <div className="row wrap" style={{ gap: 6, marginTop: 6 }}>
                {m.tags.map((tg) => <span key={tg} className="pill">{tg}</span>)}
                <span className="faint" style={{ fontSize: 12 }}>{author} · {m.source} · {ago(m.updatedAt)}</span>
              </div>
            </div>
            {(owner || m.userId === user.id) && <form action={deleteMemory}><input type="hidden" name="id" value={m.id} /><button className="icon-btn"><Trash2 /></button></form>}
          </div>
        ))}
      </div>
    </>
  );
}
