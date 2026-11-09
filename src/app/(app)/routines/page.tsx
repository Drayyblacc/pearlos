import { Play, Save } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { ROUTINES, ensureRoutines } from "@/lib/routines";
import { PageHead } from "@/components/ui";
import { saveRoutine, runNow } from "@/actions/routines";
import { ago } from "@/lib/format";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export default async function Routines() {
  await requireUser("routines");
  await ensureRoutines();
  const rows = Object.fromEntries((await db.select().from(t.routines)).map((r) => [r.key, r]));
  return (
    <>
      <PageHead eyebrow="Runs in the background" title="Routines" sub="Times are UK time. Routines only run while Pearl OS is running: on your Mac while it is open, on the VPS all the time." />
      <div className="stack">
        {ROUTINES.map((d) => {
          const r = rows[d.key];
          return (
            <div key={d.key} className="card">
              <div className="row between wrap" style={{ alignItems: "flex-start" }}>
                <div style={{ maxWidth: 560 }}>
                  <div className="row" style={{ gap: 8 }}><span className="h2">{d.name}</span>
                    {!r?.enabled ? <span className="pill">paused</span> : r?.lastStatus === "error" ? <span className="pill red"><span className="dot" />last run failed</span> : r?.lastRunAt ? <span className="pill green"><span className="dot" />ok</span> : <span className="pill amber">not run yet</span>}</div>
                  <p className="muted" style={{ margin: "6px 0" }}>{d.description}</p>
                  <div className="faint" style={{ fontSize: 12 }}>{r?.lastRunAt ? `Last run ${ago(r.lastRunAt)}: ${r.lastResult ?? ""}` : "Has not run yet."}</div>
                </div>
                <div className="stack" style={{ gap: 8, minWidth: 300 }}>
                  <form action={saveRoutine} className="row wrap" style={{ gap: 8 }}>
                    <input type="hidden" name="key" value={d.key} />
                    <label className="check"><input type="checkbox" name="enabled" defaultChecked={r?.enabled ?? true} /> On</label>
                    {d.everyMinutes && <><span className="faint">every</span><input className="input" type="number" name="everyMinutes" min={1} defaultValue={r?.everyMinutes ?? d.everyMinutes} style={{ width: 80 }} /><span className="faint">min</span></>}
                    {d.weekday && <select className="select" name="weekday" defaultValue={r?.weekday ?? d.weekday} style={{ width: 130 }}>{DAYS.map((x, i) => <option key={x} value={i + 1}>{x}</option>)}</select>}
                    {d.atTime && <><span className="faint">at</span><input className="input" type="time" name="atTime" defaultValue={r?.atTime ?? d.atTime} style={{ width: 120 }} /></>}
                    <button className="btn sm"><Save /> Save</button>
                  </form>
                  <form action={runNow}><input type="hidden" name="key" value={d.key} /><button className="btn sm"><Play /> Run now</button></form>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
