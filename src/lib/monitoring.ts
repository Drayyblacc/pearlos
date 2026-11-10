import "server-only";
import tls from "tls";
import { and, eq, isNull, lt, sql } from "drizzle-orm";
import { db, t } from "@/db";
import type { Monitor } from "@/db/schema";
import { notify } from "./notify";
import { logActivity } from "./log";
import { listHosting } from "./twentyi";
import { assertPublicHost, safeFetch } from "./netguard";

/** Turns a technical failure into a cause a person can act on. */
export function explain(code: number | null, raw: string | null): string {
  if (code) {
    if (code === 503) return "Service unavailable (HTTP 503): the server is overloaded, in maintenance, or shedding traffic";
    if (code === 502 || code === 504) return `Bad gateway (HTTP ${code}): the web server is up but the site behind it is not answering`;
    if (code === 500) return "Server error (HTTP 500): the site itself is crashing, often a broken plugin, theme or database";
    if (code === 508 || code === 509) return `Resource limit reached (HTTP ${code}): the hosting plan's limits were hit`;
    if (code === 429) return "Too many requests (HTTP 429): the server is rate limiting, which can happen under heavy traffic or an attack";
    if (code === 403) return "Access refused (HTTP 403): a firewall or permission rule is blocking visitors";
    if (code === 404 || code === 410) return `Page not found (HTTP ${code}): the site is answering but the page is gone`;
    if (code === 401) return "Password required (HTTP 401)";
    if (code >= 500) return `Server error (HTTP ${code})`;
    if (code >= 400) return `Request refused (HTTP ${code})`;
  }
  const e = raw ?? "";
  if (/ENOTFOUND|EAI_AGAIN/.test(e)) return "Domain name does not resolve (DNS failure): the domain may have expired or its DNS records are missing";
  if (/ECONNREFUSED/.test(e)) return "Connection refused: the server is reachable but nothing is answering on the web port";
  if (/CERT_HAS_EXPIRED/.test(e)) return "The security certificate has expired, so browsers show a warning instead of the site";
  if (/CERT|SELF_SIGNED|ALTNAME|UNABLE_TO_VERIFY/i.test(e)) return "The security certificate is not valid for this address, so browsers show a warning";
  if (/ECONNRESET|EPIPE|socket hang up|other side closed/i.test(e)) return "Connection was cut off part way: the server dropped the request";
  if (/TIMEOUT|timed out|No answer/i.test(e)) return "No answer within 15 seconds: the server is down, frozen or unreachable";
  if (/EHOSTUNREACH|ENETUNREACH/.test(e)) return "Server unreachable: a network problem between here and the server";
  if (/Private network/.test(e)) return "The address points inside a private network, so it is not checked";
  if (/redirect/i.test(e)) return "The site redirects in a loop";
  return e || "Unknown failure";
}

