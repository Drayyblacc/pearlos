import { notFound } from "next/navigation";
import { and, eq, gte, lt, or, isNull, desc, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { human } from "@/lib/monitoring";
import { PrintButton } from "@/components/PrintButton";

export const dynamic = "force-dynamic";
const UK = (d: Date, time = true) => d.toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric", ...(time ? { hour: "2-digit", minute: "2-digit" } : {}) });
const KIND: Record<string, string> = { down: "Outage", slow: "Slow response", defaced: "Defacement", redirect: "Redirect", spam: "Spam injected", script: "New outside code", dns: "DNS change", ssl: "Certificate", exposed: "Exposed file", keyword: "Text missing", content: "Content change", challenge: "Challenge page", malware: "Malware", attack: "Attack traffic" };

/** A one page monthly report for one website, made to be saved as a PDF and sent to the client. */
export default async function SiteReport({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ month?: string }> }) {
  await requireUser("monitors");
  const { id } = await params; const sp = await searchParams;
  const [row] = await db.select({ m: t.monitors, client: t.clients }).from(t.monitors).leftJoin(t.clients, eq(t.clients.id, t.monitors.clientId)).where(eq(t.monitors.id, id));
  if (!row) notFound();
  const m = row.m, s = await getSettings();
  const now = new Date();
  const pick = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month! : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const [y, mo] = pick.split("-").map(Number);
  const start = new Date(Date.UTC(y, mo - 1, 1)), monthEnd = new Date(Date.UTC(y, mo, 1));
  const from = new Date(Math.max(start.getTime(), m.createdAt.getTime())), to = new Date(Math.min(monthEnd.getTime(), now.getTime()));
  const span = Math.max(0, to.getTime() - from.getTime());
  const inc = span ? await db.select().from(t.monitorIncidents).where(and(eq(t.monitorIncidents.monitorId, id), lt(t.monitorIncidents.startedAt, to), or(isNull(t.monitorIncidents.endedAt), gte(t.monitorIncidents.endedAt, from)))).orderBy(t.monitorIncidents.startedAt) : [];
  const overlap = (a: Date, b: Date | null) => Math.max(0, Math.min((b ?? now).getTime(), to.getTime()) - Math.max(a.getTime(), from.getTime()));
  const outages = inc.filter((i) => i.kind === "down");
  const downMs = outages.reduce((a, i) => a + overlap(i.startedAt, i.endedAt), 0);
  const uptime = span ? Math.max(0, 100 - (downMs / span) * 100) : null;
  const others = inc.filter((i) => i.kind !== "down" && i.severity !== "info");
  const [speed] = (await db.execute(sql`select round(avg(ms) filter (where ok))::int as avg, count(*)::int as n from monitor_checks where monitor_id = ${id} and at >= ${from.toISOString()}::timestamptz and at < ${to.toISOString()}::timestamptz`)) as unknown as { avg: number | null; n: number }[];
  const host = (() => { try { return new URL(m.url).hostname.replace(/^www\./, ""); } catch { return m.name; } })();
  const work = await db.select().from(t.siteChanges).where(and(eq(t.siteChanges.status, "done"), gte(t.siteChanges.finishedAt, start), lt(t.siteChanges.finishedAt, monthEnd), or(eq(t.siteChanges.site, host), eq(t.siteChanges.site, `www.${host}`)))).orderBy(desc(t.siteChanges.finishedAt));
  const findings = m.findings ?? [];
  const monthName = start.toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const months = Array.from({ length: 6 }, (_, k) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - k, 1)).toISOString().slice(0, 7));
  const th: React.CSSProperties = { textAlign: "left", fontSize: 11, textTransform: "uppercase", letterSpacing: ".06em", color: "#666", padding: "6px 8px", borderBottom: "1px solid #ddd" };
  const td: React.CSSProperties = { padding: "7px 8px", borderBottom: "1px solid #eee", fontSize: 13, verticalAlign: "top" };
  const Box = ({ label, value, note }: { label: string; value: string; note?: string }) => <div style={{ border: "1px solid #ddd", borderRadius: 8, padding: "12px 14px" }}><div style={{ fontSize: 11, color: "#666", textTransform: "uppercase", letterSpacing: ".06em" }}>{label}</div><div style={{ fontSize: 24, fontWeight: 600, margin: "2px 0" }}>{value}</div>{note && <div style={{ fontSize: 11.5, color: "#666" }}>{note}</div>}</div>;

  return (
    <div style={{ background: "#e9e9ee", minHeight: "100vh", padding: 24 }}>
      <div className="no-print" style={{ maxWidth: 820, margin: "0 auto 12px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, color: "#333", fontSize: 13 }}>
        <div>Month: {months.map((x) => <a key={x} href={`/print/report/${id}?month=${x}`} style={{ marginRight: 10, textDecoration: x === pick ? "none" : "underline", fontWeight: x === pick ? 700 : 400, color: "#333" }}>{x}</a>)}</div>
        <PrintButton />
      </div>
      <div className="print-sheet">
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 28 }}>
          <div><div style={{ fontSize: 22, fontWeight: 700 }}>{s.company.name}</div><div style={{ color: "#555", whiteSpace: "pre-line", marginTop: 6, fontSize: 13 }}>{[s.company.address, s.company.email, s.company.phone].filter(Boolean).join("\n")}</div></div>
          <div style={{ textAlign: "right" }}><div style={{ fontSize: 24, fontWeight: 300, textTransform: "uppercase", letterSpacing: ".08em" }}>Website report</div><div style={{ marginTop: 6, fontSize: 15 }}>{monthName}</div></div>
        </div>
        <div style={{ marginBottom: 20 }}>
          <div style={{ fontSize: 20, fontWeight: 600 }}>{m.name}</div><div style={{ fontFamily: "monospace", color: "#555", fontSize: 13 }}>{m.url}</div>
          {row.client && <div style={{ color: "#555", marginTop: 4, fontSize: 13 }}>Prepared for {row.client.company || row.client.name}</div>}
          <div style={{ color: "#777", fontSize: 12, marginTop: 4 }}>Covers {UK(from, false)} to {UK(new Date(to.getTime() - 1), false)}. The site is checked every 5 minutes.</div>
        </div>
        {!span ? <p>Monitoring had not started in this month.</p> : <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10, marginBottom: 22 }}>
            <Box label="Uptime" value={uptime != null ? `${uptime >= 99.995 ? "100" : uptime.toFixed(2)}%` : "n/a"} note={downMs ? `${human(downMs)} of downtime` : "no downtime"} />
            <Box label="Outages" value={String(outages.length)} note={outages.length ? "listed below" : "none this month"} />
            <Box label="Average response" value={speed?.avg != null ? `${speed.avg} ms` : "n/a"} note={speed?.n ? `${speed.n.toLocaleString("en-GB")} checks` : "detailed timings are kept for 35 days"} />
            <Box label="Security grade" value={m.grade ?? "n/a"} note="as checked from outside today" />
          </div>
          <h3 style={{ fontSize: 15, margin: "0 0 6px" }}>Outages</h3>
          {outages.length === 0 ? <p style={{ color: "#555", fontSize: 13, marginTop: 0 }}>The site did not go down this month.</p> : (
            <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: 18 }}><thead><tr><th style={th}>Went down</th><th style={th}>Came back</th><th style={th}>Lasted</th><th style={th}>Cause</th></tr></thead><tbody>
              {outages.map((i) => <tr key={i.id}><td style={td}>{UK(i.startedAt)}</td><td style={td}>{i.endedAt ? UK(i.endedAt) : "still down"}</td><td style={td}>{human((i.endedAt ?? now).getTime() - i.startedAt.getTime())}</td><td style={td}>{i.detail ?? ""}</td></tr>)}
            </tbody></table>)}
          <h3 style={{ fontSize: 15, margin: "14px 0 6px" }}>Security and other events</h3>
          {others.length === 0 ? <p style={{ color: "#555", fontSize: 13, marginTop: 0 }}>Nothing of concern was detected: no defacement, injected spam, unexpected redirects, exposed files or malware.</p> : (
            <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: 18 }}><thead><tr><th style={th}>When</th><th style={th}>Type</th><th style={th}>What was found</th><th style={th}>Resolved</th></tr></thead><tbody>
              {others.slice(0, 25).map((i) => <tr key={i.id}><td style={td}>{UK(i.startedAt)}</td><td style={td}>{KIND[i.kind] ?? i.kind}</td><td style={td}>{i.title}</td><td style={td}>{i.endedAt ? UK(i.endedAt) : "open"}</td></tr>)}
            </tbody></table>)}
          <h3 style={{ fontSize: 15, margin: "14px 0 6px" }}>Maintenance carried out</h3>
          {work.length === 0 ? <p style={{ color: "#555", fontSize: 13, marginTop: 0 }}>No maintenance changes were needed through the hosting platform this month.</p> : (
            <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: 18 }}><thead><tr><th style={th}>Date</th><th style={th}>Work</th><th style={th}>Backup taken first</th></tr></thead><tbody>
              {work.map((c) => <tr key={c.id}><td style={td}>{c.finishedAt ? UK(c.finishedAt, false) : ""}</td><td style={td}>{c.result || c.title}</td><td style={td}>{c.backupMethod ?? "not needed"}</td></tr>)}
            </tbody></table>)}
          <h3 style={{ fontSize: 15, margin: "14px 0 6px" }}>Current position</h3>
          <table style={{ width: "100%", borderCollapse: "collapse" }}><tbody>
            <tr><td style={{ ...td, width: 220, color: "#555" }}>Status today</td><td style={td}>{m.status === "up" ? "Online" : m.status === "down" ? "Offline" : "Not yet checked"}</td></tr>
            <tr><td style={{ ...td, color: "#555" }}>Security certificate</td><td style={td}>{m.sslExpiresAt ? `${m.sslTrusted === false ? "Not trusted" : "Valid"} until ${UK(m.sslExpiresAt, false)}` : "Not applicable"}</td></tr>
            <tr><td style={{ ...td, color: "#555" }}>Points to improve</td><td style={td}>{findings.filter((f) => f.level !== "info").length ? <ul style={{ margin: 0, paddingLeft: 16 }}>{findings.filter((f) => f.level !== "info").slice(0, 8).map((f) => <li key={f.id}>{f.title}</li>)}</ul> : "None outstanding"}</td></tr>
          </tbody></table>
        </>}
        <div style={{ marginTop: 28, color: "#888", fontSize: 11 }}>Uptime and outages are measured from outside the server, as a visitor reaches the site. Produced {UK(now)} by {s.company.name}.</div>
      </div>
    </div>
  );
}
