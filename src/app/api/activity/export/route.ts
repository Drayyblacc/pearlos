import { and, desc, eq, type SQL } from "drizzle-orm";
import { db, t } from "@/db";
import { currentUser } from "@/lib/auth";

export async function GET(req: Request) {
  const user = await currentUser();
  if (!user || user.role !== "OWNER") return new Response("Not allowed", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const conds: SQL[] = [];
  if (sp.get("user")) conds.push(eq(t.activityLog.userId, sp.get("user")!));
  if (sp.get("entity")) conds.push(eq(t.activityLog.entity, sp.get("entity")!));
  const rows = await db.select({ l: t.activityLog, name: t.users.name }).from(t.activityLog).leftJoin(t.users, eq(t.users.id, t.activityLog.userId))
    .where(conds.length ? and(...conds) : undefined).orderBy(desc(t.activityLog.createdAt)).limit(50000);
  // a cell starting with = + - or @ would run as a formula when the file is opened in Excel; a leading quote makes it plain text
  const esc = (v: unknown) => { const x = String(v ?? ""); return `"${(/^[=+\-@\t\r]/.test(x) ? `'${x}` : x).replace(/"/g, '""')}"`; };
  const csv = ["time,actor_type,person,action,area,summary,ip", ...rows.map(({ l, name }) => [l.createdAt.toISOString(), l.actorType, name, l.action, l.entity, l.summary, l.ip].map(esc).join(","))].join("\n");
  return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-disposition": `attachment; filename="activity_${new Date().toISOString().slice(0, 10)}.csv"` } });
}
