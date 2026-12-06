"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { askPlanChange, askPlanCreate, needsApproval, releasePlan } from "@/lib/changes";
import { and, eq, or, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { getSettings } from "@/lib/settings";
import { str, toDate, toNum } from "@/lib/format";

import { nextInvoiceNumber as nextNumber } from "@/lib/billing";
import { anchorOf, bankDate, matchPayment, readStatement, type BankLine } from "@/lib/invoicefmt";
import { openInvoices } from "@/lib/finance";
import { fetchRates, keptRates, setManualRate } from "@/lib/rates";
import { CURRENCIES, rateOn } from "@/lib/fx";
import { notify } from "@/lib/notify";
import { money } from "@/lib/format";

function readItems(fd: FormData) {
  const desc = fd.getAll("item_desc").map(String);
  const qty = fd.getAll("item_qty").map(Number);
  const price = fd.getAll("item_price").map(Number);
  const detail = fd.getAll("item_detail").map(String), period = fd.getAll("item_period").map(String);
  return desc
    .map((d, i) => ({ description: d.trim().slice(0, 500), detail: (detail[i] ?? "").trim().slice(0, 500) || null, period: (period[i] ?? "").trim().slice(0, 80) || null, quantity: Number.isFinite(qty[i]) && qty[i] > 0 ? qty[i] : 1, unitPrice: Number.isFinite(price[i]) ? price[i] : 0 }))
    .filter((x) => x.description);
}

export async function saveInvoice(fd: FormData) {
  const user = await requireUser("finance");
  const s = await getSettings();
  const id = str(fd.get("id"));
  const kind: "invoice" | "quote" = fd.get("kind") === "quote" ? "quote" : "invoice";
  const data = {
    kind,
    clientId: str(fd.get("clientId")),
    projectId: str(fd.get("projectId")),
    currency: str(fd.get("currency")) ?? s.currency,
    issueDate: toDate(fd.get("issueDate")) ?? new Date(),
    dueDate: toDate(fd.get("dueDate")),
    depositPercent: toNum(fd.get("depositPercent")),
    subject: str(fd.get("subject")),
    notes: str(fd.get("notes")),
    terms: str(fd.get("terms")),
  };
  const items = readItems(fd);
  let invId = id;
  if (id) {
    await db.update(t.invoices).set(data).where(eq(t.invoices.id, id));
    await db.delete(t.invoiceItems).where(eq(t.invoiceItems.invoiceId, id));
  } else {
    const [inv] = await db.insert(t.invoices).values({ ...data, number: await nextNumber(kind) }).returning();
    invId = inv.id;
  }
  if (items.length) await db.insert(t.invoiceItems).values(items.map((x) => ({ ...x, invoiceId: invId! })));
  const total = items.reduce((a, x) => a + x.quantity * x.unitPrice, 0);
  await logActivity({ userId: user.id, action: id ? "update" : "create", entity: kind, entityId: invId, summary: `${user.name} ${id ? "edited" : "created"} ${kind} for ${data.currency} ${total.toFixed(2)}`, meta: { items } });
  redirect(`/finance/invoices/${invId}`);
}

export async function setInvoiceStatus(fd: FormData) {
  const user = await requireUser("finance");
  const id = String(fd.get("id")), status = String(fd.get("status"));
  if (!["draft", "sent", "part_paid", "paid", "void"].includes(status)) return;
  const [inv] = await db.update(t.invoices).set({ status }).where(eq(t.invoices.id, id)).returning();
  await logActivity({ userId: user.id, action: "update", entity: "invoice", entityId: id, summary: `${user.name} marked ${inv?.number} as ${status}` });
  revalidatePath(`/finance/invoices/${id}`);
}

export async function convertQuote(fd: FormData) {
  const user = await requireUser("finance");
  const id = String(fd.get("id"));
  const num = await nextNumber("invoice");
  const [inv] = await db.update(t.invoices).set({ kind: "invoice", number: num, status: "draft", issueDate: new Date() }).where(eq(t.invoices.id, id)).returning();
  await logActivity({ userId: user.id, action: "update", entity: "invoice", entityId: id, summary: `${user.name} converted a quote into invoice ${inv.number}` });
  revalidatePath(`/finance/invoices/${id}`);
}

export async function recordPayment(fd: FormData) {
  const user = await requireUser("finance");
  const invoiceId = String(fd.get("invoiceId"));
  const amount = toNum(fd.get("amount"));
  if (!amount || amount <= 0) return;
  const [before] = await db.select({ currency: t.invoices.currency }).from(t.invoices).where(eq(t.invoices.id, invoiceId));
  if (!before) return;
  const home = (await getSettings()).currency;
  // for an invoice in another currency: the home money that arrived, when the person knows it
  const arrived = before.currency !== home ? toNum(fd.get("homeAmount")) : null;
  const homeAmount = arrived && arrived > 0 ? Math.round(arrived * 100) / 100 : null;
  await db.insert(t.payments).values({ invoiceId, amount, method: str(fd.get("method")), paidAt: toDate(fd.get("paidAt")) ?? new Date(), homeAmount });
  const [r] = (await db.execute(sql`
    select coalesce((select sum(quantity*unit_price) from invoice_items where invoice_id = ${invoiceId}),0)::float as total,
           coalesce((select sum(amount) from payments where invoice_id = ${invoiceId}),0)::float as paid`)) as unknown as { total: number; paid: number }[];
  const status = r.paid >= r.total - 0.005 ? "paid" : "part_paid";
  const [inv] = await db.update(t.invoices).set({ status }).where(eq(t.invoices.id, invoiceId)).returning();
  await logActivity({ userId: user.id, action: "create", entity: "payment", entityId: invoiceId, summary: `${user.name} recorded ${inv.currency} ${amount.toFixed(2)} against ${inv.number}${homeAmount ? `, ${home} ${homeAmount.toFixed(2)} arrived` : ""}` });
  revalidatePath(`/finance/invoices/${invoiceId}`);
  revalidatePath("/finance");
}

/** Fills in, or corrects, the home money that arrived for a payment on an invoice in another currency. */
export async function setPaymentHome(fd: FormData) {
  const user = await requireUser("finance");
  const id = String(fd.get("id")), arrived = toNum(fd.get("homeAmount"));
  const [p] = await db.select({ id: t.payments.id, invoiceId: t.payments.invoiceId, amount: t.payments.amount, number: t.invoices.number, currency: t.invoices.currency })
    .from(t.payments).innerJoin(t.invoices, eq(t.invoices.id, t.payments.invoiceId)).where(eq(t.payments.id, id));
  const home = (await getSettings()).currency;
  if (!p || p.currency === home) return;
  const homeAmount = arrived && arrived > 0 ? Math.round(arrived * 100) / 100 : null;
  await db.update(t.payments).set({ homeAmount }).where(eq(t.payments.id, id));
  await logActivity({ userId: user.id, action: "update", entity: "payment", entityId: p.invoiceId, summary: homeAmount ? `${user.name} recorded that ${home} ${homeAmount.toFixed(2)} arrived for the ${p.currency} ${p.amount.toFixed(2)} paid on ${p.number}` : `${user.name} cleared the ${home} figure for a payment on ${p.number}` });
  revalidatePath(`/finance/invoices/${p.invoiceId}`);
  revalidatePath("/finance");
}

export type RateState = { ok?: string; error?: string } | undefined;

/** Fetches the published rates now, without waiting for the morning run. */
export async function refreshRates(_: RateState, _fd: FormData): Promise<RateState> {
  const user = await requireUser("finance");
  try {
    const r = await fetchRates();
    await logActivity({ userId: user.id, action: "update", entity: "settings", summary: `${user.name} fetched exchange rates (${r.day})` });
    revalidatePath("/finance");
    return { ok: `Rates kept. The newest published day is ${r.day}.` };
  } catch (e) { return { error: `The rates could not be fetched: ${(e as Error).message}. The last kept rates stay in use.` }; }
}

/** Keeps a rate typed by a person, for when the source cannot be reached or its figure is not the one wanted. */
export async function saveManualRate(_: RateState, fd: FormData): Promise<RateState> {
  const user = await requireUser("finance");
  if (user.role === "MEMBER") return { error: "Only the owner or an admin can set a rate by hand." };
  const home = (await getSettings()).currency, currency = String(fd.get("currency") ?? ""), rate = toNum(fd.get("rate"));
  if (!(CURRENCIES as readonly string[]).includes(currency) || currency === home) return { error: "Choose the currency." };
  if (!rate || rate <= 0 || rate > 1000) return { error: `Type what one ${currency} is worth in ${home}, such as 0.043.` };
  const known = rateOn(await keptRates(), currency, home);
  // a slip of the decimal point would wreck every total, so a figure far from the last kept one is refused
  if (known && known.source !== "manual" && (rate > known.rate * 2 || rate < known.rate / 2)) return { error: `That is far from the last published rate of ${known.rate.toFixed(5)}. Check the figure: it is what one ${currency} is worth in ${home}.` };
  await setManualRate(currency, rate);
  await logActivity({ userId: user.id, action: "update", entity: "settings", summary: `${user.name} set the ${currency} rate by hand to ${rate} ${home}` });
  revalidatePath("/finance");
  return { ok: `Kept: 1 ${currency} = ${rate} ${home}. It is used until a newer published rate arrives.` };
}

export async function deleteInvoice(fd: FormData) {
  const user = await requireUser("finance");
  if (user.role === "MEMBER") throw new Error("Only owner or admin can delete invoices.");
  const id = String(fd.get("id"));
  const [inv] = await db.delete(t.invoices).where(eq(t.invoices.id, id)).returning();
  await logActivity({ userId: user.id, action: "delete", entity: "invoice", entityId: id, summary: `${user.name} deleted ${inv?.number}`, meta: { snapshot: inv } });
  redirect("/finance");
}

export async function addExpense(fd: FormData) {
  const user = await requireUser("finance");
  const amount = toNum(fd.get("amount"));
  if (!amount) return;
  const personal = fd.get("personal") === "1";
  const [e] = await db.insert(t.expenses).values({
    description: str(fd.get("description")) ?? "Expense", category: str(fd.get("category")) ?? "general", amount,
    spentAt: toDate(fd.get("spentAt")) ?? new Date(), personal, userId: user.id,
  }).returning();
  await logActivity({ userId: user.id, action: "create", entity: "expense", entityId: e.id, summary: personal ? `${user.name} logged a personal expense` : `${user.name} logged expense ${e.description} (${amount.toFixed(2)})` });
  revalidatePath("/finance");
}

export async function deleteExpense(fd: FormData) {
  const user = await requireUser("finance");
  const id = String(fd.get("id"));
  const [e] = await db.delete(t.expenses).where(and(eq(t.expenses.id, id), or(eq(t.expenses.personal, false), eq(t.expenses.userId, user.id)))).returning();
  if (!e) return;
  await logActivity({ userId: user.id, action: "delete", entity: "expense", entityId: id, summary: e.personal ? `${user.name} deleted a personal expense` : `${user.name} deleted expense ${e.description}`, meta: e.personal ? undefined : { snapshot: e } });
  revalidatePath("/finance");
}

/* ---------------- Stripe and emails ---------------- */
export async function makePaymentLink(_: { ok?: string; error?: string } | undefined, fd: FormData) {
  const user = await requireUser("finance");
  const id = String(fd.get("id"));
  try {
    const { ensurePaymentLink } = await import("@/lib/billing");
    const url = await ensurePaymentLink(id);
    await logActivity({ userId: user.id, action: "create", entity: "invoice", entityId: id, summary: `${user.name} created a Stripe payment link` });
    revalidatePath(`/finance/invoices/${id}`);
    return { ok: url };
  } catch (e) { return { error: (e as Error).message }; }
}

export async function queueInvoiceEmail(fd: FormData) {
  const user = await requireUser("finance");
  const id = String(fd.get("id"));
  const kind = fd.get("kind") === "reminder" ? "reminder" : "invoice";
  const { draftInvoiceEmail } = await import("@/lib/billing");
  const late = fd.get("late") === "1";
  const item = await draftInvoiceEmail(id, kind, late);
  if (!item) return;
  await logActivity({ userId: user.id, action: "create", entity: "invoice", entityId: id, summary: `${user.name} drafted the ${late ? "final reminder with late payment figures" : `${kind} email`} for approval` });
  redirect(`/queue?id=${item.id}`);
}

/* ---------------- recurring plans ---------------- */
export async function savePlan(fd: FormData) {
  const user = await requireUser("finance");
  const clientId = str(fd.get("clientId")), amount = toNum(fd.get("amount"));
  if (!clientId || !amount) return;
  const first = toDate(fd.get("nextDate")) ?? new Date();
  const plan = {
    description: str(fd.get("description")) ?? "Service", amount, quantity: toNum(fd.get("quantity")) ?? 1,
    currency: str(fd.get("currency")) ?? "GBP", interval: fd.get("interval") === "yearly" ? "yearly" : "monthly",
    leadDays: Math.min(60, Math.max(0, Math.floor(toNum(fd.get("leadDays")) ?? 0))), dueDays: toNum(fd.get("dueDays")) ?? 14,
  };
  // a plan raises invoices, so one added by anyone but the owner waits for the owner
  if (needsApproval(user)) { await askPlanCreate(user, clientId, { ...plan, nextDate: first.toISOString().slice(0, 10) }); redirect("/finance?held=1"); }
  const [p] = await db.insert(t.plans).values({ clientId, ...plan, nextDate: first, anchorDay: anchorOf(first) }).returning();
  await logActivity({ userId: user.id, action: "create", entity: "plan", entityId: p.id, summary: `${user.name} added a ${p.interval} plan: ${p.description} (${p.currency} ${amount})` });
  revalidatePath("/finance");
}

export async function togglePlan(fd: FormData) {
  const user = await requireUser("finance");
  const id = String(fd.get("id"));
  const [p] = await db.select().from(t.plans).where(eq(t.plans.id, id));
  if (!p) return;
  if (needsApproval(user)) { await askPlanChange(user, id, fd.get("delete") === "1" ? "delete" : "update", { active: !p.active }); redirect("/finance?held=1"); }
  if (fd.get("delete") === "1") {
    await releasePlan(p.appId);
    await db.delete(t.plans).where(eq(t.plans.id, id));
    await logActivity({ userId: user.id, action: "delete", entity: "plan", entityId: id, summary: `${user.name} deleted the plan ${p.description}`, meta: { snapshot: p } });
  } else {
    await db.update(t.plans).set({ active: !p.active }).where(eq(t.plans.id, id));
    await logActivity({ userId: user.id, action: "update", entity: "plan", entityId: id, summary: `${user.name} ${p.active ? "paused" : "resumed"} the plan ${p.description}` });
  }
  revalidatePath("/finance");
}

export type ImportRow = { line: number; client: string; contact: string; email: string; description: string; amount: number; currency: string; interval: "monthly" | "yearly"; next: string; leadDays: number; newClient: boolean; soon?: boolean; problem?: string };
export type ImportState = { error?: string; ok?: string; rows?: ImportRow[]; text?: string } | undefined;

/**
 * Loads many plans at once from pasted rows: client, contact, email, description, amount, currency, monthly or yearly,
 * first day of the next period, days to bill ahead. The first press shows what would be made; nothing is saved until Confirm.
 */
export async function importPlans(_: ImportState, fd: FormData): Promise<ImportState> {
  const user = await requireUser("finance");
  const text = String(fd.get("rows") ?? "").slice(0, 200_000);
  const table = readTable(text);
  if (!table.length) return { error: "Paste at least one row.", text };
  const known = await db.select({ id: t.clients.id, name: t.clients.name, company: t.clients.company }).from(t.clients);
  const key = (v: string | null) => (v ?? "").trim().toLowerCase();
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const rows: ImportRow[] = [];
  table.forEach((c, n) => {
    if (n === 0 && /client/i.test(c[0] ?? "") && /amount|price/i.test(c.join(" "))) return; // a heading row
    const [client = "", contact = "", email = "", description = "", amount = "", currency = "", interval = "", next = "", lead = ""] = c.map((x) => x.trim());
    const when = bankDate(next), price = Number(amount.replace(/[^0-9.]/g, ""));
    const cur = (currency || "GBP").toUpperCase(), leadDays = Math.min(60, Math.max(0, Math.floor(Number(lead) || 0)));
    const row: ImportRow = { line: n + 1, client, contact, email, description, amount: price, currency: cur, interval: /^y|ann/i.test(interval) ? "yearly" : "monthly", next: when ? when.toISOString().slice(0, 10) : next, leadDays,
      newClient: !known.some((k) => key(k.company) === key(client) || key(k.name) === key(client)) };
    if (!client || !description) row.problem = "needs a client and a description";
    else if (!(price > 0)) row.problem = "the amount is not a number above zero";
    else if (!["GBP", "ZAR", "USD", "EUR"].includes(cur)) row.problem = `currency ${cur} is not one of GBP, ZAR, USD, EUR`;
    else if (!when) row.problem = "the date cannot be read; write it as 31/12/2026";
    // a date already gone would raise an invoice at once for a period that may already be paid, so it is never loaded on a guess
    else if (when.getTime() <= today.getTime()) row.problem = "that date has passed. Give the first day of the next period not yet invoiced";
    else if (when.getTime() - leadDays * 864e5 <= today.getTime()) row.soon = true;
    rows.push(row);
  });
  const good = rows.filter((r) => !r.problem);
  if (fd.get("confirm") !== "1") return { rows, text };
  if (needsApproval(user)) return { error: "Only the owner can load many plans at once, because each one raises invoices. Ask the owner to press Confirm, or add them one at a time for approval.", rows, text };
  if (!good.length) return { error: "No row is ready to load.", rows, text };
  const made: string[] = [];
  for (const r of good) {
    let who = known.find((k) => key(k.company) === key(r.client) || key(k.name) === key(r.client));
    if (!who) {
      const [c] = await db.insert(t.clients).values({ name: r.contact || r.client, company: r.contact ? r.client : null, email: r.email || null, status: "active", ownerId: user.id }).returning({ id: t.clients.id, name: t.clients.name, company: t.clients.company });
      known.push(c); who = c;
    }
    const first = new Date(`${r.next}T09:00:00Z`);
    await db.insert(t.plans).values({ clientId: who.id, description: r.description, amount: r.amount, currency: r.currency, interval: r.interval, nextDate: first, anchorDay: anchorOf(first), leadDays: r.leadDays });
    made.push(`${r.client}: ${r.description}`);
  }
  await logActivity({ userId: user.id, action: "create", entity: "plan", summary: `${user.name} loaded ${made.length} plans in one go`, meta: { plans: made } });
  revalidatePath("/finance");
  const skipped = rows.length - good.length;
  return { ok: `${made.length} ${made.length === 1 ? "plan" : "plans"} loaded.${skipped ? ` ${skipped} left out; they are still in the box below with the reason.` : ""}`, rows: rows.filter((r) => r.problem), text: skipped ? rows.filter((r) => r.problem).map((r) => table[r.line - 1].join(", ")).join("\n") : "" };
}

/** Rows pasted from a spreadsheet (tabs) or typed with commas, quotes allowed. */
function readTable(text: string): string[][] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    if (l.includes("\t")) return l.split("\t");
    const out: string[] = []; let cell = "", q = false;
    for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"' && l[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; } else if (ch === '"') q = true; else if (ch === ",") { out.push(cell); cell = ""; } else cell += ch; }
    out.push(cell); return out;
  });
}

