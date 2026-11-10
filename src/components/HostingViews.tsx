import { ShieldAlert, ShieldCheck, AlertTriangle } from "lucide-react";
import { JsonView } from "./JsonView";
import { analyseLog, malwareOf } from "@/lib/twentyi";
import { AskChange } from "./MaintenanceBits";

export type Pkg = { id: string; name: string };

/**
 * Purpose built views for the parts of 20i's answers whose layout is known.
 * Each one checks what it was given and returns null when it does not recognise it, so the page falls back to the plain view.
 */
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const arr = (v: unknown) => (Array.isArray(v) ? v : []);
const rows = (v: unknown) => arr(v).filter(isObj);
const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v !== "" && !isNaN(Number(v)) ? Number(v) : null);
const text = (v: unknown) => (v == null ? "" : String(v));
const UK = (d: Date, time = true) => d.toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", ...(time ? { timeStyle: "short" } : {}) });
const day = (v: unknown, time = false) => { if (!v) return ""; const s = String(v); const d = new Date(/^\d{4}-\d{2}-\d{2} \d/.test(s) ? s.replace(" ", "T") + "Z" : s); return isNaN(d.getTime()) ? s : UK(d, time); };
const mb = (n: number) => (n >= 1024 ? `${(n / 1024).toFixed(n >= 10240 ? 0 : 1)} GB` : `${n >= 10 ? Math.round(n) : n.toFixed(1)} MB`);
const bytes = (n: number) => mb(n / 1048576);
const count = (n: number) => n.toLocaleString("en-GB");

function Stat({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: "red" | "amber" | "green" }) {
  return <div className="card"><div className="stat-label">{label}</div><div className="stat" style={tone ? { color: `var(--${tone})` } : undefined}>{value}</div>{note && <div className="faint" style={{ fontSize: 12 }}>{note}</div>}</div>;
}
function Meter({ used, total }: { used: number; total: number }) {
  const pct = total > 0 ? Math.min(100, (used / total) * 100) : 0;
  return <div style={{ height: 5, borderRadius: 3, background: "rgba(255,255,255,.07)", minWidth: 90 }}><div style={{ width: `${pct}%`, height: "100%", borderRadius: 3, background: pct > 90 ? "var(--red)" : pct > 70 ? "var(--amber)" : "var(--cyan)" }} /></div>;
}

/** Bars over time. A bar far above the usual level is coloured, since a sudden burst of traffic is how a flood or a scan shows up. */
export function Bars({ title, note, points, unit = "", fmt = count }: { title: string; note?: string; points: { label: string; value: number }[]; unit?: string; fmt?: (n: number) => string }) {
  if (points.length < 2) return null;
  const W = 900, H = 130, max = Math.max(1, ...points.map((p) => p.value));
  const sorted = [...points.map((p) => p.value)].sort((a, b) => a - b), median = sorted[Math.floor(sorted.length / 2)];
  const spike = (v: number) => v > 20 && v > Math.max(median, 1) * 6;
  const bw = W / points.length, total = points.reduce((a, p) => a + p.value, 0);
  const spikes = points.filter((p) => spike(p.value));
  return (
    <div className="card">
      <div className="card-head"><span className="h2">{title}</span><span className="faint" style={{ fontSize: 12 }}>{note ?? `${fmt(total)}${unit} in total · peak ${fmt(max)}${unit}`}</span></div>
      <svg viewBox={`0 0 ${W} ${H + 16}`} style={{ width: "100%", height: 150 }} role="img" aria-label={title}>
        {points.map((p, i) => { const h = Math.max(p.value > 0 ? 2 : 0, (p.value / max) * (H - 6)); return <rect key={i} x={i * bw + 1} y={H - h} width={Math.max(1, bw - 2)} height={h} rx="1.5" fill={spike(p.value) ? "#ffbe55" : "#48d6e8"} opacity=".9"><title>{`${p.label}: ${fmt(p.value)}${unit}`}</title></rect>; })}
        <line x1="0" x2={W} y1={H} y2={H} stroke="rgba(255,255,255,.12)" />
        <text x="0" y={H + 13} fontSize="10" fill="rgba(255,255,255,.45)">{points[0].label}</text>
        <text x={W} y={H + 13} textAnchor="end" fontSize="10" fill="rgba(255,255,255,.45)">{points[points.length - 1].label}</text>
      </svg>
      {spikes.length > 0 && <div className="faint" style={{ fontSize: 12.5 }}><span style={{ color: "var(--amber)" }}>Unusual burst:</span> {spikes.slice(0, 4).map((s) => `${s.label} (${fmt(s.value)}${unit})`).join(", ")}. A burst can be a campaign or a mention, or a bot flooding the site. The Logs tab shows who it was.</div>}
    </div>
  );
}

