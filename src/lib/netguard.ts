import "server-only";
import { lookup } from "dns/promises";
import { isIP } from "net";

/**
 * Stops Pearl OS from being used to reach machines inside its own network (the database, the router,
 * cloud metadata addresses). Every outbound address a person or the AI can choose goes through here.
 */
const PRIVATE_V4 = [
  /^0\./, /^10\./, /^127\./, /^169\.254\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // carrier NAT
  /^192\.0\.0\./, /^198\.1[89]\./, /^(22[4-9]|2[3-5]\d)\./, // protocol, benchmark, multicast and reserved
];
function isPrivate(ip: string): boolean {
  const a = ip.toLowerCase();
  if (isIP(a) === 4) return PRIVATE_V4.some((re) => re.test(a));
  if (a === "::" || a === "::1") return true;
  const mapped = a.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivate(mapped[1]);
  if (a.startsWith("::ffff:")) return true; // mapped address in hex form
  return /^f[cd]/.test(a) || /^fe[89ab]/.test(a) || /^ff/.test(a) || a.startsWith("64:ff9b:");
}

// only for automated tests on a closed machine; never set on a server
const testing = () => process.env.PEARL_ALLOW_PRIVATE_FETCH === "1";

/** Throws unless every address the host resolves to is on the public internet. */
export async function assertPublicHost(hostname: string) {
  const host = hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (!host) throw new Error("That is not a valid address");
  if (testing()) return;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) throw new Error("Private network addresses cannot be used");
  const addrs = isIP(host) ? [host] : (await lookup(host, { all: true })).map((x) => x.address);
  if (!addrs.length || addrs.some(isPrivate)) throw new Error("Private network addresses cannot be used");
}

export async function assertPublic(u: URL) {
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("Only http and https pages can be read");
  if (u.username || u.password) throw new Error("Addresses with a username or password in them are not allowed");
  await assertPublicHost(u.hostname);
}

/** fetch for addresses chosen by a person or the AI: checks the first address and every redirect hop. */
export async function safeFetch(url: string, init: RequestInit = {}, maxHops = 5): Promise<Response> {
  let u = new URL(url);
  for (let hop = 0; hop <= maxHops; hop++) {
    await assertPublic(u);
    const r = await fetch(u, { ...init, redirect: "manual" });
    if (r.status < 300 || r.status >= 400 || !r.headers.get("location")) return r;
    await r.body?.cancel().catch(() => {});
    u = new URL(r.headers.get("location")!, u);
  }
  throw new Error("Too many redirects");
}
