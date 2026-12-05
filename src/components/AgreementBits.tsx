"use client";
import { useActionState, useState } from "react";
import { FileSignature, Plus, Send, Undo2, Trash2, Upload, Copy, Check } from "lucide-react";
import { addAgreement, agreementAction, type AgreementState } from "@/actions/agreements";

export type AgreementRow = {
  id: string; title: string; status: string; signerEmail: string | null; linkUrl: string | null; lastError: string | null;
  offeredAt: string | null; signedAt: string | null; signedBy: string | null; method: string | null; copySent: boolean; filed: boolean; hasSigned: boolean;
};

const day = (v: string | null) => (v ? new Date(v).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const LABEL: Record<string, string> = { draft: "Draft", offered: "Waiting for signature", signed: "Signed", withdrawn: "Withdrawn" };
const TONE: Record<string, string> = { draft: "", offered: "amber", signed: "green", withdrawn: "" };

export function AgreementsCard({ clientId, rows, connected }: { clientId: string; rows: AgreementRow[]; connected: boolean }) {
  const [added, add, adding] = useActionState<AgreementState, FormData>(addAgreement, undefined);
  const [done, act, acting] = useActionState<AgreementState, FormData>(agreementAction, undefined);
  const [open, setOpen] = useState(false), [upload, setUpload] = useState<string | null>(null), [copied, setCopied] = useState<string | null>(null);
  // only the answer to the last thing pressed is shown, and nothing while it is still working
  const [last, setLast] = useState<"add" | "act">("add");
  const msg = adding || acting ? undefined : last === "add" ? added : done;
  const go = (fd: FormData) => { setLast("act"); act(fd); };
  return (
    <div className="card">
      <div className="card-head"><span className="card-title"><FileSignature /> Agreements</span><button type="button" className="btn sm" onClick={() => setOpen(!open)}><Plus /> Agreement</button></div>
      <p className="faint" style={{ marginTop: 0, fontSize: 12.5 }}>{connected ? "The client signs in the client app, or through a one time link. When they sign, a signed copy is emailed to them, filed in their Documents and kept here." : "The client app is not connected yet, so clients cannot sign online. You can still keep agreements here and record a signed copy when it comes back."}</p>
      {msg?.error && <div className="flash">{msg.error}</div>}
      {msg?.ok && <div className="flash ok">{msg.ok}</div>}
      {rows.length === 0 && !open && <div className="empty">No agreements yet.</div>}
      {rows.map((a) => (
        <div key={a.id} style={{ padding: "10px 0", borderTop: "1px solid var(--line)" }}>
          <div className="row between" style={{ gap: 8 }}>
            <div style={{ minWidth: 0 }}>
              <a href={`/api/agreement/${a.id}`} target="_blank" rel="noreferrer"><b>{a.title}</b></a> <span className={`pill ${TONE[a.status] ?? ""}`}>{LABEL[a.status] ?? a.status}</span>
              <div className="faint" style={{ fontSize: 12 }}>
                {a.status === "draft" && "Not offered yet"}
                {a.status === "offered" && `Offered ${day(a.offeredAt)}${a.signerEmail ? `, to be signed by ${a.signerEmail}` : ""}`}
                {a.status === "signed" && `Signed by ${a.signedBy ?? "the client"} on ${day(a.signedAt)}${a.method === "uploaded" ? ", signed copy uploaded by staff" : ""}${a.method !== "uploaded" ? (a.copySent ? " · copy emailed" : " · copy not emailed yet") : ""}${connected ? (a.filed ? " · filed in the client app" : " · not filed in the client app yet") : ""}`}
                {a.status === "withdrawn" && "No longer offered"}
              </div>
            </div>
            <div className="row" style={{ gap: 4, flexShrink: 0 }}>
              {a.hasSigned && <a className="btn sm primary" href={`/api/agreement/${a.id}?copy=signed`} target="_blank" rel="noreferrer">Signed copy</a>}
              {a.status === "draft" && <form action={go}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="do" value="offer" /><button className="btn sm primary" disabled={acting} title={connected ? "Make it available to sign in the client app" : "Needs the client app to be connected"}><Send /> Offer for signing</button></form>}
              {a.status === "offered" && <form action={go}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="do" value="withdraw" /><button className="btn sm" disabled={acting}><Undo2 /> Withdraw</button></form>}
              {a.status !== "signed" && <button type="button" className="btn sm" onClick={() => setUpload(upload === a.id ? null : a.id)} title="The client signed on paper or sent a signed file back"><Upload /> Record a signed copy</button>}
              {a.status !== "offered" && <form action={go}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="do" value="delete" /><button className="icon-btn" disabled={acting} title="Delete this agreement"><Trash2 /></button></form>}
            </div>
          </div>
          {a.status === "offered" && a.linkUrl && (
            <div className="row" style={{ gap: 6, marginTop: 6 }}>
              <input className="input" readOnly value={a.linkUrl} style={{ fontSize: 12, fontFamily: "ui-monospace, monospace" }} aria-label="One time signing link" onFocus={(e) => e.currentTarget.select()} />
              <button type="button" className="btn sm" onClick={() => { navigator.clipboard?.writeText(a.linkUrl!).then(() => { setCopied(a.id); setTimeout(() => setCopied(null), 2000); }).catch(() => {}); }}>{copied === a.id ? <Check /> : <Copy />} {copied === a.id ? "Copied" : "Copy link"}</button>
            </div>
          )}
          {a.lastError && <div className="faint" style={{ fontSize: 12, marginTop: 4, color: "var(--amber)" }}>{a.lastError} Pearl OS tries again every few minutes.</div>}
          {upload === a.id && (
            <form action={(fd) => { setUpload(null); go(fd); }} className="row wrap" style={{ marginTop: 8, gap: 8 }}>
              <input type="hidden" name="id" value={a.id} /><input type="hidden" name="do" value="uploaded" />
              <input type="file" name="file" accept=".pdf,application/pdf" required />
              <input className="input" name="signedBy" placeholder="Full name of the person who signed" required style={{ flex: "1 1 220px" }} />
              <button className="btn sm primary" disabled={acting}><Upload /> Save as signed</button>
            </form>
          )}
        </div>
      ))}
      {open && (
        <form action={(fd) => { setLast("add"); add(fd); setOpen(false); }} className="stack" style={{ marginTop: 10, gap: 8, borderTop: "1px solid var(--line)", paddingTop: 12 }}>
          <input type="hidden" name="clientId" value={clientId} />
          <input className="input" name="title" placeholder="Title, such as Website care plan agreement" required />
          <input className="input" name="summary" placeholder="One line the client sees, such as: Monthly care plan from 1 January 2027 (optional)" />
          <input className="input" name="signerEmail" type="email" placeholder="Only this person may sign (optional email address)" />
          <div className="row wrap"><input type="file" name="file" accept=".pdf,application/pdf" required /><button className="btn sm primary" disabled={adding}><Plus /> {adding ? "Adding..." : "Add as a draft"}</button></div>
          <span className="faint" style={{ fontSize: 12 }}>The PDF is the exact document the client will sign. Nothing is sent when you add it.</span>
        </form>
      )}
    </div>
  );
}
