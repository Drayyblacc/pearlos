// Runs the whole app on this computer with its own built in database.
//   npm run local            start (builds the first time)
//   npm run local -- --build rebuild after code changes
//   node scripts/local.mjs --prepare                 set up the database and build, then stop (used by the installer)
//   node scripts/local.mjs --import FILE [--replace] load a data file made by export-data.mjs, then stop
// Opens on port 4600, or the next free one. Data lives in ./.local and survives restarts. Stop with Ctrl+C.
import EmbeddedPostgres from "embedded-postgres";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, readdirSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import net from "node:net";

if (Number(process.versions.node.split(".")[0]) < 20) {
  console.error(`Pearl OS needs Node 20 or newer. You have ${process.version}. Run: nvm install 22 && nvm use 22`);
  process.exit(1);
}

// first free port from `start`, so it never clashes with other apps already running
const free = (port) => new Promise((res) => { const srv = net.createServer().once("error", () => res(false)).once("listening", () => srv.close(() => res(true))).listen(port); });
async function findPort(start) { for (let p = start; p < start + 50; p++) if (await free(p)) return p; throw new Error("No free port found"); }

// the database helper prints a long warning whenever this script exits on purpose; it means nothing here
for (const stream of [process.stdout, process.stderr]) {
  const write = stream.write.bind(stream);
  stream.write = (chunk, ...rest) => (String(chunk).includes("SYNCHRONOUS TERMINATION NOTICE") ? true : write(chunk, ...rest));
}

const root = process.cwd();
const args = process.argv.slice(2);
const importFile = args.includes("--import") ? args[args.indexOf("--import") + 1] : null;
const prepareOnly = args.includes("--prepare");
if (args.includes("--import") && (!importFile || !existsSync(importFile))) { console.error(`Cannot find the data file ${importFile ?? ""}.`); process.exit(1); }
const dir = join(root, ".local");
const dataDir = join(dir, "pgdata");
const PORT = await findPort(Number(process.env.PORT || 4600));
const DB_PORT = await findPort(54329);
mkdirSync(dir, { recursive: true });

const secretFile = join(dir, "secret");
if (!existsSync(secretFile)) writeFileSync(secretFile, randomBytes(32).toString("hex"));
const secret = readFileSync(secretFile, "utf8").trim();

// A database left running by an earlier copy that was closed without Ctrl+C keeps the data folder locked. Stop it first.
const lock = join(dataDir, "postmaster.pid");
if (existsSync(lock)) {
  const pid = Number(readFileSync(lock, "utf8").split("\n")[0]);
  let alive = false;
  try { if (pid > 0) { process.kill(pid, 0); alive = true; } } catch { /* not running */ }
  if (alive) {
    console.log("Stopping the database left running by an earlier start...");
    try { process.kill(pid, "SIGINT"); } catch { /* already gone */ }
    for (let i = 0; i < 40 && existsSync(lock); i++) await new Promise((r) => setTimeout(r, 250));
  }
}

const pgLog = [];
// the database keeps its socket inside this folder, not in the shared temp folder, so a leftover from another
// user or an unclean stop can never block it; when the path is too long for a socket it listens on the network port only
const sockDir = join(dir, "run");
mkdirSync(sockDir, { recursive: true, mode: 0o700 });
const sockFlag = Buffer.byteLength(sockDir) < 85 ? sockDir : "";
const pg = new EmbeddedPostgres({ databaseDir: dataDir, user: "pearl", password: "pearl", port: DB_PORT, persistent: true, postgresFlags: ["-c", `unix_socket_directories=${sockFlag}`], onLog: (m) => pgLog.push(String(m)), onError: (m) => pgLog.push(String(m)) });
const fresh = !existsSync(join(dataDir, "PG_VERSION"));
try {
  if (fresh) { console.log("Setting up the local database (first run only)..."); await pg.initialise(); }
  await pg.start();
} catch (e) {
  console.error("\nThe local database would not start.");
  console.error(pgLog.slice(-8).join("\n") || String(e));
  console.error("\nTry: close every Terminal window, open a new one, go to the Pearl OS folder and start it again.");
  console.error("If it still fails, restart this computer once, or send this message to support.\n");
  process.exit(1);
}
// always make sure the database itself exists: a first run that was cut short leaves the engine set up without it
try { await pg.createDatabase("pearl"); } catch (e) { if (!/already exists/i.test(String(e?.message ?? e))) throw e; }

