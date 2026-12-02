import "server-only";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import { simpleParser } from "mailparser";
import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { db, t } from "@/db";
import type { MailAccount, User } from "@/db/schema";
import { decrypt } from "./crypto";
import { refusedSignIn, SignInRefused } from "./mailhost";

export const MAIL_PRESETS = {
  "20i": { label: "20i (Stackmail)", imapHost: "imap.stackmail.com", imapPort: 993, smtpHost: "smtp.stackmail.com", smtpPort: 465 },
  gmail: { label: "Gmail or Google Workspace", imapHost: "imap.gmail.com", imapPort: 993, smtpHost: "smtp.gmail.com", smtpPort: 465 },
  cpanel: { label: "cPanel hosting", imapHost: "mail.{domain}", imapPort: 993, smtpHost: "mail.{domain}", smtpPort: 465 },
  zoho: { label: "Zoho Mail (EU)", imapHost: "imap.zoho.eu", imapPort: 993, smtpHost: "smtp.zoho.eu", smtpPort: 465 },
  custom: { label: "Other", imapHost: "", imapPort: 993, smtpHost: "", smtpPort: 465 },
} as const;

type Who = Pick<User, "id" | "role">;

/**
 * Who can open a mailbox. Personal: only the person who connected it. Business: that person,
 * the owner, and the colleagues it has been shared with.
 */
export function canUseMailbox(user: Who, a: Pick<MailAccount, "userId" | "scope" | "sharedWith">) {
  if (a.userId === user.id) return true;
  if (a.scope === "PERSONAL") return false;
  return user.role === "OWNER" || a.sharedWith.includes(user.id);
}
const visibleTo = (user: Who) => or(
  eq(t.mailAccounts.userId, user.id),
  and(eq(t.mailAccounts.scope, "BUSINESS"), user.role === "OWNER" ? undefined : sql`${user.id} = any(${t.mailAccounts.sharedWith})`),
)!;

/** Every mailbox this person may open. businessOnly leaves personal mailboxes out (used in business chats). */
export async function myMailAccounts(user: Who, businessOnly = false) {
  return db.select().from(t.mailAccounts).where(businessOnly ? and(visibleTo(user), eq(t.mailAccounts.scope, "BUSINESS")) : visibleTo(user)).orderBy(t.mailAccounts.createdAt);
}

export async function mailAccountFor(user: Who, id: string) {
  const [a] = await db.select().from(t.mailAccounts).where(eq(t.mailAccounts.id, id));
  return a && canUseMailbox(user, a) ? a : null;
}

/**
 * Which Approvals items a person may see. Incoming email is only shown to people who can open the mailbox
 * it arrived in; everything else (website leads, invoices, follow ups, outreach) is shown to anyone with Approvals.
 */
export async function queueVisibleTo(user: Who) {
  const ids = (await myMailAccounts(user)).map((a) => a.id);
  const q = t.queueItems;
  return or(ne(q.source, "email"), isNull(q.mailAccountId), ids.length ? inArray(q.mailAccountId, ids) : sql`false`)!;
}

function imap(a: Pick<MailAccount, "imapHost" | "imapPort" | "username" | "passwordEnc">, password?: string) {
  return new ImapFlow({
    host: a.imapHost, port: a.imapPort, secure: a.imapPort === 993,
    auth: { user: a.username, pass: password ?? decrypt(a.passwordEnc) },
    logger: false, socketTimeout: 30_000,
  });
}

async function withImap<T>(a: Parameters<typeof imap>[0], fn: (c: ImapFlow) => Promise<T>, password?: string) {
  const c = imap(a, password);
  await c.connect();
  try { return await fn(c); } finally { await c.logout().catch(() => {}); }
}