export type BankRow = BankLine & { done: boolean; invoiceId: string; sure: boolean; why: string };
/** rate is what one unit of the invoice's currency is worth in home money; 1 for home invoices, 0 when no rate is kept */
export type BankOpen = { id: string; label: string; currency: string; balance: number; rate: number };
export type BankState = { error?: string; ok?: string; rows?: BankRow[]; open?: BankOpen[]; home?: string } | undefined;

/** Step one: read the statement and say which invoice each payment looks like. Nothing is recorded here. */
export async function readBankStatement(_: BankState, fd: FormData): Promise<BankState> {
  await requireUser("finance");
  const f = fd.get("file");
  if (!(f instanceof File) || !f.size) return { error: "Choose the statement file." };
  if (f.size > 5_000_000) return { error: "That file is over 5 MB. Export a shorter period." };
  const { lines, problem } = readStatement(Buffer.from(await f.arrayBuffer()).toString("utf8"));
  if (problem) return { error: problem };
  if (!lines.length) return { error: "No money came in on that statement." };
  const open = await openInvoices(), home = (await getSettings()).currency, rates = await keptRates();
  const rateOf = (c: string) => rateOn(rates, c, home)?.rate ?? null;
  const already = new Set((await db.select({ m: t.payments.method }).from(t.payments).where(sql`${t.payments.method} like 'Bank %'`)).map((p) => p.m));
  // each invoice is offered to one payment only, so two payments cannot both be filed against it
  const taken = new Set<string>();
  const rows: BankRow[] = lines.map((l) => {
    if (already.has(`Bank ${l.key}`)) return { ...l, done: true, invoiceId: "", sure: false, why: "already recorded" };
    const m = matchPayment(l, open.filter((o) => !taken.has(o.id)), home, rateOf);
    if (m) taken.add(m.invoice.id);
    return { ...l, done: false, invoiceId: m?.invoice.id ?? "", sure: !!m?.sure, why: m?.why ?? "no invoice number or matching name and amount" };
  });
  return { rows, home, open: open.map((o) => {
    const rate = rateOf(o.currency) ?? 0;
    return { id: o.id, currency: o.currency, balance: o.balance, rate, label: `${o.number} · ${o.client} · ${money(o.balance, o.currency)} owed${o.currency !== home && rate ? ` (about ${money(o.balance * rate, home)})` : ""}` };
  }) };
}

