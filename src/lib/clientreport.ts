/** The monthly report a client receives, built from plain facts. Pure: the same facts always give the same words. */

export type SiteMonth = { name: string; checks: number; okChecks: number; outages: number; longestMinutes: number; avgMs: number | null; sslDaysLeft: number | null };
export type ReportFacts = {
  company: string; contact: string; sender: string; monthName: string; // "November 2026"
  sites: SiteMonth[];
  work: string[];          // maintenance done, one line each
  backups: number;
  scans: { run: number; flagged: number };
  quarantined: number;
  queries: number;         // client questions answered
};

/** Uptime as a client reads it. Never rounds a month with an outage up to 100. */
export function uptime(s: SiteMonth): string {
  if (!s.checks) return "not measured";
  const pct = (s.okChecks / s.checks) * 100;
  if (s.okChecks === s.checks) return "100%";
  return `${Math.min(99.99, Math.floor(pct * 100) / 100).toFixed(2)}%`;
}

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const mins = (m: number) => (m < 60 ? plural(Math.max(1, Math.round(m)), "minute") : `${(m / 60).toFixed(1).replace(/\.0$/, "")} hours`);

/** Whether there is anything worth sending. A month with nothing measured and nothing done produces no report. */
export const worthSending = (f: ReportFacts) => f.sites.some((s) => s.checks >= 50) || f.work.length > 0 || f.queries > 0;

export function buildReport(f: ReportFacts): { subject: string; body: string } {
  const first = f.contact.split(" ")[0] || "there";
  const out: string[] = [`Hi ${first},`, "", `Here is what we did for ${f.company} in ${f.monthName}.`, ""];
  const measured = f.sites.filter((s) => s.checks > 0);
  if (measured.length) {
    out.push("YOUR WEBSITE" + (measured.length > 1 ? "S" : ""));
    for (const s of measured) {
      out.push(`${s.name}: up ${uptime(s)} of the time${s.avgMs ? `, answering in ${(s.avgMs / 1000).toFixed(1)} seconds on average` : ""}.`);
      if (s.outages) out.push(`  ${plural(s.outages, "interruption")}, the longest about ${mins(s.longestMinutes)}. We were alerted each time.`);
      if (s.sslDaysLeft !== null && s.sslDaysLeft < 21) out.push(`  The security certificate renews within ${plural(Math.max(0, s.sslDaysLeft), "day")}. We are watching it.`);
    }
    out.push(`We checked ${measured.length > 1 ? "them" : "it"} around the clock, ${plural(measured.reduce((a, s) => a + s.checks, 0), "check")} in all.`, "");
  }
  if (f.work.length || f.backups) {
    out.push("MAINTENANCE");
    for (const w of f.work.slice(0, 15)) out.push(`- ${w}`);
    if (f.work.length > 15) out.push(`- and ${f.work.length - 15} more`);
    if (f.backups) out.push(`${plural(f.backups, "backup")} taken before changes were made.`);
    out.push("");
  }
  if (f.scans.run || f.quarantined) {
    out.push("SECURITY");
    if (f.scans.run) out.push(f.scans.flagged ? `${plural(f.scans.run, "malware scan")} run. ${plural(f.scans.flagged, "scan")} found something, which we dealt with.` : `${plural(f.scans.run, "malware scan")} run, all clean.`);
    if (f.quarantined) out.push(`${plural(f.quarantined, "suspicious file")} removed from the site and held safely.`);
    out.push("");
  }
  if (f.queries) out.push("SUPPORT", `We answered ${plural(f.queries, "question")} from you this month.`, "");
  out.push("If anything here raises a question, just reply to this email.", "", "Kind regards", f.sender);
  return { subject: `${f.company}: your ${f.monthName} report from ${f.sender}`, body: out.join("\n") };
}

/** Counts interruptions in a run of checks in time order, and the longest in minutes. */
export function outagesIn(checks: { at: Date; ok: boolean }[]): { outages: number; longestMinutes: number } {
  let outages = 0, longest = 0, since: Date | null = null;
  for (const c of checks) {
    if (!c.ok && !since) { since = c.at; outages++; }
    else if (c.ok && since) { longest = Math.max(longest, (c.at.getTime() - since.getTime()) / 60000); since = null; }
  }
  if (since && checks.length) longest = Math.max(longest, (checks[checks.length - 1].at.getTime() - since.getTime()) / 60000);
  return { outages, longestMinutes: longest };
}
