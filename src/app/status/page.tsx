import { asc, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { getSettings } from "@/lib/settings";
import { dailyBars, uptimeStats } from "@/lib/monitoring";

export const dynamic = "force-dynamic";
export const revalidate = 0;

// Public, no sign in. Shows only names and up or down for sites marked public: never addresses, clients or errors.
export default async function StatusPage() {
  const s = await getSettings();
  const mons = await db.select({ id: t.monitors.id, name: t.monitors.name, status: t.monitors.status }).from(t.monitors)
    .where(eq(t.monitors.isPublic, true)).orderBy(asc(t.monitors.name));
  const stats = await uptimeStats();
  const bars = Object.fromEntries(await Promise.all(mons.map(async (m) => [m.id, await dailyBars(m.id, 30)] as const)));
  const allUp = mons.every((m) => m.status !== "down");
  return (
    <div className="auth-wrap" style={{ placeItems: "start center", paddingTop: 60 }}>
      <div style={{ width: "100%", maxWidth: 760 }}>
        <div className="eyebrow">{s.company.name}</div>
        <h1 className="h1">System status</h1>
        <div className={`flash ${allUp ? "ok" : ""}`} style={{ margin: "16px 0 24px" }}>{mons.length === 0 ? "No services listed." : allUp ? "All systems operational." : "Some services are having problems. We are on it."}</div>
        <div className="stack">
          {mons.map((m) => (
            <div key={m.id} className="card">
              <div className="row between"><b>{m.name}</b>
                <span className={`pill ${m.status === "down" ? "red" : m.status === "up" ? "green" : ""}`}><span className="dot" />{m.status === "down" ? "Down" : m.status === "up" ? "Operational" : "Checking"}</span></div>
              <div style={{ display: "flex", gap: 3, marginTop: 12, height: 28 }}>
                {Array.from({ length: 30 }, (_, i) => {
                  const day = new Date(Date.now() - (29 - i) * 864e5).toISOString().slice(0, 10);
                  const b = bars[m.id].find((x) => x.day === day);
                  return <span key={day} title={b ? `${day}: ${b.pct}% up` : `${day}: no data`} style={{ flex: 1, borderRadius: 3, background: !b ? "rgba(255,255,255,.08)" : b.all_ok ? "var(--green)" : b.pct > 95 ? "var(--amber)" : "var(--red)", opacity: b ? 0.85 : 1 }} />;
                })}
              </div>
              <div className="row between faint" style={{ fontSize: 12, marginTop: 6 }}><span>30 days ago</span><span>{stats[m.id]?.month != null ? `${stats[m.id].month}% uptime` : ""}</span><span>Today</span></div>
            </div>
          ))}
        </div>
        <p className="faint" style={{ marginTop: 24, fontSize: 12 }}>Checked every 5 minutes. Updated {new Date().toLocaleString("en-GB", { timeZone: "Europe/London" })} UK time.</p>
      </div>
    </div>
  );
}
