import "server-only";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { db, t } from "@/db";
import type { SiteChange, SiteItem, SiteSnapshot, User } from "@/db/schema";
import { getSecret } from "./secrets";
import { listHosting, malwareOf, post, read, requestMalwareScan, safeId, statusOf } from "./twentyi";
import { ftpPath, heldPath, likelyDoors, planFix, type Finding } from "./malwarefix";
import { randomBytes } from "node:crypto";
import { deleteHeld, moveToQuarantine, putBack } from "./sitefiles";
import { createId } from "@/db/id";
import { safeFetch } from "./netguard";
import { notify } from "./notify";
import { logActivity } from "./log";

/**
 * Site maintenance on 20i. The rule for everything here: Pearl OS proposes, a person approves, a backup is taken,
 * then the change is made and the site is checked. If no backup can be taken, nothing is changed.
 */

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const rows = (v: unknown) => (Array.isArray(v) ? v.filter(isObj) : []);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
// tests shorten the waiting
const [POLL_MS, MAX_MS] = (process.env.PEARL_MAINT_WAIT ?? "10000,600000").split(",").map(Number);

export const KINDS: Record<string, { label: string; backup: boolean; checkSite: boolean }> = {
  wp_core_update: { label: "WordPress update", backup: true, checkSite: true },
  wp_core_repair: { label: "Repair WordPress core files", backup: true, checkSite: true },
  php_version: { label: "PHP version", backup: true, checkSite: true },
  plugin_off: { label: "Switch off a plugin", backup: true, checkSite: true },
  plugin_remove: { label: "Remove a plugin", backup: true, checkSite: true },
  theme_remove: { label: "Remove a theme", backup: true, checkSite: true },
  restore_staging: { label: "Restore from the staging copy", backup: false, checkSite: true },
  force_https: { label: "Force HTTPS", backup: false, checkSite: true },
  // the file itself is kept, so moving it is its own way back and needs no backup
  wp_admin_passwords: { label: "Reset every WordPress administrator's password", backup: false, checkSite: false },
  quarantine_file: { label: "Move a flagged file into quarantine", backup: false, checkSite: true },
  quarantine_restore: { label: "Put a quarantined file back", backup: false, checkSite: true },
  quarantine_remove: { label: "Remove a quarantined file for good", backup: false, checkSite: false },
  block_ip: { label: "Block an address", backup: false, checkSite: false },
  unblock_ip: { label: "Unblock an address", backup: false, checkSite: false },
};
export const ACTIVE = ["queued", "backing_up", "applying", "checking"];

/* ---------------- looking at every site ---------------- */

const items = (v: unknown): SiteItem[] => rows(isObj(v) ? (v.plugins ?? v.themes) : v).map((p) => ({ name: String(p.name ?? ""), title: String(p.title || p.name || ""), status: String(p.status ?? ""), version: String(p.version ?? ""), to: String(p.update) === "available" ? String(p.update_version || "newer") : "" }));

async function snapshot(id: string): Promise<SiteSnapshot> {
  const base = `/package/${id}/web`;
  const [web, php, force, certs] = await Promise.all([read(base, true), read(`${base}/phpVersion`, true), read(`${base}/forceSSL`, true), read(`${base}/certificates`)]);
  const w = isObj(web.data) ? web.data : {};
  const snap: SiteSnapshot = { platform: String(w.platform ?? ""), url: null, php: typeof php.data === "string" ? php.data : null, forceSsl: typeof force.data === "boolean" ? force.data : null, hasCert: rows(certs.data).length > 0, wp: null, plugins: [], themes: [], coreChanged: [], coreExtra: [] };
  if (!web.ok) snap.error = web.error;
  const ver = await read(`${base}/wordpressVersion`, true);
  const v = isObj(ver.data) ? ver.data : null;
  if (v && v.installed !== false && v.current) {
    const up = isObj(v.update) ? v.update : null;
    snap.wp = { current: String(v.current), latest: v.isLatest === true ? null : up?.version ? String(up.version) : null, updateType: up?.update_type ? String(up.update_type) : null };
    snap.url = typeof v.siteURL === "string" ? v.siteURL : null;
    const [plugins, themes, sum] = await Promise.all([read(`${base}/wordpressPlugins`, true), read(`${base}/wordpressThemes`, true), read(`${base}/wordpressChecksum`, true)]);
    snap.plugins = items(plugins.data); snap.themes = items(themes.data);
    if (isObj(sum.data)) { snap.coreChanged = (Array.isArray(sum.data.verify) ? sum.data.verify : []).map(String).slice(0, 50); snap.coreExtra = (Array.isArray(sum.data.spurious) ? sum.data.spurious : []).map(String).slice(0, 50); }
  }
  return snap;
}

