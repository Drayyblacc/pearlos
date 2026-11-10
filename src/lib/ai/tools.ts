import "server-only";
import { and, desc, eq, gt, ilike, inArray, or, sql } from "drizzle-orm";
import { db, t } from "@/db";
import type { User } from "@/db/schema";
import { canOpen, type Module } from "@/lib/permissions";
import { visibleTasks } from "@/lib/visibility";
import { logActivity } from "@/lib/log";
import { financeSummary } from "@/lib/finance";
import { listMessages, mailAccountFor, myMailAccounts, queueVisibleTo, readMessage } from "@/lib/mail";
import { readPage, mapSite, webSearch } from "@/lib/web";
import { listDomains, listHosting, packageTab } from "@/lib/twentyi";
import type { ToolDef } from "./providers";

// others: everyone else who can read this chat. The assistant must not fetch for one person what the others are not allowed to see.
type Ctx = { user: User; scope: "PERSONAL" | "BUSINESS"; others?: User[] };
/** Tools that reach one person's private data. Never offered in a chat other people can read. */
const PRIVATE_TOOLS = new Set(["search_mail", "read_mail", "search_past_chats"]);
type Tool = ToolDef & { module: Module; run: (args: Record<string, unknown>, ctx: Ctx) => Promise<unknown> };

const s = (v: unknown) => (v == null ? undefined : String(v));