async function probe(url: string) {
  const started = Date.now();
  try {
    // only public addresses, checked again on every redirect, so a monitor cannot be pointed at the server's own network
    const r = await safeFetch(url, { headers: { "user-agent": "PearlOS-Uptime/1.0" }, signal: AbortSignal.timeout(15000), cache: "no-store" });
    await r.body?.cancel().catch(() => {});
    return { ok: r.status < 400, code: r.status, ms: Date.now() - started, error: r.status >= 400 ? explain(r.status, null) : null };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string; message?: string } };
    const raw = err.cause?.code ?? (err.name === "TimeoutError" ? "TIMEOUT" : err.cause?.message ?? err.message);
    return { ok: false, code: null, ms: Date.now() - started, error: explain(null, raw) };
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const human = (ms: number) => { const m = Math.round(ms / 60000); return m < 1 ? "under a minute" : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`; };

type Sev = "critical" | "warning" | "info";
/**
 * Opens an incident unless one with the same key is already open for this site. Critical ones are sent as alerts.
 * once: something that happened at a moment (a title change) and is not an ongoing state.
 */
export async function openIncident(m: Pick<Monitor, "id" | "name" | "url">, i: { key: string; kind: string; severity: Sev; title: string; detail?: string; once?: boolean }) {
  if (!i.once) {
    const [open] = await db.select({ id: t.monitorIncidents.id }).from(t.monitorIncidents).where(and(eq(t.monitorIncidents.monitorId, m.id), eq(t.monitorIncidents.key, i.key), isNull(t.monitorIncidents.endedAt))).limit(1);
    if (open) return false;
  }
  const now = new Date();
  await db.insert(t.monitorIncidents).values({ monitorId: m.id, key: i.key, kind: i.kind, severity: i.severity, title: i.title, detail: i.detail?.slice(0, 2000), startedAt: now, endedAt: i.once ? now : null });
  await logActivity({ actorType: "SYSTEM", action: i.kind, entity: "monitor", entityId: m.id, summary: `${m.name}: ${i.title}` });
  if (i.severity === "critical" && i.kind !== "down") await notify(`${m.name}: ${i.title}`, `${m.url}\n${i.detail ?? ""}\nSeen ${now.toLocaleString("en-GB", { timeZone: "Europe/London" })}`);
  return true;
}

/** Closes the open incident with this key, if there is one. Returns it so the caller can say how long it lasted. */
export async function closeIncident(monitorId: string, key: string) {
  const [done] = await db.update(t.monitorIncidents).set({ endedAt: new Date() }).where(and(eq(t.monitorIncidents.monitorId, monitorId), eq(t.monitorIncidents.key, key), isNull(t.monitorIncidents.endedAt))).returning();
  return done ?? null;
}

/** One check. A failure is retried once after 10 seconds before the site is called down, so a single blip does not wake you up. */
type Probe = Awaited<ReturnType<typeof probe>>;
async function probeTwice(m: Monitor) {
  let res = await probe(m.url);
  if (!res.ok && m.status !== "down") { await wait(10_000); res = await probe(m.url); }
  return res;
}
export async function checkMonitor(m: Monitor, given?: Probe) {
  const res = given ?? (await probeTwice(m));
  await db.insert(t.monitorChecks).values({ monitorId: m.id, ok: res.ok, code: res.code, ms: res.ms, error: res.error });
  const now = new Date();
  const when = now.toLocaleString("en-GB", { timeZone: "Europe/London" });
  if (!res.ok && m.status !== "down") {
    await db.update(t.monitors).set({ status: "down", downSince: now, lastCode: res.code, lastMs: res.ms, lastError: res.error, lastCheckedAt: now, slowStreak: 0 }).where(eq(t.monitors.id, m.id));
    await openIncident(m, { key: "down", kind: "down", severity: "critical", title: "Site is down", detail: res.error ?? undefined });
    await notify(`DOWN: ${m.name}`, `${m.url}\n${res.error}\nWent down ${when}`);
  } else if (res.ok && m.status === "down") {
    const lasted = m.downSince ? human(now.getTime() - m.downSince.getTime()) : "a while";
    await db.update(t.monitors).set({ status: "up", downSince: null, lastCode: res.code, lastMs: res.ms, lastError: null, lastCheckedAt: now }).where(eq(t.monitors.id, m.id));
    await closeIncident(m.id, "down");
    await logActivity({ actorType: "SYSTEM", action: "up", entity: "monitor", entityId: m.id, summary: `${m.name} is back up after ${lasted}` });
    await notify(`Back up: ${m.name}`, `${m.url} recovered ${when} after ${lasted} down.`);
  } else {
    // slow: three checks in a row over the limit opens a slow incident; one normal check closes it
    const slow = res.ok && res.ms > m.slowMs;
    const streak = slow ? m.slowStreak + 1 : 0;
    await db.update(t.monitors).set({ status: res.ok ? "up" : "down", lastCode: res.code, lastMs: res.ms, lastError: res.error, lastCheckedAt: now, slowStreak: streak }).where(eq(t.monitors.id, m.id));
    if (streak === 3) await openIncident(m, { key: "slow", kind: "slow", severity: "warning", title: "Site is slow", detail: `Taking ${(res.ms / 1000).toFixed(1)} seconds to answer, three checks in a row. Your limit is ${(m.slowMs / 1000).toFixed(1)} seconds. Slow pages can mean heavy traffic, a struggling server or an attack.` });
    if (res.ok && !slow) await closeIncident(m.id, "slow");
  }
  return res;
}

/**
 * When most sites fail in the same round, the sites are not the problem: this computer is.
 * Either its internet is down or the host has blocked its address. Nothing is marked down while that lasts.
 */
const BLOCK_KEY = "monitor_block";
export async function monitoringBlocked(): Promise<{ since: string; failing: number; of: number; reason: string } | null> {
  const [row] = await db.select().from(t.settings).where(eq(t.settings.key, BLOCK_KEY));
  return (row?.value as { since: string; failing: number; of: number; reason: string } | undefined) ?? null;
}

let uptimeRunning = false;
export async function runUptime() {
  if (uptimeRunning) return "The previous check is still running";
  uptimeRunning = true;
  try { return await uptimeRound(); } finally { uptimeRunning = false; }
}
let sampleAt = 0;
async function uptimeRound() {
  const all = await db.select().from(t.monitors).where(eq(t.monitors.enabled, true));
  const blockedNow = await monitoringBlocked();
  if (blockedNow && all.length >= 5) {
    // while cut off, only a handful of sites are tried each round, so a block is not kept alive by our own checking
    const sample = Array.from({ length: 5 }, (_, i) => all[(sampleAt + i) % all.length]); sampleAt = (sampleAt + 5) % all.length;
    const ok = (await Promise.all(sample.map((m) => probe(m.url)))).filter((r) => r.ok).length;
    if (ok < 3) return `Still cut off: ${5 - ok} of 5 sample sites did not answer. Nothing is marked down`;
  }
  const probed: { m: Monitor; res: Probe }[] = [];
  // three at a time with a short pause: gentle on a host that serves all of them from one front door
  for (let i = 0; i < all.length; i += 3) { probed.push(...(await Promise.all(all.slice(i, i + 3).map(async (m) => ({ m, res: await probeTwice(m) }))))); await wait(Number(process.env.PEARL_UPTIME_GAP ?? 400)); }
  await db.delete(t.monitorChecks).where(lt(t.monitorChecks.at, new Date(Date.now() - 35 * 864e5)));
  const wasUp = probed.filter((p) => p.m.status !== "down"), newlyFailing = wasUp.filter((p) => !p.res.ok);
  const failing = probed.filter((p) => !p.res.ok).length;
  const before = await monitoringBlocked();
  // most of the sites that were fine a moment ago all fail together, or the earlier block is still on
  const mass = (wasUp.length >= 5 && newlyFailing.length / wasUp.length >= 0.6) || (!!before && probed.length >= 5 && failing / probed.length >= 0.6);
  if (mass) {
    const kinds = probed.filter((p) => !p.res.ok).map((p) => (p.res.code === 403 ? "refused (403)" : /answer|TIMEDOUT|timed out/i.test(p.res.error ?? "") ? "no answer" : "failed"));
    const reason = kinds.filter((k) => k !== "failed").length >= kinds.length / 2 ? "The host is refusing or ignoring requests from this computer's internet address" : "This computer could not reach most sites";
    if (!before) {
      await db.insert(t.settings).values({ key: BLOCK_KEY, value: { since: new Date().toISOString(), failing, of: probed.length, reason } }).onConflictDoUpdate({ target: t.settings.key, set: { value: { since: new Date().toISOString(), failing, of: probed.length, reason } } });
      await logActivity({ actorType: "SYSTEM", action: "blocked", entity: "monitor", summary: `Monitoring paused itself: ${failing} of ${probed.length} sites failed in the same check. ${reason}.` });
      await notify("Monitoring cannot reach your sites", `${failing} of ${probed.length} sites failed in the same check. ${reason}. The sites themselves are probably fine: check one from your phone on mobile data. Nothing has been marked as down.`);
    }
    return `${failing} of ${probed.length} sites failed together, so nothing was marked down: ${reason}`;
  }
  if (before) {
    await db.delete(t.settings).where(eq(t.settings.key, BLOCK_KEY));
    await logActivity({ actorType: "SYSTEM", action: "unblocked", entity: "monitor", summary: "Monitoring can reach the sites again" });
    await notify("Monitoring can reach your sites again", `Checks are working again after being blocked since ${new Date(before.since).toLocaleString("en-GB", { timeZone: "Europe/London" })}.`);
  }
  for (const p of probed) await checkMonitor(p.m, p.res);
  return `${all.length} sites checked, ${failing} down`;
}

/**
 * Removes outages that were never real: rounds where most sites failed at the same moment, which is this computer
 * being cut off or blocked, not the sites going down. Run at start up, so uptime figures and history stay honest.
 */
export async function forgetMassFailures() {
  const rounds = (await db.execute(sql`select date_trunc('hour', at) + floor(extract(minute from at) / 5) * interval '5 minutes' as slot, count(*)::int as n, count(*) filter (where not ok)::int as bad
    from monitor_checks where at > now() - interval '35 days' group by 1 having count(*) >= 5 and count(*) filter (where not ok)::float / count(*) >= 0.6`)) as unknown as { slot: string }[];
  if (!rounds.length) return 0;
  let removed = 0;
  for (const r of rounds) {
    const from = new Date(r.slot).toISOString(), to = new Date(new Date(r.slot).getTime() + 5 * 60_000).toISOString();
    await db.execute(sql`delete from monitor_checks where not ok and at >= ${from}::timestamptz and at < ${to}::timestamptz`);
    const gone = (await db.execute(sql`delete from monitor_incidents where kind = 'down' and started_at >= ${from}::timestamptz - interval '1 minute' and started_at < ${to}::timestamptz + interval '1 minute' returning monitor_id, ended_at`)) as unknown as { monitor_id: string; ended_at: string | null }[];
    removed += gone.length;
    const stillOpen = gone.filter((g) => !g.ended_at).map((g) => g.monitor_id);
    for (const id of stillOpen) await db.update(t.monitors).set({ status: "up", downSince: null, lastError: null }).where(eq(t.monitors.id, id));
  }
  if (removed) await logActivity({ actorType: "SYSTEM", action: "cleanup", entity: "monitor", summary: `Removed ${removed} outages that were not real: most sites failed in the same check, which means this computer was cut off or blocked, not that the sites went down` });
  return removed;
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