const phpNum = (p: string | null) => { const m = p?.match(/(\d)\.?(\d)/); return m ? Number(m[1]) * 10 + Number(m[2]) : null; };

/** Adds a proposal unless the same one is already waiting, running, or was dismissed or done for the same target. */
export async function propose(c: { packageId: string; site: string; kind: string; title: string; detail?: string; params?: Record<string, unknown>; risk?: "low" | "medium" | "high"; proposedBy?: string; key?: string; keepOthers?: boolean }) {
  const key = c.key ?? "";
  const existing = await db.select().from(t.siteChanges).where(and(eq(t.siteChanges.packageId, c.packageId), eq(t.siteChanges.kind, c.kind))).orderBy(desc(t.siteChanges.createdAt)).limit(20);
  const same = existing.find((e) => String(e.params.key ?? "") === key);
  if (same && (same.status === "proposed" || ACTIVE.includes(same.status) || same.status === "dismissed" || same.status === "done" || (["failed", "blocked"].includes(same.status) && Date.now() - same.createdAt.getTime() < 7 * 864e5))) return null;
  // an older proposal of the same kind that is still waiting is replaced by the newer one
  // (keepOthers: several of one kind can wait side by side, such as one switch per plugin)
  const stale = c.keepOthers ? [] : existing.filter((e) => e.status === "proposed").map((e) => e.id);
  if (stale.length) await db.update(t.siteChanges).set({ status: "dismissed", result: "Replaced by a newer proposal", finishedAt: new Date() }).where(inArray(t.siteChanges.id, stale));
  const [row] = await db.insert(t.siteChanges).values({ packageId: c.packageId, site: c.site, kind: c.kind, title: c.title, detail: c.detail, params: { ...(c.params ?? {}), key }, risk: c.risk ?? "low", needsBackup: KINDS[c.kind]?.backup ?? true, proposedBy: c.proposedBy ?? "system" }).returning();
  return row;
}

