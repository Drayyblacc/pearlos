"use client";
import { useActionState } from "react";
import { RefreshCw, Save } from "lucide-react";
import { checkUpdateNow, saveHeartbeat } from "@/actions/system";

const Note = ({ s }: { s: { ok?: string; error?: string } }) => (
  <>
    {s.ok && <div className="faint" style={{ fontSize: 12.5, marginTop: 8, color: "var(--green)" }}>{s.ok}</div>}
    {s.error && <div className="faint" style={{ fontSize: 12.5, marginTop: 8, color: "var(--red)" }}>{s.error}</div>}
  </>
);

export function HeartbeatForm({ url }: { url: string }) {
  const [state, action, busy] = useActionState(saveHeartbeat, {});
  return (
    <>
      <form action={action} className="row wrap" style={{ alignItems: "flex-end", gap: 10 }}>
        <div className="field" style={{ flex: 1, minWidth: 280, margin: 0 }}>
          <label>Ping address from the watcher (leave empty to switch off)</label>
          <input className="input mono" name="heartbeat_url" defaultValue={url} placeholder="https://hc-ping.com/your-check-id" autoComplete="off" spellCheck={false} />
        </div>
        <button className="btn" disabled={busy}><Save /> {busy ? "Testing" : "Save and test"}</button>
      </form>
      <Note s={state} />
    </>
  );
}

export function UpdateCheck() {
  const [state, action, busy] = useActionState(checkUpdateNow, {});
  return (
    <>
      <form action={action}><button className="btn" disabled={busy}><RefreshCw /> {busy ? "Checking" : "Check for updates now"}</button></form>
      <Note s={state} />
    </>
  );
}
