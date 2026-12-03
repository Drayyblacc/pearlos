import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { PageHead } from "@/components/ui";
import { systemHealth } from "@/lib/system";
import { dateTime } from "@/lib/format";
import { HeartbeatForm, UpdateCheck } from "@/components/SystemForms";

export const dynamic = "force-dynamic";

type Level = "ok" | "warn" | "bad";
type Check = { level: Level; title: string; detail: string; fix?: string };
const gb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
const ago = (d: Date) => {
  const m = Math.round((Date.now() - d.getTime()) / 60000);
  return m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`;
};

export default async function System() {
  await requireUser("settings");
  const h = await systemHealth();
  const checks: Check[] = [];

  checks.push(h.ownerTwoStep
    ? { level: "ok", title: "Two step sign in is on for the owner", detail: "A stolen password alone cannot open Pearl OS." }
    : { level: "bad", title: "Two step sign in is off for the owner", detail: "The owner account opens everything here: client data, saved keys, the audit log.", fix: "Settings, Two step sign in. It takes two minutes with an authenticator app." });

  checks.push(h.pdfEngine
    ? { level: "ok", title: "Invoice PDFs can be made", detail: `Invoices are attached to their emails as PDFs, and can be downloaded, using ${h.pdfEngine}.` }
    : { level: "warn", title: "Invoice PDFs cannot be made on this server yet", detail: "There is no browser installed to make them with, so invoice emails go out without the PDF and Download PDF is switched off. Print and Save as PDF still works from your own computer.", fix: "On the server run: sudo apt install -y chromium   Then restart Pearl OS: sh scripts/server.sh restart" });
  checks.push(h.https
    ? { level: "ok", title: "The address is encrypted (https)", detail: h.address }
    : { level: "warn", title: "The address is not encrypted (http)", detail: `${h.address || "No address set"}. Over Tailscale the traffic is still protected. On plain home WiFi it is not.`, fix: "Give it an https address (Tailscale can do this for free), then run: sh scripts/server.sh address https://your-address" });

  const latest = h.backups.latest;
  const fresh = latest && Date.now() - latest.at.getTime() < 26 * 3600_000;
  checks.push(!latest
    ? { level: "bad", title: "No backup has been made yet", detail: "A backup runs every night at 03:15 while Pearl OS is running.", fix: "Settings, Backups, Back up now." }
    : fresh && h.backups.lastStatus !== "error"
      ? { level: "ok", title: `Last backup ${ago(latest.at)}`, detail: `${latest.name}, ${gb(latest.size)}. ${h.backups.count} kept on this computer.` }
      : { level: "bad", title: fresh ? "The last backup run reported a problem" : `Last backup was ${ago(latest.at)}`, detail: h.backups.lastResult || "The nightly backup has not run.", fix: "Settings, Backups, Back up now, and read what it says." });

  checks.push(h.backups.copyTo
    ? { level: h.backups.lastStatus === "error" ? "warn" : "ok", title: "Backups are copied to a second computer", detail: h.backups.copyTo }
    : { level: "warn", title: "Backups exist on this computer only", detail: "If this disk fails, the data and its backups are lost together.", fix: "Run sh scripts/backup-copy-setup.sh you@othercomputer on this server, then paste the line it prints into Settings, Backups." });

  const beat = h.heartbeat.last;
  const beatFresh = beat && Date.now() - new Date(beat.at).getTime() < 15 * 60_000;
  checks.push(!h.heartbeat.url
    ? { level: "warn", title: "Nothing will tell you if Pearl OS stops", detail: "Pearl OS watches your sites, but nobody is watching Pearl OS.", fix: "Set up the alive alarm below." }
    : beat?.ok && beatFresh
      ? { level: "ok", title: "Alive alarm is working", detail: `Last ping received ${ago(new Date(beat.at))}.` }
      : { level: "bad", title: "The alive alarm ping is not getting through", detail: beat ? `${beat.note} (${ago(new Date(beat.at))})` : "No ping has been sent yet.", fix: "Check the address below, and that this computer can reach the internet." });

  const canAlert = h.alerts.telegram || h.alerts.whatsapp || (h.alerts.email && !!h.alerts.emailTo && h.mailboxes > 0);
  checks.push(canAlert
    ? { level: "ok", title: "Alerts can reach you", detail: [h.alerts.telegram && "Telegram", h.alerts.whatsapp && "WhatsApp", h.alerts.email && h.mailboxes > 0 && `email to ${h.alerts.emailTo}`].filter(Boolean).join(", ") }
    : { level: "bad", title: "No alert can be delivered", detail: "A site going down or a failed backup would be recorded here but not sent to you.", fix: "Settings: switch on Telegram, or connect a mailbox and set the alert email." });

  checks.push(h.failed.length === 0
    ? { level: "ok", title: "All background jobs ran cleanly", detail: "Monitoring, backups, mail and the other routines." }
    : { level: "warn", title: `${h.failed.length} background job${h.failed.length === 1 ? "" : "s"} reported a problem on the last run`, detail: h.failed.map((f) => `${f.name}: ${f.result.slice(0, 140)}`).join("  |  "), fix: "Open Routines to see each one and run it again." });

  const pct = h.disk.total ? (h.disk.free / h.disk.total) * 100 : 100;
  checks.push({ level: pct < 5 ? "bad" : pct < 15 ? "warn" : "ok", title: h.disk.total ? `${gb(h.disk.free)} of disk space free` : "Disk space could not be read", detail: h.disk.total ? `${Math.round(pct)} percent free of ${gb(h.disk.total)}. The database uses ${gb(h.dbBytes)}.` : "", fix: pct < 15 ? "Free some space on this computer. A full disk stops the database." : undefined });

  const u = h.update;
  checks.push(!u || !u.connected
    ? { level: "warn", title: "Not connected to GitHub for updates", detail: "New versions have to be copied over by hand.", fix: "On this server run: sh scripts/connect-github.sh OWNER/REPOSITORY" }
    : u.behind > 0
      ? { level: "warn", title: `An update is waiting (${u.behind} change${u.behind === 1 ? "" : "s"})`, detail: `Latest: ${u.latest}. Checked ${ago(new Date(u.checkedAt))}.`, fix: "On this server run: sh scripts/server.sh update" }
      : { level: "ok", title: "Pearl OS is up to date", detail: `Checked ${ago(new Date(u.checkedAt))}.` });

  const order: Level[] = ["bad", "warn", "ok"];
  checks.sort((a, b) => order.indexOf(a.level) - order.indexOf(b.level));
  const bad = checks.filter((c) => c.level === "bad").length;
  const warn = checks.filter((c) => c.level === "warn").length;
  const Icon = { ok: CircleCheck, warn: TriangleAlert, bad: CircleAlert };
  const colour = { ok: "var(--green)", warn: "var(--amber)", bad: "var(--red)" };

  return (
    <>
      <PageHead eyebrow="Owner only" title="System" sub="Whether Pearl OS itself is healthy, safe and backed up. Anything needing your attention is listed first, with what to do about it." />
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="card"><div className="stat-label">Needs attention</div><div className="stat" style={{ color: bad ? "var(--red)" : warn ? "var(--amber)" : "var(--green)" }}>{bad + warn}</div><div className="faint" style={{ fontSize: 12 }}>{bad} urgent, {warn} to improve</div></div>
        <div className="card"><div className="stat-label">Version</div><div className="stat mono" style={{ fontSize: 20 }}>{h.version?.hash ?? "unknown"}</div><div className="faint" style={{ fontSize: 12 }}>{h.version ? dateTime(new Date(h.version.when)) : "not a git copy"}</div></div>
        <div className="card"><div className="stat-label">Running since</div><div className="stat" style={{ fontSize: 20 }}>{ago(h.startedAt)}</div><div className="faint" style={{ fontSize: 12 }}>{dateTime(h.startedAt)}</div></div>
        <div className="card"><div className="stat-label">This computer</div><div className="stat" style={{ fontSize: 20 }}>{h.host.name}</div><div className="faint" style={{ fontSize: 12 }}>{h.host.cores} cores, {gb(h.host.memFree)} of {gb(h.host.memTotal)} memory free</div></div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head"><span className="h2">Health check</span></div>
        <div className="stack" style={{ gap: 0 }}>
          {checks.map((c) => {
            const I = Icon[c.level];
            return (
              <div key={c.title} className="row" style={{ alignItems: "flex-start", gap: 12, padding: "12px 0", borderTop: "1px solid var(--line)" }}>
                <span style={{ color: colour[c.level], marginTop: 2, display: "inline-flex" }}><I size={18} /></span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{c.title}</div>
                  {c.detail && <div className="muted" style={{ fontSize: 13, marginTop: 2, overflowWrap: "anywhere" }}>{c.detail}</div>}
                  {c.fix && c.level !== "ok" && <div style={{ fontSize: 13, marginTop: 4 }}><span className="faint">What to do: </span>{c.fix}</div>}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="grid g2">
        <div className="card">
          <div className="card-head"><span className="h2">Alive alarm</span></div>
          <p className="muted" style={{ fontSize: 13.5, marginTop: 0 }}>
            Pearl OS can tell an outside watcher &quot;I am still running&quot; every five minutes. If the pings stop, because this computer lost power, its internet or crashed, the watcher messages you. Free services such as healthchecks.io do this: create a check that expects a ping every 5 minutes with 10 minutes of grace, and paste its ping address here.
          </p>
          <HeartbeatForm url={h.heartbeat.url} />
        </div>
        <div className="card">
          <div className="card-head"><span className="h2">Updates</span></div>
          <p className="muted" style={{ fontSize: 13.5, marginTop: 0 }}>
            Pearl OS looks for a newer version once a day. It never installs one by itself. To install, run <span className="mono">sh scripts/server.sh update</span> on this server: it builds the new version first and keeps the current one running if the build fails.
          </p>
          {h.version && <div className="faint" style={{ fontSize: 12.5, marginBottom: 10 }}>Running: {h.version.subject}</div>}
          <UpdateCheck />
        </div>
      </div>
    </>
  );
}