/* ---------- overview ---------- */
export function PackageSummary({ data }: { data: unknown }) {
  if (!isObj(data) || !("names" in data || "name" in data)) return null;
  const domains = rows(data.domain);
  return (
    <dl className="kv" style={{ gridTemplateColumns: "minmax(140px, 220px) 1fr" }}>
      <dt>20i package number</dt><dd className="mono">{text(data.id)}</dd>
      <dt>Created</dt><dd>{day(data.created)}</dd>
      <dt>Status</dt><dd>{data.enabled === false ? <span className="pill red">disabled</span> : <span className="pill green">active</span>}{data.isDemo === true && <span className="pill" style={{ marginLeft: 6 }}>demo</span>}</dd>
      <dt>Names on it</dt><dd><div className="row wrap" style={{ gap: 6 }}>{arr(data.names).map((n) => <span key={String(n)} className="pill">{String(n)}</span>)}</div></dd>
      {domains.length > 0 && <><dt>Domains registered here</dt><dd>{domains.map((d) => `${text(d.name)} (renews ${day(d.expiryDate)})`).join(", ")}</dd></>}
      {arr(data.packageLabels).length > 0 && <><dt>Labels</dt><dd>{arr(data.packageLabels).map(String).join(", ")}</dd></>}
    </dl>
  );
}
export function WebSummary({ data }: { data: unknown }) {
  if (!isObj(data) || !isObj(data.info)) return null;
  const i = data.info, temp = isObj(i.temporaryUrls) ? Object.entries(i.temporaryUrls) : [], stats = isObj(i.statsUrls) ? Object.entries(i.statsUrls) : [];
  const safe = (u: unknown) => (/^https?:\/\//.test(String(u)) ? String(u) : `https://${String(u)}`);
  return (
    <dl className="kv" style={{ gridTemplateColumns: "minmax(140px, 220px) 1fr" }}>
      <dt>Platform</dt><dd>{text(data.platform) || "unknown"}{data.packageTypeName ? ` · ${text(data.packageTypeName)}` : ""}</dd>
      <dt>Data centre</dt><dd>{text(i.zone) || "unknown"}</dd>
      <dt>Server address</dt><dd className="mono">{[i.ip4Address, i.ip6Address].filter(Boolean).map(String).join(" · ")}</dd>
      <dt>FTP server</dt><dd className="mono">{text(i.ftpserver)}{arr(data.ftpUsers).length ? ` · ${arr(data.ftpUsers).length} FTP login${arr(data.ftpUsers).length > 1 ? "s" : ""}` : ""}</dd>
      <dt>Home folder</dt><dd className="mono" style={{ wordBreak: "break-all" }}>{text(i.homeDirectory)}</dd>
      <dt>Backups</dt><dd>{data.hasBackups === true ? <span className="pill green">on</span> : <span className="pill amber">not on this package</span>}</dd>
      <dt>Switches</dt><dd>{arr(i.flags).length ? <div className="row wrap" style={{ gap: 6 }}>{arr(i.flags).map((f) => <span key={String(f)} className="pill">{String(f)}</span>)}</div> : <span className="faint">none</span>}</dd>
      {temp.length > 0 && <><dt>Temporary addresses</dt><dd>{temp.map(([name, u]) => <div key={name}><a href={safe(u)} target="_blank" rel="noreferrer" style={{ textDecoration: "underline" }}>{name}</a></div>)}</dd></>}
      {stats.length > 0 && <><dt>Visitor statistics</dt><dd>{stats.map(([name, u]) => <a key={name} href={safe(u)} target="_blank" rel="noreferrer" style={{ textDecoration: "underline", marginRight: 12 }}>{name}</a>)}</dd></>}
    </dl>
  );
}
export function LimitsSummary({ data }: { data: unknown }) {
  if (!isObj(data)) return null;
  const e = Object.entries(data);
  const amounts = e.filter(([, v]) => typeof v === "number" || (typeof v === "string" && v !== ""));
  const on = e.filter(([, v]) => v === true).length, off = e.filter(([, v]) => v === false).map(([k]) => k);
  if (!amounts.length && !on) return null;
  const words = (k: string) => { const s = k.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };
  return (
    <>
      <dl className="kv" style={{ gridTemplateColumns: "minmax(140px, 260px) 1fr" }}>
        {amounts.map(([k, v]) => <div key={k} style={{ display: "contents" }}><dt>{words(k)}</dt><dd>{v === "INF" ? "unlimited" : typeof v === "number" ? count(v) : String(v)}</dd></div>)}
      </dl>
      <p className="faint" style={{ fontSize: 12.5, marginBottom: 0 }}>{on} features switched on{off.length ? `. Not included: ${off.slice(0, 14).map((k) => words(k).toLowerCase()).join(", ")}${off.length > 14 ? ` and ${off.length - 14} more` : ""}.` : "."}</p>
    </>
  );
}

/* ---------- usage ---------- */
export function UsageStats({ data }: { data: unknown }) {
  if (!isObj(data) || !("DiskMb" in data || "Bandwidth" in data)) return null;
  const b = isObj(data.Bandwidth) ? data.Bandwidth : {};
  const disk = num(data.DiskMb), out = num(b.MbOut), inn = num(b.MbIn), hits = num(b.Hits);
  return (
    <div className="grid g4">
      <Stat label="Disk used" value={disk != null ? mb(disk) : "n/a"} note="files on the server" />
      <Stat label="Bandwidth" value={out != null ? mb(out + (inn ?? 0)) : "n/a"} note={out != null ? `${mb(out)} sent to visitors, as 20i counts the current period` : undefined} />
      <Stat label="Requests" value={hits != null ? count(hits) : "n/a"} note="every file and page asked for in the same period" />
      <Stat label="On this package" value={`${num(data.MySqlDatabases) ?? 0} database${num(data.MySqlDatabases) === 1 ? "" : "s"}`} note={`${num(data.FtpAccounts) ?? 0} FTP, ${num(data.CronJobs) ?? 0} scheduled tasks, ${num(data.ServerAliases) ?? 0} names`} />
    </div>
  );
}
const series = (v: unknown) => rows(v).map((r) => ({ period: text(r.period), hits: num(r.hits) ?? 0, bandwidth: num(r.bandwidth) ?? 0 })).filter((r) => r.period).sort((a, b) => a.period.localeCompare(b.period));
export function TrafficCharts({ data }: { data: unknown }) {
  if (!isObj(data) || !(Array.isArray(data.daily) || Array.isArray(data.monthly))) return null;
  const hourly = series(data.daily), daily = series(data.monthly), monthly = series(data.yearly);
  const hh = (p: string) => p.slice(11, 16) || p, dd = (p: string) => day(p.slice(0, 10)), mm = (p: string) => new Date(p.slice(0, 10)).toLocaleString("en-GB", { month: "short", year: "numeric" });
  return (
    <div className="stack">
      <Bars title="Requests per hour, last 24 hours" points={hourly.map((r) => ({ label: hh(r.period), value: r.hits }))} />
      <Bars title="Requests per day, last 30 days" points={daily.map((r) => ({ label: dd(r.period), value: r.hits }))} />
      <Bars title="Bandwidth per day, last 30 days" points={daily.map((r) => ({ label: dd(r.period), value: r.bandwidth }))} fmt={bytes} />
      <Bars title="Requests per month" points={monthly.map((r) => ({ label: mm(r.period), value: r.hits }))} />
    </div>
  );
}
/** 20i's CDN figures arrive as groups of time to number lists; every such list becomes a chart. */
export function CdnCharts({ data }: { data: unknown }) {
  if (!isObj(data)) return null;
  const charts: { title: string; points: { label: string; value: number }[]; isBytes: boolean }[] = [];
  const words = (k: string) => k.replace(/([a-z0-9])([A-Z0-9])/g, "$1 $2").toLowerCase();
  for (const [group, g] of Object.entries(data)) if (isObj(g)) for (const [metric, m] of Object.entries(g)) {
    if (!isObj(m)) continue;
    const pts = Object.entries(m).filter(([, v]) => num(v) != null).map(([k, v]) => ({ label: /\d{2}:\d{2}/.test(k) && /24/.test(group) ? k.slice(11, 16) : k.slice(0, 10), value: num(v)! }));
    if (pts.length >= 2 && pts.some((p) => p.value > 0)) charts.push({ title: `CDN ${words(metric)}, ${words(group)}`, points: pts, isBytes: /byte|bandwidth|bw/i.test(metric) });
  }
  if (!charts.length) return null;
  return <div className="stack">{charts.slice(0, 6).map((c) => <Bars key={c.title} title={c.title} points={c.points} fmt={c.isBytes ? bytes : count} />)}</div>;
}

/* ---------- security ---------- */
export function MalwareView({ data }: { data: unknown }) {
  const m = malwareOf(data);
  if (!m) return null;
  return (
    <div>
      <div className="row" style={{ gap: 10, alignItems: "flex-start", color: m.infected ? "var(--red)" : "var(--green)" }}>
        {m.infected ? <ShieldAlert size={22} /> : <ShieldCheck size={22} />}
        <div><div style={{ fontWeight: 600, fontSize: 15 }}>{m.infected ? `Infected: ${m.files.length || "some"} file${m.files.length === 1 ? "" : "s"}` : "No malware found"}</div>
          <div className="faint" style={{ fontSize: 12.5 }}>Last scan {m.scanned ? UK(m.scanned) : "time unknown"}{m.status ? ` · ${m.status}` : ""}</div></div>
      </div>
      {m.files.length > 0 && <ul className="mono" style={{ fontSize: 12.5, margin: "10px 0 0", paddingLeft: 18 }}>{m.files.slice(0, 60).map((f) => <li key={f} style={{ wordBreak: "break-all" }}>{f}</li>)}</ul>}
      {m.warned.length > 0 && <><div className="row" style={{ gap: 6, marginTop: 10, color: "var(--amber)", fontSize: 13 }}><AlertTriangle size={14} /> {m.warned.length} file{m.warned.length === 1 ? "" : "s"} flagged as suspicious</div>
        <ul className="mono" style={{ fontSize: 12.5, margin: "6px 0 0", paddingLeft: 18 }}>{m.warned.slice(0, 40).map((f) => <li key={f} style={{ wordBreak: "break-all" }}>{f}</li>)}</ul></>}
      {m.infected && <p className="faint" style={{ fontSize: 12.5, marginBottom: 0 }}>Take a copy for evidence, restore the last clean backup or remove the files, change the WordPress, FTP and database passwords, and update every plugin and theme.</p>}
    </div>
  );
}
export function CertTable({ data }: { data: unknown }) {
  const list = rows(data);
  if (!list.length || !list.some((c) => "commonName" in c)) return null;
  return (
    <table className="table"><thead><tr><th>Covers</th><th>Issued by</th><th>Issued</th><th>Valid until</th><th className="num">Days left</th></tr></thead><tbody>
      {list.map((c, i) => { const to = c.validTo ? new Date(String(c.validTo)) : null; const left = to ? Math.ceil((to.getTime() - Date.now()) / 864e5) : null; return (
        <tr key={i}><td className="mono">{text(c.commonName)}</td><td>{text(c.issuer) || text(c.provider)}</td><td className="muted">{day(c.validFrom ?? c.createdAt)}</td><td>{to ? UK(to, false) : "unknown"}</td>
          <td className="num">{left == null ? "" : <span className={`pill ${left < 0 ? "red" : left <= 14 ? "amber" : "green"}`}>{left < 0 ? "expired" : left}</span>}</td></tr>); })}
    </tbody></table>
  );
}
export function ForceSsl({ data }: { data: unknown }) {
  if (typeof data !== "boolean") return null;
  return <div className="row" style={{ gap: 8 }}>{data ? <span className="pill green">on</span> : <span className="pill red">off</span>}<span>{data ? "Visitors are always sent to the secure https address." : "Visitors can still use the unprotected http address."}</span></div>;
}
export function BlockedIps({ data, pkg }: { data: unknown; pkg?: Pkg }) {
  if (data != null && !Array.isArray(data)) return null;
  const list = arr(data).map(String);
  if (!list.length) return <span className="faint">No addresses are blocked. Attacking addresses can be blocked from the Logs tab.</span>;
  return <table className="table"><tbody>{list.map((ip) => <tr key={ip}><td className="mono">{ip}</td><td style={{ textAlign: "right" }}>{pkg && <AskChange kind="unblock_ip" packageId={pkg.id} site={pkg.name} value={ip} label="Unblock" />}</td></tr>)}</tbody></table>;
}
export function MaintenanceView({ data }: { data: unknown }) {
  const list = rows(data);
  if (!list.length || !list.some((r) => "maintenanceEnabled" in r)) return null;
  const on = list.filter((r) => r.maintenanceEnabled === true);
  return on.length ? <div><span className="pill amber">on</span> for {on.map((r) => text(r.alias)).join(", ")}. Visitors see a holding page.</div> : <div className="row" style={{ gap: 8 }}><span className="pill">off</span><span className="faint">on all {list.length} names</span></div>;
}

/* ---------- WordPress ---------- */
export function WpVersion({ data }: { data: unknown }) {
  if (!isObj(data) || !("current" in data)) return null;
  const up = isObj(data.update) ? data.update : null;
  return (
    <div>
      <div className="stat">{text(data.current)}</div>
      {data.isLatest === true ? <span className="pill green">up to date</span> : up?.version ? <span className="pill amber">update to {text(up.version)} available{up.update_type ? ` (${text(up.update_type)})` : ""}</span> : <span className="pill amber">not the latest</span>}
      {data.isMultisite === true && <span className="pill" style={{ marginLeft: 6 }}>multisite</span>}
      {data.siteURL ? <div className="faint mono" style={{ fontSize: 12, marginTop: 8 }}>{text(data.siteURL)}</div> : null}
    </div>
  );
}
export function WpChecksum({ data }: { data: unknown }) {
  if (!isObj(data) || !("verify" in data || "spurious" in data || "exist" in data)) return null;
  const changed = arr(data.verify).map(String), missing = arr(data.exist).map(String), extra = arr(data.spurious).map(String);
  const bad = changed.length + missing.length + extra.length;
  const List = ({ title, items }: { title: string; items: string[] }) => items.length ? <div style={{ marginTop: 8 }}><div style={{ fontSize: 13 }}>{title}</div><ul className="mono" style={{ fontSize: 12, margin: "4px 0 0", paddingLeft: 18 }}>{items.slice(0, 40).map((f) => <li key={f} style={{ wordBreak: "break-all" }}>{f}</li>)}</ul></div> : null;
  return (
    <div>
      <div className="row" style={{ gap: 10, color: bad ? "var(--red)" : "var(--green)" }}>{bad ? <ShieldAlert size={20} /> : <ShieldCheck size={20} />}<b>{bad ? `${bad} core file${bad === 1 ? "" : "s"} differ from the official WordPress` : "Core files match the official WordPress"}</b></div>
      <List title="Changed files" items={changed} /><List title="Missing files" items={missing} /><List title="Files that should not be there" items={extra} />
      {bad > 0 && <p className="faint" style={{ fontSize: 12.5, marginBottom: 0 }}>Changed or extra core files are a common sign of a hacked site. Reinstall WordPress core from the dashboard (Updates, Reinstall) and run the malware scan.</p>}
    </div>
  );
}
export function WpItems({ data, kind, pkg }: { data: unknown; kind: "plugin" | "theme"; pkg?: Pkg }) {
  const list = rows(isObj(data) ? (data.plugins ?? data.themes) : data);
  if (!list.length || !list.some((p) => "status" in p && "version" in p)) return null;
  const due = list.filter((p) => text(p.update) === "available").length, active = list.filter((p) => /active/.test(text(p.status)) && text(p.status) !== "inactive").length;
  const order = (p: Record<string, unknown>) => (text(p.update) === "available" ? 0 : text(p.status) === "inactive" ? 2 : 1);
  return (
    <>
      <div className="row wrap" style={{ gap: 8, marginBottom: 10 }}>
        <span className="pill">{list.length} {kind}s</span><span className="pill green">{active} active</span>
        {due > 0 ? <span className="pill amber">{due} need updating</span> : <span className="pill green">all up to date</span>}
        {list.length - active > 0 && <span className="pill">{list.length - active} switched off</span>}
      </div>
      <table className="table"><thead><tr><th>{kind === "plugin" ? "Plugin" : "Theme"}</th><th>Status</th><th>Version</th><th>Update</th><th /></tr></thead><tbody>
        {[...list].sort((a, b) => order(a) - order(b)).map((p, i) => (
          <tr key={i}><td><b>{text(p.title) || text(p.name)}</b>{p.title ? <span className="faint mono" style={{ fontSize: 11.5, marginLeft: 8 }}>{text(p.name)}</span> : null}</td>
            <td><span className={`pill ${text(p.status) === "inactive" ? "" : "green"}`}>{text(p.status)}</span></td><td className="mono">{text(p.version)}</td>
            <td>{text(p.update) === "available" ? <span className="pill amber">{p.update_version ? `to ${text(p.update_version)}` : "available"}</span> : <span className="faint">none</span>}</td>
            <td style={{ textAlign: "right" }}>{pkg && text(p.status) === "inactive" && /^[\w.-]+$/.test(text(p.name)) && <AskChange kind={kind === "plugin" ? "plugin_remove" : "theme_remove"} packageId={pkg.id} site={pkg.name} value={text(p.name)} label="Remove" />}</td></tr>
        ))}
      </tbody></table>
      {list.length - active > 0 && <p className="faint" style={{ fontSize: 12.5, marginBottom: 0 }}>{kind === "plugin" ? "Plugins that are switched off can still be attacked." : "Unused themes can still be attacked. Keep one default theme as a fallback."} Remove asks for the change on the Maintenance page, where it waits for approval and a backup is taken first.</p>}
    </>
  );
}

/* ---------- software ---------- */
export function PhpView({ data }: { data: unknown }) {
  const m = typeof data === "string" ? data.match(/(\d)\.?(\d)/) : null;
  if (!m) return null;
  const old = Number(m[1]) < 8 || (Number(m[1]) === 8 && Number(m[2]) < 2);
  return <div><div className="stat">PHP {m[1]}.{m[2]}</div>{old ? <span className="pill red">no longer gets security fixes</span> : <span className="pill green">supported</span>}</div>;
}
export function CacheView({ data }: { data: unknown }) {
  if (!isObj(data) || !Object.values(data).some((v) => typeof v === "string" && /^A\d+$/.test(v))) return null;
  const span = (v: unknown) => { const s = Number(String(v).replace(/^A/, "")); return !s ? "not cached" : s >= 86400 ? `${+(s / 86400).toFixed(1)} day${s === 86400 ? "" : "s"}` : s >= 3600 ? `${+(s / 3600).toFixed(1)} hours` : `${Math.round(s / 60)} minutes`; };
  return <dl className="kv">{Object.entries(data).map(([k, v]) => <div key={k} style={{ display: "contents" }}><dt>{k.charAt(0).toUpperCase() + k.slice(1)}</dt><dd>{span(v)}</dd></div>)}</dl>;
}
export function RedirectsView({ data }: { data: unknown }) {
  if (!isObj(data)) return null;
  const out: { site: string; code: string; from: string; to: string }[] = [];
  for (const [site, codes] of Object.entries(data)) if (isObj(codes)) for (const [code, map] of Object.entries(codes)) if (isObj(map)) for (const [from, to] of Object.entries(map)) out.push({ site, code, from, to: text(to) });
  if (!out.length) return null;
  return <table className="table"><thead><tr><th>Name</th><th>From</th><th>To</th><th>Type</th></tr></thead><tbody>{out.map((r, i) => <tr key={i}><td>{r.site}</td><td className="mono">{r.from}</td><td className="mono" style={{ wordBreak: "break-all" }}>{r.to}</td><td>{r.code === "301" ? "permanent" : r.code === "302" ? "temporary" : r.code}</td></tr>)}</tbody></table>;
}
export function IndexingView({ data }: { data: unknown }) {
  if (typeof data !== "boolean") return null;
  return data ? <div><span className="pill amber">on</span> Anyone can browse folders that have no index page. Turn it off unless you need it.</div> : <div><span className="pill green">off</span> <span className="faint">Folders cannot be browsed.</span></div>;
}
export function DatabasesView({ data }: { data: unknown }) {
  const list = rows(data);
  if (!list.length || !list.some((d) => "quotaMb" in d || "name" in d)) return null;
  return <table className="table"><thead><tr><th>Database</th><th>Type</th><th>Server</th><th>Used</th><th /></tr></thead><tbody>{list.map((d, i) => { const used = num(d.quotaUsed), q = num(d.quotaMb); return (
    <tr key={i}><td className="mono">{text(d.name)}</td><td>{text(d.type)}</td><td className="mono muted" style={{ fontSize: 12 }}>{text(d.host ?? d.server)}</td><td>{used != null ? mb(used) : ""}{q ? ` of ${mb(q)}` : ""}</td><td>{used != null && q ? <Meter used={used} total={q} /> : null}</td></tr>); })}</tbody></table>;
}

/* ---------- email ---------- */
export function MailView({ data, domain }: { data: unknown; domain: string }) {
  if (!isObj(data) || !("mailbox" in data || "forward" in data)) return null;
  const boxes = rows(data.mailbox), fwd = rows(data.forward), resp = rows(data.responder), catchall = rows(data.catchall), alias = arr(data.domainalias);
  const total = boxes.reduce((a, b) => a + (num(b.usageMB) ?? 0), 0);
  if (!boxes.length && !fwd.length && !catchall.length) return <div className="faint">No mailboxes or forwarders on this name.</div>;
  return (
    <div className="stack" style={{ gap: 14 }}>
      {boxes.length > 0 && <>
        <div className="row wrap" style={{ gap: 8 }}><span className="pill">{boxes.length} mailbox{boxes.length === 1 ? "" : "es"}</span><span className="pill">{mb(total)} used</span>{boxes.some((b) => b.enabled === false) && <span className="pill amber">{boxes.filter((b) => b.enabled === false).length} disabled</span>}</div>
        <table className="table"><thead><tr><th>Mailbox</th><th>Used</th><th /><th>Sending</th><th>Receiving</th><th>Created</th></tr></thead><tbody>
          {[...boxes].sort((a, b) => (num(b.usageMB) ?? 0) - (num(a.usageMB) ?? 0)).map((b, i) => { const used = num(b.usageMB) ?? 0, q = num(b.quotaMB) ?? 0; return (
            <tr key={i}><td><b>{text(b.local)}</b><span className="faint">@{domain}</span>{b.enabled === false && <span className="pill red" style={{ marginLeft: 8 }}>disabled</span>}</td>
              <td style={{ whiteSpace: "nowrap" }}>{mb(used)}{q ? ` of ${mb(q)}` : ""}</td><td>{q ? <Meter used={used} total={q} /> : null}</td>
              <td>{b.send === false ? <span className="pill red">blocked</span> : <span className="faint">yes</span>}</td><td>{b.receive === false ? <span className="pill red">blocked</span> : <span className="faint">yes</span>}</td><td className="muted">{day(b.createdAt)}</td></tr>); })}
        </tbody></table></>}
      {fwd.length > 0 && <div><div className="stat-label" style={{ marginBottom: 6 }}>Forwarders</div><table className="table"><tbody>{fwd.map((f, i) => <tr key={i}><td><b>{text(f.local)}</b><span className="faint">@{domain}</span></td><td className="faint">goes to</td><td>{Array.isArray(f.remote) ? f.remote.map(String).join(", ") : text(f.remote)}</td></tr>)}</tbody></table></div>}
      {catchall.length > 0 && <div className="faint" style={{ fontSize: 12.5 }}>Catch all is set: mail to any unknown address on this name is accepted. This attracts spam.</div>}
      {(resp.length > 0 || alias.length > 0) && <div className="faint" style={{ fontSize: 12.5 }}>{resp.length ? `${resp.length} auto reply${resp.length === 1 ? "" : "s"} set. ` : ""}{alias.length ? `${alias.length} alias name${alias.length === 1 ? "" : "s"}.` : ""}</div>}
      {isObj(data.domain) && num(data.domain.spamscore) != null && <div className="faint" style={{ fontSize: 12.5 }}>Spam filter: mail scoring {text(data.domain.spamscore)} is marked as spam{num(data.domain.rejectscore) != null ? `, ${text(data.domain.rejectscore)} is rejected` : ""}.</div>}
    </div>
  );
}

/* ---------- logs ---------- */
export function LogView({ data, pkg }: { data: unknown; pkg?: Pkg }) {
  if (!isObj(data) || typeof data.access_log !== "string") return null;
  const r = analyseLog(data.access_log);
  const err = typeof data.error_log === "string" ? data.error_log.trim() : "";
  const noErr = !err || /^no error log/i.test(err);
  return (
    <div className="stack">
      {r.lines === 0 ? <div className="faint">20i returned no access log lines for this package yet.</div> : <>
        <div className="grid g4">
          <Stat label="Requests in the log" value={count(r.lines)} note={r.from && r.to ? `${UK(r.from)} to ${UK(r.to)}` : undefined} />
          <Stat label="Login page hits" value={count(r.loginHits)} tone={r.loginHits >= 50 ? "red" : r.loginHits >= 10 ? "amber" : undefined} note="wp-login, xmlrpc, admin pages" />
          <Stat label="Probes for sensitive files" value={count(r.probeHits)} tone={r.probeHits >= 10 ? "red" : r.probeHits > 0 ? "amber" : undefined} note=".env, .git, backups, shells" />
          <Stat label="Errors" value={count(r.status.server)} tone={r.status.server > 0 ? "amber" : undefined} note={`${count(r.status.notFound)} not found · ${count(r.status.refused)} refused`} />
        </div>
        <div className="card">
          <div className="card-head"><span className="h2">Suspicious visitors</span><span className="faint" style={{ fontSize: 12 }}>addresses behaving like an attack in this log</span></div>
          {r.suspects.length === 0 ? <div className="row" style={{ gap: 8, color: "var(--green)" }}><ShieldCheck size={18} /> Nothing in this log looks like an attack.</div> : (
            <table className="table"><thead><tr><th>Address</th><th>Why</th><th className="num">Requests</th><th>Identifies as</th><th /></tr></thead><tbody>
              {r.suspects.map((v) => <tr key={v.ip}><td className="mono">{v.ip}</td><td><span className="pill red">{v.why}</span></td><td className="num">{v.hits}</td><td className="faint" style={{ fontSize: 12, maxWidth: 320 }}>{v.agent}</td><td style={{ textAlign: "right" }}>{pkg && <AskChange kind="block_ip" packageId={pkg.id} site={pkg.name} value={v.ip} label="Block" />}</td></tr>)}
            </tbody></table>)}
          {r.suspects.length > 0 && <p className="faint" style={{ fontSize: 12.5, marginBottom: 0 }}>Block stops that address reaching this site. Blocked addresses are listed on the Security tab, where they can be unblocked.</p>}
        </div>
        <div className="grid g2" style={{ alignItems: "start" }}>
          <div className="card"><div className="card-head"><span className="h2">Busiest visitors</span><span className="faint" style={{ fontSize: 12 }}>{count(r.bots)} of {count(r.lines)} requests are from bots</span></div>
            <table className="table"><thead><tr><th>Address</th><th className="num">Requests</th><th>Identifies as</th></tr></thead><tbody>{r.visitors.slice(0, 8).map((v) => <tr key={v.ip}><td className="mono">{v.ip}</td><td className="num">{v.hits}</td><td className="faint" style={{ fontSize: 12 }}>{v.bot ? <span className="pill" style={{ marginRight: 6 }}>bot</span> : null}{v.agent.slice(0, 60)}</td></tr>)}</tbody></table></div>
          <div className="stack">
            <div className="card"><div className="card-head"><span className="h2">Most requested</span></div>
              <table className="table"><tbody>{r.paths.slice(0, 8).map(([p, n]) => <tr key={p}><td className="mono" style={{ wordBreak: "break-all", fontSize: 12.5 }}>{p}</td><td className="num">{n}</td></tr>)}</tbody></table></div>
            {r.probes.length > 0 && <div className="card"><div className="card-head"><span className="h2">Doors being tried</span></div>
              <table className="table"><tbody>{r.probes.map(([p, n]) => <tr key={p}><td className="mono" style={{ wordBreak: "break-all", fontSize: 12.5 }}>{p}</td><td className="num">{n}</td></tr>)}</tbody></table></div>}
          </div>
        </div>
      </>}
      <div className="card"><div className="card-head"><span className="h2">Error log</span></div>
        {noErr ? <div className="faint">No errors logged.</div> : <pre className="mono" style={{ fontSize: 11.5, whiteSpace: "pre-wrap", wordBreak: "break-word", maxHeight: 320, overflow: "auto", margin: 0 }}>{err.slice(-12000)}</pre>}</div>
      <details className="card"><summary className="h2" style={{ cursor: "pointer" }}>Full access log</summary>
        <pre className="mono" style={{ fontSize: 11, whiteSpace: "pre-wrap", wordBreak: "break-all", maxHeight: 480, overflow: "auto", margin: "12px 0 0" }}>{data.access_log.slice(-60000)}</pre></details>
    </div>
  );
}

/* ---------- domains and account ---------- */
export function DnsTable({ data }: { data: unknown }) {
  const list = rows(isObj(data) ? data.records : data);
  if (!list.length || !list.some((r) => "type" in r && "host" in r)) return null;
  const value = (r: Record<string, unknown>) => text(r.ip ?? r.ipv6 ?? r.target ?? r.txt ?? r.value ?? r.data ?? "");
  const ORDER = ["A", "AAAA", "CNAME", "MX", "TXT", "SRV", "CAA", "NS"];
  const shown = list.filter((r) => r.type !== "SOA").sort((a, b) => (ORDER.indexOf(text(a.type)) + 1 || 99) - (ORDER.indexOf(text(b.type)) + 1 || 99) || text(a.host).localeCompare(text(b.host)));
  const what: Record<string, string> = { A: "website address", AAAA: "website address (IPv6)", CNAME: "points to another name", MX: "where email is delivered", TXT: "text (email rules, verification)", NS: "nameserver", SRV: "service", CAA: "who may issue certificates" };
  return (
    <table className="table"><thead><tr><th>Name</th><th>Type</th><th>Value</th><th className="num">Priority</th></tr></thead><tbody>
      {shown.map((r, i) => <tr key={i}><td className="mono">{text(r.host)}</td><td><span className="pill" title={what[text(r.type)] ?? ""}>{text(r.type)}</span></td><td className="mono" style={{ wordBreak: "break-all", fontSize: 12.5 }}>{value(r)}</td><td className="num">{r.pri != null ? text(r.pri) : ""}</td></tr>)}
    </tbody></table>
  );
}
export function TypesTable({ data }: { data: unknown }) {
  const list = rows(data);
  if (!list.length || !list.some((t) => "label" in t)) return null;
  return <table className="table"><thead><tr><th>Plan</th><th>Platform</th><th className="num">20i number</th></tr></thead><tbody>{list.map((t, i) => <tr key={i}><td>{text(t.label)}</td><td className="muted">{text(t.platform)}</td><td className="num mono">{text(t.id)}</td></tr>)}</tbody></table>;
}
export function Fallback({ data }: { data: unknown }) { return <JsonView data={data} />; }
