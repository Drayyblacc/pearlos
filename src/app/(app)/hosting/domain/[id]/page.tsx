import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getSecret } from "@/lib/secrets";
import { domainParts, listDomains, listHosting, safeId } from "@/lib/twentyi";
import { PageHead } from "@/components/ui";
import { PartCard } from "@/components/JsonView";
import { DnsTable } from "@/components/HostingViews";
import { date } from "@/lib/format";

export default async function DomainPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ fresh?: string }> }) {
  await requireUser("hosting");
  const { id: raw } = await params; const fresh = (await searchParams).fresh === "1";
  const id = safeId(raw);
  if (!id || !(await getSecret("TWENTYI_API_KEY"))) notFound();
  const [domains, hosting] = await Promise.all([listDomains().catch(() => []), listHosting().catch(() => [])]);
  const d = domains.find((x) => x.id === id);
  const pkg = d ? hosting.find((h) => h.name === d.name || h.names.includes(d.name) || h.names.includes(`www.${d.name}`)) : undefined;
  const parts = await domainParts(id, pkg?.id ?? null, fresh);
  const days = d?.expiry ? Math.ceil((d.expiry.getTime() - Date.now()) / 864e5) : null;
  return (
    <>
      <div style={{ marginBottom: 12 }}><Link href="/hosting" className="btn ghost sm"><ArrowLeft /> All hosting</Link></div>
      <PageHead eyebrow="20i domain" title={d?.name ?? id} sub={d?.expiry ? `Registered until ${date(d.expiry)}` : undefined}>
        {days != null && <span className={`pill ${days < 0 ? "red" : days <= 30 ? "amber" : "green"}`}>{days < 0 ? "expired" : `${days} days left`}</span>}
        {pkg && <Link href={`/hosting/${pkg.id}`} className="btn">Hosting package</Link>}
        <Link href={`/hosting/domain/${id}?fresh=1`} className="btn" prefetch={false}><RefreshCw /> Refresh from 20i</Link>
      </PageHead>
      <div className="stack">
        <PartCard title="DNS records" note="where the website and email for this domain point" part={parts.dns} view={parts.dns.ok ? DnsTable({ data: parts.dns.data }) : undefined} />
        <div className="grid g2" style={{ alignItems: "start" }}>
          <PartCard title="Nameservers" part={parts.nameservers} />
          <PartCard title="Expiry at the registry" part={parts.expiry} />
          <PartCard title="Privacy" part={parts.privacy} />
          <PartCard title="Transfer in progress" part={parts.transfer} />
        </div>
        <PartCard title="WHOIS" note="the public record for this domain" part={parts.whois} view={parts.whois.ok && typeof parts.whois.data === "string" ? <pre className="mono" style={{ fontSize: 12, whiteSpace: "pre-wrap", margin: 0, maxHeight: 360, overflow: "auto" }}>{parts.whois.data.trim()}</pre> : undefined} />
        <PartCard title="Registered contacts" part={parts.contacts} />
      </div>
    </>
  );
}
