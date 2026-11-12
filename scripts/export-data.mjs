// Saves everything in this computer's Pearl OS database into one file, ready to move to the home server.
//   node scripts/export-data.mjs              for a move: writes ./.move/data.ndjson.gz and ./.move/secret
//   node scripts/export-data.mjs --out FILE   for a backup: writes only that one file
// Pearl OS must be running here (npm run local) so the database is up. Nothing is changed, it only reads.
// The secret is the key that unlocks your saved API keys and mailbox passwords.
import postgres from "postgres";
import { createGzip } from "node:zlib";
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { once } from "node:events";
import { hostname } from "node:os";
import { join } from "node:path";

const root = process.cwd();
const outArg = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : null;
let dbPort = process.env.PEARL_DB_PORT || 54329;
try { dbPort = JSON.parse(readFileSync(join(root, ".local", "running.json"), "utf8")).dbPort || dbPort; } catch { /* not running through local.mjs */ }
const url = process.env.DATABASE_URL || `postgresql://pearl:pearl@localhost:${dbPort}/pearl`;
const sql = postgres(url, { max: 1, onnotice: () => {}, connect_timeout: 5 });

try { await sql`select 1`; } catch {
  console.error("\nThe database is not running. Start Pearl OS first (npm run local), leave it open,");
  console.error("then run this again in a second Terminal window.\n");
  process.exit(1);
}

const out = join(root, ".move");
if (!outArg) mkdirSync(out, { recursive: true, mode: 0o700 });
const file = outArg || join(out, "data.ndjson.gz");
const gz = createGzip({ level: 6 });
const sink = createWriteStream(file, { mode: 0o600 });
gz.pipe(sink);
const write = async (line) => { if (!gz.write(line + "\n")) await once(gz, "drain"); };

const counts = {};
// one snapshot, so the copy is consistent even while Pearl OS keeps working
await sql.begin("isolation level repeatable read read only", async (tx) => {
  const [{ n: migrations }] = await tx`select count(*)::int as n from drizzle.__drizzle_migrations`;
  const tables = (await tx`select tablename from pg_tables where schemaname = 'public' order by tablename`).map((r) => r.tablename);
  await write(JSON.stringify({ pearl: 1, migrations, tables, at: new Date().toISOString() }));
  for (const name of tables) {
    counts[name] = 0;
    // rows stay as text exactly as the database wrote them, so big numbers and dates are never altered on the way
    await tx.unsafe(`select to_jsonb(x)::text as row from "${name}" x`).cursor(500, async (rows) => {
      for (const r of rows) await write(name + "\t" + r.row);
      counts[name] += rows.length;
    });
  }
  await write(JSON.stringify({ end: true, counts }));
});
gz.end();
await once(sink, "close");
await sql.end();

const total = Object.values(counts).reduce((a, b) => a + b, 0);
if (outArg) { console.log(`${total} rows from ${Object.keys(counts).length} tables`); process.exit(0); }

// the secret that encrypts saved keys: without it they would all have to be typed in again on the server
const secretFile = join(root, ".local", "secret");
const secret = (process.env.SESSION_SECRET || (existsSync(secretFile) ? readFileSync(secretFile, "utf8") : "")).trim();
if (secret.length >= 32) { writeFileSync(join(out, "secret"), secret + "\n", { mode: 0o600 }); chmodSync(join(out, "secret"), 0o600); }
else console.warn("No secret found in .local/secret. Saved keys and mailbox passwords will need typing in again on the server.");
// so the server knows where the local models live
writeFileSync(join(out, "from"), hostname().replace(/\.local$/i, "") + "\n");

console.log(`Saved ${total} rows from ${Object.keys(counts).length} tables to .move/data.ndjson.gz`);
