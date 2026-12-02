import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import {
  Plus, Paperclip, Search, Settings2, Lock, Briefcase, Eye, EyeOff, Inbox as InboxIcon, Send, FileEdit, Trash2, Archive, ShieldAlert, Folder,
  Reply, ReplyAll, Forward, MailWarning, Flag, Image as ImageIcon, PenSquare, FolderInput, MailOpen,
} from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { defaultSignature, listFolders, listMessages, myMailAccounts, readMessage, type MailFolder, type MailRow } from "@/lib/mail";
import { opensFor, trackBase, type Opened } from "@/lib/mailtrack";
import { quoteBlock } from "@/lib/mailhtml";
import { ComposeForm } from "@/components/MailForms";
import { messageAction } from "@/actions/mail";
import { dateTime } from "@/lib/format";

const TZ = "Europe/London";
const dayKey = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
/** Today, Yesterday, This week or Older: the headings mail programs split a list under. */
function groupOf(d: Date | null, now: Date) {
  if (!d) return "Older";
  const k = dayKey(d);
  if (k === dayKey(now)) return "Today";
  if (k === dayKey(new Date(now.getTime() - 86400000))) return "Yesterday";
  return now.getTime() - d.getTime() < 7 * 86400000 ? "This week" : "Older";
}
const shortTime = (d: Date | null, group: string) => !d ? "" : group === "Today" || group === "Yesterday"
  ? d.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" })
  : d.toLocaleDateString("en-GB", { timeZone: TZ, day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "2-digit" } : {}) });
const initials = (name: string) => (name.replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("") || "?").toUpperCase();
const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);
const FOLDER_ICON: Record<string, typeof InboxIcon> = { "\\Inbox": InboxIcon, "\\Sent": Send, "\\Drafts": FileEdit, "\\Trash": Trash2, "\\Junk": ShieldAlert, "\\Archive": Archive };

type SP = { src?: string; folder?: string; q?: string; error?: string; sent?: string; fixed?: string; google?: string; only?: string; uid?: string; compose?: string; images?: string; moved?: string; n?: string };

