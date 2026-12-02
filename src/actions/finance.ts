"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, or, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/log";
import { getSettings } from "@/lib/settings";
import { str, toDate, toNum } from "@/lib/format";

import { nextInvoiceNumber as nextNumber } from "@/lib/billing";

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
  await db.insert(t.payments).values({ invoiceId, amount, method: str(fd.get("method")), paidAt: toDate(fd.get("paidAt")) ?? new Date() });
  const [r] = (await db.execute(sql`
    select coalesce((select sum(quantity*unit_price) from invoice_items where invoice_id = ${invoiceId}),0)::float as total,
           coalesce((select sum(amount) from payments where invoice_id = ${invoiceId}),0)::float as paid`)) as unknown as { total: number; paid: number }[];
  const status = r.paid >= r.total - 0.005 ? "paid" : "part_paid";
  const [inv] = await db.update(t.invoices).set({ status }).where(eq(t.invoices.id, invoiceId)).returning();
  await logActivity({ userId: user.id, action: "create", entity: "payment", entityId: invoiceId, summary: `${user.name} recorded ${inv.currency} ${amount.toFixed(2)} against ${inv.number}` });
  revalidatePath(`/finance/invoices/${invoiceId}`);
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
  const item = await draftInvoiceEmail(id, kind);
  if (!item) return;
  await logActivity({ userId: user.id, action: "create", entity: "invoice", entityId: id, summary: `${user.name} drafted the ${kind} email for approval` });
  redirect(`/queue?id=${item.id}`);
}

/* ---------------- recurring plans ---------------- */
export async function savePlan(fd: FormData) {
  const user = await requireUser("finance");
  const clientId = str(fd.get("clientId")), amount = toNum(fd.get("amount"));
  if (!clientId || !amount) return;
  const [p] = await db.insert(t.plans).values({
    clientId, description: str(fd.get("description")) ?? "Service", amount, quantity: toNum(fd.get("quantity")) ?? 1,
    currency: str(fd.get("currency")) ?? "GBP", interval: fd.get("interval") === "yearly" ? "yearly" : "monthly",
    nextDate: toDate(fd.get("nextDate")) ?? new Date(), dueDays: toNum(fd.get("dueDays")) ?? 14,
  }).returning();
  await logActivity({ userId: user.id, action: "create", entity: "plan", entityId: p.id, summary: `${user.name} added a ${p.interval} plan: ${p.description} (${p.currency} ${amount})` });
  revalidatePath("/finance");
}

export async function togglePlan(fd: FormData) {
  const user = await requireUser("finance");
  const id = String(fd.get("id"));
  const [p] = await db.select().from(t.plans).where(eq(t.plans.id, id));
  if (!p) return;
  if (fd.get("delete") === "1") {
    await db.delete(t.plans).where(eq(t.plans.id, id));
    await logActivity({ userId: user.id, action: "delete", entity: "plan", entityId: id, summary: `${user.name} deleted the plan ${p.description}`, meta: { snapshot: p } });
  } else {
    await db.update(t.plans).set({ active: !p.active }).where(eq(t.plans.id, id));
    await logActivity({ userId: user.id, action: "update", entity: "plan", entityId: id, summary: `${user.name} ${p.active ? "paused" : "resumed"} the plan ${p.description}` });
  }
  revalidatePath("/finance");
}
