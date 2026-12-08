import "server-only";
import { and, asc, eq, gte, inArray, lt } from "drizzle-orm";
import { db, t } from "@/db";
import { getSettings } from "./settings";
import { buildReport, outagesIn, worthSending, type SiteMonth } from "./clientreport";

const host = (u: string) => { try { return new URL(/^https?:/.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, "").toLowerCase(); } catch { return u.replace(/^www\./, "").toLowerCase(); } };

/**
 * Drafts last month's report for each client whose website is monitored: how the site held up, what maintenance was
 * done, what was dealt with. Each draft waits in Approvals and is sent only when approved. A client gets one report
 * for a month, however often this runs. Run early in the month, while last month's checks are still kept.
 */
export async function draftMonthlyReports(now = new Date()): Promise<string> {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)), end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const ym = start.toISOString().slice(0, 7);
  const monthName = start.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const s = await getSettings();
  const monitors = (await db.select().from(t.monitors).where(eq(t.monitors.enabled, true))).filter((m) => m.clientId);
  const byClient = new Map<string, typeof monitors>();
  for (const m of monitors) byClient.set(m.clientId!, [...(byClient.get(m.clientId!) ?? []), m]);
  const done = await db.select().from(t.siteChanges).where(and(eq(t.siteChanges.status, "done"), gte(t.siteChanges.finishedAt, start), lt(t.siteChanges.finishedAt, end)));
  const held = await db.select().from(t.quarantine).where(and(gte(t.quarantine.createdAt, start), lt(t.quarantine.createdAt, end)));
  let drafted = 0;
  for (const [clientId, mine] of byClient) {
    const externalId = `report:${clientId}:${ym}`;
    const [dup] = await db.select({ id: t.queueItems.id }).from(t.queueItems).where(eq(t.queueItems.externalId, externalId));
    if (dup) continue;
    const [c] = await db.select().from(t.clients).where(eq(t.clients.id, clientId));
    if (!c?.email || c.status === "past") continue;
    const sites: SiteMonth[] = [];
    for (const m of mine) {
      const checks = await db.select({ at: t.monitorChecks.at, ok: t.monitorChecks.ok, ms: t.monitorChecks.ms }).from(t.monitorChecks).where(and(eq(t.monitorChecks.monitorId, m.id), gte(t.monitorChecks.at, start), lt(t.monitorChecks.at, end))).orderBy(asc(t.monitorChecks.at));
      const good = checks.filter((x) => x.ok), times = good.map((x) => x.ms).filter((x): x is number => typeof x === "number");
      sites.push({ name: host(m.url), checks: checks.length, okChecks: good.length, ...outagesIn(checks), avgMs: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null, sslDaysLeft: m.sslExpiresAt ? Math.floor((m.sslExpiresAt.getTime() - now.getTime()) / 864e5) : null });
    }
    const hosts = new Set(mine.map((m) => host(m.url)));
    const work = done.filter((d) => hosts.has(host(d.site)));
    const queries = (await db.select({ id: t.queueItems.id }).from(t.queueItems).where(and(eq(t.queueItems.clientId, clientId), eq(t.queueItems.status, "sent"), inArray(t.queueItems.source, ["email", "app_query", "app_chat"]), gte(t.queueItems.handledAt, start), lt(t.queueItems.handledAt, end)))).length;
    const facts = { company: c.company || c.name, contact: c.name, sender: s.company.name || "us", monthName, sites, work: work.map((w) => w.title), backups: work.filter((w) => w.backupMethod).length, scans: { run: 0, flagged: 0 }, quarantined: held.filter((q) => hosts.has(host(q.site))).length, queries };
    if (!worthSending(facts)) continue;
    const r = buildReport(facts);
    await db.insert(t.queueItems).values({ source: "report", status: "drafted", externalId, fromName: c.name, fromEmail: c.email, clientId, category: "other", subject: `Monthly report, ${monthName}`, body: `${monthName} report for ${facts.company}, ready to send. Read it through: it is built from what Pearl OS recorded, and you may want to add a line of your own.`, summary: `Send ${facts.company} their ${monthName} report`, draftTo: c.email, draftSubject: r.subject, draftBody: r.body });
    drafted++;
  }
  return drafted ? `${drafted} ${drafted === 1 ? "report" : "reports"} for ${monthName} drafted. They are waiting in Approvals` : `No new reports for ${monthName}`;
}

/** The routine: only acts in the first days of a month. */
export async function runMonthlyReports(): Promise<string> {
  if (new Date().getUTCDate() > 4) return "Reports are drafted in the first days of each month";
  return draftMonthlyReports();
}