/** Checks both IMAP and SMTP before an account is saved. Throws a readable error. */
export async function testMailAccount(a: { imapHost: string; imapPort: number; smtpHost: string; smtpPort: number; username: string }, password: string) {
  try {
    await withImap({ ...a, passwordEnc: "" }, async (c) => { await c.mailboxOpen("INBOX"); }, password);
  } catch (e) {
    const err = e as Error & { authenticationFailed?: boolean; responseText?: string; code?: string };
    if (err.authenticationFailed) throw new SignInRefused(refusedSignIn(a.imapHost, err.responseText));
    const why = err.code === "ENOTFOUND" ? "server name not found" : err.responseText || err.message;
    throw new Error(`Incoming mail (IMAP) failed: ${why}`);
  }
  try {
    await smtp({ ...a, passwordEnc: "" }, password).verify();
  } catch (e) { throw new Error(`Outgoing mail (SMTP) failed: ${(e as Error).message}`); }
}

function smtp(a: Pick<MailAccount, "smtpHost" | "smtpPort" | "username" | "passwordEnc">, password?: string) {
  return nodemailer.createTransport({
    host: a.smtpHost, port: a.smtpPort, secure: a.smtpPort === 465,
    auth: { user: a.username, pass: password ?? decrypt(a.passwordEnc) },
  });
}

export type MailRow = { uid: number; from: string; subject: string; date: Date | null; seen: boolean; hasAttachments: boolean };

export async function listFolders(a: MailAccount) {
  return withImap(a, async (c) => (await c.list()).map((f) => ({ path: f.path, name: f.name, special: f.specialUse ?? null })));
}

export async function listMessages(a: MailAccount, folder = "INBOX", search?: string, limit = 40): Promise<MailRow[]> {
  return withImap(a, async (c) => {
    const box = await c.mailboxOpen(folder, { readOnly: true });
    if (!box.exists) return [];
    let range: string | number[];
    if (search) {
      const found = await c.search({ or: [{ subject: search }, { from: search }, { body: search }] }, { uid: true });
      const uids = (found || []).slice(-limit);
      if (!uids.length) return [];
      range = uids;
    } else {
      range = `${Math.max(1, box.exists - limit + 1)}:*`;
    }
    const out: MailRow[] = [];
    for await (const m of c.fetch(range, { uid: true, envelope: true, flags: true, bodyStructure: true }, search ? { uid: true } : {})) {
      const f = m.envelope?.from?.[0];
      out.push({
        uid: m.uid, subject: m.envelope?.subject ?? "(no subject)", date: m.envelope?.date ? new Date(m.envelope.date) : null,
        from: f ? (f.name || f.address || "") : "", seen: m.flags?.has("\\Seen") ?? false,
        hasAttachments: JSON.stringify(m.bodyStructure ?? {}).includes('"disposition":"attachment"'),
      });
    }
    return out.reverse();
  });
}

export async function readMessage(a: MailAccount, folder: string, uid: number) {
  return withImap(a, async (c) => {
    await c.mailboxOpen(folder);
    const m = await c.fetchOne(String(uid), { source: true }, { uid: true });
    if (!m || !m.source) return null;
    await c.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true }).catch(() => {});
    const p = await simpleParser(m.source);
    return {
      uid, subject: p.subject ?? "(no subject)", date: p.date ?? null,
      from: p.from?.text ?? "", fromAddress: p.from?.value?.[0]?.address ?? "", to: Array.isArray(p.to) ? p.to.map((x) => x.text).join(", ") : p.to?.text ?? "",
      cc: Array.isArray(p.cc) ? p.cc.map((x) => x.text).join(", ") : p.cc?.text ?? "",
      messageId: p.messageId ?? null, references: p.references ?? null,
      html: typeof p.html === "string" ? p.html : null, text: p.text || htmlToText(typeof p.html === "string" ? p.html : ""),
      attachments: p.attachments.map((x, i) => ({ index: i, filename: x.filename ?? `attachment_${i + 1}`, contentType: x.contentType, size: x.size })),
    };
  });
}

export async function getAttachment(a: MailAccount, folder: string, uid: number, index: number) {
  return withImap(a, async (c) => {
    await c.mailboxOpen(folder, { readOnly: true });
    const m = await c.fetchOne(String(uid), { source: true }, { uid: true });
    if (!m || !m.source) return null;
    const p = await simpleParser(m.source);
    const att = p.attachments[index];
    return att ? { filename: att.filename ?? "attachment", contentType: att.contentType, content: att.content } : null;
  });
}

