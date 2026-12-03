import "server-only";
import { pdfEngine } from "./pdf";
import { execFile } from "node:child_process";
import { open, stat, statfs, truncate, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { getSettings } from "./settings";
import { listBackups } from "./backup";
import { safeFetch } from "./netguard";

const git = (args: string[], ms = 20_000) => new Promise<string>((resolve) => {
  execFile("git", args, { cwd: process.cwd(), timeout: ms }, (err, out) => resolve(err ? "" : String(out).trim()));
});

async function flag<T>(key: string): Promise<T | null> {
  const [row] = await db.select().from(t.settings).where(eq(t.settings.key, key));
  return (row?.value as T | undefined) ?? null;
}
async function setFlag(key: string, value: unknown) {
  await db.insert(t.settings).values({ key, value }).onConflictDoUpdate({ target: t.settings.key, set: { value } });
}

export type UpdateState = { checkedAt: string; connected: boolean; behind: number; latest: string };
export type BeatState = { at: string; ok: boolean; note: string };

/** Asks GitHub whether a newer version exists. Changes nothing: installing is always the owner's decision. */
export async function checkForUpdate(): Promise<string> {
  const origin = await git(["remote", "get-url", "origin"]);
  if (!origin) {
    await setFlag("system_update", { checkedAt: new Date().toISOString(), connected: false, behind: 0, latest: "" } satisfies UpdateState);
    return "This copy is not connected to GitHub, so there is nothing to check. See the System page for how to connect it.";
  }
  const branch = (await git(["rev-parse", "--abbrev-ref", "HEAD"])) || "main";
  await git(["fetch", "--quiet", "origin", branch], 60_000);
  const behind = Number(await git(["rev-list", "--count", `HEAD..origin/${branch}`])) || 0;
  const latest = behind ? await git(["log", "-1", "--format=%s", `origin/${branch}`]) : "";
  await setFlag("system_update", { checkedAt: new Date().toISOString(), connected: true, behind, latest: latest.slice(0, 160) } satisfies UpdateState);
  return behind ? `A newer version is available (${behind} change${behind === 1 ? "" : "s"}). Latest: ${latest.slice(0, 120)}` : "Up to date.";
}

/** Tells an outside watcher that Pearl OS is alive. If these stop arriving, the watcher raises the alarm. */
export async function sendHeartbeat(): Promise<BeatState | null> {
  const url = ((await getSettings()).system?.heartbeatUrl ?? "").trim();
  if (!url) return null;
  let state: BeatState;
  try {
    const res = await safeFetch(url, { method: "GET", signal: AbortSignal.timeout(10_000), headers: { "user-agent": "PearlOS heartbeat" } });
    state = { at: new Date().toISOString(), ok: res.ok, note: res.ok ? "Received" : `The watcher answered ${res.status}` };
  } catch (e) {
    state = { at: new Date().toISOString(), ok: false, note: (e as Error).message.slice(0, 160) };
  }
  await setFlag("system_heartbeat", state);
  return state;
}

let lastBeat = 0;
/** Called by the background clock; sends at most one heartbeat every five minutes. */
export async function heartbeatTick() {
  if (Date.now() - lastBeat < 5 * 60_000) return;
  lastBeat = Date.now();
  await sendHeartbeat().catch(() => {});
}

/** Nightly tidy up: old sign in records and a log file that would otherwise grow for ever. */
export async function housekeeping(): Promise<string> {
  const gone = await db.execute(sql`delete from sessions where expires_at < now() - interval '14 days' or (revoked and created_at < now() - interval '30 days')`);
  const sessions = Number((gone as unknown as { count?: number }).count ?? 0);
  let logNote = "";
  const log = join(process.cwd(), ".local", "server.log");
  if (existsSync(log)) {
    const size = (await stat(log)).size;
    if (size > 20 * 1024 * 1024) {
      const keep = 2 * 1024 * 1024;
      const fh = await open(log, "r");
      const buf = Buffer.alloc(keep);
      await fh.read(buf, 0, keep, size - keep);
      await fh.close();
      await writeFile(`${log}.1`, buf);
      await truncate(log, 0);
      logNote = ` Trimmed the log from ${Math.round(size / 1048576)} MB, keeping the latest part in server.log.1.`;
    }
  }
  return `Cleared ${sessions} old sign in record${sessions === 1 ? "" : "s"}.${logNote}`;
}

export async function systemHealth() {
  const s = await getSettings();
  const [commit, backups, update, beat, failed, [size], owners, mailboxes, backupRun] = await Promise.all([
    git(["log", "-1", "--format=%h|%cI|%s"]),
    listBackups(),
    flag<UpdateState>("system_update"),
    flag<BeatState>("system_heartbeat"),
    db.select().from(t.routines).where(eq(t.routines.lastStatus, "error")),
    db.execute(sql`select pg_database_size(current_database())::bigint as bytes`) as unknown as Promise<{ bytes: string }[]>,
    db.select({ name: t.users.name, totp: t.users.totpEnabled }).from(t.users).where(eq(t.users.role, "OWNER")),
    db.select({ id: t.mailAccounts.id }).from(t.mailAccounts),
    db.select().from(t.routines).where(eq(t.routines.key, "backup")),
  ]);
  let disk = { total: 0, free: 0 };
  try { const f = await statfs(process.cwd()); disk = { total: f.blocks * f.bsize, free: f.bavail * f.bsize }; } catch { /* not available on this system */ }
  const [hash, when, ...subject] = commit.split("|");
  const address = process.env.APP_URL ?? "";
  return {
    version: hash ? { hash, when, subject: subject.join("|") } : null,
    startedAt: new Date(Date.now() - process.uptime() * 1000),
    host: { name: os.hostname(), system: `${os.type()} ${os.release()}`, bootedAt: new Date(Date.now() - os.uptime() * 1000), memTotal: os.totalmem(), memFree: os.freemem(), cores: os.cpus().length },
    disk,
    dbBytes: Number(size?.bytes ?? 0),
    backups: { latest: backups[0] ?? null, count: backups.length, copyTo: s.backup?.copyTo ?? "", lastStatus: backupRun[0]?.lastStatus ?? null, lastResult: backupRun[0]?.lastResult ?? "" },
    update,
    heartbeat: { url: s.system?.heartbeatUrl ?? "", last: beat },
    failed: failed.map((r) => ({ key: r.key, name: r.key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), result: r.lastResult ?? "", at: r.lastRunAt })),
    address, https: address.startsWith("https://"),
    pdfEngine: pdfEngine(),
    owners, ownerTwoStep: owners.length > 0 && owners.every((o) => o.totp),
    mailboxes: mailboxes.length,
    alerts: s.alerts,
  };
}
export type Health = Awaited<ReturnType<typeof systemHealth>>;
