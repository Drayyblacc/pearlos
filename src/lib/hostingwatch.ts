import "server-only";
import { db, t } from "@/db";
import { getSecret } from "./secrets";
import { analyseLog, listHosting, malwareOf, read } from "./twentyi";
import { closeIncident, openIncident } from "./monitoring";
import { propose } from "./maintenance";

const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };

/**
 * Every six hours: asks 20i about each hosting package that is also monitored.
 * A malware finding is a serious incident and is sent as an alert. An address hammering the login page or probing
 * for sensitive files is recorded on the site's monitoring page; it closes by itself when the log is quiet again.
 * This is the view from inside the server, which checking the site from outside cannot give.
 */
export async function runHostingWatch() {
  if (!(await getSecret("TWENTYI_API_KEY"))) return "20i is not connected";
  const [hosting, monitors] = await Promise.all([listHosting(), db.select().from(t.monitors)]);
  const pairs = hosting.filter((h) => h.id && h.enabled !== false).map((h) => {
    const names = [h.name, ...h.names].map((n) => n.replace(/^www\./, "").toLowerCase());
    return { h, m: monitors.find((x) => names.includes(host(x.url))) };
  }).filter((p): p is { h: typeof p.h; m: NonNullable<typeof p.m> } => !!p.m);
  let infected = 0, attacked = 0, checked = 0;
  for (let i = 0; i < pairs.length; i += 4) {
    await Promise.all(pairs.slice(i, i + 4).map(async ({ h, m }) => {
      const [scan, logs] = await Promise.all([read(`/package/${h.id}/web/malwareScan`, true), read(`/package/${h.id}/web/logs`, true)]);
      if (scan.ok) {
        checked++;
        const mw = malwareOf(scan.data);
        if (mw?.infected) {
          infected++;
          await openIncident(m, { key: "malware", kind: "malware", severity: "critical", title: `20i found malware: ${mw.files.length || "some"} infected file${mw.files.length === 1 ? "" : "s"}`, detail: `${mw.files.slice(0, 12).join(", ")}${mw.files.length > 12 ? ` and ${mw.files.length - 12} more` : ""}. Open Hosting, ${h.name}, Security in Pearl OS for the full list. Restore a clean backup or remove the files, then change the WordPress, FTP and database passwords.` });
        } else if (mw) await closeIncident(m.id, "malware");
      }
      const log = logs.ok && logs.data && typeof logs.data === "object" ? (logs.data as Record<string, unknown>).access_log : null;
      if (typeof log === "string") {
        const r = analyseLog(log);
        const bad = r.suspects.filter((s) => s.loginPosts >= 30 || s.probes >= 10 || s.notFound >= 60);
        if (bad.length) {
          attacked++;
          await openIncident(m, { key: "attack", kind: "attack", severity: "warning", title: `Attack traffic in the server log from ${bad.length} address${bad.length === 1 ? "" : "es"}`, detail: `${bad.slice(0, 6).map((s) => `${s.ip}: ${s.why}`).join("; ")}. The site is still answering. Block them in 20i (Manage Hosting, Block Visitors) if it continues. Details: Hosting, ${h.name}, Logs.` });
          // the worst offenders are put forward to be blocked; nothing is blocked until it is approved
          for (const s of bad.slice(0, 3)) await propose({ packageId: h.id, site: h.name, kind: "block_ip", key: s.ip, risk: "low", title: `Block ${s.ip}`, detail: `Seen in the server log: ${s.why}. Identifies as "${s.agent}". Blocking stops this address reaching the site and is undone with one click.`, params: { ip: s.ip } });
        } else if (r.lines > 0) await closeIncident(m.id, "attack");
      }
    }));
  }
  return `${checked} of ${pairs.length} packages checked with 20i: ${infected} with malware, ${attacked} with attack traffic in their logs`;
}
