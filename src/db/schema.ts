import {
  pgTable, text, timestamp, boolean, doublePrecision, integer, jsonb, pgEnum, index,
} from "drizzle-orm/pg-core";
import { createId } from "./id";

export const roleEnum = pgEnum("role", ["OWNER", "ADMIN", "MEMBER"]);
export const scopeEnum = pgEnum("scope", ["PERSONAL", "BUSINESS"]);
export const actorEnum = pgEnum("actor_type", ["USER", "AI", "SYSTEM"]);

const id = () => text("id").primaryKey().$defaultFn(createId);
const created = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();
const updated = () =>
  timestamp("updated_at", { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date());

export const users = pgTable("users", {
  id: id(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  // two step sign in: the authenticator secret (encrypted), one time backup codes (hashed), and the last code step used
  totpSecret: text("totp_secret"),
  totpEnabled: boolean("totp_enabled").default(false).notNull(),
  totpBackup: text("totp_backup").array().default([]).notNull(),
  totpLastStep: integer("totp_last_step").default(0).notNull(),
  role: roleEnum("role").default("MEMBER").notNull(),
  // modules this user may open: clients, projects, finance, ai, inbox, calendar
  modules: text("modules").array().default(["clients", "projects", "ai"]).notNull(),
  // AI providers a member may use; empty array means every enabled provider
  aiProviders: text("ai_providers").array().default([]).notNull(),
  monthlyAiCap: doublePrecision("monthly_ai_cap"),
  dailyAiCap: doublePrecision("daily_ai_cap"), // paid AI limit per day in USD; empty means no daily limit
  weeklyAiCap: doublePrecision("weekly_ai_cap"), // per week (Monday to Sunday)
  active: boolean("active").default(true).notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  createdAt: created(),
  updatedAt: updated(),
});

export const sessions = pgTable("sessions", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  userAgent: text("user_agent"),
  ip: text("ip"),
  createdAt: created(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revoked: boolean("revoked").default(false).notNull(),
});

export const clients = pgTable("clients", {
  id: id(),
  name: text("name").notNull(),
  company: text("company"),
  email: text("email"),
  phone: text("phone"),
  address: text("address"),
  status: text("status").default("active").notNull(), // lead, active, past
  notes: text("notes"),
  ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
  updatedAt: updated(),
});

export const projects = pgTable("projects", {
  id: id(),
  name: text("name").notNull(),
  description: text("description"),
  status: text("status").default("active").notNull(), // planning, active, on_hold, done
  budget: doublePrecision("budget"),
  dueDate: timestamp("due_date", { withTimezone: true }),
  clientId: text("client_id").references(() => clients.id, { onDelete: "set null" }),
  createdAt: created(),
  updatedAt: updated(),
});

export const tasks = pgTable("tasks", {
  id: id(),
  title: text("title").notNull(),
  details: text("details"),
  status: text("status").default("todo").notNull(), // todo, doing, done
  priority: text("priority").default("normal").notNull(), // low, normal, high
  dueDate: timestamp("due_date", { withTimezone: true }),
  projectId: text("project_id").references(() => projects.id, { onDelete: "cascade" }),
  assigneeId: text("assignee_id").references(() => users.id, { onDelete: "set null" }),
  creatorId: text("creator_id").references(() => users.id, { onDelete: "set null" }),
  // personal tasks are only ever visible to the person who created them
  personal: boolean("personal").default(false).notNull(),
  createdAt: created(),
  updatedAt: updated(),
});

export const invoices = pgTable("invoices", {
  id: id(),
  number: text("number").notNull().unique(),
  kind: text("kind").default("invoice").notNull(), // invoice, quote
  status: text("status").default("draft").notNull(), // draft, sent, part_paid, paid, overdue, void
  currency: text("currency").default("GBP").notNull(),
  issueDate: timestamp("issue_date", { withTimezone: true }).defaultNow().notNull(),
  dueDate: timestamp("due_date", { withTimezone: true }),
  depositPercent: doublePrecision("deposit_percent"),
  notes: text("notes"),
  clientId: text("client_id").references(() => clients.id, { onDelete: "set null" }),
  projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
  planId: text("plan_id"),
  stripeLinkId: text("stripe_link_id"),
  stripeLinkUrl: text("stripe_link_url"),
  createdAt: created(),
  updatedAt: updated(),
});

export const invoiceItems = pgTable("invoice_items", {
  id: id(),
  invoiceId: text("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
  description: text("description").notNull(),
  quantity: doublePrecision("quantity").default(1).notNull(),
  unitPrice: doublePrecision("unit_price").notNull(),
});

export const payments = pgTable("payments", {
  id: id(),
  invoiceId: text("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
  amount: doublePrecision("amount").notNull(),
  method: text("method"),
  paidAt: timestamp("paid_at", { withTimezone: true }).defaultNow().notNull(),
});

export const expenses = pgTable("expenses", {
  id: id(),
  description: text("description").notNull(),
  category: text("category").default("general").notNull(),
  amount: doublePrecision("amount").notNull(),
  currency: text("currency").default("GBP").notNull(),
  spentAt: timestamp("spent_at", { withTimezone: true }).defaultNow().notNull(),
  // personal expenses belong to one person and never count in business totals
  personal: boolean("personal").default(false).notNull(),
  userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
});

export const conversations = pgTable("conversations", {
  id: id(),
  title: text("title").default("New chat").notNull(),
  scope: scopeEnum("scope").default("BUSINESS").notNull(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  sharedWith: text("shared_with").array().default([]).notNull(), // colleagues who can read and write this business chat
  createdAt: created(),
  updatedAt: updated(),
});

export const messages = pgTable("messages", {
  id: id(),
  conversationId: text("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  role: text("role").notNull(), // user, assistant
  authorId: text("author_id").references(() => users.id, { onDelete: "set null" }), // who wrote a user message
  content: text("content").notNull(),
  provider: text("provider"),
  model: text("model"),
  tokensIn: integer("tokens_in"),
  tokensOut: integer("tokens_out"),
  costUsd: doublePrecision("cost_usd"),
  createdAt: created(),
});

export const memoryNotes = pgTable("memory_notes", {
  id: id(),
  scope: scopeEnum("scope").default("BUSINESS").notNull(),
  content: text("content").notNull(),
  tags: text("tags").array().default([]).notNull(),
  source: text("source").default("manual").notNull(), // manual, chat
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: created(),
  updatedAt: updated(),
});

export const activityLog = pgTable(
  "activity_log",
  {
    id: id(),
    actorType: actorEnum("actor_type").default("USER").notNull(),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id"),
    summary: text("summary").notNull(),
    meta: jsonb("meta"),
    ip: text("ip"),
    createdAt: created(),
  },
  (t) => [index("activity_created_idx").on(t.createdAt), index("activity_user_idx").on(t.userId)],
);

export const googleAccounts = pgTable("google_accounts", {
  id: id(),
  userId: text("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  accessToken: text("access_token").notNull(),
  refreshToken: text("refresh_token"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  createdAt: created(),
  updatedAt: updated(),
});

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: updated(),
});

export type User = typeof users.$inferSelect;
export type Client = typeof clients.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type Invoice = typeof invoices.$inferSelect;
export type InvoiceItem = typeof invoiceItems.$inferSelect;

/** IMAP and SMTP mailboxes (20i, cPanel and similar). Passwords are encrypted at rest. */
export const mailAccounts = pgTable("mail_accounts", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  email: text("email").notNull(),
  username: text("username").notNull(),
  passwordEnc: text("password_enc").notNull(),
  imapHost: text("imap_host").notNull(),
  imapPort: integer("imap_port").default(993).notNull(),
  smtpHost: text("smtp_host").notNull(),
  smtpPort: integer("smtp_port").default(465).notNull(),
  // PERSONAL: only the person who connected it, never shared. BUSINESS: that person, the owner, and the colleagues listed in sharedWith
  scope: scopeEnum("scope").default("PERSONAL").notNull(),
  sharedWith: text("shared_with").array().default([]).notNull(),
  // added to the end of every email sent from this mailbox
  signature: text("signature"),
  // the inbox agent reads new mail from watched mailboxes
  watch: boolean("watch").default(false).notNull(),
  lastUid: integer("last_uid"),
  uidValidity: text("uid_validity"),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: created(),
  updatedAt: updated(),
});
export type MailAccount = typeof mailAccounts.$inferSelect;

/** Everything the inbox agent picks up: emails from watched mailboxes, website leads, and drafts it raises itself (invoice emails, reminders). Nothing is sent without approval. */
export const queueItems = pgTable(
  "queue_items",
  {
    id: id(),
    source: text("source").notNull(), // email, website, invoice, reminder
    status: text("status").default("new").notNull(), // new, drafted, sent, dismissed, failed
    mailAccountId: text("mail_account_id").references(() => mailAccounts.id, { onDelete: "set null" }),
    externalId: text("external_id"), // message id, lead id, invoice id
    fromName: text("from_name"),
    fromEmail: text("from_email"),
    subject: text("subject"),
    body: text("body"),
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
    clientId: text("client_id").references(() => clients.id, { onDelete: "set null" }),
    invoiceId: text("invoice_id").references(() => invoices.id, { onDelete: "set null" }),
    category: text("category"),
    urgency: text("urgency"),
    summary: text("summary"),
    spam: boolean("spam").default(false).notNull(),
    draftTo: text("draft_to"),
    draftCc: text("draft_cc"),
    draftSubject: text("draft_subject"),
    draftBody: text("draft_body"),
    inReplyTo: text("in_reply_to"),
    references: text("references"),
    aiModel: text("ai_model"),
    error: text("error"),
    handledBy: text("handled_by").references(() => users.id, { onDelete: "set null" }),
    handledAt: timestamp("handled_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("queue_status_idx").on(t.status), index("queue_external_idx").on(t.externalId)],
);

/** Monthly or yearly services that turn into invoices automatically (hosting, care plans, VoIP). */
export const plans = pgTable("plans", {
  id: id(),
  clientId: text("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  description: text("description").notNull(),
  amount: doublePrecision("amount").notNull(),
  quantity: doublePrecision("quantity").default(1).notNull(),
  currency: text("currency").default("GBP").notNull(),
  interval: text("interval").default("monthly").notNull(), // monthly, yearly
  nextDate: timestamp("next_date", { withTimezone: true }).notNull(),
  dueDays: integer("due_days").default(14).notNull(),
  active: boolean("active").default(true).notNull(),
  createdAt: created(),
  updatedAt: updated(),
});

/** Background jobs and when they last ran. Their schedules live here so the owner can change them. */
export const routines = pgTable("routines", {
  key: text("key").primaryKey(),
  enabled: boolean("enabled").default(true).notNull(),
  everyMinutes: integer("every_minutes"), // for frequent jobs
  atTime: text("at_time"), // "07:30" London time for daily or weekly jobs
  weekday: integer("weekday"), // 1 Monday ... 7 Sunday for weekly jobs
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastStatus: text("last_status"),
  lastResult: text("last_result"),
  updatedAt: updated(),
});
export type QueueItem = typeof queueItems.$inferSelect;
export type Plan = typeof plans.$inferSelect;

/** Sales opportunities. A deal moves lead, contacted, quoted, negotiating, then won or lost. */
export const deals = pgTable("deals", {
  id: id(),
  clientId: text("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  value: doublePrecision("value"),
  currency: text("currency").default("GBP").notNull(),
  stage: text("stage").default("lead").notNull(),
  source: text("source"), // email, website, prospecting, manual
  ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
  followUpDays: integer("follow_up_days").default(3).notNull(),
  followUps: integer("follow_ups").default(0).notNull(),
  lastContactAt: timestamp("last_contact_at", { withTimezone: true }),
  nextFollowUpAt: timestamp("next_follow_up_at", { withTimezone: true }),
  lostReason: text("lost_reason"),
  notes: text("notes"),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  createdAt: created(),
  updatedAt: updated(),
});

/** Businesses found by the prospecting agent. Anyone marked not interested is never contacted again. */
export const prospects = pgTable("prospects", {
  id: id(),
  name: text("name").notNull(),
  website: text("website"),
  domain: text("domain").unique(),
  email: text("email"),
  phone: text("phone"),
  location: text("location"),
  sector: text("sector"),
  query: text("query"),
  score: integer("score"),
  reason: text("reason"),
  checks: jsonb("checks"),
  outreachSubject: text("outreach_subject"),
  outreachBody: text("outreach_body"),
  callScript: text("call_script"),
  status: text("status").default("new").notNull(), // new, queued, contacted, called, not_interested, converted
  clientId: text("client_id").references(() => clients.id, { onDelete: "set null" }),
  notes: text("notes"),
  createdAt: created(),
  updatedAt: updated(),
});

/** Websites watched for downtime and certificate expiry. */
export const monitors = pgTable("monitors", {
  id: id(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  clientId: text("client_id").references(() => clients.id, { onDelete: "set null" }),
  enabled: boolean("enabled").default(true).notNull(),
  isPublic: boolean("is_public").default(false).notNull(),
  status: text("status").default("unknown").notNull(), // up, down, unknown
  lastCode: integer("last_code"),
  lastMs: integer("last_ms"),
  lastError: text("last_error"),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  downSince: timestamp("down_since", { withTimezone: true }),
  sslExpiresAt: timestamp("ssl_expires_at", { withTimezone: true }),
  // settings
  keyword: text("keyword"), // text that must appear on the page
  slowMs: integer("slow_ms").default(4000).notNull(), // slower than this, three checks running, counts as slow
  slowStreak: integer("slow_streak").default(0).notNull(),
  // what the last full check found
  title: text("title"),
  contentHash: text("content_hash"),
  contentChangedAt: timestamp("content_changed_at", { withTimezone: true }),
  finalUrl: text("final_url"),
  ips: text("ips").array().default([]).notNull(),
  nameservers: text("nameservers").array().default([]).notNull(),
  scripts: text("scripts").array().default([]).notNull(), // outside hosts the page loads scripts and frames from
  server: text("server"),
  sslIssuer: text("ssl_issuer"),
  sslTrusted: boolean("ssl_trusted"),
  timing: jsonb("timing").$type<{ dns: number; connect: number; tls: number; ttfb: number; total: number }>(),
  findings: jsonb("findings").$type<{ id: string; level: "critical" | "warning" | "info"; title: string; fix: string }[]>(),
  grade: text("grade"),
  deepCheckedAt: timestamp("deep_checked_at", { withTimezone: true }),
  exposureCheckedAt: timestamp("exposure_checked_at", { withTimezone: true }),
  createdAt: created(),
});

/** Everything that went wrong with a site, with exact start and end times. endedAt empty means it is still happening. */
export const monitorIncidents = pgTable(
  "monitor_incidents",
  {
    id: id(),
    monitorId: text("monitor_id").notNull().references(() => monitors.id, { onDelete: "cascade" }),
    key: text("key").notNull(), // one open incident per key and site, for example down, slow, exposed:/.env
    kind: text("kind").notNull(), // down, slow, defaced, redirect, spam, script, dns, ssl, exposed, keyword, content, challenge
    severity: text("severity").notNull(), // critical, warning, info
    title: text("title").notNull(),
    detail: text("detail"),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [index("incidents_monitor_idx").on(t.monitorId, t.startedAt)],
);
export type MonitorIncident = typeof monitorIncidents.$inferSelect;

export const monitorChecks = pgTable(
  "monitor_checks",
  {
    id: id(),
    monitorId: text("monitor_id").notNull().references(() => monitors.id, { onDelete: "cascade" }),
    at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
    ok: boolean("ok").notNull(),
    code: integer("code"),
    ms: integer("ms"),
    error: text("error"),
  },
  (t) => [index("checks_monitor_at_idx").on(t.monitorId, t.at)],
);
export type Deal = typeof deals.$inferSelect;
export type Prospect = typeof prospects.$inferSelect;
export type Monitor = typeof monitors.$inferSelect;

/**
 * A change to a hosted site that waits for a person to approve it. Nothing here runs by itself:
 * proposed, then approved, then a backup is taken, then the change is made, then the site is checked.
 */
export const siteChanges = pgTable(
  "site_changes",
  {
    id: id(),
    packageId: text("package_id").notNull(),
    site: text("site").notNull(),
    kind: text("kind").notNull(), // wp_core_update, wp_core_repair, force_https, php_version, block_ip, unblock_ip, plugin_off, plugin_remove, theme_remove, restore_staging
    title: text("title").notNull(),
    detail: text("detail"),
    params: jsonb("params").$type<Record<string, unknown>>().default({}).notNull(),
    risk: text("risk").default("low").notNull(), // low, medium, high
    needsBackup: boolean("needs_backup").default(true).notNull(),
    status: text("status").default("proposed").notNull(), // proposed, queued, backing_up, applying, checking, done, failed, blocked, dismissed
    backupMethod: text("backup_method"),
    log: jsonb("log").$type<{ at: string; text: string }[]>().default([]).notNull(),
    result: text("result"),
    proposedBy: text("proposed_by").default("system").notNull(), // system, or the name of the person who asked
    approvedById: text("approved_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("site_changes_status_idx").on(t.status), index("site_changes_package_idx").on(t.packageId)],
);

/** What was found the last time each hosting package was looked at: versions, updates due, core file check. */
export const siteSnapshots = pgTable("site_snapshots", {
  packageId: text("package_id").primaryKey(),
  name: text("name").notNull(),
  type: text("type"),
  data: jsonb("data").$type<SiteSnapshot>().notNull(),
  checkedAt: timestamp("checked_at", { withTimezone: true }).defaultNow().notNull(),
});
export type SiteItem = { name: string; title: string; status: string; version: string; to: string };
export type SiteSnapshot = {
  platform: string; url: string | null; php: string | null; forceSsl: boolean | null; hasCert: boolean;
  wp: { current: string; latest: string | null; updateType: string | null } | null;
  plugins: SiteItem[]; themes: SiteItem[]; coreChanged: string[]; coreExtra: string[];
  error?: string;
};
export type SiteChange = typeof siteChanges.$inferSelect;
