"use client";
import { useActionState } from "react";
import { DownloadCloud, Check, RefreshCw } from "lucide-react";
import { importFromApp, type AppImportState } from "@/actions/clientapp";

const WHAT: Record<string, string> = { linked: "Already joined", link: "Join to", create: "New client", unclear: "Not sure" };
const money = (n: number, c: string) => new Intl.NumberFormat("en-GB", { style: "currency", currency: c }).format(n);

export function AppImportForm() {
  const [state, run, busy] = useActionState<AppImportState, FormData>(importFromApp, undefined);
  const p = state?.preview;
  const todo = p ? p.clients.filter((c) => c.action === "link" || c.action === "create").length + p.plans.filter((x) => x.action === "create").length : 0;
  return (
    <div className="stack" style={{ gap: 14 }}>
      {state?.error && <div className="flash">{state.error}</div>}
      {state?.ok && <div className="flash ok">{state.ok}</div>}
      {state?.problems && state.problems.length > 0 && <div className="flash">{state.problems.length === 1 ? "One was left out" : `${state.problems.length} were left out`}: {state.problems.join(" · ")}</div>}
      <form action={run}><button className="btn primary" disabled={busy}>{p ? <RefreshCw /> : <DownloadCloud />} {busy ? "Working..." : p ? "Read the client app again" : "Read the client app"}</button></form>
      {p && (
        <form action={run} className="stack" style={{ gap: 14 }}>
          <input type="hidden" name="step" value="confirm" />
          <div className="card">
            <div className="card-head"><span className="card-title">Clients</span><span className="muted">{p.clients.length} in the client app</span></div>
            <table className="table">
              <thead><tr><th style={{ width: 34 }}></th><th>In the client app</th><th>Contact</th><th>What happens</th></tr></thead>
              <tbody>{p.clients.map((c) => (
                <tr key={c.appId}>
                  <td>{(c.action === "link" || c.action === "create") && <input type="checkbox" name="client" value={c.appId} defaultChecked={c.pick} aria-label={`Bring in ${c.name}`} />}</td>
                  <td><b>{c.name}</b>{c.status !== "active" && <span className="pill" style={{ marginLeft: 6 }}>{c.status}</span>}</td>
                  <td>{c.contact.name}<div className="faint" style={{ fontSize: 12 }}>{c.contact.email ?? "no email"}{c.logins.length > 0 && `, plus ${c.logins.length} more ${c.logins.length === 1 ? "login" : "logins"}`}</div></td>
                  <td><span className={`pill ${c.action === "link" ? "green" : c.action === "unclear" ? "amber" : ""}`}>{WHAT[c.action]}{c.action === "link" && ` ${c.pearlName}`}</span><div className="faint" style={{ fontSize: 12, marginTop: 3 }}>{c.action === "linked" ? `Joined to ${c.pearlName}` : c.action === "unclear" ? `${c.why}: ${c.pearlName}` : c.why}</div></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div className="card">
            <div className="card-head"><span className="card-title">Care plans</span><span className="muted">{p.plans.length} in the client app</span></div>
            {p.plans.length === 0 ? <div className="empty">No care plans in the client app.</div> : (
              <table className="table">
                <thead><tr><th style={{ width: 34 }}></th><th>Plan</th><th>Client</th><th className="num">Amount</th><th>Next period</th><th>What happens</th></tr></thead>
                <tbody>{p.plans.map((x) => (
                  <tr key={x.appId}>
                    <td>{x.action === "create" && <input type="checkbox" name="plan" value={x.appId} defaultChecked={x.pick} aria-label={`Bring in ${x.name}`} />}</td>
                    <td><b>{x.name}</b></td><td>{x.client}</td>
                    <td className="num">{money(x.amount, x.currency)}{x.interval ? ` ${x.interval}` : ""}</td>
                    <td>{x.nextDate}</td>
                    <td><span className={`pill ${x.action === "create" ? "green" : ""}`}>{x.action === "create" ? "Bring in" : x.action === "have" ? "Already here" : "Left out"}</span><div className="faint" style={{ fontSize: 12, marginTop: 3 }}>{x.why}</div></td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </div>
          {todo > 0 ? <div className="row"><button className="btn primary" disabled={busy}><Check /> {busy ? "Bringing in..." : "Bring in what is ticked"}</button><span className="faint" style={{ fontSize: 12.5 }}>Nothing is emailed to anyone. Care plans come in switched off, so nothing is invoiced until you switch each one on. A plan only comes in if its client is ticked or already joined.</span></div>
            : <div className="faint">Everything in the client app is already in Pearl OS.</div>}
        </form>
      )}
    </div>
  );
}
