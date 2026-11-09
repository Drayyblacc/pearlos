import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";

export async function financeSummary() {
  const [totals] = (await db.execute(sql`
    with inv as (
      select i.id, i.status, i.due_date, i.kind,
        coalesce((select sum(quantity*unit_price) from invoice_items where invoice_id = i.id),0) as total,
        coalesce((select sum(amount) from payments where invoice_id = i.id),0) as paid
      from invoices i where i.kind = 'invoice' and i.status <> 'void'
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
      coalesce((select sum(amount) from payments p where date_trunc('month', p.paid_at) = m.month),0)::float as income,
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
