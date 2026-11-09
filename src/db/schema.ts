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
  role: roleEnum("role").default("MEMBER").notNull(),
  // modules this user may open: clients, projects, finance, ai, inbox, calendar
  modules: text("modules").array().default(["clients", "projects", "ai"]).notNull(),
  // AI providers a member may use; empty array means every enabled provider
  aiProviders: text("ai_providers").array().default([]).notNull(),
  monthlyAiCap: doublePrecision("monthly_ai_cap"),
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
  createdAt: created(),
  updatedAt: updated(),
});

export const messages = pgTable("messages", {
  id: id(),
  conversationId: text("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  role: text("role").notNull(), // user, assistant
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
  createdAt: created(),
  updatedAt: updated(),
});
export type MailAccount = typeof mailAccounts.$inferSelect;
