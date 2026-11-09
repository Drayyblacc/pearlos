import Link from "next/link";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { Plus, ArrowRight, ArrowLeft, Trophy, XCircle, Clock } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { MAX_FOLLOW_UPS, OPEN_STAGES } from "@/lib/sales";
import { clientOptions } from "@/lib/queries";
import { PageHead } from "@/components/ui";
import { addDeal, moveDeal, updateDeal } from "@/actions/sales";
import { money, date } from "@/lib/format";
import { Act } from "@/components/Act";

const LABEL: Record<string, string> = { lead: "New lead", contacted: "Contacted", quoted: "Quoted", negotiating: "Negotiating", won: "Won", lost: "Lost" };

export default async function Pipeline() {
  await requireUser("sales");
  const s = await getSettings();
  const deals = await db.select({ d: t.deals, client: t.clients.name, email: t.clients.email }).from(t.deals).innerJoin(t.clients, eq(t.clients.id, t.deals.clientId))
    .where(inArray(t.deals.stage, [...OPEN_STAGES])).orderBy(desc(t.deals.updatedAt));
  const [won] = await db.select({
    n: sql<number>`count(*) filter (where stage = 'won' and closed_at > now() - interval '90 days')::int`,
    v: sql<number>`coalesce(sum(value) filter (where stage = 'won' and closed_at > now() - interval '90 days'),0)::float`,
    lost: sql<number>`count(*) filter (where stage = 'lost' and closed_at > now() - interval '90 days')::int`,
  }).from(t.deals);
  const total = deals.reduce((a, x) => a + (x.d.value ?? 0), 0);
  const clients = await clientOptions();
  const winRate = won.n + won.lost ? Math.round((won.n / (won.n + won.lost)) * 100) : null;
  return (
    <>
      <PageHead eyebrow="Sales" title="Pipeline" sub={`${deals.length} open deals worth ${money(total, s.currency)}. Won in the last 90 days: ${won.n} (${money(won.v, s.currency)})${winRate != null ? `, win rate ${winRate}%` : ""}.`}>
        <Link href="/prospects" className="btn">Prospects</Link>
      </PageHead>
      <details className="card" style={{ marginBottom: 16 }}>
        <summary className="h2" style={{ cursor: "pointer" }}><Plus size={15} /> Add a deal</summary>
        <form action={addDeal} className="row wrap" style={{ marginTop: 14 }}>
          <select className="select" name="clientId" style={{ flex: "1 1 180px" }}><option value="">New client (fill name below)</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <input className="input" name="newName" placeholder="New client name" style={{ flex: "1 1 150px" }} />
          <input className="input" name="newEmail" type="email" placeholder="Their email" style={{ flex: "1 1 170px" }} />
          <input className="input" name="title" placeholder="What is the deal, e.g. Website rebuild" required style={{ flex: "2 1 200px" }} />
          <input className="input" name="value" type="number" step="1" placeholder="Value" style={{ flex: "0 1 100px" }} />
          <select className="select" name="stage" style={{ flex: "0 1 140px" }}>{OPEN_STAGES.map((x) => <option key={x} value={x}>{LABEL[x]}</option>)}</select>
          <button className="btn primary"><Plus /> Add</button>
        </form>
      </details>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0,1fr))", gap: 14 }}>
        {OPEN_STAGES.map((stage, si) => {
          const items = deals.filter((x) => x.d.stage === stage);
          const v = items.reduce((a, x) => a + (x.d.value ?? 0), 0);
          return (
            <div key={stage} className="col">
              <div className="col-head"><span>{LABEL[stage]} · {items.length}</span><span>{v ? money(v, s.currency) : ""}</span></div>
              {items.map(({ d, client, email }) => {
                const due = d.nextFollowUpAt && d.nextFollowUpAt < new Date();
                return (
                  <div key={d.id} className="task">
                    <div className="task-title">{client}</div>
                    <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{d.title}</div>
                    <div className="row wrap" style={{ gap: 5, marginBottom: 8 }}>
                      {d.value ? <span className="pill">{money(d.value, d.currency)}</span> : null}
                      {d.source && <span className="pill">{d.source}</span>}
                      {d.nextFollowUpAt && <span className={`pill ${due ? "amber" : ""}`}><Clock size={11} /> follow-up {date(d.nextFollowUpAt)}</span>}
                      {d.followUps > 0 && <span className="pill">{d.followUps}/{MAX_FOLLOW_UPS} chased</span>}
                      {!email && <span className="pill red">no email</span>}
                    </div>
                    <div className="row between">
                      <div className="row" style={{ gap: 4 }}>
                        {si > 0 && <Act action={moveDeal} fields={{ id: d.id, stage: OPEN_STAGES[si - 1] }} className="icon-btn" title="Move back"><ArrowLeft /></Act>}
                        {si < OPEN_STAGES.length - 1 && <Act action={moveDeal} fields={{ id: d.id, stage: OPEN_STAGES[si + 1] }} className="icon-btn" title="Move forward"><ArrowRight /></Act>}
                        <Act action={moveDeal} fields={{ id: d.id, stage: "won" }} className="icon-btn" title="Won" style={{ color: "var(--green)" }}><Trophy /></Act>
                      </div>
                      <details style={{ position: "relative" }}>
                        <summary className="icon-btn" title="Lost or edit" style={{ listStyle: "none" }}><XCircle /></summary>
                        <div className="card" style={{ position: "absolute", right: 0, top: 36, zIndex: 5, width: 270, padding: 12 }}>
                          <form action={moveDeal} className="stack" style={{ gap: 6, marginBottom: 12 }}>
                            <input type="hidden" name="id" value={d.id} />
                            <input className="input" name="reason" placeholder="Why lost (price, timing, chose another)" />
                            <input type="hidden" name="stage" value="lost" />
                            <button className="btn sm danger">Mark lost</button>
                          </form>
                          <form action={updateDeal} className="stack" style={{ gap: 6 }}>
                            <input type="hidden" name="id" value={d.id} />
                            <input className="input" name="title" defaultValue={d.title} />
                            <input className="input" name="value" type="number" defaultValue={d.value ?? ""} placeholder="Value" />
                            <label className="faint" style={{ fontSize: 12 }}>Chase after this many days without a reply</label>
                            <input className="input" name="followUpDays" type="number" min={1} max={60} defaultValue={d.followUpDays} />
                            <label className="check" style={{ fontSize: 12 }}><input type="checkbox" name="pause" /> Pause follow-ups</label>
                            <textarea className="textarea" name="notes" defaultValue={d.notes ?? ""} placeholder="Notes" style={{ minHeight: 60 }} />
                            <button className="btn sm">Save</button>
                          </form>
                        </div>
                      </details>
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      <p className="faint" style={{ marginTop: 14 }}>New enquiries from the inbox agent appear as New lead. When you approve a reply the deal moves to Contacted and a follow-up is drafted if they go quiet for the set number of days, up to {MAX_FOLLOW_UPS} times. If they reply, chasing stops.</p>
    </>
  );
}
