import Link from "next/link";
import { desc, inArray } from "drizzle-orm";
import { ArrowLeft, ExternalLink, ShieldCheck } from "lucide-react";
import { db, t } from "@/db";
import type { SiteChange } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { getSecret } from "@/lib/secrets";
import { ACTIVE, KINDS } from "@/lib/maintenance";
import { PageHead } from "@/components/ui";
import { Act } from "@/components/Act";
import { ApproveButton, AutoRefresh, OwnBackupForm, ScanAll } from "@/components/MaintenanceBits";
import { dismiss } from "@/actions/maintenance";
import { ago } from "@/lib/format";

const UK = (d: Date) => d.toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" });
const RISK: Record<string, [string, string]> = { low: ["", "low risk"], medium: ["amber", "some risk"], high: ["red", "higher risk"] };
const STEP: Record<string, string> = { queued: "starting", backing_up: "taking the backup", applying: "making the change", checking: "checking the site" };
const php = (p: string | null) => { const m = p?.match(/(\d)\.?(\d)/); return m ? `${m[1]}.${m[2]}` : ""; };

function Log({ c }: { c: SiteChange }) {
  if (!c.log.length) return null;
  return <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 12.5 }} className="faint">{c.log.map((l, i) => <li key={i}><span className="mono" style={{ fontSize: 11.5 }}>{new Date(l.at).toLocaleTimeString("en-GB", { timeZone: "Europe/London" })}</span> {l.text}</li>)}</ul>;
}

