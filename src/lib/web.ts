import "server-only";
import { lookup } from "dns/promises";
import { isIP } from "net";
import { getSecret } from "./secrets";

export async function webSearch(query: string, count = 8) {
  const brave = await getSecret("BRAVE_API_KEY"), tavily = await getSecret("TAVILY_API_KEY");
  if (brave) {
    const r = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${count}`, {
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
  throw new Error("Web search is not connected. Add a Brave Search or Tavily key in Settings, Connections.");
}

const PRIVATE = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./, /^0\./, /^::1$/, /^f[cd]/i, /^fe80/i];

/** Reads a public web page as plain text. Addresses inside your own network are refused, so the AI cannot be steered into your router or server. */
async function assertPublic(u: URL) {
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("Only http and https pages can be read");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const ip = isIP(host) ? host : (await lookup(host)).address;
  if (host === "localhost" || PRIVATE.some((re) => re.test(ip))) throw new Error("Private network addresses cannot be read");
}

export async function readPage(url: string, maxChars = 15000) {
  let u: URL;
  try { u = new URL(url); } catch { throw new Error("That is not a valid web address"); }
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
  const html = (await r.text()).slice(0, 2_000_000);
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? "";
  const text = html
    .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr|\/section|\/article)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
  return { url: u.toString(), title, text: text.slice(0, maxChars), truncated: text.length > maxChars };
}
