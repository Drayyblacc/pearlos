import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { canManageUser } from "@/lib/permissions";
import { PageHead, Status } from "@/components/ui";
import { ResetPasswordForm } from "@/components/TeamForms";
import { MODULES } from "@/lib/permissions";
const MODS = Object.entries(MODULES) as [string, string][];
import { updateMember, setActive, signOutEverywhere, deleteMember } from "@/actions/team";
import { resetTwoStep } from "@/actions/twostep";
import { ago, dateTime } from "@/lib/format";
import { Act } from "@/components/Act";
import { spendSummary } from "@/lib/usage";

export default async function Member({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireUser("team");
  const { id } = await params;
  const [u] = await db.select().from(t.users).where(eq(t.users.id, id));
  if (!u || !canManageUser(actor, u) || u.id === actor.id) notFound();
  const sessions = await db.select().from(t.sessions).where(and(eq(t.sessions.userId, id), eq(t.sessions.revoked, false), gt(t.sessions.expiresAt, new Date()))).orderBy(desc(t.sessions.createdAt));
  const [counts] = (await db.execute(sql`select count(*) filter (where m.provider <> 'ollama' and m.model not like '%:free')::int as paid, count(*) filter (where m.provider = 'ollama' or m.model like '%:free')::int as free
    from messages m join conversations c on c.id = m.conversation_id
    where m.role = 'assistant' and coalesce(m.author_id, c.user_id) = ${id} and m.created_at >= date_trunc('month', now())`)) as unknown as { paid: number; free: number }[];
  const paidReplies = counts?.paid ?? 0, freeReplies = counts?.free ?? 0;
  const usage = await spendSummary(id);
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
              <div className="row wrap">{[["ollama", "Local"], ["anthropic", "Claude API"], ["openrouter", "OpenRouter"], ["gemini", "Gemini API"]].map(([k, l]) => <label key={k} className="check"><input type="checkbox" name={`prov_${k}`} defaultChecked={u.aiProviders.includes(k)} /> {l}</label>)}</div></div>
            <div className="field"><label>Paid AI (Claude, Gemini and paid OpenRouter models). Free models are always allowed.</label>
              <div className="stack" style={{ gap: 8 }}>
                <label className="check"><input type="radio" name="ai_mode" value="free" defaultChecked={u.monthlyAiCap === 0} /> Free models only (local and OpenRouter free)</label>
                <label className="check"><input type="radio" name="ai_mode" value="capped" defaultChecked={u.monthlyAiCap !== 0 && (u.dailyAiCap != null || u.weeklyAiCap != null || u.monthlyAiCap != null)} /> Paid with limits, then free models until the limit resets</label>
                <div className="row wrap" style={{ gap: 10, paddingLeft: 26 }}>
                  {([["cap_day", "Per day", u.dailyAiCap, usage.day], ["cap_week", "Per week", u.weeklyAiCap, usage.week], ["cap_month", "Per month", u.monthlyAiCap && u.monthlyAiCap > 0 ? u.monthlyAiCap : null, usage.month]] as const).map(([k, l, v, spent]) => (
                    <label key={k} className="stack" style={{ gap: 3 }}>
                      <span className="faint" style={{ fontSize: 12 }}>{l} (USD)</span>
                      <input className="input" name={k} type="number" min="0" step="0.5" placeholder="no limit" defaultValue={v ?? ""} style={{ width: 110, padding: "6px 8px" }} />
                      <span className="faint" style={{ fontSize: 11 }}>used ${spent.toFixed(2)}</span>
                    </label>
                  ))}
                </div>
                <label className="check"><input type="radio" name="ai_mode" value="unlimited" defaultChecked={u.monthlyAiCap == null && u.dailyAiCap == null && u.weeklyAiCap == null} /> Paid with no limit</label>
              </div>
              <span className="faint" style={{ fontSize: 12, marginTop: 4 }}>This month: {paidReplies} paid and {freeReplies} free replies. Days reset at midnight, weeks on Monday, months on the 1st.</span>
            </div>
            <div><button className="btn primary">Save access</button></div>
          </form>
        </div>
        <div className="stack">
          <div className="card">
            <div className="card-head"><span className="h2">Security</span><span className="faint">last seen {ago(u.lastSeenAt)}</span></div>
            <div className="row wrap" style={{ marginBottom: 12 }}>
              <Act action={setActive} fields={{ id: u.id, active: u.active ? "0" : "1" }} className={`btn ${u.active ? "danger" : ""}`}>{u.active ? "Suspend account" : "Reactivate"}</Act>
              <form action={signOutEverywhere}><input type="hidden" name="id" value={u.id} /><button className="btn">Sign out all devices</button></form>
              {u.totpEnabled && actor.role === "OWNER" && u.id !== actor.id && <form action={resetTwoStep}><input type="hidden" name="id" value={u.id} /><button className="btn" title="For a colleague who lost their phone. They can then sign in with their password and set it up again.">Clear two step sign in</button></form>}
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
