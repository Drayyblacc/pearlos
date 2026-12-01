import Link from "next/link";
import { and, desc, eq, asc, type SQL } from "drizzle-orm";
import { Download } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { PageHead } from "@/components/ui";
import { dateTime } from "@/lib/format";

export default async function Activity({ searchParams }: { searchParams: Promise<{ user?: string; entity?: string; actor?: string; page?: string }> }) {
  await requireUser("activity");
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const conds: SQL[] = [];
  if (sp.user) conds.push(eq(t.activityLog.userId, sp.user));
  if (sp.entity) conds.push(eq(t.activityLog.entity, sp.entity));
  if (sp.actor) conds.push(eq(t.activityLog.actorType, sp.actor as "USER" | "AI" | "SYSTEM"));
  const rows = await db.select({ l: t.activityLog, name: t.users.name }).from(t.activityLog).leftJoin(t.users, eq(t.users.id, t.activityLog.userId))
    .where(conds.length ? and(...conds) : undefined).orderBy(desc(t.activityLog.createdAt)).limit(100).offset((page - 1) * 100);
  const people = await db.select({ id: t.users.id, name: t.users.name }).from(t.users).orderBy(asc(t.users.name));
  const qs = (extra: Record<string, string>) => "?" + new URLSearchParams({ ...(sp as Record<string, string>), ...extra }).toString();
  return (
    <>
      <PageHead eyebrow="Owner only" title="Activity log" sub="Every sign in, change and AI action across the business. Entries cannot be edited or deleted from the app.">
        <a className="btn" href={`/api/activity/export${qs({})}`}><Download /> Export CSV</a>
      </PageHead>
      <form className="row wrap" style={{ marginBottom: 16 }}>
        <select className="select" name="user" defaultValue={sp.user ?? ""} style={{ width: 200 }}><option value="">Everyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select className="select" name="actor" defaultValue={sp.actor ?? ""} style={{ width: 160 }}><option value="">People and AI</option><option value="USER">People</option><option value="AI">AI</option><option value="SYSTEM">System</option></select>
        <select className="select" name="entity" defaultValue={sp.entity ?? ""} style={{ width: 180 }}>
          <option value="">Everything</option>{["auth", "client", "project", "task", "invoice", "quote", "payment", "expense", "chat", "memory", "user", "settings", "email", "calendar", "privacy"].map((e) => <option key={e}>{e}</option>)}
        </select>
        <button className="btn">Filter</button>
      </form>
      <div className="card flat" style={{ padding: 6 }}>
        <table className="table">
          <thead><tr><th>When</th><th>Who</th><th>What</th><th>Area</th><th>IP</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={5} className="empty">No entries.</td></tr>}
            {rows.map(({ l, name }) => (
              <tr key={l.id}>
                <td className="muted mono" style={{ fontSize: 12, whiteSpace: "nowrap" }}>{dateTime(l.createdAt)}</td>
                <td>{l.actorType === "AI" && <span className="pill violet" style={{ marginRight: 6 }}>AI</span>}{l.actorType === "SYSTEM" && <span className="pill" style={{ marginRight: 6 }}>system</span>}{name ?? ""}</td>
                <td>{l.summary}{l.meta ? <details><summary className="faint" style={{ cursor: "pointer", fontSize: 12 }}>details</summary><pre className="mono" style={{ fontSize: 11, whiteSpace: "pre-wrap", color: "var(--muted)" }}>{JSON.stringify(l.meta, null, 2)}</pre></details> : null}</td>
                <td><span className="pill">{l.entity}</span></td>
                <td className="faint mono" style={{ fontSize: 12 }}>{l.ip}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        {page > 1 && <Link className="btn sm" href={qs({ page: String(page - 1) })}>Newer</Link>}
        {rows.length === 100 && <Link className="btn sm" href={qs({ page: String(page + 1) })}>Older</Link>}
      </div>
    </>
  );
}
