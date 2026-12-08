import "server-only";
import { DEFAULT_BASE_RATES, latePayment } from "./latepay";
import { and, desc, eq, gt, inArray, isNotNull, like, lte, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { getSettings } from "./settings";
import { loadInvoice } from "./invoice";
import { logActivity } from "./log";
import { createPaymentLink, deactivateLink, paidThroughLink, stripeConfigured } from "./stripe";
import { notify } from "./notify";
import { money, date } from "./format";
import { anchorOf, bankText, nextNumber, nextPeriod, periodText } from "./invoicefmt";
import { pdfEngine } from "./pdf";

export async function nextInvoiceNumber(kind: "invoice" | "quote") {
  const s = await getSettings();
  const prefix = kind === "quote" ? "QUO" : s.invoicePrefix, year = new Date().getFullYear();
  const used = await db.select({ n: t.invoices.number }).from(t.invoices).where(like(t.invoices.number, `%${year}%`));
  return nextNumber(prefix, year, used.map((u) => u.n), kind === "invoice" ? s.invoiceStartAt : 1);
}

/** Creates (or reuses) the Stripe payment link for what is still owed. */
export async function ensurePaymentLink(invoiceId: string) {
  const inv = await loadInvoice(invoiceId);
  if (!inv) throw new Error("Invoice not found");
  if (inv.i.stripeLinkUrl) return inv.i.stripeLinkUrl;
  const due = inv.i.depositPercent && inv.paid === 0 ? (inv.total * inv.i.depositPercent) / 100 : inv.balance;
  if (due <= 0) throw new Error("Nothing left to pay on this invoice");
  const link = await createPaymentLink(inv.i, due, inv.client?.name);
  await db.update(t.invoices).set({ stripeLinkId: link.id, stripeLinkUrl: link.url }).where(eq(t.invoices.id, invoiceId));
  await logActivity({ actorType: "SYSTEM", action: "create", entity: "invoice", entityId: invoiceId, summary: `Stripe payment link created for ${inv.i.number} (${money(due, inv.i.currency)})` });
  return link.url;
}

/** Puts the invoice email in the approval queue. Sending still needs a click. */
/** The statutory late payment figures for an invoice today, or null when they do not apply: only pound invoices that are overdue. */
export async function lateFigures(inv: { i: { kind: string; currency: string; dueDate: Date | null; status: string }; balance: number }) {
  const s = await getSettings();
  if (s.currency !== "GBP" || inv.i.currency !== "GBP" || inv.i.kind !== "invoice" || !inv.i.dueDate || ["draft", "void", "paid"].includes(inv.i.status)) return null;
  return latePayment(inv.balance, inv.i.dueDate, new Date(), s.latePayment?.rates ?? DEFAULT_BASE_RATES);
}

export async function draftInvoiceEmail(invoiceId: string, kind: "invoice" | "reminder", withLate = false) {
  const s = await getSettings();
  const inv = await loadInvoice(invoiceId);
  if (!inv || !inv.client?.email) return null;
  let link = inv.i.stripeLinkUrl;
  if (!link && (await stripeConfigured())) { try { link = await ensurePaymentLink(invoiceId); } catch { link = null; } }
  const cur = inv.i.currency;
  const bank = bankText(s.company);
  const lines = inv.items.map((x) => `- ${x.description}: ${money(x.quantity * x.unitPrice, cur)}`).join("\n");
  const owed = inv.i.depositPercent && inv.paid === 0 ? (inv.total * inv.i.depositPercent) / 100 : inv.balance;
  const first = inv.client.name.split(" ")[0];
  const body = kind === "invoice"
    ? `Hi ${first},\n\n${pdfEngine() ? `Please find invoice ${inv.i.number} attached. A summary is below.` : `Please find invoice ${inv.i.number} below.`}\n\n${lines}\n\nTotal: ${money(inv.total, cur)}${inv.i.depositPercent ? `\nDeposit due now (${inv.i.depositPercent}%): ${money(owed, cur)}` : ""}\nDue by: ${date(inv.i.dueDate)}\n\n${link ? `Pay securely by card: ${link}\n\n` : ""}${bank ? `Or by bank transfer:\n${bank}\nReference: ${inv.i.number}\n\n` : ""}Any questions, just reply to this email.\n\nThank you.`
    : `Hi ${first},\n\nA friendly reminder that invoice ${inv.i.number} for ${money(inv.total, cur)} was due on ${date(inv.i.dueDate)}, and ${money(inv.balance, cur)} is still outstanding.\n\n${link ? `You can pay by card here: ${link}\n\n` : ""}${bank ? `Bank transfer details:\n${bank}\nReference: ${inv.i.number}\n\n` : ""}If you have already paid, thank you, and please ignore this message.\n\nKind regards`;
  // a client who pays by Direct Debit is told the invoice will be collected, and is not asked to pay it another way
  const dd = kind === "invoice" && cur === "GBP" && inv.i.planId && inv.i.clientId ? (await db.select().from(t.directDebits).where(and(eq(t.directDebits.clientId, inv.i.clientId), eq(t.directDebits.status, "active"))))[0] : undefined;
  const byDebit = dd ? `Hi ${first},\n\n${pdfEngine() ? `Please find invoice ${inv.i.number} attached. A summary is below.` : `Please find invoice ${inv.i.number} below.`}\n\n${lines}\n\nTotal: ${money(inv.total, cur)}\n\nThis will be collected by Direct Debit${dd.last4 ? ` from your account ending ${dd.last4}` : ""}, so there is nothing you need to do. Stripe, our payment provider, will email you before the money is taken.\n\nKind regards` : null;
  // the firm version: sets out what the law adds to an overdue business debt. A person chooses to send it; the routine never does
  const late = withLate && kind === "reminder" ? await lateFigures(inv) : null;
  if (withLate && !late) return null;
  const firm = late ? `Dear ${first},\n\nInvoice ${inv.i.number} for ${money(inv.total, cur)} was due on ${date(inv.i.dueDate)} and ${money(inv.balance, cur)} remains unpaid, ${late.days} ${late.days === 1 ? "day" : "days"} after the due date.\n\nUnder the Late Payment of Commercial Debts (Interest) Act 1998 we are entitled to add to an overdue business debt:\n- statutory interest at 8% above the Bank of England base rate: ${money(late.interest, cur)} to date\n- a fixed sum for the cost of recovery: ${money(late.fixed, cur)}\n\nIf ${money(inv.balance, cur)} is received within 7 days we will not add these amounts. After that date we will issue a further invoice for them, and interest will continue to build until the debt is paid.\n\n${link ? `You can pay by card here: ${link}\n\n` : ""}${bank ? `Bank transfer details:\n${bank}\nReference: ${inv.i.number}\n\n` : ""}If you have already paid, thank you, and please let us know the date so we can trace it. If there is a problem with the invoice or with paying it, reply to this email and we will sort it out.\n\nKind regards` : null;
  const [item] = await db.insert(t.queueItems).values({
    source: kind, status: "drafted", externalId: `${kind}${late ? "-late" : ""}:${invoiceId}:${new Date().toISOString().slice(0, 10)}`,
    fromName: inv.client.name, fromEmail: inv.client.email, subject: `${kind === "invoice" ? "Invoice" : "Reminder"} ${inv.i.number}`,
    body: `${kind === "invoice" ? "Invoice ready to send" : late ? "Final reminder with the statutory late payment figures, ready to send" : "Payment reminder ready to send"} for ${inv.client.name}.`,
    clientId: inv.client.id, invoiceId, category: "billing or payment", urgency: kind === "reminder" ? "high" : "normal",
    summary: kind === "invoice" ? `Send invoice ${inv.i.number} (${money(inv.total, cur)})` : `Chase ${money(inv.balance, cur)} overdue on ${inv.i.number}${late ? `, stating ${money(late.total, cur)} of statutory interest and costs` : ""}`,
    draftTo: inv.client.email, draftSubject: `${kind === "invoice" ? "Invoice" : late ? "Overdue invoice" : "Payment reminder:"} ${inv.i.number} from ${s.company.name}`, draftBody: firm ?? byDebit ?? body,
  }).returning();
  return item;
}

/** Monthly and yearly plans that are due become invoices, and their emails wait for approval. */
export async function runPlans() {
  // a plan billed in advance is raised its lead days before the period starts
  const due = await db.select().from(t.plans).where(and(eq(t.plans.active, true), sql`${t.plans.nextDate} - make_interval(days => ${t.plans.leadDays}) <= now()`));
  const s = await getSettings();
  const made: string[] = [];
  for (const p of due) {
    const [client] = await db.select().from(t.clients).where(eq(t.clients.id, p.clientId));
    const number = await nextInvoiceNumber("invoice");
    const [inv] = await db.insert(t.invoices).values({
      number, clientId: p.clientId, currency: p.currency, status: "sent", planId: p.id,
      issueDate: new Date(), dueDate: new Date(Date.now() + p.dueDays * 864e5),
      subject: `${p.description}, ${p.interval === "yearly" ? "yearly" : "monthly"}`,
      notes: `${p.interval === "yearly" ? "Yearly" : "Monthly"} service, billed in advance at ${money(p.amount * p.quantity, p.currency)} a ${p.interval === "yearly" ? "year" : "month"}. Invoices are payable within ${p.dueDays} days.${s.company.vatNumber ? "" : ` No VAT is added: ${s.company.name} is not VAT registered.`}`,
      terms: s.company.invoiceTerms || null,
    }).returning();
    // a first line is the heading and anything after it the smaller line beneath
    const [head, ...rest] = p.description.split(/\r?\n/);
    await db.insert(t.invoiceItems).values({ invoiceId: inv.id, description: head, detail: rest.join(" ").trim() || null, period: periodText(new Date(p.nextDate), p.interval === "yearly" ? "yearly" : "monthly"), quantity: p.quantity, unitPrice: p.amount });
    const anchorDay = p.anchorDay ?? anchorOf(new Date(p.nextDate));
    await db.update(t.plans).set({ nextDate: nextPeriod(new Date(p.nextDate), p.interval === "yearly" ? "yearly" : "monthly", anchorDay), anchorDay }).where(eq(t.plans.id, p.id));
    await draftInvoiceEmail(inv.id, "invoice");
    await logActivity({ actorType: "SYSTEM", action: "create", entity: "invoice", entityId: inv.id, summary: `Plan "${p.description}" raised ${number} for ${client?.name ?? "a client"}` });
    made.push(`${number} ${client?.name ?? ""} ${money(p.amount * p.quantity, p.currency)}`);
  }
  return made;
}

/** Records Stripe payments against invoices and closes paid links. */
export async function checkPayments() {
  if (!(await stripeConfigured())) return { checked: 0, paid: [] as string[], skipped: "Stripe is not connected" };
  const open = await db.select().from(t.invoices).where(and(isNotNull(t.invoices.stripeLinkId), inArray(t.invoices.status, ["sent", "part_paid", "overdue", "draft"])));
  const paid: string[] = [];
  for (const inv of open) {
    const sessions = await paidThroughLink(inv.stripeLinkId!);
    const known = await db.select({ method: t.payments.method }).from(t.payments).where(eq(t.payments.invoiceId, inv.id));
    for (const s of sessions) {
      const tag = `Stripe ${s.id}`;
      if (known.some((k) => k.method === tag)) continue;
      await db.insert(t.payments).values({ invoiceId: inv.id, amount: s.amount, method: tag, paidAt: s.paidAt });
      paid.push(`${inv.number}: ${money(s.amount, inv.currency)}`);
    }
    const full = await loadInvoice(inv.id);
    if (full && sessions.length) {
      const status = full.balance <= 0.005 ? "paid" : "part_paid";
      // a deposit link is used once; a new link is made for the balance when it is chased
      await db.update(t.invoices).set({ status, ...(status === "part_paid" || status === "paid" ? { stripeLinkId: null, stripeLinkUrl: null } : {}) }).where(eq(t.invoices.id, inv.id));
      try { await deactivateLink(inv.stripeLinkId!); } catch {}
    }
  }
  if (paid.length) {
    await logActivity({ actorType: "SYSTEM", action: "create", entity: "payment", summary: `Stripe payments recorded: ${paid.join(", ")}` });
    await notify("Payment received", paid.join("\n"));
  }
  return { checked: open.length, paid };
}

/** Overdue invoices get a reminder draft, at most once a week each. */
export async function chaseOverdue() {
  const rows = await db.select().from(t.invoices).where(and(eq(t.invoices.kind, "invoice"), inArray(t.invoices.status, ["sent", "part_paid", "overdue"]), lte(t.invoices.dueDate, new Date())));
  const drafted: string[] = [];
  for (const inv of rows) {
    const full = await loadInvoice(inv.id);
    if (!full || full.balance <= 0.005) continue;
    if (inv.status !== "overdue") await db.update(t.invoices).set({ status: "overdue" }).where(eq(t.invoices.id, inv.id));
    const [recent] = await db.select({ id: t.queueItems.id }).from(t.queueItems)
      .where(and(eq(t.queueItems.invoiceId, inv.id), eq(t.queueItems.source, "reminder"), gt(t.queueItems.createdAt, new Date(Date.now() - 7 * 864e5)))).orderBy(desc(t.queueItems.createdAt));
    if (recent) continue;
    const item = await draftInvoiceEmail(inv.id, "reminder");
    if (item) drafted.push(`${inv.number} (${full.client?.name}): ${money(full.balance, inv.currency)}`);
  }
  if (drafted.length) await notify(`${drafted.length} overdue ${drafted.length === 1 ? "invoice" : "invoices"}: reminders drafted`, drafted.join("\n") + "\n\nApprove them in Pearl OS, Approvals.");
  return drafted;
}
