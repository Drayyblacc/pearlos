"use client";
import { useActionState } from "react";
import { ScanSearch } from "lucide-react";
import { malwareScan } from "@/actions/hosting";

export function ScanButton({ id, name }: { id: string; name: string }) {
  const [state, action, busy] = useActionState(malwareScan, {});
  return (
    <form action={action} style={{ marginBottom: 12 }}>
      <input type="hidden" name="id" value={id} /><input type="hidden" name="name" value={name} />
      <button className="btn sm" disabled={busy}><ScanSearch /> {busy ? "Asking 20i" : "Start a new malware scan"}</button>
      {state.ok && <div className="faint" style={{ fontSize: 12.5, marginTop: 8, color: "var(--green)" }}>{state.ok}</div>}
      {state.error && <div className="faint" style={{ fontSize: 12.5, marginTop: 8, color: "var(--red)" }}>{state.error}</div>}
    </form>
  );
}
