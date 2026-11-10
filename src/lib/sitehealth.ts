import "server-only";
import tls from "tls";
import net from "net";
import { createHash } from "crypto";
import { lookup, resolveNs } from "dns/promises";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import type { Monitor } from "@/db/schema";
import { assertPublic, assertPublicHost, safeFetch } from "./netguard";
import { closeIncident, openIncident } from "./monitoring";

/**
 * The full health check. It looks at a site the way a visitor's browser would, from outside:
 * how fast each stage is, where the name points, the certificate, what the page shows, signs that
 * it has been tampered with, files left exposed, and which browser protections are missing.
 * It cannot see inside the server (blocked logins, firewall hits); those need the server's own logs.
 */

type Level = "critical" | "warning" | "info";
type Finding = { id: string; level: Level; title: string; fix: string };
const UA = "Mozilla/5.0 (compatible; PearlOS-Monitor/1.0)";

/** example.co.uk from www.shop.example.co.uk, good enough to tell "same site" from "somewhere else". */
function baseDomain(host: string) {
  const p = host.toLowerCase().replace(/^www\./, "").split(".");
  const twoPart = /^(co|org|ac|gov|net|me|ltd|plc|com)\.[a-z]{2}$/.test(p.slice(-2).join("."));
  return p.slice(twoPart ? -3 : -2).join(".");
}

const ms = (from: number) => Math.round(performance.now() - from);

async function timeConnect(host: string, port: number, secure: boolean) {
  const t0 = performance.now();
  const ip = (await lookup(host)).address;
  const dns = ms(t0);
  const t1 = performance.now();
  await new Promise<void>((res, rej) => { const s = net.connect({ host: ip, port, timeout: 8000 }, () => { s.destroy(); res(); }); s.on("error", rej); s.on("timeout", () => { s.destroy(); rej(new Error("timeout")); }); });
  const connect = ms(t1);
  let tlsMs = 0, cert: { issuer: string; expires: Date | null; trusted: boolean; why: string } | null = null;
  if (secure) {
    const t2 = performance.now();
    cert = await new Promise((res) => {
      const s = tls.connect({ host: ip, port, servername: host, rejectUnauthorized: false, timeout: 10000 }, () => {
        const c = s.getPeerCertificate();
        const out = { issuer: [c?.issuer?.O, c?.issuer?.CN].filter(Boolean).join(", ") || "unknown", expires: c?.valid_to ? new Date(c.valid_to) : null, trusted: s.authorized, why: s.authorizationError ? String(s.authorizationError) : "" };
        s.end(); res(out);
      });
      s.on("error", () => res(null)); s.on("timeout", () => { s.destroy(); res(null); });
    });
    tlsMs = Math.max(0, ms(t2) - connect);
  }
  return { dns, connect, tls: tlsMs, cert };
}

async function get(url: string, timeout = 15000) {
  const t0 = performance.now();
  const chain: string[] = [];
  let u = new URL(url), r: Response | null = null;
  // redirects are followed by hand so each hop is recorded and checked to be a public address
  for (let hop = 0; hop < 7; hop++) {
    await assertPublic(u);
    const res = await fetch(u, { headers: { "user-agent": UA, accept: "text/html,*/*" }, redirect: "manual", signal: AbortSignal.timeout(timeout), cache: "no-store" });
    const loc = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!loc) { r = res; break; }
    await res.body?.cancel().catch(() => {});
    u = new URL(loc, u); chain.push(u.toString());
  }
  if (!r) throw new Error("Too many redirects");
  const ttfb = ms(t0);
  const buf = await r.arrayBuffer().catch(() => new ArrayBuffer(0));
  const body = new TextDecoder("utf-8", { fatal: false }).decode(buf.slice(0, 1_500_000));
  return { r, body, finalUrl: u, chain, ttfb, total: ms(t0), bytes: buf.byteLength };
}

