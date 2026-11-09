"use client";
import { useActionState, useState } from "react";
import { Send, Paperclip, PlugZap } from "lucide-react";
import { addMailAccount, sendFromMailbox, type MailState } from "@/actions/mail";

const PRESETS: Record<string, { imapHost: string; imapPort: number; smtpHost: string; smtpPort: number }> = {
  "20i": { imapHost: "imap.stackmail.com", imapPort: 993, smtpHost: "smtp.stackmail.com", smtpPort: 465 },
  cpanel: { imapHost: "mail.{domain}", imapPort: 993, smtpHost: "mail.{domain}", smtpPort: 465 },
  zoho: { imapHost: "imap.zoho.eu", imapPort: 993, smtpHost: "smtp.zoho.eu", smtpPort: 465 },
  custom: { imapHost: "", imapPort: 993, smtpHost: "", smtpPort: 465 },
};

export function AddMailboxForm() {
  const [state, action, pending] = useActionState<MailState, FormData>(addMailAccount, undefined);
  const [preset, setPreset] = useState("20i");
  const [p, setP] = useState(PRESETS["20i"]);
  const v = state?.values ?? {};
  return (
    <form action={action} className="stack">
      {state?.error && <div className="flash">{state.error}</div>}
      <div className="form-grid">
        <div className="field"><label>Provider</label>
          <select className="select" name="preset" value={preset} onChange={(e) => { setPreset(e.target.value); setP(PRESETS[e.target.value]); }}>
            <option value="20i">20i (Stackmail)</option><option value="cpanel">cPanel hosting</option><option value="zoho">Zoho Mail (EU)</option><option value="custom">Other</option>
          </select></div>
        <div className="field"><label>Display name on sent mail</label><input className="input" name="label" placeholder="Your name, company" defaultValue={v.label} key={"l" + (v.label ?? "")} /></div>
        <div className="field"><label>Email address</label><input className="input" name="email" type="email" required defaultValue={v.email} key={"e" + (v.email ?? "")} /></div>
        <div className="field"><label>Mailbox password</label><input className="input" name="password" type="password" required autoComplete="new-password" /></div>
        <div className="field"><label>Incoming server (IMAP)</label><input className="input" name="imapHost" value={p.imapHost} onChange={(e) => setP({ ...p, imapHost: e.target.value })} /></div>
        <div className="field"><label>IMAP port</label><input className="input" name="imapPort" type="number" value={p.imapPort} onChange={(e) => setP({ ...p, imapPort: Number(e.target.value) })} /></div>
        <div className="field"><label>Outgoing server (SMTP)</label><input className="input" name="smtpHost" value={p.smtpHost} onChange={(e) => setP({ ...p, smtpHost: e.target.value })} /></div>
        <div className="field"><label>SMTP port</label><input className="input" name="smtpPort" type="number" value={p.smtpPort} onChange={(e) => setP({ ...p, smtpPort: Number(e.target.value) })} /></div>
        <div className="field full"><label>Username (leave empty to use the email address)</label><input className="input" name="username" defaultValue={v.username} key={"u" + (v.username ?? "")} /></div>
      </div>
      <p className="faint" style={{ margin: 0 }}>{"{domain}"} is replaced with your email domain. The connection is tested before saving, and the password is stored encrypted on your server.</p>
      <div><button className="btn primary" disabled={pending}><PlugZap /> {pending ? "Testing connection..." : "Test and connect"}</button></div>
    </form>
  );
}

export function ComposeForm({ accountId, from, to = "", subject = "", body = "", inReplyTo, references, compact }: {
  accountId: string; from: string; to?: string; subject?: string; body?: string; inReplyTo?: string; references?: string; compact?: boolean;
}) {
  const [state, action, pending] = useActionState<MailState, FormData>(sendFromMailbox, undefined);
  const v = state?.values;
  if (v) { to = v.to; subject = v.subject; body = v.body; }
  return (
    <form action={action} className="stack">
      {state?.error && <div className="flash">{state.error}</div>}
      <input type="hidden" name="accountId" value={accountId} />
      {inReplyTo && <input type="hidden" name="inReplyTo" value={inReplyTo} />}
      {references && <input type="hidden" name="references" value={references} />}
      <input className="input" name="to" placeholder="To" defaultValue={to} key={"t" + to} required />
      {!compact && <input className="input" name="cc" placeholder="Cc" defaultValue={v?.cc} key={"c" + (v?.cc ?? "")} />}
      <input className="input" name="subject" placeholder="Subject" defaultValue={subject} key={"s" + subject} />
      <textarea className="textarea" name="body" placeholder="Message" defaultValue={body} key={"b" + body.length + (v ? "v" : "")} style={{ minHeight: compact ? 140 : 200 }} />
      <label className="check"><Paperclip size={14} /> <input type="file" name="files" multiple /></label>
      <button className="btn primary" disabled={pending}><Send /> {pending ? "Sending..." : `Send from ${from}`}</button>
    </form>
  );
}
