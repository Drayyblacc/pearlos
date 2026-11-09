import Link from "next/link";
import { asc, desc, eq, sql } from "drizzle-orm";
import { Plus, RefreshCw, Pause, PlayCircle, Trash2, Eye, EyeOff, ExternalLink } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { uptimeStats } from "@/lib/monitoring";
import { clientOptions } from "@/lib/queries";
import { PageHead } from "@/components/ui";
import { Import20i } from "@/components/MonitorBits";
import { addMonitor, monitorAction } from "@/actions/monitors";
import { ago, date } from "@/lib/format";
import { Act } from "@/components/Act";

export default async function Monitors() {
  await requireUser("monitors");
  const rows = await db.select({ m: t.monitors, client: t.clients.name }).from(t.monitors).leftJoin(t.clients, eq(t.clients.id, t.monitors.clientId))
    .orderBy(sql`case ${t.monitors.status} when 'down' then 0 when 'unknown' then 1 else 2 end`, asc(t.monitors.name));
  const stats = await uptimeStats();
  const recent = await db.select({ id: t.monitorChecks.monitorId, ms: t.monitorChecks.ms, ok: t.monitorChecks.ok }).from(t.monitorChecks)
    .where(sql`${t.monitorChecks.at} > now() - interval '6 hours'`).orderBy(desc(t.monitorChecks.at)).limit(3000);
  const spark = (id: string) => recent.filter((r) => r.id === id).slice(0, 36).reverse();
  const down = rows.filter((r) => r.m.status === "down").length;
  const clients = await clientOptions();
  return (
    <>
      <PageHead eyebrow="Hosting" title="Website monitoring" sub={`${rows.length} sites watched every 5 minutes. ${down ? `${down} down right now.` : "All up."}`}>
        <Link href="/status" target="_blank" className="btn"><ExternalLink /> Public status page</Link>
      </PageHead>
      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-head"><span className="h2">Watch a website</span></div>
          <form action={addMonitor} className="row wrap">
            <input className="input" name="url" placeholder="clientsite.co.uk" required style={{ flex: "2 1 200px" }} />
            <input className="input" name="name" placeholder="Name (optional)" style={{ flex: "1 1 140px" }} />
            <select className="select" name="clientId" style={{ flex: "1 1 150px" }}><option value="">No client</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <label className="check"><input type="checkbox" name="isPublic" /> Show on status page</label>
            <button className="btn primary"><Plus /> Add</button>
          </form>
        </div>
        <div className="card">
          <div className="card-head"><span className="h2">From 20i</span></div>
          <p className="muted" style={{ marginTop: 0 }}>Adds every hosting package in your 20i account as a monitored site.</p>
          <Import20i />
        </div>
      </div>
      <div className="card flat" style={{ padding: 6 }}>
        <table className="table">
          <thead><tr><th>Site</th><th>Status</th><th className="num">24 h</th><th className="num">30 days</th><th>Response, last 3 h</th><th>SSL until</th><th /></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={7} className="empty">No sites yet.</td></tr>}
            {rows.map(({ m, client }) => {
              const st = stats[m.id]; const sp = spark(m.id); const max = Math.max(200, ...sp.map((x) => x.ms ?? 0));
              const sslDays = m.sslExpiresAt ? Math.ceil((m.sslExpiresAt.getTime() - Date.now()) / 864e5) : null;
              return (
                <tr key={m.id} style={{ opacity: m.enabled ? 1 : 0.5 }}>
                  <td><b>{m.name}</b>{m.isPublic && <span className="pill" style={{ marginLeft: 6 }}>public</span>}<div className="faint" style={{ fontSize: 12 }}><a href={m.url} target="_blank" rel="noreferrer">{m.url}</a>{client ? ` · ${client}` : ""}</div></td>
                  <td>{m.status === "up" ? <span className="pill green"><span className="dot" />up {m.lastMs ? `${m.lastMs} ms` : ""}</span> : m.status === "down" ? <span className="pill red"><span className="dot" />down {m.downSince ? ago(m.downSince).replace(" ago", "") : ""}</span> : <span className="pill">waiting</span>}
                    {m.lastError && m.status === "down" && <div className="faint" style={{ fontSize: 11.5 }}>{m.lastError}</div>}</td>
                  <td className="num">{st?.day != null ? `${st.day}%` : ""}</td>
                  <td className="num">{st?.month != null ? `${st.month}%` : ""}</td>
                  <td><div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 26, width: 150 }}>
                    {sp.map((x, i) => <span key={i} title={`${x.ms} ms`} style={{ flex: 1, height: `${x.ok ? Math.max(8, ((x.ms ?? 0) / max) * 100) : 100}%`, background: x.ok ? "var(--cyan)" : "var(--red)", opacity: x.ok ? 0.6 : 1, borderRadius: 2 }} />)}
                  </div></td>
                  <td>{m.sslExpiresAt ? <span className={`pill ${sslDays! < 0 ? "red" : sslDays! <= 14 ? "amber" : ""}`}>{date(m.sslExpiresAt)}</span> : <span className="faint">{m.url.startsWith("https") ? "checked daily" : "no https"}</span>}</td>
                  <td style={{ width: 150 }}>
                    <div className="row" style={{ gap: 4 }}>
                      <Act action={monitorAction} fields={{ id: m.id, act: "check" }} className="icon-btn" title="Check now"><RefreshCw /></Act>
                      <Act action={monitorAction} fields={{ id: m.id, act: "public" }} className="icon-btn" title={m.isPublic ? "Hide from status page" : "Show on status page"}>{m.isPublic ? <EyeOff /> : <Eye />}</Act>
                      <Act action={monitorAction} fields={{ id: m.id, act: "toggle" }} className="icon-btn" title={m.enabled ? "Pause" : "Resume"}>{m.enabled ? <Pause /> : <PlayCircle />}</Act>
                      <Act action={monitorAction} fields={{ id: m.id, act: "delete" }} className="icon-btn" title="Stop monitoring"><Trash2 /></Act>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="faint" style={{ marginTop: 12 }}>A failed check is retried after 10 seconds before a site is called down, so a single blip does not alert you. You are alerted when a site goes down and again when it recovers.</p>
    </>
  );
}