/** A quick look at one path. Never throws; returns null when the path is not there. */
async function peek(base: URL, path: string) {
  try {
    const r = await safeFetch(new URL(path, base).toString(), { headers: { "user-agent": UA, range: "bytes=0-4095" }, signal: AbortSignal.timeout(8000), cache: "no-store" }, 2);
    if (r.status !== 200 && r.status !== 206 && r.status !== 405) { await r.body?.cancel().catch(() => {}); return null; }
    return { status: r.status, type: r.headers.get("content-type") ?? "", text: (await r.text()).slice(0, 4096) };
  } catch { return null; }
}

const DEFACED = /\b(hacked by|defaced by|pwn(?:e)?d by|h4ck(?:ed)? by|greetz to|cyber (?:army|team|caliphate)|site has been hacked|was here\b.{0,20}(?:hack|team|crew))\b/i;
const SPAM = /\b(viagra|cialis|levitra|slot gacor|situs judi|judi online|togel|bandar bola|agen slot|poker online|casino bonus|payday loans?|replica (?:watches|bags)|buy essay|escort service|xxx videos?)\b/gi;
const CHALLENGE = /(Just a moment\.\.\.|Checking your browser before accessing|Attention Required! \| Cloudflare|DDoS protection by|cf-browser-verification|Verifying you are human)/i;

