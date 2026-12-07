import "server-only";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import { simpleParser } from "mailparser";
import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { db, t } from "@/db";
import type { MailAccount, User } from "@/db/schema";
import { decrypt } from "./crypto";
import { refusedSignIn, SignInRefused } from "./mailhost";
import { forgetGoogleToken, googleAccessToken } from "./google";
import { startTracking } from "./mailtrack";
import { hasDesign, htmlToText, placeSignature, textToHtml, wrapEmail } from "./mailhtml";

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

type SignIn = Pick<MailAccount, "imapHost" | "imapPort" | "smtpHost" | "smtpPort" | "username" | "passwordEnc"> & { id?: string; auth?: string };

/** What the mail server is shown: a password, or for a Google mailbox a short lived token. `given` is a password not yet saved. */
async function secretFor(a: SignIn, given?: string): Promise<{ pass: string } | { accessToken: string }> {
  if (given !== undefined) return { pass: given };
  if (a.auth === "google") return { accessToken: await googleAccessToken(a.id ?? a.username, decrypt(a.passwordEnc)) };
  return { pass: decrypt(a.passwordEnc) };
}

async function withImap<T>(a: SignIn, fn: (c: ImapFlow) => Promise<T>, password?: string) {
  const c = new ImapFlow({
    host: a.imapHost, port: a.imapPort, secure: a.imapPort === 993,
    auth: { user: a.username, ...(await secretFor(a, password)) },
    logger: false, socketTimeout: 30_000,
  });
  try { await c.connect(); } catch (e) {
    // a Google token refused by the mail server is not kept, so the next try starts from a fresh one
    if (a.auth === "google" && (e as { authenticationFailed?: boolean }).authenticationFailed) forgetGoogleToken(a.id ?? a.username);
    throw e;
  }
  try { return await fn(c); } finally { await c.logout().catch(() => {}); }
}

/** Checks both IMAP and SMTP before an account is saved. Throws a readable error. */
export async function testMailAccount(a: { imapHost: string; imapPort: number; smtpHost: string; smtpPort: number; username: string; passwordEnc?: string; auth?: string; id?: string }, password?: string) {
  const who = { passwordEnc: "", ...a };
  try {
    await withImap(who, async (c) => { await c.mailboxOpen("INBOX"); }, password);
  } catch (e) {
    const err = e as Error & { authenticationFailed?: boolean; responseText?: string; code?: string };
    if (err.authenticationFailed) throw new SignInRefused(refusedSignIn(a.imapHost, err.responseText));
    const why = err.code === "ENOTFOUND" ? "server name not found" : err.responseText || err.message;
    throw new Error(`Incoming mail (IMAP) failed: ${why}`);
  }
  try {
    await (await smtp(who, password)).verify();
  } catch (e) { throw new Error(`Outgoing mail (SMTP) failed: ${(e as Error).message}`); }
}

async function smtp(a: SignIn, password?: string) {
  const secret = await secretFor(a, password);
  return nodemailer.createTransport({
    host: a.smtpHost, port: a.smtpPort, secure: a.smtpPort === 465,
    auth: "pass" in secret ? { user: a.username, pass: secret.pass } : { type: "OAuth2", user: a.username, accessToken: secret.accessToken },
  });
}

export type MailRow = { uid: number; from: string; fromAddress: string; to: string; subject: string; date: Date | null; seen: boolean; flagged: boolean; hasAttachments: boolean; messageId: string | null; preview: string };
export type MailFolder = { path: string; name: string; special: string | null; unread: number };

// the order mail programs list the standard folders in; anything else follows by name
const FOLDER_ORDER = ["\\Inbox", "\\Drafts", "\\Sent", "\\Archive", "\\Junk", "\\Trash"];
function specialOf(f: { path: string; name: string; specialUse?: string }) {
  if (f.specialUse && f.specialUse !== "\\All" && f.specialUse !== "\\Flagged") return f.specialUse;
  if (f.path.toUpperCase() === "INBOX") return "\\Inbox";
  const n = f.name.toLowerCase();
  return /^sent/.test(n) ? "\\Sent" : /^draft/.test(n) ? "\\Drafts" : /^(trash|deleted|bin)/.test(n) ? "\\Trash" : /^(junk|spam)/.test(n) ? "\\Junk" : /^archive/.test(n) ? "\\Archive" : null;
}

