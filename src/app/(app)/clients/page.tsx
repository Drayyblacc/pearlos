import Link from "next/link";
import { desc, eq, ilike, or, sql, and } from "drizzle-orm";
import { Plus, Search } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { PageHead, Status } from "@/components/ui";

export default async function Clients({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  await requireUser("clients");
  const { q, status } = await searchParams;
  const conds = [];
  if (q) conds.push(or(ilike(t.clients.name, `%${q}%`), ilike(t.clients.company, `%${q}%`), ilike(t.clients.email, `%${q}%`)));
  if (status) conds.push(eq(t.clients.status, status));
  const rows = await db.select({
    c: t.clients, owner: t.users.name,
    projects: sql<number>`(select count(*)::int from projects where client_id = "clients"."id")`,
  }).from(t.clients).leftJoin(t.users, eq(t.users.id, t.clients.ownerId))
    .where(conds.length ? and(...conds) : undefined).orderBy(desc(t.clients.updatedAt));
  const tabs = [["", "All"], ["lead", "Leads"], ["active", "Active"], ["past", "Past"]];
  return (
    <>
      <PageHead eyebrow="Relationships" title="Clients" sub={`${rows.length} shown`}>
        <form className="row"><input className="input" name="q" placeholder="Search clients" defaultValue={q} style={{ width: 220 }} /><button className="icon-btn"><Search /></button></form>
        <Link href="/clients/from-app" className="btn" title="Bring clients and care plans in from the client app">From the client app</Link>
        <Link href="/clients/new" className="btn primary"><Plus /> New client</Link>
      </PageHead>
      <div className="seg" style={{ marginBottom: 16 }}>
        {tabs.map(([v, l]) => <Link key={v} href={v ? `/clients?status=${v}` : "/clients"} className={(status ?? "") === v ? "on" : ""}>{l}</Link>)}
      </div>
      <div className="card flat" style={{ padding: 6 }}>
        <table className="table">
          <thead><tr><th>Name</th><th>Company</th><th>Contact</th><th>Status</th><th>Projects</th><th>Owner</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={6} className="empty">No clients yet.</td></tr>}
            {rows.map(({ c, owner, projects }) => (
              <tr key={c.id}>
                <td><Link href={`/clients/${c.id}`} style={{ fontWeight: 550 }}>{c.name}</Link></td>
                <td className="muted">{c.company}</td>
                <td className="muted">{c.email}<div className="faint">{c.phone}</div></td>
                <td><Status value={c.status} /></td>
                <td>{projects}</td>
                <td className="muted">{owner}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
