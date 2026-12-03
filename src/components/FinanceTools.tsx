"use client";
import { useActionState, useState } from "react";
import { Upload, Check, ListPlus, RefreshCw, Save } from "lucide-react";
import { importPlans, readBankStatement, recordBankPayments, refreshRates, saveManualRate, type BankOpen, type BankRow, type BankState, type ImportState, type RateState } from "@/actions/finance";
import { settles } from "@/lib/fx";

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
            <thead><tr><th style={{ width: 30 }} /><th>Date</th><th className="num">Came in ({read?.home ?? "GBP"})</th><th>What the bank shows</th><th>Invoice</th></tr></thead>
            <tbody>{rows.map((r, n) => (
              <tr key={n} style={r.done ? { opacity: 0.5 } : undefined}>
                <td>{!r.done && <input type="checkbox" name="pick" value={n} defaultChecked={r.sure} aria-label="Record this payment" />}</td>
                <td style={{ whiteSpace: "nowrap" }}>{r.date}</td>
                <td className="num">{r.amount.toFixed(2)}</td>
                <td style={{ fontSize: 12.5 }}>{r.text}</td>
                <td>{r.done ? <span className="pill">already recorded</span> : <BankPick r={r} n={n} open={open} home={read?.home ?? "GBP"} />}</td>
              </tr>
            ))}</tbody>
          </table>
          <div className="row"><button className="btn primary" disabled={saving}><Check /> {saving ? "Recording..." : "Record the ticked payments"}</button>
            <span className="faint" style={{ fontSize: 12.5 }}>Only certain matches are ticked for you. Tick the others yourself once you have checked them. For an invoice in another currency, check the amount it settles before recording.</span></div>
        </form>
      )}
    </div>
  );
}

/** The invoice a bank line is filed against. For an invoice in another currency it also asks how much of it the payment settles. */
function BankPick({ r, n, open, home }: { r: BankRow; n: number; open: BankOpen[]; home: string }) {
  const [id, setId] = useState(r.invoiceId);
  const inv = open.find((o) => o.id === id);
  const other = !!inv && inv.currency !== home;
  const guess = other && inv.rate ? settles(r.amount, inv.balance, inv.rate) : 0;
  return (
    <>
      <input type="hidden" name={`key_${n}`} value={r.key} /><input type="hidden" name={`amount_${n}`} value={r.amount} /><input type="hidden" name={`date_${n}`} value={r.date} />
      <select className="select" name={`inv_${n}`} value={id} onChange={(e) => setId(e.target.value)} style={{ maxWidth: 340 }}><option value="">Not an invoice payment</option>{open.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
      {other && (
        <div className="row" style={{ gap: 6, marginTop: 5, alignItems: "center" }}>
          <span className="faint" style={{ fontSize: 12 }}>settles {inv.currency}</span>
          <input className="input" key={id} name={`settles_${n}`} type="number" step="0.01" min="0.01" max={inv.balance.toFixed(2)} defaultValue={guess ? guess.toFixed(2) : ""} placeholder="amount" style={{ width: 120, padding: "4px 8px" }} aria-label={`How much of the ${inv.currency} invoice this settles`} />
          <span className="faint" style={{ fontSize: 12 }}>of {inv.balance.toFixed(2)} owed{inv.rate ? "" : ". No rate is kept, so type the amount"}</span>
        </div>
      )}
      <div className="faint" style={{ fontSize: 11.5, marginTop: 3, color: id !== r.invoiceId ? undefined : r.sure ? "var(--green)" : r.invoiceId ? "var(--amber)" : undefined }}>{id !== r.invoiceId ? "Chosen by you" : `${r.sure ? "Certain: " : r.invoiceId ? "Check this one: " : ""}${r.why}`}</div>
    </>
  );
}

/** The kept exchange rates, with a button to fetch them now and a way to type one by hand. */
export function RatesForm({ home, currencies, canSet }: { home: string; currencies: string[]; canSet: boolean }) {
  const [got, fetchNow, fetching] = useActionState<RateState, FormData>(refreshRates, undefined);
  const [set, setNow, setting] = useActionState<RateState, FormData>(saveManualRate, undefined);
  // held here so a refused figure does not also lose the currency that was chosen
  const [currency, setCurrency] = useState(currencies[0] ?? ""), [rate, setRate] = useState("");
  return (
    <div className="stack" style={{ gap: 10 }}>
      {(got?.error || set?.error) && <div className="flash">{got?.error || set?.error}</div>}
      {(got?.ok || set?.ok) && <div className="flash ok">{set?.ok || got?.ok}</div>}
      <div className="row wrap" style={{ gap: 10 }}>
        <form action={fetchNow}><button className="btn sm" disabled={fetching}><RefreshCw /> {fetching ? "Fetching..." : "Fetch rates now"}</button></form>
        {canSet && (
          <form action={setNow} className="row" style={{ gap: 6 }}>
            <span className="faint" style={{ fontSize: 12.5 }}>or type one: 1</span>
            <select className="select" name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)} style={{ width: 86 }}>{currencies.map((c) => <option key={c}>{c}</option>)}</select>
            <span className="faint" style={{ fontSize: 12.5 }}>=</span>
            <input className="input" name="rate" type="number" step="0.00001" min="0.00001" placeholder="0.04300" value={rate} onChange={(e) => setRate(e.target.value)} required style={{ width: 110 }} />
            <span className="faint" style={{ fontSize: 12.5 }}>{home}</span>
            <button className="btn sm" disabled={setting}><Save /> Keep</button>
          </form>
        )}
      </div>
    </div>
  );
}
