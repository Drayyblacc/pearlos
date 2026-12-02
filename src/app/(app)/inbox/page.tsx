import Link from "next/link";
import { eq } from "drizzle-orm";
import { Mail, Plus, Paperclip, Search, Settings2, Lock, Briefcase, Eye, EyeOff, Inbox as InboxIcon } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { listFolders, listMessages, myMailAccounts, unreadCount, type MailRow } from "@/lib/mail";
import { opensFor, trackBase, type Opened } from "@/lib/mailtrack";
import { PageHead } from "@/components/ui";
import { ComposeForm } from "@/components/MailForms";
import { dateTime } from "@/lib/format";

export default async function Inbox({ searchParams }: { searchParams: Promise<{ src?: string; folder?: string; q?: string; error?: string; sent?: string; fixed?: string; google?: string; only?: string }> }) {
  const user = await requireUser("inbox");
  const sp = await searchParams;
  const accounts = await myMailAccounts(user);
  const src = sp.src ?? accounts[0]?.id;
  const folder = sp.folder ?? "INBOX";
  const acc = accounts.find((a) => a.id === src);

  if (!acc) {
    return (
      <>
        <PageHead eyebrow="Mail" title="Inbox" />
        <div className="card" style={{ textAlign: "center", padding: 40 }}>
          <h2 className="h1" style={{ fontSize: 26 }}>Connect a mailbox.</h2>
          <p className="sub" style={{ marginBottom: 18 }}>Add your 20i, cPanel or Gmail mailboxes. Each person connects their own.</p>
          <Link className="btn primary" href="/inbox/accounts"><Plus /> Add mailbox</Link>
        </div>
      </>
    );
  }

  let rows: (MailRow & { href: string })[] = [];
  let folders: { path: string; name: string; special: string | null }[] = [];
  let unread = 0;
  let failed = "";
  try {
    [folders, rows, unread] = await Promise.all([
      listFolders(acc),
      listMessages(acc, folder, sp.q).then((r) => r.map((m) => ({ ...m, href: `/inbox/message?acc=${acc.id}&folder=${encodeURIComponent(folder)}&uid=${m.uid}` }))),
      unreadCount(acc, folder).catch(() => 0),
    ]);
  } catch (e) { failed = (e as Error).message; }

  const here = folders.find((f) => f.path === folder);
  const isSent = here ? here.special === "\\Sent" || /sent/i.test(here.name) : /sent/i.test(folder);
  const [signatures, canTrack, opened] = await Promise.all([
    db.select({ id: t.mailSignatures.id, name: t.mailSignatures.name }).from(t.mailSignatures).where(eq(t.mailSignatures.userId, user.id)).orderBy(t.mailSignatures.name),
    trackBase().then(Boolean),
    isSent ? opensFor(acc.id, rows.map((r) => r.messageId)) : Promise.resolve(new Map<string, Opened>()),
  ]);
  const shown = sp.only === "unread" ? rows.filter((r) => !r.seen) : rows;
  const folderName = folder.toUpperCase() === "INBOX" ? "Inbox" : here?.name ?? folder;
  const link = (extra: string) => `/inbox?src=${acc.id}&folder=${encodeURIComponent(folder)}${extra}`;

  return (
    <>
      <PageHead eyebrow="Mail" title="Inbox">
        <form className="row">
          <input type="hidden" name="src" value={acc.id} /><input type="hidden" name="folder" value={folder} />
          <input className="input" name="q" defaultValue={sp.q} placeholder={`Search ${acc.email}`} style={{ width: 260 }} />
          <button className="icon-btn"><Search /></button>
        </form>
      </PageHead>
      {sp.sent && <div className="flash ok">Email sent from {acc.email} and saved to its Sent folder.</div>}
      {sp.google && <div className="flash ok">{acc.email} is connected with Google. Nothing else to set up.</div>}
      {sp.fixed === "space" && <div className="flash ok">Connected. The password you entered had a space at the start or end, which the mail server refused. It was removed and the sign in then worked.</div>}
      {sp.fixed === "user" && <div className="flash ok">Connected. The Username box held something other than the email address, which the mail server refused. The email address was used instead.</div>}
      {failed && <div className="flash">Could not load mail from {acc.email}: {failed}</div>}
      <div style={{ display: "grid", gridTemplateColumns: "230px 1fr 340px", gap: 16 }}>
        <div className="stack">
          <div className="card" style={{ padding: 12 }}>
            {(["PERSONAL", "BUSINESS"] as const).map((sc) => {
              const list = accounts.filter((a) => a.scope === sc);
              if (!list.length) return null;
              return (
                <div key={sc}>
                  <div className="eyebrow" style={{ padding: "4px 6px 8px" }}>{sc === "PERSONAL" ? "Personal, only you" : "Business"}</div>
                  {list.map((a) => (
                    <Link key={a.id} href={`/inbox?src=${a.id}`} className={`chat-link mailbox ${acc.id === a.id ? "active" : ""} ${sc === "BUSINESS" ? "business" : ""}`} title={sc === "PERSONAL" ? "Only you can open this mailbox" : a.userId === user.id ? "Business mailbox" : "Business mailbox shared with you"}>
                      {sc === "PERSONAL" ? <Lock size={13} style={{ marginRight: 8 }} /> : <Briefcase size={13} style={{ marginRight: 8 }} />}{a.email}
                    </Link>
                  ))}
                </div>
              );
            })}
            <Link href="/inbox/accounts" className="chat-link"><Settings2 size={13} style={{ marginRight: 8 }} />Add or manage</Link>
          </div>
          {folders.length > 0 && (
            <div className="card" style={{ padding: 12 }}>
              <div className="eyebrow" style={{ padding: "4px 6px 8px" }}>Folders</div>
              {folders.map((f) => <Link key={f.path} href={`/inbox?src=${acc.id}&folder=${encodeURIComponent(f.path)}`} className={`chat-link ${folder === f.path ? "active" : ""}`}>{f.name}</Link>)}
            </div>
          )}
        </div>
        <div style={{ minWidth: 0 }}>
          <div className={`mailbox-bar ${acc.scope === "BUSINESS" ? "business" : ""}`}>
            <InboxIcon size={20} />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="faint" style={{ fontSize: 11.5 }}>You are in</div>
              <div style={{ fontSize: 16.5, fontWeight: 650, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{acc.email}</div>
            </div>
            <span className={`pill ${acc.scope === "BUSINESS" ? "violet" : ""}`}>{acc.scope === "BUSINESS" ? <><Briefcase size={11} /> business</> : <><Lock size={11} /> personal</>}</span>
            <span className="pill">{folderName}</span>
            {!isSent && <span className={`pill ${unread ? "cyan" : ""}`}>{unread ? <><span className="dot" />{unread} unread</> : "all read"}</span>}
            {!isSent && (sp.only === "unread"
              ? <Link className="btn sm" href={link("")}>Show all</Link>
              : unread > 0 && <Link className="btn sm" href={link("&only=unread")}>Unread only</Link>)}
          </div>
          <div className="card flat" style={{ padding: 6 }}>
            <table className="table"><tbody>
              {shown.length === 0 && !failed && <tr><td className="empty">{sp.only === "unread" ? "Nothing unread in the latest messages." : "No messages."}</td></tr>}
              {shown.map((r) => {
                const o = r.messageId ? opened.get(r.messageId) : undefined;
                return (
                  <tr key={r.uid} className={`mail-row ${r.seen ? "" : "unread"}`}>
                    <td style={{ width: 18, paddingRight: 0 }}>{!r.seen && <span className="unread-dot" title="Not opened yet" />}</td>
                    <td style={{ width: 190 }}><Link href={r.href}>{isSent ? `To ${r.to || "(nobody)"}` : r.from}</Link></td>
                    <td><Link href={r.href}>{r.subject}</Link> {r.hasAttachments && <Paperclip size={12} className="faint" />}</td>
                    {isSent && (
                      <td style={{ whiteSpace: "nowrap", fontSize: 12 }}>
                        {o ? (o.opens > 0
                          ? <span className="pill green" title={`First opened ${dateTime(o.firstOpenAt)}. Last opened ${dateTime(o.lastOpenAt)}.`}><Eye size={11} /> opened {dateTime(o.firstOpenAt)}{o.opens > 1 ? `, ${o.opens} times` : ""}</span>
                          : <span className="pill" title="The marker has not been loaded. Some mail programs never load it, so this is not proof it was not read."><EyeOff size={11} /> not opened yet</span>)
                          : null}
                      </td>
                    )}
                    <td className="faint" style={{ whiteSpace: "nowrap", fontSize: 12 }}>{dateTime(r.date)}</td>
                  </tr>
                );
              })}
            </tbody></table>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><span className="card-title"><Mail /> New email</span></div>
          <ComposeForm accountId={acc.id} from={acc.email} compact signatures={signatures} hasDefaultSignature={!!acc.signature?.trim()} canTrack={canTrack} />
        </div>
      </div>
    </>
  );
}
