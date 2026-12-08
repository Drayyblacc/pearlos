import "server-only";
import { createHash } from "node:crypto";
import { Writable } from "node:stream";
import { Client, FTPError } from "basic-ftp";
import { ftpLogin } from "./twentyi";
import { ftpPath, signsIn } from "./malwarefix";

/**
 * Reaching one site's files over FTP, for quarantine only. Three things can be done here and nothing else:
 * move one flagged file out of the website, move it back, and delete a file that is already in quarantine.
 * The connection is always encrypted. The password comes from 20i for the length of one job and is never kept.
 */

// PEARL_FTP_TEST is for tests only: a port to use, which also accepts the test server's own certificate.
const TEST_PORT = Number(process.env.PEARL_FTP_TEST) || 0;
const HOSTS = /(^|\.)(stackcp\.com|stackcp\.net|20i\.com)$/i;
const MAX_READ = 2 * 1024 * 1024;

const dirOf = (p: string) => p.slice(0, p.lastIndexOf("/"));
const exists = async (c: Client, p: string) => { try { await c.size(p); return true; } catch { return false; } };

async function withSite<T>(packageId: string, job: (c: Client, home: string) => Promise<T>): Promise<T> {
  const login = await ftpLogin(packageId);
  if (!TEST_PORT && !HOSTS.test(login.host)) throw new Error(`20i gave an FTP server name Pearl OS does not expect (${login.host.slice(0, 80)}), so it did not connect.`);
  const c = new Client(40_000);
  try {
    try {
      await c.access({ host: login.host, port: TEST_PORT || 21, user: login.user, password: login.password, secure: true, secureOptions: TEST_PORT ? { rejectUnauthorized: false } : undefined });
    } catch (e) {
      const code = e instanceof FTPError ? e.code : 0;
      if (code === 530 || login.locked) throw new Error(`${login.locked || "The site's FTP refused the sign in"}. In 20i open the site, FTP Security, and unlock FTP for a few hours, then try again. Pearl OS never unlocks it by itself.`);
      throw new Error(`Could not connect to the site's files: ${(e as Error).message.slice(0, 160)}`);
    }
    const home = (await c.pwd()).replace(/\/$/, "");
    return await job(c, home);
  } finally { c.close(); }
}

async function readSmall(c: Client, path: string, size: number) {
  if (size > MAX_READ) return { sha256: null as string | null, signs: [`Too large to look inside (${Math.round(size / 1024)} KB)`] };
  const parts: Buffer[] = [];
  await c.downloadTo(new Writable({ write(chunk, _enc, cb) { parts.push(Buffer.from(chunk)); cb(); } }), path);
  const buf = Buffer.concat(parts);
  return { sha256: createHash("sha256").update(buf).digest("hex"), signs: signsIn(buf.toString("latin1")) };
}

/** Moves one file out of the website into the quarantine folder. The file is renamed across, never copied and deleted. */
export async function moveToQuarantine(packageId: string, path: string, heldAt: string) {
  const src = ftpPath(path);
  if (!src || src !== path || !heldAt.startsWith("pearlos_quarantine/") || /(^|\/)\.\.(\/|$)/.test(heldAt)) throw new Error("That path is not one Pearl OS will touch.");
  return withSite(packageId, async (c, home) => {
    const from = `${home}/${src}`, to = `${home}/${heldAt}`;
    let size: number;
    try { size = await c.size(from); } catch { throw new Error("The file is no longer there. It may already have been dealt with: start a new scan."); }
    const seen = await readSmall(c, from, size).catch(() => ({ sha256: null, signs: ["Could not be read before it was moved"] }));
    await c.ensureDir(dirOf(to));
    await c.cd(home || "/");
    if (await exists(c, to)) throw new Error("A file is already held under that name.");
    await c.rename(from, to);
    if (!(await exists(c, to)) || (await exists(c, from))) throw new Error("The move did not complete as expected. Check the file in 20i's File Manager.");
    return { size, ...seen };
  });
}

/** Puts a quarantined file back exactly where it was. Refuses if something has since appeared in its place. */
export async function putBack(packageId: string, path: string, heldAt: string) {
  const dest = ftpPath(path);
  if (!dest || dest !== path || !heldAt.startsWith("pearlos_quarantine/") || /(^|\/)\.\.(\/|$)/.test(heldAt)) throw new Error("That path is not one Pearl OS will touch.");
  return withSite(packageId, async (c, home) => {
    const from = `${home}/${heldAt}`, to = `${home}/${dest}`;
    if (!(await exists(c, from))) throw new Error("The file is no longer in quarantine.");
    if (await exists(c, to)) throw new Error("There is now another file where this one used to be, so it was not put back.");
    await c.ensureDir(dirOf(to));
    await c.cd(home || "/");
    await c.rename(from, to);
  });
}

/** Deletes a file that is in quarantine. This is the only delete Pearl OS can do on a site, and only inside the quarantine folder. */
export async function deleteHeld(packageId: string, heldAt: string) {
  if (!heldAt.startsWith("pearlos_quarantine/") || /(^|\/)\.\.(\/|$)/.test(heldAt) || heldAt.endsWith("/")) throw new Error("Only a file in quarantine can be removed.");
  return withSite(packageId, async (c, home) => {
    const at = `${home}/${heldAt}`;
    if (!(await exists(c, at))) return "It was already gone from quarantine";
    await c.remove(at);
    return "Removed from quarantine for good";
  });
}
