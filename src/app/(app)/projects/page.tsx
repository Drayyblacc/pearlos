import Link from "next/link";
import { desc, eq, sql } from "drizzle-orm";
import { Plus } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { PageHead, Status } from "@/components/ui";
import { date, money } from "@/lib/format";

export default async function Projects() {
  await requireUser("projects");
  const s = await getSettings();
  const rows = await db.select({
    p: t.projects, client: t.clients.name,
    open: sql<number>`(select count(*)::int from tasks where project_id = "projects"."id" and status <> 'done')`,
    total: sql<number>`(select count(*)::int from tasks where project_id = "projects"."id")`,
  }).from(t.projects).leftJoin(t.clients, eq(t.clients.id, t.projects.clientId)).orderBy(desc(t.projects.updatedAt));
  return (
    <>
      <PageHead eyebrow="Delivery" title="Projects" sub={`${rows.length} projects`}>
        <Link href="/projects/new" className="btn primary"><Plus /> New project</Link>
      </PageHead>
      <div className="grid g3">
        {rows.length === 0 && <div className="card empty span2">No projects yet.</div>}
        {rows.map(({ p, client, open, total }) => (
          <Link key={p.id} href={`/projects/${p.id}`} className="card" style={{ display: "block" }}>
            <div className="row between"><span className="h2">{p.name}</span><Status value={p.status} /></div>
            <div className="muted" style={{ margin: "6px 0 14px" }}>{client ?? "Internal"}</div>
            <div style={{ height: 6, borderRadius: 4, background: "rgba(255,255,255,.06)", overflow: "hidden" }}>
              <div style={{ width: `${total ? ((total - open) / total) * 100 : 0}%`, height: "100%", background: "linear-gradient(90deg, var(--accent), var(--accent-2))" }} />
            </div>
            <div className="row between" style={{ marginTop: 10 }}>
              <span className="faint">{total - open}/{total} tasks done</span>
              <span className="faint">{p.budget ? money(p.budget, s.currency) : ""} {p.dueDate ? `· due ${date(p.dueDate)}` : ""}</span>
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