/** Daily, and on request: reads every package, stores what it found, and proposes the changes that are worth making. */
export async function scanSites() {
  if (!(await getSecret("TWENTYI_API_KEY"))) return "20i is not connected";
  const hosting = (await listHosting()).filter((h) => h.id && h.enabled !== false);
  let proposed = 0, wp = 0, due = 0;
  for (let i = 0; i < hosting.length; i += 4) {
    await Promise.all(hosting.slice(i, i + 4).map(async (h) => {
      const snap = await snapshot(h.id).catch((e) => ({ platform: "", url: null, php: null, forceSsl: null, hasCert: false, wp: null, plugins: [], themes: [], coreChanged: [], coreExtra: [], error: (e as Error).message }) as SiteSnapshot);
      await db.insert(t.siteSnapshots).values({ packageId: h.id, name: h.name, type: h.type, data: snap }).onConflictDoUpdate({ target: t.siteSnapshots.packageId, set: { name: h.name, type: h.type, data: snap, checkedAt: new Date() } });
      const add = async (c: Omit<Parameters<typeof propose>[0], "packageId" | "site">) => { if (await propose({ packageId: h.id, site: h.name, ...c })) proposed++; };
      if (snap.wp) {
        wp++;
        due += snap.plugins.filter((p) => p.to).length + snap.themes.filter((p) => p.to).length + (snap.wp.latest ? 1 : 0);
        if (snap.wp.latest) await add({ kind: "wp_core_update", key: snap.wp.latest, risk: snap.wp.updateType === "major" ? "medium" : "low", title: `Update WordPress ${snap.wp.current} to ${snap.wp.latest}`, detail: `${snap.wp.updateType === "major" ? "A major version: more likely to affect themes and plugins than a small update. " : "A maintenance and security release. "}20i's own updater is used, the same as pressing Update in its WordPress manager.`, params: { from: snap.wp.current, to: snap.wp.latest } });
        if (snap.coreChanged.length + snap.coreExtra.length > 0) await add({ kind: "wp_core_repair", key: `${snap.coreChanged.length}:${snap.coreExtra.length}`, risk: "medium", title: `Repair ${snap.coreChanged.length + snap.coreExtra.length} WordPress core files that differ from the official ones`, detail: `Changed: ${snap.coreChanged.slice(0, 6).join(", ") || "none"}. Should not be there: ${snap.coreExtra.slice(0, 6).join(", ") || "none"}. Changed core files are a common sign of a hacked site. 20i puts the official files back. Your content, themes and plugins are not touched.`, params: {} });
      }
      if (snap.forceSsl === false && snap.hasCert) await add({ kind: "force_https", key: "on", risk: "low", title: "Turn on Force HTTPS", detail: "Visitors can still open the unprotected http address. This sends everyone to https. It is undone with one switch in 20i.", params: { value: true } });
      const n = phpNum(snap.php);
      if (n != null && n < 81) {
        const avail = await read(`/package/${h.id}/web/availablePhpVersions`);
        const best = rows(avail.data).map((a) => String(a.FullVersion ?? "")).filter((x) => /^8\.[2-9]/.test(x)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
        if (best) { const target = `php${best.split(".").slice(0, 2).join("")}`; await add({ kind: "php_version", key: target, risk: "high", title: `Move PHP ${Math.floor(n / 10)}.${n % 10} to ${best.split(".").slice(0, 2).join(".")}`, detail: `PHP ${Math.floor(n / 10)}.${n % 10} no longer gets security fixes. Old themes and plugins can break on a newer PHP, so this is the riskiest kind of change: the site is checked straight after, and if it fails you are offered a one click return to ${snap.php}.`, params: { from: snap.php, to: target } }); }
      }
    }));
  }
  return `${hosting.length} packages looked at, ${wp} run WordPress, ${due} updates due, ${proposed} new proposals waiting for approval`;
}

/* ---------------- malware: working out what was flagged ---------------- */

const list = (fs: Finding[], n = 8) => fs.slice(0, n).map((f) => `${f.file}${f.signature ? ` (${f.signature})` : ""}`).join(", ") + (fs.length > n ? ` and ${fs.length - n} more` : "");

/**
 * On request only. Reads the newest malware scan of one site, works out what each flagged file is, and proposes the
 * changes that are safe: WordPress's own files put back to the official copy, and a plugin with infected files switched
 * off. Nothing is changed here, and nothing is ever deleted: every proposal waits for the owner and takes a backup first.
 * Files that are the site's own content, or that only a person can judge, are listed with what to look for.
 */
/** The newest scan of one site, sorted. Reads only. Null when 20i has no scan for it. */
export async function malwarePlan(packageId: string) {
  const pid = safeId(packageId);
  if (!pid) throw new Error("Unknown package");
  const scan = await read(`/package/${pid}/web/malwareScan`, true);
  if (!scan.ok) throw new Error(scan.error || "20i did not return the malware scan");
  const mw = malwareOf(scan.data);
  if (!mw) return null;
  const h = (await listHosting()).find((x) => x.id === pid);
  const site = h?.name ?? pid;
  const snap = await snapshot(pid);
  await db.insert(t.siteSnapshots).values({ packageId: pid, name: site, type: h?.type ?? "", data: snap }).onConflictDoUpdate({ target: t.siteSnapshots.packageId, set: { name: site, type: h?.type ?? "", data: snap, checkedAt: new Date() } });
  const plan = planFix(mw.files, mw.warned, { wordpress: !!snap.wp, plugins: snap.plugins, themes: snap.themes });
  // files already taken out of the site are not offered again
  const held = new Set((await db.select({ path: t.quarantine.path }).from(t.quarantine).where(and(eq(t.quarantine.packageId, pid), eq(t.quarantine.status, "held")))).map((q) => q.path));
  for (const f of plan.findings) if (held.has(ftpPath(f.path) ?? "")) { f.quarantine = false; f.todo = "Already moved into quarantine. It is listed below, where it can be put back or removed for good."; }
  // how it probably got in: known holes, a newly added administrator, software left out of date
  const [holes, users] = await Promise.all([read(`/package/${pid}/web/softwareVulnerabilities`, true), snap.wp ? read(`/package/${pid}/web/wordpressUsers`, true) : Promise.resolve({ ok: false, data: null })]);
  const admins = (Array.isArray(users.data) ? users.data : []).filter(isObj).filter((u) => /administrator/i.test(String(u.roles ?? "")))
    .map((u) => { const d = u.user_registered ? new Date(String(u.user_registered).replace(" ", "T") + "Z") : null; return { login: String(u.user_login ?? u.ID ?? "").slice(0, 60), registered: d && !isNaN(d.getTime()) ? d : null }; });
  const doors = likelyDoors({ wp: snap.wp, plugins: snap.plugins, themes: snap.themes, php: snap.php, holes: holes.ok ? holes.data : null, admins, scanned: mw.scanned });
  return { pid, site, mw, plan, doors, admins: admins.length, stamp: mw.scanned ? mw.scanned.toISOString().slice(0, 16) : "scan" };
}

export async function triageMalware(packageId: string, proposedBy: string) {
  const r = await malwarePlan(packageId);
  if (!r) return { scanned: null as Date | null, infected: false, plan: null, proposed: [] as string[], waiting: 0, doors: [] as string[], admins: 0 };
  const { pid, site, mw, plan, stamp } = r;
  const proposed: string[] = [];
  if (plan.coreRepair.length) {
    const title = `Repair ${plan.coreRepair.length} WordPress core file${plan.coreRepair.length === 1 ? "" : "s"} flagged as malware`;
    if (await propose({ packageId: pid, site, kind: "wp_core_repair", key: `malware:${stamp}:core:${plan.coreRepair.length}`, risk: "medium", proposedBy, params: { malware: true }, title,
      detail: `Flagged by 20i's malware scan: ${list(plan.coreRepair)}. 20i puts the official WordPress files back. Pages, posts, uploads, plugins, themes and settings are not touched, and nothing is deleted by Pearl OS. A new scan is asked for afterwards.` })) proposed.push(title);
  }
  for (const p of plan.pluginsOff) {
    const title = `Switch off the plugin ${p.slug}: ${p.files.length} file${p.files.length === 1 ? "" : "s"} in it flagged as malware`;
    if (await propose({ packageId: pid, site, kind: "plugin_off", key: `malware:${stamp}:${p.slug}`, risk: "medium", proposedBy, keepOthers: true, params: { name: p.slug, malware: true }, title,
      detail: `Flagged by 20i's malware scan: ${list(p.files)}. Switching the plugin off stops its code running. Nothing is deleted: the plugin, its files and its settings stay, and it can be switched back on. Whatever the plugin does for the site stops until then. A new scan is asked for afterwards.` })) proposed.push(title);
  }
  const waiting = (await db.select({ n: sql<number>`count(*)::int` }).from(t.siteChanges).where(and(eq(t.siteChanges.packageId, pid), eq(t.siteChanges.status, "proposed"))))[0]?.n ?? 0;
  return { scanned: mw.scanned, infected: mw.infected, plan, proposed, waiting, doors: r.doors, admins: r.admins };
}

/* ---------------- running an approved change ---------------- */

const running = new Set<string>();
async function note(id: string, text: string, set: Partial<typeof t.siteChanges.$inferInsert> = {}) {
  await db.update(t.siteChanges).set({ ...set, log: sql`${t.siteChanges.log} || ${JSON.stringify([{ at: new Date().toISOString(), text }])}::jsonb` }).where(eq(t.siteChanges.id, id));
}
class NoBackup extends Error {}

const emptyish = (v: unknown) => v == null || v === false || v === "" || (Array.isArray(v) && v.length === 0) || (isObj(v) && Object.keys(v).length === 0);

/**
 * Takes a backup the best way 20i allows for this package, and waits until it has finished:
 * Timeline Backups if the package has them, then 20i's website backup, then for WordPress a staging copy.
 */
async function takeBackup(c: SiteChange): Promise<string> {
  const base = `/package/${c.packageId}/web`;
  const until = Date.now() + MAX_MS;
  // 1. Timeline Backups
  const tl = await read(`${base}/timelineBackup`, true);
  if (tl.ok && isObj(tl.data) && tl.data.canBackUp === true && isObj(tl.data.web)) {
    await note(c.id, "Taking a Timeline snapshot of the files and databases");
    await post(`${base}/timelineBackup/web/takeSnapshot`, {});
    for (const d of Object.values(isObj(tl.data.database) ? tl.data.database : {})) if (isObj(d) && d.id) await post(`${base}/timelineBackup/database/${safeId(String(d.id))}/takeSnapshot`, {}).catch(() => {});
    await wait(POLL_MS);
    while (Date.now() < until) {
      const jobs = await read(`${base}/timelineBackup/web/jobs`, true);
      if (jobs.ok && emptyish(jobs.data)) return "Timeline snapshot";
      await wait(POLL_MS);
    }
    throw new NoBackup("The Timeline snapshot did not finish within 10 minutes");
  }
  // 2. 20i's website backup (files and databases as one archive)
  const started = Date.now();
  try {
    await post(`${base}/websiteBackup`, { files: true, databases: true });
    await note(c.id, "Asked 20i for a full website backup (files and databases)");
    while (Date.now() < until) {
      await wait(POLL_MS);
      const b = await read(`${base}/websiteBackup`, true);
      const made = isObj(b.data) && b.data.created_at ? new Date(String(b.data.created_at).replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(b.data.created_at)) ? "" : "Z")).getTime() : 0;
      if (made && made > started - 120_000) return "20i website backup";
    }
    throw new NoBackup("The website backup did not finish within 10 minutes");
  } catch (e) {
    if (e instanceof NoBackup) throw e;
    if (![400, 403, 404, 405, 501].includes(statusOf(e))) throw new NoBackup(`20i refused the backup: ${(e as Error).message}`);
  }
  // 3. WordPress: a staging copy of the live site, unless a staging copy already exists (it would be overwritten)
  const st = await read(`${base}/wordpressStaging`, true);
  if (st.ok) {
    if (!emptyish(st.data) && c.params.overwriteStaging !== true) throw new NoBackup("This site already has a staging copy, and backing up would overwrite it. Clear the staging copy in 20i, or add Timeline Backups to the package");
    await post(`${base}/wordpressStaging`, { type: "live" });
    await note(c.id, "Copying the live site to staging as a restore point");
    await wait(POLL_MS);
    while (Date.now() < until) {
      const p = await read(`${base}/pendingClone`, true);
      if (!p.ok || emptyish(p.data)) return "Staging copy";
      await wait(POLL_MS);
    }
    throw new NoBackup("The staging copy did not finish within 10 minutes");
  }
  throw new NoBackup("20i offers no backup for this package through its API. Add Timeline Backups to the package in 20i, or take a backup yourself and approve again with that option");
}

