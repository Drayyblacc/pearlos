import {
  pgTable, text, timestamp, boolean, doublePrecision, integer, jsonb, pgEnum, index, uniqueIndex,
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

/**
 * One row per password reset link sent. Only a fingerprint of the link is kept, so reading this table
 * does not give anyone a working link.
 */
export const passwordResets = pgTable("password_resets", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: created(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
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
  // this client's record in the client app, once the two are joined
  appId: text("app_id"),
  // fingerprint of what the client app was last sent, so only a real change is sent again
  appPushHash: text("app_push_hash"),
  ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
  updatedAt: updated(),
});

/**
 * An agreement a client is asked to sign. Pearl OS keeps the exact file offered and its fingerprint, the record of
 * who signed and when, and the signed copy it builds from the two. Signing itself happens in the client app.
 */
export const agreements = pgTable("agreements", {
  id: id(),
  clientId: text("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  summary: text("summary"),
  status: text("status").default("draft").notNull(), // draft, offered, signed, withdrawn
  fileName: text("file_name").notNull(),
  pdf: text("pdf").notNull(), // base64 of the exact file offered
  sha256: text("sha256").notNull(),
  signerEmail: text("signer_email"), // when set, only this person may sign
  remoteId: text("remote_id"), // the agreement's id in the client app
  linkUrl: text("link_url"), // one time signing link for someone with no login
  offeredAt: timestamp("offered_at", { withTimezone: true }),
  signedAt: timestamp("signed_at", { withTimezone: true }),
  // who signed, how, when and from where, as the client app recorded it
  evidence: jsonb("evidence").$type<{ typedName: string; signerEmail: string; method: string; signedAt: string; ip?: string; userAgent?: string; documentSha256?: string }>(),
  signedPdf: text("signed_pdf"), // base64 of the signed copy
  copySentAt: timestamp("copy_sent_at", { withTimezone: true }), // signed copy emailed to the client
  filedAt: timestamp("filed_at", { withTimezone: true }), // signed copy filed in the client's Documents in the app
  lastError: text("last_error"),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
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
  // one line under the client's address saying what the invoice is for
  subject: text("subject"),
  notes: text("notes"),
  // a statement printed in bold under the notes, such as which agreement paying the invoice accepts
  terms: text("terms"),
  clientId: text("client_id").references(() => clients.id, { onDelete: "set null" }),
  projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
  planId: text("plan_id"),
  stripeLinkId: text("stripe_link_id"),
  stripeLinkUrl: text("stripe_link_url"),
  // what was last sent to the client app for this invoice, so it is only sent again when something changed
  appPushHash: text("app_push_hash"),
  createdAt: created(),
  updatedAt: updated(),
});

export const invoiceItems = pgTable("invoice_items", {
  id: id(),
  invoiceId: text("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
  description: text("description").notNull(),
  // the smaller line under the description, and the dates the line covers
  detail: text("detail"),
  period: text("period"),
  quantity: doublePrecision("quantity").default(1).notNull(),
  unitPrice: doublePrecision("unit_price").notNull(),
});

export const payments = pgTable("payments", {
  id: id(),
  invoiceId: text("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
  amount: doublePrecision("amount").notNull(),
  method: text("method"),
  paidAt: timestamp("paid_at", { withTimezone: true }).defaultNow().notNull(),
  // for an invoice in another currency: the home money that actually arrived. Empty until it is known.
  homeAmount: doublePrecision("home_amount"),
});

/** One client's Direct Debit: the permission, held by Stripe, to collect from their bank account. No bank details are kept here beyond the last four digits. */
export const directDebits = pgTable("direct_debits", {
  id: id(),
  clientId: text("client_id").notNull().unique().references(() => clients.id, { onDelete: "cascade" }),
  status: text("status").default("invited").notNull(), // invited, active, failed, ended
  stripeCustomerId: text("stripe_customer_id").notNull(),
  sessionId: text("session_id"),
  sessionUrl: text("session_url"),
  sessionExpires: timestamp("session_expires", { withTimezone: true }),
  paymentMethodId: text("payment_method_id"),
  mandateId: text("mandate_id"),
  last4: text("last4"),
  note: text("note"),
  createdBy: text("created_by").default("").notNull(),
  createdAt: created(),
  updatedAt: updated(),
});

/** One collection of one invoice by Direct Debit. Nothing is asked of the bank until the owner approves it. */
export const ddCollections = pgTable(
  "dd_collections",
  {
    id: id(),
    invoiceId: text("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
    amount: doublePrecision("amount").notNull(),
    status: text("status").default("waiting").notNull(), // waiting, processing, paid, failed, skipped
    intentId: text("intent_id"),
    failure: text("failure"),
    askedBy: text("asked_by").default("").notNull(),
    approvedBy: text("approved_by"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("dd_collections_invoice_idx").on(t.invoiceId)],
);

/**
 * Exchange rates kept day by day, so totals in home money still work when the source cannot be reached.
 * rate = how much home money one unit of the currency was worth on that day.
 */
export const fxRates = pgTable("fx_rates", {
  id: id(),
  day: text("day").notNull(), // YYYY-MM-DD, the day the rate was published for
  currency: text("currency").notNull(),
  home: text("home").notNull(),
  rate: doublePrecision("rate").notNull(),
  source: text("source").default("ECB").notNull(), // ECB, or manual when typed by a person
  createdAt: created(),
}, (x) => [uniqueIndex("fx_rates_day_currency_home").on(x.day, x.currency, x.home)]);

/**
 * Files kept against a client, such as their agreement. One marked withInvoices is attached to every invoice
 * email to that client. The file itself is held as text so it travels with every backup.
 */
export const clientFiles = pgTable("client_files", {
  id: id(),
  clientId: text("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  data: text("data").notNull(), // base64
  withInvoices: boolean("with_invoices").default(false).notNull(),
  uploadedBy: text("uploaded_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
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
  // "password" or "google". A Google mailbox signs in with a short lived token, and password_enc then holds the long lived one it is renewed from
  auth: text("auth").default("password").notNull(),
  // added to the end of every email sent from this mailbox
  signature: text("signature"),
  // a saved signature used for this mailbox unless another is picked when writing. Wins over the plain one above
  defaultSignatureId: text("default_signature_id"),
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

/** Signatures a person has saved to reuse. Picked when writing, or copied in as a mailbox's standing signature. */
export const mailSignatures = pgTable("mail_signatures", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  // the plain words, used for the text version of an email and wherever a design cannot be shown
  body: text("body").notNull(),
  // the designed version: formatting, tables and pictures (pictures are held inside it). Empty for a plain text signature
  html: text("html"),
  createdAt: created(),
});
export type MailSignature = typeof mailSignatures.$inferSelect;

/**
 * One row per sent email whose sender asked to be told when it is opened. Only a count and times are kept:
 * never the reader's address on the network, device or location.
 */
export const mailTracking = pgTable(
  "mail_tracking",
  {
    id: id(),
    token: text("token").notNull().unique(),
    accountId: text("account_id").notNull().references(() => mailAccounts.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    messageId: text("message_id"),
    toAddr: text("to_addr").notNull(),
    subject: text("subject").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).defaultNow().notNull(),
    opens: integer("opens").default(0).notNull(),
    firstOpenAt: timestamp("first_open_at", { withTimezone: true }),
    lastOpenAt: timestamp("last_open_at", { withTimezone: true }),
  },
  (t) => [index("mail_tracking_msg_idx").on(t.accountId, t.messageId)],
);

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
  // the first day of the next period to be billed
  nextDate: timestamp("next_date", { withTimezone: true }).notNull(),
  // the day of the month each period starts on; 31 means the last day of whatever month it is
  anchorDay: integer("anchor_day"),
  // how many days before the period starts its invoice is raised, for work billed in advance
  leadDays: integer("lead_days").default(0).notNull(),
  dueDays: integer("due_days").default(14).notNull(),
  active: boolean("active").default(true).notNull(),
  // the care plan in the client app this was brought in from, so it is never brought in twice
  appId: text("app_id"),
  appPushHash: text("app_push_hash"),
  createdAt: created(),
  updatedAt: updated(),
});

/**
 * A change to a client or a plan asked for by someone other than the owner. Nothing changes until the owner approves it.
 * `before` and `after` hold only the fields involved, so the owner sees exactly what would change.
 */
export const changeRequests = pgTable("change_requests", {
  id: id(),
  entity: text("entity").notNull(), // client, plan
  entityId: text("entity_id"), // empty for a plan that does not exist yet
  op: text("op").notNull(), // update, create, delete
  clientId: text("client_id").references(() => clients.id, { onDelete: "cascade" }),
  label: text("label").notNull(), // what it is about, in words, kept so it still reads after the thing is gone
  before: jsonb("before").$type<Record<string, unknown>>(),
  after: jsonb("after").$type<Record<string, unknown>>(),
  status: text("status").default("waiting").notNull(), // waiting, approved, rejected
  requestedBy: text("requested_by").references(() => users.id, { onDelete: "set null" }),
  decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  note: text("note"),
  createdAt: created(),
}, (x) => [index("change_requests_status_idx").on(x.status)]);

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
/** A file moved out of a site because the malware scan flagged it. Nothing here is ever deleted without the owner asking. */
export const quarantine = pgTable(
  "quarantine",
  {
    id: id(),
    packageId: text("package_id").notNull(),
    site: text("site").notNull(),
    path: text("path").notNull(),        // where it was, from the top of the account, for example public_html/wp-content/uploads/x.php
    heldAt: text("held_at").notNull(),   // where it is now, outside the website
    signature: text("signature").default("").notNull(),
    size: integer("size"),
    sha256: text("sha256"),
    signs: jsonb("signs").$type<string[]>().default([]).notNull(), // what was seen inside the file, in plain words
    status: text("status").default("held").notNull(), // held, put_back, removed
    movedBy: text("moved_by").default("").notNull(),
    createdAt: created(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedBy: text("ended_by"),
  },
  (t) => [index("quarantine_package_idx").on(t.packageId)],
);
export type Quarantined = typeof quarantine.$inferSelect;

export const siteChanges = pgTable(
  "site_changes",
  {
    id: id(),
    packageId: text("package_id").notNull(),
    site: text("site").notNull(),
    kind: text("kind").notNull(), // wp_core_update, wp_core_repair, force_https, php_version, block_ip, unblock_ip, plugin_off, plugin_remove, theme_remove, restore_staging, quarantine_file, quarantine_restore, quarantine_remove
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

/* ---------------- privacy: where your details are exposed, and the work of getting them taken down ---------------- */

/**
 * The details being protected: each email address, phone number, present and past address, name and
 * identity number, so a removal request can say exactly what to take down. Everything in here is
 * personal, which in this module means only the person it belongs to ever reads it back: not a
 * colleague, and not another owner. That is enforced per row in src/lib/privacy.ts, not by rank.
 */
export const privacyIdentities = pgTable(
  "privacy_identities",
  {
    id: id(),
    ownerId: text("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    scope: scopeEnum("scope").default("PERSONAL").notNull(),
    kind: text("kind").notNull(), // email, phone, address, name, dob, nino, passport, driving_licence, username
    label: text("label"), // what you call it: "main email", "the old flat"
    value: text("value"), // SENSITIVE. The plain value, for everything that has to be matched or shown
    secretEnc: text("secret_enc"), // SENSITIVE. Used instead of value for identity numbers, which are never searched
    mask: text("mask"), // what is shown on screen when the value is encrypted, for example ••••1234
    normalised: text("normalised").notNull(), // lower case and trimmed; spots duplicates and matches findings
    postcode: text("postcode"), // addresses only, so a listing can be compared against this one
    validFrom: timestamp("valid_from", { withTimezone: true }), // address history: when you moved in
    validTo: timestamp("valid_to", { withTimezone: true }), // and out; empty means this is where you are now
    current: boolean("current").default(true).notNull(),
    monitor: boolean("monitor").default(false).notNull(), // include this one in the breach checks
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }), // last check that actually got an answer
    lastAnalyticsAt: timestamp("last_analytics_at", { withTimezone: true }), // last time the fuller details were fetched
    lastFoundAt: timestamp("last_found_at", { withTimezone: true }),
    // SENSITIVE: the kinds of detail that appeared across all of this address's leaks, for example
    // password, dob, ssn. One source gives this as a single list rather than per breach, so it is
    // kept on the address rather than pretending to know which breach each one came from.
    leakedFields: text("leaked_fields").array().default([]).notNull(),
    leakRecords: integer("leak_records"), // how many individual records out there mention this address
    notes: text("notes"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    index("privacy_identity_owner_idx").on(t.ownerId, t.kind),
    uniqueIndex("privacy_identity_unique_idx").on(t.ownerId, t.kind, t.normalised),
  ],
);
export type PrivacyIdentity = typeof privacyIdentities.$inferSelect;

/**
 * The public list of known data breaches, kept on this computer so a finding can be explained in full
 * without asking the breach database about your addresses again. Public reference information, not
 * personal, and the one privacy table that is safe to name out loud.
 */
export const privacyBreaches = pgTable("privacy_breaches", {
  key: text("key").primaryKey(), // the breach name in lower case, for example "linkedin"
  name: text("name").notNull(),
  domain: text("domain"),
  industry: text("industry"),
  description: text("description"),
  breachedDate: timestamp("breached_date", { withTimezone: true }),
  exposedRecords: integer("exposed_records"),
  exposedData: text("exposed_data").array().default([]).notNull(), // Email addresses, Passwords, Phone numbers
  passwordRisk: text("password_risk"), // plaintext, easytocrack, hardtocrack, unknown
  verified: boolean("verified").default(false).notNull(),
  sensitive: boolean("sensitive").default(false).notNull(),
  source: text("source").notNull(), // xon, hibp
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).defaultNow().notNull(),
});
export type PrivacyBreach = typeof privacyBreaches.$inferSelect;

/** A finding: this address of yours turned up in that breach. Sensitive throughout. */
export const privacyExposures = pgTable(
  "privacy_exposures",
  {
    id: id(),
    identityId: text("identity_id").notNull().references(() => privacyIdentities.id, { onDelete: "cascade" }),
    breachKey: text("breach_key"), // joins to privacy_breaches when the catalogue knows this one
    breachName: text("breach_name").notNull(), // exactly as the breach database named it
    dataClasses: text("data_classes").array().default([]).notNull(), // SENSITIVE: what was exposed, for example Passwords
    passwordRisk: text("password_risk"),
    xposedYear: integer("xposed_year"),
    xposedRecords: integer("xposed_records"),
    industry: text("industry"),
    domain: text("domain"),
    severity: text("severity").default("warning").notNull(), // critical, warning, info
    source: text("source").notNull(), // xon_check, xon_analytics, hibp, manual
    raw: jsonb("raw"), // SENSITIVE: the answer for this one finding, kept so nothing is lost in translation
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
    resolved: boolean("resolved").default(false).notNull(), // password changed, two step sign in switched on
    resolvedNote: text("resolved_note"),
    createdAt: created(), // when it was first seen, so "new since last time" is just this date
    updatedAt: updated(),
  },
  (t) => [
    uniqueIndex("privacy_exposure_unique_idx").on(t.identityId, t.breachName),
    index("privacy_exposure_identity_idx").on(t.identityId),
  ],
);
export type PrivacyExposure = typeof privacyExposures.$inferSelect;

/**
 * Every breach check that was made, whether or not it found anything. This is both the record of when
 * each address was last looked at and the count that keeps the free allowance from being used up, on
 * purpose: those are the same facts, and keeping them in one place means they cannot disagree.
 */
export const privacySweeps = pgTable(
  "privacy_sweeps",
  {
    id: id(),
    identityId: text("identity_id").references(() => privacyIdentities.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(), // xon, xon_analytics, hibp
    at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
    ok: boolean("ok").default(false).notNull(),
    code: integer("code"),
    found: integer("found").default(0).notNull(),
    error: text("error"),
  },
  (t) => [index("privacy_sweep_at_idx").on(t.provider, t.at), index("privacy_sweep_identity_idx").on(t.identityId, t.at)],
);

/**
 * Who holds or publishes personal details, and how to make them stop: the checklist. Public business
 * information. The ones marked rootCause are the feeds other sites copy from, so they come first: deal
 * with a people search site but not the register it copies, and the listing returns within months.
 */
export const privacyTargets = pgTable(
  "privacy_targets",
  {
    id: id(),
    slug: text("slug").notNull().unique(), // stable name, so the starting list can be added again without duplicates
    name: text("name").notNull(),
    website: text("website"),
    jurisdiction: text("jurisdiction").default("UK").notNull(), // UK, EU, US, GLOBAL
    category: text("category").notNull(), // electoral_register, people_search, directory, data_broker, credit_marketing, search_engine, registry, preference_service
    method: text("method").default("web_form").notNull(), // email, web_form, post, portal, phone, council
    contactEmail: text("contact_email"),
    dpoEmail: text("dpo_email"),
    formUrl: text("form_url"),
    postalAddress: text("postal_address"),
    privacyPolicyUrl: text("privacy_policy_url"),
    contactVerifiedAt: timestamp("contact_verified_at", { withTimezone: true }), // empty means nobody has checked this address still works
    legalBasis: text("legal_basis").default("uk_gdpr_17").notNull(), // uk_gdpr_17 erasure, uk_gdpr_21 objection to marketing, both, pecr, source_optout, voluntary
    rootCause: boolean("root_cause").default(false).notNull(),
    requiresId: boolean("requires_id").default(false).notNull(), // they ask for identity documents, which widens your exposure rather than narrowing it
    responseDays: integer("response_days").default(30).notNull(),
    regulator: text("regulator").default("ICO").notNull(), // ICO, the national data protection authority, CPPA
    recheckDays: integer("recheck_days").default(180), // how long before a listing is worth looking at again
    priority: integer("priority").default(50).notNull(),
    active: boolean("active").default(true).notNull(),
    source: text("source").default("seed").notNull(), // seed, cppa_csv, manual
    notes: text("notes"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("privacy_target_category_idx").on(t.category), index("privacy_target_priority_idx").on(t.active, t.priority)],
);
export type PrivacyTarget = typeof privacyTargets.$inferSelect;

/**
 * One request to one organisation, and the clock that goes with it. dueAt and escalateAt are fixed the
 * moment it is sent and are never worked out again, so a computer that was asleep for a week still
 * knows exactly what ran out of time while it was switched off. targetName and legalBasis are copies
 * on purpose: the record of what you asserted must not change when the checklist is later tidied up.
 */
export const privacyRequests = pgTable(
  "privacy_requests",
  {
    id: id(),
    ownerId: text("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    scope: scopeEnum("scope").default("PERSONAL").notNull(),
    targetId: text("target_id").references(() => privacyTargets.id, { onDelete: "set null" }),
    targetName: text("target_name").notNull(),
    tag: text("tag").notNull().unique(), // short code in the subject line, for example PRV-7F3K, used to match their reply
    kind: text("kind").notNull(), // erasure, objection, sar, optout, correction
    legalBasis: text("legal_basis").notNull(),
    identityIds: text("identity_ids").array().default([]).notNull(), // which of your details this one covers
    channel: text("channel").default("email").notNull(), // email, web_form, post, portal
    status: text("status").default("draft").notNull(), // draft, sent, acknowledged, in_progress, complete, partial, refused, no_response, escalated, abandoned
    draftSubject: text("draft_subject"),
    draftBody: text("draft_body"), // SENSITIVE: the letter as it stands, before anyone sends it
    sentAt: timestamp("sent_at", { withTimezone: true }),
    dueAt: timestamp("due_at", { withTimezone: true }), // one calendar month after it went out
    extendedTo: timestamp("extended_to", { withTimezone: true }), // they may lawfully take longer for a complicated request, if they tell you so
    escalateAt: timestamp("escalate_at", { withTimezone: true }), // when complaining to the regulator becomes reasonable
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    chaseCount: integer("chase_count").default(0).notNull(),
    lastChaseAt: timestamp("last_chase_at", { withTimezone: true }),
    overdueNotifiedAt: timestamp("overdue_notified_at", { withTimezone: true }), // so a week of missed checks still only tells you once
    escalateNotifiedAt: timestamp("escalate_notified_at", { withTimezone: true }),
    outcome: text("outcome"), // removed, partially_removed, refused, no_record, no_response, needs_id
    refusedReason: text("refused_reason"), // a refusal can be entirely lawful, so it is written down rather than treated as failure
    verifiedAt: timestamp("verified_at", { withTimezone: true }), // when you last looked for yourself to see whether it had really gone
    verifiedResult: text("verified_result"), // gone, still_there, could_not_tell
    recheckAt: timestamp("recheck_at", { withTimezone: true }), // they often put it back: look again on this date
    messageId: text("message_id"),
    threadRefs: text("thread_refs").array().default([]).notNull(), // every Message-ID in this conversation, for matching replies
    mailAccountId: text("mail_account_id").references(() => mailAccounts.id, { onDelete: "set null" }),
    escalationRef: text("escalation_ref"), // the regulator's case number
    notes: text("notes"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    index("privacy_request_status_idx").on(t.status),
    index("privacy_request_due_idx").on(t.dueAt),
    index("privacy_request_escalate_idx").on(t.escalateAt),
    index("privacy_request_owner_idx").on(t.ownerId),
  ],
);
export type PrivacyRequest = typeof privacyRequests.$inferSelect;

/**
 * Append only: exactly what was sent or received, when, and a fingerprint of it, so you can show
 * afterwards that nothing was changed. The requests table holds what is true now; this holds the
 * history, which is what a regulator would ask to see.
 */
export const privacyEvents = pgTable(
  "privacy_events",
  {
    id: id(),
    requestId: text("request_id").notNull().references(() => privacyRequests.id, { onDelete: "cascade" }),
    at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
    kind: text("kind").notNull(), // drafted, edited, sent, bounced, acknowledged, reply, chased, overdue, escalated, completed, refused, verified, note
    direction: text("direction"), // out, in
    channel: text("channel"),
    actor: text("actor").notNull(), // the name of the person, or "system"
    subject: text("subject"),
    bodyEnc: text("body_enc"), // SENSITIVE: the words actually sent or received, encrypted at rest
    sha256: text("sha256"), // fingerprint of the plain words, so a record that was altered can be spotted without unlocking it
    toAddress: text("to_address"),
    fromAddress: text("from_address"),
    messageId: text("message_id"),
    inReplyTo: text("in_reply_to"),
    meta: jsonb("meta"), // the posting reference, a web form's confirmation number, an http status
  },
  (t) => [index("privacy_event_request_idx").on(t.requestId, t.at)],
);
export type PrivacyEvent = typeof privacyEvents.$inferSelect;

/**
 * What you found when you looked for yourself: your details on this site, on this date. A row saying
 * found = false, dated after a removal, is the only honest basis for saying a listing has gone. It is
 * also how a listing coming back becomes visible: found = true again, six months later.
 */
export const privacyFindings = pgTable(
  "privacy_findings",
  {
    id: id(),
    ownerId: text("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    targetId: text("target_id").notNull().references(() => privacyTargets.id, { onDelete: "cascade" }),
    identityId: text("identity_id").references(() => privacyIdentities.id, { onDelete: "set null" }),
    at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
    found: boolean("found").default(true).notNull(),
    url: text("url"), // SENSITIVE: the exact page the listing is on
    detail: text("detail"), // SENSITIVE: what the listing showed about you
    howFound: text("how_found").default("manual").notNull(), // manual, breach_api
    requestId: text("request_id").references(() => privacyRequests.id, { onDelete: "set null" }),
  },
  (t) => [index("privacy_finding_target_idx").on(t.targetId, t.at), index("privacy_finding_owner_idx").on(t.ownerId)],
);
export type PrivacyFinding = typeof privacyFindings.$inferSelect;
