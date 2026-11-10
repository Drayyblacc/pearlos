import Link from "next/link";
import { Wrench } from "lucide-react";
import { waitingCount } from "@/lib/maintenance";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { getSecret } from "@/lib/secrets";
import { accountParts, listDomains, listHosting, type Domain, type Hosting } from "@/lib/twentyi";
import { PageHead } from "@/components/ui";
import { PartCard } from "@/components/JsonView";
import { TypesTable } from "@/components/HostingViews";
import { date } from "@/lib/format";

const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };

export default async function HostingPage() {
  await requireUser("hosting");
  if (!(await getSecret("TWENTYI_API_KEY"))) {
    return (<><PageHead eyebrow="20i" title="Hosting and domains" /><div className="card empty">Connect 20i in <Link href="/settings" style={{ textDecoration: "underline" }}>Settings, Connections</Link> to see your hosting packages and domains here.</div></>);
  }
  let hosting: Hosting[] = [], domains: Domain[] = [], failed = "";
  try { [hosting, domains] = await Promise.all([listHosting(), listDomains()]); } catch (e) { failed = (e as Error).message; }
  const [account, monitors, waitingN] = await Promise.all([accountParts(), db.select().from(t.monitors), waitingCount()]);
  domains.sort((a, b) => (a.expiry?.getTime() ?? Infinity) - (b.expiry?.getTime() ?? Infinity));
  hosting.sort((a, b) => a.name.localeCompare(b.name));
  const days = (d: Date | null) => (d ? Math.ceil((d.getTime() - Date.now()) / 864e5) : null);
  const monitorOf = (h: Hosting) => { const names = [h.name, ...h.names].map((n) => n.replace(/^www\./, "").toLowerCase()); return monitors.find((m) => names.includes(host(m.url))); };
  // StackCP users: 20i sends who they are and a map of what each may open
  const su = (account.users.ok && account.users.data && typeof account.users.data === "object" ? account.users.data : {}) as { contact?: Record<string, unknown>; grant_map?: Record<string, Record<string, unknown>> };
  const grants = su.grant_map && typeof su.grant_map === "object" ? su.grant_map : {};
  const people = Object.entries(grants).map(([uid, g]) => {
    const c = ((su.contact as Record<string, unknown> | undefined)?.[uid] ?? (Object.keys(grants).length === 1 ? su.contact : null) ?? {}) as Record<string, unknown>;
    const k = Object.keys(g ?? {});
    return { id: uid, name: String(c.person_name ?? c.name ?? [c.firstName, c.lastName].filter(Boolean).join(" ") ?? ""), email: String(c.email ?? ""), packages: k.filter((x) => x.startsWith("package:")).length, domains: k.filter((x) => x.startsWith("domain:")).length };
  });
  const soon = domains.filter((d) => { const n = days(d.expiry); return n != null && n >= 0 && n <= 30; }).length;
  const expired = domains.filter((d) => { const n = days(d.expiry); return n != null && n < 0; }).length;
  const off = hosting.filter((h) => h.enabled === false).length;
  const watched = hosting.filter((h) => monitorOf(h)).length;
  return (
    <>
      <PageHead eyebrow="20i reseller" title="Hosting and domains" sub={`${hosting.length} hosting packages, ${domains.length} domains. Click any of them for everything 20i knows about it. Changes are only made from Maintenance, after you approve them.`}>
        <Link href="/hosting/maintenance" className="btn primary"><Wrench /> Maintenance{waitingN ? ` · ${waitingN} waiting` : ""}</Link>
      </PageHead>
      {failed && <div className="flash">Could not reach 20i: {failed}</div>}
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="card"><div className="stat-label">Hosting packages</div><div className="stat">{hosting.length}</div><div className="faint" style={{ fontSize: 12 }}>{off ? `${off} disabled` : "all active"}</div></div>
        <div className="card"><div className="stat-label">Domains</div><div className="stat">{domains.length}</div><div className="faint" style={{ fontSize: 12 }}>{expired ? `${expired} expired` : "none expired"}</div></div>
        <div className="card"><div className="stat-label">Renew within 30 days</div><div className="stat" style={{ color: soon ? "var(--amber)" : undefined }}>{soon}</div><div className="faint" style={{ fontSize: 12 }}>{soon ? "see the list below" : "nothing due"}</div></div>
        <div className="card"><div className="stat-label">Monitored</div><div className="stat">{watched}</div><div className="faint" style={{ fontSize: 12 }}>of {hosting.length} packages{watched < hosting.length ? ". Add the rest in Monitoring" : ""}</div></div>
      </div>
      <div className="card flat" style={{ padding: 6, marginBottom: 16 }}>
        <div className="card-head" style={{ padding: "10px 12px 0" }}><span className="h2">Hosting packages</span></div>
        <table className="table"><thead><tr><th>Site</th><th>Other names</th><th>Type</th><th>Created</th><th>Status</th><th>Monitoring</th></tr></thead><tbody>
          {hosting.length === 0 && <tr><td colSpan={6} className="empty">No packages.</td></tr>}
          {hosting.map((h) => { const m = monitorOf(h); const others = h.names.filter((n) => n !== h.name && n !== `www.${h.name}`); return (
            <tr key={h.id || h.name}>
              <td>{h.id ? <Link href={`/hosting/${h.id}`}><b>{h.name}</b></Link> : h.name}</td>
              <td className="faint" style={{ fontSize: 12, maxWidth: 260 }}>{others.slice(0, 3).join(", ")}{others.length > 3 ? ` and ${others.length - 3} more` : ""}</td>
              <td className="muted">{h.type}</td><td className="muted">{h.created ? date(h.created) : ""}</td>
              <td>{h.enabled === false ? <span className="pill red">disabled</span> : <span className="pill green">active</span>}</td>
              <td>{m ? <Link href={`/monitors/${m.id}`} className="row" style={{ gap: 6 }}><span className={`pill ${m.status === "down" ? "red" : m.status === "up" ? "green" : ""}`}><span className="dot" />{m.status}</span>{m.grade && <span className="pill">{m.grade}</span>}</Link> : <span className="faint" style={{ fontSize: 12 }}>not watched</span>}</td>
            </tr>); })}
        </tbody></table>
      </div>
      <div className="grid g2" style={{ alignItems: "start" }}>
        <div className="card flat" style={{ padding: 6 }}>
          <div className="card-head" style={{ padding: "10px 12px 0" }}><span className="h2">Domains by expiry</span></div>
          <table className="table"><thead><tr><th>Domain</th><th>Expires</th><th className="num">Days</th></tr></thead><tbody>
            {domains.length === 0 && <tr><td colSpan={3} className="empty">No domains.</td></tr>}
            {domains.map((d) => { const n = days(d.expiry); return (
              <tr key={d.id || d.name}><td>{d.id ? <Link href={`/hosting/domain/${d.id}`}>{d.name}</Link> : d.name}</td><td className="muted">{d.expiry ? date(d.expiry) : "unknown"}</td>
                <td className="num">{n == null ? "" : <span className={`pill ${n < 0 ? "red" : n <= 30 ? "amber" : ""}`}>{n < 0 ? "expired" : n}</span>}</td></tr>); })}
          </tbody></table>
        </div>
        <div className="stack">
          {people.length > 0 ? (
            <div className="card flat" style={{ padding: 6 }}>
              <div className="card-head" style={{ padding: "10px 12px 0" }}><span className="h2">Control panel users</span><span className="faint" style={{ fontSize: 12 }}>StackCP logins and what each can reach</span></div>
              <table className="table"><thead><tr><th>Person</th><th>Email</th><th className="num">Sites</th><th className="num">Domains</th></tr></thead><tbody>
                {people.map((p) => <tr key={p.id}><td>{p.name || p.id}</td><td className="muted">{p.email}</td><td className="num">{p.packages}</td><td className="num">{p.domains}</td></tr>)}
              </tbody></table>
            </div>
          ) : <PartCard title="Control panel users" note="StackCP logins and what each can reach" part={account.users} />}
          <PartCard title="Cloud servers" part={account.cloud} />
          <PartCard title="Package types" note="the plans you can create packages on" part={account.types} view={account.types.ok ? TypesTable({ data: account.types.data }) : undefined} />
          <PartCard title="Package count" part={account.count} />
        </div>
      </div>
    </>
  );
}
