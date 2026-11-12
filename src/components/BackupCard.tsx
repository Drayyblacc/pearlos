"use client";
import { useActionState } from "react";
import { DatabaseBackup, Save } from "lucide-react";
import { backupNow, saveBackupTarget } from "@/actions/backup";

type Item = { name: string; size: string; when: string };

export function BackupCard({ copyTo, items, last, lastOk, folder }: { copyTo: string; items: Item[]; last: string; lastOk: boolean; folder: string }) {
  const [saved, save, saving] = useActionState(saveBackupTarget, {});
  const [ran, run, running] = useActionState(backupNow, {});
  const note = (s: { ok?: string; error?: string }) => (
    <>
      {s.ok && <div className="faint" style={{ fontSize: 12.5, marginTop: 8, color: "var(--green)" }}>{s.ok}</div>}
      {s.error && <div className="faint" style={{ fontSize: 12.5, marginTop: 8, color: "var(--red)" }}>{s.error}</div>}
    </>
  );
  return (
    <div className="stack">
      <p className="muted" style={{ fontSize: 13.5, margin: 0 }}>
        Every night at 03:15 the whole database is saved to one file in <span className="mono">{folder}</span>. Two weeks are kept. A copy on a second computer protects you if this one&apos;s disk fails.
      </p>
      {last && <div className="faint" style={{ fontSize: 12.5, color: lastOk ? undefined : "var(--red)" }}>Last run: {last}</div>}
      <form action={save} className="row wrap" style={{ alignItems: "flex-end", gap: 10 }}>
        <div className="field" style={{ flex: 1, minWidth: 260, margin: 0 }}>
          <label>Also copy each backup to (optional)</label>
          <input className="input mono" name="copy_to" defaultValue={copyTo} placeholder="dereck@dereckserver.local:pearlbackups" autoComplete="off" spellCheck={false} />
        </div>
        <button className="btn" disabled={saving}><Save /> {saving ? "Saving" : "Save"}</button>
      </form>
      {note(saved)}
      <form action={run}><button className="btn" disabled={running}><DatabaseBackup /> {running ? "Backing up" : "Back up now"}</button></form>
      {note(ran)}
      {items.length > 0 && (
        <table className="table">
          <thead><tr><th>Backup</th><th>Size</th><th>Made</th></tr></thead>
          <tbody>{items.map((b) => <tr key={b.name}><td className="mono" style={{ fontSize: 12.5 }}>{b.name}</td><td className="muted">{b.size}</td><td className="muted">{b.when}</td></tr>)}</tbody>
        </table>
      )}
    </div>
  );
}
