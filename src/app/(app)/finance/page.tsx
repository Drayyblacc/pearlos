import Link from "next/link";
import { and, desc, eq, sql } from "drizzle-orm";
import { Plus, Trash2, Wallet, AlertTriangle, FileText, TrendingDown, Lock } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { financeSummary } from "@/lib/finance";
import { PageHead, Status } from "@/components/ui";
import { Bars } from "@/components/Visuals";
import { date, money } from "@/lib/format";
import { addExpense, deleteExpense } from "@/actions/finance";

export default async function Finance({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const { kind = "invoice" } = await searchParams;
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
  const mineMonth = mine.filter((e) => e.spentAt.getMonth() === new Date().getMonth() && e.spentAt.getFullYear() === new Date().getFullYear()).reduce((a, e) => a + e.amount, 0);

  return (
    <>
      <PageHead eyebrow="Money" title="Finance">
        <Link href="/finance/invoices/new?kind=quote" className="btn"><FileText /> New quote</Link>
        <Link href="/finance/invoices/new" className="btn primary"><Plus /> New invoice</Link>
      </PageHead>
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="card"><div className="card-title"><Wallet /> Received</div><div className="big" style={{ marginTop: 10 }}>{money(fin.cashReceived, s.currency)}</div></div>
        <div className="card"><div className="card-title"><FileText /> Outstanding</div><div className="big" style={{ marginTop: 10 }}>{money(fin.outstanding, s.currency)}</div></div>
        <div className="card"><div className="card-title"><AlertTriangle /> Overdue</div><div className="big" style={{ marginTop: 10, color: fin.overdue ? "var(--red)" : undefined }}>{money(fin.overdue, s.currency)}</div><div className="stat-label">{fin.overdueCount} invoices</div></div>
        <div className="card"><div className="card-title"><TrendingDown /> Expenses</div><div className="big" style={{ marginTop: 10 }}>{money(fin.expensesTotal, s.currency)}</div></div>
      </div>
      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card"><div className="card-head"><span className="h2">Income by month</span></div><Bars data={fin.months.map((m) => ({ label: m.label, value: m.income }))} /></div>
        <div className="card"><div className="card-head"><span className="h2">Expenses by month</span></div><Bars data={fin.months.map((m) => ({ label: m.label, value: m.expenses }))} /></div>
      </div>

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
