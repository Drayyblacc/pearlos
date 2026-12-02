"use client";
import { useState } from "react";
import { Plus, X } from "lucide-react";
import { saveInvoice } from "@/actions/finance";

type Opt = { id: string; name: string };
type Item = { description: string; detail: string; period: string; quantity: number; unitPrice: number };

export function InvoiceEditor(props: {
  clients: Opt[]; projects: Opt[]; currency: string;
  initial?: { id: string; kind: string; clientId: string | null; projectId: string | null; currency: string; issueDate: string; dueDate: string; depositPercent: number | null; subject: string | null; notes: string | null; terms: string | null; items: Item[] };
  clientId?: string; kind?: string; defaultTerms?: string;
}) {
  const init = props.initial;
  const [items, setItems] = useState<Item[]>(init?.items.length ? init.items : [{ description: "", detail: "", period: "", quantity: 1, unitPrice: 0 }]);
  const [currency, setCurrency] = useState(init?.currency ?? props.currency);
  const [deposit, setDeposit] = useState<number | "">(init?.depositPercent ?? "");
  const total = items.reduce((a, x) => a + (Number(x.quantity) || 0) * (Number(x.unitPrice) || 0), 0);
  const fmt = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(n);
  const set = (i: number, k: keyof Item, v: string) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, [k]: k === "description" || k === "detail" || k === "period" ? v : Number(v) } : x)));
  const today = new Date().toISOString().slice(0, 10);
  const due = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);

  return (
    <form action={saveInvoice} className="stack">
      {init && <input type="hidden" name="id" value={init.id} />}
      <div className="form-grid">
        <div className="field"><label>Type</label>
          <select className="select" name="kind" defaultValue={init?.kind ?? props.kind ?? "invoice"}><option value="invoice">Invoice</option><option value="quote">Quote</option></select></div>
        <div className="field"><label>Client</label>
          <select className="select" name="clientId" defaultValue={init?.clientId ?? props.clientId ?? ""} required>
            <option value="">Choose client</option>{props.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        <div className="field"><label>Project (optional)</label>
          <select className="select" name="projectId" defaultValue={init?.projectId ?? ""}>
            <option value="">None</option>{props.projects.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        <div className="field"><label>Currency</label>
          <select className="select" name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {["GBP", "USD", "EUR", "ZAR", "ZWG"].map((c) => <option key={c}>{c}</option>)}</select></div>
        <div className="field"><label>Issue date</label><input className="input" type="date" name="issueDate" defaultValue={init?.issueDate ?? today} /></div>
        <div className="field"><label>Due date</label><input className="input" type="date" name="dueDate" defaultValue={init?.dueDate ?? due} /></div>
        <div className="field full"><label>What it is for, printed under the client&apos;s address (optional)</label><input className="input" name="subject" defaultValue={init?.subject ?? ""} placeholder="example.co.uk, monthly website maintenance" maxLength={160} /></div>
        <div className="field"><label>Deposit % (optional)</label><input className="input" type="number" name="depositPercent" min={0} max={100} value={deposit} onChange={(e) => setDeposit(e.target.value === "" ? "" : Number(e.target.value))} /></div>
      </div>

      <table className="table">
        <thead><tr><th>Description</th><th style={{ width: 190 }}>Period (optional)</th><th style={{ width: 90 }}>Qty</th><th style={{ width: 140 }}>Unit price</th><th className="num" style={{ width: 130 }}>Amount</th><th style={{ width: 40 }} /></tr></thead>
        <tbody>
          {items.map((x, i) => (
            <tr key={i}>
              <td><input className="input" name="item_desc" value={x.description} onChange={(e) => set(i, "description", e.target.value)} placeholder="Service or item, printed in bold" />
                <input className="input" name="item_detail" value={x.detail} onChange={(e) => set(i, "detail", e.target.value)} placeholder="Smaller line underneath (optional)" style={{ marginTop: 6, fontSize: 13 }} /></td>
              <td style={{ verticalAlign: "top" }}><input className="input" name="item_period" value={x.period} onChange={(e) => set(i, "period", e.target.value)} placeholder="2 Dec 2026 to 1 Jan 2027" /></td>
              <td style={{ verticalAlign: "top" }}><input className="input" name="item_qty" type="number" step="0.01" value={x.quantity} onChange={(e) => set(i, "quantity", e.target.value)} /></td>
              <td style={{ verticalAlign: "top" }}><input className="input" name="item_price" type="number" step="0.01" value={x.unitPrice} onChange={(e) => set(i, "unitPrice", e.target.value)} /></td>
              <td className="num">{fmt((x.quantity || 0) * (x.unitPrice || 0))}</td>
              <td><button type="button" className="icon-btn" onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))}><X /></button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row between">
        <button type="button" className="btn sm" onClick={() => setItems((xs) => [...xs, { description: "", detail: "", period: "", quantity: 1, unitPrice: 0 }])}><Plus /> Line</button>
        <div style={{ textAlign: "right" }}>
          <div className="big">{fmt(total)}</div>
          {deposit !== "" && Number(deposit) > 0 && <div className="muted">Deposit {deposit}%: {fmt((total * Number(deposit)) / 100)}</div>}
        </div>
      </div>
      <div className="field"><label>Notes, printed small under the payment details</label><textarea className="textarea" name="notes" defaultValue={init?.notes ?? ""} /></div>
      <div className="field"><label>Statement printed in bold under the notes (leave empty for none)</label><textarea className="textarea" name="terms" defaultValue={init ? init.terms ?? "" : props.defaultTerms ?? ""} style={{ minHeight: 70 }} /></div>
      <div><button className="btn primary">{init ? "Save" : "Create"}</button></div>
    </form>
  );
}
