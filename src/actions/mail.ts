"use server";
import { revalidatePath } from "next/cache";
import { mailHostOf, secondAttempt, SignInRefused, whatWasTried } from "@/lib/mailhost";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { encrypt } from "@/lib/crypto";
import { mailAccountFor, markUnread, sendMail, testMailAccount } from "@/lib/mail";
import { getSettings, saveSettings } from "@/lib/settings";
import { str } from "@/lib/format";
import { assertPublicHost } from "@/lib/netguard";

export type MailState = { error?: string; ok?: string; values?: Record<string, string> } | undefined;

/** Settings, sharing and removal: the person who connected the mailbox, or the owner for a business mailbox. */
const canManage = (user: { id: string; role: string }, a: { userId: string; scope: string }) => a.userId === user.id || (user.role === "OWNER" && a.scope === "BUSINESS");

/** The colleagues ticked on the form, limited to real, active accounts other than the mailbox's own person. The owner always has access to business mailboxes, so is never listed. */
async function pickedColleagues(fd: FormData, ownerOfBox: string) {
  const all = await db.select({ id: t.users.id, name: t.users.name, role: t.users.role, active: t.users.active }).from(t.users);
  const valid = new Map(all.filter((u) => u.active && u.id !== ownerOfBox && u.role !== "OWNER").map((u) => [u.id, u.name]));
  const ids = [...new Set(fd.getAll("member").map(String))].filter((m) => valid.has(m));
  return { ids, names: ids.map((m) => valid.get(m)!) , nameOf: (id: string) => valid.get(id) ?? "a former member" };
}

export async function addMailAccount(_: MailState, fd: FormData): Promise<MailState> {
  const user = await requireUser("inbox");
  const email = (str(fd.get("email")) ?? "").toLowerCase();
  const typed = String(fd.get("password") ?? "");
  const domain = email.split("@")[1] ?? "";
  const fill = (v: string | null) => (v ?? "").replace("{domain}", domain);
  const acc = {
    label: str(fd.get("label")) ?? user.name,
    email,
    username: str(fd.get("loginName")) ?? email,
    imapHost: fill(str(fd.get("imapHost"))),
    imapPort: Number(fd.get("imapPort")) || 993,
    smtpHost: fill(str(fd.get("smtpHost"))),
    smtpPort: Number(fd.get("smtpPort")) || 465,
  };
  const values = { label: str(fd.get("label")) ?? "", email, username: str(fd.get("loginName")) ?? "", preset: str(fd.get("preset")) ?? "custom" };
  const onGmail = /(^|\.)gmail\.com$|(^|\.)googlemail\.com$/i.test(acc.imapHost);
  // Google shows its app passwords in four groups with spaces between; the spaces are not part of it
  let password = onGmail ? typed.replace(/\s+/g, "") : typed;
  let corrected = "";
  if (!email.includes("@") || !password || !acc.imapHost || !acc.smtpHost) return { error: "Email, password and both servers are required.", values };
  if (process.env.PEARL_ALLOW_PRIVATE_FETCH !== "1" && (![143, 993].includes(acc.imapPort) || ![25, 465, 587, 2525].includes(acc.smtpPort))) return { error: "Use a standard mail port: 993 or 143 for incoming, 465 or 587 for outgoing.", values };
  try {
    // mail servers must be on the public internet, so this form cannot be used to probe the server's own network
    await assertPublicHost(acc.imapHost); await assertPublicHost(acc.smtpHost);
    try {
      await testMailAccount(acc, password);
    } catch (first) {
      // one corrected retry only, so a real wrong password cannot turn into a run of failed sign ins that gets the address locked out
      const again = first instanceof SignInRefused ? secondAttempt(email, acc.username, password) : null;
      if (!again) throw first;
      try { await testMailAccount({ ...acc, username: again.username }, again.password); } catch { throw first; }
      acc.username = again.username; password = again.password; corrected = again.fixed;
    }
  } catch (e) {
    // a refusal is often the right password at the wrong company, so look up where this address's mail really goes
    const livesAt = await mailHostOf(domain);
    const onMicrosoft = /outlook\.|office365\.|hotmail\./i.test(acc.imapHost);
    const extra =
      livesAt === "google" && !onGmail ? " Found the likely cause: mail for this address is handled by Google, not by the provider you picked. Choose Gmail or Google Workspace and use an app password."
      : livesAt === "microsoft" && !onMicrosoft ? " Note: mail for this address is delivered to Microsoft (Outlook or Microsoft 365). Unless you also keep a separate mailbox for it at the provider you picked, the password you know belongs to the Microsoft mailbox, and Microsoft mailboxes cannot be connected here yet."
      : livesAt === "20i" && !/stackmail\.com$/i.test(acc.imapHost) ? " Found the likely cause: mail for this address is handled by 20i. Choose 20i (Stackmail) as the provider."
      : "";
    const sent = e instanceof SignInRefused ? whatWasTried(acc.username, acc.imapHost, acc.imapPort, password) : "";
    return { error: (e as Error).message + sent + extra, values };
  }
  const scope = fd.get("scope") === "BUSINESS" ? "BUSINESS" : "PERSONAL";
  const share = scope === "BUSINESS" ? await pickedColleagues(fd, user.id) : { ids: [], names: [] };
  const [row] = await db.insert(t.mailAccounts).values({ ...acc, userId: user.id, passwordEnc: encrypt(password), scope, sharedWith: share.ids }).returning();
  await logActivity({ userId: user.id, action: "create", entity: "email", entityId: row.id,
    summary: scope === "PERSONAL" ? `${user.name} connected a personal mailbox` : `${user.name} connected business mailbox ${email}${share.names.length ? `, shared with ${share.names.join(", ")}` : ""}` });
  redirect(`/inbox?src=${row.id}${corrected ? `&fixed=${corrected}` : ""}`);
}