/** Step two: record the payments a person ticked. Each is checked again here, and a bank line can only ever be recorded once. */
export async function recordBankPayments(_: BankState, fd: FormData): Promise<BankState> {
  const user = await requireUser("finance");
  const picked = fd.getAll("pick").map(String);
  if (!picked.length) return { error: "Tick at least one payment to record." };
  const open = await openInvoices(), home = (await getSettings()).currency;
  const done: string[] = [], refused: string[] = [];
  for (const n of picked) {
    const key = String(fd.get(`key_${n}`) ?? ""), invoiceId = String(fd.get(`inv_${n}`) ?? ""), amount = Number(fd.get(`amount_${n}`)), when = bankDate(String(fd.get(`date_${n}`) ?? ""));
    const inv = open.find((o) => o.id === invoiceId);
    if (!key || !inv || !(amount > 0)) { refused.push(`${money(amount || 0, home)}: no open invoice chosen`); continue; }
    const tag = `Bank ${key}`;
    const [dup] = await db.select({ id: t.payments.id }).from(t.payments).where(eq(t.payments.method, tag));
    if (dup) { refused.push(`${inv.number}: that bank line is already recorded`); continue; }
    // the statement is in home money. Against an invoice in another currency a person says how much of it the payment settles
    const other = inv.currency !== home;
    const settled = other ? Math.round(Number(fd.get(`settles_${n}`)) * 100) / 100 : amount;
    if (other && !(settled > 0)) { refused.push(`${inv.number}: say how much of the ${inv.currency} invoice the ${money(amount, home)} settles`); continue; }
    if (settled > inv.balance + 0.005) { refused.push(`${inv.number}: ${money(settled, inv.currency)} is more than the ${money(inv.balance, inv.currency)} owed, so it was not filed. Record it by hand on the invoice if it is right`); continue; }
    await db.insert(t.payments).values({ invoiceId, amount: settled, method: tag, paidAt: when ?? new Date(), homeAmount: other ? amount : null });
    inv.balance -= settled;
    await db.update(t.invoices).set({ status: inv.balance <= 0.005 ? "paid" : "part_paid" }).where(eq(t.invoices.id, invoiceId));
    done.push(`${inv.number} ${inv.client}: ${money(settled, inv.currency)}${other ? ` (${money(amount, home)} arrived)` : ""}${inv.balance <= 0.005 ? ", paid in full" : `, ${money(inv.balance, inv.currency)} still owed`}`);
  }
  if (done.length) {
    await logActivity({ userId: user.id, action: "create", entity: "payment", summary: `${user.name} recorded ${done.length} bank ${done.length === 1 ? "payment" : "payments"} from a statement`, meta: { payments: done } });
    await notify(`${done.length} ${done.length === 1 ? "payment" : "payments"} recorded from the bank statement`, done.join("\n")).catch(() => {});
  }
  revalidatePath("/finance");
  return { ok: done.length ? `Recorded: ${done.join("; ")}.` : undefined, error: refused.length ? `Not recorded: ${refused.join("; ")}.` : undefined };
}

