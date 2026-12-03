"use client";
import { useActionState, useState } from "react";
import { Upload, Check, ListPlus } from "lucide-react";
import { importPlans, readBankStatement, recordBankPayments, type BankState, type ImportState } from "@/actions/finance";

const gbp = (n: number, cur: string) => new Intl.NumberFormat("en-GB", { style: "currency", currency: cur }).format(n);

/** Loads many plans at once. The first press only shows what would be made. */
export function ImportPlansForm({ sample }: { sample: string }) {
  const [state, action, pending] = useActionState<ImportState, FormData>(importPlans, undefined);
  const rows = state?.rows ?? [], ready = rows.filter((r) => !r.problem);
  return (
    <form action={action} className="stack">
      {state?.error && <div className="flash">{state.error}</div>}
      {state?.ok && <div className="flash ok">{state.ok}</div>}
      <div className="field"><label>One plan per line: client, contact, email, description, amount, currency, monthly or yearly, first day of the next period, days to bill ahead</label>
        <textarea className="textarea" name="rows" defaultValue={state?.text ?? ""} key={state?.text ?? "t"} placeholder={sample} style={{ minHeight: 190, fontFamily: "ui-monospace, monospace", fontSize: 12.5 }} required /></div>
      <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>Copy the rows straight from a spreadsheet, or type them with commas. A client that is not here yet is created. For month end billing give the last day of the month, such as 31/12/2026, and it stays at month end. The last column can be left out.</p>
      {rows.length > 0 && (
        <table className="table">
          <thead><tr><th>Client</th><th>Plan</th><th className="num">Price</th><th>Next period starts</th><th>Result</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.line} style={r.problem ? { opacity: 0.75 } : undefined}>
              <td><b>{r.client}</b>{r.newClient && !r.problem && <span className="pill cyan" style={{ marginLeft: 6 }}>new client</span>}<div className="faint" style={{ fontSize: 12 }}>{[r.contact, r.email].filter(Boolean).join(" · ")}</div></td>
              <td>{r.description}</td>
              <td className="num">{r.amount > 0 ? gbp(r.amount, ["GBP", "ZAR", "USD", "EUR"].includes(r.currency) ? r.currency : "GBP") : ""} <span className="faint">/{r.interval === "yearly" ? "year" : "month"}</span></td>
              <td>{r.next}{r.leadDays > 0 && <span className="faint"> · billed {r.leadDays} days ahead</span>}</td>
              <td>{r.problem ? <span style={{ color: "var(--amber)" }}>Left out: {r.problem}</span> : <span style={{ color: "var(--green)" }}>Ready{r.soon ? ". Its invoice is raised at the next morning run" : ""}</span>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <div className="row">
        <button className="btn" name="confirm" value="0" disabled={pending}><ListPlus /> {pending ? "Checking..." : "Check the rows"}</button>
        {ready.length > 0 && <button className="btn primary" name="confirm" value="1" disabled={pending}><Check /> Load {ready.length} {ready.length === 1 ? "plan" : "plans"}</button>}
      </div>
    </form>
  );
}

/** Two steps: read the statement, then record the payments that are ticked. */
export function BankForm() {
  const [read, readAction, reading] = useActionState<BankState, FormData>(readBankStatement, undefined);
  const [saved, saveAction, saving] = useActionState<BankState, FormData>(recordBankPayments, undefined);
  const [hide, setHide] = useState(false);
  const rows = read?.rows ?? [], open = read?.open ?? [];
  return (
    <div className="stack">
      <form action={(fd) => { setHide(false); readAction(fd); }} className="row wrap">
        <input type="file" name="file" accept=".csv,text/csv" required />
        <button className="btn primary" disabled={reading}><Upload /> {reading ? "Reading..." : "Read the statement"}</button>
      </form>
      {read?.error && <div className="flash">{read.error}</div>}
      {saved?.ok && <div className="flash ok">{saved.ok}</div>}
      {saved?.error && <div className="flash">{saved.error}</div>}
      {rows.length > 0 && !hide && (
        <form action={(fd) => { setHide(true); saveAction(fd); }} className="stack">
          <table className="table">
            <thead><tr><th style={{ width: 30 }} /><th>Date</th><th className="num">Came in</th><th>What the bank shows</th><th>Invoice</th></tr></thead>
            <tbody>{rows.map((r, n) => (
              <tr key={n} style={r.done ? { opacity: 0.5 } : undefined}>
                <td>{!r.done && <input type="checkbox" name="pick" value={n} defaultChecked={r.sure} aria-label="Record this payment" />}</td>
                <td style={{ whiteSpace: "nowrap" }}>{r.date}</td>
                <td className="num">{r.amount.toFixed(2)}</td>
                <td style={{ fontSize: 12.5 }}>{r.text}</td>
                <td>{r.done ? <span className="pill">already recorded</span> : (
                  <>
                    <input type="hidden" name={`key_${n}`} value={r.key} /><input type="hidden" name={`amount_${n}`} value={r.amount} /><input type="hidden" name={`date_${n}`} value={r.date} />
                    <select className="select" name={`inv_${n}`} defaultValue={r.invoiceId} style={{ maxWidth: 320 }}><option value="">Not an invoice payment</option>{open.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
                    <div className="faint" style={{ fontSize: 11.5, marginTop: 3, color: r.sure ? "var(--green)" : r.invoiceId ? "var(--amber)" : undefined }}>{r.sure ? "Certain: " : r.invoiceId ? "Check this one: " : ""}{r.why}</div>
                  </>)}</td>
              </tr>
            ))}</tbody>
          </table>
          <div className="row"><button className="btn primary" disabled={saving}><Check /> {saving ? "Recording..." : "Record the ticked payments"}</button>
            <span className="faint" style={{ fontSize: 12.5 }}>Only certain matches are ticked for you. Tick the others yourself once you have checked them.</span></div>
        </form>
      )}
    </div>
  );
}
