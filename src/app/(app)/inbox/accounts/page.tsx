import { Trash2, Lock, Briefcase } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { myMailAccounts } from "@/lib/mail";
import { googleConfigured, googleFor } from "@/lib/google";
import { PageHead } from "@/components/ui";
import { AddMailboxForm, MailboxSettings } from "@/components/MailForms";
import { removeMailAccount } from "@/actions/mail";
import { disconnectGoogle } from "@/actions/google";

export default async function MailAccounts() {
  const user = await requireUser("inbox");
  const accounts = await myMailAccounts(user);
  const people = await db.select({ id: t.users.id, name: t.users.name, role: t.users.role, active: t.users.active }).from(t.users);
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? "a former member";
  // who a mailbox can be shared with: active colleagues other than its own person and the owner (who always has access to business mailboxes)
  const colleaguesFor = (ownerOfBox: string) => people.filter((p) => p.active && p.role !== "OWNER" && p.id !== ownerOfBox).map((p) => ({ id: p.id, name: p.name }));
  const manage = (a: { userId: string; scope: string }) => a.userId === user.id || (user.role === "OWNER" && a.scope === "BUSINESS");
  const g = await googleFor(user.id);
  const gOk = await googleConfigured();
  return (
    <>
      <PageHead eyebrow="Mail" title="Mailboxes" sub="Personal mailboxes are only ever yours. Business mailboxes are opened only by the people you tick." />
      <div className="grid g2">
        <div className="card">
          <div className="card-head"><span className="h2">Connected</span></div>
          {accounts.length === 0 && !g && <div className="empty">None yet.</div>}
          {accounts.map((a) => (
            <details key={a.id} style={{ padding: "10px 0", borderBottom: "1px solid var(--line)" }}>
              <summary className="row between" style={{ cursor: "pointer", listStyle: "none" }}>
                <div><b>{a.email}</b>
                  {a.scope === "PERSONAL"
                    ? <span className="pill" style={{ marginLeft: 6 }}><Lock size={11} /> personal, only you</span>
                    : <span className="pill violet" style={{ marginLeft: 6 }}><Briefcase size={11} /> business</span>}
                  {a.watch && <span className="pill green" style={{ marginLeft: 6 }}><span className="dot" />agent watching</span>}
                  <div className="faint" style={{ fontSize: 12 }}>
                    {a.scope === "BUSINESS" && (a.userId !== user.id ? `Connected by ${nameOf(a.userId)}. ` : "")}
                    {a.scope === "BUSINESS" && (a.sharedWith.length ? `Shared with ${a.sharedWith.map(nameOf).join(", ")}` : "Not shared with anyone yet")}
                    {a.scope === "PERSONAL" && `${a.imapHost} · ${a.smtpHost}`}
                    {manage(a) ? " · click to edit" : ""}</div></div>
                {manage(a) && <form action={removeMailAccount}><input type="hidden" name="id" value={a.id} /><button className="icon-btn" title="Remove this mailbox"><Trash2 /></button></form>}
              </summary>
              {manage(a) && <div style={{ marginTop: 12 }}><MailboxSettings colleagues={colleaguesFor(a.userId)} canChangeScope={a.userId === user.id}
                m={{ id: a.id, email: a.email, label: a.label, signature: a.signature, watch: a.watch, lastCheckedAt: a.lastCheckedAt?.toISOString() ?? null, lastError: a.lastError, scope: a.scope, sharedWith: a.sharedWith }} /></div>}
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
        <div className="card"><div className="card-head"><span className="h2">Add a mailbox</span></div><AddMailboxForm colleagues={colleaguesFor(user.id)} /></div>
      </div>
    </>
  );
}
