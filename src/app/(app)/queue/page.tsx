import Link from "next/link";
import { ChangesCard } from "@/components/ChangesCard";
import { CollectionsCard } from "@/components/DirectDebit";
import { collectionsFor } from "@/lib/directdebit";
import { changesFor } from "@/lib/changes";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { RefreshCw, Mail, Globe, Receipt, BellRing, ShieldAlert, ListPlus, X, Undo2, LifeBuoy, MessagesSquare, FileBarChart } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { canOpen } from "@/lib/permissions";
import { getSettings } from "@/lib/settings";
import { PageHead, Status } from "@/components/ui";
import { QueueEditor } from "@/components/QueueEditor";
import { checkInboxNow, setStatus, taskFromItem } from "@/actions/queue";
import { ago, dateTime } from "@/lib/format";
import { Act } from "@/components/Act";
import { myMailAccounts, queueVisibleTo } from "@/lib/mail";

const SRC = { email: Mail, website: Globe, invoice: Receipt, reminder: BellRing, report: FileBarChart, app_query: LifeBuoy, app_chat: MessagesSquare } as const;
const TABS = [["waiting", "Waiting"], ["sent", "Sent"], ["dismissed", "Dismissed"], ["spam", "Spam"]] as const;

export default async function Queue({ searchParams }: { searchParams: Promise<{ tab?: string; id?: string }> }) {
  const user = await requireUser("queue");
  const sp = await searchParams;
  const tab = sp.tab ?? "waiting";
  const where = tab === "sent" ? eq(t.queueItems.status, "sent")
    : tab === "dismissed" ? eq(t.queueItems.status, "dismissed")
    : tab === "spam" ? and(eq(t.queueItems.spam, true), inArray(t.queueItems.status, ["new", "drafted"]))
    : and(eq(t.queueItems.spam, false), inArray(t.queueItems.status, ["new", "drafted"]));
  const mine = await queueVisibleTo(user); // email only from mailboxes this person can open
  const items = await db.select({ q: t.queueItems, client: t.clients.name }).from(t.queueItems).leftJoin(t.clients, eq(t.clients.id, t.queueItems.clientId))
    .where(and(where, mine)).orderBy(tab === "waiting" ? sql`case ${t.queueItems.urgency} when 'high' then 0 when 'normal' then 1 else 2 end` : desc(t.queueItems.receivedAt), desc(t.queueItems.receivedAt)).limit(100);
  const [counts] = await db.select({
    waiting: sql<number>`count(*) filter (where spam = false and status in ('new','drafted'))::int`,
    spam: sql<number>`count(*) filter (where spam = true and status in ('new','drafted'))::int`,
  }).from(t.queueItems).where(mine);
  const [routine] = await db.select().from(t.routines).where(eq(t.routines.key, "inbox_check"));
  const sel = sp.id ? (await db.select({ q: t.queueItems, client: t.clients }).from(t.queueItems).leftJoin(t.clients, eq(t.clients.id, t.queueItems.clientId)).where(and(eq(t.queueItems.id, sp.id), mine)))[0] : items[0] ? { q: items[0].q, client: null } : undefined;
  const boxes = (await myMailAccounts(user)).map((a) => ({ id: a.id, email: a.email, signature: a.signature }));
  const s = await getSettings();
  const watched = (await myMailAccounts(user)).filter((a) => a.watch);
  const href = (extra: Record<string, string>) => "/queue?" + new URLSearchParams({ tab, ...extra }).toString();

  return (
    <>
      <PageHead eyebrow="Inbox agent" title="Approvals" sub={`Nothing is sent until you approve it. ${watched.length ? `Watching ${watched.map((w) => w.email).join(", ")}.` : "No mailbox is watched yet: turn it on in Inbox, Add or manage."}`}>
        <span className="faint" style={{ fontSize: 12 }}>{routine?.lastRunAt ? `Last check ${ago(routine.lastRunAt)}${routine.lastStatus === "error" ? " (failed)" : ""}` : "Not checked yet"}</span>
        <form action={checkInboxNow}><button className="btn"><RefreshCw /> Check now</button></form>
      </PageHead>
      <ChangesCard rows={await changesFor(user)} owner={user.role === "OWNER"} />
      {canOpen(user, "finance") && <CollectionsCard rows={await collectionsFor()} owner={user.role === "OWNER"} />}
      {routine?.lastStatus === "error" && <div className="flash">Last inbox check failed: {routine.lastResult}</div>}
      <div className="seg" style={{ marginBottom: 16 }}>
        {TABS.map(([k, l]) => <Link key={k} href={`/queue?tab=${k}`} className={tab === k ? "on" : ""}>{l}{k === "waiting" && counts.waiting ? ` (${counts.waiting})` : ""}{k === "spam" && counts.spam ? ` (${counts.spam})` : ""}</Link>)}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "360px 1fr", gap: 16, alignItems: "start" }}>
        <div className="card flat" style={{ padding: 8 }}>
          {items.length === 0 && <div className="empty">{tab === "waiting" ? "All clear. Nothing waiting." : "Nothing here."}</div>}
          {items.map(({ q, client }) => {
            const Icon = SRC[q.source as keyof typeof SRC] ?? Mail;
            return (
              <Link key={q.id} href={href({ id: q.id })} className={`chat-link ${sel?.q.id === q.id ? "active" : ""}`} style={{ whiteSpace: "normal", padding: "10px 12px", marginBottom: 4 }}>
                <div className="row between" style={{ gap: 8 }}>
                  <span style={{ fontWeight: q.status === "new" ? 650 : 550, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}><Icon size={12} style={{ marginRight: 6 }} />{client ?? q.fromName ?? q.fromEmail}</span>
                  <span className="faint" style={{ fontSize: 11, whiteSpace: "nowrap" }}>{ago(q.receivedAt)}</span>
                </div>
                <div style={{ fontSize: 12.5, marginTop: 3 }}>{q.summary || q.subject}</div>
                <div className="row wrap" style={{ gap: 5, marginTop: 6 }}>
                  {q.urgency === "high" && <span className="pill red">urgent</span>}
                  {q.category && <span className="pill">{q.category}</span>}
                  {q.status === "new" && !q.error && <span className="pill amber">sorting</span>}
                  {q.error && <span className="pill red">needs attention</span>}
                </div>
              </Link>
            );
          })}
        </div>
        {sel ? (
          <div className="stack">
            <div className="card">
              <div className="row between" style={{ alignItems: "flex-start" }}>
                <div>
                  <div className="eyebrow">{({ website: "Website enquiry", email: "Email", invoice: "Invoice ready to send", report: "Monthly report ready to send", reminder: "Payment reminder", app_query: "Client query, from the client app", app_chat: "Client message, from the client app", agreement: "Agreement to sign", prospect: "Outreach", followup: "Follow up" } as Record<string, string>)[sel.q.source] ?? "Message"} · {dateTime(sel.q.receivedAt)}</div>
                  <h2 className="h2" style={{ fontSize: 20, margin: "6px 0" }}>{sel.q.subject}</h2>
                  <div className="muted">{sel.q.fromName} &lt;{sel.q.fromEmail}&gt; {sel.client && <> · <Link href={`/clients/${sel.client.id}`} style={{ textDecoration: "underline" }}>{sel.client.name}</Link> <Status value={sel.client.status} /></>}</div>
                </div>
                <div className="row wrap" style={{ gap: 6 }}>
                  {sel.q.status !== "sent" && <form action={taskFromItem}><input type="hidden" name="id" value={sel.q.id} /><button className="btn sm"><ListPlus /> Task</button></form>}
                  {sel.q.status !== "sent" && (sel.q.spam
                    ? <Act action={setStatus} fields={{ id: sel.q.id, status: "drafted", spam: "0" }} className="btn sm"><Undo2 /> Not spam</Act>
                    : <Act action={setStatus} fields={{ id: sel.q.id, status: "drafted", spam: "1" }} className="btn sm"><ShieldAlert /> Spam</Act>)}
                  {sel.q.status === "dismissed"
                    ? <Act action={setStatus} fields={{ id: sel.q.id, status: "drafted" }} className="btn sm"><Undo2 /> Restore</Act>
                    : sel.q.status !== "sent" && <Act action={setStatus} fields={{ id: sel.q.id, status: "dismissed" }} className="btn sm"><X /> Dismiss</Act>}
                </div>
              </div>
              {sel.q.summary && <div className="flash ok" style={{ marginTop: 12, marginBottom: 0 }}>{sel.q.summary}{sel.q.aiModel ? <span className="faint"> · sorted by {sel.q.aiModel}</span> : null}</div>}
              {sel.q.error && <div className="flash" style={{ marginTop: 12, marginBottom: 0 }}>{sel.q.error} <Act action={setStatus} fields={{ id: sel.q.id, status: "new" }} className="btn sm" style={{ marginLeft: 8 }}>Try again</Act></div>}
              <div className="divider" />
              <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", margin: 0, maxHeight: 320, overflowY: "auto", color: "var(--muted)" }}>{sel.q.body}</pre>
            </div>
            <div className="card">
              <div className="card-head"><span className="h2">{sel.q.status === "sent" ? "Sent reply" : "Drafted reply"}</span>{sel.q.status === "sent" && sel.q.handledAt && <span className="faint">sent {dateTime(sel.q.handledAt)}</span>}</div>
              <QueueEditor item={sel.q} boxes={boxes} defaultBoxId={sel.q.mailAccountId ?? s.agent.defaultSendAccountId ?? boxes[0]?.id ?? ""} />
            </div>
          </div>
        ) : <div className="card empty">Select an item.</div>}
      </div>
    </>
  );
}