const TOOLS: Tool[] = [
  {
    name: "search_clients", module: "clients",
    description: "Search clients by name, company or email. Empty query lists recent clients.",
    parameters: { type: "object", properties: { query: { type: "string" } } },
    run: async ({ query }) => {
      const q = s(query)?.trim();
      return db.select().from(t.clients)
        .where(q ? or(ilike(t.clients.name, `%${q}%`), ilike(t.clients.company, `%${q}%`), ilike(t.clients.email, `%${q}%`)) : undefined)
        .orderBy(desc(t.clients.updatedAt)).limit(20);
    },
  },
  {
    name: "create_client", module: "clients",
    description: "Create a new client record.",
    parameters: { type: "object", properties: { name: { type: "string" }, company: { type: "string" }, email: { type: "string" }, phone: { type: "string" }, status: { type: "string", enum: ["lead", "active", "past"] }, notes: { type: "string" } }, required: ["name"] },
    run: async (a, { user }) => {
      const [c] = await db.insert(t.clients).values({ name: s(a.name)!, company: s(a.company), email: s(a.email), phone: s(a.phone), status: ["lead", "active", "past"].includes(String(a.status)) ? String(a.status) : "active", notes: s(a.notes), ownerId: user.id }).returning();
      await logActivity({ userId: user.id, actorType: "AI", action: "create", entity: "client", entityId: c.id, summary: `AI created client ${c.name} for ${user.name}` });
      return c;
    },
  },
  {
    name: "list_projects", module: "projects",
    description: "List projects with client name and open task counts. Optional status filter: planning, active, on_hold, done.",
    parameters: { type: "object", properties: { status: { type: "string" } } },
    run: async ({ status }) =>
      db.select({
        id: t.projects.id, name: t.projects.name, status: t.projects.status, budget: t.projects.budget, dueDate: t.projects.dueDate,
        client: t.clients.name,
        openTasks: sql<number>`(select count(*)::int from tasks where tasks.project_id = "projects"."id" and tasks.status <> 'done')`,
      }).from(t.projects).leftJoin(t.clients, eq(t.clients.id, t.projects.clientId))
        .where(status ? eq(t.projects.status, String(status)) : undefined).orderBy(desc(t.projects.updatedAt)).limit(50),
  },
  {
    name: "list_tasks", module: "projects",
    description: "List tasks. assignee 'me' for the current user, or 'all'. status: todo, doing, done or open (not done).",
    parameters: { type: "object", properties: { assignee: { type: "string", enum: ["me", "all"] }, status: { type: "string" } } },
    run: async ({ assignee, status }, { user, scope }) => {
      // personal tasks only ever show in a personal chat
      const conds = [scope === "PERSONAL" ? visibleTasks(user.id) : eq(t.tasks.personal, false)];
      if (assignee !== "all") conds.push(eq(t.tasks.assigneeId, user.id));
      if (status === "open") conds.push(sql`${t.tasks.status} <> 'done'`);
      else if (status) conds.push(eq(t.tasks.status, String(status)));
      return db.select({ id: t.tasks.id, title: t.tasks.title, personal: t.tasks.personal, status: t.tasks.status, priority: t.tasks.priority, dueDate: t.tasks.dueDate, project: t.projects.name, assignee: t.users.name })
        .from(t.tasks).leftJoin(t.projects, eq(t.projects.id, t.tasks.projectId)).leftJoin(t.users, eq(t.users.id, t.tasks.assigneeId))
        .where(and(...conds)).orderBy(t.tasks.dueDate).limit(60);
    },
  },
  {
    name: "create_task", module: "projects",
    description: "Create a task. Optionally attach to a project by id and assign by team member email. Set personal true for the user's private, non business tasks.",
    parameters: { type: "object", properties: { title: { type: "string" }, personal: { type: "boolean" }, details: { type: "string" }, projectId: { type: "string" }, assigneeEmail: { type: "string" }, dueDate: { type: "string", description: "ISO date" }, priority: { type: "string", enum: ["low", "normal", "high"] } }, required: ["title"] },
    run: async (a, { user, scope }) => {
      let assigneeId: string | null = user.id;
      const personal = a.personal === true || scope === "PERSONAL";
      if (a.assigneeEmail && !personal) {
        const [u] = await db.select().from(t.users).where(eq(t.users.email, String(a.assigneeEmail).toLowerCase()));
        assigneeId = u?.id ?? null;
      }
      const [task] = await db.insert(t.tasks).values({
        title: s(a.title)!, details: s(a.details), projectId: personal ? null : s(a.projectId) || null, assigneeId, creatorId: user.id, personal,
        priority: s(a.priority) ?? "normal", dueDate: a.dueDate ? new Date(String(a.dueDate)) : null,
      }).returning();
      await logActivity({ userId: user.id, actorType: "AI", action: "create", entity: "task", entityId: task.id, summary: personal ? `AI added a personal task for ${user.name}` : `AI created task "${task.title}" for ${user.name}` });
      return task;
    },
  },
  {
    name: "update_task_status", module: "projects",
    description: "Change a task status to todo, doing or done.",
    parameters: { type: "object", properties: { taskId: { type: "string" }, status: { type: "string", enum: ["todo", "doing", "done"] } }, required: ["taskId", "status"] },
    run: async ({ taskId, status }, { user }) => {
      if (!["todo", "doing", "done"].includes(String(status))) return { error: "Unknown status" };
      const [task] = await db.update(t.tasks).set({ status: String(status) }).where(and(eq(t.tasks.id, String(taskId)), visibleTasks(user.id))).returning();
      if (!task) return { error: "Task not found" };
      await logActivity({ userId: user.id, actorType: "AI", action: "update", entity: "task", entityId: task.id, summary: `AI set task "${task.title}" to ${status}` });
      return task;
    },
  },
  {
    name: "finance_summary", module: "finance",
    description: "Money overview: cash received, outstanding invoices, overdue, expenses and monthly income for the last 6 months.",
    parameters: { type: "object", properties: {} },
    run: async () => financeSummary(),
  },
  {
    name: "list_invoices", module: "finance",
    description: "List invoices and quotes with totals and amounts paid. Optional status filter.",
    parameters: { type: "object", properties: { status: { type: "string" } } },
    run: async ({ status }) =>
      db.select({
        id: t.invoices.id, number: t.invoices.number, kind: t.invoices.kind, status: t.invoices.status, dueDate: t.invoices.dueDate, client: t.clients.name,
        total: sql<number>`coalesce((select sum(quantity*unit_price) from invoice_items where invoice_id = "invoices"."id"),0)`,
        paid: sql<number>`coalesce((select sum(amount) from payments where invoice_id = "invoices"."id"),0)`,
      }).from(t.invoices).leftJoin(t.clients, eq(t.clients.id, t.invoices.clientId))
        .where(status ? eq(t.invoices.status, String(status)) : undefined).orderBy(desc(t.invoices.issueDate)).limit(50),
  },
  {
    name: "search_mail", module: "inbox",
    description: "Search the user's connected mailboxes (inbox) by sender, subject or text. Empty query returns the latest messages.",
    parameters: { type: "object", properties: { query: { type: "string" } } },
    run: async ({ query }, { user, scope }) => {
      // personal mailboxes are only read from a personal chat
      const accs = await myMailAccounts(user, scope === "BUSINESS");
      if (!accs.length) return { error: "No mailbox connected. The user can add one in Inbox." };
      const out = [];
      for (const a of accs) {
        try {
          const rows = await listMessages(a, "INBOX", s(query) || undefined, 15);
          out.push(...rows.map((r) => ({ accountId: a.id, mailbox: a.email, uid: r.uid, from: r.from, subject: r.subject, date: r.date, read: r.seen })));
        } catch (e) { out.push({ mailbox: a.email, error: (e as Error).message }); }
      }
      return out;
    },
  },
  {
    name: "read_mail", module: "inbox",
    description: "Read the full text of one email found with search_mail.",
    parameters: { type: "object", properties: { accountId: { type: "string" }, uid: { type: "number" } }, required: ["accountId", "uid"] },
    run: async ({ accountId, uid }, { user, scope }) => {
      const a = await mailAccountFor(user, String(accountId));
      if (!a || (scope === "BUSINESS" && a.scope === "PERSONAL")) return { error: "Mailbox not found" };
      const m = await readMessage(a, "INBOX", Number(uid));
      if (!m) return { error: "Message not found" };
      await logActivity({ userId: user.id, actorType: "AI", action: "view", entity: "email", summary: a.scope === "PERSONAL" ? `AI read a personal email for ${user.name}` : `AI read the email "${m.subject}" for ${user.name}` });
      return { from: m.from, to: m.to, date: m.date, subject: m.subject, text: m.text.slice(0, 6000), attachments: m.attachments.map((x) => x.filename) };
    },
  },
  {
    name: "web_search", module: "ai",
    description: "Search the web. Use for current facts, companies, prospects, prices or anything not in the business data. Cite the URLs you use.",
    parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    run: async ({ query }, { user }) => {
      const r = await webSearch(String(query));
      await logActivity({ userId: user.id, actorType: "AI", action: "search", entity: "web", summary: `AI searched the web for "${String(query).slice(0, 80)}"` });
      return r;
    },
  },
  {
    name: "read_webpage", module: "ai",
    description: "Read the text of a public web page by its address, for example a prospect's website or an article found with web_search. If a page comes back empty or blocked, try again with render true (uses Firecrawl if connected).",
    parameters: { type: "object", properties: { url: { type: "string" }, render: { type: "boolean", description: "Force a full browser render through Firecrawl" } }, required: ["url"] },
    run: async ({ url, render }) => readPage(String(url), 15000, render ? "firecrawl" : "auto"),
  },
  {
    name: "map_website", module: "ai",
    description: "List the pages of a website (from its sitemap and links), optionally filtered by a word such as pricing, contact or blog. Use before read_webpage when you need a specific page on a site. Needs Firecrawl.",
    parameters: { type: "object", properties: { url: { type: "string" }, search: { type: "string" } }, required: ["url"] },
    run: async ({ url, search }, { user }) => {
      const r = await mapSite(String(url), search ? String(search) : undefined, 100);
      await logActivity({ userId: user.id, actorType: "AI", action: "map", entity: "web", summary: `AI listed pages on ${String(url).slice(0, 80)}` });
      return r;
    },
  },
  {
    name: "list_approvals", module: "queue",
    description: "List messages waiting for approval in the inbox agent queue, with who sent them, what they want and how urgent.",
    parameters: { type: "object", properties: {} },
    run: async (_a, { user, scope }) => db.select({ id: t.queueItems.id, from: t.queueItems.fromName, email: t.queueItems.fromEmail, subject: t.queueItems.subject, summary: t.queueItems.summary, urgency: t.queueItems.urgency, category: t.queueItems.category, received: t.queueItems.receivedAt })
      .from(t.queueItems).leftJoin(t.mailAccounts, eq(t.mailAccounts.id, t.queueItems.mailAccountId))
      .where(and(eq(t.queueItems.spam, false), sql`${t.queueItems.status} in ('new','drafted')`, await queueVisibleTo(user),
        // mail from a personal mailbox is only listed in a personal chat
        scope === "BUSINESS" ? sql`(${t.mailAccounts.scope} is null or ${t.mailAccounts.scope} = 'BUSINESS' or ${t.queueItems.source} <> 'email')` : undefined))
      .orderBy(desc(t.queueItems.receivedAt)).limit(30),
  },
  {
    name: "list_deals", module: "sales",
    description: "List open sales deals with client, stage, value and when the next follow-up is due.",
    parameters: { type: "object", properties: { stage: { type: "string", enum: ["lead", "contacted", "quoted", "negotiating", "won", "lost"] } } },
    run: async ({ stage }) => db.select({ id: t.deals.id, client: t.clients.name, title: t.deals.title, stage: t.deals.stage, value: t.deals.value, nextFollowUp: t.deals.nextFollowUpAt, followUps: t.deals.followUps, lastContact: t.deals.lastContactAt })
      .from(t.deals).innerJoin(t.clients, eq(t.clients.id, t.deals.clientId))
      .where(stage ? eq(t.deals.stage, String(stage)) : sql`${t.deals.stage} in ('lead','contacted','quoted','negotiating')`).orderBy(desc(t.deals.updatedAt)).limit(50),
  },
  {
    name: "move_deal", module: "sales",
    description: "Move a deal to another stage (lead, contacted, quoted, negotiating, won, lost).",
    parameters: { type: "object", properties: { dealId: { type: "string" }, stage: { type: "string", enum: ["lead", "contacted", "quoted", "negotiating", "won", "lost"] }, reason: { type: "string" } }, required: ["dealId", "stage"] },
    run: async ({ dealId, stage, reason }, { user }) => {
      if (!["lead", "contacted", "quoted", "negotiating", "won", "lost"].includes(String(stage))) return { error: "Unknown stage" };
      const closing = stage === "won" || stage === "lost";
      const [d] = await db.update(t.deals).set({ stage: String(stage), ...(closing ? { closedAt: new Date(), nextFollowUpAt: null, lostReason: stage === "lost" ? s(reason) ?? null : null } : {}) }).where(eq(t.deals.id, String(dealId))).returning();
      if (!d) return { error: "Deal not found" };
      await logActivity({ userId: user.id, actorType: "AI", action: "update", entity: "deal", entityId: d.id, summary: `AI moved ${d.title} to ${stage} for ${user.name}` });
      return d;
    },
  },
  {
    name: "list_prospects", module: "sales",
    description: "List prospects found by the prospecting agent, best scores first, with the reason to contact them.",
    parameters: { type: "object", properties: { status: { type: "string", enum: ["new", "queued", "contacted", "called", "converted", "not_interested"] } } },
    run: async ({ status }) => db.select({ name: t.prospects.name, website: t.prospects.website, score: t.prospects.score, reason: t.prospects.reason, phone: t.prospects.phone, email: t.prospects.email, status: t.prospects.status })
      .from(t.prospects).where(eq(t.prospects.status, s(status) ?? "new")).orderBy(desc(t.prospects.score)).limit(30),
  },
  {
    name: "website_status", module: "monitors",
    description: "Monitored websites: up or down, response time, SSL expiry, security grade, open problems, and the history of outages and incidents (when each started, ended, and why). Pass site to narrow to one website and days to set how far back to look.",
    parameters: { type: "object", properties: { site: { type: "string", description: "part of the site name or address" }, days: { type: "number", description: "how far back to list incidents, default 30" } } },
    run: async ({ site, days }) => {
      const all = await db.select().from(t.monitors).where(eq(t.monitors.enabled, true));
      const q = site ? String(site).toLowerCase() : "";
      const picked = q ? all.filter((m) => m.name.toLowerCase().includes(q) || m.url.toLowerCase().includes(q)) : all;
      const since = new Date(Date.now() - Math.max(1, Math.min(365, Number(days) || 30)) * 864e5);
      const inc = picked.length ? await db.select().from(t.monitorIncidents).where(and(inArray(t.monitorIncidents.monitorId, picked.map((m) => m.id)), gt(t.monitorIncidents.startedAt, since))).orderBy(desc(t.monitorIncidents.startedAt)).limit(q ? 60 : 40) : [];
      const uk = (d: Date | null) => d ? d.toLocaleString("en-GB", { timeZone: "Europe/London" }) : null;
      return {
        sites: picked.map((m) => ({ name: m.name, url: m.url, status: m.status, ms: m.lastMs, error: m.lastError, downSince: uk(m.downSince), sslExpires: m.sslExpiresAt, securityGrade: m.grade, toFix: q ? (m.findings ?? []).map((f) => `${f.level}: ${f.title}`) : (m.findings ?? []).filter((f) => f.level === "critical").map((f) => f.title) })),
        incidents: inc.map((i) => ({ site: picked.find((m) => m.id === i.monitorId)?.name, kind: i.kind, severity: i.severity, what: i.title, detail: q ? i.detail : undefined, started: uk(i.startedAt), ended: i.endedAt ? uk(i.endedAt) : "still happening", minutes: Math.round(((i.endedAt?.getTime() ?? Date.now()) - i.startedAt.getTime()) / 60000) })),
        note: "Times are UK time. Seen from outside only: blocked logins and firewall hits inside the server are not visible here.",
      };
    },
  },
  {
    name: "hosting_details", module: "hosting",
    description: "Details of one 20i hosting package, read live from 20i. Parts: overview (domains on it, limits, logins), usage (disk and bandwidth), security (malware scan, SSL, blocked addresses), wordpress (version, plugins, themes, users, core file check), software (PHP version, databases, scheduled tasks), logs. Call with no site to list all packages and domains with expiry dates.",
    parameters: { type: "object", properties: { site: { type: "string", description: "part of the package or domain name" }, part: { type: "string", enum: ["overview", "usage", "security", "wordpress", "software", "logs"] } } },
    run: async ({ site, part }) => {
      const [hosting, domains] = await Promise.all([listHosting(), listDomains().catch(() => [])]);
      const q = site ? String(site).toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "") : "";
      if (!q) return { packages: hosting.map((h) => ({ name: h.name, type: h.type, enabled: h.enabled })), domains: domains.map((d) => ({ name: d.name, expires: d.expiry?.toISOString().slice(0, 10) ?? null })) };
      const found = hosting.filter((h) => [h.name, ...h.names].some((n) => n.toLowerCase().includes(q)));
      if (!found.length) return { error: `No hosting package matches "${site}".`, packages: hosting.map((h) => h.name).slice(0, 80) };
      if (found.length > 1 && !found.some((h) => h.name.toLowerCase() === q)) return { error: "More than one package matches. Ask which one.", matches: found.map((h) => h.name) };
      const h = found.find((x) => x.name.toLowerCase() === q) ?? found[0];
      const tab = (["overview", "usage", "security", "wordpress", "software", "logs"] as const).find((x) => x === part) ?? "overview";
      const parts = await packageTab(h.id, tab);
      const out: Record<string, unknown> = {};
      for (const [k, p] of Object.entries(parts)) out[k] = p.ok ? p.data : p.missing ? "not available for this package" : `could not be read: ${p.error}`;
      const text = JSON.stringify(out);
      return { package: h.name, part: tab, data: text.length > 9000 ? `${text.slice(0, 9000)} [cut short: open Hosting, ${h.name} in Pearl OS for the full detail]` : out };
    },
  },
  {
    name: "site_maintenance", module: "hosting",
    description: "Site maintenance on 20i hosting: changes waiting for the owner's approval, changes running, recent results, and updates due on each WordPress site (core, plugins, themes, PHP). You cannot approve or run a change: tell the user to approve it on the Hosting, Maintenance page.",
    parameters: { type: "object", properties: { site: { type: "string", description: "part of a site name, to narrow the answer" } } },
    run: async ({ site }) => {
      const q = site ? String(site).toLowerCase() : "";
      const changes = (await db.select().from(t.siteChanges).orderBy(desc(t.siteChanges.createdAt)).limit(120)).filter((c) => !q || c.site.toLowerCase().includes(q));
      const snaps = (await db.select().from(t.siteSnapshots)).filter((s) => !q || s.name.toLowerCase().includes(q));
      const brief = (c: (typeof changes)[number]) => ({ site: c.site, change: c.title, risk: c.risk, status: c.status, result: c.result, backup: c.backupMethod });
      return {
        waitingForApproval: changes.filter((c) => c.status === "proposed").map(brief), heldBackNoBackup: changes.filter((c) => c.status === "blocked").map(brief),
        running: changes.filter((c) => ["queued", "backing_up", "applying", "checking"].includes(c.status)).map(brief), recent: changes.filter((c) => ["done", "failed"].includes(c.status)).slice(0, 15).map(brief),
        updatesDue: snaps.filter((s) => s.data.wp).map((s) => ({ site: s.name, wordpress: s.data.wp!.latest ? `${s.data.wp!.current} to ${s.data.wp!.latest}` : `${s.data.wp!.current} (current)`, plugins: s.data.plugins.filter((p) => p.to).map((p) => `${p.title} ${p.version} to ${p.to}`), themes: s.data.themes.filter((p) => p.to).map((p) => p.title), php: s.data.php, coreFilesDiffer: s.data.coreChanged.length + s.data.coreExtra.length })).filter((s) => q || s.plugins.length || s.themes.length || s.wordpress.includes(" to ") || s.coreFilesDiffer).slice(0, 40),
        note: "Plugin and theme updates cannot be done through 20i; they are done inside WordPress.",
      };
    },
  },
  {
    name: "remember", module: "ai",
    description: "Save a durable fact to memory when the user asks you to remember something.",
    parameters: { type: "object", properties: { content: { type: "string" }, tags: { type: "array", items: { type: "string" } } }, required: ["content"] },
    run: async ({ content, tags }, { user, scope }) => {
      const [m] = await db.insert(t.memoryNotes).values({ content: String(content), tags: Array.isArray(tags) ? tags.map(String) : [], userId: user.id, scope, source: "chat" }).returning();
      await logActivity({ userId: user.id, actorType: "AI", action: "create", entity: "memory", entityId: m.id, summary: `AI saved a ${scope.toLowerCase()} memory note` });
      return { saved: true };
    },
  },
  {
    name: "search_memory", module: "ai",
    description: "Search saved memory notes by keyword.",
    parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    run: async ({ query }, ctx) => searchMemory(ctx.user, String(query), 15, ctx.scope),
  },
  {
    name: "search_past_chats", module: "ai",
    description: "Search earlier conversations for something discussed before: a decision, a price, a name, a plan, past work. Use it when the user refers to something from before or when the answer may be in an old chat.",
    parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    run: async ({ query }, ctx) => searchPastChats(ctx.user, String(query), ctx.scope),
  },
];

