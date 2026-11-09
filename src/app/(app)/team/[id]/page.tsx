import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, gt } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { canManageUser } from "@/lib/permissions";
import { PageHead, Status } from "@/components/ui";
import { ResetPasswordForm, MODS } from "@/components/TeamForms";
import { updateMember, setActive, signOutEverywhere, deleteMember } from "@/actions/team";
import { ago, dateTime } from "@/lib/format";

export default async function Member({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireUser("team");
  const { id } = await params;
  const [u] = await db.select().from(t.users).where(eq(t.users.id, id));
  if (!u || !canManageUser(actor, u) || u.id === actor.id) notFound();
  const sessions = await db.select().from(t.sessions).where(and(eq(t.sessions.userId, id), eq(t.sessions.revoked, false), gt(t.sessions.expiresAt, new Date()))).orderBy(desc(t.sessions.createdAt));
  const log = actor.role === "OWNER" ? await db.select().from(t.activityLog).where(eq(t.activityLog.userId, id)).orderBy(desc(t.activityLog.createdAt)).limit(40) : [];
  return (
    <>
      <PageHead eyebrow="Team member" title={u.name} sub={u.email}>
        <Status value={u.role} />
        {actor.role === "OWNER" && <Link className="btn" href={`/activity?user=${u.id}`}>Full activity</Link>}
        {actor.role === "OWNER" && <Link className="btn" href={`/chat?member=${u.id}`}>Their chats</Link>}
      </PageHead>
      <div className="grid g2">
        <div className="card">
          <div className="card-head"><span className="h2">Access</span></div>
          <form action={updateMember} className="stack">
            <input type="hidden" name="id" value={u.id} />
            <div className="form-grid">
              <div className="field"><label>Name</label><input className="input" name="name" defaultValue={u.name} /></div>
              <div className="field"><label>Role</label>
                <select className="select" name="role" defaultValue={u.role} disabled={actor.role !== "OWNER"}>
                  <option value="MEMBER">Member</option><option value="ADMIN">Admin</option>
                </select></div>
            </div>
            <div className="field"><label>Areas (members only; admins see everything except activity and settings)</label>
              <div className="row wrap">{MODS.map(([k, l]) => <label key={k} className="check"><input type="checkbox" name={`mod_${k}`} defaultChecked={u.modules.includes(k)} /> {l}</label>)}</div></div>
            <div className="field"><label>AI providers allowed (none ticked means all enabled ones)</label>
              <div className="row wrap">{[["ollama", "Local"], ["anthropic", "Claude API"], ["openrouter", "OpenRouter"]].map(([k, l]) => <label key={k} className="check"><input type="checkbox" name={`prov_${k}`} defaultChecked={u.aiProviders.includes(k)} /> {l}</label>)}</div></div>
            <div className="field"><label>Monthly AI budget in USD (empty means no cap)</label><input className="input" name="cap" type="number" step="0.5" defaultValue={u.monthlyAiCap ?? ""} style={{ maxWidth: 200 }} /></div>
            <div><button className="btn primary">Save access</button></div>
          </form>
        </div>
        <div className="stack">
          <div className="card">
            <div className="card-head"><span className="h2">Security</span><span className="faint">last seen {ago(u.lastSeenAt)}</span></div>
            <div className="row wrap" style={{ marginBottom: 12 }}>
              <form action={setActive}><input type="hidden" name="id" value={u.id} /><button name="active" value={u.active ? "0" : "1"} className={`btn ${u.active ? "danger" : ""}`}>{u.active ? "Suspend account" : "Reactivate"}</button></form>
              <form action={signOutEverywhere}><input type="hidden" name="id" value={u.id} /><button className="btn">Sign out all devices</button></form>
              {actor.role === "OWNER" && <form action={deleteMember}><input type="hidden" name="id" value={u.id} /><button className="btn danger">Delete account</button></form>}
            </div>
            <ResetPasswordForm id={u.id} />
            <div className="divider" />
            <div className="eyebrow" style={{ marginBottom: 8 }}>Active sessions</div>
            {sessions.length === 0 ? <div className="faint">None</div> : sessions.map((s) => (
              <div key={s.id} className="row between" style={{ padding: "5px 0" }}><span className="muted" style={{ fontSize: 12 }}>{s.userAgent?.slice(0, 60)}</span><span className="faint mono" style={{ fontSize: 12 }}>{s.ip} · {dateTime(s.createdAt)}</span></div>
            ))}
          </div>
          {log.length > 0 && (
            <div className="card">
              <div className="card-head"><span className="h2">Recent activity</span></div>
              {log.map((l) => <div key={l.id} className="row between" style={{ padding: "6px 0", borderBottom: "1px solid var(--line)" }}><span>{l.actorType === "AI" && <span className="pill violet" style={{ marginRight: 6 }}>AI</span>}{l.summary}</span><span className="faint" style={{ fontSize: 12 }}>{ago(l.createdAt)}</span></div>)}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