async function apply(c: SiteChange) {
  const base = `/package/${c.packageId}/web`, p = c.params;
  const list = async () => { const r = await read(`${base}/blockedIpAddresses`, true); return (Array.isArray(r.data) ? r.data : []).map(String); };
  switch (c.kind) {
    case "wp_core_update": {
      await post(`${base}/wordpressUpdate`, {});
      const until = Date.now() + Math.min(MAX_MS, 300_000);
      while (Date.now() < until) {
        await wait(POLL_MS);
        const v = await read(`${base}/wordpressVersion`, true);
        if (isObj(v.data) && (v.data.current === p.to || v.data.isLatest === true)) return `WordPress is now ${String(v.data.current)}`;
      }
      throw new Error("20i accepted the update but WordPress still reports the old version after 5 minutes");
    }
    case "wp_core_repair": await post(`${base}/wordpressChecksum`, {}); return "20i put the official core files back";
    case "wp_admin_passwords": {
      // each administrator gets a long random password that nobody is shown and nothing keeps, which signs out anyone
      // using a stolen one. They choose a new one from "Lost your password?" on the WordPress sign in page
      const users = await read(`${base}/wordpressUsers`, true);
      if (!users.ok) throw new Error(users.error || "20i did not return the site's users");
      const admins = (Array.isArray(users.data) ? users.data : []).filter(isObj).filter((u) => /administrator/i.test(String(u.roles ?? "")) && u.ID !== undefined);
      if (!admins.length) throw new Error("20i lists no administrator accounts on this site");
      const done: string[] = [], failed: string[] = [];
      for (const u of admins) {
        const who = String(u.user_login ?? u.ID);
        try { await post(`${base}/wordpressUsers`, { type: "changePassword", ID: String(u.ID), password: randomBytes(24).toString("base64url"), user: null }); done.push(who); }
        catch (e) { failed.push(`${who} (${(e as Error).message.slice(0, 80)})`); }
      }
      if (!done.length) throw new Error(`No password could be reset: ${failed.join("; ")}`);
      return `Reset the password of ${done.length} administrator ${done.length === 1 ? "account" : "accounts"}: ${done.join(", ")}. Each person chooses a new one from "Lost your password?" on the WordPress sign in page${failed.length ? `. Not reset: ${failed.join("; ")}` : ""}`;
    }
    case "quarantine_file": {
      const path = ftpPath(String(p.path ?? ""));
      if (!path) throw new Error("That path is not one Pearl OS will touch");
      const id = createId(), at = new Date(), heldAt = heldPath(path, at, id);
      const seen = await moveToQuarantine(c.packageId, path, heldAt);
      await db.insert(t.quarantine).values({ id, packageId: c.packageId, site: c.site, path, heldAt, signature: String(p.signature ?? "").slice(0, 200), size: seen.size, sha256: seen.sha256, signs: seen.signs, movedBy: c.proposedBy });
      await db.update(t.siteChanges).set({ params: { ...c.params, quarantineId: id } }).where(eq(t.siteChanges.id, c.id));
      return `${path} was moved into quarantine. Nothing was deleted${seen.signs.length ? `. Seen inside it: ${seen.signs.join("; ")}` : ""}`;
    }
    case "quarantine_restore": {
      const [q] = await db.select().from(t.quarantine).where(and(eq(t.quarantine.id, String(p.quarantineId)), eq(t.quarantine.packageId, c.packageId)));
      if (!q || q.status !== "held") throw new Error("That file is not in quarantine any more");
      await putBack(c.packageId, q.path, q.heldAt);
      await db.update(t.quarantine).set({ status: "put_back", endedAt: new Date(), endedBy: c.proposedBy }).where(eq(t.quarantine.id, q.id));
      return `${q.path} was put back where it was`;
    }
    case "quarantine_remove": {
      const [q] = await db.select().from(t.quarantine).where(and(eq(t.quarantine.id, String(p.quarantineId)), eq(t.quarantine.packageId, c.packageId)));
      if (!q || q.status !== "held") throw new Error("That file is not in quarantine any more");
      const said = await deleteHeld(c.packageId, q.heldAt);
      await db.update(t.quarantine).set({ status: "removed", endedAt: new Date(), endedBy: c.proposedBy }).where(eq(t.quarantine.id, q.id));
      return `${q.path}: ${said}`;
    }
    case "force_https": await post(`${base}/forceSSL`, { value: p.value !== false }); return "Force HTTPS is on";
    case "php_version": await post(`${base}/phpVersion`, { value: String(p.to) }); return `PHP is now ${String(p.to)}`;
    case "plugin_off": await post(`${base}/wordpressPlugins`, { type: "deactivate", name: String(p.name) }); return `Plugin ${String(p.name)} is switched off`;
    case "plugin_remove": await post(`${base}/wordpressPlugins`, { type: "remove", name: String(p.name) }); return `Plugin ${String(p.name)} is removed`;
    case "theme_remove": await post(`${base}/wordpressThemes`, { type: "remove", name: String(p.name) }); return `Theme ${String(p.name)} is removed`;
    case "restore_staging": await post(`${base}/wordpressStaging`, { type: "staging" }); return "The staging copy was copied back over the live site";
    case "block_ip": { const now = await list(); const ip = String(p.ip); if (!now.includes(ip)) await post(`${base}/blockedIpAddresses`, { ip_addresses: [...now, ip] }); return `${ip} is blocked`; }
    case "unblock_ip": { const left = (await list()).filter((x) => x !== String(p.ip)); await post(`${base}/blockedIpAddresses`, { ip_addresses: left.length ? left : null }); return `${String(p.ip)} is no longer blocked`; }
    default: throw new Error(`Unknown kind of change: ${c.kind}`);
  }
}

