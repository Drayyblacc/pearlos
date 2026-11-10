import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { FileText, ArrowLeft, ShieldAlert, ShieldCheck, RefreshCw, ExternalLink, AlertTriangle, Info, Clock } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { human } from "@/lib/monitoring";
import { PageHead } from "@/components/ui";
import { fullCheck, saveMonitor } from "@/actions/monitors";
import { ago, date } from "@/lib/format";

const stamp = (d: Date) => d.toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const KIND: Record<string, string> = { down: "Outage", slow: "Slow", defaced: "Defaced", redirect: "Redirect", spam: "Spam injected", script: "New outside code", dns: "DNS change", ssl: "Certificate", exposed: "Exposed file", keyword: "Text missing", content: "Content", challenge: "Challenge page", malware: "Malware", attack: "Attack traffic" };
const ATTACK = ["defaced", "redirect", "spam", "script", "challenge", "malware", "attack"];

export default async function MonitorPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser("monitors");
  const { id } = await params;
  const [row] = await db.select({ m: t.monitors, client: t.clients.name }).from(t.monitors).leftJoin(t.clients, eq(t.clients.id, t.monitors.clientId)).where(eq(t.monitors.id, id));
  if (!row) notFound();
  const m = row.m;
  const [u] = (await db.execute(sql`select
      round(100.0 * count(*) filter (where ok and at > now() - interval '24 hours') / nullif(count(*) filter (where at > now() - interval '24 hours'),0), 2)::float as d1,
      round(100.0 * count(*) filter (where ok and at > now() - interval '7 days') / nullif(count(*) filter (where at > now() - interval '7 days'),0), 2)::float as d7,
      round(100.0 * count(*) filter (where ok) / nullif(count(*),0), 2)::float as d30,
      round(avg(ms) filter (where ok and at > now() - interval '24 hours'))::int as avg, max(ms) filter (where ok and at > now() - interval '24 hours') as worst,
      count(*) filter (where not ok)::int as fails, count(*)::int as checks
    from monitor_checks where monitor_id = ${id} and at > now() - interval '30 days'`)) as unknown as { d1: number | null; d7: number | null; d30: number | null; avg: number | null; worst: number | null; fails: number; checks: number }[];
  const incidents = await db.select().from(t.monitorIncidents).where(eq(t.monitorIncidents.monitorId, id)).orderBy(desc(t.monitorIncidents.startedAt)).limit(200);
  const open = incidents.filter((i) => !i.endedAt);
  const month = incidents.filter((i) => i.startedAt.getTime() > Date.now() - 30 * 864e5);
  const outages = month.filter((i) => i.kind === "down");
  const downMs = outages.reduce((a, i) => a + ((i.endedAt?.getTime() ?? Date.now()) - i.startedAt.getTime()), 0);
  const exposedOpen = open.filter((i) => i.kind === "exposed").length;
  const attackSigns = month.filter((i) => ATTACK.includes(i.kind));
  const checks = await db.select().from(t.monitorChecks).where(and(eq(t.monitorChecks.monitorId, id), gt(t.monitorChecks.at, new Date(Date.now() - 24 * 3600_000)))).orderBy(t.monitorChecks.at);
  const failed = await db.select().from(t.monitorChecks).where(and(eq(t.monitorChecks.monitorId, id), eq(t.monitorChecks.ok, false))).orderBy(desc(t.monitorChecks.at)).limit(40);
  const findings = m.findings ?? [];
  const sslDays = m.sslExpiresAt ? Math.ceil((m.sslExpiresAt.getTime() - Date.now()) / 864e5) : null;

  // response time chart, last 24 hours
  const W = 900, H = 150, max = Math.max(500, ...checks.map((c) => c.ms ?? 0), m.slowMs);
  const x = (d: Date) => ((d.getTime() - (Date.now() - 24 * 3600_000)) / (24 * 3600_000)) * W;
  const y = (v: number) => H - 8 - (Math.min(v, max) / max) * (H - 20);
  const line = checks.filter((c) => c.ok && c.ms != null).map((c, i) => `${i ? "L" : "M"}${x(c.at).toFixed(1)},${y(c.ms!).toFixed(1)}`).join(" ");
  const tm = m.timing;
  const stages = tm ? [["Finding the address (DNS)", tm.dns], ["Connecting to the server", tm.connect], ["Security handshake", tm.tls], ["Server preparing the page", Math.max(0, tm.ttfb - tm.dns - tm.connect - tm.tls)], ["Downloading the page", Math.max(0, tm.total - tm.ttfb)]] as const : [];
  const stageMax = Math.max(1, ...stages.map((s) => s[1]));

  return (
    <>
      <div style={{ marginBottom: 12 }}><Link href="/monitors" className="btn ghost sm"><ArrowLeft /> All sites</Link></div>
      <PageHead eyebrow={row.client ? `Monitoring · ${row.client}` : "Monitoring"} title={m.name} sub={m.url}>
        {m.status === "up" ? <span className="pill green"><span className="dot" />up{m.lastMs ? ` · ${m.lastMs} ms` : ""}</span> : m.status === "down" ? <span className="pill red"><span className="dot" />down since {m.downSince ? stamp(m.downSince) : "?"}</span> : <span className="pill">waiting for first check</span>}
        <a href={`/print/report/${m.id}`} target="_blank" rel="noreferrer" className="btn"><FileText /> Monthly report</a>
        <a href={m.url} target="_blank" rel="noreferrer" className="btn"><ExternalLink /> Open site</a>
        <form action={fullCheck}><input type="hidden" name="id" value={m.id} /><button className="btn primary"><RefreshCw /> Run full check now</button></form>
      </PageHead>

      {m.status === "down" && m.lastError && <div className="flash err"><b>Down:</b> {m.lastError}</div>}
      {open.filter((i) => i.kind !== "down").map((i) => (
        <div key={i.id} className={`flash ${i.severity === "critical" ? "err" : ""}`}><b>{i.title}.</b> {i.detail} <span className="faint">Since {stamp(i.startedAt)}.</span></div>
      ))}

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="card"><div className="stat-label">Uptime</div><div className="stat">{u?.d30 != null ? `${u.d30}%` : "n/a"}</div><div className="faint" style={{ fontSize: 12 }}>30 days · 7 days {u?.d7 ?? "n/a"}% · 24 h {u?.d1 ?? "n/a"}%</div></div>
        <div className="card"><div className="stat-label">Outages, 30 days</div><div className="stat">{outages.length}</div><div className="faint" style={{ fontSize: 12 }}>{outages.length ? `${human(downMs)} down in total` : "none recorded"}</div></div>
        <div className="card"><div className="stat-label">Response, 24 h</div><div className="stat">{u?.avg != null ? `${u.avg} ms` : "n/a"}</div><div className="faint" style={{ fontSize: 12 }}>slowest {u?.worst ?? "n/a"} ms · slow above {(m.slowMs / 1000).toFixed(1)} s</div></div>
        <div className="card"><div className="stat-label">Security</div><div className="stat" style={{ color: m.grade === "A" || m.grade === "B" ? "var(--green)" : m.grade === "F" || m.grade === "E" ? "var(--red)" : "var(--amber)" }}>{m.grade ?? "n/a"}</div><div className="faint" style={{ fontSize: 12 }}>{[attackSigns.length ? `${attackSigns.length} signs of tampering in 30 days` : "no signs of tampering seen", exposedOpen ? `${exposedOpen} exposed files` : ""].filter(Boolean).join(" · ")}</div></div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head"><span className="h2">Response time, last 24 hours</span><span className="faint">{checks.length} checks · red marks are failures</span></div>
        {checks.length < 2 ? <div className="empty">Not enough checks yet.</div> : (
          <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: 170 }} role="img" aria-label="Response time over the last 24 hours">
            <line x1="0" x2={W} y1={y(m.slowMs)} y2={y(m.slowMs)} stroke="rgba(255,190,85,.5)" strokeDasharray="4 5" />
            <text x={W - 4} y={y(m.slowMs) - 4} textAnchor="end" fontSize="10" fill="rgba(255,190,85,.8)">slow limit</text>
            <path d={line} fill="none" stroke="#48d6e8" strokeWidth="1.6" />
            {checks.filter((c) => !c.ok).map((c) => <rect key={c.id} x={x(c.at) - 1.5} y="4" width="3" height={H - 12} fill="#ff5a5a" opacity=".85"><title>{`${stamp(c.at)}: ${c.error ?? "failed"}`}</title></rect>)}
            <text x="2" y="12" fontSize="10" fill="rgba(255,255,255,.4)">{max} ms</text>
            <text x="2" y={H - 1} fontSize="10" fill="rgba(255,255,255,.4)">24 h ago</text><text x={W - 2} y={H - 1} textAnchor="end" fontSize="10" fill="rgba(255,255,255,.4)">now</text>
          </svg>
        )}
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head"><span className="h2">Everything that happened</span><span className="faint">exact UK times · newest first</span></div>
        {incidents.length === 0 ? <div className="empty">Nothing has gone wrong since monitoring began.</div> : (
          <table className="table">
            <thead><tr><th>Type</th><th>What happened</th><th>Started</th><th>Ended</th><th className="num">Lasted</th></tr></thead>
            <tbody>
              {incidents.map((i) => {
                const instant = i.endedAt && i.endedAt.getTime() === i.startedAt.getTime();
                return (
                  <tr key={i.id}>
                    <td><span className={`pill ${i.severity === "critical" ? "red" : i.severity === "warning" ? "amber" : ""}`}>{KIND[i.kind] ?? i.kind}</span></td>
                    <td style={{ maxWidth: 460 }}><b>{i.title}</b>{i.detail && <div className="faint" style={{ fontSize: 12 }}>{i.detail}</div>}</td>
                    <td className="mono" style={{ fontSize: 12, whiteSpace: "nowrap" }}>{stamp(i.startedAt)}</td>
                    <td className="mono" style={{ fontSize: 12, whiteSpace: "nowrap" }}>{instant ? "" : i.endedAt ? stamp(i.endedAt) : <span className="pill red">still happening</span>}</td>
                    <td className="num" style={{ whiteSpace: "nowrap" }}>{instant ? "" : human((i.endedAt?.getTime() ?? Date.now()) - i.startedAt.getTime())}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-head"><span className="h2">Security check</span><span className="faint">{m.deepCheckedAt ? `checked ${ago(m.deepCheckedAt)}` : "not run yet"}</span></div>
          {!m.deepCheckedAt ? <div className="empty">Press Run full check now.</div> : findings.length === 0 ? <div className="row" style={{ color: "var(--green)" }}><ShieldCheck /> Nothing to fix was found from outside.</div> : findings.map((f) => (
            <div key={f.id} className="row" style={{ alignItems: "flex-start", gap: 10, padding: "9px 0", borderBottom: "1px solid var(--line)" }}>
              <span style={{ color: f.level === "critical" ? "var(--red)" : f.level === "warning" ? "var(--amber)" : "var(--muted)", marginTop: 2 }}>{f.level === "critical" ? <ShieldAlert size={16} /> : f.level === "warning" ? <AlertTriangle size={16} /> : <Info size={16} />}</span>
              <div><div>{f.title}</div><div className="faint" style={{ fontSize: 12.5 }}>{f.fix}</div></div>
            </div>
          ))}
          <form action={fullCheck} style={{ margin: "12px 0 0" }}><input type="hidden" name="id" value={m.id} /><input type="hidden" name="exposure" value="1" />
            <button className="btn ghost sm">Also look for exposed files on this site</button>
            <div className="faint" style={{ fontSize: 12, marginTop: 4 }}>Asks this one site for about a dozen files that should never be reachable (.env, .git, backups){m.exposureCheckedAt ? `. Last done ${ago(m.exposureCheckedAt)}` : ""}. A host&apos;s firewall can treat these requests as an attack, so it is never done automatically: use it on one site at a time, and rarely.</div></form>
          <p className="faint" style={{ fontSize: 12, marginBottom: 0 }}>This is what can be seen from outside, like a visitor. Blocked logins and firewall hits happen inside the server and need its own logs or a security plugin.</p>
        </div>
        <div className="stack">
          <div className="card">
            <div className="card-head"><span className="h2">Where the time goes</span><span className="faint">{tm ? `${tm.total} ms in total` : ""}</span></div>
            {!tm ? <div className="empty">Run a full check to measure each stage.</div> : stages.map(([label, v]) => (
              <div key={label} style={{ marginBottom: 8 }}>
                <div className="row between" style={{ fontSize: 12.5 }}><span>{label}</span><span className="mono">{v} ms</span></div>
                <div style={{ height: 6, borderRadius: 3, background: "rgba(255,255,255,.06)" }}><div style={{ width: `${(v / stageMax) * 100}%`, height: "100%", borderRadius: 3, background: v > 1500 ? "var(--red)" : v > 600 ? "var(--amber)" : "var(--cyan)" }} /></div>
              </div>
            ))}
          </div>
          <div className="card">
            <div className="card-head"><span className="h2">Facts</span></div>
            <dl className="kv">
              <dt>Server address</dt><dd className="mono">{m.ips.join(", ") || "not known yet"}</dd>
              <dt>Nameservers</dt><dd className="mono">{m.nameservers.join(", ") || "not known yet"}</dd>
              <dt>Certificate</dt><dd>{m.sslExpiresAt ? <>{m.sslTrusted === false ? <span className="pill red">not trusted</span> : <span className="pill green">trusted</span>} until {date(m.sslExpiresAt)} ({sslDays! < 0 ? "expired" : `${sslDays} days`}){m.sslIssuer ? ` · ${m.sslIssuer}` : ""}</> : m.url.startsWith("https") ? "not checked yet" : "no https"}</dd>
              <dt>Software</dt><dd>{m.server || "not shown"}</dd>
              <dt>Lands on</dt><dd className="mono" style={{ wordBreak: "break-all" }}>{m.finalUrl ?? m.url}</dd>
              <dt>Page title</dt><dd>{m.title || "none"}</dd>
              <dt>Content last changed</dt><dd>{m.contentChangedAt ? stamp(m.contentChangedAt) : "not known yet"}</dd>
              <dt>Outside code</dt><dd className="mono" style={{ fontSize: 12 }}>{m.scripts.join(", ") || "none"}</dd>
            </dl>
          </div>
        </div>
      </div>

      <div className="grid g2">
        <div className="card">
          <div className="card-head"><span className="h2">Failed checks</span><span className="faint">{u?.fails ?? 0} of {u?.checks ?? 0} in 30 days</span></div>
          {failed.length === 0 ? <div className="empty">No failed checks.</div> : (
            <table className="table"><thead><tr><th>When</th><th>Reason</th></tr></thead><tbody>
              {failed.map((c) => <tr key={c.id}><td className="mono" style={{ fontSize: 12, whiteSpace: "nowrap" }}><Clock size={11} /> {stamp(c.at)}</td><td>{c.error ?? (c.code ? `HTTP ${c.code}` : "no answer")}</td></tr>)}
            </tbody></table>
          )}
        </div>
        <div className="card">
          <div className="card-head"><span className="h2">Settings for this site</span></div>
          <form action={saveMonitor} className="stack">
            <input type="hidden" name="id" value={m.id} />
            <div className="field"><label>Name</label><input className="input" name="name" defaultValue={m.name} /></div>
            <div className="field"><label>Text that must be on the page (optional)</label><input className="input" name="keyword" defaultValue={m.keyword ?? ""} placeholder="For example the company name, or Book now" />
              <span className="faint" style={{ fontSize: 12 }}>Catches a site that answers but shows an error, a holding page or the wrong content.</span></div>
            <div className="field"><label>Count as slow above (seconds)</label><input className="input" name="slow" type="number" step="0.5" min="0.5" max="30" defaultValue={m.slowMs / 1000} style={{ maxWidth: 140 }} /></div>
            <div><button className="btn primary sm">Save</button></div>
          </form>
        </div>
      </div>
    </>
  );
}
