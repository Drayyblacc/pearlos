import "server-only";
import { and, eq, gte, lte, ne, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { logActivity } from "./log";
import { notify } from "./notify";
import { collectEmail, collectLeads, triagePending } from "./agent/inbox";
import { checkPayments, chaseOverdue, runPlans } from "./billing";
import { financeSummary } from "./finance";
import { listDomains } from "./twentyi";
import { getSecret } from "./secrets";
import { getSettings } from "./settings";
import { money } from "./format";
import { runFollowUps } from "./sales";
import { runProspecting } from "./prospecting";
import { runCertificates, runUptime } from "./monitoring";
import { runSiteHealth } from "./sitehealth";
import { runHostingWatch } from "./hostingwatch";
import { clearInterrupted, scanSites } from "./maintenance";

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
    description: "Sends you today's tasks, replies waiting for approval and money owed, to every alert channel.",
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
    key: "site_health", name: "Website health and security", everyMinutes: 60,
    description: "A full look at every monitored website: speed of each stage, where the name points, the certificate, signs of tampering (defacement, spam, redirects, new outside scripts), files left exposed, and missing browser protections. Serious findings are sent as alerts.",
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
];

/* ---------------- reports ---------------- */

async function morningBrief() {
  const s = await getSettings();
  const today = new Date(); today.setHours(23, 59, 59);
  const tasks = await db.select({ title: t.tasks.title, priority: t.tasks.priority, due: t.tasks.dueDate, who: t.users.name }).from(t.tasks)
    .leftJoin(t.users, eq(t.users.id, t.tasks.assigneeId))
    .where(and(ne(t.tasks.status, "done"), eq(t.tasks.personal, false), lte(t.tasks.dueDate, today))).limit(15);
  const [q] = await db.select({ n: sql<number>`count(*) filter (where status = 'drafted' and spam = false)::int`, high: sql<number>`count(*) filter (where status = 'drafted' and spam = false and urgency = 'high')::int` }).from(t.queueItems);
  const fin = await financeSummary();
  return [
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
    coalesce((select sum(amount) from payments where paid_at >= ${since}),0)::float as income,
    coalesce((select sum(amount) from expenses where personal = false and spent_at >= ${since}),0)::float as spent,
    (select count(*) from clients where created_at >= ${since})::int as new_clients,
    (select count(*) from tasks where status = 'done' and updated_at >= ${since} and personal = false)::int as tasks_done`)) as unknown as { income: number; spent: number; new_clients: number; tasks_done: number }[];
  const fin = await financeSummary();
  return [
    `Enquiries: ${q.inbound} (${q.website} from the website). Replies sent: ${q.sent}. Still waiting: ${q.waiting}.`,
    `New clients and leads: ${money7.new_clients}. Tasks finished: ${money7.tasks_done}.`,
    `Money in: ${money(money7.income, s.currency)}. Business spending: ${money(money7.spent, s.currency)}.`,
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
  const tick = async () => {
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