export async function listFolders(a: MailAccount): Promise<MailFolder[]> {
  return withImap(a, async (c) => {
    const all = (await c.list({ statusQuery: { unseen: true } })).filter((f) => !f.flags?.has("\\Noselect"));
    const rows = all.map((f) => ({ path: f.path, name: f.path.toUpperCase() === "INBOX" ? "Inbox" : f.name, special: specialOf(f), unread: f.status?.unseen ?? 0 }));
    const rank = (f: MailFolder) => { const i = f.special ? FOLDER_ORDER.indexOf(f.special) : -1; return i < 0 ? FOLDER_ORDER.length : i; };
    return rows.sort((x, y) => rank(x) - rank(y) || x.name.localeCompare(y.name));
  });
}

type Part = { part?: string; type?: string; encoding?: string; parameters?: Record<string, string>; disposition?: string; childNodes?: Part[] };
/** The first readable part of a message: plain words if there are any, otherwise the web page version. */
function firstText(node: Part | undefined, want: "text/plain" | "text/html"): Part | null {
  if (!node) return null;
  if (node.childNodes?.length) { for (const ch of node.childNodes) { const hit = firstText(ch, want); if (hit) return hit; } return null; }
  return node.type === want && node.disposition !== "attachment" ? node : null;
}
function decodePart(raw: Buffer, p: Part) {
  const enc = (p.encoding ?? "").toLowerCase();
  let bytes = raw;
  if (enc === "base64") { const b = raw.toString("latin1").replace(/[^A-Za-z0-9+/]/g, ""); bytes = Buffer.from(b.slice(0, b.length - (b.length % 4)), "base64"); }
  else if (enc === "quoted-printable") bytes = Buffer.from(raw.toString("latin1").replace(/=\r?\n/g, "").replace(/=[0-9A-F]{0,1}$/i, "").replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1");
  let text: string;
  try { text = new TextDecoder(p.parameters?.charset || "utf-8").decode(bytes); } catch { text = bytes.toString("utf8"); }
  if (p.type === "text/html") text = htmlToText(text.replace(/<[^>]*$/, ""));
  // the opening words only: no quoted earlier messages, no runs of space
  return text.split(/\n\s*(?:On .{4,120} wrote:|-{2,}\s*Original Message|From: .+\n(?:Sent|Date): )/i)[0].replace(/^>.*$/gm, "").replace(/[\u200b-\u200f\ufeff\u00ad]/g, "").replace(/\s+/g, " ").trim().slice(0, 150);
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
    const textOf = new Map<number, Part>();
    for await (const m of c.fetch(range, { uid: true, envelope: true, flags: true, bodyStructure: true }, search ? { uid: true } : {})) {
      const f = m.envelope?.from?.[0];
      const bs = m.bodyStructure as Part | undefined;
      const t = firstText(bs, "text/plain") ?? firstText(bs, "text/html");
      if (t) textOf.set(m.uid, t);
      out.push({
        uid: m.uid, subject: m.envelope?.subject ?? "(no subject)", date: m.envelope?.date ? new Date(m.envelope.date) : null,
        from: f ? (f.name || f.address || "") : "", fromAddress: f?.address ?? "", seen: m.flags?.has("\\Seen") ?? false, flagged: m.flags?.has("\\Flagged") ?? false,
        to: (m.envelope?.to ?? []).map((x) => x.name || x.address || "").filter(Boolean).join(", "), messageId: m.envelope?.messageId ?? null,
        hasAttachments: JSON.stringify(m.bodyStructure ?? {}).includes('"disposition":"attachment"'), preview: "",
      });
    }
    // the opening words of each message, fetched together for messages built the same way so a long list costs only a few requests
    try {
      const byPart = new Map<string, number[]>();
      for (const [uid, p] of textOf) { const k = p.part ?? "1"; byPart.set(k, [...(byPart.get(k) ?? []), uid]); }
      const rowOf = new Map(out.map((r) => [r.uid, r]));
      for (const [key, uids] of [...byPart].slice(0, 6)) {
        for await (const m of c.fetch(uids, { uid: true, bodyParts: [{ key, start: 0, maxLength: 900 }] }, { uid: true })) {
          const raw = m.bodyParts?.get(key) ?? [...(m.bodyParts?.values() ?? [])][0];
          const row = rowOf.get(m.uid), p = textOf.get(m.uid);
          if (raw && row && p) row.preview = decodePart(Buffer.from(raw), p);
        }
      }
    } catch { /* a list without opening words is still a list */ }
    return out.reverse();
  });
}

