import "server-only";
import { eq, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { getSettings } from "./settings";
import { logActivity } from "./log";
import { notify } from "./notify";
import { readPage, webSearch } from "./web";
import { chat } from "./ai/providers";
import { agentModel, parseJson } from "./agent/inbox";

/** Added to every outreach email by the code, never left to the AI: UK rules need an easy way to opt out. */
export const OPT_OUT = "If you would rather not hear from us, just reply \"no thanks\" and we will not contact you again.";

// directories, social networks and regulators are not businesses to pitch
const SKIP = ["facebook.", "instagram.", "linkedin.", "twitter.", "x.com", "youtube.", "tiktok.", "yell.", "yelp.", "google.", "bing.", "wikipedia.", "gov.uk",
  "cqc.org.uk", "nhs.uk", "companieshouse", "find-and-update.company-information", "indeed.", "glassdoor.", "tripadvisor.", "checkatrade.", "trustpilot.",
  "carehome.co.uk", "homecare.co.uk", "thomsonlocal.", "192.com", "scoot.", "freeindex.", "cylex", "hotfrog", "bark.com", "reddit.", "amazon.", "ebay.", "gumtree."];

export const domainOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, "").toLowerCase(); } catch { return null; } };

/** Finds new businesses for the searches set on the Prospects page, checks their websites and drafts an approach for each. */
export async function runProspecting(onlyQuery?: string) {
  const s = await getSettings();
  const queries = onlyQuery ? [onlyQuery] : s.prospecting.queries;
  if (!queries.length) return { added: 0, note: "No searches set yet. Add some on the Prospects page." };
  // rotate through the searches so each run covers a different one
  const [cur] = await db.select().from(t.settings).where(eq(t.settings.key, "prospect_cursor"));
  const start = onlyQuery ? 0 : Number(cur?.value ?? 0) % queries.length;
  const pick = [queries[start], queries[(start + 1) % queries.length]].filter((q, i, a) => a.indexOf(q) === i);
  if (!onlyQuery) await db.insert(t.settings).values({ key: "prospect_cursor", value: start + 1 }).onConflictDoUpdate({ target: t.settings.key, set: { value: start + 1 } });

  const exclude = [...SKIP, ...s.prospecting.exclude.map((x) => x.toLowerCase())];
  const known = new Set((await db.select({ d: t.prospects.domain }).from(t.prospects)).map((r) => r.d));
  const { provider, model } = await agentModel();
  const added: string[] = [];
  const problems: string[] = [];

  for (const query of pick) {
    let results: { title: string; url: string; snippet: string }[] = [];
    try { results = await webSearch(query, 15); } catch (e) { problems.push((e as Error).message); continue; }
    for (const r of results) {
      if (added.length >= s.prospecting.perRun) break;
      const domain = domainOf(r.url);
      if (!domain || known.has(domain) || exclude.some((x) => domain.includes(x))) continue;
      known.add(domain);
      let page;
      try { page = await readPage(r.url, 6000); } catch { continue; }
      const sig = page.signals;
      const weak = [
        !sig.https && "no secure padlock (no https)", !sig.mobileFriendly && "not set up for mobile phones",
        sig.copyrightYear && sig.copyrightYear < new Date().getFullYear() - 2 && `copyright year ${sig.copyrightYear}, looks out of date`,
        !sig.hasContactForm && "no contact form found", sig.pageKb > 3000 && `heavy page (${sig.pageKb} KB)`,
      ].filter(Boolean) as string[];
      let ai: Record<string, unknown> | null = null;
      try {
        const out = await chat({
          provider, model, tools: [], signal: AbortSignal.timeout(120_000),
          system: `PROSPECT. You assess whether a business is a good prospect for ${s.company.name} and draft a first approach.\nWhat we offer: ${s.prospecting.offer}\nThe search was: "${query}".\nBe honest: score 1 to 10, where 8+ means a clear, specific reason to contact them now. If it is not a single business that fits the search (a directory, a big chain, a news article), set is_target false.\nThe email must be short (under 120 words), specific to what you saw on their site, polite, with one clear question. No signature, no opt-out line (added automatically). Never invent facts about them.\nAnswer with ONE JSON object: {"is_target": true|false, "name": "business name", "sector": "...", "location": "...", "score": 1-10, "reason": "one or two sentences on why they need us, citing what you saw", "subject": "...", "body": "...", "call_script": "3 short lines for a phone call"}`,
          turns: [{ role: "user", content: `Website: ${page.url}\nTitle: ${page.title}\nAutomatic checks: ${weak.length ? weak.join("; ") : "no obvious technical problems"}${sig.builtWith ? `; built with ${sig.builtWith}` : ""}\nSearch snippet: ${r.snippet}\n\nPage text:\n${page.text}` }],
        });
        ai = parseJson(out.text);
      } catch (e) { problems.push(`AI: ${(e as Error).message}`); continue; }
      if (!ai || ai.is_target === false) continue;
      const name = String(ai.name || page.title || domain).slice(0, 120);
      await db.insert(t.prospects).values({
        name, website: page.url, domain, email: sig.emails[0] ?? null, phone: sig.phones[0] ?? null,
        location: ai.location ? String(ai.location) : null, sector: ai.sector ? String(ai.sector) : null, query,
        score: Math.max(1, Math.min(10, Number(ai.score) || 1)), reason: String(ai.reason ?? "").slice(0, 600),
        checks: { ...sig, weaknesses: weak }, outreachSubject: String(ai.subject ?? "").slice(0, 200), outreachBody: String(ai.body ?? ""),
        callScript: String(ai.call_script ?? ""),
      }).onConflictDoNothing();
      added.push(`${name} (${Number(ai.score) || "?"}/10)`);
    }
  }
  if (added.length) {
    await logActivity({ actorType: "AI", action: "create", entity: "prospect", summary: `Prospecting found ${added.length}: ${added.join(", ")}` });
    await notify(`${added.length} new prospects found`, added.join("\n") + "\n\nReview them in Pearl OS, Prospects.");
  }
  return { added: added.length, names: added, problems };
}

/** Puts the outreach email in Approvals. The opt-out line is always added. */
export async function queueOutreach(prospectId: string) {
  const [p] = await db.select().from(t.prospects).where(eq(t.prospects.id, prospectId));
  if (!p) throw new Error("Prospect not found");
  if (p.status === "not_interested") throw new Error("This business asked not to be contacted.");
  if (!p.email) throw new Error("No email address was found on their website. Use the call list, or add an email first.");
  const [existing] = await db.select({ id: t.queueItems.id }).from(t.queueItems).where(sql`${t.queueItems.externalId} = ${`prospect:${p.id}`} and ${t.queueItems.status} <> 'dismissed'`);
  if (existing) return existing;
  const [item] = await db.insert(t.queueItems).values({
    source: "prospect", status: "drafted", externalId: `prospect:${p.id}`, fromName: p.name, fromEmail: p.email,
    subject: `Outreach to ${p.name}`, body: `Found by searching "${p.query}". ${p.reason ?? ""}\n\nWebsite: ${p.website}`,
    category: "prospecting", urgency: "normal", summary: `First approach to ${p.name} (score ${p.score}/10)`,
    draftTo: p.email, draftSubject: p.outreachSubject || `A quick idea for ${p.name}`, draftBody: `${p.outreachBody ?? ""}\n\n${OPT_OUT}`,
  }).returning();
  await db.update(t.prospects).set({ status: "queued" }).where(eq(t.prospects.id, p.id));
  return item;
}