const env = {
  ...process.env,
  DATABASE_URL: `postgresql://pearl:pearl@localhost:${DB_PORT}/pearl`,
  SESSION_SECRET: process.env.SESSION_SECRET || secret,
  // the address people type to reach it; set APP_URL when it runs as a server for other devices
  APP_URL: process.env.APP_URL || `http://localhost:${PORT}`,
  PORT: String(PORT),
  NODE_ENV: "production",
};

const run = (args) => spawnSync(process.execPath, args, { stdio: "inherit", env });
if (run(["scripts/migrate.mjs"]).status !== 0) { await pg.stop(); process.exit(1); }

if (importFile) {
  const ok = run(["scripts/import-data.mjs", importFile, ...(args.includes("--replace") ? ["--replace"] : [])]).status === 0;
  if (!prepareOnly || !ok) { await pg.stop(); process.exit(ok ? 0 : 1); }
}

const nextBin = join(root, "node_modules", "next", "dist", "bin", "next");
// rebuild automatically when the code is newer than the last build
const newest = (d) => readdirSync(d, { withFileTypes: true }).reduce((m, e) => Math.max(m, e.isDirectory() ? newest(join(d, e.name)) : statSync(join(d, e.name)).mtimeMs), 0);
const buildId = join(root, ".next", "BUILD_ID");
const stale = !existsSync(buildId) || Math.max(newest(join(root, "src")), statSync(join(root, "package.json")).mtimeMs) > statSync(buildId).mtimeMs;
// as a service the build is done by "npm run server update", so a broken build can never take a running copy down
const skipBuild = process.env.PEARL_NO_BUILD === "1" && existsSync(buildId) && !prepareOnly;
if (!skipBuild && (stale || process.argv.includes("--build"))) {
  console.log("Building the app, this takes a minute or two...");
  // checking the whole codebase needs more memory than Node allows itself by default on smaller machines
  const roomy = { ...env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --max-old-space-size=4096`.trim() };
  if (spawnSync(process.execPath, [nextBin, "build"], { stdio: "inherit", env: roomy }).status !== 0) { console.error("\nThe build failed. Copy the red text above and send it over."); await pg.stop(); process.exit(1); }
}

if (prepareOnly) { await pg.stop(); console.log("Ready."); process.exit(0); }

// lets the backup and export scripts find the running database
const runFile = join(dir, "running.json");
writeFileSync(runFile, JSON.stringify({ pid: process.pid, port: PORT, dbPort: DB_PORT, url: env.APP_URL, since: new Date().toISOString() }));
const forget = () => { try { rmSync(runFile); } catch { /* already gone */ } };

// a host computer must not doze off: hold the Mac awake for as long as this process lives (mains power only)
if (process.platform === "darwin" && process.env.PEARL_STAY_AWAKE === "1") {
  try { spawn("/usr/bin/caffeinate", ["-s", "-w", String(process.pid)], { stdio: "ignore" }).on("error", () => {}); } catch { /* carry on without it */ }
}

console.log(`\n  Pearl OS is running at ${env.APP_URL}\n  Press Ctrl+C to stop.\n`);
// Once Pearl OS has an https address it is reached through the proxy on this computer (Tailscale or Caddy), so it
// stops answering other devices on the network directly, where it would be plain unencrypted http. PEARL_BIND overrides.
const BIND = process.env.PEARL_BIND || (env.APP_URL.startsWith("https://") ? "127.0.0.1" : "");
const app = spawn(process.execPath, [nextBin, "start", "-p", String(PORT), ...(BIND ? ["-H", BIND] : [])], { stdio: "inherit", env });
const stop = async () => { forget(); app.kill("SIGTERM"); await pg.stop().catch(() => {}); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
// closing the Terminal window sends this one: shut the database down properly then too
process.on("SIGHUP", stop);
app.on("exit", async () => { forget(); await pg.stop().catch(() => {}); process.exit(0); });
