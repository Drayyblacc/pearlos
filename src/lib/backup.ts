import "server-only";
import { spawn } from "node:child_process";
import { mkdir, readdir, stat, unlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { getSettings } from "./settings";
import { notify } from "./notify";

const KEEP_DAYS = 14;
const KEEP_AT_LEAST = 5;
export const backupDir = () => process.env.PEARL_BACKUP_DIR || join(process.cwd(), "backups");
/** user@computer:folder. Letters, digits, dots, dashes and slashes only, so it can never be read as an option. */
export const validTarget = (s: string) => /^[A-Za-z0-9][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9._-]*:[A-Za-z0-9._~/-]*$/.test(s);

function sh(cmd: string, args: string[], ms: number, env?: NodeJS.ProcessEnv) {
  return new Promise<{ code: number; out: string }>((resolve) => {
    let out = "";
    const p = spawn(cmd, args, { env: env ?? process.env, stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => { out += "\nTook too long and was stopped."; p.kill("SIGKILL"); }, ms);
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { out += d; });
    p.on("error", (e) => { clearTimeout(timer); resolve({ code: 1, out: e.message }); });
    p.on("close", (code) => { clearTimeout(timer); resolve({ code: code ?? 1, out: out.trim() }); });
  });
}

export async function listBackups() {
  const dir = backupDir();
  if (!existsSync(dir)) return [];
  const names = (await readdir(dir)).filter((n) => /^pearl_\d{8}_\d{4}\.ndjson\.gz$/.test(n)).sort().reverse();
  return Promise.all(names.map(async (name) => { const s = await stat(join(dir, name)); return { name, size: s.size, at: s.mtime }; }));
}

const size = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

/** Nightly: one file holding the whole database, old ones cleared, and a copy sent to a second computer when one is set. */
export async function runBackup(): Promise<string> {
  const dir = backupDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const d = new Date();
  const p2 = (n: number) => String(n).padStart(2, "0");
  const name = `pearl_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}.ndjson.gz`;
  const file = join(dir, name);

  const made = await sh(process.execPath, ["scripts/export-data.mjs", "--out", file], 10 * 60_000);
  const ok = made.code === 0 && existsSync(file) && (await stat(file)).size > 200;
  if (!ok) {
    await unlink(file).catch(() => {});
    const why = made.out.slice(-300) || "no reason given";
    await notify("Pearl OS backup failed", `Last night's backup could not be made. Reason: ${why}`).catch(() => {});
    throw new Error(`The backup could not be made: ${why}`);
  }
  const bytes = (await stat(file)).size;

  // clear old ones, but never go below a handful even if backups stopped for a while
  const all = await listBackups();
  const cutoff = Date.now() - KEEP_DAYS * 864e5;
  for (const b of all.slice(KEEP_AT_LEAST)) if (b.at.getTime() < cutoff) await unlink(join(dir, b.name)).catch(() => {});
  const kept = (await listBackups()).length;

  const target = ((await getSettings()).backup?.copyTo ?? "").trim();
  if (!target) return `Saved ${name} (${size(bytes)}, ${made.out.split("\n").pop()}). ${kept} kept on this computer. No second computer is set, so a disk failure here would lose them.`;
  if (!validTarget(target)) throw new Error("The backup was saved here, but the copy address is not in the form user@computer:folder. Fix it in Settings, Backups.");

  // the secret travels with the copy: without it the saved keys inside a backup cannot be unlocked
  const secret = join(process.cwd(), ".local", "secret");
  const key = join(homedir(), ".ssh", "pearl_backup");
  const args = ["-q", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "StrictHostKeyChecking=accept-new", ...(existsSync(key) ? ["-i", key] : []), file, ...(existsSync(secret) ? [secret] : []), target.endsWith("/") || target.endsWith(":") ? target : `${target}/`];
  const sent = await sh("scp", args, 5 * 60_000);
  if (sent.code !== 0) {
    const why = sent.out.slice(-200) || "no answer";
    await notify("Pearl OS backup was not copied", `The backup was saved on the server, but the copy to ${target.split(":")[0]} failed: ${why}. If that computer was switched off, it will be tried again tomorrow.`).catch(() => {});
    throw new Error(`Saved ${name} here, but the copy to ${target} failed: ${why}`);
  }
  return `Saved ${name} (${size(bytes)}) and copied it to ${target}. ${kept} kept on this computer.`;
}
