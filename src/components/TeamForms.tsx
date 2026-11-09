"use client";
import { useActionState } from "react";
import { KeyRound, UserPlus } from "lucide-react";
import { inviteMember, resetPassword, changeOwnPassword, type TeamState } from "@/actions/team";

const MODS: [string, string][] = [["clients", "Clients"], ["projects", "Projects and tasks"], ["finance", "Invoices and finance"], ["ai", "AI chat"], ["memory", "Memory"], ["inbox", "Inbox"], ["calendar", "Calendar"]];

function Created({ s }: { s: TeamState }) {
  if (!s?.created) return null;
  return (
    <div className="flash ok">
      Share these sign in details with them privately. The password is shown once only.<br />
      <span className="mono">{s.created.email}</span> / <span className="mono">{s.created.password}</span>
    </div>
  );
}

export function InviteForm({ isOwner }: { isOwner: boolean }) {
  const [state, action, pending] = useActionState<TeamState, FormData>(inviteMember, undefined);
  return (
    <form action={action} className="stack">
      {state?.error && <div className="flash">{state.error}</div>}
      <Created s={state} />
      <div className="form-grid">
        <div className="field"><label>Name</label><input className="input" name="name" required /></div>
        <div className="field"><label>Email</label><input className="input" name="email" type="email" required /></div>
        <div className="field"><label>Role</label>
          <select className="select" name="role" defaultValue="MEMBER">
            <option value="MEMBER">Member: only the areas you tick</option>
            {isOwner && <option value="ADMIN">Admin: all areas, manages members</option>}
          </select>
        </div>
      </div>
      <div className="field"><label>Areas a member can open</label>
        <div className="row wrap">{MODS.map(([k, l]) => <label key={k} className="check"><input type="checkbox" name={`mod_${k}`} defaultChecked={["clients", "projects", "ai"].includes(k)} /> {l}</label>)}</div>
      </div>
      <div><button className="btn primary" disabled={pending}><UserPlus /> Add to team</button></div>
    </form>
  );
}

export function ResetPasswordForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState<TeamState, FormData>(resetPassword, undefined);
  return (
    <form action={action} className="stack">
      <Created s={state} />
      <input type="hidden" name="id" value={id} />
      <div><button className="btn" disabled={pending}><KeyRound /> Reset password</button></div>
    </form>
  );
}

export function OwnPasswordForm() {
  const [state, action, pending] = useActionState<TeamState, FormData>(changeOwnPassword, undefined);
  return (
    <form action={action} className="row">
      {state?.error && <div className="flash">{state.error}</div>}
      <input className="input" name="password" type="password" placeholder="New password" minLength={10} required />
      <button className="btn" disabled={pending}>Change my password</button>
    </form>
  );
}

export { MODS };
