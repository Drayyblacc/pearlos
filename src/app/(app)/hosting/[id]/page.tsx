import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, RefreshCw, Activity } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { getSecret } from "@/lib/secrets";
import { PACKAGE_PARTS, packageMail, packageTab, read, safeId, type PackageTab, type Part } from "@/lib/twentyi";
import { PageHead } from "@/components/ui";
import { PartCard } from "@/components/JsonView";
import { ScanButton } from "@/components/ScanButton";
import { ago } from "@/lib/format";

const TABS: [PackageTab, string][] = [["overview", "Overview"], ["usage", "Usage"], ["security", "Security"], ["wordpress", "WordPress"], ["software", "Software and data"], ["email", "Email"], ["logs", "Logs"]];
// what each part is, in plain words
const TITLES: Record<string, [string, string?]> = {
  package: ["Package"], web: ["Website details"], limits: ["Limits on this package"], stackUsers: ["People with a control panel login"], documentRoots: ["Folders each domain is served from"],
  usage: ["Disk and bandwidth used"], bandwidth: ["Bandwidth and visits"], webLimits: ["Web limits"], cdn: ["CDN traffic"],
  malwareScan: ["Malware scan", "20i's own scan of the files on the server"], malwareReport: ["Latest malware report"], certificates: ["SSL certificates"], forceSsl: ["Force HTTPS"], blockedIps: ["Blocked IP addresses"], blockedCountries: ["Blocked countries"], maintenance: ["Maintenance mode"], hotlinking: ["Hotlink protection"],
  installed: ["Is WordPress installed"], version: ["WordPress version"], checksum: ["Core files check", "Whether WordPress's own files match the official ones. A mismatch can mean tampering."], plugins: ["Plugins"], themes: ["Themes"], users: ["WordPress users"], settings: ["WordPress settings"],
  php: ["PHP version"], applications: ["Installed applications"], cache: ["Cache"], databases: ["Databases"], subdomains: ["Subdomains"], redirects: ["Redirects"], tasks: ["Scheduled tasks (cron)"], indexing: ["Directory listing"],
  forwarders: ["Mail forwarders"], logs: ["Access and error logs"],
};
const WIDE = new Set(["plugins", "themes", "users", "databases", "bandwidth", "usage", "logs", "web", "certificates", "forwarders", "malwareReport"]);

export default async function PackagePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; fresh?: string }> }) {
  await requireUser("hosting");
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
  const oldest = Math.min(...Object.values(parts).map((p) => p.at), Date.now());
  const keys = Object.keys(PACKAGE_PARTS[tab]).filter((k) => !(tab === "overview" && k === "package"));
  const allMissing = keys.length > 0 && keys.every((k) => parts[k].missing);

  return (
    <>
      <div style={{ marginBottom: 12 }}><Link href="/hosting" className="btn ghost sm"><ArrowLeft /> All hosting</Link></div>
      <PageHead eyebrow={`20i hosting${pkg.packageTypeName ? ` · ${pkg.packageTypeName}` : ""}`} title={name} sub={names.filter((n) => n !== name).slice(0, 6).join(", ") || undefined}>
        {pkg.enabled === false ? <span className="pill red">disabled</span> : pkgPart.ok ? <span className="pill green">active</span> : null}
        {monitor && <Link href={`/monitors/${monitor.id}`} className="btn"><Activity /> Monitoring{monitor.status === "down" ? ": down" : monitor.grade ? ` · grade ${monitor.grade}` : ""}</Link>}
        <Link href={`/hosting/${id}?tab=${tab}&fresh=1`} className="btn" prefetch={false}><RefreshCw /> Refresh from 20i</Link>
      </PageHead>
      {!pkgPart.ok && <div className="flash">Could not read this package from 20i: {pkgPart.error}</div>}

      <div className="row between wrap" style={{ marginBottom: 16, gap: 10 }}>
        <div className="seg" style={{ flexWrap: "wrap" }}>{TABS.map(([k, label]) => <Link key={k} href={`/hosting/${id}?tab=${k}`} className={k === tab ? "on" : ""}>{label}</Link>)}</div>
        <span className="faint" style={{ fontSize: 12 }}>Read from 20i {ago(new Date(oldest))}. Passwords and keys are never shown.</span>
      </div>

      {tab === "overview" && pkgPart.ok && <div style={{ marginBottom: 16 }}><PartCard title="Package" part={pkgPart} /></div>}
      {allMissing && tab === "wordpress" && <div className="card empty">20i reports no WordPress details for this package. It is probably not a WordPress site.</div>}
      {!(allMissing && tab === "wordpress") && (
        <div className="grid g2" style={{ alignItems: "start" }}>
          {keys.map((k) => (
            <div key={k} style={WIDE.has(k) ? { gridColumn: "1 / -1" } : undefined}>
              <PartCard title={TITLES[k]?.[0] ?? k} note={TITLES[k]?.[1]} part={parts[k]}>{k === "malwareScan" && <ScanButton id={id} name={name} />}</PartCard>
            </div>
          ))}
        </div>
      )}
      {tab === "email" && (
        <div className="stack" style={{ marginTop: 16 }}>
          {mail.length === 0 && <div className="card empty">No domain names on this package to look up mail for.</div>}
          {mail.map((m) => <PartCard key={m.domain} title={`Mail for ${m.domain}`} note="mailboxes, forwarders and settings" part={m.part} />)}
        </div>
      )}
      {tab === "logs" && <p className="faint" style={{ marginTop: 12 }}>These are the logs kept by the server. This is where blocked requests, repeated login attempts and errors show up, which monitoring from outside cannot see.</p>}
    </>
  );
}