/** How many messages in a folder have not been opened yet. */
export async function unreadCount(a: MailAccount, folder = "INBOX") {
  return withImap(a, async (c) => { const st = await c.status(folder, { unseen: true }); return st ? st.unseen ?? 0 : 0; });
}

export async function markUnread(a: MailAccount, folder: string, uid: number) {
  return withImap(a, async (c) => { await c.mailboxOpen(folder); await c.messageFlagsRemove(String(uid), ["\\Seen"], { uid: true }); });
}

/** Moves a message to the mailbox's deleted folder. Nothing is removed for good: it can be moved back from there. */
export async function trashMessage(a: MailAccount, folder: string, uid: number) {
  return withImap(a, async (c) => {
    const all = await c.list();
    const bin = all.find((f) => f.specialUse === "\\Trash") ?? all.find((f) => /^(trash|deleted|bin)/i.test(f.name));
    if (!bin) throw new Error("This mailbox has no deleted items folder, so nothing was removed.");
    if (bin.path === folder) throw new Error("It is already in the deleted folder. Empty that folder from your mail provider's own site if you want it gone for good.");
    await c.mailboxOpen(folder);
    await c.messageMove(String(uid), bin.path, { uid: true });
    return bin.name;
  });
}

export async function moveMessage(a: MailAccount, folder: string, uid: number, target: string) {
  return withImap(a, async (c) => { await c.mailboxOpen(folder); await c.messageMove(String(uid), target, { uid: true }); });
}

export async function setFlagged(a: MailAccount, folder: string, uid: number, on: boolean) {
  return withImap(a, async (c) => {
    await c.mailboxOpen(folder);
    if (on) await c.messageFlagsAdd(String(uid), ["\\Flagged"], { uid: true }); else await c.messageFlagsRemove(String(uid), ["\\Flagged"], { uid: true });
  });
}

/** Every file attached to a message, for passing on when it is forwarded. */
export async function allAttachments(a: MailAccount, folder: string, uid: number) {
  return withImap(a, async (c) => {
    await c.mailboxOpen(folder, { readOnly: true });
    const m = await c.fetchOne(String(uid), { source: true }, { uid: true });
    if (!m || !m.source) return [];
    return (await simpleParser(m.source)).attachments.filter((x) => !x.related).map((x, i) => ({ filename: x.filename ?? `attachment_${i + 1}`, content: x.content }));
  });
}

