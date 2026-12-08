import Link from "next/link";
import { pdfEngine } from "@/lib/pdf";
import { notFound } from "next/navigation";
import { Printer, Pencil, Trash2, ArrowRightLeft, Download } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { loadInvoice } from "@/lib/invoice";
import { PageHead, Status } from "@/components/ui";
import { date, money } from "@/lib/format";
import { setInvoiceStatus, recordPayment, deleteInvoice, convertQuote, queueInvoiceEmail, setPaymentHome } from "@/actions/finance";
import { getSettings } from "@/lib/settings";
import { keptRates } from "@/lib/rates";
import { rateOn } from "@/lib/fx";
import { lateFigures } from "@/lib/billing";
import { PaymentLinkButton } from "@/components/BillingBits";
import { CollectButton } from "@/components/DirectDebit";
import { mandateOf } from "@/lib/directdebit";
import { whyNot } from "@/lib/ddrules";
import { db, t } from "@/db";
import { desc, eq } from "drizzle-orm";
import { Send } from "lucide-react";
import { Act } from "@/components/Act";

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("finance");
  const { id } = await params;
  const inv = await loadInvoice(id);
  if (!inv) notFound();
  const ddMandate = inv.i.clientId ? await mandateOf(inv.i.clientId) : null;
  const ddPast = ddMandate ? await db.select({ status: t.ddCollections.status, failure: t.ddCollections.failure }).from(t.ddCollections).where(eq(t.ddCollections.invoiceId, id)).orderBy(desc(t.ddCollections.createdAt)) : [];
  const ddNo = whyNot({ kind: inv.i.kind, status: inv.i.status, currency: inv.i.currency, balance: inv.balance, clientId: inv.i.clientId }, ddMandate, ddPast);
  const ddLast = ddPast[0];
  const ddState = ddLast?.status === "processing" ? "A Direct Debit collection is with the bank. The payment is recorded here when it arrives." : ddLast?.status === "waiting" ? "A Direct Debit collection is waiting for the owner in Approvals." : ddLast?.status === "failed" ? `The last Direct Debit collection failed. ${ddLast.failure ?? ""}` : ddNo && ddMandate ? `Direct Debit: ${ddNo.charAt(0).toLowerCase()}${ddNo.slice(1)}.` : "";
  const { i } = inv;
  const cur = i.currency;
  // an invoice in another currency also shows what it is worth in home money, and each payment what actually arrived
  const home = (await getSettings()).currency, other = cur !== home;
  const rates = other ? await keptRates() : [];
  const today = other ? rateOn(rates, cur, home) : null;
  const late = await lateFigures(inv);
  return (
    <>
      <PageHead eyebrow={i.kind === "quote" ? "Quote" : "Invoice"} title={i.number} sub={inv.client?.name}>
        <Status value={i.status} />
        <Link className="btn" href={`/print/invoice/${i.id}`} target="_blank"><Printer /> Print</Link>
        {pdfEngine()
          ? <a className="btn" href={`/api/invoice/${i.id}/pdf`}><Download /> Download PDF</a>
          : <span className="btn" style={{ opacity: 0.5, cursor: "help" }} title="No browser is installed on the server to make PDFs with. The System page says how to add one. Until then, press Print and choose Save as PDF."><Download /> Download PDF</span>}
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
            <span style={{ textAlign: "right" }}><span className="big">{money(inv.total, cur)}</span>{today && <div className="faint" style={{ fontSize: 12.5 }}>about {money(inv.total * today.rate, home)} at the rate of {date(today.day)}</div>}</span>
          </div>
          {i.notes && <><div className="divider" /><p className="muted" style={{ whiteSpace: "pre-wrap" }}>{i.notes}</p></>}
        </div>
        <div className="stack">
          <div className="card">
            <div className="card-head"><span className="h2">Status</span></div>
            <div className="row wrap" style={{ gap: 6 }}>
              {["draft", "sent", "part_paid", "paid", "void"].map((st) => <Act key={st} action={setInvoiceStatus} fields={{ id: i.id, status: st }} className={`btn sm ${i.status === st ? "primary" : ""}`}>{st.replace("_", " ")}</Act>)}
            </div>
          </div>
          {i.kind === "invoice" && inv.balance > 0 && (
            <div className="card">
              <div className="card-head"><span className="h2">Get paid</span></div>
              <div className="stack" style={{ gap: 10 }}>
                <PaymentLinkButton id={i.id} url={i.stripeLinkUrl} />
                {ddMandate && <CollectButton invoiceId={i.id} owner={user.role === "OWNER"} whyNot={ddNo} last4={ddMandate.last4 ?? ""} state={ddState} />}
                <div className="row wrap" style={{ gap: 6 }}>
                  <Act action={queueInvoiceEmail} fields={{ id: i.id, kind: "invoice" }} className="btn sm" disabled={!inv.client?.email}><Send /> Draft invoice email</Act>
                  <Act action={queueInvoiceEmail} fields={{ id: i.id, kind: "reminder" }} className="btn sm" disabled={!inv.client?.email}><Send /> Draft reminder</Act>
                </div>
                <span className="faint" style={{ fontSize: 12 }}>{inv.client?.email ? "Drafts go to Approvals; nothing is sent until you approve." : "Add an email address to the client to email this invoice."}</span>
                {late && (
                  <div style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}>
                    <div className="row between"><b>Late by {late.days} {late.days === 1 ? "day" : "days"}</b><span style={{ color: "var(--red)" }}>{money(late.total, cur)} can be added by law</span></div>
                    <div className="faint" style={{ fontSize: 12.5, marginTop: 4 }}>Statutory interest {money(late.interest, cur)} ({late.periods.map((p) => `${p.days} days at ${p.rate}%`).join(", ")}) plus a fixed {money(late.fixed, cur)} for recovery costs. Business debts only, and not if your agreement with this client sets its own interest rate.{late.missing.length > 0 && ` No base rate is entered for the half year starting ${late.missing.join(" and ")}, so the last known rate was used. Add it in Settings.`}</div>
                    <Act action={queueInvoiceEmail} fields={{ id: i.id, kind: "reminder", late: "1" }} className="btn sm" disabled={!inv.client?.email} style={{ marginTop: 8 }}><Send /> Draft final reminder with these figures</Act>
                  </div>
                )}
              </div>
            </div>
          )}
          {i.kind === "invoice" && (
            <div className="card">
              <div className="card-head"><span className="h2">Payments</span><span className="muted">Balance {money(inv.balance, cur)}</span></div>
              {inv.payments.map((p) => (
                <div key={p.id} style={{ padding: "6px 0" }}>
                  <div className="row between"><span className="muted">{date(p.paidAt)} {p.method}</span><b>{money(p.amount, cur)}</b></div>
                  {other && (
                    <form action={setPaymentHome} className="row" style={{ gap: 6, marginTop: 4, justifyContent: "flex-end", alignItems: "center" }}>
                      <input type="hidden" name="id" value={p.id} />
                      <span className="faint" style={{ fontSize: 12 }}>{p.homeAmount != null ? `${home} that arrived` : `${home} that arrived not recorded${rateOn(rates, cur, home, p.paidAt) ? `, counted as about ${money(p.amount * rateOn(rates, cur, home, p.paidAt)!.rate, home)}` : ""}`}</span>
                      <input className="input" name="homeAmount" type="number" step="0.01" min="0" defaultValue={p.homeAmount != null ? p.homeAmount.toFixed(2) : ""} placeholder={home} style={{ width: 110, padding: "4px 8px" }} aria-label={`${home} that arrived for this payment`} />
                      <button className="btn sm">Save</button>
                    </form>
                  )}
                </div>
              ))}
              <form action={recordPayment} className="stack" style={{ marginTop: 10 }}>
                <input type="hidden" name="invoiceId" value={i.id} />
                <input className="input" name="amount" type="number" step="0.01" placeholder={other ? `Amount of the invoice settled, in ${cur}` : "Amount received"} title={other ? `How much of the invoice this payment settles, in ${cur}` : undefined} defaultValue={inv.balance <= 0 ? "" : (inv.paid === 0 && i.depositPercent ? (inv.total * i.depositPercent) / 100 : inv.balance).toFixed(2)} required />
                {other && <input className="input" name="homeAmount" type="number" step="0.01" min="0" placeholder={`${home} that arrived in the bank, if known`} title={`The ${home} that actually arrived. Leave empty if you do not know yet; it is counted at the day's rate until you fill it in`} />}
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
