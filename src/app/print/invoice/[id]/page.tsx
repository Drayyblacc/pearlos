import type { Metadata } from "next";
import { notFound } from "next/navigation";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import { requireUser } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { loadInvoice } from "@/lib/invoice";
import { money } from "@/lib/format";
import { legalLine, longDate, sortCode } from "@/lib/invoicefmt";
import { validPrintKey } from "@/lib/pdf";
import { PrintButton } from "@/components/PrintButton";
import "./invoice.css";

export const dynamic = "force-dynamic";

// the name a browser offers when the page is saved as a PDF
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const inv = await loadInvoice((await params).id);
  if (!inv) return { title: "Invoice" };
  return { title: `${inv.i.kind === "quote" ? "Quote" : "Invoice"} ${inv.i.number} - ${inv.client?.company || inv.client?.name || ""}`.trim() };
}

/**
 * The printed invoice. This is the house standard: the layout, sizes and colours are fixed, and only the
 * words and figures change from one invoice to the next. It fills one A4 page with the legal line at the foot.
 */
export default async function PrintInvoice({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ key?: string }> }) {
  const { id } = await params;
  // the server's own PDF maker comes with a short lived pass for this one invoice; everyone else signs in
  if (!validPrintKey(id, (await searchParams).key)) await requireUser("finance");
  const inv = await loadInvoice(id);
  if (!inv) notFound();
  const s = await getSettings();
  const { i, client } = inv;
  const co = s.company, cur = i.currency, quote = i.kind === "quote";
  const org = client?.company || client?.name || "";
  const person = client?.company ? client.name : "";
  const deposit = i.depositPercent && !quote ? (inv.total * i.depositPercent) / 100 : 0;
  // what is being asked for now: the balance once something is paid, the deposit when one is set, otherwise the whole
  const due = inv.paid > 0 ? inv.balance : deposit || inv.total;
  const dueLabel = quote ? "Total" : inv.paid > 0 ? "Balance due" : deposit ? `Deposit due (${i.depositPercent}%)` : "Total due";
  const hasPeriod = inv.items.some((x) => x.period);
  const bank = co.bank, hasBank = !!(bank.account || bank.sortCode);
  const acc = co.accounts;

  return (
    <div className="inv-screen">
      <div className="no-print inv-bar"><PrintButton /></div>
      <div className="inv-page">
        <header className="inv-top">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {co.logo ? <img className="inv-logo" src={co.logo} alt={co.name} /> : <div className="inv-name">{co.name}</div>}
          <div className="inv-title"><h1>{quote ? "Quote" : "Invoice"}</h1><div className="inv-no">{i.number}</div></div>
        </header>
        <div className="inv-rule" />

        <section className="inv-who">
          <div>
            <div className="inv-label">{quote ? "Quote for" : "Invoice to"}</div>
            <div className="inv-org">{org}</div>
            {[person, ...(client?.address ?? "").split(/\r?\n/), client?.email ?? ""].map((x) => x.trim()).filter(Boolean).map((line, k) => <div key={k}>{line}</div>)}
            {i.subject && <div className="inv-subject">{i.subject}</div>}
          </div>
          <dl className="inv-meta">
            <dt>{quote ? "Quote date" : "Invoice date"}</dt><dd>{longDate(i.issueDate)}</dd>
            {i.dueDate && <><dt>{quote ? "Valid until" : "Due date"}</dt><dd>{longDate(i.dueDate)}</dd></>}
            {!quote && <><dt>Payment reference</dt><dd>{i.number}</dd></>}
            <dt>Currency</dt><dd>{cur}</dd>
          </dl>
        </section>

        <table className="inv-lines">
          <thead><tr><th>Description</th>{hasPeriod && <th>Period</th>}<th className="r">Qty</th><th className="r">Amount</th></tr></thead>
          <tbody>
            {inv.items.map((x) => (
              <tr key={x.id}>
                <td><b>{x.description}</b>{x.detail && <div className="inv-detail">{x.detail}</div>}</td>
                {hasPeriod && <td className="nowrap">{x.period}</td>}
                <td className="r">{x.quantity}</td>
                <td className="r">{money(x.quantity * x.unitPrice, cur)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="inv-sums">
          <div><span>Subtotal</span><b>{money(inv.total, cur)}</b></div>
          <div><span>VAT</span><b>{co.vatNumber ? "Included where shown" : "Not applicable"}</b></div>
          {(deposit > 0 || inv.paid > 0) && <div><span>Invoice total</span><b>{money(inv.total, cur)}</b></div>}
          {inv.paid > 0 && <div><span>Paid</span><b>{money(inv.paid, cur)}</b></div>}
          <div className="inv-total"><span>{dueLabel}</span><b>{money(due, cur)}</b></div>
        </div>

        {!quote && (
          <section className="inv-panels">
            <div className="inv-panel">
              <h2>How to pay</h2>
              {hasBank ? (
                <>
                  <p>Bank transfer to <b>{bank.payee || co.name}</b></p>
                  {bank.name && <p>Bank: <b>{bank.name}</b></p>}
                  {bank.sortCode && <p>Sort code: <b>{sortCode(bank.sortCode)}</b></p>}
                  {bank.account && <p>Account number: <b>{bank.account}</b></p>}
                  <p>Reference: <b>{i.number}</b> or your company name</p>
                </>
              ) : co.bankDetails ? <>{co.bankDetails.split(/\r?\n/).filter(Boolean).map((l, k) => <p key={k}>{l}</p>)}<p>Reference: <b>{i.number}</b></p></>
                : <p>Please reply to this invoice for payment details.</p>}
              {i.stripeLinkUrl && <p>Or pay by card: {i.stripeLinkUrl.replace(/^https?:\/\//, "")}</p>}
            </div>
            <div className="inv-panel">
              <h2>Questions about this invoice</h2>
              <p>{[acc.name, co.name].filter(Boolean).join(", ")}</p>
              {(acc.email || co.email) && <p>{acc.email || co.email}</p>}
              {(acc.phone || co.phone) && <p>{acc.phone || co.phone}</p>}
              {acc.clientArea && <p>Client area: {acc.clientArea.replace(/^https?:\/\//, "")}</p>}
            </div>
          </section>
        )}

        {i.notes && <p className="inv-notes">{i.notes}</p>}
        {i.terms && <p className="inv-terms">{i.terms}</p>}

        <footer className="inv-foot"><span>{legalLine(co)}</span>{co.website && <span>{co.website.replace(/^https?:\/\//, "")}</span>}</footer>
      </div>
    </div>
  );
}
