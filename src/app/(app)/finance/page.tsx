import Link from "next/link";
import { and, desc, eq, sql } from "drizzle-orm";
import { Plus, Trash2, Wallet, AlertTriangle, FileText, TrendingDown, Lock, Landmark, Upload, ListPlus, ArrowLeftRight } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { financeSummary, owedByClient } from "@/lib/finance";
import { PageHead, Status } from "@/components/ui";
import { Bars } from "@/components/Visuals";
import { date, money } from "@/lib/format";
import { addExpense, deleteExpense, savePlan, togglePlan } from "@/actions/finance";
import { clientOptions } from "@/lib/queries";
import { Repeat, Pause, PlayCircle } from "lucide-react";
import { Act } from "@/components/Act";
import { RatesForm } from "@/components/FinanceTools";
import { keptRates } from "@/lib/rates";
import { CURRENCIES, rateOn } from "@/lib/fx";

export default async function Finance({ searchParams }: { searchParams: Promise<{ kind?: string; held?: string }> }) {
  const { kind = "invoice", held } = await searchParams;
  const s = await getSettings();
  const fin = await financeSummary();
  const invoices = await db.select({
    i: t.invoices, client: t.clients.name,
    total: sql<number>`coalesce((select sum(quantity*unit_price) from invoice_items where invoice_id = "invoices"."id"),0)::float`,
    paid: sql<number>`coalesce((select sum(amount) from payments where invoice_id = "invoices"."id"),0)::float`,
  }).from(t.invoices).leftJoin(t.clients, eq(t.clients.id, t.invoices.clientId)).where(eq(t.invoices.kind, kind)).orderBy(desc(t.invoices.issueDate));
  const user = await requireUser("finance");
  const expenses = await db.select().from(t.expenses).where(eq(t.expenses.personal, false)).orderBy(desc(t.expenses.spentAt)).limit(30);
  const mine = await db.select().from(t.expenses).where(and(eq(t.expenses.personal, true), eq(t.expenses.userId, user.id))).orderBy(desc(t.expenses.spentAt)).limit(50);
  const plans = await db.select({ p: t.plans, client: t.clients.name }).from(t.plans).leftJoin(t.clients, eq(t.clients.id, t.plans.clientId)).orderBy(t.plans.nextDate);
  // what the plans bring in a month, each currency counted apart
  const perCurrency = new Map<string, number>();
  for (const x of plans.filter((y) => y.p.active)) perCurrency.set(x.p.currency, (perCurrency.get(x.p.currency) ?? 0) + (x.p.interval === "yearly" ? x.p.amount * x.p.quantity / 12 : x.p.amount * x.p.quantity));
  const rates = await keptRates();
  const worth = (amount: number, currency: string) => { const r = rateOn(rates, currency, s.currency); return r ? amount * r.rate : null; };
  const others = CURRENCIES.filter((c) => c !== s.currency);
  const newest = others.map((c) => rateOn(rates, c, s.currency)).filter((r) => !!r);
  // a rate more than five days old is said so: the source skips weekends, so three days is normal on a Monday
  const stale = newest.some((r) => r.source !== "manual" && Date.now() - new Date(`${r.day}T16:00:00Z`).getTime() > 5 * 864e5);
  const usesOther = perCurrency.size > 1 || [...perCurrency.keys()].some((c) => c !== s.currency) || fin.foreign.length > 0 || fin.missingRates.length > 0 || fin.estimated.received > 0;
  const planHome = [...perCurrency].reduce((a, [c, v]) => { const w = worth(v, c); return a == null || w == null ? null : a + w; }, 0 as number | null);
  const planValue = ([...perCurrency].map(([c, v]) => money(v, c)).join(" and ") || money(0, s.currency)) + (perCurrency.size > 1 || [...perCurrency.keys()].some((c) => c !== s.currency) ? (planHome != null ? `, about ${money(planHome, s.currency)} in all` : "") : "");
  const est = (n: number) => (n > 0.005 ? <div className="stat-label">includes about {money(n, s.currency)} converted at the kept rate</div> : null);
  const owed = await owedByClient();
  const clientsList = await clientOptions();
  const mineMonth = mine.filter((e) => e.spentAt.getMonth() === new Date().getMonth() && e.spentAt.getFullYear() === new Date().getFullYear()).reduce((a, e) => a + e.amount, 0);

  return (
    <>
      <PageHead eyebrow="Money" title="Finance">
        <Link href="/finance/invoices/new?kind=quote" className="btn"><FileText /> New quote</Link>
        <Link href="/finance/invoices/new" className="btn primary"><Plus /> New invoice</Link>
      </PageHead>
      {held === "1" && <div className="flash ok" style={{ marginBottom: 16 }}>Your change to a plan has been sent to the owner. Nothing has changed yet: it takes effect when the owner approves it. You can follow it under Approvals.</div>}
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="card"><div className="card-title"><Wallet /> Received</div><div className="big" style={{ marginTop: 10 }}>{money(fin.cashReceived, s.currency)}</div>{est(fin.estimated.received)}</div>
        <div className="card"><div className="card-title"><FileText /> Outstanding</div><div className="big" style={{ marginTop: 10 }}>{money(fin.outstanding, s.currency)}</div>{est(fin.estimated.outstanding)}</div>
        <div className="card"><div className="card-title"><AlertTriangle /> Overdue</div><div className="big" style={{ marginTop: 10, color: fin.overdue ? "var(--red)" : undefined }}>{money(fin.overdue, s.currency)}</div><div className="stat-label">{fin.overdueCount} invoices</div>{est(fin.estimated.overdue)}</div>
        <div className="card"><div className="card-title"><TrendingDown /> Expenses</div><div className="big" style={{ marginTop: 10 }}>{money(fin.expensesTotal, s.currency)}</div></div>
      </div>
      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card"><div className="card-head"><span className="h2">Income by month</span></div><Bars data={fin.months.map((m) => ({ label: m.label, value: m.income }))} /></div>
        <div className="card"><div className="card-head"><span className="h2">Expenses by month</span></div><Bars data={fin.months.map((m) => ({ label: m.label, value: m.expenses }))} /></div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head"><span className="card-title"><Landmark /> Who owes what</span><Link className="btn sm primary" href="/finance/bank"><Upload /> Match a bank statement</Link></div>
        <p className="faint" style={{ marginTop: 0, fontSize: 12.5 }}>Each client is listed in the money they are billed in. The figures at the top are in {s.currency} and include every currency.</p>
        <table className="table"><tbody>
          {owed.length === 0 && <tr><td className="empty">Nobody owes anything.</td></tr>}
          {owed.map((o) => (
            <tr key={o.client + o.currency}>
              <td><b>{o.client}</b><div className="faint" style={{ fontSize: 12 }}>{o.invoices} {o.invoices === 1 ? "invoice" : "invoices"}{o.oldest ? `, oldest due ${date(o.oldest)}` : ""}</div></td>
              <td className="num">{money(o.owed, o.currency)}{o.currency !== s.currency && worth(o.owed, o.currency) != null && <div className="faint" style={{ fontSize: 12 }}>about {money(worth(o.owed, o.currency), s.currency)}</div>}</td>
              <td className="num" style={{ color: o.overdue ? "var(--red)" : undefined }}>{o.overdue ? `${money(o.overdue, o.currency)} overdue` : "not due yet"}</td>
            </tr>
          ))}
        </tbody></table>
      </div>

      {usesOther && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-head"><span className="card-title"><ArrowLeftRight /> Exchange rates</span><span className="muted">used for the {s.currency} figures above</span></div>
          {fin.missingRates.length > 0 && <div className="flash">No rate is kept for {fin.missingRates.join(" and ")}, so those invoices are in none of the figures above. Fetch the rates or type one below.</div>}
          {stale && <div className="flash">The newest published rate is more than five days old. The server may not be reaching the rate source. The last kept rates are still being used.</div>}
          <table className="table" style={{ marginBottom: 10 }}><tbody>
            {newest.length === 0 && <tr><td className="empty">No rates kept yet. Fetch them now.</td></tr>}
            {newest.map((r) => (
              <tr key={r.currency}><td><b>1 {r.currency}</b> = {r.rate.toFixed(5)} {s.currency}</td><td className="muted">{r.source === "manual" ? "typed by hand" : "European Central Bank"}, {date(r.day)}</td></tr>
            ))}
          </tbody></table>
          <p className="faint" style={{ marginTop: 0, fontSize: 12.5 }}>Money still owed in another currency is an estimate at these rates. Once it is paid, the {s.currency} that actually arrived is used, so record that figure on the payment. Rates are fetched every morning and kept, so the figures still work if the source cannot be reached.</p>
          <RatesForm home={s.currency} currencies={others} canSet={user.role !== "MEMBER"} />
        </div>
      )}

      <div className="card flat" style={{ padding: 6, marginBottom: 16 }}>
        <div className="row between" style={{ padding: "10px 12px" }}>
          <div className="seg"><Link href="/finance" className={kind === "invoice" ? "on" : ""}>Invoices</Link><Link href="/finance?kind=quote" className={kind === "quote" ? "on" : ""}>Quotes</Link></div>
        </div>
        <table className="table">
          <thead><tr><th>Number</th><th>Client</th><th>Issued</th><th>Due</th><th className="num">Total</th><th className="num">Paid</th><th>Status</th></tr></thead>
          <tbody>
            {invoices.length === 0 && <tr><td colSpan={7} className="empty">Nothing here yet.</td></tr>}
            {invoices.map(({ i, client, total, paid }) => {
              const overdue = i.kind === "invoice" && i.status !== "paid" && i.status !== "draft" && i.dueDate && i.dueDate < new Date();
              return (
                <tr key={i.id}>
                  <td><Link href={`/finance/invoices/${i.id}`} className="mono" style={{ fontWeight: 600 }}>{i.number}</Link></td>
                  <td>{client}</td><td className="muted">{date(i.issueDate)}</td><td className="muted">{date(i.dueDate)}</td>
                  <td className="num">{money(total, i.currency)}</td><td className="num muted">{money(paid, i.currency)}</td>
                  <td><Status value={overdue ? "overdue" : i.status} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head"><span className="card-title"><Repeat /> Monthly and yearly plans</span><span className="row" style={{ gap: 10 }}><span className="muted">worth {planValue} a month</span><Link className="btn sm" href="/finance/plans"><ListPlus /> Load many</Link></span></div>
        <p className="faint" style={{ marginTop: 0 }}>Hosting, care plans, VoIP and other repeat services. On the due date an invoice is raised and its email waits in Approvals.</p>
        <form action={savePlan} className="row wrap" style={{ marginBottom: 14 }}>
          <select className="select" name="clientId" required style={{ flex: "1 1 160px" }}><option value="">Client</option>{clientsList.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <input className="input" name="description" placeholder="e.g. Business hosting" required style={{ flex: "2 1 180px" }} />
          <input className="input" name="amount" type="number" step="0.01" placeholder="Price" required style={{ flex: "0 1 100px" }} />
          <select className="select" name="currency" defaultValue={s.currency} style={{ flex: "0 1 90px" }}>{["GBP", "USD", "EUR", "ZAR"].map((c) => <option key={c}>{c}</option>)}</select>
          <select className="select" name="interval" style={{ flex: "0 1 110px" }}><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select>
          <input className="input" name="nextDate" type="date" title="First day of the next period to bill. Pick the last day of a month for month end billing" required style={{ flex: "0 1 150px" }} />
          <input className="input" name="leadDays" type="number" min={0} max={60} placeholder="Days ahead" title="Raise the invoice this many days before the period starts. Leave empty to raise it on the day" style={{ flex: "0 1 110px" }} />
          <button className="btn primary"><Plus /> Add plan</button>
        </form>
        <table className="table"><tbody>
          {plans.length === 0 && <tr><td className="empty">No plans yet.</td></tr>}
          {plans.map(({ p, client }) => (
            <tr key={p.id} style={{ opacity: p.active ? 1 : 0.5 }}>
              <td><b>{client}</b><div className="faint" style={{ fontSize: 12 }}>{p.description}</div></td>
              <td className="num">{money(p.amount * p.quantity, p.currency)} <span className="faint">/{p.interval === "yearly" ? "year" : "month"}</span></td>
              <td className="muted">next period {date(p.nextDate)}{p.leadDays > 0 && <span className="faint"> · invoiced {p.leadDays} days before</span>}{p.anchorDay === 31 && <span className="faint"> · month end</span>}</td>
              <td style={{ width: 90 }}><div className="row" style={{ gap: 4 }}>
                <Act action={togglePlan} fields={{ id: p.id }} className="icon-btn" title={p.active ? "Pause" : "Resume"}>{p.active ? <Pause /> : <PlayCircle />}</Act>
                <Act action={togglePlan} fields={{ id: p.id, delete: "1" }} className="icon-btn" title="Delete plan"><Trash2 /></Act></div></td>
            </tr>
          ))}
        </tbody></table>
      </div>

      <div className="card">
        <div className="card-head"><span className="h2">Business expenses</span></div>
        <form action={addExpense} className="row wrap" style={{ marginBottom: 14 }}>
          <input className="input" name="description" placeholder="What was it for" required style={{ flex: "2 1 200px" }} />
          <select className="select" name="category" style={{ flex: "1 1 140px" }}>
            {["software", "hosting", "equipment", "travel", "contractors", "marketing", "office", "general"].map((c) => <option key={c}>{c}</option>)}
          </select>
          <input className="input" name="amount" type="number" step="0.01" placeholder="Amount" required style={{ flex: "0 1 130px" }} />
          <input className="input" name="spentAt" type="date" style={{ flex: "0 1 150px" }} />
          <button className="btn primary"><Plus /> Add</button>
        </form>
        <table className="table"><tbody>
          {expenses.length === 0 && <tr><td className="empty">No expenses logged.</td></tr>}
          {expenses.map((e) => (
            <tr key={e.id}><td>{e.description}</td><td><span className="pill">{e.category}</span></td><td className="muted">{date(e.spentAt)}</td><td className="num">{money(e.amount, e.currency)}</td>
              <td style={{ width: 40 }}><form action={deleteExpense}><input type="hidden" name="id" value={e.id} /><button className="icon-btn"><Trash2 /></button></form></td></tr>
          ))}
        </tbody></table>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><span className="card-title"><Lock /> Personal spending</span><span className="muted">this month {money(mineMonth, s.currency)}</span></div>
        <p className="faint" style={{ marginTop: 0 }}>Only you can see these. They never count in the business figures above.</p>
        <form action={addExpense} className="row wrap" style={{ marginBottom: 14 }}>
          <input type="hidden" name="personal" value="1" />
          <input className="input" name="description" placeholder="What was it for" required style={{ flex: "2 1 200px" }} />
          <select className="select" name="category" style={{ flex: "1 1 140px" }}>
            {["household", "food", "transport", "family", "health", "entertainment", "savings", "other"].map((c) => <option key={c}>{c}</option>)}
          </select>
          <input className="input" name="amount" type="number" step="0.01" placeholder="Amount" required style={{ flex: "0 1 130px" }} />
          <input className="input" name="spentAt" type="date" style={{ flex: "0 1 150px" }} />
          <button className="btn"><Plus /> Add</button>
        </form>
        <table className="table"><tbody>
          {mine.length === 0 && <tr><td className="empty">No personal spending logged.</td></tr>}
          {mine.map((e) => (
            <tr key={e.id}><td>{e.description}</td><td><span className="pill">{e.category}</span></td><td className="muted">{date(e.spentAt)}</td><td className="num">{money(e.amount, e.currency)}</td>
              <td style={{ width: 40 }}><form action={deleteExpense}><input type="hidden" name="id" value={e.id} /><button className="icon-btn"><Trash2 /></button></form></td></tr>
          ))}
        </tbody></table>
      </div>
    </>
  );
}