const BROKEN = /There has been a critical error on this website|Error establishing a database connection|Fatal error<\/b>|Parse error<\/b>|Briefly unavailable for scheduled maintenance/i;
/** Opens the site the way a visitor would and says whether it still works. */
async function siteWorks(site: string, url?: string | null): Promise<{ ok: boolean; why: string }> {
  const target = url && /^https?:\/\//.test(url) ? url : `https://${site}/`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await safeFetch(target, { headers: { "user-agent": "PearlOS-Maintenance/1.0", "cache-control": "no-cache" }, signal: AbortSignal.timeout(20000), cache: "no-store" });
      const body = (await r.text()).slice(0, 400_000);
      if (r.status >= 500) { if (attempt < 2) { await wait(Math.min(POLL_MS, 8000)); continue; } return { ok: false, why: `the site answers with an error (HTTP ${r.status})` }; }
      if (BROKEN.test(body)) { if (attempt < 2 && /Briefly unavailable/.test(body)) { await wait(Math.min(POLL_MS, 8000)); continue; } return { ok: false, why: `the page shows "${body.match(BROKEN)![0].replace(/<\/b>/, "")}"` }; }
      if (r.status < 400 && body.replace(/<[^>]+>/g, "").trim().length < 40) return { ok: false, why: "the page is blank" };
      return { ok: true, why: `answers normally (HTTP ${r.status})` };
    } catch (e) { if (attempt === 2) return { ok: false, why: `the site did not answer: ${(e as Error).message}` }; await wait(Math.min(POLL_MS, 8000)); }
  }
  return { ok: false, why: "the site did not answer" };
}

