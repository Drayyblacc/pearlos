"use client";
import { useActionState } from "react";
import { Send, Save, Sparkles } from "lucide-react";
import { approveAndSend, saveDraft, regenerate, type QState } from "@/actions/queue";

type Item = { id: string; draftTo: string | null; draftCc: string | null; draftSubject: string | null; draftBody: string | null; status: string; mailAccountId: string | null };
type Box = { id: string; email: string; signature: string | null };

export function QueueEditor({ item, boxes, defaultBoxId }: { item: Item; boxes: Box[]; defaultBoxId: string }) {
  const [sent, send, sending] = useActionState<QState, FormData>(approveAndSend, undefined);
  const [saved, save, saving] = useActionState<QState, FormData>(saveDraft, undefined);
  const [redone, redo, redoing] = useActionState<QState, FormData>(regenerate, undefined);
  const busy = sending || saving || redoing;
  const msg = sent ?? redone ?? saved;
  const done = item.status === "sent";
  return (
    <div className="stack">
      {msg?.ok && <div className="flash ok">{msg.ok}</div>}
      {msg?.error && <div className="flash">{msg.error}</div>}
      <form className="stack" style={{ gap: 10 }} key={`${item.draftBody?.length}-${redone?.ok ?? ""}`}>
        <input type="hidden" name="id" value={item.id} />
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
        <div className="field"><label>Reply (your signature is added when it is sent)</label>
          <textarea className="textarea" name="body" defaultValue={item.draftBody ?? ""} style={{ minHeight: 260, fontFamily: "inherit", lineHeight: 1.55 }} disabled={done} /></div>
        {!done && (
          <div className="row wrap">
            <button formAction={send} className="btn primary" disabled={busy}><Send /> {sending ? "Sending..." : "Approve and send"}</button>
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
    </div>
  );
}
