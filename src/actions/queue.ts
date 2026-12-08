"use server";
import { revalidatePath } from "next/cache";
import { invoicePdf, pdfEngine } from "@/lib/pdf";
import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { getSettings } from "@/lib/settings";
import { canUseMailbox, queueVisibleTo, sendMail } from "@/lib/mail";
import type { User } from "@/db/schema";
import { triage } from "@/lib/agent/inbox";
import { callDoor, reusedKey } from "@/lib/door";
import { runRoutine } from "@/lib/routines";
import { str } from "@/lib/format";
import { blocked, ensureDeal, onOutbound } from "@/lib/sales";

export type QState = { ok?: string; error?: string } | undefined;

async function load(id: string, user: User) {
  // incoming email can only be handled by people who can open the mailbox it arrived in
  const [item] = await db.select().from(t.queueItems).where(and(eq(t.queueItems.id, id), await queueVisibleTo(user)));
  if (!item) throw new Error("Item not found");
  return item;
}

function draftFrom(fd: FormData) {
  return { draftTo: str(fd.get("to")), draftCc: str(fd.get("cc")), draftSubject: str(fd.get("subject")), draftBody: String(fd.get("body") ?? "") };
}

/** Sends the approved reply. Nothing leaves Pearl OS on its own; this is the only path. */
export async function approveAndSend(_: QState, fd: FormData): Promise<QState> {
  const user = await requireUser("queue");
  const item = await load(String(fd.get("id")), user);
  if (item.status === "sent") return { error: "Already sent." };
  const d = draftFrom(fd);
  // a client's query or message from the client app is answered in the app, not by email
  if (item.source === "app_query" || item.source === "app_chat") {
    const text = d.draftBody.trim();
    if (!text) return { error: "Write the reply first." };
    if (!item.inReplyTo) return { error: "This item has lost its link to the client app. Reply in the app." };
    await db.update(t.queueItems).set({ draftBody: d.draftBody }).where(eq(t.queueItems.id, item.id));
    try {
      const who = { author_email: user.email, author_name: user.name };
      // the key is the item itself, so pressing twice or a retry after a timeout can never post the reply twice
      if (item.source === "app_query") await callDoor("query.reply", { query_id: item.inReplyTo, body: text, visible_to_client: true, ...who }, { key: `queue:${item.id}` });
      else await callDoor("message.send", { conversation_id: item.inReplyTo, body: text, ...who }, { key: `queue:${item.id}` });
    } catch (e) {
      // the app refuses the same reply sent again with different words. That only happens when an earlier press did
      // reach the app although Pearl OS never heard back, so the reply is there already, with its earlier wording
      if (reusedKey(e)) {
        await db.update(t.queueItems).set({ status: "sent", handledBy: user.id, handledAt: new Date(), error: "Posted earlier with its first wording. The later edit was not posted." }).where(eq(t.queueItems.id, item.id));
        await logActivity({ userId: user.id, action: "create", entity: "email", entityId: item.id, summary: `${user.name}'s reply to ${item.fromName ?? "a client"} had already been posted in the client app; a later edit was not posted` });
        revalidatePath("/queue");
        return { error: "This reply had already been posted in the client app with its earlier wording, so your edit was not posted. Open the client app to check what the client sees, and post a correction there if needed." };
      }
      await db.update(t.queueItems).set({ error: `Not posted: ${(e as Error).message}` }).where(eq(t.queueItems.id, item.id));
      return { error: `Not posted: ${(e as Error).message}` };
    }
    await db.update(t.queueItems).set({ status: "sent", handledBy: user.id, handledAt: new Date(), error: null }).where(eq(t.queueItems.id, item.id));
    if (item.clientId) await db.update(t.clients).set({ updatedAt: new Date() }).where(eq(t.clients.id, item.clientId));
    await logActivity({ userId: user.id, action: "create", entity: "email", entityId: item.id, summary: `${user.name} approved and posted a reply in the client app to ${item.fromName ?? "a client"}: "${item.subject}"`, meta: { via: "client app", body: text } });
    revalidatePath("/queue");
    return { ok: item.source === "app_query" ? "Posted on the query in the client app. The client is told there." : "Posted in the client's conversation in the app." };
  }
  if (!d.draftTo || !d.draftBody.trim()) return { error: "Add a recipient and a message." };
  const s = await getSettings();
  const accountId = str(fd.get("accountId")) ?? item.mailAccountId ?? s.agent.defaultSendAccountId;
  const [acc] = accountId ? await db.select().from(t.mailAccounts).where(eq(t.mailAccounts.id, accountId)) : [];
  if (!acc) return { error: "No mailbox to send from. Choose one, or set a default in Settings, Inbox agent." };
  if (!canUseMailbox(user, acc)) return { error: "You do not have access to this mailbox. Choose another one to send from." };
  if (await blocked(d.draftTo)) return { error: "This address asked not to be contacted. It is on the do not contact list." };
  await db.update(t.queueItems).set(d).where(eq(t.queueItems.id, item.id));
  try {
    // an invoice or reminder goes out with the invoice itself attached, made the same way as the download
    const attachments: { filename: string; content: Buffer }[] = item.invoiceId && (item.source === "invoice" || item.source === "reminder") && pdfEngine()
      ? await invoicePdf(item.invoiceId).then((f) => [{ filename: f.name, content: f.file }]) : [];
    // and with whatever is kept on the client to go with every invoice, such as their agreement
    if (item.invoiceId && item.source === "invoice") {
      const [inv] = await db.select({ clientId: t.invoices.clientId }).from(t.invoices).where(eq(t.invoices.id, item.invoiceId));
      if (inv?.clientId) for (const f of await db.select().from(t.clientFiles).where(and(eq(t.clientFiles.clientId, inv.clientId), eq(t.clientFiles.withInvoices, true)))) attachments.push({ filename: f.name, content: Buffer.from(f.data, "base64") });
    }
    await sendMail(acc, { to: d.draftTo, cc: d.draftCc ?? undefined, subject: d.draftSubject ?? "", text: d.draftBody, attachments: attachments.length ? attachments : undefined, inReplyTo: item.inReplyTo ?? undefined, references: item.references ?? undefined });
  } catch (e) {
    await db.update(t.queueItems).set({ error: `Send failed: ${(e as Error).message}` }).where(eq(t.queueItems.id, item.id));
    return { error: `Send failed: ${(e as Error).message}` };
  }
  await db.update(t.queueItems).set({ status: "sent", handledBy: user.id, handledAt: new Date(), error: null, mailAccountId: acc.id }).where(eq(t.queueItems.id, item.id));
  let clientId = item.clientId;
  if (item.source === "prospect" && item.externalId?.startsWith("prospect:")) {
    const pid = item.externalId.slice(9);
    const [p] = await db.select().from(t.prospects).where(eq(t.prospects.id, pid));
    if (p) {
      if (!clientId) {
        const [c] = await db.insert(t.clients).values({ name: p.name, company: p.name, email: d.draftTo.toLowerCase(), phone: p.phone, status: "lead", notes: `Found by prospecting: ${p.reason ?? ""}`.slice(0, 500), ownerId: user.id }).returning();
        clientId = c.id;
      }
      await ensureDeal(clientId, `Outreach: ${p.name}`, "prospecting");
      await db.update(t.prospects).set({ status: "contacted", clientId }).where(eq(t.prospects.id, p.id));
      await db.update(t.queueItems).set({ clientId }).where(eq(t.queueItems.id, item.id));
    }
  }
  if (clientId) {
    await db.update(t.clients).set({ updatedAt: new Date() }).where(eq(t.clients.id, clientId));
    if (["email", "website", "followup", "prospect"].includes(item.source)) await onOutbound(clientId);
  }
  await logActivity({ userId: user.id, action: "create", entity: "email", entityId: item.id,
    ...(acc.scope === "PERSONAL"
      ? { summary: `${user.name} sent an email from a personal mailbox` }
      : { summary: `${user.name} approved and sent a reply to ${d.draftTo}: "${d.draftSubject}"`, meta: { from: acc.email, to: d.draftTo, subject: d.draftSubject, body: d.draftBody } }) });
  revalidatePath("/queue");
  return { ok: `Sent from ${acc.email}.` };
}

