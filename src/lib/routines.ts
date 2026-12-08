import "server-only";
import { runBackup } from "./backup";
import { checkForUpdate, heartbeatTick, housekeeping } from "./system";
import { and, eq, gte, lte, ne, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { logActivity } from "./log";
import { notify } from "./notify";
import { collectEmail, collectLeads, triagePending } from "./agent/inbox";
import { checkPayments, chaseOverdue, runPlans } from "./billing";
import { runDirectDebit } from "./directdebit";
import { runMonthlyReports } from "./reports";
import { financeSummary, incomeSince } from "./finance";
import { fetchRates } from "./rates";
import { checkAgreements } from "./agreements";
import { syncClientApp } from "./appevents";
import { listDomains } from "./twentyi";
import { getSecret } from "./secrets";
import { getSettings } from "./settings";
import { money } from "./format";
import { runFollowUps } from "./sales";
import { runProspecting } from "./prospecting";
import { forgetMassFailures, runCertificates, runUptime } from "./monitoring";
import { runSiteHealth } from "./sitehealth";
import { runHostingWatch } from "./hostingwatch";
import { clearInterrupted, scanSites } from "./maintenance";
import { refreshBreachCatalogue, runBreachSweep, runPrivacyDeadlines, runPrivacyRechecks } from "./privacy";

type Def = { key: string; name: string; description: string; everyMinutes?: number; atTime?: string; weekday?: number; run: () => Promise<string> };

export const ROUTINES: Def[] = [
  {
    key: "inbox_check", name: "Inbox agent", everyMinutes: 3,
    description: "Reads new mail from watched mailboxes and new website leads, sorts them and drafts replies for approval.",
    run: async () => {
      const mail = await collectEmail();
      let leads = "";
      try { const l = await collectLeads(); leads = "skipped" in l ? "" : `, ${l.added} website leads`; } catch (e) { leads = `, leads failed: ${(e as Error).message}`; }
      const sorted = await triagePending();
      return `${mail.added} new emails from ${mail.watched} mailboxes${leads}; ${sorted.sorted} sorted${mail.errors.length ? `; errors: ${mail.errors.join("; ")}` : ""}`;
    },
  },
  {
    key: "payment_check", name: "Stripe payment check", everyMinutes: 15,
    description: "Marks invoices paid when the client pays through the Stripe link, and alerts you.",
    run: async () => { const r = await checkPayments(); return "skipped" in r && r.skipped ? r.skipped : `${r.checked} links checked, ${r.paid.length} payments recorded`; },
  },
  {
    key: "client_app", name: "Client app sync", everyMinutes: 2,
    description: "Asks the client app what has changed and brings it in: new clients, new care plans (switched off until checked), client queries, client messages and files clients upload. Nothing is sent to anyone.",
    run: syncClientApp,
  },
  {
    key: "agreements", name: "Agreements signed in the client app", everyMinutes: 5,
    description: "Asks the client app whether each agreement waiting for a signature has been signed. When one has, builds the signed copy, emails it to the client and files it in their Documents.",
    run: async () => { const r = await checkAgreements(); return r.connected ? `${r.checked} waiting, ${r.signed.length ? `signed: ${r.signed.join(", ")}` : "none newly signed"}${r.errors.length ? `; problems: ${r.errors.join("; ")}` : ""}` : "The client app is not connected"; },
  },
  {
    key: "rates", name: "Exchange rates", atTime: "06:40",
    description: "Fetches the day's published exchange rates and keeps them, so totals in your own currency include invoices billed in other currencies. If the source cannot be reached the last kept rate is used.",
    run: async () => { const r = await fetchRates(); return `Rates kept for ${r.day}`; },
  },
  {
    key: "plans", name: "Monthly and yearly plans", atTime: "07:00",
    description: "Raises invoices for hosting, care plans and other recurring services when they fall due, and drafts the emails for approval.",
    run: async () => { const m = await runPlans(); return m.length ? `Raised ${m.join(", ")}` : "No plans due"; },
  },
  {
    key: "overdue_chase", name: "Overdue invoice chase", atTime: "09:00",
    description: "Drafts a polite reminder for each overdue invoice, at most once a week per invoice.",
    run: async () => { const d = await chaseOverdue(); return d.length ? `Reminders drafted: ${d.join(", ")}` : "Nothing overdue"; },
  },
  {
    key: "morning_brief", name: "Morning brief", atTime: "07:30",
    description: "One message each morning: sites down, what went wrong overnight, maintenance waiting for approval, updates due, domains and certificates expiring, today's tasks, replies waiting and money owed.",
    run: async () => { const text = await morningBrief(); await notify("Good morning: your day in Pearl OS", text); return "Sent"; },
  },
  {
    key: "weekly_report", name: "Weekly report", atTime: "08:00", weekday: 1,
    description: "Every Monday: last week's enquiries, replies sent, money in and out, and what is overdue.",
    run: async () => { const text = await weeklyReport(); await notify("Weekly report", text); return "Sent"; },
  },
  {
    key: "follow_ups", name: "Sales follow-ups", atTime: "10:00",
    description: "Deals where the client has gone quiet get a follow-up email drafted for approval, at most three times, then you are told to call or close.",
    run: async () => { const r = await runFollowUps(); return `${r.drafted.length} follow-ups drafted${r.quiet.length ? `, ${r.quiet.length} deals gone quiet` : ""}`; },
  },
  {
    key: "prospecting", name: "Prospecting agent", atTime: "06:30",
    description: "Searches for businesses that match your searches, checks their websites, scores them and drafts an approach. Nothing is sent until you approve.",
    run: async () => { const r = await runProspecting(); return "note" in r && r.note ? r.note : `${r.added} new prospects${r.problems?.length ? `; problems: ${r.problems.slice(0, 2).join("; ")}` : ""}`; },
  },
  {
    key: "uptime", name: "Website uptime", everyMinutes: 5,
    description: "Checks every monitored website. Alerts you when one goes down and when it comes back.",
    run: runUptime,
  },
  {
    key: "site_health", name: "Website health and security", everyMinutes: 360,
    description: "A full look at every monitored website: speed of each stage, where the name points, the certificate, signs of tampering (defacement, spam, redirects, new outside scripts) and missing browser protections. One site at a time, every six hours. Serious findings are sent as alerts.",
    run: runSiteHealth,
  },
  {
    key: "hosting_watch", name: "20i malware and server logs", everyMinutes: 360,
    description: "Asks 20i for each site's malware scan result and reads its server log for login attacks and probing. Malware is sent as an alert; attack traffic is recorded on the site's monitoring page.",
    run: runHostingWatch,
  },
  {
    key: "site_maintenance", name: "Site maintenance check (20i)", atTime: "05:30",
    description: "Reads every hosting package: WordPress, plugin and theme versions, core files, PHP and Force HTTPS. Proposes the changes worth making. Nothing is changed until you approve it on the Maintenance page.",
    run: scanSites,
  },
  {
    key: "client_reports", name: "Monthly client reports", atTime: "08:20",
    description: "In the first days of each month, drafts a report for every client whose website is monitored: uptime, speed, maintenance done and anything dealt with. Each draft waits in Approvals and is only sent when you approve it.",
    run: runMonthlyReports,
  },
  {
    key: "direct_debit", name: "Direct Debit", everyMinutes: 30,
    description: "Asks Stripe whether clients have finished setting up a Direct Debit and how each collection is going, records the payment when the money arrives, and puts a collection forward for each care plan invoice that has been sent. Nothing is collected until you approve it in Approvals.",
    run: runDirectDebit,
  },
  {
    key: "backup", name: "Backup", atTime: "03:15",
    description: "Saves the whole database to one file in the backups folder, keeps two weeks of them, and sends a copy to a second computer when one is set in Settings. You are alerted if it fails.",
    run: runBackup,
  },
  {
    key: "housekeeping", name: "Housekeeping", atTime: "04:10",
    description: "Clears old sign in records and trims the server log so it never fills the disk.",
    run: housekeeping,
  },
  {
    key: "update_check", name: "Update check", atTime: "07:10",
    description: "Asks GitHub whether a newer version of Pearl OS exists. It only looks. Installing an update is always your decision.",
    run: checkForUpdate,
  },
  {
    key: "certificates", name: "SSL certificates", atTime: "06:00",
    description: "Checks each https website's certificate and warns you 14 days before it expires.",
    run: runCertificates,
  },
  {
    key: "renewals", name: "Domain renewals (20i)", atTime: "08:15",
    description: "Alerts you about domains expiring in the next 30 days and adds a task for each.",
    run: async () => {
      if (!(await getSecret("TWENTYI_API_KEY"))) return "20i is not connected";
      const soon = (await listDomains()).filter((d) => d.expiry && d.expiry.getTime() - Date.now() < 30 * 864e5 && d.expiry.getTime() > Date.now() - 864e5);
      for (const d of soon) {
        const title = `Renew domain ${d.name} (expires ${d.expiry!.toDateString()})`;
        const [exists] = await db.select({ id: t.tasks.id }).from(t.tasks).where(and(eq(t.tasks.title, title), ne(t.tasks.status, "done")));
        if (!exists) await db.insert(t.tasks).values({ title, priority: "high", dueDate: d.expiry! });
      }
      if (soon.length) await notify(`${soon.length} domains expire within 30 days`, soon.map((d) => `${d.name}: ${d.expiry!.toDateString()}`).join("\n"));
      return `${soon.length} domains expiring soon`;
    },
  },
  {
    key: "privacy_deadlines", name: "Privacy deadlines", everyMinutes: 60,
    description: "Checks every data removal request against the one month an organisation is allowed to answer in. Anything already out of time is marked as no reply and you are told once, however long this computer was switched off. Nothing is ever sent by itself.",
    run: runPrivacyDeadlines,
  },
  {
    key: "privacy_breach_sweep", name: "Breach check", everyMinutes: 60,
    description: "Asks the breach database whether any of your email addresses has turned up in a leak. A few at a time, well inside the free allowance, carrying on from where it left off.",
    run: runBreachSweep,
  },
  {
    key: "privacy_catalogue", name: "Breach list refresh", atTime: "04:40",
    description: "Downloads the public list of known data breaches once a day, so a finding can be explained in full without asking about your addresses again.",
    run: refreshBreachCatalogue,
  },
  {
    key: "privacy_recheck", name: "Privacy re-check reminders", atTime: "08:45",
    description: "Organisations often put details back a few months after taking them down. This reminds you to look again at each site that said it had removed you.",
    run: runPrivacyRechecks,
  },
];

/* ---------------- reports ---------------- */

/** The websites part of the morning brief: what is down, what went wrong since yesterday, what is waiting for approval, what expires soon. */
async function sitesBrief() {
  const lines: string[] = [];
  const mons = await db.select().from(t.monitors).where(eq(t.monitors.enabled, true));
  if (!mons.length) return "No websites are being monitored yet.";
  const down = mons.filter((m) => m.status === "down");
  lines.push(down.length ? `DOWN NOW (${down.length}): ${down.map((m) => `${m.name}${m.downSince ? ` since ${m.downSince.toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : ""}`).join("; ")}` : `All ${mons.length} monitored websites are up.`);
  const since = new Date(Date.now() - 24 * 3600_000);
  const watched = new Set(mons.map((m) => m.id));
  const inc = (await db.select().from(t.monitorIncidents).where(gte(t.monitorIncidents.startedAt, since))).filter((i) => watched.has(i.monitorId));
  const name = (id: string) => mons.find((m) => m.id === id)?.name ?? "a site";
  const outages = inc.filter((i) => i.kind === "down");
  if (outages.length) lines.push(`Outages in the last 24 hours: ${outages.map((i) => `${name(i.monitorId)} (${i.endedAt ? `${Math.max(1, Math.round((i.endedAt.getTime() - i.startedAt.getTime()) / 60000))} min` : "still down"})`).join("; ")}`);
  const serious = inc.filter((i) => i.kind !== "down" && i.severity === "critical");
  if (serious.length) lines.push(`Serious findings in the last 24 hours:\n${serious.slice(0, 8).map((i) => `- ${name(i.monitorId)}: ${i.title}`).join("\n")}`);
  const [open] = await db.select({ n: sql<number>`count(*) filter (where severity = 'critical' and kind <> 'down')::int`, attack: sql<number>`count(*) filter (where kind = 'attack')::int` }).from(t.monitorIncidents).where(sql`ended_at is null and monitor_id in (select id from monitors where enabled)`);
  if (open.n || open.attack) lines.push(`Still open: ${open.n} serious problems${open.attack ? `, ${open.attack} sites with attack traffic in their logs` : ""}.`);
  const [ch] = await db.select({ waiting: sql<number>`count(*) filter (where status = 'proposed')::int`, held: sql<number>`count(*) filter (where status = 'blocked')::int`, failed: sql<number>`count(*) filter (where status = 'failed' and finished_at > ${since.toISOString()}::timestamptz)::int`, done: sql<number>`count(*) filter (where status = 'done' and finished_at > ${since.toISOString()}::timestamptz)::int` }).from(t.siteChanges);
  if (ch.waiting || ch.held || ch.failed || ch.done) lines.push(`Site maintenance: ${ch.waiting} changes waiting for your approval${ch.held ? `, ${ch.held} held back because no backup could be taken` : ""}${ch.done ? `, ${ch.done} completed in the last 24 hours` : ""}${ch.failed ? `, ${ch.failed} FAILED` : ""}.`);
  const snaps = await db.select().from(t.siteSnapshots);
  const due = snaps.reduce((a, x) => a + (x.data.wp?.latest ? 1 : 0) + x.data.plugins.filter((p) => p.to).length + x.data.themes.filter((p) => p.to).length, 0);
  if (due) lines.push(`${due} WordPress, plugin and theme updates are due across ${snaps.filter((x) => x.data.wp).length} sites.`);
  const ssl = mons.filter((m) => m.sslExpiresAt && m.sslExpiresAt.getTime() - Date.now() < 14 * 864e5);
  if (ssl.length) lines.push(`SSL certificates expiring within 14 days: ${ssl.map((m) => m.name).join(", ")}`);
  if (await getSecret("TWENTYI_API_KEY")) {
    const doms = await listDomains().catch(() => []);
    const soon = doms.filter((d) => d.expiry && d.expiry.getTime() - Date.now() < 30 * 864e5 && d.expiry.getTime() > Date.now() - 30 * 864e5).sort((a, b) => a.expiry!.getTime() - b.expiry!.getTime());
    if (soon.length) lines.push(`Domains to renew:\n${soon.slice(0, 12).map((d) => `- ${d.name}: ${d.expiry!.getTime() < Date.now() ? "EXPIRED" : "expires"} ${d.expiry!.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`).join("\n")}`);
  }
  return lines.join("\n");
}

async function morningBrief() {
  const s = await getSettings();
  const today = new Date(); today.setHours(23, 59, 59);
  const tasks = await db.select({ title: t.tasks.title, priority: t.tasks.priority, due: t.tasks.dueDate, who: t.users.name }).from(t.tasks)
    .leftJoin(t.users, eq(t.users.id, t.tasks.assigneeId))
    .where(and(ne(t.tasks.status, "done"), eq(t.tasks.personal, false), lte(t.tasks.dueDate, today))).limit(15);
  const [q] = await db.select({ n: sql<number>`count(*) filter (where status = 'drafted' and spam = false)::int`, high: sql<number>`count(*) filter (where status = 'drafted' and spam = false and urgency = 'high')::int` }).from(t.queueItems);
  const fin = await financeSummary();
  return [
    await sitesBrief(),
    `${q.n} replies waiting for your approval${q.high ? ` (${q.high} urgent)` : ""}.`,
    tasks.length ? `Due today or overdue:\n${tasks.map((x) => `- ${x.title}${x.who ? ` (${x.who})` : ""}${x.priority === "high" ? " HIGH" : ""}`).join("\n")}` : "No tasks due today.",
    `Owed to you: ${money(fin.outstanding, s.currency)}${fin.overdueCount ? `, of which ${money(fin.overdue, s.currency)} overdue on ${fin.overdueCount} invoices` : ""}.`,
  ].join("\n\n");
}

async function weeklyReport() {
  const s = await getSettings();
  const since = new Date(Date.now() - 7 * 864e5);
  const [q] = await db.select({
    inbound: sql<number>`count(*) filter (where source in ('email','website') and spam = false)::int`,
    website: sql<number>`count(*) filter (where source = 'website')::int`,
    sent: sql<number>`count(*) filter (where status = 'sent')::int`,
    waiting: sql<number>`count(*) filter (where status = 'drafted' and spam = false)::int`,
  }).from(t.queueItems).where(gte(t.queueItems.createdAt, since));
  const [money7] = (await db.execute(sql`select
    coalesce((select sum(amount) from expenses where personal = false and spent_at >= ${since.toISOString()}::timestamptz),0)::float as spent,
    (select count(*) from clients where created_at >= ${since.toISOString()}::timestamptz)::int as new_clients,
    (select count(*) from tasks where status = 'done' and updated_at >= ${since.toISOString()}::timestamptz and personal = false)::int as tasks_done`)) as unknown as { spent: number; new_clients: number; tasks_done: number }[];
  const fin = await financeSummary();
  return [
    `Enquiries: ${q.inbound} (${q.website} from the website). Replies sent: ${q.sent}. Still waiting: ${q.waiting}.`,
    `New clients and leads: ${money7.new_clients}. Tasks finished: ${money7.tasks_done}.`,
    `Money in: ${money(await incomeSince(since), s.currency)}. Business spending: ${money(money7.spent, s.currency)}.`,
    `Outstanding: ${money(fin.outstanding, s.currency)}${fin.overdueCount ? `, overdue ${money(fin.overdue, s.currency)} on ${fin.overdueCount} invoices` : ""}.`,
  ].join("\n");
}

/* ---------------- scheduling ---------------- */

/** Wall clock time in London, so "07:30" means 07:30 in the UK in summer and winter. */
function london(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute), weekday: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday) + 1 };
}

export async function ensureRoutines() {
  for (const r of ROUTINES) {
    await db.insert(t.routines).values({ key: r.key, everyMinutes: r.everyMinutes ?? null, atTime: r.atTime ?? null, weekday: r.weekday ?? null }).onConflictDoNothing();
  }
  // the full site check used to run hourly; that was too often for one address against one host
  await db.update(t.routines).set({ everyMinutes: 360 }).where(and(eq(t.routines.key, "site_health"), eq(t.routines.everyMinutes, 60)));
}

function isDue(row: typeof t.routines.$inferSelect, now = new Date()) {
  if (!row.enabled) return false;
  if (row.everyMinutes) return !row.lastRunAt || now.getTime() - row.lastRunAt.getTime() >= row.everyMinutes * 60_000 - 5000;
  if (!row.atTime) return false;
  const [h, m] = row.atTime.split(":").map(Number);
  const L = london(now);
  if (row.weekday && L.weekday !== row.weekday) return false;
  if (L.minutes < h * 60 + m) return false;
  return !row.lastRunAt || london(row.lastRunAt).day !== L.day;
}

const running = new Set<string>();

export async function runRoutine(key: string, manual = false) {
  const def = ROUTINES.find((r) => r.key === key);
  if (!def || running.has(key)) return "Already running";
  running.add(key);
  const started = new Date();
  try {
    const result = await def.run();
    await db.update(t.routines).set({ lastRunAt: started, lastStatus: "ok", lastResult: result.slice(0, 1000) }).where(eq(t.routines.key, key));
    if (manual) await logActivity({ actorType: "SYSTEM", action: "run", entity: "routine", entityId: key, summary: `${def.name} run by hand: ${result.slice(0, 200)}` });
    return result;
  } catch (e) {
    const msg = (e as Error).message;
    await db.update(t.routines).set({ lastRunAt: started, lastStatus: "error", lastResult: msg.slice(0, 1000) }).where(eq(t.routines.key, key));
    await logActivity({ actorType: "SYSTEM", action: "error", entity: "routine", entityId: key, summary: `${def.name} failed: ${msg.slice(0, 200)}` });
    return `Failed: ${msg}`;
  } finally {
    running.delete(key);
  }
}

let started = false;
/** Starts the background clock once per server. Checks every 30 seconds which routines are due. */
export function startScheduler() {
  if (started || process.env.PEARL_DISABLE_ROUTINES === "1") return;
  started = true;
  void clearInterrupted().catch(() => {});
  void forgetMassFailures().catch(() => {});
  const tick = async () => {
    void heartbeatTick();
    try {
      await ensureRoutines();
      const rows = await db.select().from(t.routines);
      for (const row of rows) if (isDue(row)) void runRoutine(row.key);
    } catch (e) {
      console.error("[routines]", (e as Error).message);
    }
  };
  setTimeout(tick, 5000);
  setInterval(tick, 30_000);
  console.log("[routines] scheduler started");
}


