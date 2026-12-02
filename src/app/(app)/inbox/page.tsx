import Link from "next/link";
import { Mail, Plus, Paperclip, Search, Settings2, Lock, Briefcase } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { googleConfigured, googleFor } from "@/lib/google";
import { listFolders, listMessages, myMailAccounts, type MailRow } from "@/lib/mail";
import { PageHead } from "@/components/ui";
import { ComposeForm } from "@/components/MailForms";
import { sendEmail } from "@/actions/google";
import { dateTime } from "@/lib/format";

type GRow = { id: string; threadId: string; from: string; subject: string; date: string; snippet: string; unread: boolean };

export default async function Inbox({ searchParams }: { searchParams: Promise<{ src?: string; folder?: string; q?: string; error?: string; sent?: string; fixed?: string }> }) {
  const user = await requireUser("inbox");
  const sp = await searchParams;
  const accounts = await myMailAccounts(user);
  const g = await googleFor(user.id);
  const gOk = await googleConfigured();
  const src = sp.src ?? accounts[0]?.id ?? (g ? "gmail" : undefined);
  const folder = sp.folder ?? "INBOX";

  const sources = (
    <div className="card" style={{ padding: 12 }}>
      {(["PERSONAL", "BUSINESS"] as const).map((sc) => {
        const list = accounts.filter((a) => a.scope === sc);
        if (!list.length) return null;
        return (
          <div key={sc}>
            <div className="eyebrow" style={{ padding: "4px 6px 8px" }}>{sc === "PERSONAL" ? "Personal, only you" : "Business"}</div>
            {list.map((a) => (
              <Link key={a.id} href={`/inbox?src=${a.id}`} className={`chat-link ${src === a.id ? "active" : ""}`} title={sc === "PERSONAL" ? "Only you can open this mailbox" : a.userId === user.id ? "Business mailbox" : "Business mailbox shared with you"}>
                {sc === "PERSONAL" ? <Lock size={13} style={{ marginRight: 8 }} /> : <Briefcase size={13} style={{ marginRight: 8 }} />}{a.email}
              </Link>
            ))}
          </div>
        );
      })}
      {g ? <Link href="/inbox?src=gmail" className={`chat-link ${src === "gmail" ? "active" : ""}`}><Mail size={13} style={{ marginRight: 8 }} />{g.email}</Link>
        : gOk && <a href="/api/google/connect" className="chat-link"><Plus size={13} style={{ marginRight: 8 }} />Connect Gmail</a>}
      <Link href="/inbox/accounts" className="chat-link"><Settings2 size={13} style={{ marginRight: 8 }} />Add or manage</Link>
    </div>
  );

  if (!src) {
    return (
      <>
        <PageHead eyebrow="Mail" title="Inbox" />
        <div className="card" style={{ textAlign: "center", padding: 40 }}>
          <h2 className="h1" style={{ fontSize: 26 }}>Connect a mailbox.</h2>
          <p className="sub" style={{ marginBottom: 18 }}>Add your 20i or cPanel mailboxes{gOk ? " or Gmail" : ""}. Each person connects their own.</p>
          <Link className="btn primary" href="/inbox/accounts"><Plus /> Add mailbox</Link>
        </div>
      </>
    );
  }

  let rows: (MailRow & { href: string })[] = [];
  let gRows: GRow[] = [];
  let folders: { path: string; name: string; special: string | null }[] = [];
  let failed = "";
  const acc = accounts.find((a) => a.id === src);
  try {
    if (src === "gmail" && g) {
      const list = await g.gmail.users.messages.list({ userId: "me", maxResults: 30, q: sp.q || "in:inbox" });
      gRows = await Promise.all((list.data.messages ?? []).map(async (m) => {
        const r = await g.gmail.users.messages.get({ userId: "me", id: m.id!, format: "metadata", metadataHeaders: ["From", "Subject", "Date"] });
        const h = (n: string) => r.data.payload?.headers?.find((x) => x.name === n)?.value ?? "";
        return { id: m.id!, threadId: r.data.threadId!, from: h("From"), subject: h("Subject"), date: h("Date"), snippet: r.data.snippet ?? "", unread: !!r.data.labelIds?.includes("UNREAD") };
      }));
    } else if (acc) {
      [folders, rows] = await Promise.all([
        listFolders(acc),
        listMessages(acc, folder, sp.q).then((r) => r.map((m) => ({ ...m, href: `/inbox/message?acc=${acc.id}&folder=${encodeURIComponent(folder)}&uid=${m.uid}` }))),
      ]);
    }
  } catch (e) { failed = (e as Error).message; }

  const fromLabel = src === "gmail" ? g?.email : acc?.email;
  return (
    <>
      <PageHead eyebrow={fromLabel} title="Inbox">
        <form className="row">
          <input type="hidden" name="src" value={src} />{acc && <input type="hidden" name="folder" value={folder} />}
          <input className="input" name="q" defaultValue={sp.q} placeholder="Search mail" style={{ width: 240 }} />
          <button className="icon-btn"><Search /></button>
        </form>
      </PageHead>
      {sp.sent && <div className="flash ok">Email sent and saved to your Sent folder.</div>}
      {sp.fixed === "space" && <div className="flash ok">Connected. The password you entered had a space at the start or end, which the mail server refused. It was removed and the sign in then worked.</div>}
      {sp.fixed === "user" && <div className="flash ok">Connected. The Username box held something other than the email address, which the mail server refused. The email address was used instead.</div>}
      {failed && <div className="flash">Could not load mail: {failed}</div>}
      <div style={{ display: "grid", gridTemplateColumns: "230px 1fr 340px", gap: 16 }}>
        <div className="stack">
          {sources}
          {folders.length > 0 && (
            <div className="card" style={{ padding: 12 }}>
              <div className="eyebrow" style={{ padding: "4px 6px 8px" }}>Folders</div>
              {folders.map((f) => <Link key={f.path} href={`/inbox?src=${src}&folder=${encodeURIComponent(f.path)}`} className={`chat-link ${folder === f.path ? "active" : ""}`}>{f.name}</Link>)}
            </div>
          )}
        </div>
        <div className="card flat" style={{ padding: 6, minWidth: 0 }}>
          <table className="table"><tbody>
            {rows.length === 0 && gRows.length === 0 && !failed && <tr><td className="empty">No messages.</td></tr>}
            {rows.map((r) => (
              <tr key={r.uid}>
                <td style={{ width: 190, fontWeight: r.seen ? 400 : 650 }}><Link href={r.href}>{r.from}</Link></td>
                <td><Link href={r.href} style={{ fontWeight: r.seen ? 400 : 650 }}>{r.subject}</Link> {r.hasAttachments && <Paperclip size={12} className="faint" />}</td>
                <td className="faint" style={{ whiteSpace: "nowrap", fontSize: 12 }}>{dateTime(r.date)}</td>
              </tr>
            ))}
            {gRows.map((r) => (
              <tr key={r.id}>
                <td style={{ width: 190, fontWeight: r.unread ? 650 : 400 }}>{r.from.replace(/<.*>/, "").trim()}</td>
                <td><a href={`https://mail.google.com/mail/u/0/#inbox/${r.threadId}`} target="_blank" rel="noreferrer" style={{ fontWeight: r.unread ? 650 : 400 }}>{r.subject || "(no subject)"}</a><div className="faint" style={{ fontSize: 12 }}>{r.snippet.slice(0, 110)}</div></td>
                <td className="faint" style={{ whiteSpace: "nowrap", fontSize: 12 }}>{dateTime(r.date)}</td>
              </tr>
            ))}
          </tbody></table>
        </div>
        <div className="card">
          <div className="card-head"><span className="card-title"><Mail /> New email</span></div>
          {acc ? <ComposeForm accountId={acc.id} from={acc.email} compact /> : g && (
            <form action={sendEmail} className="stack">
              <input className="input" name="to" type="email" placeholder="To" required />
              <input className="input" name="subject" placeholder="Subject" />
              <textarea className="textarea" name="body" placeholder="Message" style={{ minHeight: 140 }} />
              <button className="btn primary">Send from {g.email}</button>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
