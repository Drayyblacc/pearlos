"use client";
import { useActionState, useState } from "react";
import { Send, Paperclip, PlugZap, Lock, Briefcase } from "lucide-react";
import { addMailAccount, sendFromMailbox, updateMailbox, type MailState } from "@/actions/mail";

const PRESETS: Record<string, { imapHost: string; imapPort: number; smtpHost: string; smtpPort: number }> = {
  "20i": { imapHost: "imap.stackmail.com", imapPort: 993, smtpHost: "smtp.stackmail.com", smtpPort: 465 },
  gmail: { imapHost: "imap.gmail.com", imapPort: 993, smtpHost: "smtp.gmail.com", smtpPort: 465 },
  cpanel: { imapHost: "mail.{domain}", imapPort: 993, smtpHost: "mail.{domain}", smtpPort: 465 },
  zoho: { imapHost: "imap.zoho.eu", imapPort: 993, smtpHost: "smtp.zoho.eu", smtpPort: 465 },
  custom: { imapHost: "", imapPort: 993, smtpHost: "", smtpPort: 465 },
};

type Person = { id: string; name: string };

/** Personal or business, and for a business mailbox exactly who may open it. */
function AccessPicker({ scope: initial, shared, colleagues, canChangeScope = true }: { scope: "PERSONAL" | "BUSINESS"; shared: string[]; colleagues: Person[]; canChangeScope?: boolean }) {
  const [scope, setScope] = useState(initial);
  return (
    <div className="field full">
      <label>Who is this mailbox for</label>
      {canChangeScope ? (
        <div className="seg" style={{ alignSelf: "flex-start" }}>
          <button type="button" className={scope === "PERSONAL" ? "on" : ""} onClick={() => setScope("PERSONAL")}><Lock size={12} /> Personal</button>
          <button type="button" className={scope === "BUSINESS" ? "on" : ""} onClick={() => setScope("BUSINESS")}><Briefcase size={12} /> Business</button>
        </div>
      ) : <span className="pill"><Briefcase size={12} /> Business</span>}
      <input type="hidden" name="scope" value={scope} />
      {scope === "PERSONAL" ? (
        <span className="faint" style={{ fontSize: 12.5, marginTop: 6 }}>Only you can read and send from it. It cannot be shared, the assistant only uses it in your personal chats, and what you send is not written to the activity log.</span>
      ) : (
        <div style={{ marginTop: 8 }}>
          <span className="faint" style={{ fontSize: 12.5 }}>Tick the colleagues who may read and send from this mailbox. Nobody else can open it. The owner always can. Change it any time.</span>
          <div className="row wrap" style={{ marginTop: 6 }}>
            {colleagues.length === 0 && <span className="faint" style={{ fontSize: 12.5 }}>No colleagues yet. Add them under Team, then come back to share.</span>}
            {colleagues.map((c) => <label key={c.id} className="check"><input type="checkbox" name="member" value={c.id} defaultChecked={shared.includes(c.id)} /> {c.name}</label>)}
          </div>
        </div>
      )}
    </div>
  );
}

export function AddMailboxForm({ colleagues }: { colleagues: Person[] }) {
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
            <option value="20i">20i (Stackmail)</option><option value="gmail">Gmail or Google Workspace</option><option value="cpanel">cPanel hosting</option><option value="zoho">Zoho Mail (EU)</option><option value="custom">Other</option>
          </select></div>
        <div className="field"><label>Display name on sent mail</label><input className="input" name="label" placeholder="Your name, company" defaultValue={v.label} key={"l" + (v.label ?? "")} /></div>
        <div className="field"><label>Email address</label><input className="input" name="email" type="email" required defaultValue={v.email} key={"e" + (v.email ?? "")} /></div>
        <div className="field"><label>{preset === "gmail" ? "App password (16 letters)" : "Mailbox password"}</label><input className="input" name="password" type="password" required autoComplete="new-password" /></div>
        <div className="field"><label>Incoming server (IMAP)</label><input className="input" name="imapHost" value={p.imapHost} onChange={(e) => setP({ ...p, imapHost: e.target.value })} /></div>
        <div className="field"><label>IMAP port</label><input className="input" name="imapPort" type="number" value={p.imapPort} onChange={(e) => setP({ ...p, imapPort: Number(e.target.value) })} /></div>
        <div className="field"><label>Outgoing server (SMTP)</label><input className="input" name="smtpHost" value={p.smtpHost} onChange={(e) => setP({ ...p, smtpHost: e.target.value })} /></div>
        <div className="field"><label>SMTP port</label><input className="input" name="smtpPort" type="number" value={p.smtpPort} onChange={(e) => setP({ ...p, smtpPort: Number(e.target.value) })} /></div>
        <div className="field full"><label>Username (leave empty to use the email address)</label><input className="input" name="loginName" autoComplete="off" data-1p-ignore data-lpignore="true" data-bwignore="true" defaultValue={v.username} key={"u" + (v.username ?? "")} /></div>
        <AccessPicker scope="PERSONAL" shared={[]} colleagues={colleagues} />
      </div>
      {preset === "gmail" && (
        <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
          Gmail does not accept your normal Google password here. In your Google account turn on 2 Step Verification, then open myaccount.google.com/apppasswords, create one called Pearl OS, and paste the 16 letters it gives you above. You can remove that app password in your Google account at any time, which cuts Pearl OS off without changing your real password.
        </p>
      )}
      {preset === "20i" && (
        <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
          Use the mailbox&apos;s own password, the one that opens it at webmail.stackmail.com. It is not your 20i account password.
        </p>
      )}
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

export function MailboxSettings({ m, colleagues, canChangeScope }: {
  m: { id: string; email: string; label: string; signature: string | null; watch: boolean; lastCheckedAt: string | null; lastError: string | null; scope: "PERSONAL" | "BUSINESS"; sharedWith: string[] };
  colleagues: Person[]; canChangeScope: boolean;
}) {
  const [state, action, pending] = useActionState<MailState, FormData>(updateMailbox, undefined);
  return (
    <form action={action} className="stack" style={{ gap: 10 }}>
      <input type="hidden" name="id" value={m.id} />
      <AccessPicker scope={m.scope} shared={m.sharedWith} colleagues={colleagues} canChangeScope={canChangeScope} />
      <div className="field"><label>Name shown on sent mail</label><input className="input" name="label" defaultValue={m.label} /></div>
      <div className="field"><label>Email signature (added to every email sent from {m.email})</label>
        <textarea className="textarea" name="signature" defaultValue={m.signature ?? ""} placeholder={"Kind regards,\nYour name\nCompany, phone, website"} style={{ minHeight: 110, fontFamily: "inherit" }} /></div>
      <label className="check"><input type="checkbox" name="watch" defaultChecked={m.watch} /> Inbox agent watches this mailbox and drafts replies for approval</label>
      {m.watch && <span className="faint" style={{ fontSize: 12 }}>{m.lastError ? <span style={{ color: "var(--red)" }}>Last check failed: {m.lastError}</span> : m.lastCheckedAt ? `Last checked ${new Date(m.lastCheckedAt).toLocaleString("en-GB")}` : "Waiting for the first check"}</span>}
      <div className="row"><button className="btn sm primary" disabled={pending}>{pending ? "Saving..." : "Save mailbox"}</button>
        {state?.ok && <span style={{ color: "var(--green)", fontSize: 12.5 }}>{state.ok}</span>}{state?.error && <span style={{ color: "var(--amber)", fontSize: 12.5 }}>{state.error}</span>}</div>
    </form>
  );
}
