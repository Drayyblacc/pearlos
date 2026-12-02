"use client";
import { useActionState, useEffect, useState } from "react";
import { Send, Paperclip, PlugZap, Lock, Briefcase, Eye, Trash2, PenLine, X } from "lucide-react";
import Link from "next/link";
import { RichEditor } from "./RichEditor";
import { addMailAccount, deleteSignature, importWordSignature, saveSignature, saveTrackBase, sendFromMailbox, signaturePreview, updateMailbox, type MailState } from "@/actions/mail";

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

type SavedSignature = { id: string; name: string };

/**
 * Writing an email, laid out the way mail programs do it: Send at the top, who it goes to, the subject, then a
 * white writing area with formatting. The chosen signature is shown underneath exactly as it will be added.
 */
export function ComposeForm({ accountId, from, folder = "INBOX", to = "", cc = "", subject = "", html = "", inReplyTo, references, forwardUid, forwardFiles = [], signatures = [], defaultSignatureName, canTrack = false, closeHref, title = "New message" }: {
  accountId: string; from: string; folder?: string; to?: string; cc?: string; subject?: string; html?: string; inReplyTo?: string; references?: string;
  forwardUid?: number; forwardFiles?: string[]; signatures?: SavedSignature[]; defaultSignatureName?: string | null; canTrack?: boolean; closeHref?: string; title?: string;
}) {
  const [state, action, pending] = useActionState<MailState, FormData>(sendFromMailbox, undefined);
  const v = state?.values;
  let bcc = "";
  if (v) { to = v.to; cc = v.cc; bcc = v.bcc; subject = v.subject; html = v.html; }
  const [more, setMore] = useState(!!cc || !!bcc);
  const [pick, setPick] = useState(defaultSignatureName ? "default" : signatures[0]?.id ?? "none");
  const [sig, setSig] = useState("");
  useEffect(() => {
    let live = true;
    if (pick === "none") { setSig(""); return; }
    signaturePreview(accountId, pick).then((h) => { if (live) setSig(h); }).catch(() => {});
    return () => { live = false; };
  }, [accountId, pick]);
  return (
    <form action={action} className="compose">
      <div className="compose-top">
        <button className="btn primary" disabled={pending}><Send /> {pending ? "Sending..." : "Send"}</button>
        <span className="compose-title">{title}</span>
        <label className="btn sm" title="Attach files, up to 20 MB in total"><Paperclip /> Attach<input type="file" name="files" multiple hidden onChange={(e) => { const n = e.target.files?.length ?? 0; const l = e.target.closest("form")?.querySelector(".compose-files"); if (l) l.textContent = n ? Array.from(e.target.files!).map((f) => f.name).join(", ") : ""; }} /></label>
        {closeHref && <Link href={closeHref} className="icon-btn" title="Close without sending. What you typed is not kept."><X /></Link>}
      </div>
      {state?.error && <div className="flash" style={{ margin: "0 0 8px" }}>{state.error}</div>}
      <input type="hidden" name="accountId" value={accountId} /><input type="hidden" name="folder" value={folder} />
      {inReplyTo && <input type="hidden" name="inReplyTo" value={inReplyTo} />}
      {references && <input type="hidden" name="references" value={references} />}
      {forwardUid ? <input type="hidden" name="forwardUid" value={forwardUid} /> : null}
      <div className="compose-line"><span>From</span><b>{from}</b></div>
      <div className="compose-line"><span>To</span><input name="to" defaultValue={to} key={"t" + to} required autoComplete="off" />
        {!more && <button type="button" className="compose-more" onClick={() => setMore(true)}>Cc Bcc</button>}</div>
      {more && <div className="compose-line"><span>Cc</span><input name="cc" defaultValue={cc} key={"c" + cc} autoComplete="off" /></div>}
      {more && <div className="compose-line"><span>Bcc</span><input name="bcc" defaultValue={bcc} key={"bc" + bcc} autoComplete="off" /></div>}
      <div className="compose-line"><span>Subject</span><input name="subject" defaultValue={subject} key={"s" + subject} autoComplete="off" /></div>
      <div className="compose-files faint" style={{ fontSize: 12 }} />
      {forwardFiles.length > 0 && <div className="faint" style={{ fontSize: 12 }}><Paperclip size={11} /> Goes with it: {forwardFiles.join(", ")}</div>}
      <RichEditor name="html" initial={html} minHeight={220} placeholder="Write your message" />
      <div className="compose-foot">
        <label className="compose-sig"><PenLine size={13} /> Signature
          <select className="select" name="signature" value={pick} onChange={(e) => setPick(e.target.value)}>
            {defaultSignatureName && <option value="default">{defaultSignatureName} (this mailbox&apos;s own)</option>}
            {signatures.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            <option value="none">No signature</option>
          </select></label>
        {canTrack && <label className="check" title="Adds an invisible image to this email. You are told when the reader's mail program loads it."><input type="checkbox" name="track" /> <Eye size={14} /> Tell me when it is opened</label>}
      </div>
      {sig ? <div><div className="faint" style={{ fontSize: 11.5, margin: "2px 0 4px" }}>Added under your message:</div><div className="sig-preview" dangerouslySetInnerHTML={{ __html: sig }} /></div>
        : !defaultSignatureName && !signatures.length ? <span className="faint" style={{ fontSize: 12 }}>No signature saved yet. Make one under Add or manage.</span> : null}
    </form>
  );
}

export function MailboxSettings({ m, colleagues, canChangeScope, saved = [] }: {
  m: { id: string; email: string; label: string; signature: string | null; defaultSignatureId: string | null; watch: boolean; lastCheckedAt: string | null; lastError: string | null; scope: "PERSONAL" | "BUSINESS"; sharedWith: string[] };
  colleagues: Person[]; canChangeScope: boolean; saved?: { id: string; name: string }[];
}) {
  const [state, action, pending] = useActionState<MailState, FormData>(updateMailbox, undefined);
  const [sig, setSig] = useState(m.signature ?? "");
  const mine = saved;
  return (
    <form action={action} className="stack" style={{ gap: 10 }}>
      <input type="hidden" name="id" value={m.id} />
      <AccessPicker scope={m.scope} shared={m.sharedWith} colleagues={colleagues} canChangeScope={canChangeScope} />
      <div className="field"><label>Name shown on sent mail</label><input className="input" name="label" defaultValue={m.label} /></div>
      {mine.length > 0 && (
        <div className="field"><label>Signature for {m.email}</label>
          <select className="select" name="defaultSignatureId" defaultValue={m.defaultSignatureId && mine.some((g) => g.id === m.defaultSignatureId) ? m.defaultSignatureId : ""}>
            <option value="">{m.defaultSignatureId && !mine.some((g) => g.id === m.defaultSignatureId) ? "Keep the one a colleague set" : "The plain one typed below, if any"}</option>
            {mine.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <span className="faint" style={{ fontSize: 12 }}>A saved signature keeps its design and pictures. It is used on every email from this mailbox, including replies the inbox agent sends, unless another is picked when writing.</span></div>
      )}
      <div className="field"><label>Plain signature (used when no saved one is chosen above)</label>
        <textarea className="textarea" name="signature" value={sig} onChange={(e) => setSig(e.target.value)} placeholder={"Kind regards,\nYour name\nCompany, phone, website"} style={{ minHeight: 110, fontFamily: "inherit" }} /></div>
      <label className="check"><input type="checkbox" name="watch" defaultChecked={m.watch} /> Inbox agent watches this mailbox and drafts replies for approval</label>
      {m.watch && <span className="faint" style={{ fontSize: 12 }}>{m.lastError ? <span style={{ color: "var(--red)" }}>Last check failed: {m.lastError}</span> : m.lastCheckedAt ? `Last checked ${new Date(m.lastCheckedAt).toLocaleString("en-GB")}` : "Waiting for the first check"}</span>}
      <div className="row"><button className="btn sm primary" disabled={pending}>{pending ? "Saving..." : "Save mailbox"}</button>
        {state?.ok && <span style={{ color: "var(--green)", fontSize: 12.5 }}>{state.ok}</span>}{state?.error && <span style={{ color: "var(--amber)", fontSize: 12.5 }}>{state.error}</span>}</div>
    </form>
  );
}

/** Signatures a person keeps to reuse: designed with formatting and pictures, pasted in, or brought in from a Word file. */
export function SignatureManager({ saved }: { saved: { id: string; name: string; body: string; html: string | null }[] }) {
  return (
    <div className="stack">
      {saved.length === 0 && <div className="faint" style={{ fontSize: 13 }}>None saved yet. Make one below, then pick it whenever you write an email.</div>}
      {saved.map((g) => <SignatureRow key={g.id} g={g} />)}
      <SignatureRow />
    </div>
  );
}

function SignatureRow({ g }: { g?: { id: string; name: string; body: string; html: string | null } }) {
  const [state, action, pending] = useActionState<MailState, FormData>(saveSignature, undefined);
  const start = g ? g.html ?? g.body.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>") : "";
  const form = (
    <form action={action} className="stack" style={{ gap: 8 }} key={g ? g.id : state?.ok ? "added" + Date.now() : "new"}>
      {g && <input type="hidden" name="id" value={g.id} />}
      <div className="field"><label>Name, for you to recognise it</label><input className="input" name="name" defaultValue={g?.name} placeholder="Confluxus formal" maxLength={60} required /></div>
      <div className="field"><label>Signature</label>
        <RichEditor name="html" initial={start} minHeight={130} placeholder="Type it, paste it from Word or Outlook, or use the buttons to add a picture or bring in a Word file" importWord={importWordSignature} /></div>
      <div className="row"><button className="btn sm primary" disabled={pending}>{pending ? "Saving..." : g ? "Save changes" : "Save signature"}</button>
        {state?.ok && <span style={{ color: "var(--green)", fontSize: 12.5 }}>{state.ok}</span>}{state?.error && <span style={{ color: "var(--amber)", fontSize: 12.5 }}>{state.error}</span>}</div>
    </form>
  );
  if (!g) return <div style={{ paddingTop: 10, borderTop: "1px solid var(--line)" }}><div className="eyebrow" style={{ marginBottom: 8 }}>New signature</div>{form}</div>;
  return (
    <details style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
      <summary className="row between" style={{ cursor: "pointer", listStyle: "none" }}>
        <div style={{ minWidth: 0 }}><b>{g.name}</b>{g.html && /<img\b/i.test(g.html) && <span className="pill" style={{ marginLeft: 6 }}>with picture</span>}
          <div className="faint" style={{ fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{g.body.split("\n").slice(0, 2).join(" · ")} · click to edit</div></div>
        <form action={deleteSignature}><input type="hidden" name="id" value={g.id} /><button className="icon-btn" title="Delete this signature"><Trash2 /></button></form>
      </summary>
      <div style={{ marginTop: 10 }}>{form}</div>
    </details>
  );
}

/** Owner only: the public address the opened marker is loaded from. */
export function TrackingForm({ current }: { current: string }) {
  const [state, action, pending] = useActionState<MailState, FormData>(saveTrackBase, undefined);
  return (
    <form action={action} className="stack" style={{ gap: 8 }}>
      <div className="field"><label>Public address for the marker (leave empty to switch off)</label>
        <input className="input" name="trackBase" defaultValue={current} placeholder="https://yourserver.example.ts.net:8443" autoComplete="off" /></div>
      <div className="row"><button className="btn sm primary" disabled={pending}>{pending ? "Checking..." : "Save"}</button></div>
      {state?.ok && <div className="flash ok" style={{ margin: 0 }}>{state.ok}</div>}{state?.error && <div className="flash" style={{ margin: 0 }}>{state.error}</div>}
    </form>
  );
}
