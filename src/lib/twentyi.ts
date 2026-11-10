import "server-only";
import { getSecret } from "./secrets";

// 20i reseller API: the general API key, base64 encoded, as a bearer token.
// PEARL_TWENTYI_BASE is for tests only.
const BASE = () => (process.env.PEARL_TWENTYI_BASE || "https://api.20i.com").replace(/\/$/, "");

async function call(path: string, init?: { method: "POST"; body: unknown }) {
  const key = await getSecret("TWENTYI_API_KEY");
  if (!key) throw new Error("20i is not connected. Add the general API key in Settings, Connections.");
  const r = await fetch(`${BASE()}${path}`, {
    method: init?.method ?? "GET",
    headers: { authorization: `Bearer ${Buffer.from(key.trim()).toString("base64")}`, accept: "application/json", ...(init ? { "content-type": "application/json" } : {}) },
    body: init ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(25000),
    cache: "no-store",
  });
  if (!r.ok) throw Object.assign(new Error(`20i answered ${r.status}: ${(await r.text()).slice(0, 200)}`), { status: r.status });
  const text = await r.text();
  try { return JSON.parse(text); } catch { return text; }
}
const api = (path: string) => call(path);

/** Anything that looks like a password, key or token is dropped before it leaves this file, so it never reaches a page or the assistant. */
const SECRET_KEY = /pass(word)?|secret|token|auth_?code|credential|private|api_?key|^key$|^hash$|salt|sso/i;
export function mask(v: unknown, depth = 0): unknown {
  if (depth > 8 || v == null) return v;
  if (Array.isArray(v)) return v.map((x) => mask(x, depth + 1));
  if (typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) { if (SECRET_KEY.test(k) && (typeof x === "string" || typeof x === "number")) continue; out[k] = mask(x, depth + 1); }
    return out;
  }
  return v;
}

export type Part = { ok: boolean; data: unknown; error: string; missing: boolean; path: string; at: number };
const cache = new Map<string, Part>();
const TTL = 5 * 60_000;

/** One read from 20i. Never throws: a part that 20i does not offer for a package comes back marked missing. Kept for five minutes. */
export async function read(path: string, fresh = false): Promise<Part> {
  const hit = cache.get(path);
  if (hit && !fresh && Date.now() - hit.at < TTL) return hit;
  let part: Part;
  try { part = { ok: true, data: mask(await api(path)), error: "", missing: false, path, at: Date.now() }; }
  catch (e) {
    const status = (e as { status?: number }).status;
    part = { ok: false, data: null, error: (e as Error).name === "TimeoutError" ? "20i did not answer in time" : (e as Error).message, missing: status === 404 || status === 400 || status === 405, path, at: Date.now() };
  }
  if (cache.size > 600) cache.clear();
  // a failure is only remembered briefly so a retry is quick to come
  cache.set(path, part.ok || part.missing ? part : { ...part, at: Date.now() - TTL + 20_000 });
  return part;
}
export async function readMany<K extends string>(paths: Record<K, string>, fresh = false): Promise<Record<K, Part>> {
  const keys = Object.keys(paths) as K[];
  const parts = await Promise.all(keys.map((k) => read(paths[k], fresh)));
  return Object.fromEntries(keys.map((k, i) => [k, parts[i]])) as Record<K, Part>;
}
/** Tries each address in turn and returns the first that 20i answers. */
export async function readFirst(paths: string[], fresh = false): Promise<Part> {
  let last: Part | null = null;
  for (const p of paths) { last = await read(p, fresh); if (last.ok) return last; }
  return last!;
}

export const safeId = (id: string) => (/^[\w.-]{1,80}$/.test(id) ? id : "");

export type Hosting = { id: string; name: string; type: string; enabled: boolean | null; names: string[]; created: Date | null; users: number };
export type Domain = { id: string; name: string; expiry: Date | null };

const pick = (o: Record<string, unknown>, ...keys: string[]) => { for (const k of keys) if (o[k] != null && o[k] !== "") return o[k]; return null; };
const when = (v: unknown) => { if (v == null || v === "") return null; const d = new Date(typeof v === "number" && v < 1e11 ? v * 1000 : String(v)); return isNaN(d.getTime()) ? null : d; };

export async function listHosting(): Promise<Hosting[]> {
  const j = await api("/package");
  return (Array.isArray(j) ? j : []).map((p: Record<string, unknown>) => ({
    id: String(pick(p, "id") ?? ""), name: String(pick(p, "name", "domain") ?? "unnamed"),
    type: String(pick(p, "packageTypeName", "packageType", "type") ?? ""), enabled: typeof p.enabled === "boolean" ? p.enabled : null,
    names: Array.isArray(p.names) ? p.names.map(String) : [], created: when(pick(p, "created")),
    users: Array.isArray(p.stackUsers) ? p.stackUsers.length : 0,
  }));
}