export default async function Inbox({ searchParams }: { searchParams: Promise<SP> }) {
  const user = await requireUser("inbox");
  const sp = await searchParams;
  const accounts = await myMailAccounts(user);
  const acc = accounts.find((a) => a.id === (sp.src ?? accounts[0]?.id));
  const folder = sp.folder ?? "INBOX";
  // a mailbox that is not this person's to open does not exist as far as they are concerned
  if (sp.src && !acc) notFound();

  if (!acc) {
    return (
      <div className="card" style={{ textAlign: "center", padding: 40 }}>
        <h2 className="h1" style={{ fontSize: 26 }}>Connect a mailbox.</h2>
        <p className="sub" style={{ marginBottom: 18 }}>Add your 20i, cPanel or Gmail mailboxes. Each person connects their own.</p>
        <Link className="btn primary" href="/inbox/accounts"><Plus /> Add mailbox</Link>
      </div>
    );
  }

  const limit = Math.min(200, Math.max(40, Number(sp.n) || 40));
  const uid = Number(sp.uid) || 0;
  const mode = sp.compose === "new" || (uid && ["reply", "replyall", "forward"].includes(sp.compose ?? "")) ? sp.compose! : "";
  let failed = sp.error ?? "";

  // the open message is read first, so the list fetched after it already shows it as read
  let m: Awaited<ReturnType<typeof readMessage>> = null;
  if (uid) { try { m = await readMessage(acc, folder, uid); } catch (e) { failed = (e as Error).message; } }

  let rows: MailRow[] = [];
  let folders: MailFolder[] = [];
  try { [folders, rows] = await Promise.all([listFolders(acc), listMessages(acc, folder, sp.q, limit)]); } catch (e) { failed = failed || (e as Error).message; }

  const here = folders.find((f) => f.path === folder);
  const isSent = here ? here.special === "\\Sent" : /sent/i.test(folder);
  const unread = here?.unread ?? rows.filter((r) => !r.seen).length;
  const [signatures, canTrack, opened, ownSig] = await Promise.all([
    db.select({ id: t.mailSignatures.id, name: t.mailSignatures.name }).from(t.mailSignatures).where(eq(t.mailSignatures.userId, user.id)).orderBy(t.mailSignatures.name),
    trackBase().then(Boolean),
    isSent ? opensFor(acc.id, [...rows.map((r) => r.messageId), m?.messageId ?? null]) : Promise.resolve(new Map<string, Opened>()),
    defaultSignature(acc),
  ]);
  const ownSigName = !ownSig ? null : acc.defaultSignatureId ? (signatures.find((g) => g.id === acc.defaultSignatureId)?.name ?? "Mailbox signature") : "Plain signature";
  const shown = sp.only === "unread" ? rows.filter((r) => !r.seen || r.uid === uid) : rows;
  const folderName = here?.name ?? (folder.toUpperCase() === "INBOX" ? "Inbox" : folder);

  // every link keeps the mailbox, folder, search and filter the person is in
  const at = (extra: Record<string, string | number | undefined> = {}, keepList = true) => {
    const p = new URLSearchParams({ src: acc.id, folder });
    if (keepList) { if (sp.q) p.set("q", sp.q); if (sp.only) p.set("only", sp.only); if (sp.n) p.set("n", sp.n); }
    for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== "") p.set(k, String(v));
    return `/inbox?${p}`;
  };

  const now = new Date();
  const groups: { name: string; rows: MailRow[] }[] = [];
  for (const r of shown) { const g = groupOf(r.date, now); if (groups.at(-1)?.name === g) groups.at(-1)!.rows.push(r); else groups.push({ name: g, rows: [r] }); }

  // what the writing form starts with
  let compose: React.ReactNode = null;
  if (mode) {
    const common = { accountId: acc.id, from: acc.email, folder, signatures, defaultSignatureName: ownSigName, canTrack, closeHref: at(uid ? { uid } : {}) };
    if (mode === "new" || !m) compose = <ComposeForm key="new" {...common} />;
    else {
      const re = (p: string) => (new RegExp(`^${p}:`, "i").test(m!.subject) ? m!.subject : `${p}: ${m!.subject}`);
      const refs = [...(Array.isArray(m.references) ? m.references : m.references ? [m.references] : []), m.messageId].filter(Boolean).join(" ");
      const firstLines = m.text.split("\n").slice(0, 80).join("\n");
      if (mode === "forward") {
        const head = `Forwarded message\nFrom: ${m.from}\nDate: ${dateTime(m.date)}\nSubject: ${m.subject}\nTo: ${m.to}`;
        compose = <ComposeForm key={`f${uid}`} {...common} title="Forward" subject={re("Fwd")} html={`<div><br></div>${quoteBlock(head, firstLines)}`} forwardUid={uid} forwardFiles={m.attachments.map((x) => x.filename)} />;
      } else {
        const others = mode === "replyall" ? [...new Set(m.others)].filter((x) => x !== acc.email.toLowerCase() && x !== m!.fromAddress.toLowerCase()).join(", ") : "";
        compose = <ComposeForm key={`${mode}${uid}`} {...common} title={mode === "replyall" ? "Reply to all" : "Reply"} to={m.fromAddress} cc={others} subject={re("Re")}
          html={`<div><br></div>${quoteBlock(`On ${dateTime(m.date)}, ${m.from} wrote:`, firstLines)}`} inReplyTo={m.messageId ?? undefined} references={refs || undefined} />;
      }
    }
  }

  const images = sp.images === "1";
  // email HTML is untrusted: it renders in a sandboxed frame with no scripts, and remote images stay blocked until you allow them
  const csp = `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: cid:${images ? " https: http:" : ""}; form-action 'none'; base-uri 'none';`;
  const doc = m?.html
    ? `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>body{font-family:-apple-system,Segoe UI,sans-serif;font-size:14px;color:#111;background:#fff;margin:16px;word-wrap:break-word}img{max-width:100%}</style></head><body>${m.html.replace(/<\s*\/?\s*(meta|base|link|script|iframe|frame|object|embed|form)\b[^>]*>/gi, "")}</body></html>`
    : null;
  const o = m?.messageId ? opened.get(m.messageId) : undefined;
  const Act = ({ what, title, children, extra }: { what: string; title: string; children: React.ReactNode; extra?: React.ReactNode }) => (
    <form action={messageAction}><input type="hidden" name="acc" value={acc.id} /><input type="hidden" name="folder" value={folder} /><input type="hidden" name="uid" value={uid} /><input type="hidden" name="do" value={what} />
      {extra}<button className="mail-tool" title={title}>{children}</button></form>
  );

  return (
    <>
      {sp.sent && <div className="flash ok">Email sent from {acc.email}.</div>}
      {sp.moved && <div className="flash ok">Moved to {sp.moved}. Nothing is gone for good: open that folder to move it back.</div>}
      {sp.google && <div className="flash ok">{acc.email} is connected with Google. Nothing else to set up.</div>}
      {sp.fixed === "space" && <div className="flash ok">Connected. The password you entered had a space at the start or end, which the mail server refused. It was removed and the sign in then worked.</div>}
      {sp.fixed === "user" && <div className="flash ok">Connected. The Username box held something other than the email address, which the mail server refused. The email address was used instead.</div>}
      {failed && <div className="flash">Could not finish that in {acc.email}: {failed}</div>}
      <div className="mail-layout">
        <aside className="mail-nav">
          <Link href={at({ compose: "new" }, false)} className="btn primary" style={{ justifyContent: "center" }}><PenSquare /> New email</Link>
          <div className="mail-nav-scroll">
            {(["PERSONAL", "BUSINESS"] as const).map((sc) => {
              const list = accounts.filter((a) => a.scope === sc);
              if (!list.length) return null;
              return (
                <div key={sc}>
                  <div className="eyebrow" style={{ padding: "10px 6px 6px" }}>{sc === "PERSONAL" ? "Personal, only you" : "Business"}</div>
                  {list.map((a) => (
                    <div key={a.id}>
                      <Link href={`/inbox?src=${a.id}`} className={`chat-link mailbox ${acc.id === a.id ? "active" : ""} ${sc === "BUSINESS" ? "business" : ""}`} title={sc === "PERSONAL" ? "Only you can open this mailbox" : a.userId === user.id ? "Business mailbox" : "Business mailbox shared with you"}>
                        {sc === "PERSONAL" ? <Lock size={13} style={{ marginRight: 8 }} /> : <Briefcase size={13} style={{ marginRight: 8 }} />}{a.email}
                      </Link>
                      {acc.id === a.id && folders.map((f) => {
                        const Icon = (f.special && FOLDER_ICON[f.special]) || Folder;
                        return (
                          <Link key={f.path} href={`/inbox?src=${acc.id}&folder=${encodeURIComponent(f.path)}`} className={`mail-folder ${folder === f.path ? "active" : ""}`}>
                            <Icon size={14} /><span>{f.name}</span>{f.unread > 0 && f.special !== "\\Sent" && f.special !== "\\Trash" && <b>{f.unread}</b>}
                          </Link>
                        );
                      })}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
          <Link href="/inbox/accounts" className="chat-link"><Settings2 size={13} style={{ marginRight: 8 }} />Add or manage</Link>
        </aside>

        <section className="mail-list">
          <div className={`mail-list-head ${acc.scope === "BUSINESS" ? "business" : ""}`}>
            <div className="row between" style={{ gap: 8 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 17, fontWeight: 650 }}>{folderName}</div>
                <div className="faint" style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title="The mailbox you are in">{acc.email}</div>
              </div>
              {!isSent && <span className={`pill ${unread ? "cyan" : ""}`}>{unread ? <><span className="dot" />{unread} unread</> : "all read"}</span>}
            </div>
            <form className="row" style={{ gap: 6, marginTop: 8 }}>
              <input type="hidden" name="src" value={acc.id} /><input type="hidden" name="folder" value={folder} />
              <input className="input" name="q" defaultValue={sp.q} placeholder={`Search ${folderName}`} style={{ padding: "6px 10px" }} />
              <button className="icon-btn" title="Search"><Search /></button>
            </form>
            {!isSent && (
              <div className="seg" style={{ marginTop: 8 }}>
                <Link className={sp.only === "unread" ? "" : "on"} href={at({ uid: uid || undefined, only: undefined }, false) + (sp.q ? `&q=${encodeURIComponent(sp.q)}` : "")}>All</Link>
                <Link className={sp.only === "unread" ? "on" : ""} href={at({ uid: uid || undefined }, false) + `&only=unread${sp.q ? `&q=${encodeURIComponent(sp.q)}` : ""}`}>Unread</Link>
              </div>
            )}
          </div>
          <div className="mail-items">
            {shown.length === 0 && !failed && <div className="empty">{sp.q ? "Nothing matches that search." : sp.only === "unread" ? "Nothing unread in the latest messages." : "No messages."}</div>}
            {groups.map((g) => (
              <div key={g.name}>
                <div className="mail-group">{g.name}</div>
                {g.rows.map((r) => {
                  const op = r.messageId ? opened.get(r.messageId) : undefined;
                  return (
                    <Link key={r.uid} href={at({ uid: r.uid })} className={`mail-item ${r.seen ? "" : "unread"} ${r.uid === uid ? "open" : ""}`}>
                      <div className="mail-item-top">
                        <span className="mail-who">{isSent ? `To ${r.to || "(nobody)"}` : r.from || r.fromAddress}</span>
                        {r.flagged && <Flag size={12} style={{ color: "var(--red)" }} />}{r.hasAttachments && <Paperclip size={12} />}
                        <span className="mail-when">{shortTime(r.date, g.name)}</span>
                      </div>
                      <div className="mail-subject">{r.subject}</div>
                      <div className="mail-preview">{r.preview}</div>
                      {op && <div style={{ marginTop: 4 }}>{op.opens > 0
                        ? <span className="pill green"><Eye size={11} /> opened {dateTime(op.firstOpenAt)}{op.opens > 1 ? `, ${op.opens} times` : ""}</span>
                        : <span className="pill" title="The marker has not been loaded. Some mail programs never load it, so this is not proof it was not read."><EyeOff size={11} /> not opened yet</span>}</div>}
                    </Link>
                  );
                })}
              </div>
            ))}
            {!sp.q && rows.length >= limit && limit < 200 && <Link className="mail-older" href={at({ n: limit + 40 })}>Show older messages</Link>}
          </div>
        </section>

        <section className="mail-read">
          {compose ? compose : m ? (
            <>
              <div className="mail-tools">
                <Link className="mail-tool" href={at({ uid, compose: "reply" })} title="Reply to the sender"><Reply /> Reply</Link>
                <Link className="mail-tool" href={at({ uid, compose: "replyall" })} title="Reply to the sender and everyone else it went to"><ReplyAll /> Reply all</Link>
                <Link className="mail-tool" href={at({ uid, compose: "forward" })} title="Send this on to someone else, with its attachments"><Forward /> Forward</Link>
                <span className="mail-tools-gap" />
                <Act what="delete" title="Move to deleted items. It can be moved back from there."><Trash2 /> Delete</Act>
                <Act what="unread" title="Put the unread mark back and close the message"><MailWarning /> Unread</Act>
                <Act what={m.flagged ? "unflag" : "flag"} title={m.flagged ? "Remove the flag" : "Flag it to come back to"}><Flag style={m.flagged ? { color: "var(--red)" } : undefined} /> {m.flagged ? "Flagged" : "Flag"}</Act>
                {folders.length > 1 && (
                  <Act what="move" title="Move to the folder chosen on the left of this button" extra={
                    <select name="target" className="mail-move" defaultValue="" required aria-label="Folder to move to">
                      <option value="" disabled>Move to</option>
                      {folders.filter((f) => f.path !== folder).map((f) => <option key={f.path} value={f.path}>{f.name}</option>)}
                    </select>}><FolderInput /></Act>
                )}
                {m.html && !images && <Link className="mail-tool" href={at({ uid, images: 1 })} title="Load the pictures this email points to. The sender may be able to tell that you opened it."><ImageIcon /> Pictures</Link>}
              </div>
              <div className="mail-head">
                <h2 className="mail-title">{m.subject}</h2>
                <div className="row" style={{ gap: 12, alignItems: "flex-start" }}>
                  <div className="mail-avatar">{initials(m.fromName)}</div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div><b>{m.fromName}</b> <span className="faint" style={{ fontSize: 12.5 }}>{m.from.includes("<") ? m.from.slice(m.from.indexOf("<")) : ""}</span></div>
                    <div className="faint" style={{ fontSize: 12.5 }}>To {m.to || "(nobody)"}{m.cc ? ` · Cc ${m.cc}` : ""}</div>
                  </div>
                  <div className="faint" style={{ fontSize: 12.5, whiteSpace: "nowrap" }}>{dateTime(m.date)}</div>
                </div>
                {(o || m.attachments.length > 0) && (
                  <div className="row wrap" style={{ marginTop: 10 }}>
                    {o && (o.opens > 0
                      ? <span className="pill green"><Eye size={11} /> opened {dateTime(o.firstOpenAt)}{o.opens > 1 ? `, ${o.opens} times, last ${dateTime(o.lastOpenAt)}` : ""}</span>
                      : <span className="pill"><EyeOff size={11} /> not opened yet</span>)}
                    {m.attachments.map((a) => (
                      <a key={a.index} className="pill" href={`/api/mail/attachment?acc=${acc.id}&folder=${encodeURIComponent(folder)}&uid=${m!.uid}&i=${a.index}`}>
                        <Paperclip size={12} /> {a.filename} <span className="faint">{kb(a.size)}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
              {doc ? <iframe className="mail-body" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={doc} title="Email" />
                : <pre className="mail-body text">{m.text}</pre>}
            </>
          ) : (
            <div className="mail-empty"><MailOpen size={44} strokeWidth={1.2} /><div>Select a message to read it here</div><div className="faint" style={{ fontSize: 12.5 }}>{acc.email} · {folderName}</div></div>
          )}
        </section>
      </div>
    </>
  );
}
