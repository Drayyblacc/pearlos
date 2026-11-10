"use client";
import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Check, RefreshCw, ShieldBan, Trash2, PowerOff, Undo2 } from "lucide-react";
import { approve, approveOwnBackup, requestChange, scanNow } from "@/actions/maintenance";

/** Reloads the page every few seconds while something is running, so progress shows without pressing anything. */
export function AutoRefresh({ every = 5000 }: { every?: number }) {
  const router = useRouter();
  useEffect(() => { const i = setInterval(() => router.refresh(), every); return () => clearInterval(i); }, [router, every]);
  return null;
}
const Msg = ({ s }: { s: { ok?: string; error?: string } }) => s.ok ? <span style={{ color: "var(--green)", fontSize: 12.5 }}>{s.ok}</span> : s.error ? <span style={{ color: "var(--red)", fontSize: 12.5 }}>{s.error}</span> : null;

export function ApproveButton({ id, needsBackup }: { id: string; needsBackup: boolean }) {
  const [s, action, busy] = useActionState(approve, {});
  return <form action={action} className="row wrap" style={{ gap: 8 }}><input type="hidden" name="id" value={id} /><button className="btn primary sm" disabled={busy}><Check /> {busy ? "Starting" : needsBackup ? "Approve: back up, then do it" : "Approve and do it"}</button><Msg s={s} /></form>;
}
export function OwnBackupForm({ id }: { id: string }) {
  const [s, action, busy] = useActionState(approveOwnBackup, {});
  return (
    <form action={action} className="stack" style={{ gap: 8, marginTop: 8 }}>
      <input type="hidden" name="id" value={id} />
      <label className="check" style={{ fontSize: 13 }}><input type="checkbox" name="confirm" /> I have taken my own backup of this site and want the change made without one from Pearl OS</label>
      <div className="row wrap" style={{ gap: 8 }}><button className="btn sm" disabled={busy}>{busy ? "Starting" : "Run it on my own backup"}</button><Msg s={s} /></div>
    </form>
  );
}
export function ScanAll() {
  const [s, action, busy] = useActionState(scanNow, {});
  return <form action={action} className="row wrap" style={{ gap: 8 }}><button className="btn" disabled={busy}><RefreshCw /> {busy ? "Starting" : "Check every site now"}</button><Msg s={s} /></form>;
}
const ICON = { block_ip: ShieldBan, unblock_ip: Undo2, plugin_off: PowerOff, plugin_remove: Trash2, theme_remove: Trash2 } as const;
/** A small button on a hosting page that asks for one change (block an address, remove a plugin). */
export function AskChange({ kind, packageId, site, value, label }: { kind: keyof typeof ICON; packageId: string; site: string; value: string; label: string }) {
  const [s, action, busy] = useActionState(requestChange, {});
  const Icon = ICON[kind];
  return (
    <form action={action} style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <input type="hidden" name="kind" value={kind} /><input type="hidden" name="packageId" value={packageId} /><input type="hidden" name="site" value={site} /><input type="hidden" name="value" value={value} />
      {!s.ok && <button className="btn sm" disabled={busy}><Icon /> {busy ? "Sending" : label}</button>}<Msg s={s} />
    </form>
  );
}