export async function deepCheck(m: Monitor, opts: { exposure?: boolean } = {}) {
  const u = new URL(m.url);
  const secure = u.protocol === "https:";
  const findings: Finding[] = [];
  const add = (id: string, level: Level, title: string, fix: string) => findings.push({ id, level, title, fix });
  const now = new Date();
  const update: Partial<typeof t.monitors.$inferInsert> = { deepCheckedAt: now };

  try { await assertPublicHost(u.hostname); } catch { await db.update(t.monitors).set(update).where(eq(t.monitors.id, m.id)); return { ok: false, note: "private address" }; }

  // ---- where the name points
  const ips = (await lookup(u.hostname, { all: true }).catch(() => [])).map((a) => a.address).sort();
  let ns: string[] = [];
  for (const d of [...new Set([baseDomain(u.hostname), u.hostname])]) { ns = (await resolveNs(d).catch(() => [])).map((x) => x.toLowerCase()).sort(); if (ns.length) break; }
  if (ips.length) {
    if (m.ips.length && !ips.some((ip) => m.ips.includes(ip)))
      await openIncident(m, { key: "dns", kind: "dns", severity: "warning", once: true, title: "The site moved to a different server address", detail: `Was ${m.ips.join(", ")}, now ${ips.join(", ")}. Expected if you moved hosting or changed a CDN. If you did not, someone has changed the domain's DNS.` });
    update.ips = ips;
  }
  if (ns.length) {
    if (m.nameservers.length && !ns.some((x) => m.nameservers.includes(x)))
      await openIncident(m, { key: "ns", kind: "dns", severity: "critical", once: true, title: "The domain's nameservers changed", detail: `Was ${m.nameservers.join(", ")}, now ${ns.join(", ")}. Whoever controls the nameservers controls the website and email. If you did not do this, check the domain at its registrar now.` });
    update.nameservers = ns;
  }

  // ---- speed of each stage, and the certificate
  const conn = await timeConnect(u.hostname, Number(u.port) || (secure ? 443 : 80), secure).catch(() => null);
  if (conn?.cert) {
    update.sslIssuer = conn.cert.issuer; update.sslTrusted = conn.cert.trusted;
    if (conn.cert.expires) update.sslExpiresAt = conn.cert.expires;
    if (!conn.cert.trusted) {
      const expired = /EXPIRED/.test(conn.cert.why);
      add("ssl-untrusted", "critical", expired ? "The security certificate has expired" : "Browsers do not trust the security certificate", expired ? "Renew the certificate (in 20i: Manage Hosting, SSL/TLS, turn on the free certificate)." : `Install a valid certificate for this exact address. Reason given: ${conn.cert.why || "unknown"}.`);
    }
    if (m.sslIssuer && conn.cert.issuer !== "unknown" && m.sslIssuer !== conn.cert.issuer)
      await openIncident(m, { key: "ssl-issuer", kind: "ssl", severity: "info", once: true, title: "The certificate is now issued by someone else", detail: `Was ${m.sslIssuer}, now ${conn.cert.issuer}. Normal after a hosting or CDN change.` });
  } else if (!secure) {
    add("no-https", "warning", "The site is monitored over plain http", "Use the https address. Without https, visitors' details can be read and changed on the way.");
  }

  const sslBad = findings.find((f) => f.id === "ssl-untrusted");
  if (sslBad) await openIncident(m, { key: "ssl", kind: "ssl", severity: "critical", title: sslBad.title, detail: sslBad.fix });
  else if (conn?.cert) await closeIncident(m.id, "ssl");

  // ---- the page itself
  let page: Awaited<ReturnType<typeof get>> | null = null;
  try { page = await get(m.url); } catch { /* the uptime check reports outages; nothing more to learn here */ }
  if (!page) {
    // the site could not be read, so everything learned last time stays; only the certificate answer is fresh
    const kept = [...findings, ...(m.findings ?? []).filter((f) => f.id !== "ssl-untrusted" && f.id !== "no-https")];
    await db.update(t.monitors).set({ ...update, findings: kept, grade: gradeOf(kept) }).where(eq(t.monitors.id, m.id));
    return { ok: false, note: "page did not load" };
  }
  const { r, body, finalUrl } = page;
  if (!r.ok) {
    // an error page says nothing about the real site, so the last good answers are kept
    await db.update(t.monitors).set(update).where(eq(t.monitors.id, m.id));
    return { ok: false, note: `HTTP ${r.status}` };
  }
  const h = r.headers;
  if (conn) update.timing = { dns: conn.dns, connect: conn.connect, tls: conn.tls, ttfb: page.ttfb, total: page.total };
  update.finalUrl = finalUrl.toString();

  // sent somewhere else entirely
  const home = baseDomain(u.hostname), landed = baseDomain(finalUrl.hostname);
  if (landed !== home) await openIncident(m, { key: "redirect", kind: "redirect", severity: "critical", title: `Visitors are being sent to ${finalUrl.hostname}`, detail: `Opening ${m.url} now ends up at ${finalUrl.toString()}. If you did not set this up, the site or its DNS has been tampered with (a common result of a hacked .htaccess or plugin).` });
  else await closeIncident(m.id, "redirect");
  if (landed !== home) {
    // what follows would describe the other site, not this one
    await db.update(t.monitors).set(update).where(eq(t.monitors.id, m.id));
    return { ok: false, note: "redirected elsewhere" };
  }

  const lower = body.toLowerCase();
  const isHtml = /html/.test(h.get("content-type") ?? "") || lower.includes("<html");
  const title = (body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const text = body.replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();

  if (r.ok && isHtml) {
    // tampering
    // In the title it is a clear sign. In the body it only counts on a short page or when the title changed too,
    // so an article that merely talks about hacking does not raise the alarm.
    const inTitle = title.match(DEFACED)?.[0];
    const inBody = text.slice(0, 20000).match(DEFACED)?.[0];
    const defaced = inTitle ?? (inBody && (text.length < 4000 || (!!m.title && title !== m.title)) ? inBody : undefined);
    if (defaced) await openIncident(m, { key: "defaced", kind: "defaced", severity: "critical", title: "The page looks defaced", detail: `The page now contains "${defaced}". Page title: "${title}". Open the site in a private window and check it. If it is defaced: take a copy for evidence, restore the last clean backup, change every password, and update all plugins and themes.` });
    else await closeIncident(m.id, "defaced");

    const spam = [...new Set((body.match(SPAM) ?? []).map((x) => x.toLowerCase()))];
    if (spam.length >= 2 || (spam.length === 1 && (body.match(SPAM) ?? []).length >= 3))
      await openIncident(m, m.deepCheckedAt
        ? { key: "spam", kind: "spam", severity: "critical", title: "Spam words have appeared on the page", detail: `Found: ${spam.slice(0, 6).join(", ")}. Injected gambling or pharmacy text and links is the most common sign of a hacked site, often hidden from normal visitors. Run the malware scan in 20i and check recently changed files.` }
        // already there the first time the site was looked at: it may be the site's real business, so it is a warning, not an alarm
        : { key: "spam", kind: "spam", severity: "warning", title: "The page contains words often used in spam", detail: `Found: ${spam.slice(0, 6).join(", ")}. They were there when monitoring started. Ignore this if it is the site's real subject. If it is not, the site may already be hacked: run the malware scan in 20i.` });
    else await closeIncident(m.id, "spam");

    if (CHALLENGE.test(body)) await openIncident(m, { key: "challenge", kind: "challenge", severity: "info", title: "Visitors see a security challenge page", detail: "The site is showing a 'checking your browser' page before the real one. This is switched on by a firewall such as Cloudflare, usually during an attack or with strict settings." });
    else await closeIncident(m.id, "challenge");

    if (text.length < 40 && page.bytes < 600) await openIncident(m, { key: "blank", kind: "content", severity: "warning", title: "The page is blank", detail: "The site answers but shows almost nothing. This is often a PHP error with error display off, or a broken theme." });
    else await closeIncident(m.id, "blank");

    // what the page says
    if (title && m.title && title !== m.title)
      await openIncident(m, { key: "title", kind: "content", severity: "info", once: true, title: "The page title changed", detail: `Was "${m.title}", now "${title}".` });
    if (title) update.title = title;
    const hash = createHash("sha256").update(text.replace(/\d+/g, "")).digest("hex").slice(0, 32);
    if (hash !== m.contentHash) { update.contentHash = hash; update.contentChangedAt = now; }

    if (m.keyword) {
      if (!lower.includes(m.keyword.toLowerCase())) await openIncident(m, { key: "keyword", kind: "keyword", severity: "warning", title: `"${m.keyword}" is missing from the page`, detail: "The text you asked to be watched is no longer on the page. The page may be showing an error, a holding page or the wrong content." });
      else await closeIncident(m.id, "keyword");
    }

    // code loaded from other places
    const hosts = [...new Set([...body.matchAll(/<(?:script|iframe)[^>]+src=["']?(?:https?:)?\/\/([a-z0-9.-]+)/gi)].map((x) => x[1].toLowerCase()).filter((x) => baseDomain(x) !== home))].sort();
    const fresh = m.deepCheckedAt ? hosts.filter((x) => !m.scripts.includes(x)) : [];
    if (fresh.length) await openIncident(m, { key: `script:${fresh.join(",")}`.slice(0, 200), kind: "script", severity: "warning", once: true, title: `The page started loading code from ${fresh.slice(0, 3).join(", ")}`, detail: `New outside scripts or frames: ${fresh.join(", ")}. Fine if you just added a tool (analytics, chat, booking). If nobody did, injected scripts are how card skimmers and redirects are planted.` });
    update.scripts = hosts;

    if (secure && /<(?:script|link|iframe)[^>]+(?:src|href)=["']http:\/\//i.test(body)) add("mixed", "warning", "The secure page loads some parts over plain http", "Change those links to https. Browsers block or warn about them.");
  }

  // ---- what the server gives away, and missing browser protections
  const server = [h.get("server"), h.get("x-powered-by")].filter(Boolean).join(" · ");
  const gen = body.match(/<meta[^>]+name=["']generator["'][^>]+content=["']([^"']+)/i)?.[1];
  const wp = /wp-content|wp-includes/i.test(body);
  update.server = [server, gen ?? (wp ? "WordPress" : "")].filter(Boolean).join(" · ").slice(0, 200) || null;
  const php = (h.get("x-powered-by") ?? "").match(/PHP\/(\d+)\.(\d+)/i);
  if (php && (Number(php[1]) < 8 || (Number(php[1]) === 8 && Number(php[2]) < 2))) add("old-php", "warning", `The site runs PHP ${php[1]}.${php[2]}, which no longer gets security fixes`, "Switch to PHP 8.3 or newer (in 20i: Manage Hosting, PHP Version). Test the site after switching.");
  if (/\d+\.\d+/.test(server)) add("version-shown", "info", "The server tells visitors its software versions", "Hide version numbers so attackers cannot match them to known weaknesses.");
  if (gen && /wordpress \d/i.test(gen)) add("wp-version", "info", `The page announces its WordPress version (${gen})`, "Remove the generator tag (most security plugins do this) and keep WordPress updated.");
  if (secure) {
    if (!h.get("strict-transport-security")) add("hsts", "warning", "Browsers are not told to always use https", "Add the Strict-Transport-Security header (in 20i: Manage Hosting, Force HTTPS and HSTS).");
    const plain = await fetch(`http://${u.hostname}/`, { redirect: "manual", signal: AbortSignal.timeout(8000), headers: { "user-agent": UA }, cache: "no-store" }).catch(() => null);
    await plain?.body?.cancel().catch(() => {});
    if (plain && plain.status === 200) add("no-redirect", "warning", "The plain http address does not send visitors to https", "Turn on Force HTTPS so nobody uses the unprotected address.");
  }
  const cspH = h.get("content-security-policy") ?? "";
  if (!cspH) add("csp", "info", "No content security policy", "A Content-Security-Policy header limits which scripts can run, which blunts injected code. Add one once you know which outside tools the site uses.");
  if (!h.get("x-frame-options") && !/frame-ancestors/.test(cspH)) add("frame", "warning", "Other sites can place this site inside a frame", "Add X-Frame-Options: SAMEORIGIN to stop clickjacking.");
  if (!h.get("x-content-type-options")) add("nosniff", "info", "Browsers may guess file types", "Add X-Content-Type-Options: nosniff.");
  if (!h.get("referrer-policy")) add("referrer", "info", "No referrer policy", "Add Referrer-Policy: strict-origin-when-cross-origin so full page addresses are not passed to other sites.");
  const cookies = h.getSetCookie?.() ?? [];
  if (secure && cookies.some((c) => !/;\s*secure/i.test(c))) add("cookie-secure", "warning", "A cookie is set without the Secure flag", "Mark cookies Secure so they are never sent over plain http.");
  if (cookies.some((c) => /sess|login|auth|token/i.test(c.split("=")[0]) && !/;\s*httponly/i.test(c))) add("cookie-httponly", "warning", "A login cookie can be read by scripts", "Mark session cookies HttpOnly so injected scripts cannot steal them.");

  // ---- files and doors left open (never automatic, see below)
  // Only when a person asks for it on one site. Asking a server for .env, .git and backup files is exactly what an
  // attacker's scanner does, and a host's firewall will block the address that does it across many sites.
  const dueExposure = opts.exposure === true;
  const prior = (m.findings ?? []).filter((f) => f.id.startsWith("x-"));
  if (dueExposure && r.ok) {
    const base = new URL(`${finalUrl.protocol}//${finalUrl.host}/`);
    const notHtml = (p: { type: string; text: string } | null) => !!p && !/html/i.test(p.type) && !/^\s*<(!doctype|html)/i.test(p.text);
    const env = await peek(base, "/.env");
    if (env?.status !== 405 && notHtml(env) && /^[A-Z][A-Z0-9_]{2,}\s*=/m.test(env!.text)) add("x-env", "critical", "The .env settings file can be downloaded by anyone", "It usually holds database passwords and API keys. Block it or move it above the web folder now, then change every password and key in it.");
    const git = await peek(base, "/.git/config");
    if (git && /\[core\]/.test(git.text)) add("x-git", "critical", "The site's source code history (.git) is publicly readable", "Anyone can download the whole codebase, often with passwords. Delete the .git folder from the web folder or block it.");
    for (const p of ["/wp-config.php.bak", "/wp-config.php~", "/wp-config.old", "/backup.sql", "/database.sql", "/db.sql", "/backup.zip"]) {
      const f = await peek(base, p);
      if (f?.status !== 405 && notHtml(f) && f!.text.length > 20 && (/DB_PASSWORD|CREATE TABLE|INSERT INTO|^PK\x03\x04/.test(f!.text))) { add(`x-file:${p}`, "critical", `A backup file is publicly downloadable: ${p}`, "Delete it from the web folder. Assume the passwords in it are known and change them."); }
    }
    const info = await peek(base, "/phpinfo.php");
    if (info && /phpinfo\(\)|PHP Version/i.test(info.text)) add("x-phpinfo", "warning", "A phpinfo page is public", "Delete phpinfo.php. It shows attackers the server's full configuration.");
    if (wp) {
      const x = await peek(base, "/xmlrpc.php");
      if (x && /XML-RPC server accepts POST requests only/i.test(x.text)) add("x-xmlrpc", "warning", "WordPress XML-RPC is switched on", "It is the favourite route for password guessing and flood attacks. Turn it off unless the Jetpack or mobile app needs it (most security plugins have a switch).");
      const users = await peek(base, "/wp-json/wp/v2/users");
      if (users && /"slug"\s*:/.test(users.text)) add("x-users", "warning", "WordPress lists its user names publicly", "Attackers use these names for password guessing. Block the users endpoint for visitors who are not signed in.");
      const up = await peek(base, "/wp-content/uploads/");
      if (up && /<title>Index of/i.test(up.text)) add("x-listing", "warning", "The uploads folder can be browsed by anyone", "Turn off directory listing (add 'Options -Indexes' to .htaccess).");
    }
    update.exposureCheckedAt = now;
  } else {
    findings.push(...prior); // keep yesterday's answers until the next daily look
  }

  // exposed secrets are incidents: they open when found and close when fixed
  if (dueExposure && r.ok) {
    const nowCrit = findings.filter((f) => f.id.startsWith("x-") && f.level === "critical");
    for (const f of nowCrit) await openIncident(m, { key: `exposed:${f.id}`, kind: "exposed", severity: "critical", title: f.title, detail: f.fix });
    for (const f of prior.filter((p) => p.level === "critical" && !nowCrit.some((n) => n.id === p.id))) await closeIncident(m.id, `exposed:${f.id}`);
  }
  const order = { critical: 0, warning: 1, info: 2 };
  findings.sort((a, b) => order[a.level] - order[b.level]);
  await db.update(t.monitors).set({ ...update, findings, grade: gradeOf(findings) }).where(eq(t.monitors.id, m.id));
  return { ok: true, findings: findings.length };
}

/** A to F from what was found: any critical problem is an F, warnings pull it down a step each. */
export function gradeOf(findings: Finding[]) {
  if (findings.some((f) => f.level === "critical")) return "F";
  const w = findings.filter((f) => f.level === "warning").length, i = findings.filter((f) => f.level === "info").length;
  const score = w * 2 + i * 0.5;
  return score === 0 ? "A" : score <= 2 ? "B" : score <= 4.5 ? "C" : score <= 7 ? "D" : "E";
}

/** Every six hours: the full check for every watched site, one at a time with a pause between, so it never looks like a flood. */
export async function runSiteHealth() {
  const { monitoringBlocked } = await import("./monitoring");
  if (await monitoringBlocked()) return "Skipped: checks from this computer are being refused, so nothing was requested";
  const all = await db.select().from(t.monitors).where(eq(t.monitors.enabled, true));
  let done = 0;
  for (const m of all) {
    if (m.status === "down") continue;
    await deepCheck(m).then(() => { done++; }).catch(() => {});
    await new Promise((r) => setTimeout(r, Number(process.env.PEARL_HEALTH_GAP ?? 4000)));
  }
  return `${done} of ${all.length} sites fully checked`;
}
