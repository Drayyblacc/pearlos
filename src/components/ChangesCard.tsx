"use client";
import { useActionState } from "react";
import { Check, X, GitPullRequest } from "lucide-react";
import { decideChange, type ChangeState } from "@/actions/changes";

type Row = { id: string; entity: string; op: string; label: string; status: string; by: string; at: string; note: string | null; changes: { field: string; label: string; from: string; to: string }[] };
const VERB: Record<string, string> = { update: "Change", create: "Add", delete: "Delete" };

/** Changes to clients and plans asked for by colleagues. The owner approves or rejects; everyone else sees how theirs are doing. */
export function ChangesCard({ rows, owner }: { rows: Row[]; owner: boolean }) {
  const [state, act, busy] = useActionState<ChangeState, FormData>(decideChange, undefined);
  if (!rows.length && !state) return null;
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-head"><span className="card-title"><GitPullRequest /> {owner ? "Changes waiting for you" : "Changes you asked for"}</span><span className="muted">{owner ? "Nothing changes, here or in the client app, until you approve" : "The owner approves changes to clients and plans"}</span></div>
      {state?.error && <div className="flash">{state.error}</div>}
      {state?.ok && <div className="flash ok">{state.ok}</div>}
      {rows.length === 0 && <div className="empty">Nothing waiting.</div>}
      {rows.map((r) => (
        <div key={r.id} style={{ padding: "10px 0", borderTop: "1px solid var(--line)" }}>
          <div className="row between" style={{ gap: 10, alignItems: "flex-start" }}>
            <div style={{ minWidth: 0 }}>
              <b>{VERB[r.op] ?? r.op} {r.entity}: {r.label}</b>{!owner && <span className={`pill ${r.status === "approved" ? "green" : r.status === "rejected" ? "" : "amber"}`} style={{ marginLeft: 6 }}>{r.status}</span>}
              <div className="faint" style={{ fontSize: 12 }}>{owner ? `Asked by ${r.by}, ` : ""}{new Date(r.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}{r.note ? ` · ${r.note}` : ""}</div>
              {r.op === "delete" && <div style={{ fontSize: 13, marginTop: 4, color: "var(--red)" }}>This {r.entity} would be deleted{r.entity === "client" ? ", with its projects, invoices, plans and files" : ""}. That cannot be undone.</div>}
              {r.changes.length > 0 && (
                <table className="table" style={{ marginTop: 6, fontSize: 13 }}><tbody>{r.changes.map((c) => (
                  <tr key={c.field}><td style={{ width: 190 }} className="muted">{c.label}</td>{r.op === "update" && <td style={{ textDecoration: "line-through", opacity: 0.6 }}>{c.from}</td>}<td><b>{c.to}</b></td></tr>
                ))}</tbody></table>
              )}
            </div>
            {owner && r.status === "waiting" && (
              <form className="row" style={{ gap: 6, flexShrink: 0 }}>
                <input type="hidden" name="id" value={r.id} />
                <input className="input" name="note" placeholder="Note (optional)" style={{ width: 150 }} />
                {/* which button was pressed is set here, not left to the browser to pass along */}
                <button className="btn sm primary" formAction={(fd) => { fd.set("do", "approve"); act(fd); }} disabled={busy}><Check /> Approve</button>
                <button className="btn sm" formAction={(fd) => { fd.set("do", "reject"); act(fd); }} disabled={busy}><X /> Reject</button>
              </form>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