export async function saveDraft(_: QState, fd: FormData): Promise<QState> {
  const user = await requireUser("queue");
  const item = await load(String(fd.get("id")), user);
  await db.update(t.queueItems).set(draftFrom(fd)).where(eq(t.queueItems.id, item.id));
  await logActivity({ userId: user.id, action: "update", entity: "email", entityId: item.id, summary: `${user.name} edited the draft reply to ${item.fromEmail}` });
  revalidatePath("/queue");
  return { ok: "Draft saved." };
}

export async function regenerate(_: QState, fd: FormData): Promise<QState> {
  const user = await requireUser("queue");
  const item = await load(String(fd.get("id")), user);
  const r = await triage(item, str(fd.get("instruction")) ?? undefined);
  await logActivity({ userId: user.id, action: "update", entity: "email", entityId: item.id, summary: `${user.name} asked the agent to redraft the reply to ${item.fromEmail}` });
  revalidatePath("/queue");
  return r ? { ok: "New draft ready." } : { error: (await load(item.id, user)).error ?? "The AI could not draft a reply." };
}

export async function setStatus(fd: FormData) {
  const user = await requireUser("queue");
  const item = await load(String(fd.get("id")), user);
  const status = String(fd.get("status"));
  const spam = fd.get("spam");
  await db.update(t.queueItems).set({
    ...(["dismissed", "drafted", "new"].includes(status) ? { status } : {}),
    ...(spam != null ? { spam: spam === "1" } : {}),
    ...(status === "new" ? { error: null } : {}),
    handledBy: user.id, handledAt: new Date(),
  }).where(eq(t.queueItems.id, item.id));
  await logActivity({ userId: user.id, action: "update", entity: "email", entityId: item.id, summary: `${user.name} marked "${item.subject}" as ${spam === "1" ? "spam" : spam === "0" ? "not spam" : status}` });
  revalidatePath("/queue");
}

