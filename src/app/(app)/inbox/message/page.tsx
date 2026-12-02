import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { ArrowLeft, Paperclip, Image as ImageIcon, MailWarning, Eye, EyeOff, Lock, Briefcase } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { mailAccountFor, readMessage } from "@/lib/mail";
import { ComposeForm } from "@/components/MailForms";
import { opensFor, trackBase } from "@/lib/mailtrack";
import { markMessageUnread } from "@/actions/mail";
import { dateTime } from "@/lib/format";

const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

export default async function Message({ searchParams }: { searchParams: Promise<{ acc?: string; folder?: string; uid?: string; images?: string }> }) {
  const user = await requireUser("inbox");
  const sp = await searchParams;
  const acc = await mailAccountFor(user, sp.acc ?? "");
  if (!acc) notFound();
  const folder = sp.folder ?? "INBOX";
  const m = await readMessage(acc, folder, Number(sp.uid));
  if (!m) notFound();
  const images = sp.images === "1";
  // email HTML is untrusted: it renders in a sandboxed frame with no scripts, and remote images stay blocked until you allow them
  const csp = `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: cid:${images ? " https: http:" : ""}; form-action 'none'; base-uri 'none';`;
  const doc = m.html
    ? `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>body{font-family:-apple-system,Segoe UI,sans-serif;font-size:14px;color:#111;background:#fff;margin:16px;word-wrap:break-word}</style></head><body>${m.html.replace(/<\s*\/?\s*(meta|base|link|script|iframe|frame|object|embed|form)\b[^>]*>/gi, "")}</body></html>`
    : null;
  const quoted = `\n\n\nOn ${dateTime(m.date)}, ${m.from} wrote:\n` + m.text.split("\n").slice(0, 60).map((l) => `> ${l}`).join("\n");
  const refs = [...(Array.isArray(m.references) ? m.references : m.references ? [m.references] : []), m.messageId].filter(Boolean).join(" ");
  const base = `/inbox/message?acc=${acc.id}&folder=${encodeURIComponent(folder)}&uid=${m.uid}`;
  const [signatures, canTrack, opened] = await Promise.all([
    db.select({ id: t.mailSignatures.id, name: t.mailSignatures.name }).from(t.mailSignatures).where(eq(t.mailSignatures.userId, user.id)).orderBy(t.mailSignatures.name),
    trackBase().then(Boolean),
    opensFor(acc.id, [m.messageId]),
  ]);
  const o = m.messageId ? opened.get(m.messageId) : undefined;

  return (
    <>
      <div className="row between" style={{ marginBottom: 16 }}>
        <Link href={`/inbox?src=${acc.id}&folder=${encodeURIComponent(folder)}`} className="btn ghost"><ArrowLeft /> Back</Link>
        <div className="row wrap">
          <span className={`pill ${acc.scope === "BUSINESS" ? "violet" : "cyan"}`} title="The mailbox this message is in">{acc.scope === "BUSINESS" ? <Briefcase size={11} /> : <Lock size={11} />} {acc.email}</span>
          {o && (o.opens > 0
            ? <span className="pill green"><Eye size={11} /> opened {dateTime(o.firstOpenAt)}{o.opens > 1 ? `, ${o.opens} times, last ${dateTime(o.lastOpenAt)}` : ""}</span>
            : <span className="pill"><EyeOff size={11} /> not opened yet</span>)}
          {m.html && !images && <Link href={`${base}&images=1`} className="btn sm"><ImageIcon /> Show images</Link>}
          <form action={markMessageUnread}><input type="hidden" name="acc" value={acc.id} /><input type="hidden" name="folder" value={folder} /><input type="hidden" name="uid" value={m.uid} />
            <button className="btn sm" title="Puts the unread mark back and returns to the list"><MailWarning /> Mark as unread</button></form>
        </div>
      </div>
      <div className="grid g3">
        <div className="card span2" style={{ minWidth: 0 }}>
          <h1 className="h1" style={{ fontSize: 26 }}>{m.subject}</h1>
          <dl className="kv" style={{ margin: "12px 0" }}>
            <dt>From</dt><dd>{m.from}</dd>
            <dt>To</dt><dd>{m.to}</dd>
            {m.cc && <><dt>Cc</dt><dd>{m.cc}</dd></>}
            <dt>Date</dt><dd>{dateTime(m.date)}</dd>
          </dl>
          {m.attachments.length > 0 && (
            <div className="row wrap" style={{ marginBottom: 12 }}>
              {m.attachments.map((a) => (
                <a key={a.index} className="pill" href={`/api/mail/attachment?acc=${acc.id}&folder=${encodeURIComponent(folder)}&uid=${m.uid}&i=${a.index}`}>
                  <Paperclip size={12} /> {a.filename} <span className="faint">{kb(a.size)}</span>
                </a>
              ))}
            </div>
          )}
          {doc ? <iframe sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={doc} style={{ width: "100%", height: "70vh", border: 0, borderRadius: 12, background: "#fff" }} title="Email" />
            : <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", margin: 0 }}>{m.text}</pre>}
        </div>
        <div className="card">
          <div className="card-head"><span className="h2">Reply</span></div>
          <ComposeForm accountId={acc.id} from={acc.email} to={m.fromAddress} subject={m.subject.startsWith("Re:") ? m.subject : `Re: ${m.subject}`}
            body={quoted} inReplyTo={m.messageId ?? undefined} references={refs || undefined} compact
            signatures={signatures} hasDefaultSignature={!!acc.signature?.trim()} canTrack={canTrack} />
        </div>
      </div>
    </>
  );
}
