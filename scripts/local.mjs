// Runs the whole app on this computer with its own built in database.
//   npm run local            start (builds the first time)
//   npm run local -- --build rebuild after code changes
// Opens on port 4600, or the next free one. Data lives in ./.local and survives restarts. Stop with Ctrl+C.
import EmbeddedPostgres from "embedded-postgres";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, readdirSync } from "node:fs";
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

const root = process.cwd();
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
const pg = new EmbeddedPostgres({ databaseDir: dataDir, user: "pearl", password: "pearl", port: DB_PORT, persistent: true, onLog: (m) => pgLog.push(String(m)), onError: (m) => pgLog.push(String(m)) });
const fresh = !existsSync(join(dataDir, "PG_VERSION"));
try {
  if (fresh) { console.log("Setting up the local database (first run only)..."); await pg.initialise(); }
  await pg.start();
} catch (e) {
  console.error("\nThe local database would not start.");
  console.error(pgLog.slice(-8).join("\n") || String(e));
  console.error("\nTry: close every Terminal window, open a new one, go to the Pearl Os folder and run npm run local again.");
  console.error("If it still fails, restart the Mac once, or send this message to support.\n");
  process.exit(1);
}
if (fresh) await pg.createDatabase("pearl");

const env = {
  ...process.env,
  DATABASE_URL: `postgresql://pearl:pearl@localhost:${DB_PORT}/pearl`,
  SESSION_SECRET: process.env.SESSION_SECRET || secret,
  APP_URL: `http://localhost:${PORT}`,
  PORT: String(PORT),
  NODE_ENV: "production",
};

const run = (args) => spawnSync(process.execPath, args, { stdio: "inherit", env });
if (run(["scripts/migrate.mjs"]).status !== 0) { await pg.stop(); process.exit(1); }

const nextBin = join(root, "node_modules", "next", "dist", "bin", "next");
// rebuild automatically when the code is newer than the last build
const newest = (d) => readdirSync(d, { withFileTypes: true }).reduce((m, e) => Math.max(m, e.isDirectory() ? newest(join(d, e.name)) : statSync(join(d, e.name)).mtimeMs), 0);
const buildId = join(root, ".next", "BUILD_ID");
const stale = !existsSync(buildId) || Math.max(newest(join(root, "src")), statSync(join(root, "package.json")).mtimeMs) > statSync(buildId).mtimeMs;
if (stale || process.argv.includes("--build")) {
  console.log("Building the app, this takes a minute or two...");
  if (run([nextBin, "build"]).status !== 0) { console.error("\nThe build failed. Copy the red text above and send it over."); await pg.stop(); process.exit(1); }
}

console.log(`\n  Pearl OS is running at http://localhost:${PORT}\n  Press Ctrl+C to stop.\n`);
const app = spawn(process.execPath, [nextBin, "start", "-p", String(PORT)], { stdio: "inherit", env });
const stop = async () => { app.kill("SIGTERM"); await pg.stop().catch(() => {}); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
app.on("exit", async () => { await pg.stop().catch(() => {}); process.exit(0); });