/**
 * Chats the user may search: their own, business chats shared with them, and for the owner every team business chat.
 * Personal chats are only searched from inside a personal chat, so they never surface where colleagues can read.
 */
export async function searchPastChats(user: User, query: string, scope: "PERSONAL" | "BUSINESS") {
  const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 2).slice(0, 8);
  if (!words.length) return [];
  const c = t.conversations;
  const access = scope === "PERSONAL"
    ? or(eq(c.userId, user.id), user.role === "OWNER" ? eq(c.scope, "BUSINESS") : sql`${user.id} = any(${c.sharedWith})`)
    : and(eq(c.scope, "BUSINESS"), user.role === "OWNER" ? undefined : or(eq(c.userId, user.id), sql`${user.id} = any(${c.sharedWith})`));
  const rows = await db.select({ chat: c.title, chatId: c.id, scope: c.scope, role: t.messages.role, content: t.messages.content, at: t.messages.createdAt, author: t.users.name })
    .from(t.messages).innerJoin(c, eq(c.id, t.messages.conversationId)).leftJoin(t.users, eq(t.users.id, t.messages.authorId))
    .where(and(access, or(...words.map((w) => ilike(t.messages.content, `%${w}%`)))))
    .orderBy(desc(t.messages.createdAt)).limit(12);
  return rows.map((r) => {
    const i = Math.max(0, r.content.toLowerCase().indexOf(words.find((w) => r.content.toLowerCase().includes(w)) ?? ""));
    return { chat: r.chat, when: r.at, who: r.role === "assistant" ? "assistant" : r.author ?? "user", text: r.content.slice(Math.max(0, i - 200), i + 400) };
  });
}

