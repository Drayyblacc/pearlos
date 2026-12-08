import "server-only";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db, t } from "@/db";
import { getSettings } from "./settings";
import { loadInvoice } from "./invoice";
import { logActivity } from "./log";
import { notify } from "./notify";
import { money } from "./format";
import { collectByDebit, createCustomer, createMandatePage, endMandate, readBankDetails, readCollection, readMandate, readMandatePage, stripeConfigured } from "./stripe";
import { failureWords, outcome, shouldPropose, whyNot } from "./ddrules";

/**
 * Direct Debit through Stripe (Bacs). The client gives their bank details to Stripe, never to Pearl OS. A collection
 * is put forward for each care plan invoice once it has been sent, and nothing is asked of the bank until the owner
 * approves it. Stripe has no way to call a private server, so a routine asks Stripe how each one is going.
 */

export const mandateOf = async (clientId: string) => (await db.select().from(t.directDebits).where(eq(t.directDebits.clientId, clientId)))[0] ?? null;

/** Makes the page where a client sets up their Direct Debit, and drafts the email that carries the link. Sends nothing. */
export async function inviteClient(clientId: string, by: { id: string; name: string }) {
  if (!(await stripeConfigured())) throw new Error("Stripe is not connected. Add the secret key in Settings, Connections.");
  const s = await getSettings();
  const back = (s.company.website || "").trim();
  if (!/^https:\/\/[^\s]+$/.test(back)) throw new Error("Add the company website (starting https://) in Settings, Company. It is where a client lands after setting up their Direct Debit.");
  const [c] = await db.select().from(t.clients).where(eq(t.clients.id, clientId));
  if (!c) throw new Error("That client no longer exists.");
  if (!c.email) throw new Error("This client has no email address to send the link to.");
  const have = await mandateOf(clientId);
  if (have?.status === "active") throw new Error("This client already has an active Direct Debit.");
  const customer = have?.stripeCustomerId ?? (await createCustomer({ id: c.id, name: c.company || c.name, email: c.email }));
  const page = await createMandatePage(customer, c.id, back);
  const row = { status: "invited", stripeCustomerId: customer, sessionId: page.id, sessionUrl: page.url, sessionExpires: page.expiresAt, paymentMethodId: null, mandateId: null, last4: null, note: null, createdBy: by.name, updatedAt: new Date() };
  if (have) await db.update(t.directDebits).set(row).where(eq(t.directDebits.id, have.id));
  else await db.insert(t.directDebits).values({ clientId: c.id, ...row });
  const first = c.name.split(" ")[0];
  await db.insert(t.queueItems).values({
    source: "reminder", status: "drafted", externalId: `dd-invite:${c.id}:${page.id}`, fromName: c.name, fromEmail: c.email, clientId: c.id, category: "billing or payment",
    subject: "Direct Debit set up", body: `Direct Debit invitation for ${c.company || c.name}, ready to send.`, summary: `Invite ${c.company || c.name} to pay by Direct Debit`,
    draftTo: c.email, draftSubject: `Set up Direct Debit with ${s.company.name}`,
    draftBody: `Hi ${first},\n\nTo make paying simpler, you can now pay ${s.company.name} by Direct Debit. It takes about two minutes on this secure page, run by Stripe, our payment provider:\n\n${page.url}\n\nThe link works for 24 hours. Your bank details go to Stripe, not to us. Each invoice is still sent to you first, and Stripe emails you before any money is taken. You are covered by the Direct Debit Guarantee and can cancel at any time.\n\nKind regards`,
  });
  await logActivity({ userId: by.id, action: "create", entity: "client", entityId: c.id, summary: `${by.name} made a Direct Debit set up link for ${c.company || c.name}. The email is waiting in Approvals` });
}

