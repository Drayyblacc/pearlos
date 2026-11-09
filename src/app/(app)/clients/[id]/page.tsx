import Link from "next/link";
import { notFound } from "next/navigation";
import { desc, eq, sql } from "drizzle-orm";
import { Trash2, Plus } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { canOpen } from "@/lib/permissions";
import { getSettings } from "@/lib/settings";
import { ClientForm } from "@/components/ClientForm";
import { PageHead, Status } from "@/components/ui";
import { deleteClient } from "@/actions/crm";
import { date, money } from "@/lib/format";

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("clients");
  const { id } = await params;
  const [c] = await db.select().from(t.clients).where(eq(t.clients.id, id));
  if (!c) notFound();
  const s = await getSettings();
  const projects = canOpen(user, "projects") ? await db.select().from(t.projects).where(eq(t.projects.clientId, id)).orderBy(desc(t.projects.updatedAt)) : [];
  const invoices = canOpen(user, "finance") ? await db.select({
    i: t.invoices,
    total: sql<number>`coalesce((select sum(quantity*unit_price) from invoice_items where invoice_id = "invoices"."id"),0)::float`,
  }).from(t.invoices).where(eq(t.invoices.clientId, id)).orderBy(desc(t.invoices.issueDate)) : [];
  return (
    <>
      <PageHead eyebrow="Client" title={c.name} sub={c.company ?? undefined}>
        <Status value={c.status} />
        {user.role !== "MEMBER" && (
          <form action={deleteClient}><input type="hidden" name="id" value={c.id} /><button className="btn danger sm"><Trash2 /> Delete</button></form>
        )}
      </PageHead>
      <div className="grid g2">
        <div className="card"><div className="card-head"><span className="h2">Details</span></div><ClientForm c={c} /></div>
        <div className="stack">
          {canOpen(user, "projects") && (
            <div className="card">
              <div className="card-head"><span className="h2">Projects</span><Link className="btn sm" href={`/projects/new?clientId=${c.id}`}><Plus /> Project</Link></div>
              {projects.length === 0 ? <div className="empty">No projects.</div> : projects.map((p) => (
                <Link key={p.id} href={`/projects/${p.id}`} className="row between" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                  <span>{p.name}</span><Status value={p.status} />
                </Link>
              ))}
            </div>
          )}
          {canOpen(user, "finance") && (
            <div className="card">
              <div className="card-head"><span className="h2">Invoices and quotes</span><Link className="btn sm" href={`/finance/invoices/new?clientId=${c.id}`}><Plus /> Invoice</Link></div>
              {invoices.length === 0 ? <div className="empty">None yet.</div> : invoices.map(({ i, total }) => (
                <Link key={i.id} href={`/finance/invoices/${i.id}`} className="row between" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                  <span className="mono">{i.number}</span><span className="muted">{date(i.issueDate)}</span><span>{money(total, i.currency || s.currency)}</span><Status value={i.status} />
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
