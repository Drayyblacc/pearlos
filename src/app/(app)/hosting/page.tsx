import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getSecret } from "@/lib/secrets";
import { listDomains, listHosting, type Domain, type Hosting } from "@/lib/twentyi";
import { PageHead } from "@/components/ui";
import { date } from "@/lib/format";

export default async function HostingPage() {
  await requireUser("hosting");
  if (!(await getSecret("TWENTYI_API_KEY"))) {
    return (<><PageHead eyebrow="20i" title="Hosting and domains" /><div className="card empty">Connect 20i in <Link href="/settings" style={{ textDecoration: "underline" }}>Settings, Connections</Link> to see your hosting packages and domains here.</div></>);
  }
  let hosting: Hosting[] = [], domains: Domain[] = [], failed = "";
  try { [hosting, domains] = await Promise.all([listHosting(), listDomains()]); } catch (e) { failed = (e as Error).message; }
  domains.sort((a, b) => (a.expiry?.getTime() ?? Infinity) - (b.expiry?.getTime() ?? Infinity));
  const days = (d: Date | null) => (d ? Math.ceil((d.getTime() - Date.now()) / 864e5) : null);
  return (
    <>
      <PageHead eyebrow="20i reseller" title="Hosting and domains" sub={`${hosting.length} hosting packages, ${domains.length} domains. Read only: changes are made in the 20i panel.`} />
      {failed && <div className="flash">Could not reach 20i: {failed}</div>}
      <div className="grid g2">
        <div className="card flat" style={{ padding: 6 }}>
          <div className="card-head" style={{ padding: "10px 12px 0" }}><span className="h2">Domains by expiry</span></div>
          <table className="table"><thead><tr><th>Domain</th><th>Expires</th><th className="num">Days</th></tr></thead><tbody>
            {domains.length === 0 && <tr><td colSpan={3} className="empty">No domains.</td></tr>}
            {domains.map((d) => { const n = days(d.expiry); return (
              <tr key={d.id || d.name}><td>{d.name}</td><td className="muted">{d.expiry ? date(d.expiry) : "unknown"}</td>
                <td className="num">{n == null ? "" : <span className={`pill ${n < 0 ? "red" : n <= 30 ? "amber" : ""}`}>{n < 0 ? "expired" : n}</span>}</td></tr>); })}
          </tbody></table>
        </div>
        <div className="card flat" style={{ padding: 6 }}>
          <div className="card-head" style={{ padding: "10px 12px 0" }}><span className="h2">Hosting packages</span></div>
          <table className="table"><thead><tr><th>Site</th><th>Type</th><th>Status</th></tr></thead><tbody>
            {hosting.length === 0 && <tr><td colSpan={3} className="empty">No packages.</td></tr>}
            {hosting.map((h) => <tr key={h.id || h.name}><td>{h.name}</td><td className="muted">{h.type}</td><td>{h.enabled === false ? <span className="pill red">disabled</span> : <span className="pill green">active</span>}</td></tr>)}
          </tbody></table>
        </div>
      </div>
    </>
  );
}
