import "server-only";
import { asc, eq } from "drizzle-orm";
import { db, t } from "@/db";

export async function loadInvoice(id: string) {
  const [row] = await db.select({ i: t.invoices, client: t.clients, project: t.projects }).from(t.invoices)
    .leftJoin(t.clients, eq(t.clients.id, t.invoices.clientId)).leftJoin(t.projects, eq(t.projects.id, t.invoices.projectId))
    .where(eq(t.invoices.id, id));
  if (!row) return null;
  const items = await db.select().from(t.invoiceItems).where(eq(t.invoiceItems.invoiceId, id));
  const payments = await db.select().from(t.payments).where(eq(t.payments.invoiceId, id)).orderBy(asc(t.payments.paidAt));
  const total = items.reduce((a, x) => a + x.quantity * x.unitPrice, 0);
  const paid = payments.reduce((a, x) => a + x.amount, 0);
  return { ...row, items, payments, total, paid, balance: total - paid };
}
