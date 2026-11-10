import Link from "next/link";
import { desc, eq, inArray, isNotNull, and } from "drizzle-orm";
import { Mail, Phone, Ban, KanbanSquare, Globe, Settings2 } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { PageHead } from "@/components/ui";
import { FindNow } from "@/components/ProspectBits";
import { prospectAction, saveProspecting } from "@/actions/sales";
import { ago } from "@/lib/format";
import { Act } from "@/components/Act";

const TABS = [["new", "To review"], ["calls", "Call list"], ["contacted", "Contacted"], ["no", "Do not contact"]] as const;

export default async function Prospects({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await requireUser("sales");
  const { tab = "new" } = await searchParams;
  const s = await getSettings();
  const where = tab === "calls" ? and(inArray(t.prospects.status, ["new", "queued", "contacted"]), isNotNull(t.prospects.phone))
    : tab === "contacted" ? inArray(t.prospects.status, ["queued", "contacted", "called", "converted"])
    : tab === "no" ? eq(t.prospects.status, "not_interested") : eq(t.prospects.status, "new");
  const rows = await db.select().from(t.prospects).where(where).orderBy(desc(t.prospects.score), desc(t.prospects.createdAt)).limit(150);
  const tone = (n: number | null) => (n == null ? "" : n >= 8 ? "green" : n >= 5 ? "amber" : "");
  return (
    <>
      <PageHead eyebrow="Sales" title="Prospects" sub="Businesses the prospecting agent found, scored and drafted an approach for. Nothing is sent until you approve it." >
        <Link href="/pipeline" className="btn">Pipeline</Link>
      </PageHead>
      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card"><div className="card-head"><span className="h2">Find new prospects</span></div>
          {s.prospecting.queries.length ? <FindNow queries={s.prospecting.queries} /> : <p className="muted" style={{ margin: 0 }}>Add at least one search on the right first, for example &quot;home care agency Leeds&quot;.</p>}
          <p className="faint" style={{ fontSize: 12, marginBottom: 0 }}>Also runs every morning (Routines). Needs a web search key in Settings, Connections.</p>
        </div>
        <details className="card" open={!s.prospecting.queries.length}>
          <summary className="h2" style={{ cursor: "pointer" }}><Settings2 size={15} /> Who to look for</summary>
          <form action={saveProspecting} className="stack" style={{ gap: 10, marginTop: 12 }}>
            <div className="field"><label>Searches, one per line</label><textarea className="textarea" name="queries" defaultValue={s.prospecting.queries.join("\n")} placeholder={"home care agency Leeds\ndomiciliary care West Yorkshire\nplumber Bradford"} /></div>
            <div className="field"><label>What you offer (the agent pitches this)</label><textarea className="textarea" name="offer" defaultValue={s.prospecting.offer} style={{ minHeight: 70 }} /></div>
            <div className="row wrap">
              <div className="field" style={{ flex: "0 1 140px" }}><label>New per run</label><input className="input" name="perRun" type="number" min={1} max={20} defaultValue={s.prospecting.perRun} /></div>
              <div className="field" style={{ flex: "1 1 220px" }}><label>Never include (domains, one per line)</label><textarea className="textarea" name="exclude" defaultValue={s.prospecting.exclude.join("\n")} style={{ minHeight: 42 }} /></div>
            </div>
            <div><button className="btn primary">Save</button></div>
          </form>
        </details>
      </div>
      <div className="seg" style={{ marginBottom: 16 }}>{TABS.map(([k, l]) => <Link key={k} href={`/prospects?tab=${k}`} className={tab === k ? "on" : ""}>{l}</Link>)}</div>
      <div className="stack">
        {rows.length === 0 && <div className="card empty">Nothing here yet.</div>}
        {rows.map((p) => {
          const weak = ((p.checks as { weaknesses?: string[] } | null)?.weaknesses ?? []);
          return (
            <div key={p.id} className="card">
              <div className="row between wrap" style={{ alignItems: "flex-start" }}>
                <div style={{ flex: "1 1 420px", minWidth: 0 }}>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <span className="h2">{p.name}</span>
                    {p.score != null && <span className={`pill ${tone(p.score)}`}>{p.score}/10</span>}
                    {p.sector && <span className="pill">{p.sector}</span>}
                    {p.location && <span className="pill">{p.location}</span>}
                    <span className="faint" style={{ fontSize: 12 }}>found {ago(p.createdAt)} · &quot;{p.query}&quot;</span>
                  </div>
                  {p.website && /^https?:\/\//i.test(p.website) && <a href={p.website} target="_blank" rel="noreferrer" className="muted" style={{ fontSize: 12.5 }}><Globe size={12} /> {p.website}</a>}
                  <p style={{ margin: "8px 0" }}>{p.reason}</p>
                  {weak.length > 0 && <div className="row wrap" style={{ gap: 5 }}>{weak.map((w) => <span key={w} className="pill amber">{w}</span>)}</div>}
                  {tab === "calls" && p.callScript && <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", background: "rgba(255,255,255,.03)", padding: 10, borderRadius: 10, marginTop: 10 }}>{p.callScript}</pre>}
                  {p.notes && <div className="faint" style={{ fontSize: 12, whiteSpace: "pre-wrap", marginTop: 6 }}>{p.notes}</div>}
                </div>
                {tab !== "no" && (
                  <div className="stack" style={{ gap: 8, minWidth: 250 }}>
                    {p.phone && <a href={`tel:${p.phone.replace(/\s/g, "")}`} className="pill" style={{ fontSize: 13, alignSelf: "flex-start" }}><Phone size={12} /> {p.phone}</a>}
                    {p.status !== "contacted" && p.status !== "converted" && (
                      <form action={prospectAction} className="row" style={{ gap: 6 }}>
                        <input type="hidden" name="id" value={p.id} />
                        {!p.email && <input className="input" name="email" type="email" placeholder="Email if you know it" required />}
                        <input type="hidden" name="act" value="email" />
                        <button className="btn sm primary"><Mail /> {p.email ? `Draft email to ${p.email}` : "Draft"}</button>
                      </form>
                    )}
                    {tab === "calls" && (
                      <form action={prospectAction} className="row" style={{ gap: 6 }}>
                        <input type="hidden" name="id" value={p.id} />
                        <input className="input" name="notes" placeholder="Call notes" />
                        <input type="hidden" name="act" value="called" />
                        <button className="btn sm"><Phone /> Called</button>
                      </form>
                    )}
                    <div className="row" style={{ gap: 6 }}>
                      {p.status !== "converted" && <Act action={prospectAction} fields={{ id: p.id, act: "pipeline" }} className="btn sm"><KanbanSquare /> Add to pipeline</Act>}
                      <Act action={prospectAction} fields={{ id: p.id, act: "no" }} className="btn sm danger"><Ban /> Do not contact</Act>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
