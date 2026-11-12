// Loads a file made by export-data.mjs into this server's database.
//   node scripts/import-data.mjs .move/data.ndjson.gz            only into an empty database
//   node scripts/import-data.mjs .move/data.ndjson.gz --replace  wipe what is here and load the file
// All or nothing: if anything fails, the database is left exactly as it was.
import postgres from "postgres";
import { createGunzip } from "node:zlib";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

const file = process.argv[2];
const replace = process.argv.includes("--replace");
if (!file) { console.error("Give the file to load, for example: node scripts/import-data.mjs .move/data.ndjson.gz"); process.exit(1); }

const sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
const fail = async (msg) => { console.error("\n" + msg + "\n"); await sql.end(); process.exit(1); };

const lines = createInterface({ input: createReadStream(file).pipe(createGunzip()), crlfDelay: Infinity })[Symbol.asyncIterator]();
const first = await lines.next();
let head;
try { head = JSON.parse(first.value); } catch { await fail("This is not a Pearl OS data file."); }
if (head?.pearl !== 1) await fail("This is not a Pearl OS data file.");

const [{ n: migrations }] = await sql`select count(*)::int as n from drizzle.__drizzle_migrations`;
if (migrations !== head.migrations) await fail(`The data file and this server are on different versions (file ${head.migrations}, server ${migrations}). Send the code and the data together from the same computer, then try again.`);

const here = (await sql`select tablename from pg_tables where schemaname = 'public'`).map((r) => r.tablename);
const missing = head.tables.filter((n) => !here.includes(n));
if (missing.length) await fail(`This server has no table called ${missing.join(", ")}. The code here is older than the data.`);

const [{ n: users }] = await sql`select count(*)::int as n from users`;
if (users > 0 && !replace) await fail(`This server already has ${users} user(s). Nothing was changed. To throw away what is here and load the file, add --replace.`);

const loaded = {};
let ended = null;
try {
  await sql.begin(async (tx) => {
    // links between tables are taken off while loading and put back after, which also re-checks every row
    const fks = await tx`
      select c.conname as name, c.conrelid::regclass::text as tbl, pg_get_constraintdef(c.oid) as def
      from pg_constraint c join pg_namespace n on n.oid = c.connamespace
      where c.contype = 'f' and n.nspname = 'public'`;
    for (const f of fks) await tx.unsafe(`alter table ${f.tbl} drop constraint "${f.name}"`);
    await tx.unsafe(`truncate ${here.map((n) => `"${n}"`).join(", ")}`);

    let name = null, batch = [], size = 0;
    const flush = async () => {
      if (!batch.length) return;
      await tx.unsafe(`insert into "${name}" select * from jsonb_populate_recordset(null::"${name}", $1::text::jsonb)`, ["[" + batch.join(",") + "]"]);
      loaded[name] = (loaded[name] || 0) + batch.length;
      batch = []; size = 0;
    };
    for (;;) {
      const { value: line, done } = await lines.next();
      if (done) break;
      if (!line) continue;
      if (line[0] === "{") { ended = JSON.parse(line); continue; }
      const tab = line.indexOf("\t");
      const tname = line.slice(0, tab);
      if (!head.tables.includes(tname)) throw new Error("Unknown table in the file: " + tname);
      if (tname !== name) { await flush(); name = tname; }
      batch.push(line.slice(tab + 1));
      size += line.length;
      if (batch.length >= 500 || size > 8_000_000) await flush();
    }
    await flush();

    if (!ended?.end) throw new Error("The file is cut short. Make it again with export-data.mjs.");
    for (const [n, c] of Object.entries(ended.counts)) if ((loaded[n] || 0) !== c) throw new Error(`Table ${n}: the file promised ${c} rows, ${loaded[n] || 0} arrived.`);

    for (const f of fks) await tx.unsafe(`alter table ${f.tbl} add constraint "${f.name}" ${f.def}`);
    // counters behind numbered columns continue after the highest number loaded
    const seqs = await tx`
      select a.attrelid::regclass::text as tbl, a.attname as col, pg_get_serial_sequence(a.attrelid::regclass::text, a.attname) as seq
      from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
        and pg_get_serial_sequence(a.attrelid::regclass::text, a.attname) is not null`;
    for (const s of seqs) await tx.unsafe(`select setval('${s.seq}', greatest((select coalesce(max("${s.col}"), 0) from ${s.tbl}), 1))`);
  });
} catch (e) {
  await fail("Nothing was loaded, the database is as it was. Reason: " + (e?.message || e));
}
await sql.end();
const total = Object.values(loaded).reduce((a, b) => a + b, 0);
console.log(`Loaded ${total} rows into ${Object.keys(loaded).length} tables. Data from ${head.at}.`);