/** Runs one approved change from start to finish. Never throws: the outcome is written to the change itself. */
export async function runChange(id: string, opts: { skipBackup?: boolean } = {}) {
  if (running.has(id)) return;
  running.add(id);
  let c = (await db.select().from(t.siteChanges).where(eq(t.siteChanges.id, id)))[0];
  try {
    if (!c || c.status !== "queued") return;
    const kind = KINDS[c.kind];
    const snap = (await db.select().from(t.siteSnapshots).where(eq(t.siteSnapshots.packageId, c.packageId)))[0];
    let before: { ok: boolean; why: string } | null = null;
    if (kind?.checkSite) {
      before = await siteWorks(c.site, snap?.data.url);
      await note(id, `Before the change the site ${before.ok ? "is working" : `already has a problem: ${before.why}`}`);
    }
    if (c.needsBackup) {
      if (opts.skipBackup) await note(id, "No backup taken by Pearl OS: approved on the basis that a backup already exists", { backupMethod: "Your own backup" });
      else {
        await note(id, "Starting the backup", { status: "backing_up" });
        const method = await takeBackup(c);
        await note(id, `Backup finished: ${method}`, { backupMethod: method });
      }
    }
    c = (await db.select().from(t.siteChanges).where(eq(t.siteChanges.id, id)))[0];
    await note(id, "Making the change", { status: "applying" });
    const outcome = await apply(c);
    await note(id, outcome, { status: kind?.checkSite ? "checking" : "applying" });
    if (kind?.checkSite) {
      await wait(Math.min(POLL_MS, 5000));
      const after = await siteWorks(c.site, snap?.data.url);
      if (!after.ok && before?.ok !== false) {
        await note(id, `After the change ${after.why}`, { status: "failed", result: `The change was made but the site is not right afterwards: ${after.why}.`, finishedAt: new Date() });
        // moving a file back is exact and harmless, so for a quarantine it is done at once; every other way back is offered, never taken
        if (c.kind === "quarantine_file") {
          const [q] = await db.select().from(t.quarantine).where(eq(t.quarantine.id, String((await db.select().from(t.siteChanges).where(eq(t.siteChanges.id, id)))[0]?.params.quarantineId ?? "")));
          if (q?.status === "held") {
            try { await putBack(c.packageId, q.path, q.heldAt); await db.update(t.quarantine).set({ status: "put_back", endedAt: new Date(), endedBy: "Pearl OS, because the site stopped working" }).where(eq(t.quarantine.id, q.id)); await note(id, "The file was put back, because the site stopped working without it", { result: `Moving ${q.path} out broke the site (${after.why}), so it was put back at once. The site needs this file: it has to be cleaned by hand, not moved.` }); }
            catch (e) { await note(id, `The file could not be put back: ${(e as Error).message}`); }
          }
        }
        else if (c.kind === "php_version" && c.params.from) await propose({ packageId: c.packageId, site: c.site, kind: "php_version", key: `back:${id}`, risk: "low", title: `Put PHP back to ${String(c.params.from)}`, detail: `The site stopped working after the move to ${String(c.params.to)}. This returns it to the version it ran before.`, params: { from: c.params.to, to: c.params.from } });
        else if (c.backupMethod === "Staging copy" || (await db.select().from(t.siteChanges).where(eq(t.siteChanges.id, id)))[0]?.backupMethod === "Staging copy") await propose({ packageId: c.packageId, site: c.site, kind: "restore_staging", key: `back:${id}`, risk: "medium", title: "Restore the site from the staging copy taken before the change", detail: "Copies the staging copy back over the live site. Anything added to the live site since the backup (orders, form entries, posts) is lost.", params: {} });
        await notify(`${c.site}: a maintenance change left the site broken`, `${c.title}\nAfter the change ${after.why}.\nBackup taken first: ${(await db.select().from(t.siteChanges).where(eq(t.siteChanges.id, id)))[0]?.backupMethod ?? "none"}.\nOpen Hosting, Maintenance in Pearl OS.`);
        return;
      }
      await note(id, `After the change the site ${after.ok ? after.why : `still has the earlier problem: ${after.why}`}`);
    }
    await db.update(t.siteChanges).set({ status: "done", result: outcome, finishedAt: new Date() }).where(eq(t.siteChanges.id, id));
    // a change made because of a malware finding is followed by a new scan, so the result is known and not assumed
    if (c.params.malware) await requestMalwareScan(c.packageId).then(() => note(id, "Asked 20i to scan the site again. The result appears on the site's Security tab within a few minutes")).catch((e) => note(id, `A new scan could not be asked for: ${(e as Error).message}`));
    await logActivity({ actorType: "SYSTEM", action: "maintenance", entity: "hosting", entityId: c.packageId, summary: `${c.site}: ${outcome}` });
  } catch (e) {
    const blocked = e instanceof NoBackup;
    await note(id, blocked ? `No backup, so nothing was changed. ${(e as Error).message}` : `Stopped: ${(e as Error).message}`, { status: blocked ? "blocked" : "failed", result: blocked ? `Nothing was changed because a backup could not be taken. ${(e as Error).message}.` : `It did not complete: ${(e as Error).message}`, finishedAt: new Date() }).catch(() => {});
    if (!blocked && c) await notify(`${c.site}: a maintenance change failed`, `${c.title}\n${(e as Error).message}\nOpen Hosting, Maintenance in Pearl OS.`).catch(() => {});
  } finally { running.delete(id); }
}

