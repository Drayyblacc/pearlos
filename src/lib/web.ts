import "server-only";
import { lookup } from "dns/promises";
import { isIP } from "net";
import { getSecret } from "./secrets";

/** Firecrawl: a hosted reader that renders JavaScript and gets past most bot blocks. Optional. */
async function firecrawl() {
  const key = await getSecret("FIRECRAWL_API_KEY"), base = (await getSecret("FIRECRAWL_URL"))?.replace(/\/+$/, "");
  if (!key && !base) return null;
  return {
    async call<T>(path: string, body: unknown, timeoutMs = 60000): Promise<T> {
      const r = await fetch(`${base || "https://api.firecrawl.dev"}/v2${path}`, {
        method: "POST", headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await r.text();
      let j: { success?: boolean; error?: string } & Record<string, unknown> = {};
      try { j = JSON.parse(text); } catch { /* not json */ }
      if (r.status === 401 || r.status === 403) throw new Error("Firecrawl refused the key. Check it in Settings, Connections.");
      if (r.status === 402) throw new Error("Firecrawl credits are used up.");
      if (r.status === 429) throw new Error("Firecrawl rate limit reached, try again in a minute.");
      if (!r.ok || j.success === false) throw new Error(`Firecrawl answered ${r.status}: ${(j.error ?? text).toString().slice(0, 160)}`);
      return j as T;
    },
  };
}
export async function firecrawlConnected() { return !!(await firecrawl()); }

export async function testFirecrawl() {
  const fc = await firecrawl();
  if (!fc) throw new Error("Add a Firecrawl key first.");
  const r = await fc.call<{ data?: { metadata?: { title?: string | string[] } } }>("/scrape", { url: "https://example.com", formats: ["markdown"], onlyMainContent: true }, 30000);
  const title = r.data?.metadata?.title;
  return Array.isArray(title) ? title[0] : title ?? "page";
}

/** Lists the pages of a website (from its sitemap and links). Needs Firecrawl. */
export async function mapSite(url: string, search?: string, limit = 100) {
  const fc = await firecrawl();
  if (!fc) throw new Error("Listing a site's pages needs Firecrawl. Add the key in Settings, Connections.");
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`); } catch { throw new Error("That is not a valid web address"); }
  await assertPublic(u);
  const r = await fc.call<{ links?: (string | { url: string; title?: string; description?: string })[] }>("/map", { url: u.toString(), limit: Math.min(limit, 500), ...(search ? { search } : {}) });
  return (r.links ?? []).map((l) => typeof l === "string" ? { url: l } : { url: l.url, title: l.title, description: l.description });
}

export async function webSearch(query: string, count = 8) {
  const brave = await getSecret("BRAVE_API_KEY"), tavily = await getSecret("TAVILY_API_KEY");
  if (brave) {
    const r = await fetch(`${process.env.PEARL_SEARCH_BASE || "https://api.search.brave.com"}/res/v1/web/search?q=${encodeURIComponent(query)}&count=${count}`, {
      headers: { "x-subscription-token": brave, accept: "application/json" }, signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`Brave Search answered ${r.status}`);
    const j = await r.json();
    return (j.web?.results ?? []).map((x: { title: string; url: string; description?: string }) => ({ title: x.title, url: x.url, snippet: (x.description ?? "").replace(/<[^>]+>/g, "") }));
  }
  if (tavily) {
    const r = await fetch("https://api.tavily.com/search", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ api_key: tavily, query, max_results: count }), signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) throw new Error(`Tavily answered ${r.status}`);
    const j = await r.json();
    return (j.results ?? []).map((x: { title: string; url: string; content?: string }) => ({ title: x.title, url: x.url, snippet: (x.content ?? "").slice(0, 400) }));
  }
  const fc = await firecrawl();
  if (fc) {
    const j = await fc.call<{ data?: { web?: { url: string; title?: string; description?: string }[] } | { url: string; title?: string; description?: string }[] }>("/search", { query, limit: count }, 30000);
    const list = Array.isArray(j.data) ? j.data : j.data?.web ?? [];
    return list.map((x) => ({ title: x.title ?? x.url, url: x.url, snippet: x.description ?? "" }));
  }
  throw new Error("Web search is not connected. Add a Brave Search, Tavily or Firecrawl key in Settings, Connections.");
}

const PRIVATE = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./, /^0\./, /^::1$/, /^f[cd]/i, /^fe80/i];

/** Reads a public web page as plain text. Addresses inside your own network are refused, so the AI cannot be steered into your router or server. */
async function assertPublic(u: URL) {
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("Only http and https pages can be read");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const ip = isIP(host) ? host : (await lookup(host)).address;
  // PEARL_ALLOW_PRIVATE_FETCH exists only for automated tests on a closed machine; never set it on a server
  if (process.env.PEARL_ALLOW_PRIVATE_FETCH !== "1" && (host === "localhost" || PRIVATE.some((re) => re.test(ip)))) throw new Error("Private network addresses cannot be read");
}

type Mode = "auto" | "direct" | "firecrawl";

/**
 * Reads a public web page. "auto" reads it directly (free) and only falls back to Firecrawl,
 * if connected, when the page blocks us, fails, or comes back nearly empty (a JavaScript site).
 */
export async function readPage(url: string, maxChars = 15000, mode: Mode = "auto") {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`); } catch { throw new Error("That is not a valid web address"); }
  if (mode === "firecrawl") return readViaFirecrawl(u, maxChars);
  let direct: Awaited<ReturnType<typeof readDirect>> | null = null, err: Error | null = null;
  try { direct = await readDirect(u, maxChars); } catch (e) { err = e as Error; }
  // a JavaScript app sends an empty shell; only then is Firecrawl worth a credit
  const thin = direct && (direct.text.length < 80 || (direct.text.length < 400 && direct.jsShell));
  if (mode === "auto" && (err || thin) && !/Private network|Only http|valid web address/.test(err?.message ?? "") && (await firecrawlConnected())) {
    try {
      const fc = await readViaFirecrawl(u, maxChars);
      return direct && fc.text.length <= direct.text.length ? direct : fc;
    } catch (e) { if (direct) return direct; throw new Error(`${err?.message ?? "Page read failed"}; Firecrawl also failed: ${(e as Error).message}`); }
  }
  if (direct) return direct;
  throw err!;
}

