import "server-only";
import { and, desc, eq, ne } from "drizzle-orm";
import { db, t } from "@/db";
import type { User } from "@/db/schema";
import { getSettings } from "./settings";
import { ollamaModels, PROVIDERS, type Provider } from "./ai/providers";

export async function chatShared(user: User) {
  const s = await getSettings();
  const convs = await db.select({ id: t.conversations.id, title: t.conversations.title, scope: t.conversations.scope })
    .from(t.conversations).where(eq(t.conversations.userId, user.id)).orderBy(desc(t.conversations.updatedAt)).limit(60);
  const team = user.role === "OWNER"
    ? await db.select({ id: t.users.id, name: t.users.name }).from(t.users).where(ne(t.users.id, user.id))
    : undefined;
  let ids = (Object.keys(PROVIDERS) as Provider[]).filter((p) => s.ai.enabled[p]);
  if (user.role === "MEMBER" && user.aiProviders.length) ids = ids.filter((p) => user.aiProviders.includes(p));
  const providers = await modelOptions(ids);
  return { s, convs, team, providers };
}

/** Owner view of a member's business chats (read only). Personal chats never appear here. */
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