export async function removeMailAccount(fd: FormData) {
  const user = await requireUser("inbox");
  const id = String(fd.get("id"));
  const [found] = await db.select().from(t.mailAccounts).where(eq(t.mailAccounts.id, id));
  if (!found || !canManage(user, found)) return;
  const [row] = await db.delete(t.mailAccounts).where(eq(t.mailAccounts.id, id)).returning();
  if (row) await logActivity({ userId: user.id, action: "delete", entity: "email", entityId: id, summary: row.scope === "PERSONAL" ? `${user.name} removed a personal mailbox` : `${user.name} removed mailbox ${row.email}` });
  revalidatePath("/inbox");
}

export async function sendFromMailbox(_: MailState, fd: FormData): Promise<MailState> {
  const user = await requireUser("inbox");
  const acc = await mailAccountFor(user, String(fd.get("accountId")));
  if (!acc) return { error: "Mailbox not found." };
  const to = str(fd.get("to")), subject = str(fd.get("subject")) ?? "", text = str(fd.get("body")) ?? "";
  const values = { to: to ?? "", cc: str(fd.get("cc")) ?? "", subject, body: text };
  if (!to) return { error: "Add a recipient.", values };
  const files = fd.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.reduce((a, f) => a + f.size, 0) > 20 * 1024 * 1024) return { error: "Attachments are limited to 20 MB in total. Please attach the files again.", values };
  const attachments = await Promise.all(files.map(async (f) => ({ filename: f.name, content: Buffer.from(await f.arrayBuffer()) })));
  // which signature: the mailbox's own, none, or one of this person's saved ones
  const pick = str(fd.get("signature")) ?? "default";
  let signature: string | null | undefined;
  if (pick === "none") signature = null;
  else if (pick !== "default") {
    const [saved] = await db.select().from(t.mailSignatures).where(and(eq(t.mailSignatures.id, pick), eq(t.mailSignatures.userId, user.id)));
    if (saved) signature = saved.body;
  }
  try {
    await sendMail(acc, {
      to, cc: str(fd.get("cc")) ?? undefined, subject, text, attachments,
      inReplyTo: str(fd.get("inReplyTo")) ?? undefined, references: str(fd.get("references")) ?? undefined,
    }, { signature, trackFor: fd.get("track") === "on" ? user.id : undefined });
  } catch (e) {
    return { error: `Send failed: ${(e as Error).message}. Please attach any files again.`, values };
  }
  // what is sent from a personal mailbox stays out of the activity log; only the fact that something was sent is recorded
  await logActivity(acc.scope === "PERSONAL"
    ? { userId: user.id, action: "create", entity: "email", summary: `${user.name} sent an email from a personal mailbox` }
    : { userId: user.id, action: "create", entity: "email", summary: `${user.name} sent an email from ${acc.email} to ${to}: "${subject}"`, meta: { from: acc.email, to, subject, body: text, attachments: files.map((f) => f.name) } });
  redirect(`/inbox?src=${acc.id}&sent=1`);
}