async function readViaFirecrawl(u: URL, maxChars: number) {
  const fc = await firecrawl();
  if (!fc) throw new Error("Firecrawl is not connected. Add the key in Settings, Connections.");
  await assertPublic(u);
  const r = await fc.call<{ data?: { markdown?: string; rawHtml?: string; metadata?: { title?: string | string[]; url?: string; sourceURL?: string; statusCode?: number } } }>("/scrape", { url: u.toString(), formats: ["markdown", "rawHtml"], onlyMainContent: false, timeout: 45000 });
  const d = r.data ?? {};
  if (d.metadata?.statusCode && d.metadata.statusCode >= 400) throw new Error(`The page answered ${d.metadata.statusCode}`);
  const final = new URL(d.metadata?.url || d.metadata?.sourceURL || u.toString());
  const t = Array.isArray(d.metadata?.title) ? d.metadata?.title[0] : d.metadata?.title;
  return parse(final, d.rawHtml ?? "", maxChars, { text: d.markdown ?? "", title: t ?? "", via: "firecrawl" as const });
}

async function readDirect(u: URL, maxChars: number) {
  // follow redirects by hand so a public page cannot bounce the request into a private address
  let r: Response | null = null;
  for (let hop = 0; hop < 5; hop++) {
    await assertPublic(u);
    r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0 (compatible; PearlOS/1.0)", accept: "text/html,text/plain" }, redirect: "manual", signal: AbortSignal.timeout(20000) });
    const loc = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
    if (!loc) break;
    u = new URL(loc, u);
    r = null;
  }
  if (!r) throw new Error("Too many redirects");
  if (!r.ok) throw new Error(`The page answered ${r.status}`);
  const type = r.headers.get("content-type") ?? "";
  if (!/text|html|json|xml/.test(type)) throw new Error(`Not a readable page (${type || "unknown type"})`);
  return parse(u, await r.text(), maxChars);
}

function parse(u: URL, rawHtml: string, maxChars: number, given?: { text: string; title: string; via: "firecrawl" }) {
  const html = rawHtml.slice(0, 2_000_000);
  const title = given?.title || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() || "";
  const text = given?.text ? given.text.replace(/\n{3,}/g, "\n\n").trim() : html
    .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr|\/section|\/article)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
  const year = new Date().getFullYear();
  const copyright = [...html.matchAll(/(?:©|&copy;|copyright)\s*(?:\d{4}\s*[-–]\s*)?(\d{4})/gi)].map((m) => Number(m[1])).filter((y) => y > 1995 && y <= year);
  const emails = [...new Set((html.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) ?? []).map((e) => e.toLowerCase()).filter((e) => !/\.(png|jpg|jpeg|gif|svg|webp)$/.test(e) && !/(example|sentry|wixpress|domain)\./.test(e)))].slice(0, 5);
  const phones = [...new Set((text.match(/(?:\+44\s?7\d{3}|\(?07\d{3}\)?|\+44\s?\(?0?\)?\s?1\d{2,4}|\(?01\d{2,4}\)?|\(?02\d\)?|0800|0333|0345)[\s\d]{6,12}\d/g) ?? []).map((x) => x.replace(/\s+/g, " ").trim()))].slice(0, 3);
  const signals = {
    https: u.protocol === "https:",
    mobileFriendly: /<meta[^>]+name=["']viewport["']/i.test(html),
    copyrightYear: copyright.length ? Math.max(...copyright) : null,
    builtWith: /wp-content|wordpress/i.test(html) ? "WordPress" : /wix\.com|wixstatic/i.test(html) ? "Wix" : /squarespace/i.test(html) ? "Squarespace" : /shopify/i.test(html) ? "Shopify" : null,
    hasContactForm: /<form[\s\S]{0,4000}?(email|message)/i.test(html),
    pageKb: Math.round(html.length / 1024),
    emails, phones,
  };
  const jsShell = /<script[^>]+src=/i.test(html) && /id=["'](root|app|__next|__nuxt|svelte)["']/i.test(html);
  return { url: u.toString(), title, text: text.slice(0, maxChars), truncated: text.length > maxChars, via: given?.via ?? ("direct" as const), jsShell, signals };
}