/** Asks Stripe whether clients who were sent a link have finished, and whether active Direct Debits still stand. */
async function checkMandates(out: string[]) {
  for (const m of await db.select().from(t.directDebits).where(inArray(t.directDebits.status, ["invited", "active"]))) {
    try {
      if (m.status === "invited" && m.sessionId) {
        const page = await readMandatePage(m.sessionId);
        if (page.status === "complete" && page.paymentMethod) {
          const bank = await readBankDetails(page.paymentMethod).catch(() => ({ last4: "" }));
          const st = page.mandate ? (await readMandate(page.mandate)).status : "active";
          const ok = st !== "inactive";
          await db.update(t.directDebits).set({ status: ok ? "active" : "failed", paymentMethodId: page.paymentMethod, mandateId: page.mandate, last4: bank.last4 || null, sessionUrl: null, note: ok ? null : "The bank refused the Direct Debit", updatedAt: new Date() }).where(eq(t.directDebits.id, m.id));
          const [c] = await db.select().from(t.clients).where(eq(t.clients.id, m.clientId));
          const who = c?.company || c?.name || "A client";
          out.push(ok ? `${who} set up a Direct Debit` : `${who}'s bank refused the Direct Debit`);
          await notify(ok ? "Direct Debit set up" : "Direct Debit refused", ok ? `${who} has set up a Direct Debit${bank.last4 ? ` from the account ending ${bank.last4}` : ""}. Care plan invoices will now be put forward for collection once sent.` : `${who} completed the form but their bank refused the Direct Debit. Send a new link or ask them to pay another way.`).catch(() => {});
        } else if (page.status === "expired" || (m.sessionExpires && m.sessionExpires.getTime() < Date.now())) {
          await db.update(t.directDebits).set({ status: "failed", sessionUrl: null, note: "The link ran out before it was used", updatedAt: new Date() }).where(eq(t.directDebits.id, m.id));
        }
      } else if (m.status === "active" && m.mandateId && (!m.updatedAt || Date.now() - m.updatedAt.getTime() > 20 * 3600_000)) {
        const st = (await readMandate(m.mandateId)).status;
        if (st === "inactive") {
          await db.update(t.directDebits).set({ status: "failed", note: "The bank or the client cancelled the Direct Debit", updatedAt: new Date() }).where(eq(t.directDebits.id, m.id));
          const [c] = await db.select().from(t.clients).where(eq(t.clients.id, m.clientId));
          out.push(`${c?.company || c?.name || "A client"}'s Direct Debit was cancelled`);
          await notify("Direct Debit cancelled", `${c?.company || c?.name || "A client"}'s Direct Debit has been cancelled at their bank. Their invoices will not be collected until a new one is set up.`).catch(() => {});
        } else await db.update(t.directDebits).set({ updatedAt: new Date() }).where(eq(t.directDebits.id, m.id));
      }
    } catch (e) { out.push(`could not check a Direct Debit: ${(e as Error).message.slice(0, 120)}`); }
  }
}

const pastFor = (invoiceId: string) => db.select({ status: t.ddCollections.status }).from(t.ddCollections).where(eq(t.ddCollections.invoiceId, invoiceId));

/** Puts a collection forward for each sent care plan invoice whose client has a Direct Debit. It only waits; nothing is collected. */
async function proposeDue(out: string[]) {
  const open = await db.select({ i: t.invoices }).from(t.invoices).innerJoin(t.directDebits, and(eq(t.directDebits.clientId, t.invoices.clientId), eq(t.directDebits.status, "active")))
    .where(and(isNotNull(t.invoices.planId), inArray(t.invoices.status, ["sent", "overdue", "part_paid"])));
  for (const { i } of open) {
    const inv = await loadInvoice(i.id);
    if (!inv || !i.clientId) continue;
    if (!shouldPropose({ kind: i.kind, status: i.status, currency: i.currency, balance: inv.balance, clientId: i.clientId, planId: i.planId }, { status: "active" }, await pastFor(i.id))) continue;
    await db.insert(t.ddCollections).values({ invoiceId: i.id, clientId: i.clientId, amount: Math.round(inv.balance * 100) / 100, askedBy: "Pearl OS" });
    out.push(`collection of ${i.number} is waiting for approval`);
  }
}

/** A person asks for an invoice to be collected. It waits for the owner like any other. */
export async function askCollection(invoiceId: string, by: { id: string; name: string }) {
  const inv = await loadInvoice(invoiceId);
  if (!inv) throw new Error("That invoice no longer exists.");
  const m = inv.i.clientId ? await mandateOf(inv.i.clientId) : null;
  const no = whyNot({ kind: inv.i.kind, status: inv.i.status, currency: inv.i.currency, balance: inv.balance, clientId: inv.i.clientId }, m, await pastFor(invoiceId));
  if (no) throw new Error(no + ".");
  const [row] = await db.insert(t.ddCollections).values({ invoiceId, clientId: inv.i.clientId!, amount: Math.round(inv.balance * 100) / 100, askedBy: by.name }).returning();
  await logActivity({ userId: by.id, action: "create", entity: "invoice", entityId: invoiceId, summary: `${by.name} asked for ${inv.i.number} (${money(row.amount, "GBP")}) to be collected by Direct Debit` });
  return row;
}

/**
 * The owner approves: the bank is asked for the money. Everything is checked again at this moment, against what is
 * owed now, so an invoice paid another way since it was put forward is never collected as well.
 */
