import Link from "next/link";
import { asc, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { PageHead, Status } from "@/components/ui";
import { InviteForm } from "@/components/TeamForms";
import { ago } from "@/lib/format";
import { doorConfigured } from "@/lib/door";
import { StaffImportForm } from "@/components/StaffImport";

export default async function Team() {
  const user = await requireUser("team");
  const people = await db.select({
    u: t.users,
    spend: sql<number>`(select coalesce(sum(m.cost_usd),0)::float from messages m join conversations c on c.id = m.conversation_id where m.role = 'assistant' and coalesce(m.author_id, c.user_id) = "users"."id" and m.created_at >= date_trunc('month', now()))`,
    actions: sql<number>`(select count(*)::int from activity_log a where a.user_id = "users"."id" and a.created_at > now() - interval '7 days')`,
  }).from(t.users).orderBy(asc(t.users.createdAt));
  const fromApp = user.role === "OWNER" && (await doorConfigured());
  return (
    <>
      <PageHead eyebrow="Control" title="Team" sub="Who can sign in, what they can open, and what they spend on AI." />
      <div className="card flat" style={{ padding: 6, marginBottom: 16 }}>
        <table className="table">
          <thead><tr><th>Name</th><th>Role</th><th>Access</th><th className="num">AI this month</th><th className="num">Actions 7d</th><th>Last seen</th><th>Status</th></tr></thead>
          <tbody>
            {people.map(({ u, spend, actions }) => (
              <tr key={u.id}>
                <td>{u.id === user.id ? <b>{u.name} (you)</b> : <Link href={`/team/${u.id}`} style={{ fontWeight: 550 }}>{u.name}</Link>}<div className="faint">{u.email}</div></td>
                <td><Status value={u.role} /></td>
                <td className="muted" style={{ maxWidth: 260 }}>{u.role === "MEMBER" ? u.modules.join(", ") || "nothing" : "everything"}</td>
                <td className="num">${spend.toFixed(2)}<div className="faint" style={{ fontSize: 11 }}>{u.role === "OWNER" ? "owner, no limit" : u.monthlyAiCap === 0 ? "free only" : [u.dailyAiCap != null && `$${u.dailyAiCap}/day`, u.weeklyAiCap != null && `$${u.weeklyAiCap}/week`, u.monthlyAiCap != null && `$${u.monthlyAiCap}/month`].filter(Boolean).join(" · ") || "no limit"}</div></td>
                <td className="num">{actions}</td>
                <td className="muted">{ago(u.lastSeenAt)}</td>
                <td>{u.active ? <span className="pill green"><span className="dot" />active</span> : <span className="pill red"><span className="dot" />suspended</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="card"><div className="card-head"><span className="h2">Add a team member</span></div><InviteForm isOwner={user.role === "OWNER"} /></div>
      {fromApp && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><span className="h2">Bring staff in from the client app</span></div>
          <p className="muted" style={{ marginTop: 0 }}>Reads who has a staff login in the client app and shows them before anything is made. Using the same email address in both is what lets a reply approved here appear in the app under the right person.</p>
          <StaffImportForm />
        </div>
      )}
    </>
  );
}
