import "server-only";
import { X509Certificate } from "crypto";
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

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
/**
 * What is needed to reach a site's files over FTP: the server, and the main FTP user's name and password, which 20i
 * holds for its own File Manager. This is the only place a password leaves this file. It goes to the FTP connection
 * and nowhere else: it is never stored, logged or shown. locked says FTP is switched off or locked for that user.
 */
export async function ftpLogin(id: string): Promise<{ host: string; user: string; password: string; locked: string }> {
  const pid = safeId(id);
  if (!pid) throw new Error("Unknown package");
  let web = obj(await call(`/package/${pid}/web`));
  if ("result" in web && "success" in web) web = obj(web.result);
  const cred = obj((Array.isArray(web.ftp_credentials) ? web.ftp_credentials : [])[0]);
  const host = String(obj(web.info).ftpserver ?? ""), user = String(cred.username ?? ""), password = String(cred.password ?? "");
  if (!host || !user || !password) throw new Error("20i did not give FTP details for this site, so its files cannot be reached from here.");
  let locked = "";
  try {
    const users = await call(`/package/${pid}/web/ftpusers`);
    const me = obj((Array.isArray(users) ? users : []).map(obj).find((u) => String(u.Username) === user || u.isPrimary === true));
    const until = me.UnlockedUntil ? new Date(String(me.UnlockedUntil).replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(me.UnlockedUntil)) ? "" : "Z")) : null;
    if (me.Enabled === false) locked = "FTP is switched off for this site";
    else if (me.IsLocked === true && !(until && until.getTime() > Date.now())) locked = "FTP is locked for this site";
  } catch { /* the lock state is a courtesy: the connection itself says if it is refused */ }
  return { host, user, password, locked };
}
/** A change sent to 20i. Used only by site maintenance, after a person has approved it. */
export const post = async (path: string, body: unknown) => { const r = mask(await call(path, { method: "POST", body })); for (const k of [...cache.keys()]) if (k.startsWith(path.split("/").slice(0, 3).join("/"))) cache.delete(k); return r; };
export const statusOf = (e: unknown) => (e as { status?: number })?.status ?? 0;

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

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/**
 * Makes 20i's answers easier to use without changing what they say:
 * an answer wrapped as { code, success, message, result } becomes its result; a certificate's long encoded text
 * becomes its dates and issuer; a malware scan's text result becomes readable fields.
 */
function tidy(v: unknown): unknown {
  if (isObj(v) && "result" in v && "success" in v && "code" in v) return tidy(v.result);
  if (Array.isArray(v)) return v.map((x) => {
    if (!isObj(x)) return x;
    if (typeof x.certificatePem === "string") {
      const { certificatePem, ...rest } = x;
      try { const c = new X509Certificate(certificatePem); return { ...rest, validFrom: new Date(c.validFrom).toISOString(), validTo: new Date(c.validTo).toISOString(), issuer: (c.issuer.match(/(?:^|\n)O=([^\n]+)/)?.[1] ?? c.issuer.split("\n").pop() ?? "").trim() }; } catch { return rest; }
    }
    if (typeof x.outputText === "string" && /^\s*\{/.test(x.outputText)) { try { const { outputText, ...rest } = x; return { ...rest, output: JSON.parse(outputText) }; } catch { return x; } }
    return x;
  });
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
  try { part = { ok: true, data: tidy(mask(await api(path))), error: "", missing: false, path, at: Date.now() }; }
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
  usage: { usage: "/web/usage", bandwidth: "/web/bandwidthStats", cdn: "/web/cdnStats" },
  security: { malwareScan: "/web/malwareScan", malwareReport: "/web/malwareReport", vulnerabilities: "/web/softwareVulnerabilities", certificates: "/web/certificates", forceSsl: "/web/forceSSL", blockedIps: "/web/blockedIpAddresses", blockedCountries: "/web/blockedCountries", maintenance: "/web/maintenanceMode", hotlinking: "/web/preventHotlinking" },
  wordpress: { installed: "/web/wordpressIsInstalled", version: "/web/wordpressVersion", checksum: "/web/wordpressChecksum", plugins: "/web/wordpressPlugins", themes: "/web/wordpressThemes", users: "/web/wordpressUsers", admins: "/web/wordpressAdministrators", settings: "/web/wordpressSettings" },
  software: { php: "/web/phpVersion", applications: "/web/installedApplications", cache: "/web/stackCache", databases: "/web/mysqlDatabases", subdomains: "/web/subdomains", redirects: "/web/redirects", tasks: "/web/tasks", indexing: "/web/directoryIndexing" },
  email: {},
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

/* ---------- reading 20i's security answers ---------- */

export type Malware = { scanned: Date | null; status: string; infected: boolean; files: string[]; warned: string[] } | null;
/** The newest malware scan of a package, from what /web/malwareScan returns. */
export function malwareOf(data: unknown): Malware {
  const list = (Array.isArray(data) ? data : []).filter(isObj);
  if (!list.length) return null;
  const last = [...list].sort((a, b) => String(b.created ?? "").localeCompare(String(a.created ?? "")))[0];
  const out = isObj(last.output) ? last.output : {};
  const names = (v: unknown) => (Array.isArray(v) ? v.map(String) : isObj(v) ? Object.entries(v).map(([k, x]) => (typeof x === "string" && x ? `${k} (${x})` : k)) : []);
  const files = names(out.infectedFiles), warned = names(out.warnedFiles);
  return { scanned: when(typeof last.created === "string" ? last.created.replace(" ", "T") + "Z" : last.created), status: String(last.status ?? ""), infected: out.isInfected === true || files.length > 0, files, warned };
}

export type LogHit = { host: string; ip: string; at: Date | null; method: string; path: string; status: number; bytes: number; referer: string; agent: string };
const LINE = /^(\S+) (\S+) \S+ \S+ \[([^\]]+)\] "(\S+) (\S+)[^"]*" (\d{3}) (\S+) "([^"]*)" "([^"]*)"/;
const logDate = (s: string) => { const m = s.match(/^(\d{2})\/(\w{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-]\d{4})/); if (!m) return null; const d = new Date(`${m[1]} ${m[2]} ${m[3]} ${m[4]}:${m[5]}:${m[6]} GMT${m[7]}`); return isNaN(d.getTime()) ? null : d; };
const DOORS = /wp-login\.php|xmlrpc\.php|\/wp-admin\/(?!admin-ajax)|\/administrator|\/admin\/login|\/user\/login|phpmyadmin/i;
const PROBES = /\/\.env|\/\.git|\/\.aws|wp-config|\.sql(\b|$)|\.bak(\b|$)|\/vendor\/phpunit|eval-stdin|\/cgi-bin\/|\.\.\/|\/etc\/passwd|shell\.php|wso\.php|alfa|\/backup|union(\+|%20)select|<script|base64_decode/i;
const BOT = /bot|crawl|spider|slurp|bing|google|yandex|duckduck|ahrefs|semrush|facebookexternalhit|uptime|monitor|curl|wget|python|go-http|scrapy/i;