/** Business memory is shared; personal memory is only ever visible to its author. */
export async function searchMemory(user: User, query: string, limit = 12, scope: "PERSONAL" | "BUSINESS" = "PERSONAL") {
  const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 2).slice(0, 8);
  // in a business chat only business memory is used, so personal notes never end up where colleagues can read
  const visible = scope === "BUSINESS" ? eq(t.memoryNotes.scope, "BUSINESS") : or(eq(t.memoryNotes.scope, "BUSINESS"), eq(t.memoryNotes.userId, user.id));
  const match = words.length ? or(...words.map((w) => ilike(t.memoryNotes.content, `%${w}%`))) : undefined;
  return db.select({ content: t.memoryNotes.content, scope: t.memoryNotes.scope, tags: t.memoryNotes.tags })
    .from(t.memoryNotes).where(match ? and(visible, match) : visible).orderBy(desc(t.memoryNotes.updatedAt)).limit(limit);
}

export function toolsFor(user: User, others: User[] = []) {
  return TOOLS.filter((x) => canOpen(user, x.module) && (!others.length || (!PRIVATE_TOOLS.has(x.name) && others.every((o) => canOpen(o, x.module)))));
}

export async function runTool(name: string, args: Record<string, unknown>, ctx: Ctx) {
  const tool = toolsFor(ctx.user, ctx.others).find((x) => x.name === name);
  if (!tool) return { error: `Tool ${name} is not available to this user.` };
  try {
    return await tool.run(args ?? {}, ctx);
  } catch (e) {
    return { error: (e as Error).message };
  }
}

