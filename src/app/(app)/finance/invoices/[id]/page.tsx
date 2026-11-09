import Link from "next/link";
import { notFound } from "next/navigation";
import { Printer, Pencil, Trash2, ArrowRightLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { loadInvoice } from "@/lib/invoice";
import { PageHead, Status } from "@/components/ui";
import { date, money } from "@/lib/format";
import { setInvoiceStatus, recordPayment, deleteInvoice, convertQuote, queueInvoiceEmail } from "@/actions/finance";
import { PaymentLinkButton } from "@/components/BillingBits";
import { Send } from "lucide-react";

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("finance");
  const { id } = await params;
  const inv = await loadInvoice(id);
  if (!inv) notFound();
  const { i } = inv;
  const cur = i.currency;
  return (
    <>
      <PageHead eyebrow={i.kind === "quote" ? "Quote" : "Invoice"} title={i.number} sub={inv.client?.name}>
        <Status value={i.status} />
        <Link className="btn" href={`/print/invoice/${i.id}`} target="_blank"><Printer /> Print or PDF</Link>
        <Link className="btn" href={`/finance/invoices/${i.id}/edit`}><Pencil /> Edit</Link>
        {i.kind === "quote" && <form action={convertQuote}><input type="hidden" name="id" value={i.id} /><button className="btn"><ArrowRightLeft /> Convert to invoice</button></form>}
        {user.role !== "MEMBER" && <form action={deleteInvoice}><input type="hidden" name="id" value={i.id} /><button className="btn danger"><Trash2 /></button></form>}
      </PageHead>
      <div className="grid g3">
        <div className="card span2">
          <dl className="kv" style={{ marginBottom: 16 }}>
            <dt>Client</dt><dd>{inv.client ? <Link href={`/clients/${inv.client.id}`}>{inv.client.name}</Link> : "None"}</dd>
            <dt>Project</dt><dd>{inv.project?.name ?? "None"}</dd>
            <dt>Issued</dt><dd>{date(i.issueDate)}</dd>
            <dt>Due</dt><dd>{date(i.dueDate)}</dd>
          </dl>
          <table className="table">
            <thead><tr><th>Description</th><th className="num">Qty</th><th className="num">Unit</th><th className="num">Amount</th></tr></thead>
            <tbody>{inv.items.map((x) => <tr key={x.id}><td>{x.description}</td><td className="num">{x.quantity}</td><td className="num">{money(x.unitPrice, cur)}</td><td className="num">{money(x.quantity * x.unitPrice, cur)}</td></tr>)}</tbody>
          </table>
          <div className="row between" style={{ marginTop: 14 }}>
            <span className="muted">{i.depositPercent ? `Deposit ${i.depositPercent}%: ${money((inv.total * i.depositPercent) / 100, cur)}` : ""}</span>
            <span className="big">{money(inv.total, cur)}</span>
          </div>
          {i.notes && <><div className="divider" /><p className="muted" style={{ whiteSpace: "pre-wrap" }}>{i.notes}</p></>}
        </div>
        <div className="stack">
          <div className="card">
            <div className="card-head"><span className="h2">Status</span></div>
            <form action={setInvoiceStatus} className="row wrap" style={{ gap: 6 }}>
              <input type="hidden" name="id" value={i.id} />
              {["draft", "sent", "part_paid", "paid", "void"].map((st) => <button key={st} name="status" value={st} className={`btn sm ${i.status === st ? "primary" : ""}`}>{st.replace("_", " ")}</button>)}
            </form>
          </div>
          {i.kind === "invoice" && inv.balance > 0 && (
            <div className="card">
              <div className="card-head"><span className="h2">Get paid</span></div>
              <div className="stack" style={{ gap: 10 }}>
                <PaymentLinkButton id={i.id} url={i.stripeLinkUrl} />
                <form action={queueInvoiceEmail} className="row wrap" style={{ gap: 6 }}>
                  <input type="hidden" name="id" value={i.id} />
                  <button name="kind" value="invoice" className="btn sm" disabled={!inv.client?.email}><Send /> Draft invoice email</button>
                  <button name="kind" value="reminder" className="btn sm" disabled={!inv.client?.email}><Send /> Draft reminder</button>
                </form>
                <span className="faint" style={{ fontSize: 12 }}>{inv.client?.email ? "Drafts go to Approvals; nothing is sent until you approve." : "Add an email address to the client to email this invoice."}</span>
              </div>
            </div>
          )}
          {i.kind === "invoice" && (
            <div className="card">
              <div className="card-head"><span className="h2">Payments</span><span className="muted">Balance {money(inv.balance, cur)}</span></div>
              {inv.payments.map((p) => <div key={p.id} className="row between" style={{ padding: "6px 0" }}><span className="muted">{date(p.paidAt)} {p.method}</span><b>{money(p.amount, cur)}</b></div>)}
              <form action={recordPayment} className="stack" style={{ marginTop: 10 }}>
                <input type="hidden" name="invoiceId" value={i.id} />
                <input className="input" name="amount" type="number" step="0.01" placeholder="Amount received" defaultValue={inv.balance <= 0 ? "" : (inv.paid === 0 && i.depositPercent ? (inv.total * i.depositPercent) / 100 : inv.balance).toFixed(2)} required />
                <div className="row"><input className="input" name="method" placeholder="Bank transfer" /><input className="input" name="paidAt" type="date" /></div>
                <button className="btn primary">Record payment</button>
              </form>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