export async function listDomains(): Promise<Domain[]> {
  const j = await api("/domain");
  return (Array.isArray(j) ? j : []).map((d: Record<string, unknown>) => {
    const exp = pick(d, "expiryDate", "expiry_date", "expires", "expiry");
    return { id: String(pick(d, "id") ?? ""), name: String(pick(d, "name", "domain") ?? ""), expiry: when(exp) };
  });
}

export const testTwentyi = async () => (await listHosting()).length;

/** Everything 20i will tell us about one hosting package, grouped the way the page shows it. Every address here is a read. */
export const PACKAGE_PARTS = {
  overview: { package: "", web: "/web", limits: "/limits", stackUsers: "/stackUserList", documentRoots: "/web/documentRoots" },
  usage: { usage: "/web/usage", bandwidth: "/web/bandwidthStats", webLimits: "/web/limits", cdn: "/web/cdnStats" },
  security: { malwareScan: "/web/malwareScan", malwareReport: "/web/malwareReport", certificates: "/web/certificates", forceSsl: "/web/forceSsl", blockedIps: "/web/blockedIpAddresses", blockedCountries: "/web/blockedCountries", maintenance: "/web/maintenanceMode", hotlinking: "/web/preventHotlinking" },
  wordpress: { installed: "/web/wordpressIsInstalled", version: "/web/wordpressVersion", checksum: "/web/wordpressChecksum", plugins: "/web/wordpressPlugins", themes: "/web/wordpressThemes", users: "/web/wordpressUsers", settings: "/web/wordpressSettings" },
  software: { php: "/web/phpVersion", applications: "/web/installedApplications", cache: "/web/stackCache", databases: "/web/mysqlDatabases", subdomains: "/web/subdomains", redirects: "/web/redirects", tasks: "/web/tasks", indexing: "/web/directoryIndexing" },
  email: { forwarders: "/allMailForwarders" },
  logs: { logs: "/web/logs" },
} as const;
export type PackageTab = keyof typeof PACKAGE_PARTS;

export async function packageTab(id: string, tab: PackageTab, fresh = false) {
  const pid = safeId(id);
  if (!pid) throw new Error("Unknown package");
  const spec = PACKAGE_PARTS[tab] as Record<string, string>;
  return readMany(Object.fromEntries(Object.entries(spec).map(([k, p]) => [k, `/package/${pid}${p}`])), fresh);
}

/** Mail set up on a package: one read per domain name on it (at most eight). */
export async function packageMail(id: string, names: string[], fresh = false) {
  const pid = safeId(id);
  const doms = [...new Set(names.map((n) => n.replace(/^www\./, "")).filter((n) => safeId(n)))].slice(0, 8);
  const parts = await Promise.all(doms.map((d) => read(`/package/${pid}/email/${d}`, fresh)));
  return doms.map((d, i) => ({ domain: d, part: parts[i] }));
}

const DOMAIN_PARTS = { dns: "/dns", nameservers: "/nameservers", expiry: "/upstreamExpiryDate", privacy: "/privacy", whois: "/whois", contacts: "/contacts", transfer: "/pendingTransferStatus" } as const;
/** A domain's records. 20i files these under the domain, or under the package the domain belongs to, so both are tried. */
export async function domainParts(id: string, packageId: string | null, fresh = false) {
  const did = safeId(id), pid = packageId ? safeId(packageId) : "";
  if (!did) throw new Error("Unknown domain");
  const keys = Object.keys(DOMAIN_PARTS) as (keyof typeof DOMAIN_PARTS)[];
  const parts = await Promise.all(keys.map((k) => readFirst([`/domain/${did}${DOMAIN_PARTS[k]}`, ...(pid ? [`/package/${pid}/domain/${did}${DOMAIN_PARTS[k]}`] : [])], fresh)));
  return Object.fromEntries(keys.map((k, i) => [k, parts[i]])) as Record<keyof typeof DOMAIN_PARTS, Part>;
}

/** The account as a whole. */
export const accountParts = (fresh = false) => readMany({ count: "/reseller/*/packageCount", types: "/reseller/*/packageTypes", users: "/reseller/*/susers", cloud: "/cloud_server" }, fresh);

/** Asks 20i to run a new malware scan on a package. The one thing here that is not a read; it changes nothing on the site. */
export async function requestMalwareScan(id: string) {
  const pid = safeId(id);
  if (!pid) throw new Error("Unknown package");
  await call(`/package/${pid}/web/malwareScan`, { method: "POST", body: { LockState: "new" } });
  cache.delete(`/package/${pid}/web/malwareScan`); cache.delete(`/package/${pid}/web/malwareReport`);
}
