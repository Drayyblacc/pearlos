import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, RefreshCw, Activity, Wrench } from "lucide-react";
import { db, t } from "@/db";
import { and, desc, eq } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { getSecret } from "@/lib/secrets";
import { PACKAGE_PARTS, packageMail, packageTab, read, safeId, type PackageTab, type Part } from "@/lib/twentyi";
import { PageHead } from "@/components/ui";
import { PartCard, Raw } from "@/components/JsonView";
import * as V from "@/components/HostingViews";
import { ScanButton } from "@/components/ScanButton";
import { MalwareFix, QuarantineList } from "@/components/MalwareFix";
import { ago } from "@/lib/format";

const TABS: [PackageTab, string][] = [["overview", "Overview"], ["usage", "Usage"], ["security", "Security"], ["wordpress", "WordPress"], ["software", "Software and data"], ["email", "Email"], ["logs", "Logs"]];
// what each part is, in plain words
const TITLES: Record<string, [string, string?]> = {
  package: ["Package"], web: ["Server and addresses"], limits: ["What this plan allows"], stackUsers: ["People with a control panel login"], documentRoots: ["Folders each name is served from"],
  usage: ["Disk and bandwidth used"], bandwidth: ["Bandwidth and visits"], cdn: ["CDN traffic"],
  malwareScan: ["Malware scan", "20i's own scan of the files on the server"], malwareReport: ["Latest malware report"], vulnerabilities: ["Known weaknesses in installed software", "from 20i's vulnerability scanner"], forceSsl: ["Force HTTPS"], certificates: ["SSL certificates"], blockedIps: ["Blocked IP addresses"], blockedCountries: ["Blocked countries"], maintenance: ["Maintenance mode"], hotlinking: ["Hotlink protection"],
  installed: ["Is WordPress installed"], version: ["WordPress version"], checksum: ["Core files check", "compares WordPress's own files with the official ones"], plugins: ["Plugins"], themes: ["Themes"], users: ["WordPress users"], admins: ["WordPress administrators"], settings: ["WordPress settings"],
  php: ["PHP version"], applications: ["Installed applications"], cache: ["How long browsers keep files"], databases: ["Databases"], subdomains: ["Subdomains"], redirects: ["Redirects"], tasks: ["Scheduled tasks (cron)"], indexing: ["Directory listing"],
  logs: ["Access and error logs"],
};
const WIDE = new Set(["plugins", "themes", "users", "admins", "databases", "web", "certificates", "malwareReport", "limits", "redirects"]);
// purpose built displays for the parts whose layout is known; anything they do not recognise falls back to the plain view
const VIEWS: Record<string, (d: unknown, pkg: V.Pkg) => React.ReactNode> = {
  package: (d) => V.PackageSummary({ data: d }), web: (d) => V.WebSummary({ data: d }), limits: (d) => V.LimitsSummary({ data: d }),
  usage: (d) => V.UsageStats({ data: d }), bandwidth: (d) => V.TrafficCharts({ data: d }), cdn: (d) => V.CdnCharts({ data: d }),
  malwareScan: (d) => V.MalwareView({ data: d }), forceSsl: (d) => V.ForceSsl({ data: d }), blockedIps: (d, pkg) => V.BlockedIps({ data: d, pkg }), certificates: (d) => V.CertTable({ data: d }), maintenance: (d) => V.MaintenanceView({ data: d }),
  version: (d) => V.WpVersion({ data: d }), checksum: (d) => V.WpChecksum({ data: d }), plugins: (d, pkg) => V.WpItems({ data: d, kind: "plugin", pkg }), themes: (d, pkg) => V.WpItems({ data: d, kind: "theme", pkg }),
  php: (d) => V.PhpView({ data: d }), cache: (d) => V.CacheView({ data: d }), redirects: (d) => V.RedirectsView({ data: d }), indexing: (d) => V.IndexingView({ data: d }), databases: (d) => V.DatabasesView({ data: d }),
  logs: (d, pkg) => V.LogView({ data: d, pkg }),
};
// these are shown as their own blocks of cards and charts, not inside one card
const BARE = new Set(["usage", "bandwidth", "cdn", "logs"]);

const hasMail = (d: unknown) => { const o = (d && typeof d === "object" ? d : {}) as Record<string, unknown>; return ["mailbox", "forward", "catchall"].some((k) => Array.isArray(o[k]) && (o[k] as unknown[]).length > 0); };