export async function taskFromItem(fd: FormData) {
  const user = await requireUser("queue");
  const item = await load(String(fd.get("id")), user);
  const [task] = await db.insert(t.tasks).values({
    title: `${item.fromName || item.fromEmail}: ${item.summary || item.subject}`.slice(0, 200),
    details: `From ${item.fromEmail} via ${item.source}\n\n${(item.body ?? "").slice(0, 3000)}`,
    assigneeId: user.id, creatorId: user.id, priority: item.urgency === "high" ? "high" : "normal",
  }).returning();
  await logActivity({ userId: user.id, action: "create", entity: "task", entityId: task.id, summary: `${user.name} turned "${item.subject}" into a task` });
  revalidatePath("/queue");
}

export async function checkInboxNow() {
  await requireUser("queue");
  await runRoutine("inbox_check", true);
  revalidatePath("/queue");
}

const QUERY_MOVES: Record<string, { done: string; closes: boolean }> = {
  resolve: { done: "Marked resolved in the client app.", closes: true },
  close: { done: "Closed in the client app.", closes: true },
  waiting_on_client: { done: "Marked as waiting on the client in the app.", closes: false },
  reopen: { done: "Reopened in the client app.", closes: false },
};

/**
 * Moves a client's query on in the client app: resolved, closed, waiting on the client, or reopened. The app does
 * the move under the name of whoever presses it, so their email here has to match a staff login there. Nothing is
 * sent to the client by Pearl OS; the app tells the client in its usual way.
 */
export async function queryAct(_: QState, fd: FormData): Promise<QState> {
  const user = await requireUser("queue");
  const item = await load(String(fd.get("id")), user);
  const move = String(fd.get("move")), m = QUERY_MOVES[move];
  if (item.source !== "app_query" || !item.inReplyTo) return { error: "This is not a query from the client app." };
  if (!m) return { error: "That is not a move the client app knows." };
  try {
    // the key carries the minute, so a double press does nothing twice, yet the same move can be made again later
    const r = await callDoor<{ status?: string }>("query.act", { query_id: item.inReplyTo, action: move, author_email: user.email, note: "", channel: "pearl_os" }, { key: `queue:${item.id}:${move}:${Math.floor(Date.now() / 60_000)}` });
    if (m.closes && item.status !== "sent") await db.update(t.queueItems).set({ status: "dismissed", handledBy: user.id, handledAt: new Date() }).where(eq(t.queueItems.id, item.id));
    await logActivity({ userId: user.id, action: "update", entity: "email", entityId: item.id, summary: `${user.name} moved the query "${item.subject}" from ${item.fromName ?? "a client"} in the client app: ${move.replace(/_/g, " ")}${r.status ? ` (now ${r.status})` : ""}` });
    revalidatePath("/queue");
    return { ok: m.done };
  } catch (e) {
    const why = (e as Error).message;
    return { error: /staff|author|profile|match/i.test(why) ? `The client app did not accept this from ${user.email}: ${why} Your email address here has to be the one you sign in to the client app with.` : `Not done: ${why}` };
  }
}