const FILE_KINDS = /^(application\/pdf|image\/(png|jpeg)|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document)$/;

export async function addClientFile(fd: FormData) {
  const user = await requireUser("clients");
  const clientId = String(fd.get("clientId")), f = fd.get("file");
  if (!(f instanceof File) || !f.size || f.size > 8_000_000 || !FILE_KINDS.test(f.type)) redirect(`/clients/${clientId}?file=refused`);
  await db.insert(t.clientFiles).values({ clientId, name: f.name.replace(/[\\/:*?"<>|\r\n]+/g, " ").slice(0, 160), mime: f.type, size: f.size, data: Buffer.from(await f.arrayBuffer()).toString("base64"), withInvoices: fd.get("withInvoices") === "on", uploadedBy: user.id });
  await logActivity({ userId: user.id, action: "create", entity: "client", entityId: clientId, summary: `${user.name} added the file ${f.name} to a client` });
  revalidatePath(`/clients/${clientId}`);
}

export async function changeClientFile(fd: FormData) {
  const user = await requireUser("clients");
  const [f] = await db.select({ id: t.clientFiles.id, clientId: t.clientFiles.clientId, name: t.clientFiles.name, withInvoices: t.clientFiles.withInvoices }).from(t.clientFiles).where(eq(t.clientFiles.id, String(fd.get("id"))));
  if (!f) return;
  if (fd.get("delete") === "1") {
    await db.delete(t.clientFiles).where(eq(t.clientFiles.id, f.id));
    await logActivity({ userId: user.id, action: "delete", entity: "client", entityId: f.clientId, summary: `${user.name} removed the file ${f.name} from a client` });
  } else await db.update(t.clientFiles).set({ withInvoices: !f.withInvoices }).where(eq(t.clientFiles.id, f.id));
  revalidatePath(`/clients/${f.clientId}`);
}
