import "server-only";
import { and, desc, eq, inArray, isNotNull, lte, notInArray, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { logActivity } from "./log";
import { notify } from "./notify";
import { chat } from "./ai/providers";
import { agentModel, parseJson } from "./agent/inbox";
import { getSettings } from "./settings";

export const OPEN_STAGES = ["lead", "contacted", "quoted", "negotiating"] as const;
export const STAGES = [...OPEN_STAGES, "won", "lost"] as const;
export const MAX_FOLLOW_UPS = 3;
const NO_THANKS = /\b(no thanks|no thank you|unsubscribe|remove me|not interested|stop emailing|do not contact|don't contact)\b/i;

export async function openDeal(clientId: string) {
  const [d] = await db.select().from(t.deals).where(and(eq(t.deals.clientId, clientId), inArray(t.deals.stage, [...OPEN_STAGES]))).orderBy(desc(t.deals.createdAt));
  return d ?? null;
}

export async function ensureDeal(clientId: string, title: string, source: string, stage: (typeof OPEN_STAGES)[number] = "lead") {
  const existing = await openDeal(clientId);
  if (existing) return existing;
  const [d] = await db.insert(t.deals).values({ clientId, title: title.slice(0, 160), source, stage }).returning();
  await logActivity({ actorType: "SYSTEM", action: "create", entity: "deal", entityId: d.id, summary: `New deal in the pipeline: ${d.title}` });
  return d;
}

/** They wrote to us: stop chasing, and handle anyone asking not to be contacted again. */
export async function onInbound(clientId: string, fromEmail: string | null, body: string) {
  if (fromEmail && NO_THANKS.test(body)) {
    await db.update(t.prospects).set({ status: "not_interested" }).where(eq(t.prospects.email, fromEmail));
    const d = await openDeal(clientId);
    if (d) await db.update(t.deals).set({ stage: "lost", lostReason: "Asked not to be contacted", closedAt: new Date(), nextFollowUpAt: null }).where(eq(t.deals.id, d.id));
    await logActivity({ actorType: "SYSTEM", action: "update", entity: "deal", summary: `${fromEmail} asked not to be contacted: added to the do not contact list` });
    return;
  }
  const d = await openDeal(clientId);
  if (d) await db.update(t.deals).set({ nextFollowUpAt: null, followUps: 0 }).where(eq(t.deals.id, d.id));
}

/** We replied: the clock for a follow-up starts. */
export async function onOutbound(clientId: string) {
  const d = await openDeal(clientId);
  if (!d) return;
  await db.update(t.deals).set({
    lastContactAt: new Date(), stage: d.stage === "lead" ? "contacted" : d.stage,
    nextFollowUpAt: new Date(Date.now() + d.followUpDays * 864e5),
  }).where(eq(t.deals.id, d.id));
}

/** Prospects on the do not contact list can never be emailed. */
export async function blocked(email: string | null | undefined) {
  if (!email) return false;
  const [p] = await db.select({ id: t.prospects.id }).from(t.prospects).where(and(eq(t.prospects.email, email.toLowerCase()), eq(t.prospects.status, "not_interested")));
  return !!p;
}

async function draftFollowUp(deal: typeof t.deals.$inferSelect, client: typeof t.clients.$inferSelect) {
  const s = await getSettings();
  const { provider, model } = await agentModel();
  const history = await db.select({ source: t.queueItems.source, subject: t.queueItems.subject, body: t.queueItems.body, reply: t.queueItems.draftBody, status: t.queueItems.status, at: t.queueItems.receivedAt })
    .from(t.queueItems).where(eq(t.queueItems.clientId, client.id)).orderBy(desc(t.queueItems.receivedAt)).limit(4);
  const lastSent = history.find((h) => h.status === "sent");
  const r = await chat({
    provider, model, tools: [], signal: AbortSignal.timeout(120_000),
    system: `FOLLOWUP. You write a short, polite follow-up email for ${s.company.name} to a prospect who has not replied. ${s.agent.instructions}\nThis is follow-up number ${deal.followUps + 1} of at most ${MAX_FOLLOW_UPS}. Keep it under 90 words, add one useful reason to reply, never pressure. No signature.\nAnswer with ONE JSON object: {"subject": "...", "body": "..."}`,
    turns: [{ role: "user", content: `Deal: ${deal.title}. Stage: ${deal.stage}.\nClient: ${client.name}${client.company ? `, ${client.company}` : ""}.\nOur last email (${lastSent?.at.toDateString() ?? "unknown"}): ${(lastSent?.reply ?? "").slice(0, 1500)}\nTheir last message: ${(history.find((h) => h.source !== "followup")?.body ?? "").slice(0, 1500)}` }],
  });
  return { json: parseJson(r.text), model };
}

/** Deals that have gone quiet get a follow-up draft in Approvals, at most three times. */
export async function runFollowUps() {
  const due = await db.select({ d: t.deals, c: t.clients }).from(t.deals).innerJoin(t.clients, eq(t.clients.id, t.deals.clientId))
    .where(and(inArray(t.deals.stage, ["contacted", "quoted", "negotiating"]), isNotNull(t.deals.nextFollowUpAt), lte(t.deals.nextFollowUpAt, new Date())));
  const drafted: string[] = [], quiet: string[] = [];
  for (const { d, c } of due) {
    if (!c.email || (await blocked(c.email))) { await db.update(t.deals).set({ nextFollowUpAt: null }).where(eq(t.deals.id, d.id)); continue; }
    if (d.followUps >= MAX_FOLLOW_UPS) {
      await db.update(t.deals).set({ nextFollowUpAt: null }).where(eq(t.deals.id, d.id));
      quiet.push(`${c.name}: ${d.title}`);
      continue;
    }
    const [pending] = await db.select({ id: t.queueItems.id }).from(t.queueItems).where(and(eq(t.queueItems.clientId, c.id), eq(t.queueItems.source, "followup"), notInArray(t.queueItems.status, ["sent", "dismissed"])));
    if (pending) continue;
    const { json, model } = await draftFollowUp(d, c);
    if (!json) continue;
    await db.insert(t.queueItems).values({
      source: "followup", status: "drafted", externalId: `followup:${d.id}:${d.followUps + 1}`, fromName: c.name, fromEmail: c.email,
      subject: `Follow up ${d.followUps + 1}: ${d.title}`, body: `No reply since ${d.lastContactAt?.toDateString() ?? "our last email"}. Follow-up ${d.followUps + 1} of ${MAX_FOLLOW_UPS}.`,
      clientId: c.id, category: "sales follow-up", urgency: "normal", summary: `Follow up with ${c.name} about ${d.title}`,
      draftTo: c.email, draftSubject: String(json.subject ?? `Following up: ${d.title}`), draftBody: String(json.body ?? ""), aiModel: model,
    });
    await db.update(t.deals).set({ followUps: d.followUps + 1, nextFollowUpAt: new Date(Date.now() + d.followUpDays * 864e5) }).where(eq(t.deals.id, d.id));
    drafted.push(`${c.name}: ${d.title}`);
  }
  if (drafted.length) await notify(`${drafted.length} follow-ups drafted`, drafted.join("\n") + "\n\nApprove them in Pearl OS, Approvals.");
  if (quiet.length) await notify(`${quiet.length} deals have gone quiet after ${MAX_FOLLOW_UPS} follow-ups`, quiet.join("\n") + "\n\nConsider a phone call or marking them lost.");
  return { drafted, quiet };
}

export async function pipelineValue() {
  const [r] = await db.select({ v: sql<number>`coalesce(sum(value),0)::float`, n: sql<number>`count(*)::int` }).from(t.deals).where(inArray(t.deals.stage, [...OPEN_STAGES]));
  return r;
}