export async function approveCollection(id: string, owner: { id: string; name: string }) {
  // taking the row out of "waiting" first means two presses, or two people, can never both send it
  const [row] = await db.update(t.ddCollections).set({ status: "processing", approvedBy: owner.name, updatedAt: new Date() }).where(and(eq(t.ddCollections.id, id), eq(t.ddCollections.status, "waiting"))).returning();
  if (!row) throw new Error("That collection is no longer waiting.");
  const back = (why: string, status = "skipped") => db.update(t.ddCollections).set({ status, failure: why, updatedAt: new Date() }).where(eq(t.ddCollections.id, id));
  const inv = await loadInvoice(row.invoiceId);
  const m = await mandateOf(row.clientId);
  const others = (await db.select({ id: t.ddCollections.id, status: t.ddCollections.status }).from(t.ddCollections).where(eq(t.ddCollections.invoiceId, row.invoiceId))).filter((x) => x.id !== id);
  const no = !inv ? "The invoice no longer exists" : whyNot({ kind: inv.i.kind, status: inv.i.status, currency: inv.i.currency, balance: inv.balance, clientId: inv.i.clientId }, m, others);
  if (no || !inv || !m?.paymentMethodId) { await back(no ?? "The Direct Debit has no bank details"); throw new Error(`Not collected: ${no ?? "the Direct Debit has no bank details"}.`); }
  // never more than is owed now, even if it was put forward for more
  const amount = Math.min(row.amount, Math.round(inv.balance * 100) / 100);
  try {
    const pi = await collectByDebit({ customerId: m.stripeCustomerId, paymentMethodId: m.paymentMethodId, mandateId: m.mandateId, amount, invoiceId: inv.i.id, invoiceNumber: inv.i.number, once: `pearl-dd-${row.id}` });
    await db.update(t.ddCollections).set({ intentId: pi.id, amount, updatedAt: new Date() }).where(eq(t.ddCollections.id, id));
    await logActivity({ userId: owner.id, action: "create", entity: "payment", entityId: inv.i.id, summary: `${owner.name} approved collecting ${money(amount, "GBP")} for ${inv.i.number} by Direct Debit. The bank usually takes about three working days` });
    await settle(id);
  } catch (e) {
    // the request may or may not have reached Stripe. It stays "processing" with the same key, so the routine's next
    // look either finds it or sends the very same request again; a second debit is not possible
    await db.update(t.ddCollections).set({ failure: `Stripe did not confirm: ${(e as Error).message.slice(0, 200)}`, updatedAt: new Date() }).where(eq(t.ddCollections.id, id));
    throw new Error(`Stripe did not confirm the collection (${(e as Error).message.slice(0, 160)}). It will be checked again shortly and cannot be taken twice.`);
  }
}

export async function skipCollection(id: string, owner: { id: string; name: string }) {
  const [row] = await db.update(t.ddCollections).set({ status: "skipped", approvedBy: owner.name, failure: "Skipped by the owner", updatedAt: new Date() }).where(and(eq(t.ddCollections.id, id), eq(t.ddCollections.status, "waiting"))).returning();
  if (!row) throw new Error("That collection is no longer waiting.");
  await logActivity({ userId: owner.id, action: "update", entity: "invoice", entityId: row.invoiceId, summary: `${owner.name} chose not to collect ${money(row.amount, "GBP")} by Direct Debit` });
}

