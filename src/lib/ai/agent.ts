import "server-only";
import { and, asc, eq, gte, sql } from "drizzle-orm";
import { db, t } from "@/db";
import type { User } from "@/db/schema";
import { getSettings } from "@/lib/settings";
import { logActivity } from "@/lib/log";
import { chat, PROVIDERS, type Provider, type Turn } from "./providers";
import { runTool, searchMemory, toolsFor } from "./tools";
import { modelOptions } from "@/lib/chatdata";

export async function monthSpend(userId: string) {
  const [r] = await db
    .select({ total: sql<number>`coalesce(sum(${t.messages.costUsd}),0)::float` })
    .from(t.messages)
    .innerJoin(t.conversations, eq(t.conversations.id, t.messages.conversationId))
    .where(and(eq(t.conversations.userId, userId), gte(t.messages.createdAt, sql`date_trunc('month', now())`)));
  return r.total;
}

/** Works out which provider a request may use, enforcing privacy mode and per user limits. */
export async function resolveProvider(user: User, scope: "PERSONAL" | "BUSINESS", requested?: Provider, requestedModel?: string) {
  const s = await getSettings();
  let p = requested && s.ai.enabled[requested] ? requested : s.ai.defaultProvider;
  if (scope === "PERSONAL" && s.ai.personalLocalOnly) p = "ollama";
  if (user.role === "MEMBER" && user.aiProviders.length && !user.aiProviders.includes(p)) p = user.aiProviders[0] as Provider;
  // a model can be switched at any point in a chat, but only to one on the approved list
  const allowed = (await modelOptions([p])).map((o) => o.model);
  const model = requestedModel && requested === p && allowed.includes(requestedModel) ? requestedModel : s.ai.models[p];
  return { provider: p, model, forced: scope === "PERSONAL" && s.ai.personalLocalOnly };
}

/** Saved in the chat so a failed reply does not look like it vanished after a reload. */
export const FAILED_PREFIX = "No answer: ";
function friendlyError(e: Error, provider: Provider) {
  const m = e.message || String(e);
  if (provider === "ollama" && /fetch failed|ECONNREFUSED|ENOTFOUND|socket/i.test(m)) return "Local AI is not reachable. Open the Ollama app on this computer, then send your message again.";
  if (/abort|timeout/i.test(m)) return "The model took longer than 3 minutes and was stopped. Try a smaller local model, or switch this chat to Claude.";
  return m;
}

export async function runAgent(opts: { user: User; conversationId: string; text: string; provider?: Provider; model?: string }) {
  const { user, conversationId, text } = opts;
  const [conv] = await db.select().from(t.conversations).where(eq(t.conversations.id, conversationId));
  if (!conv || conv.userId !== user.id) throw new Error("Conversation not found.");

  if (user.monthlyAiCap != null && (await monthSpend(user.id)) >= user.monthlyAiCap)
    throw new Error("Your monthly AI budget is used up. Ask the owner to raise it.");

  const s = await getSettings();
  const { provider, model } = await resolveProvider(user, conv.scope, opts.provider, opts.model);
  if (!PROVIDERS[provider]) throw new Error("Unknown provider");

  await db.insert(t.messages).values({ conversationId, role: "user", content: text });
  if (conv.title === "New chat") {
    await db.update(t.conversations).set({ title: text.slice(0, 60) }).where(eq(t.conversations.id, conversationId));
  }

  const history = await db.select().from(t.messages).where(eq(t.messages.conversationId, conversationId)).orderBy(asc(t.messages.createdAt));
  const turns: Turn[] = history.filter((m) => !(m.role === "assistant" && m.content.startsWith(FAILED_PREFIX))).slice(-30).map((m) => (m.role === "user" ? { role: "user", content: m.content } : { role: "assistant", content: m.content }));

  const memories = await searchMemory(user, text, 10);
  const system = [
    s.ai.systemPrompt,
    `Company: ${s.company.name}. Today is ${new Date().toDateString()}. Currency: ${s.currency}.`,
    `You are speaking with ${user.name} (${user.role.toLowerCase()}, ${user.email}).`,
    conv.scope === "PERSONAL" ? "This is a PERSONAL chat. Do not save business data here unless asked." : "This is a BUSINESS chat.",
    memories.length ? `Relevant memory notes:\n${memories.map((m) => `- ${m.content}`).join("\n")}` : "",
    "Format answers in short paragraphs or lists. Use tools for any factual question about the business.",
  ].filter(Boolean).join("\n\n");

  const tools = toolsFor(user);
  let tokensIn = 0, tokensOut = 0, cost = 0, costKnown = true, finalText = "";
  const used: string[] = [];

  let failed = "";
  try {
  for (let round = 0; round < 6; round++) {
    const r = await chat({ provider, model, system, turns, tools, signal: AbortSignal.timeout(180_000) });
    tokensIn += r.tokensIn; tokensOut += r.tokensOut;
    if (r.costUsd == null) costKnown = false; else cost += r.costUsd;
    if (!r.toolCalls.length) { finalText = r.text; break; }
    turns.push({ role: "assistant", content: r.text, toolCalls: r.toolCalls });
    for (const c of r.toolCalls) {
      used.push(c.name);
      const out = await runTool(c.name, c.args, { user, scope: conv.scope });
      turns.push({ role: "tool", callId: c.id, name: c.name, content: JSON.stringify(out).slice(0, 12000) });
    }
    if (round === 5) finalText = r.text || "I stopped after several tool steps. Ask me to continue if needed.";
  }
  } catch (e) {
    failed = friendlyError(e as Error, provider);
  }

  const [saved] = await db.insert(t.messages).values({
    conversationId, role: "assistant", content: failed ? `${FAILED_PREFIX}${failed}` : finalText || "(no answer)", provider, model,
    tokensIn, tokensOut, costUsd: costKnown ? cost : null,
  }).returning();
  await db.update(t.conversations).set({ updatedAt: new Date() }).where(eq(t.conversations.id, conversationId));
  await logActivity({
    userId: user.id, actorType: "AI", action: "ai_call", entity: "chat", entityId: conversationId,
    summary: `${user.name} used ${PROVIDERS[provider].label} (${model})${used.length ? `, tools: ${[...new Set(used)].join(", ")}` : ""}`,
    meta: { tokensIn, tokensOut, cost: costKnown ? cost : null, scope: conv.scope },
  });
  return saved;
}