export function withSignature(a: Pick<MailAccount, "signature">, text: string) {
  const sig = a.signature?.trim();
  if (!sig || text.includes(sig)) return text;
  // keep the signature above any quoted earlier message
  const quoteAt = text.search(/\n\s*On .{4,120} wrote:\n/);
  return quoteAt > -1 ? `${text.slice(0, quoteAt).trimEnd()}\n\n${sig}\n${text.slice(quoteAt)}` : `${text.trimEnd()}\n\n${sig}`;
}

export async function sendMail(a: MailAccount, msg: { to: string; cc?: string; subject: string; text: string; inReplyTo?: string; references?: string | string[]; attachments?: { filename: string; content: Buffer }[] }, opts: { keepCopy?: boolean } = {}) {
  const mail = { from: `${a.label} <${a.email}>`, ...msg, text: withSignature(a, msg.text) };
  const info = await smtp(a).sendMail(mail);
  if (opts.keepCopy === false) return info.messageId; // automatic alerts would only clutter the Sent folder
  // keep a copy in the Sent folder so it also shows in webmail
  try {
    const raw = await new Promise<Buffer>((res, rej) =>
      nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail({ ...mail, messageId: info.messageId }, (e, i) => (e ? rej(e) : res(i.message as Buffer))));
    await withImap(a, async (c) => {
      const sent = (await c.list()).find((f) => f.specialUse === "\\Sent") ?? (await c.list()).find((f) => /sent/i.test(f.name));
      if (sent) await c.append(sent.path, raw, ["\\Seen"]);
    });
  } catch {}
  return info.messageId;
}

function htmlToText(html: string) {
  return html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>(?!\n)/gi, "\n").replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n").trim();
}

export type NewMail = { uid: number; messageId: string | null; references: string | null; inReplyTo: string | null; fromName: string; fromEmail: string; subject: string; text: string; date: Date | null };

/**
 * New mail for the inbox agent. The first check after a mailbox is watched only records where the inbox
 * stands, so years of old mail are never processed; from then on every message that arrives is returned once.
 */
export async function fetchNewMail(a: MailAccount, max = 25): Promise<{ mail: NewMail[]; lastUid: number; uidValidity: string }> {
  return withImap(a, async (c) => {
    const box = await c.mailboxOpen("INBOX", { readOnly: true });
    const validity = String(box.uidValidity);
    const top = Number(box.uidNext) - 1;
    if (a.lastUid == null || a.uidValidity !== validity) return { mail: [], lastUid: top, uidValidity: validity };
    if (top <= a.lastUid) return { mail: [], lastUid: a.lastUid, uidValidity: validity };
    const out: NewMail[] = [];
    for await (const m of c.fetch(`${a.lastUid + 1}:*`, { uid: true, source: true }, { uid: true })) {
      if (m.uid <= a.lastUid || !m.source) continue;
      const p = await simpleParser(m.source);
      const html = typeof p.html === "string" ? p.html : "";
      out.push({
        uid: m.uid, messageId: p.messageId ?? null,
        // some systems answer with In-Reply-To and no References at all, so both are kept
        inReplyTo: p.inReplyTo ?? null,
        references: [...(Array.isArray(p.references) ? p.references : p.references ? [p.references] : []), p.messageId].filter(Boolean).join(" ") || null,
        fromName: p.from?.value?.[0]?.name || "", fromEmail: (p.from?.value?.[0]?.address || "").toLowerCase(),
        subject: p.subject ?? "(no subject)", text: (p.text || htmlToText(html)).slice(0, 20000), date: p.date ?? null,
      });
      if (out.length >= max) break;
    }
    const newest = out.length ? Math.max(...out.map((x) => x.uid)) : a.lastUid;
    return { mail: out, lastUid: newest, uidValidity: validity };
  });
}