/** Approval by a person. Only the owner can approve. The work then runs in the background. */
export async function approveChange(id: string, user: User, opts: { skipBackup?: boolean } = {}) {
  if (user.role !== "OWNER") throw new Error("Only the owner can approve changes to a site.");
  const [c] = await db.update(t.siteChanges).set({ status: "queued", approvedById: user.id, approvedAt: new Date(), finishedAt: null, result: null })
    .where(and(eq(t.siteChanges.id, id), inArray(t.siteChanges.status, opts.skipBackup ? ["proposed", "blocked"] : ["proposed"]))).returning();
  if (!c) throw new Error("This change is no longer waiting for approval.");
  await note(id, `Approved by ${user.name}${opts.skipBackup ? ", who confirmed a backup already exists" : ""}`);
  await logActivity({ userId: user.id, action: "approve", entity: "hosting", entityId: c.packageId, summary: `${user.name} approved: ${c.title} on ${c.site}` });
  void runChange(id, opts);
  return c;
}

export async function dismissChange(id: string, user: User) {
  const [c] = await db.update(t.siteChanges).set({ status: "dismissed", result: `Dismissed by ${user.name}`, finishedAt: new Date() }).where(and(eq(t.siteChanges.id, id), inArray(t.siteChanges.status, ["proposed", "blocked", "failed"]))).returning();
  if (c) await logActivity({ userId: user.id, action: "dismiss", entity: "hosting", entityId: c.packageId, summary: `${user.name} dismissed: ${c.title} on ${c.site}` });
}

/** After a restart, anything that was in the middle of running is marked as interrupted so it never looks stuck. */
export async function clearInterrupted() {
  await db.update(t.siteChanges).set({ status: "failed", result: "Interrupted: Pearl OS was restarted while this was running. Check the site, then propose it again if needed.", finishedAt: new Date() })
    .where(and(inArray(t.siteChanges.status, ACTIVE), lt(t.siteChanges.approvedAt, new Date(Date.now() - 60_000))));
}

export const waitingCount = async () => (await db.select({ n: sql<number>`count(*)::int` }).from(t.siteChanges).where(eq(t.siteChanges.status, "proposed")))[0]?.n ?? 0;
