"use client";
import { useActionState } from "react";
import { DownloadCloud, RefreshCw, UserPlus } from "lucide-react";
import { importStaff, type StaffImportState } from "@/actions/clientapp";

const WHAT: Record<string, string> = { have: "Already here", create: "New account", skip: "Left out" };

/** Shows the staff logins in the client app and makes Pearl OS accounts for the ones ticked. */
export function StaffImportForm() {
  const [state, run, busy] = useActionState<StaffImportState, FormData>(importStaff, undefined);
  const staff = state?.staff;
  const todo = staff ? staff.filter((s) => s.action === "create").length : 0;
  return (
    <div className="stack" style={{ gap: 14 }}>
      {state?.error && <div className="flash">{state.error}</div>}
      {state?.ok && <div className="flash ok">{state.ok}</div>}
      {state?.problems && state.problems.length > 0 && <div className="flash">{state.problems.join(" · ")}</div>}
      <form action={run}><button className="btn" disabled={busy}>{staff ? <RefreshCw /> : <DownloadCloud />} {busy ? "Working..." : staff ? "Read the client app again" : "Read staff from the client app"}</button></form>
      {staff && (
        <form action={run} className="stack" style={{ gap: 12 }}>
          <input type="hidden" name="step" value="confirm" />
          <table className="table">
            <thead><tr><th style={{ width: 34 }}></th><th>Name</th><th>In the client app</th><th>What happens</th></tr></thead>
            <tbody>{staff.map((s) => (
              <tr key={s.appId}>
                <td>{s.action === "create" && <input type="checkbox" name="staff" value={s.appId} defaultChecked={s.pick} aria-label={`Add ${s.name}`} />}</td>
                <td><b>{s.name}</b><div className="faint" style={{ fontSize: 12 }}>{s.email || "no email"}</div></td>
                <td>{s.jobTitle ?? s.appRole}{s.jobTitle && <div className="faint" style={{ fontSize: 12 }}>{s.appRole}</div>}</td>
                <td><span className={`pill ${s.action === "create" ? "green" : ""}`}>{WHAT[s.action]}</span><div className="faint" style={{ fontSize: 12, marginTop: 3 }}>{s.why}</div></td>
              </tr>
            ))}</tbody>
          </table>
          {todo > 0 ? (
            <>
              {state?.canEmail
                ? <label className="check"><input type="checkbox" name="email_links" defaultChecked /> Email each person a link to choose their own password</label>
                : <div className="flash">No link can be emailed yet, because Pearl OS has no mailbox to send from or does not know its own address. Accounts can still be made: open each person afterwards and press Reset password to get a password to pass on.</div>}
              <div className="row"><button className="btn primary" disabled={busy}><UserPlus /> {busy ? "Adding..." : "Add the people ticked"}</button><span className="faint" style={{ fontSize: 12.5 }}>Everyone comes in as a member with Clients, Projects and AI chat. Change that on their own page afterwards. Passwords are never copied from the client app.</span></div>
            </>
          ) : <div className="faint">Every member of staff in the client app already has an account here, or cannot be brought in.</div>}
        </form>
      )}
    </div>
  );
}