/** Reads one collection's state from Stripe and records the result: the payment when the money has arrived, the reason when it has not. */
async function settle(id: string, out?: string[]) {
  const [row] = await db.select().from(t.ddCollections).where(eq(t.ddCollections.id, id));
  if (!row || row.status !== "processing") return;
  const inv = await loadInvoice(row.invoiceId);
  let pi;
  if (row.intentId) pi = await readCollection(row.intentId);
  else {
    // approved, but no answer was ever recorded: send the same request again under the same key
    const m = await mandateOf(row.clientId);
    if (!inv || !m?.paymentMethodId) { await db.update(t.ddCollections).set({ status: "failed", failure: "The invoice or the Direct Debit has gone", updatedAt: new Date() }).where(eq(t.ddCollections.id, id)); return; }
    pi = await collectByDebit({ customerId: m.stripeCustomerId, paymentMethodId: m.paymentMethodId, mandateId: m.mandateId, amount: row.amount, invoiceId: inv.i.id, invoiceNumber: inv.i.number, once: `pearl-dd-${row.id}` });
    await db.update(t.ddCollections).set({ intentId: pi.id, updatedAt: new Date() }).where(eq(t.ddCollections.id, id));
  }
  const res = outcome(pi.status);
  if (res === "processing") { if (row.failure) await db.update(t.ddCollections).set({ failure: null }).where(eq(t.ddCollections.id, id)); return; }
  const number = inv?.i.number ?? "an invoice";
  if (res === "paid") {
    const tag = `Direct Debit ${pi.id}`;
    // the mark is taken first, so the payment can only ever be written once
    const [mine] = await db.update(t.ddCollections).set({ status: "paid", failure: null, updatedAt: new Date() }).where(and(eq(t.ddCollections.id, id), eq(t.ddCollections.status, "processing"))).returning();
    if (!mine || !inv) return;
    if (!inv.payments.some((p) => p.method === tag)) await db.insert(t.payments).values({ invoiceId: inv.i.id, amount: pi.amount || row.amount, method: tag });
    const now = await loadInvoice(inv.i.id);
    if (now) await db.update(t.invoices).set({ status: now.balance <= 0.005 ? "paid" : "part_paid" }).where(eq(t.invoices.id, inv.i.id));
    await logActivity({ actorType: "SYSTEM", action: "create", entity: "payment", entityId: inv.i.id, summary: `Direct Debit received: ${money(pi.amount || row.amount, "GBP")} for ${number}` });
    await notify("Direct Debit received", `${money(pi.amount || row.amount, "GBP")} for ${number} has been collected.`).catch(() => {});
    out?.push(`${number} collected`);
    return;
  }
  const { why, ends } = failureWords(pi.failureCode, pi.failure);
  await db.update(t.ddCollections).set({ status: "failed", failure: why, updatedAt: new Date() }).where(and(eq(t.ddCollections.id, id), eq(t.ddCollections.status, "processing")));
  if (ends) await db.update(t.directDebits).set({ status: "failed", note: why, updatedAt: new Date() }).where(eq(t.directDebits.clientId, row.clientId));
  await db.insert(t.tasks).values({ title: `Direct Debit failed for ${number}`, details: `${why}\n\nThe invoice is still owed. ${ends ? "Send the client a new Direct Debit link from their page, or ask them to pay another way." : "Press Collect by Direct Debit on the invoice to try again, or ask the client to pay another way."}`, priority: "high", dueDate: new Date() }).catch(() => {});
  await logActivity({ actorType: "SYSTEM", action: "update", entity: "invoice", entityId: row.invoiceId, summary: `Direct Debit failed for ${number}: ${why}` });
  await notify("Direct Debit failed", `${number} (${money(row.amount, "GBP")}) was not collected. ${why}`).catch(() => {});
  out?.push(`${number} was not collected`);
}

/** Owner only: ends a client's Direct Debit at Stripe. Collections already with the bank still complete. */
export async function endDirectDebit(clientId: string, owner: { id: string; name: string }) {
  const m = await mandateOf(clientId);
  if (!m) throw new Error("This client has no Direct Debit.");
  if (m.paymentMethodId) await endMandate(m.paymentMethodId).catch((e) => { if (!/No such|not attached|detached/i.test((e as Error).message)) throw e; });
  await db.update(t.directDebits).set({ status: "ended", sessionUrl: null, note: `Ended by ${owner.name}`, updatedAt: new Date() }).where(eq(t.directDebits.id, m.id));
  await db.update(t.ddCollections).set({ status: "skipped", failure: "The Direct Debit was ended", updatedAt: new Date() }).where(and(eq(t.ddCollections.clientId, clientId), eq(t.ddCollections.status, "waiting")));
  await logActivity({ userId: owner.id, action: "update", entity: "client", entityId: clientId, summary: `${owner.name} ended the client's Direct Debit` });
}

/** The routine. */
export async function runDirectDebit(): Promise<string> {
  if (!(await stripeConfigured())) return "Stripe is not connected";
  const out: string[] = [];
  await checkMandates(out);
  for (const c of await db.select({ id: t.ddCollections.id }).from(t.ddCollections).where(eq(t.ddCollections.status, "processing")))
    await settle(c.id, out).catch((e) => out.push(`could not check a collection: ${(e as Error).message.slice(0, 120)}`));
  await proposeDue(out);
  return out.length ? out.join("; ") : "Nothing new";
}

/** Collections for the Approvals page: waiting ones for the owner, and what is with the bank. */
export async function collectionsFor() {
  const rows = await db.select({ c: t.ddCollections, number: t.invoices.number, client: t.clients.name, company: t.clients.company, last4: t.directDebits.last4 })
    .from(t.ddCollections).innerJoin(t.invoices, eq(t.invoices.id, t.ddCollections.invoiceId)).innerJoin(t.clients, eq(t.clients.id, t.ddCollections.clientId)).leftJoin(t.directDebits, eq(t.directDebits.clientId, t.ddCollections.clientId))
    .where(inArray(t.ddCollections.status, ["waiting", "processing"])).orderBy(desc(t.ddCollections.createdAt));
  return rows.map((r) => ({ id: r.c.id, invoiceId: r.c.invoiceId, number: r.number, client: r.company || r.client, amount: r.c.amount, status: r.c.status, last4: r.last4 ?? "", askedBy: r.c.askedBy, note: r.c.failure ?? "" }));
}