export async function readMessage(a: MailAccount, folder: string, uid: number) {
  return withImap(a, async (c) => {
    await c.mailboxOpen(folder);
    const m = await c.fetchOne(String(uid), { source: true, flags: true }, { uid: true });
    if (!m || !m.source) return null;
    await c.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true }).catch(() => {});
    const p = await simpleParser(m.source);
    return {
      uid, subject: p.subject ?? "(no subject)", date: p.date ?? null,
      from: p.from?.text ?? "", fromName: p.from?.value?.[0]?.name || p.from?.value?.[0]?.address || "", fromAddress: p.replyTo?.value?.[0]?.address ?? p.from?.value?.[0]?.address ?? "",
      flagged: m.flags?.has("\\Flagged") ?? false,
      // everyone else the message went to, for Reply all
      others: [...(Array.isArray(p.to) ? p.to : p.to ? [p.to] : []), ...(Array.isArray(p.cc) ? p.cc : p.cc ? [p.cc] : [])].flatMap((x) => x.value.map((v) => (v.address ?? "").toLowerCase())).filter(Boolean),
      to: Array.isArray(p.to) ? p.to.map((x) => x.text).join(", ") : p.to?.text ?? "",
      cc: Array.isArray(p.cc) ? p.cc.map((x) => x.text).join(", ") : p.cc?.text ?? "",
      messageId: p.messageId ?? null, references: p.references ?? null,
      html: typeof p.html === "string" ? p.html : null, text: p.text || htmlToText(typeof p.html === "string" ? p.html : ""),
      // pictures that are part of the message itself (a logo in a signature) are shown in place, not listed as files
      attachments: p.attachments.map((x, i) => ({ index: i, filename: x.filename ?? `attachment_${i + 1}`, contentType: x.contentType, size: x.size, inline: !!x.related })).filter((x) => !x.inline),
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

export function withSignature(signature: string | null | undefined, text: string) {
  const sig = signature?.trim();
  if (!sig || text.includes(sig)) return text;
  // keep the signature above any quoted earlier message
  const quoteAt = text.search(/\n\s*On .{4,120} wrote:\n/);
  return quoteAt > -1 ? `${text.slice(0, quoteAt).trimEnd()}\n\n${sig}\n${text.slice(quoteAt)}` : `${text.trimEnd()}\n\n${sig}`;
}

type Outgoing = { to: string; cc?: string; bcc?: string; subject: string; text: string; html?: string; inReplyTo?: string; references?: string | string[]; attachments?: { filename: string; content: Buffer }[] };
export type Sig = { text: string; html: string | null };

/** The signature a mailbox uses when none is picked: its chosen saved one, otherwise its plain one. */
export async function defaultSignature(a: Pick<MailAccount, "signature" | "defaultSignatureId">): Promise<Sig | null> {
  if (a.defaultSignatureId) {
    const [s] = await db.select().from(t.mailSignatures).where(eq(t.mailSignatures.id, a.defaultSignatureId));
    if (s) return { text: s.body, html: s.html };
  }
  return a.signature?.trim() ? { text: a.signature.trim(), html: null } : null;
}

const QUOTE_AT = /\n\s*On .{4,120} wrote:\n/;

/**
 * signature: leave out for the mailbox's own, null for none, or a chosen one.
 * trackFor: the person who asked to be told when this email is opened. Ignored until a public address is set.
 * An email goes out as plain words unless something in it needs more: formatting typed in the message, a designed signature, or the opened marker.
 * fromName: the name shown as sender. Left out, it is the mailbox's own label. Emails Pearl OS writes itself (alerts, password links) give its name here, so they never look like a person wrote them.
 */
export async function sendMail(a: MailAccount, msg: Outgoing, opts: { keepCopy?: boolean; signature?: Sig | null; trackFor?: string; fromName?: string } = {}) {
  const sig = opts.signature === undefined ? await defaultSignature(a) : opts.signature;
  const text = withSignature(sig?.text, msg.text);
  const tracking = opts.trackFor ? await startTracking(a.id, opts.trackFor, msg.to, msg.subject) : null;
  let inner: string | null = null;
  if (msg.html || hasDesign(sig?.html) || tracking) {
    const sigHtml = sig ? (sig.html ?? textToHtml(sig.text)) : null;
    if (msg.html) inner = placeSignature(msg.html, sigHtml);
    else {
      // words only: the signature still goes above any quoted earlier message
      const at = msg.text.search(QUOTE_AT);
      const head = at > -1 ? msg.text.slice(0, at).trimEnd() : msg.text.trimEnd(), tail = at > -1 ? msg.text.slice(at).trimStart() : "";
      inner = `${textToHtml(head)}${sigHtml ? `<div style="margin-top:14px">${sigHtml}</div>` : ""}${tail ? `<div data-quote="1" style="margin-top:16px;color:#555">${textToHtml(tail)}</div>` : ""}`;
    }
  }
  const { html: _drop, ...rest } = msg; void _drop;
  const mail = { from: { name: (opts.fromName ?? a.label).replace(/[\r\n]+/g, " ").slice(0, 120), address: a.email }, ...rest, text, ...(inner ? { html: wrapEmail(inner), attachDataUrls: true } : {}) };
  // each send is given its own list of files: turning the pictures inside a message into attached ones adds to that list, and the Sent copy must not get them twice
  const files = () => [...(mail.attachments ?? [])];
  const info = await (await smtp(a)).sendMail({ ...mail, attachments: files(), ...(tracking && inner ? { html: wrapEmail(inner, tracking.pixel) } : {}) });
  if (tracking) await tracking.sent(info.messageId);
  if (opts.keepCopy === false) return info.messageId; // automatic alerts would only clutter the Sent folder
  // Gmail files everything it sends in Sent by itself, so a second copy would show twice
  if (/(^|\.)gmail\.com$|(^|\.)googlemail\.com$/i.test(a.smtpHost) || a.auth === "google") return info.messageId;
  // keep a copy in the Sent folder so it also shows in webmail. The copy never carries the opened marker, so reading your own sent mail is not counted as the other person opening it
  try {
    const raw = await new Promise<Buffer>((res, rej) =>
      nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail({ ...mail, attachments: files(), messageId: info.messageId }, (e, i) => (e ? rej(e) : res(i.message as Buffer))));
    await withImap(a, async (c) => {
      const sent = (await c.list()).find((f) => f.specialUse === "\\Sent") ?? (await c.list()).find((f) => /sent/i.test(f.name));
      if (sent) await c.append(sent.path, raw, ["\\Seen"]);
    });
  } catch {}
  return info.messageId;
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