export async function updateMailbox(_: MailState, fd: FormData): Promise<MailState> {
  const user = await requireUser("inbox");
  const id = String(fd.get("id"));
  const [acc] = await db.select().from(t.mailAccounts).where(eq(t.mailAccounts.id, id));
  if (!acc || !canManage(user, acc)) return { error: "Mailbox not found." };
  const watch = fd.get("watch") === "on";
  const signature = String(fd.get("signature") ?? "").replace(/\r\n/g, "\n").trim() || null;
  // only the person who connected a mailbox can change whether it is personal or business
  const scope = acc.userId === user.id && fd.get("scope") ? (fd.get("scope") === "BUSINESS" ? "BUSINESS" : "PERSONAL") : acc.scope;
  const share = scope === "BUSINESS" ? await pickedColleagues(fd, acc.userId) : { ids: [] as string[], names: [] as string[], nameOf: (x: string) => x };
  await db.update(t.mailAccounts).set({
    label: str(fd.get("label")) ?? acc.label, signature, watch, scope, sharedWith: share.ids,
    // starting to watch begins from the newest message, so old mail is never processed
    ...(watch && !acc.watch ? { lastUid: null, uidValidity: null, lastError: null } : {}),
  }).where(eq(t.mailAccounts.id, id));
  const all = scope === "BUSINESS" || acc.scope === "BUSINESS" ? await pickedColleagues(new FormData(), acc.userId) : null;
  const added = share.ids.filter((m) => !acc.sharedWith.includes(m)).map((m) => all?.nameOf(m) ?? m);
  const removed = acc.sharedWith.filter((m) => !share.ids.includes(m)).map((m) => all?.nameOf(m) ?? "a former member");
  const what = [
    scope !== acc.scope ? `made it ${scope.toLowerCase()}` : "",
    added.length ? `gave access to ${added.join(", ")}` : "", removed.length ? `removed access for ${removed.join(", ")}` : "",
    watch !== acc.watch ? (watch ? "inbox agent now watching it" : "inbox agent stopped watching it") : "",
  ].filter(Boolean).join(", ");
  await logActivity({ userId: user.id, action: "update", entity: "email", entityId: id,
    summary: `${user.name} updated ${scope === "PERSONAL" && acc.scope === "PERSONAL" ? "a personal mailbox" : `mailbox ${acc.email}`}${what ? `: ${what}` : ""}` });
  revalidatePath("/inbox/accounts");
  return { ok: "Saved." } as MailState;
}

export async function saveSignature(_: MailState, fd: FormData): Promise<MailState> {
  const user = await requireUser("inbox");
  const name = (str(fd.get("name")) ?? "").slice(0, 60);
  const body = String(fd.get("body") ?? "").replace(/\r\n/g, "\n").trim().slice(0, 4000);
  if (!name || !body) return { error: "Give the signature a name and some text." };
  const id = str(fd.get("id"));
  if (id) await db.update(t.mailSignatures).set({ name, body }).where(and(eq(t.mailSignatures.id, id), eq(t.mailSignatures.userId, user.id)));
  else await db.insert(t.mailSignatures).values({ userId: user.id, name, body });
  revalidatePath("/inbox/accounts"); revalidatePath("/inbox");
  return { ok: id ? "Saved." : "Signature saved. Pick it when you write an email." };
}

export async function deleteSignature(fd: FormData) {
  const user = await requireUser("inbox");
  await db.delete(t.mailSignatures).where(and(eq(t.mailSignatures.id, String(fd.get("id"))), eq(t.mailSignatures.userId, user.id)));
  revalidatePath("/inbox/accounts"); revalidatePath("/inbox");
}

export async function markMessageUnread(fd: FormData) {
  const user = await requireUser("inbox");
  const acc = await mailAccountFor(user, String(fd.get("acc")));
  const folder = String(fd.get("folder") || "INBOX");
  if (!acc) return;
  await markUnread(acc, folder, Number(fd.get("uid")));
  redirect(`/inbox?src=${acc.id}&folder=${encodeURIComponent(folder)}`);
}

/** Owner only. The public address the opened marker is loaded from. Empty switches the feature off for everyone. */
export async function saveTrackBase(_: MailState, fd: FormData): Promise<MailState> {
  const user = await requireUser("inbox");
  if (user.role !== "OWNER") return { error: "Only the owner can change this." };
  const typed = (str(fd.get("trackBase")) ?? "").replace(/\/+$/, "");
  const s = await getSettings();
  if (!typed) {
    await saveSettings({ ...s, mail: { trackBase: "" } });
    await logActivity({ userId: user.id, action: "update", entity: "settings", summary: `${user.name} switched off opened tracking for email` });
    revalidatePath("/inbox/accounts");
    return { ok: "Switched off. Emails go out without the marker." };
  }
  let u: URL;
  try { u = new URL(typed); } catch { return { error: "That is not a web address. It should look like https://yourserver.example.ts.net:8443" }; }
  if (u.protocol !== "https:" || u.pathname !== "/" || u.search) return { error: "Use the https address only, with nothing after it." };
  if (u.username || u.password) return { error: "Use the plain https address." };
  // the address must at least answer with this server's marker image. Whether it can be reached from outside the house is checked by the person, from a phone
  let fault = "";
  try {
    const r = await fetch(`${u.origin}/o/check.gif`, { signal: AbortSignal.timeout(10000), cache: "no-store", redirect: "manual" });
    if (!(r.ok && (r.headers.get("content-type") ?? "").startsWith("image/gif"))) fault = `it answered ${r.status} instead of the marker image`;
  } catch (e) { fault = (e as Error).message; }
  if (fault) return { error: `Not saved. That address does not lead to this server's marker: ${fault}.` };
  await saveSettings({ ...s, mail: { trackBase: u.origin } });
  await logActivity({ userId: user.id, action: "update", entity: "settings", summary: `${user.name} set the public address for opened tracking to ${u.origin}` });
  revalidatePath("/inbox/accounts");
  return { ok: `Saved. The address answers with the marker. One check is left for you: on a phone with Wi-Fi off, open ${u.origin}/o/check.gif. A blank page means it works from outside. An error means it is not public yet.` };
}
