import "server-only";
import { getSettings } from "./settings";
import { sql } from "drizzle-orm";
import { db } from "@/db";

/** Who owes what, a row per client and currency, largest overdue first. Pounds and rand are never added together. */
export async function owedByClient() {
  return (await db.execute(sql`
    with inv as (
      select i.id, i.currency, i.due_date, i.client_id,
        coalesce((select sum(quantity*unit_price) from invoice_items where invoice_id = i.id),0) - coalesce((select sum(amount) from payments where invoice_id = i.id),0) as owed
      from invoices i where i.kind = 'invoice' and i.status not in ('void','draft','paid')
    )
    select coalesce(c.company, c.name, 'No client') as client, inv.currency, count(*)::int as invoices,
      sum(inv.owed)::float as owed, coalesce(sum(case when inv.due_date < now() then inv.owed else 0 end),0)::float as overdue, min(inv.due_date) as oldest
    from inv left join clients c on c.id = inv.client_id where inv.owed > 0.005
    group by 1, 2 order by overdue desc, owed desc`)) as unknown as { client: string; currency: string; invoices: number; owed: number; overdue: number; oldest: Date | null }[];
}

/** Open invoices with what is still owed on each, for matching payments to. */
export async function openInvoices() {
  return (await db.execute(sql`
    select i.id, i.number, i.currency, coalesce(c.company, c.name, '') as client,
      (coalesce((select sum(quantity*unit_price) from invoice_items where invoice_id = i.id),0) - coalesce((select sum(amount) from payments where invoice_id = i.id),0))::float as balance
    from invoices i left join clients c on c.id = i.client_id
    where i.kind = 'invoice' and i.status not in ('void','draft','paid') order by i.number`) as unknown as { id: string; number: string; currency: string; client: string; balance: number }[]).filter((r) => r.balance > 0.005);
}

/** The headline figures, in the home currency only. Invoices in other currencies are reported apart by owedByClient. */
export async function financeSummary() {
  const home = (await getSettings()).currency;
  const [totals] = (await db.execute(sql`
    with inv as (
      select i.id, i.status, i.due_date, i.kind,
        coalesce((select sum(quantity*unit_price) from invoice_items where invoice_id = i.id),0) as total,
        coalesce((select sum(amount) from payments where invoice_id = i.id),0) as paid
      from invoices i where i.kind = 'invoice' and i.status <> 'void' and i.currency = ${home}
    )
    select
      coalesce(sum(paid),0)::float as received,
      coalesce(sum(case when status <> 'draft' then total - paid else 0 end),0)::float as outstanding,
      coalesce(sum(case when status <> 'draft' and due_date < now() and total > paid then total - paid else 0 end),0)::float as overdue,
      count(*) filter (where status <> 'draft' and due_date < now() and total > paid)::int as overdue_count,
      coalesce(sum(case when status = 'draft' then total else 0 end),0)::float as drafts
    from inv`)) as unknown as { received: number; outstanding: number; overdue: number; overdue_count: number; drafts: number }[];

  const [exp] = (await db.execute(sql`select coalesce(sum(amount),0)::float as total from expenses where personal = false`)) as unknown as { total: number }[];

  const months = (await db.execute(sql`
    with m as (select generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()), interval '1 month') as month)
    select to_char(m.month, 'Mon') as label,
      coalesce((select sum(p.amount) from payments p join invoices i on i.id = p.invoice_id where i.currency = ${home} and date_trunc('month', p.paid_at) = m.month),0)::float as income,
      coalesce((select sum(amount) from expenses e where e.personal = false and date_trunc('month', e.spent_at) = m.month),0)::float as expenses
    from m order by m.month`)) as unknown as { label: string; income: number; expenses: number }[];

  return {
    cashReceived: totals.received,
    expensesTotal: exp.total,
    net: totals.received - exp.total,
    outstanding: totals.outstanding,
    overdue: totals.overdue,
    overdueCount: totals.overdue_count,
    draftTotal: totals.drafts,
    months,
  };
}
