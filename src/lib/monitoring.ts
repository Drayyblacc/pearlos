import "server-only";
import tls from "tls";
import { and, eq, lt, sql } from "drizzle-orm";
import { db, t } from "@/db";
import type { Monitor } from "@/db/schema";
import { notify } from "./notify";
import { logActivity } from "./log";
import { listHosting } from "./twentyi";
import { assertPublicHost, safeFetch } from "./netguard";

async function probe(url: string) {
  const started = Date.now();
  try {
    // only public addresses, checked again on every redirect, so a monitor cannot be pointed at the server's own network
    const r = await safeFetch(url, { headers: { "user-agent": "PearlOS-Uptime/1.0" }, signal: AbortSignal.timeout(15000), cache: "no-store" });
    await r.body?.cancel().catch(() => {});
    return { ok: r.status < 400, code: r.status, ms: Date.now() - started, error: r.status >= 400 ? `HTTP ${r.status}` : null };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    return { ok: false, code: null, ms: Date.now() - started, error: err.cause?.code ?? (err.name === "TimeoutError" ? "No answer within 15 seconds" : err.message) };
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const human = (ms: number) => { const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

/** One check. A failure is retried once after 10 seconds before the site is called down, so a single blip does not wake you up. */
export async function checkMonitor(m: Monitor) {
  let res = await probe(m.url);
  if (!res.ok && m.status !== "down") { await wait(10_000); res = await probe(m.url); }
  await db.insert(t.monitorChecks).values({ monitorId: m.id, ok: res.ok, code: res.code, ms: res.ms });
  const now = new Date();
  if (!res.ok && m.status !== "down") {
    await db.update(t.monitors).set({ status: "down", downSince: now, lastCode: res.code, lastMs: res.ms, lastError: res.error, lastCheckedAt: now }).where(eq(t.monitors.id, m.id));
    await logActivity({ actorType: "SYSTEM", action: "down", entity: "monitor", entityId: m.id, summary: `${m.name} is DOWN: ${res.error}` });
    await notify(`DOWN: ${m.name}`, `${m.url}\n${res.error}\nChecked ${now.toLocaleString("en-GB", { timeZone: "Europe/London" })}`);
  } else if (res.ok && m.status === "down") {
    const lasted = m.downSince ? human(now.getTime() - m.downSince.getTime()) : "a while";
    await db.update(t.monitors).set({ status: "up", downSince: null, lastCode: res.code, lastMs: res.ms, lastError: null, lastCheckedAt: now }).where(eq(t.monitors.id, m.id));
    await logActivity({ actorType: "SYSTEM", action: "up", entity: "monitor", entityId: m.id, summary: `${m.name} is back up after ${lasted}` });
    await notify(`Back up: ${m.name}`, `${m.url} recovered after ${lasted}.`);
  } else {
    await db.update(t.monitors).set({ status: res.ok ? "up" : "down", lastCode: res.code, lastMs: res.ms, lastError: res.error, lastCheckedAt: now }).where(eq(t.monitors.id, m.id));
  }
  return res;
}

export async function runUptime() {
  const all = await db.select().from(t.monitors).where(eq(t.monitors.enabled, true));
  const results: boolean[] = [];
  for (let i = 0; i < all.length; i += 6) {
    const batch = await Promise.all(all.slice(i, i + 6).map((m) => checkMonitor(m).then((r) => r.ok)));
    results.push(...batch);
  }
  await db.delete(t.monitorChecks).where(lt(t.monitorChecks.at, new Date(Date.now() - 35 * 864e5)));
  const down = results.filter((x) => !x).length;
  return `${all.length} sites checked, ${down} down`;
}

function certExpiry(host: string, port = 443): Promise<Date | null> {
  return new Promise((resolve) => {
    const sock = tls.connect({ host, port, servername: host, rejectUnauthorized: false, timeout: 10000 }, () => {
      const c = sock.getPeerCertificate();
      sock.end();
      resolve(c?.valid_to ? new Date(c.valid_to) : null);
    });
    sock.on("error", () => resolve(null));
    sock.on("timeout", () => { sock.destroy(); resolve(null); });
  });
}

/** Daily: records each https site's certificate expiry and warns 14 days ahead. */
export async function runCertificates() {
  const all = await db.select().from(t.monitors).where(and(eq(t.monitors.enabled, true), sql`${t.monitors.url} like 'https://%'`));
  const soon: string[] = [];
  for (const m of all) {
    const u = new URL(m.url);
    const exp = await assertPublicHost(u.hostname).then(() => certExpiry(u.hostname, Number(u.port) || 443)).catch(() => null);
    await db.update(t.monitors).set({ sslExpiresAt: exp }).where(eq(t.monitors.id, m.id));
    if (exp && exp.getTime() - Date.now() < 14 * 864e5) soon.push(`${m.name}: ${exp.getTime() < Date.now() ? "EXPIRED" : "expires"} ${exp.toDateString()}`);
  }
  if (soon.length) await notify(`${soon.length} SSL certificates need attention`, soon.join("\n"));
  return `${all.length} certificates checked, ${soon.length} expiring within 14 days`;
}

/** Uptime percentage over the last N hours, from stored checks. */
export async function uptimeStats() {
  const rows = (await db.execute(sql`select monitor_id,
      round(100.0 * count(*) filter (where ok and at > now() - interval '24 hours') / nullif(count(*) filter (where at > now() - interval '24 hours'),0), 2)::float as day,
      round(100.0 * count(*) filter (where ok) / nullif(count(*),0), 2)::float as month,
      round(avg(ms) filter (where ok and at > now() - interval '24 hours'))::int as avg_ms
    from monitor_checks where at > now() - interval '30 days' group by monitor_id`)) as unknown as { monitor_id: string; day: number | null; month: number | null; avg_ms: number | null }[];
  return Object.fromEntries(rows.map((r) => [r.monitor_id, r]));
}

/** Daily up or down bars for the public status page: one per day, worst state of the day. */
export async function dailyBars(monitorId: string, days = 30) {
  const rows = (await db.execute(sql`select to_char(date_trunc('day', at), 'YYYY-MM-DD') as day, bool_and(ok) as all_ok, round(100.0 * count(*) filter (where ok) / count(*), 1)::float as pct
    from monitor_checks where monitor_id = ${monitorId} and at > now() - (${days} || ' days')::interval group by 1 order by 1`)) as unknown as { day: string; all_ok: boolean; pct: number }[];
  return rows;
}

export async function importFrom20i() {
  const hosting = await listHosting();
  const existing = new Set((await db.select({ url: t.monitors.url }).from(t.monitors)).map((m) => m.url));
  let added = 0;
  for (const h of hosting) {
    const name = h.name.trim().toLowerCase();
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(name)) continue;
    const url = `https://${name}`;
    if (existing.has(url)) continue;
    await db.insert(t.monitors).values({ name, url });
    added++;
  }
  return added;
}
