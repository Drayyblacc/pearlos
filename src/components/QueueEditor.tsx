"use client";
import { useActionState } from "react";
import { Send, Save, Sparkles, CheckCheck, Hourglass } from "lucide-react";
import { approveAndSend, saveDraft, regenerate, queryAct, type QState } from "@/actions/queue";

type Item = { id: string; source: string; draftTo: string | null; draftCc: string | null; draftSubject: string | null; draftBody: string | null; status: string; mailAccountId: string | null };
type Box = { id: string; email: string; signature: string | null };

export function QueueEditor({ item, boxes, defaultBoxId }: { item: Item; boxes: Box[]; defaultBoxId: string }) {
  const [sent, send, sending] = useActionState<QState, FormData>(approveAndSend, undefined);
  const [saved, save, saving] = useActionState<QState, FormData>(saveDraft, undefined);
  const [redone, redo, redoing] = useActionState<QState, FormData>(regenerate, undefined);
  const [moved, move, moving] = useActionState<QState, FormData>(queryAct, undefined);
  const busy = sending || saving || redoing;
  const msg = sent ?? redone ?? saved;
  const done = item.status === "sent";
  // a query or message from the client app is answered there, so it has no mailbox, address or subject
  const inApp = item.source === "app_query" || item.source === "app_chat";
  return (
    <div className="stack">
      {msg?.ok && <div className="flash ok">{msg.ok}</div>}
      {msg?.error && <div className="flash">{msg.error}</div>}
      <form className="stack" style={{ gap: 10 }} key={`${item.draftBody?.length}-${redone?.ok ?? ""}`}>
        <input type="hidden" name="id" value={item.id} />
        {!inApp && (
        <div className="form-grid">
          <div className="field"><label>Send from</label>
            <select className="select" name="accountId" defaultValue={defaultBoxId} disabled={done}>
              {boxes.length === 0 && <option value="">No mailbox: add one in Inbox</option>}
              {boxes.map((b) => <option key={b.id} value={b.id}>{b.email}{b.signature ? " (with signature)" : ""}</option>)}
            </select></div>
          <div className="field"><label>To</label><input className="input" name="to" defaultValue={item.draftTo ?? ""} disabled={done} /></div>
          <div className="field"><label>Cc</label><input className="input" name="cc" defaultValue={item.draftCc ?? ""} disabled={done} /></div>
          <div className="field"><label>Subject</label><input className="input" name="subject" defaultValue={item.draftSubject ?? ""} disabled={done} /></div>
        </div>
        )}
        {inApp && <div className="faint" style={{ fontSize: 12.5 }}>{item.source === "app_query" ? "Your reply is posted on this query in the client app under your name, and the client is told there." : "Your reply is posted in this client's conversation in the client app under your name."} Nothing is emailed from Pearl OS.</div>}
        <div className="field"><label>{inApp ? "Reply" : "Reply (your signature is added when it is sent)"}</label>
          <textarea className="textarea" name="body" defaultValue={item.draftBody ?? ""} style={{ minHeight: 260, fontFamily: "inherit", lineHeight: 1.55 }} disabled={done} /></div>
        {!done && (
          <div className="row wrap">
            <button formAction={send} className="btn primary" disabled={busy}><Send /> {sending ? (inApp ? "Posting..." : "Sending...") : inApp ? "Approve and post in the client app" : "Approve and send"}</button>
            <button formAction={save} className="btn" disabled={busy}><Save /> {saving ? "Saving..." : "Save draft"}</button>
          </div>
        )}
      </form>
      {!done && (
        <form action={redo} className="row wrap">
          <input type="hidden" name="id" value={item.id} />
          <input className="input" name="instruction" placeholder="Redraft with an instruction, e.g. shorter, offer a call on Thursday" style={{ flex: "1 1 280px" }} />
          <button className="btn" disabled={busy}><Sparkles /> {redoing ? "Redrafting..." : "Redraft"}</button>
        </form>
      )}
      {item.source === "app_query" && (
        <form className="row wrap" style={{ gap: 8, alignItems: "center" }}>
          <input type="hidden" name="id" value={item.id} />
          <span className="faint" style={{ fontSize: 12.5 }}>In the client app:</span>
          <button className="btn sm" disabled={moving} formAction={(fd) => { fd.set("move", "resolve"); return move(fd); }}><CheckCheck /> Mark resolved</button>
          <button className="btn sm" disabled={moving} formAction={(fd) => { fd.set("move", "waiting_on_client"); return move(fd); }}><Hourglass /> Waiting on the client</button>
          {moved?.ok && <span style={{ color: "var(--green)", fontSize: 12.5 }}>{moved.ok}</span>}
          {moved?.error && <span style={{ color: "var(--amber)", fontSize: 12.5 }}>{moved.error}</span>}
        </form>
      )}
    </div>
  );
}
