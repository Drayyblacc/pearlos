import "server-only";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { db, t } from "@/db";
import type { User } from "@/db/schema";
import { getSettings } from "./settings";
import { paidAllowed } from "./usage";
import { ollamaModels, providerConfigured, PROVIDERS, type Provider } from "./ai/providers";

export async function chatShared(user: User) {
  const s = await getSettings();
  const convs = await db.select({ id: t.conversations.id, title: t.conversations.title, scope: t.conversations.scope, sharedWith: t.conversations.sharedWith })
    .from(t.conversations).where(eq(t.conversations.userId, user.id)).orderBy(desc(t.conversations.updatedAt)).limit(60);
  // business chats colleagues have shared with this person
  const shared = await db.select({ id: t.conversations.id, title: t.conversations.title, scope: t.conversations.scope, sharedWith: t.conversations.sharedWith, by: t.users.name })
    .from(t.conversations).innerJoin(t.users, eq(t.users.id, t.conversations.userId))
    .where(and(eq(t.conversations.scope, "BUSINESS"), ne(t.conversations.userId, user.id), sql`${user.id} = any(${t.conversations.sharedWith})`))
    .orderBy(desc(t.conversations.updatedAt)).limit(40);
  const team = user.role === "OWNER"
    ? await db.select({ id: t.users.id, name: t.users.name }).from(t.users).where(ne(t.users.id, user.id))
    : undefined;
  let ids = (Object.keys(PROVIDERS) as Provider[]).filter((p) => s.ai.enabled[p]);
  if (user.role === "MEMBER" && user.aiProviders.length) ids = ids.filter((p) => user.aiProviders.includes(p));
  // with no paid allowance left (or none given) only free models are offered
  const allowance = await paidAllowed(user);
  const all = await modelOptions(ids);
  const providers = allowance.paid ? all : all.filter((o) => o.free);
  return { s, convs, shared, team, providers, allowance };
}

/** Owner view of a member's business chats. The owner can read them and carry them on. Personal chats never appear here. */
export async function memberChats(memberId: string) {
  return db.select({ id: t.conversations.id, title: t.conversations.title, updatedAt: t.conversations.updatedAt })
    .from(t.conversations).where(and(eq(t.conversations.userId, memberId), eq(t.conversations.scope, "BUSINESS")))
    .orderBy(desc(t.conversations.updatedAt));
}

export type ModelOption = { id: string; provider: Provider; model: string; label: string; free: boolean };

/** Every model a person can pick in a chat: each enabled provider's default, the extra models set by the owner, and every model installed locally. */
export async function modelOptions(ids: Provider[]): Promise<ModelOption[]> {
  const s = await getSettings();
  const out: ModelOption[] = [];
  const seen = new Set<string>();
  const local = ids.includes("ollama") ? await ollamaModels() : [];
  for (const p of ids) {
    // Gemini is switched on for everyone by default, so it is only offered once a key is saved
    if (p === "gemini" && !(await providerConfigured("gemini"))) continue;
    const models = [s.ai.models[p], ...(s.ai.extraModels[p] ?? []), ...(p === "ollama" ? local : [])];
    for (const m of models) {
      const id = `${p}::${m}`;
      if (!m || seen.has(id)) continue;
      seen.add(id);
      const free = p === "ollama" || m.endsWith(":free");
      out.push({ id, provider: p, model: m, label: `${free ? "Free" : "Paid"} · ${PROVIDERS[p].label} · ${m}`, free });
    }
  }
  return out;
}
