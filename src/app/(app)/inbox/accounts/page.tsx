import { Trash2 } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { myMailAccounts } from "@/lib/mail";
import { googleConfigured, googleFor } from "@/lib/google";
import { PageHead } from "@/components/ui";
import { AddMailboxForm, MailboxSettings } from "@/components/MailForms";
import { removeMailAccount } from "@/actions/mail";
import { disconnectGoogle } from "@/actions/google";

export default async function MailAccounts() {
  const user = await requireUser("inbox");
  const accounts = await myMailAccounts(user.id);
  const g = await googleFor(user.id);
  const gOk = await googleConfigured();
  return (
    <>
      <PageHead eyebrow="Mail" title="Mailboxes" sub="Only you can read the mailboxes you connect. Emails you send are recorded in the activity log." />
      <div className="grid g2">
        <div className="card">
          <div className="card-head"><span className="h2">Connected</span></div>
          {accounts.length === 0 && !g && <div className="empty">None yet.</div>}
          {accounts.map((a) => (
            <details key={a.id} style={{ padding: "10px 0", borderBottom: "1px solid var(--line)" }}>
              <summary className="row between" style={{ cursor: "pointer", listStyle: "none" }}>
                <div><b>{a.email}</b> {a.watch && <span className="pill green" style={{ marginLeft: 6 }}><span className="dot" />agent watching</span>}{a.signature && <span className="pill" style={{ marginLeft: 6 }}>signature</span>}
                  <div className="faint" style={{ fontSize: 12 }}>{a.imapHost} · {a.smtpHost} · click to edit</div></div>
                <form action={removeMailAccount}><input type="hidden" name="id" value={a.id} /><button className="icon-btn" title="Remove this mailbox"><Trash2 /></button></form>
              </summary>
              <div style={{ marginTop: 12 }}><MailboxSettings m={{ id: a.id, email: a.email, label: a.label, signature: a.signature, watch: a.watch, lastCheckedAt: a.lastCheckedAt?.toISOString() ?? null, lastError: a.lastError }} /></div>
            </details>
          ))}
          {g && (
            <div className="row between" style={{ padding: "10px 0" }}>
              <div><b>{g.email}</b><div className="faint" style={{ fontSize: 12 }}>Gmail</div></div>
              <form action={disconnectGoogle}><button className="icon-btn" title="Disconnect"><Trash2 /></button></form>
            </div>
          )}
          {!g && gOk && <a className="btn" href="/api/google/connect" style={{ marginTop: 12 }}>Connect Gmail</a>}
        </div>
        <div className="card"><div className="card-head"><span className="h2">Add a mailbox</span></div><AddMailboxForm /></div>
      </div>
    </>
  );
}
