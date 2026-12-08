"use client";
import { useActionState } from "react";
import Link from "next/link";
import { Landmark, RefreshCw, Check, X, Ban } from "lucide-react";
import { ddAsk, ddCheckNow, ddDecide, ddEnd, ddInvite, type DdState } from "@/actions/directdebit";

const Said = ({ s }: { s: DdState }) => (s?.ok ? <div className="flash ok">{s.ok}</div> : s?.error ? <div className="flash">{s.error}</div> : null);
const gbp = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);

export type Mandate = { status: string; last4: string; note: string; url: string; expires: string } | null;
/** On a client's page: where their Direct Debit stands, and the one thing that can be done next. */
export function DirectDebitCard({ clientId, mandate, stripe, owner, hasEmail }: { clientId: string; mandate: Mandate; stripe: boolean; owner: boolean; hasEmail: boolean }) {
  const [invited, invite, inviting] = useActionState<DdState, FormData>(ddInvite, undefined);
  const [checked, check, checking] = useActionState<DdState, FormData>(ddCheckNow, undefined);
  const [ended, end, ending] = useActionState<DdState, FormData>(ddEnd, undefined);
  const st = mandate?.status ?? "none";
  return (
    <div className="card">
      <div className="card-head"><span className="h2"><Landmark size={16} style={{ verticalAlign: "-2px" }} /> Direct Debit</span>
        <span className={`pill ${st === "active" ? "green" : st === "invited" ? "amber" : ""}`}>{st === "active" ? "active" : st === "invited" ? "link made, not finished" : st === "none" ? "not set up" : st === "ended" ? "ended" : "not active"}</span></div>
      <Said s={invited} /><Said s={checked} /><Said s={ended} />
      {!stripe && <p className="faint" style={{ margin: 0 }}>Connect Stripe in Settings, Connections to collect by Direct Debit.</p>}
      {stripe && st === "active" && <p style={{ margin: "0 0 10px" }}>Collected from the account ending <b>{mandate!.last4 || "(not shown)"}</b>. Each care plan invoice is put forward for collection once it has been sent, and waits in Approvals for the owner.</p>}
      {stripe && st === "invited" && <p style={{ margin: "0 0 10px" }}>The client has a link{mandate!.expires ? `, good until ${mandate!.expires}` : ""}, and has not finished yet. The email with the link is in <Link href="/queue" style={{ textDecoration: "underline" }}>Approvals</Link> until it is sent.</p>}
      {stripe && mandate?.note && st !== "active" && st !== "invited" && <p className="muted" style={{ margin: "0 0 10px" }}>{mandate.note}.</p>}
      {stripe && (
        <div className="row wrap" style={{ gap: 8 }}>
          {st !== "active" && <form action={invite}><input type="hidden" name="clientId" value={clientId} /><button className="btn sm primary" disabled={inviting || !hasEmail} title={hasEmail ? undefined : "The client needs an email address first"}><Landmark /> {inviting ? "Making the link" : st === "invited" ? "Make a new link" : "Set up Direct Debit"}</button></form>}
          {(st === "invited" || st === "active") && <form action={check}><input type="hidden" name="clientId" value={clientId} /><button className="btn sm" disabled={checking}><RefreshCw /> {checking ? "Asking Stripe" : "Check with Stripe now"}</button></form>}
          {owner && st === "active" && (
            <form action={end} className="row wrap" style={{ gap: 8 }}>
              <input type="hidden" name="clientId" value={clientId} />
              <label className="check" style={{ fontSize: 12.5 }}><input type="checkbox" name="confirm" /> I am sure</label>
              <button className="btn sm" disabled={ending}><Ban /> End Direct Debit</button>
            </form>
          )}
        </div>
      )}
      {stripe && st !== "active" && <p className="faint" style={{ fontSize: 12.5, margin: "10px 0 0" }}>The client gives their bank details to Stripe on a page Stripe runs. Pearl OS never sees them. Setting it up collects nothing.</p>}
    </div>
  );
}

/** On an invoice: collect what is owed by Direct Debit, when the client has one. */
export function CollectButton({ invoiceId, owner, whyNot, last4, state }: { invoiceId: string; owner: boolean; whyNot: string | null; last4: string; state: string }) {
  const [said, ask, busy] = useActionState<DdState, FormData>(ddAsk, undefined);
  return (
    <div className="stack" style={{ gap: 6 }}>
      <Said s={said} />
      {state && <span className="faint" style={{ fontSize: 12.5 }}>{state}</span>}
      {!whyNot && !said?.ok && (
        <form action={ask} className="row wrap" style={{ gap: 8 }}>
          <input type="hidden" name="invoiceId" value={invoiceId} />{owner && <input type="hidden" name="now" value="on" />}
          <button className="btn sm" disabled={busy}><Landmark /> {busy ? "Asking" : owner ? `Collect by Direct Debit${last4 ? ` (account ending ${last4})` : ""}` : "Ask for collection by Direct Debit"}</button>
        </form>
      )}
    </div>
  );
}

export type Waiting = { id: string; invoiceId: string; number: string; client: string; amount: number; status: string; last4: string; askedBy: string; note: string };
/** On Approvals: collections waiting for the owner, and those already with the bank. */
export function CollectionsCard({ rows, owner }: { rows: Waiting[]; owner: boolean }) {
  const [said, act, busy] = useActionState<DdState, FormData>(ddDecide, undefined);
  if (!rows.length && !said) return null;
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-head"><span className="card-title"><Landmark /> Direct Debit collections</span><span className="muted">No money is asked for until the owner approves</span></div>
      <Said s={said} />
      {rows.length === 0 && <div className="empty">Nothing waiting.</div>}
      {rows.map((r) => (
        <div key={r.id} className="row between" style={{ padding: "10px 0", borderTop: "1px solid var(--line)", gap: 10, alignItems: "flex-start" }}>
          <div style={{ minWidth: 0 }}>
            <b>Collect {gbp(r.amount)} from {r.client}</b> for <Link href={`/finance/invoices/${r.invoiceId}`} style={{ textDecoration: "underline" }}>{r.number}</Link>
            <div className="faint" style={{ fontSize: 12 }}>{r.status === "processing" ? "With the bank. The payment is recorded here when it arrives, usually within three working days." : `Put forward by ${r.askedBy}${r.last4 ? `, from the account ending ${r.last4}` : ""}. Stripe emails the client before the money is taken.`}{r.note ? ` ${r.note}` : ""}</div>
          </div>
          {owner && r.status === "waiting" && (
            <form className="row" style={{ gap: 6, flexShrink: 0 }}>
              <input type="hidden" name="id" value={r.id} />
              <button className="btn sm primary" formAction={(fd) => { fd.set("do", "approve"); act(fd); }} disabled={busy}><Check /> Approve</button>
              <button className="btn sm" formAction={(fd) => { fd.set("do", "skip"); act(fd); }} disabled={busy}><X /> Skip</button>
            </form>
          )}
          {r.status === "processing" && <span className="pill amber" style={{ flexShrink: 0 }}>with the bank</span>}
        </div>
      ))}
    </div>
  );
}
