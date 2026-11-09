import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { loadInvoice } from "@/lib/invoice";
import { date, money } from "@/lib/format";
import { PrintButton } from "@/components/PrintButton";

export const dynamic = "force-dynamic";

export default async function PrintInvoice({ params }: { params: Promise<{ id: string }> }) {
  await requireUser("finance");
  const { id } = await params;
  const inv = await loadInvoice(id);
  if (!inv) notFound();
  const s = await getSettings();
  const { i, client } = inv;
  const cur = i.currency;
  return (
    <div style={{ background: "#e9e9ee", minHeight: "100vh", padding: 24 }}>
      <div className="no-print" style={{ maxWidth: 820, margin: "0 auto 12px", textAlign: "right" }}><PrintButton /></div>
      <div className="print-sheet">
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 40 }}>
          <div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{s.company.name}</div>
            <div style={{ color: "#555", whiteSpace: "pre-line", marginTop: 6 }}>{[s.company.address, s.company.email, s.company.phone].filter(Boolean).join("\n")}</div>
            {s.company.vatNumber && <div style={{ color: "#555" }}>VAT {s.company.vatNumber}</div>}
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: 28, fontWeight: 300, textTransform: "uppercase", letterSpacing: ".08em" }}>{i.kind}</div>
            <div style={{ fontFamily: "monospace", marginTop: 6 }}>{i.number}</div>
            <div style={{ color: "#555", marginTop: 6 }}>Issued {date(i.issueDate)}</div>
            {i.dueDate && <div style={{ color: "#555" }}>{i.kind === "quote" ? "Valid until" : "Due"} {date(i.dueDate)}</div>}
          </div>
        </div>
        <div style={{ marginBottom: 30 }}>
          <div style={{ color: "#888", fontSize: 11, letterSpacing: ".12em", textTransform: "uppercase" }}>Bill to</div>
          <div style={{ fontWeight: 600, marginTop: 4 }}>{client?.name}</div>
          <div style={{ color: "#555", whiteSpace: "pre-line" }}>{[client?.company, client?.address, client?.email].filter(Boolean).join("\n")}</div>
        </div>
        <table className="table">
          <thead><tr><th>Description</th><th className="num">Qty</th><th className="num">Unit price</th><th className="num">Amount</th></tr></thead>
          <tbody>{inv.items.map((x) => <tr key={x.id}><td>{x.description}</td><td className="num">{x.quantity}</td><td className="num">{money(x.unitPrice, cur)}</td><td className="num">{money(x.quantity * x.unitPrice, cur)}</td></tr>)}</tbody>
        </table>
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 20 }}>
          <div style={{ minWidth: 260 }}>
            <Row k="Total" v={money(inv.total, cur)} bold />
            {i.depositPercent ? <Row k={`Deposit due (${i.depositPercent}%)`} v={money((inv.total * i.depositPercent) / 100, cur)} /> : null}
            {inv.paid > 0 && <Row k="Paid" v={money(inv.paid, cur)} />}
            {inv.paid > 0 && <Row k="Balance due" v={money(inv.balance, cur)} bold />}
          </div>
        </div>
        {(i.notes || s.company.bankDetails) && (
          <div style={{ marginTop: 40, color: "#444", whiteSpace: "pre-wrap", fontSize: 13 }}>
            {i.notes}{i.notes && s.company.bankDetails ? "\n\n" : ""}{s.company.bankDetails && `Payment details\n${s.company.bankDetails}`}
          </div>
        )}
      </div>
    </div>
  );
}

function Row({ k, v, bold }: { k: string; v: string; bold?: boolean }) {
  return <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid #eee", fontWeight: bold ? 700 : 400 }}><span>{k}</span><span>{v}</span></div>;
}