/**
 * Reads the access log 20i keeps for a package and pulls out what matters for security:
 * who is hammering the login pages, who is probing for files that should not be reachable, and where errors are.
 */
export function analyseLog(text: string) {
  const hits: LogHit[] = [];
  for (const line of text.split("\n")) {
    const m = line.match(LINE);
    // Pearl OS's own checks are never counted as visitors or suspects
    if (m && !/PearlOS/i.test(m[9])) hits.push({ host: m[1], ip: m[2], at: logDate(m[3]), method: m[4], path: m[5].slice(0, 300), status: Number(m[6]), bytes: Number(m[7]) || 0, referer: m[8], agent: m[9] });
  }
  const tally = <K extends string>(keys: K[]) => { const c = new Map<K, number>(); for (const k of keys) c.set(k, (c.get(k) ?? 0) + 1); return [...c.entries()].sort((a, b) => b[1] - a[1]); };
  const times = hits.map((h) => h.at?.getTime() ?? 0).filter(Boolean);
  const byIp = new Map<string, LogHit[]>();
  for (const h of hits) byIp.set(h.ip, [...(byIp.get(h.ip) ?? []), h]);
  const visitors = [...byIp.entries()].map(([ip, list]) => {
    const login = list.filter((h) => DOORS.test(h.path)), loginPosts = login.filter((h) => h.method === "POST").length;
    const probes = list.filter((h) => PROBES.test(h.path)).length, notFound = list.filter((h) => h.status === 404).length;
    const why = loginPosts >= 10 ? `${loginPosts} login attempts` : probes >= 3 ? `${probes} probes for sensitive files` : notFound >= 25 && notFound / list.length > 0.6 ? `${notFound} requests for pages that do not exist (scanning)` : login.length >= 20 ? `${login.length} hits on login pages` : "";
    return { ip, hits: list.length, loginPosts, probes, notFound, bot: BOT.test(list[0].agent), agent: list[0].agent.slice(0, 90), why };
  }).sort((a, b) => b.hits - a.hits);
  return {
    lines: hits.length, from: times.length ? new Date(Math.min(...times)) : null, to: times.length ? new Date(Math.max(...times)) : null,
    status: { ok: hits.filter((h) => h.status < 300).length, redirect: hits.filter((h) => h.status >= 300 && h.status < 400).length, refused: hits.filter((h) => h.status === 401 || h.status === 403).length, notFound: hits.filter((h) => h.status === 404).length, otherClient: hits.filter((h) => h.status >= 400 && h.status < 500 && ![401, 403, 404].includes(h.status)).length, server: hits.filter((h) => h.status >= 500).length },
    bots: hits.filter((h) => BOT.test(h.agent)).length,
    loginHits: hits.filter((h) => DOORS.test(h.path)).length, probeHits: hits.filter((h) => PROBES.test(h.path)).length,
    visitors: visitors.slice(0, 12), suspects: visitors.filter((v) => v.why).slice(0, 12),
    paths: tally(hits.map((h) => h.path.split("?")[0])).slice(0, 10),
    probes: tally(hits.filter((h) => PROBES.test(h.path) || DOORS.test(h.path)).map((h) => h.path.split("?")[0])).slice(0, 10),
    errors: hits.filter((h) => h.status >= 500).slice(-8).map((h) => ({ at: h.at, path: h.path, status: h.status })),
  };
}
export type LogReport = ReturnType<typeof analyseLog>;
