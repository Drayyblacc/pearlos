"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { encrypt } from "@/lib/crypto";
import { mailAccountFor, sendMail, testMailAccount } from "@/lib/mail";
import { str } from "@/lib/format";
import { assertPublicHost } from "@/lib/netguard";

export type MailState = { error?: string; ok?: string; values?: Record<string, string> } | undefined;

export async function addMailAccount(_: MailState, fd: FormData): Promise<MailState> {
  const user = await requireUser("inbox");
  const email = (str(fd.get("email")) ?? "").toLowerCase();
  const password = String(fd.get("password") ?? "");
  const domain = email.split("@")[1] ?? "";
  const fill = (v: string | null) => (v ?? "").replace("{domain}", domain);
  const acc = {
    label: str(fd.get("label")) ?? user.name,
    email,
    username: str(fd.get("username")) ?? email,
    imapHost: fill(str(fd.get("imapHost"))),
    imapPort: Number(fd.get("imapPort")) || 993,
    smtpHost: fill(str(fd.get("smtpHost"))),
    smtpPort: Number(fd.get("smtpPort")) || 465,
  };
  const values = { label: str(fd.get("label")) ?? "", email, username: str(fd.get("username")) ?? "", preset: str(fd.get("preset")) ?? "custom" };
  if (!email.includes("@") || !password || !acc.imapHost || !acc.smtpHost) return { error: "Email, password and both servers are required.", values };
  if (process.env.PEARL_ALLOW_PRIVATE_FETCH !== "1" && (![143, 993].includes(acc.imapPort) || ![25, 465, 587, 2525].includes(acc.smtpPort))) return { error: "Use a standard mail port: 993 or 143 for incoming, 465 or 587 for outgoing.", values };
  try {
    // mail servers must be on the public internet, so this form cannot be used to probe the server's own network
    await assertPublicHost(acc.imapHost); await assertPublicHost(acc.smtpHost);
    await testMailAccount(acc, password);
  } catch (e) {
    return { error: (e as Error).message, values };
  }
  const [row] = await db.insert(t.mailAccounts).values({ ...acc, userId: user.id, passwordEnc: encrypt(password) }).returning();
  await logActivity({ userId: user.id, action: "create", entity: "email", entityId: row.id, summary: `${user.name} connected mailbox ${email}` });
  redirect(`/inbox?src=${row.id}`);
}

export async function removeMailAccount(fd: FormData) {
  const user = await requireUser("inbox");
  const id = String(fd.get("id"));
  const [row] = await db.delete(t.mailAccounts).where(and(eq(t.mailAccounts.id, id), eq(t.mailAccounts.userId, user.id))).returning();
  if (row) await logActivity({ userId: user.id, action: "delete", entity: "email", entityId: id, summary: `${user.name} removed mailbox ${row.email}` });
  revalidatePath("/inbox");
}

export async function sendFromMailbox(_: MailState, fd: FormData): Promise<MailState> {
  const user = await requireUser("inbox");
  const acc = await mailAccountFor(user.id, String(fd.get("accountId")));
  if (!acc) return { error: "Mailbox not found." };
  const to = str(fd.get("to")), subject = str(fd.get("subject")) ?? "", text = str(fd.get("body")) ?? "";
  const values = { to: to ?? "", cc: str(fd.get("cc")) ?? "", subject, body: text };
  if (!to) return { error: "Add a recipient.", values };
  const files = fd.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.reduce((a, f) => a + f.size, 0) > 20 * 1024 * 1024) return { error: "Attachments are limited to 20 MB in total. Please attach the files again.", values };
  const attachments = await Promise.all(files.map(async (f) => ({ filename: f.name, content: Buffer.from(await f.arrayBuffer()) })));
  try {
    await sendMail(acc, {
      to, cc: str(fd.get("cc")) ?? undefined, subject, text, attachments,
      inReplyTo: str(fd.get("inReplyTo")) ?? undefined, references: str(fd.get("references")) ?? undefined,
    });
  } catch (e) {
    return { error: `Send failed: ${(e as Error).message}. Please attach any files again.`, values };
  }
  await logActivity({ userId: user.id, action: "create", entity: "email", summary: `${user.name} sent an email from ${acc.email} to ${to}: "${subject}"`, meta: { from: acc.email, to, subject, body: text, attachments: files.map((f) => f.name) } });
  redirect(`/inbox?src=${acc.id}&sent=1`);
}

export async function updateMailbox(_: MailState, fd: FormData): Promise<MailState> {
  const user = await requireUser("inbox");
  const id = String(fd.get("id"));
  const [acc] = await db.select().from(t.mailAccounts).where(eq(t.mailAccounts.id, id));
  if (!acc || (acc.userId !== user.id && user.role !== "OWNER")) return { error: "Mailbox not found." };
  const watch = fd.get("watch") === "on";
  const signature = String(fd.get("signature") ?? "").replace(/\r\n/g, "\n").trim() || null;
  await db.update(t.mailAccounts).set({
    label: str(fd.get("label")) ?? acc.label, signature, watch,
    // starting to watch begins from the newest message, so old mail is never processed
    ...(watch && !acc.watch ? { lastUid: null, uidValidity: null, lastError: null } : {}),
  }).where(eq(t.mailAccounts.id, id));
  await logActivity({ userId: user.id, action: "update", entity: "email", entityId: id,
    summary: `${user.name} updated mailbox ${acc.email}${watch !== acc.watch ? (watch ? ", inbox agent now watching it" : ", inbox agent stopped watching it") : ""}` });
  revalidatePath("/inbox/accounts");
  return { ok: "Saved." } as MailState;
}
