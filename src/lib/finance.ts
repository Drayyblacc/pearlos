import "server-only";
import { getSettings } from "./settings";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { keptRates } from "./rates";
import { rateOn, summarise, type MoneyInvoice } from "./fx";

/** Who owes what, a row per client and currency, largest overdue first, each in its own money. */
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

/** Every invoice with its total and payments, for working out figures in home money. */
async function moneyInvoices(): Promise<MoneyInvoice[]> {
  const inv = (await db.execute(sql`
    select i.id, i.status, i.currency, i.due_date,
      coalesce((select sum(quantity*unit_price) from invoice_items where invoice_id = i.id),0)::float as total
    from invoices i where i.kind = 'invoice' and i.status <> 'void'`)) as unknown as { id: string; status: string; currency: string; due_date: Date | string | null; total: number }[];
  const pay = (await db.execute(sql`select p.invoice_id, p.amount::float as amount, p.home_amount::float as home_amount, p.paid_at from payments p`)) as unknown as { invoice_id: string; amount: number; home_amount: number | null; paid_at: Date | string }[];
  const by = new Map<string, MoneyInvoice["payments"]>();
  for (const p of pay) { const l = by.get(p.invoice_id) ?? []; l.push({ amount: p.amount, homeAmount: p.home_amount, paidAt: new Date(p.paid_at) }); by.set(p.invoice_id, l); }
  return inv.map((i) => ({ status: i.status, currency: i.currency, dueDate: i.due_date ? new Date(i.due_date) : null, total: i.total, payments: by.get(i.id) ?? [] }));
}

/**
 * The headline figures in home money, every currency included. Money owed in another currency is an estimate at the
 * newest kept rate; money received in another currency is the home money that arrived when that was recorded.
 */
export async function financeSummary() {
  const home = (await getSettings()).currency;
  const totals = summarise(await moneyInvoices(), await keptRates(), home);

  const [exp] = (await db.execute(sql`select coalesce(sum(amount),0)::float as total from expenses where personal = false`)) as unknown as { total: number }[];
  const spent = (await db.execute(sql`
    select to_char(date_trunc('month', spent_at at time zone 'UTC'), 'YYYY-MM') as month, sum(amount)::float as total
    from expenses where personal = false and spent_at >= date_trunc('month', now()) - interval '5 months' group by 1`)) as unknown as { month: string; total: number }[];
  const now = new Date();
  const months = Array.from({ length: 6 }, (_, k) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5 + k, 1)), key = d.toISOString().slice(0, 7);
    return { label: d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }), income: totals.byMonth[key] ?? 0, expenses: spent.find((x) => x.month === key)?.total ?? 0 };
  });

  return {
    cashReceived: totals.received,
    expensesTotal: exp.total,
    net: totals.received - exp.total,
    outstanding: totals.outstanding,
    overdue: totals.overdue,
    overdueCount: totals.overdueCount,
    draftTotal: totals.drafts,
    months,
    /** the part of each figure that is an estimate from a rate */
    estimated: totals.estimated,
    /** what is owed in each other currency, with the rate used */
    foreign: totals.foreign,
    /** currencies with invoices but no rate kept; they are in none of the figures */
    missingRates: totals.missing,
  };
}

/** Money in since a moment, in home money, valued the same way as the headline figures. */
export async function incomeSince(since: Date) {
  const home = (await getSettings()).currency, rates = await keptRates();
  const rows = (await db.execute(sql`
    select p.amount::float as amount, p.home_amount::float as home_amount, p.paid_at, i.currency
    from payments p join invoices i on i.id = p.invoice_id where p.paid_at >= ${since.toISOString()}::timestamptz`)) as unknown as { amount: number; home_amount: number | null; paid_at: Date | string; currency: string }[];
  let total = 0;
  for (const r of rows) total += r.currency === home ? r.amount : r.home_amount ?? r.amount * (rateOn(rates, r.currency, home, new Date(r.paid_at))?.rate ?? 0);
  return total;
}
