import { eq } from "drizzle-orm";
import { Trash2, Lock, Briefcase, Eye, PenLine, CalendarDays } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { myMailAccounts } from "@/lib/mail";
import { googleConfigured, googleFor, googleRedirect, googleRedirectUsable } from "@/lib/google";
import { getSettings } from "@/lib/settings";
import { PageHead } from "@/components/ui";
import { AddMailboxForm, MailboxSettings, SignatureManager, TrackingForm } from "@/components/MailForms";
import { removeMailAccount } from "@/actions/mail";
import { disconnectGoogle } from "@/actions/google";

const GOOGLE_NOTES: Record<string, string> = {
  setup: "Continue with Google is not set up yet. The owner adds the Google client ID and secret under Settings, Connections, once.",
  address: "Google only sends people back to an https address, and this server is being opened by a plain number address. Give the server its https name first, then try again.",
  declined: "Google sign in was cancelled, so nothing was connected.",
  state: "That sign in took too long or was started in another window. Press Continue with Google again.",
  exchange: "Google refused the sign in details. Check the client ID, the client secret and the redirect address in Google Cloud match what Settings, Connections shows.",
  notoken: "Google signed you in but did not hand over lasting access. In your Google account, under Security, Third party access, remove Pearl OS and then connect again.",
  mailbox: "Google signed you in, but the mailbox itself would not open. On a work or school account the administrator may have switched off mail programs (IMAP). The exact reason is in the Activity log.",
};

export default async function MailAccounts({ searchParams }: { searchParams: Promise<{ google?: string }> }) {
  const user = await requireUser("inbox");
  const sp = await searchParams;
  const accounts = await myMailAccounts(user);
  const people = await db.select({ id: t.users.id, name: t.users.name, role: t.users.role, active: t.users.active }).from(t.users);
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? "a former member";
  // who a mailbox can be shared with: active colleagues other than its own person and the owner (who always has access to business mailboxes)
  const colleaguesFor = (ownerOfBox: string) => people.filter((p) => p.active && p.role !== "OWNER" && p.id !== ownerOfBox).map((p) => ({ id: p.id, name: p.name }));
  const manage = (a: { userId: string; scope: string }) => a.userId === user.id || (user.role === "OWNER" && a.scope === "BUSINESS");
  const g = await googleFor(user.id);
  const gOk = await googleConfigured();
  const gReady = gOk && googleRedirectUsable();
  const saved = await db.select({ id: t.mailSignatures.id, name: t.mailSignatures.name, body: t.mailSignatures.body, html: t.mailSignatures.html }).from(t.mailSignatures).where(eq(t.mailSignatures.userId, user.id)).orderBy(t.mailSignatures.name);
  const trackBase = (await getSettings()).mail?.trackBase ?? "";
  return (
    <>
      <PageHead eyebrow="Mail" title="Mailboxes" sub="Personal mailboxes are only ever yours. Business mailboxes are opened only by the people you tick." />
      {sp.google && GOOGLE_NOTES[sp.google] && <div className="flash">{GOOGLE_NOTES[sp.google]}</div>}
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
                    {a.scope === "PERSONAL" && (a.auth === "google" ? "Gmail, signed in with Google" : `${a.imapHost} · ${a.smtpHost}`)}
                    {manage(a) ? " · click to edit" : ""}</div></div>
                {manage(a) && <form action={removeMailAccount}><input type="hidden" name="id" value={a.id} /><button className="icon-btn" title="Remove this mailbox"><Trash2 /></button></form>}
              </summary>
              {manage(a) && <div style={{ marginTop: 12 }}><MailboxSettings saved={saved.map((g) => ({ id: g.id, name: g.name }))} colleagues={colleaguesFor(a.userId)} canChangeScope={a.userId === user.id}
                m={{ id: a.id, email: a.email, label: a.label, signature: a.signature, defaultSignatureId: a.defaultSignatureId, watch: a.watch, lastCheckedAt: a.lastCheckedAt?.toISOString() ?? null, lastError: a.lastError, scope: a.scope, sharedWith: a.sharedWith }} /></div>}
            </details>
          ))}
          {g && (
            <div className="row between" style={{ padding: "10px 0" }}>
              <div><b><CalendarDays size={13} /> {g.email}</b><div className="faint" style={{ fontSize: 12 }}>Google sign in used by the Calendar page. Removing it leaves your mailboxes connected.</div></div>
              <form action={disconnectGoogle}><button className="icon-btn" title="Disconnect Google from Calendar"><Trash2 /></button></form>
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-head"><span className="h2">Add a mailbox</span></div>
          <div style={{ paddingBottom: 14, marginBottom: 14, borderBottom: "1px solid var(--line)" }}>
            <div className="eyebrow" style={{ marginBottom: 8 }}>Gmail</div>
            {gReady
              ? <><a className="btn primary" href="/api/google/connect">Continue with Google</a>
                  <p className="faint" style={{ margin: "8px 0 0", fontSize: 12.5 }}>Pick the Gmail address, approve, and it appears in your inbox. No password to type. You can connect more than one.</p></>
              : <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
                  Continue with Google needs a one time setup{user.role === "OWNER" ? "" : " by the owner"}.{" "}
                  {!gOk ? "Add the Google client ID and secret under Settings, Connections. " : ""}
                  {!googleRedirectUsable() ? `This server also needs an https name, because Google will not send people back to ${googleRedirect()}. ` : ""}
                  Until then, Gmail connects below with an app password.
                </p>}
          </div>
          <AddMailboxForm colleagues={colleaguesFor(user.id)} />
        </div>
        <div className="card">
          <div className="card-head"><span className="h2"><PenLine size={15} /> Saved signatures</span></div>
          <SignatureManager saved={saved} />
        </div>
        {user.role === "OWNER" && (
          <div className="card">
            <div className="card-head"><span className="h2"><Eye size={15} /> See when an email is opened</span></div>
            <p className="muted" style={{ marginTop: 0, fontSize: 13.5 }}>
              When you tick the box on an email, an invisible image is added to it. The reader&apos;s mail program loads that image from this server, and the Sent folder then shows the email as opened. For that to work, this one image address has to be reachable from the internet. The rest of Pearl OS stays private.
            </p>
            <p className="faint" style={{ fontSize: 12.5 }}>
              It is a guide, not proof. Outlook often blocks images, so a read email can show as not opened. Apple Mail loads images by itself, so an unread one can show as opened. Only a count and the times are kept, nothing about the reader&apos;s device or location. UK rules treat this image like a cookie, which means the reader should have agreed to it, so use it with people who expect it and not on cold emails.
            </p>
            <TrackingForm current={trackBase} />
          </div>
        )}
      </div>
    </>
  );
}
