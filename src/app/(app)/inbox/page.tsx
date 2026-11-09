import { Mail, Unlink } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { googleConfigured, googleFor } from "@/lib/google";
import { PageHead } from "@/components/ui";
import { GoogleConnect } from "@/components/GoogleConnect";
import { disconnectGoogle, sendEmail } from "@/actions/google";
import { dateTime } from "@/lib/format";

type Row = { id: string; threadId: string; from: string; subject: string; date: string; snippet: string; unread: boolean };

export default async function Inbox({ searchParams }: { searchParams: Promise<{ q?: string; error?: string }> }) {
  const user = await requireUser("inbox");
  const { q, error } = await searchParams;
  const g = await googleFor(user.id);
  if (!g) return (<><PageHead eyebrow="Mail" title="Inbox" />{error && <div className="flash">Google connection failed ({error}).</div>}<GoogleConnect configured={googleConfigured()} what="inbox" /></>);
  let rows: Row[] = [];
  let failed = "";
  try {
    const list = await g.gmail.users.messages.list({ userId: "me", maxResults: 30, q: q || "in:inbox" });
    rows = await Promise.all((list.data.messages ?? []).map(async (m) => {
      const r = await g.gmail.users.messages.get({ userId: "me", id: m.id!, format: "metadata", metadataHeaders: ["From", "Subject", "Date"] });
      const h = (n: string) => r.data.payload?.headers?.find((x) => x.name === n)?.value ?? "";
      return { id: m.id!, threadId: r.data.threadId!, from: h("From"), subject: h("Subject"), date: h("Date"), snippet: r.data.snippet ?? "", unread: !!r.data.labelIds?.includes("UNREAD") };
    }));
  } catch (e) { failed = (e as Error).message; }
  return (
    <>
      <PageHead eyebrow={g.email} title="Inbox">
        <form className="row"><input className="input" name="q" defaultValue={q} placeholder="Gmail search, e.g. from:client is:unread" style={{ width: 280 }} /><button className="btn">Search</button></form>
        <form action={disconnectGoogle}><button className="btn ghost"><Unlink /> Disconnect</button></form>
      </PageHead>
      {failed && <div className="flash">Could not load mail: {failed}</div>}
      <div className="grid g3">
        <div className="card flat span2" style={{ padding: 6 }}>
          <table className="table"><tbody>
            {rows.length === 0 && <tr><td className="empty">No messages.</td></tr>}
            {rows.map((r) => (
              <tr key={r.id}>
                <td style={{ width: 200, fontWeight: r.unread ? 650 : 400 }}>{r.from.replace(/<.*>/, "").trim()}</td>
                <td><a href={`https://mail.google.com/mail/u/0/#inbox/${r.threadId}`} target="_blank" rel="noreferrer" style={{ fontWeight: r.unread ? 650 : 400 }}>{r.subject || "(no subject)"}</a><div className="faint" style={{ fontSize: 12 }}>{r.snippet.slice(0, 120)}</div></td>
                <td className="faint" style={{ whiteSpace: "nowrap", fontSize: 12 }}>{dateTime(r.date)}</td>
              </tr>
            ))}
          </tbody></table>
        </div>
        <div className="card">
          <div className="card-head"><span className="card-title"><Mail /> New email</span></div>
          <form action={sendEmail} className="stack">
            <input className="input" name="to" type="email" placeholder="To" required />
            <input className="input" name="subject" placeholder="Subject" />
            <textarea className="textarea" name="body" placeholder="Message" style={{ minHeight: 160 }} />
            <button className="btn primary">Send from {g.email}</button>
            <span className="faint" style={{ fontSize: 12 }}>Sent mail is recorded in the activity log.</span>
          </form>
        </div>
      </div>
    </>
  );
}