export default async function PackagePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; fresh?: string }> }) {
  const user = await requireUser("hosting");
  const { id: raw } = await params; const sp = await searchParams;
  const id = safeId(raw);
  if (!id || !(await getSecret("TWENTYI_API_KEY"))) notFound();
  const tab = (TABS.find(([k]) => k === sp.tab)?.[0] ?? "overview") as PackageTab;
  const fresh = sp.fresh === "1";

  const pkgPart = await read(`/package/${id}`, fresh && tab === "overview");
  const pkg = (pkgPart.ok && pkgPart.data && typeof pkgPart.data === "object" && !Array.isArray(pkgPart.data) ? pkgPart.data : {}) as Record<string, unknown>;
  const name = String(pkg.name ?? id);
  const names = Array.isArray(pkg.names) ? pkg.names.map(String) : pkg.name ? [String(pkg.name)] : [];
  const parts = await packageTab(id, tab, fresh) as Record<string, Part>;
  const mail = tab === "email" ? await packageMail(id, names, fresh) : [];
  const hosts = names.map((n) => n.replace(/^www\./, "").toLowerCase());
  const monitor = hosts.length ? (await db.select().from(t.monitors)).find((m) => { try { return hosts.includes(new URL(m.url).hostname.replace(/^www\./, "").toLowerCase()); } catch { return false; } }) : undefined;
  const held = tab === "security" ? await db.select().from(t.quarantine).where(and(eq(t.quarantine.packageId, id), eq(t.quarantine.status, "held"))).orderBy(desc(t.quarantine.createdAt)) : [];
  const oldest = Math.min(...Object.values(parts).map((p) => p.at), Date.now());
  const keys = Object.keys(PACKAGE_PARTS[tab]).filter((k) => !(tab === "overview" && k === "package"));
  const allMissing = keys.length > 0 && keys.every((k) => parts[k].missing);

  return (
    <>
      <div style={{ marginBottom: 12 }}><Link href="/hosting" className="btn ghost sm"><ArrowLeft /> All hosting</Link></div>
      <PageHead eyebrow={`20i hosting${pkg.packageTypeName ? ` · ${pkg.packageTypeName}` : ""}`} title={name} sub={names.filter((n) => n !== name).slice(0, 6).join(", ") || undefined}>
        {pkg.enabled === false ? <span className="pill red">disabled</span> : pkgPart.ok ? <span className="pill green">active</span> : null}
        {monitor && <Link href={`/monitors/${monitor.id}`} className="btn"><Activity /> Monitoring{monitor.status === "down" ? ": down" : monitor.grade ? ` · grade ${monitor.grade}` : ""}</Link>}
        <Link href="/hosting/maintenance" className="btn"><Wrench /> Maintenance</Link>
        <Link href={`/hosting/${id}?tab=${tab}&fresh=1`} className="btn" prefetch={false}><RefreshCw /> Refresh from 20i</Link>
      </PageHead>
      {!pkgPart.ok && <div className="flash">Could not read this package from 20i: {pkgPart.error}</div>}

      <div className="row between wrap" style={{ marginBottom: 16, gap: 10 }}>
        <div className="seg" style={{ flexWrap: "wrap" }}>{TABS.map(([k, label]) => <Link key={k} href={`/hosting/${id}?tab=${k}`} className={k === tab ? "on" : ""}>{label}</Link>)}</div>
        <span className="faint" style={{ fontSize: 12 }}>Read from 20i {ago(new Date(oldest))}. Passwords and keys are never shown.</span>
      </div>

      {tab === "overview" && pkgPart.ok && <div style={{ marginBottom: 16 }}><PartCard title="Package" part={pkgPart} view={VIEWS.package(pkgPart.data, { id, name })} /></div>}
      {allMissing && tab === "wordpress" && <div className="card empty">20i reports no WordPress details for this package. It is probably not a WordPress site.</div>}
      {!(allMissing && tab === "wordpress") && (
        <div className="grid g2" style={{ alignItems: "start" }}>
          {keys.map((k) => {
            const p = parts[k], view = p.ok ? VIEWS[k]?.(p.data, { id, name }) : null;
            if (BARE.has(k) && view) return <div key={k} style={{ gridColumn: "1 / -1" }}>{view}<Raw data={p.data} /></div>;
            return (
              <div key={k} style={WIDE.has(k) || BARE.has(k) ? { gridColumn: "1 / -1" } : undefined}>
                <PartCard title={TITLES[k]?.[0] ?? k} note={TITLES[k]?.[1]} part={p} view={view}>{k === "malwareScan" && <><ScanButton id={id} name={name} /><MalwareFix id={id} name={name} /></>}</PartCard>
              </div>
            );
          })}
        </div>
      )}
      {tab === "security" && held.length > 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><span className="h2">Quarantine</span><span className="pill amber">{held.length} held</span></div>
          <QuarantineList owner={user.role === "OWNER"} items={held.map((q) => ({ id: q.id, path: q.path, signature: q.signature, size: q.size, signs: q.signs, when: ago(q.createdAt), by: q.movedBy }))} />
        </div>
      )}
      {tab === "email" && (
        <div className="stack">
          {mail.length === 0 && <div className="card empty">No domain names on this package to look up mail for.</div>}
          {mail.filter((m) => hasMail(m.part.data) || !m.part.ok).map((m) => <PartCard key={m.domain} title={`Mail for ${m.domain}`} part={m.part} view={m.part.ok ? V.MailView({ data: m.part.data, domain: m.domain }) : undefined} />)}
          {mail.some((m) => m.part.ok && !hasMail(m.part.data)) && <div className="card faint">No mailboxes or forwarders on: {mail.filter((m) => m.part.ok && !hasMail(m.part.data)).map((m) => m.domain).join(", ")}</div>}
        </div>
      )}
      {tab === "logs" && <p className="faint" style={{ marginTop: 12 }}>These are the logs kept by the server, the most recent lines 20i holds. This is where repeated login attempts, probing and errors show up, which monitoring from outside cannot see. They are checked for you every six hours.</p>}
    </>
  );
}
