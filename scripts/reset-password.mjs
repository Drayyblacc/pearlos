// Run on the computer that hosts Pearl OS, when someone has forgotten how to sign in.
//   node scripts/reset-password.mjs                 lists the accounts
//   node scripts/reset-password.mjs EMAIL           asks for a new password for that account
//   node scripts/reset-password.mjs EMAIL --clear-two-step   also removes two step sign in, if the authenticator app was lost
// The new password is typed here and never shown or stored anywhere but the database, scrambled.
// The account is signed out everywhere, and the reset is written to the activity log.
import postgres from "postgres";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

let dbPort = process.env.PEARL_DB_PORT || 54329;
try { dbPort = JSON.parse(readFileSync(join(process.cwd(), ".local", "running.json"), "utf8")).dbPort || dbPort; } catch { /* not started through local.mjs */ }
const sql = postgres(process.env.DATABASE_URL || `postgresql://pearl:pearl@localhost:${dbPort}/pearl`, { max: 1, onnotice: () => {}, connect_timeout: 5 });
const bye = async (msg, code = 0) => { console.log(msg); await sql.end(); process.exit(code); };

try { await sql`select 1`; } catch { console.error("\nPearl OS is not running here, so its database cannot be reached. Start it first (npm run server start).\n"); process.exit(1); }

const email = (process.argv[2] || "").trim().toLowerCase();
const users = await sql`select id, name, email, role, totp_enabled from users order by (role = 'OWNER') desc, email`;
if (!email || email.startsWith("--")) {
  console.log("\nAccounts on this Pearl OS:\n");
  for (const u of users) console.log(`  ${u.email}   (${u.name}, ${String(u.role).toLowerCase()}${u.totp_enabled ? ", two step sign in on" : ""})`);
  await bye("\nTo set a new password for one of them:  node scripts/reset-password.mjs THEIR-EMAIL\n");
}
const user = users.find((u) => u.email.toLowerCase() === email);
if (!user) await bye(`\nNo account uses ${email}. Run this with no email to see the accounts.\n`, 1);

let piped = null; // when the answers are fed in from a file or another program instead of typed
function ask(label) {
  return new Promise((resolve) => {
    process.stdout.write(label);
    const input = process.stdin;
    let value = "";
    if (!input.isTTY) { piped ??= readFileSync(0, "utf8").split("\n"); process.stdout.write("\n"); return resolve(piped.shift() ?? ""); }
    input.setRawMode(true); input.resume(); input.setEncoding("utf8");
    const onData = (chunk) => {
      for (const c of chunk) {
        if (c === "\r" || c === "\n") { input.setRawMode(false); input.pause(); input.off("data", onData); process.stdout.write("\n"); return resolve(value); }
        if (c === "\u0003") { input.setRawMode(false); process.stdout.write("\n"); process.exit(1); }
        if (c === "\u007f" || c === "\b") value = value.slice(0, -1); else value += c;
      }
    };
    input.on("data", onData);
  });
}

console.log(`\nNew password for ${user.email} (${user.name}). What you type is not shown.`);
const first = await ask("New password: ");
if (first.length < 10) await bye("Use at least 10 characters. Nothing was changed.", 1);
const second = await ask("Type it again: ");
if (first !== second) await bye("The two did not match. Nothing was changed.", 1);

const clearTwoStep = process.argv.includes("--clear-two-step");
const hash = await bcrypt.hash(first, 12);
await sql.begin(async (tx) => {
  if (clearTwoStep) await tx`update users set password_hash = ${hash}, totp_enabled = false, totp_secret = null, totp_backup = '{}', totp_last_step = 0 where id = ${user.id}`;
  else await tx`update users set password_hash = ${hash} where id = ${user.id}`;
  await tx`update sessions set revoked = true where user_id = ${user.id}`;
  await tx`insert into activity_log (id, actor_type, user_id, action, entity, entity_id, summary) values (${randomUUID()}, 'SYSTEM', ${user.id}, 'update', 'user', ${user.id}, ${`Password for ${user.email} reset from the server console${clearTwoStep ? ", two step sign in cleared" : ""}`})`;
});
await bye(`\nDone. Sign in as ${user.email} with the new password.${user.totp_enabled && !clearTwoStep ? " Two step sign in is still on, so you will be asked for the code." : ""}\n`);