export default async function MaintenancePage() {
  const user = await requireUser("hosting");
  if (!(await getSecret("TWENTYI_API_KEY"))) return (<><PageHead eyebrow="20i" title="Site maintenance" /><div className="card empty">Connect 20i in <Link href="/settings" style={{ textDecoration: "underline" }}>Settings, Connections</Link> first.</div></>);
  const owner = user.role === "OWNER";
  const [open, recent, snaps] = await Promise.all([
    db.select().from(t.siteChanges).where(inArray(t.siteChanges.status, ["proposed", "blocked", ...ACTIVE])).orderBy(desc(t.siteChanges.createdAt)),
    db.select().from(t.siteChanges).where(inArray(t.siteChanges.status, ["done", "failed", "dismissed"])).orderBy(desc(t.siteChanges.finishedAt)).limit(40),
    db.select().from(t.siteSnapshots),
  ]);
  const waiting = open.filter((c) => c.status === "proposed"), running = open.filter((c) => ACTIVE.includes(c.status)), held = open.filter((c) => c.status === "blocked");
  const wp = snaps.filter((s) => s.data.wp).sort((a, b) => a.name.localeCompare(b.name));
  const dueOf = (s: (typeof snaps)[number]) => (s.data.wp?.latest ? 1 : 0) + s.data.plugins.filter((p) => p.to).length + s.data.themes.filter((p) => p.to).length;
  const totalDue = wp.reduce((a, s) => a + dueOf(s), 0), pluginDue = wp.reduce((a, s) => a + s.data.plugins.filter((p) => p.to).length, 0);
  const lastCheck = snaps.length ? new Date(Math.max(...snaps.map((s) => s.checkedAt.getTime()))) : null;
  const oldPhp = snaps.filter((s) => { const m = s.data.php?.match(/(\d)\.?(\d)/); return m && Number(m[1]) * 10 + Number(m[2]) < 82; }).length;

  return (
    <>
      {running.length > 0 && <AutoRefresh />}
      <div style={{ marginBottom: 12 }}><Link href="/hosting" className="btn ghost sm"><ArrowLeft /> All hosting</Link></div>
      <PageHead eyebrow="20i hosting" title="Site maintenance" sub="Pearl OS proposes, you approve. A backup is taken first, the change is made, then the site is checked. If a backup cannot be taken, nothing is changed."><ScanAll /></PageHead>

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="card"><div className="stat-label">Waiting for you</div><div className="stat" style={{ color: waiting.length ? "var(--amber)" : undefined }}>{waiting.length}</div><div className="faint" style={{ fontSize: 12 }}>{held.length ? `${held.length} held back: no backup` : "changes to approve"}</div></div>
        <div className="card"><div className="stat-label">Updates due</div><div className="stat">{totalDue}</div><div className="faint" style={{ fontSize: 12 }}>across {wp.length} WordPress sites</div></div>
        <div className="card"><div className="stat-label">Plugin updates</div><div className="stat">{pluginDue}</div><div className="faint" style={{ fontSize: 12 }}>done inside WordPress, see below</div></div>
        <div className="card"><div className="stat-label">Old PHP</div><div className="stat" style={{ color: oldPhp ? "var(--amber)" : undefined }}>{oldPhp}</div><div className="faint" style={{ fontSize: 12 }}>{lastCheck ? `sites checked ${ago(lastCheck)}` : "no check has run yet"}</div></div>
      </div>

      {running.length > 0 && <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head"><span className="h2">Running now</span><span className="faint" style={{ fontSize: 12 }}>this page updates by itself</span></div>
        {running.map((c) => <div key={c.id} style={{ padding: "10px 0", borderBottom: "1px solid var(--line)" }}><div className="row wrap" style={{ gap: 8 }}><b>{c.site}</b><span>{c.title}</span><span className="pill violet"><span className="dot" />{STEP[c.status] ?? c.status}</span></div><Log c={c} /></div>)}
      </div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head"><span className="h2">Waiting for your approval</span><span className="faint" style={{ fontSize: 12 }}>{owner ? "nothing is done until you approve it" : "only the owner can approve"}</span></div>
        {waiting.length === 0 && <div className="row" style={{ gap: 8, color: "var(--green)" }}><ShieldCheck size={18} /> Nothing is waiting.</div>}
        {waiting.map((c) => (
          <div key={c.id} style={{ padding: "12px 0", borderBottom: "1px solid var(--line)" }}>
            <div className="row between wrap" style={{ gap: 10, alignItems: "flex-start" }}>
              <div style={{ maxWidth: 760 }}>
                <div className="row wrap" style={{ gap: 8 }}><Link href={`/hosting/${c.packageId}`}><b>{c.site}</b></Link><span className={`pill ${RISK[c.risk]?.[0] ?? ""}`}>{RISK[c.risk]?.[1] ?? c.risk}</span><span className="faint" style={{ fontSize: 12 }}>{c.proposedBy === "system" ? "found by the daily check" : `asked for by ${c.proposedBy}`} · {ago(c.createdAt)}</span></div>
                <div style={{ fontSize: 15, margin: "4px 0" }}>{c.title}</div>
                {c.detail && <div className="faint" style={{ fontSize: 13 }}>{c.detail}</div>}
                <div className="faint" style={{ fontSize: 12.5, marginTop: 4 }}>{c.needsBackup ? "A backup is taken first. If 20i cannot take one, nothing is changed." : "No backup needed: this does not touch the site's files or database."}{KINDS[c.kind]?.checkSite ? " The site is opened before and after to confirm it still works." : ""}</div>
              </div>
              <div className="row wrap" style={{ gap: 8 }}>{owner && <ApproveButton id={c.id} needsBackup={c.needsBackup} />}{(owner || user.role === "ADMIN") && <Act action={dismiss} fields={{ id: c.id }} className="btn ghost sm">Dismiss</Act>}</div>
            </div>
          </div>
        ))}
      </div>

      {held.length > 0 && <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head"><span className="h2">Held back: no backup could be taken</span><span className="faint" style={{ fontSize: 12 }}>nothing was changed on these sites</span></div>
        {held.map((c) => (
          <div key={c.id} style={{ padding: "12px 0", borderBottom: "1px solid var(--line)" }}>
            <div className="row wrap" style={{ gap: 8 }}><Link href={`/hosting/${c.packageId}`}><b>{c.site}</b></Link><span>{c.title}</span></div>
            <div className="flash" style={{ margin: "8px 0" }}>{c.result}</div>
            {owner && <OwnBackupForm id={c.id} />}
            <div style={{ marginTop: 8 }}><Act action={dismiss} fields={{ id: c.id }} className="btn ghost sm">Dismiss</Act></div>
          </div>
        ))}
      </div>}

      <div className="card flat" style={{ padding: 6, marginBottom: 16 }}>
        <div className="card-head" style={{ padding: "10px 12px 0" }}><span className="h2">Updates due on every WordPress site</span><span className="faint" style={{ fontSize: 12 }}>{lastCheck ? `as of ${UK(lastCheck)}` : ""}</span></div>
        {wp.length === 0 ? <div className="empty">{snaps.length ? "No WordPress sites were found." : "No check has run yet. Press Check every site now."}</div> : (
          <table className="table"><thead><tr><th>Site</th><th>WordPress</th><th>Plugins</th><th>Themes</th><th>PHP</th><th>Core files</th><th /></tr></thead><tbody>
            {[...wp].sort((a, b) => dueOf(b) - dueOf(a)).map((s) => { const pd = s.data.plugins.filter((p) => p.to), td = s.data.themes.filter((p) => p.to), bad = s.data.coreChanged.length + s.data.coreExtra.length; const base = (s.data.url ?? `https://${s.name}`).replace(/\/$/, ""); return (
              <tr key={s.packageId}>
                <td><Link href={`/hosting/${s.packageId}?tab=wordpress`}><b>{s.name}</b></Link></td>
                <td>{s.data.wp!.latest ? <span className="pill amber">{s.data.wp!.current} to {s.data.wp!.latest}</span> : <span className="faint">{s.data.wp!.current} · current</span>}</td>
                <td>{pd.length ? <span className="pill amber" title={pd.map((p) => `${p.title} ${p.version} to ${p.to}`).join("\n")}>{pd.length} of {s.data.plugins.length}</span> : <span className="faint">{s.data.plugins.length} · current</span>}{pd.length > 0 && <div className="faint" style={{ fontSize: 11.5, maxWidth: 260 }}>{pd.slice(0, 3).map((p) => p.title).join(", ")}{pd.length > 3 ? ` and ${pd.length - 3} more` : ""}</div>}</td>
                <td>{td.length ? <span className="pill amber" title={td.map((p) => p.title).join("\n")}>{td.length} of {s.data.themes.length}</span> : <span className="faint">current</span>}</td>
                <td>{(() => { const v = php(s.data.php); const old = v && Number(v) < 8.2; return v ? <span className={`pill ${old ? "red" : ""}`}>{v}</span> : null; })()}</td>
                <td>{bad ? <span className="pill red">{bad} differ</span> : <span className="faint">match</span>}</td>
                <td>{(pd.length > 0 || td.length > 0) && <a className="btn ghost sm" href={`${base}/wp-admin/update-core.php`} target="_blank" rel="noreferrer"><ExternalLink /> Update in WordPress</a>}</td>
              </tr>); })}
          </tbody></table>
        )}
        <p className="faint" style={{ fontSize: 12.5, padding: "0 12px 10px" }}>WordPress itself, core file repair, PHP version and Force HTTPS can be changed from here after your approval. 20i gives no way to update a plugin or theme from outside, so those are done inside WordPress with the button on the right. Unused plugins and themes can be removed from a site&apos;s WordPress tab.</p>
      </div>

      <div className="card">
        <div className="card-head"><span className="h2">History</span><span className="faint" style={{ fontSize: 12 }}>the last 40 changes</span></div>
        {recent.length === 0 && <div className="faint">Nothing has been done yet.</div>}
        {recent.map((c) => (
          <details key={c.id} style={{ padding: "9px 0", borderBottom: "1px solid var(--line)" }}>
            <summary style={{ cursor: "pointer" }}><span className={`pill ${c.status === "done" ? "green" : c.status === "failed" ? "red" : ""}`} style={{ marginRight: 8 }}>{c.status}</span><b>{c.site}</b> {c.title} <span className="faint" style={{ fontSize: 12 }}>{c.finishedAt ? UK(c.finishedAt) : ""}{c.backupMethod ? ` · backup: ${c.backupMethod}` : ""}</span></summary>
            {c.result && <div style={{ fontSize: 13, marginTop: 6 }}>{c.result}</div>}<Log c={c} />
          </details>
        ))}
      </div>
    </>
  );
}
