import "server-only";
import { sql } from "drizzle-orm";
import { db, t } from "@/db";
import { getSettings } from "./settings";
import { secretStatus } from "./secrets";

export type FlowSource = { label: string; count: number };
export type FlowNode = { id: string; label: string; on: boolean };
export type FlowData = {
  sources: FlowSource[];
  total: number;
  mode: "cloud" | "local";
  models: FlowNode[];
  localModel: { label: string; on: boolean };
  services: FlowNode[];
};

/** Everything the memory and data flow visual needs: what is stored, and where requests can go. */
export async function memorySources(userId: string): Promise<FlowSource[]> {
  const [c] = (await db.execute(sql`select
    (select count(*) from clients)::int as clients, (select count(*) from projects)::int as projects,
    (select count(*) from tasks where personal = false or creator_id = ${userId})::int as tasks, (select count(*) from invoices)::int as invoices,
    (select count(*) from memory_notes where scope = 'BUSINESS' or user_id = ${userId})::int as notes,
    (select count(*) from conversations where user_id = ${userId})::int as chats,
    (select count(*) from messages m join conversations c on c.id = m.conversation_id where c.user_id = ${userId})::int as messages,
    (select count(*) from expenses where personal = false or user_id = ${userId})::int as expenses,
    (select count(*) from queue_items)::int as emails,
    (select count(*) from deals)::int as deals,
    (select count(*) from prospects)::int as prospects`)) as unknown as Record<string, number>[];
  return Object.entries(c).map(([label, count]) => ({ label, count: Number(count) }));
}

export async function dataFlow(userId: string): Promise<FlowData> {
  const [s, st, sources] = await Promise.all([getSettings(), secretStatus(), memorySources(userId)]);
  const [m] = (await db.execute(sql`select (select count(*) from ${t.mailAccounts})::int as mail, (select count(*) from ${t.googleAccounts})::int as google`)) as unknown as { mail: number; google: number }[];
  const on = (k: keyof typeof st) => st[k].set;
  return {
    sources,
    total: sources.reduce((a, x) => a + x.count, 0),
    mode: s.ai.defaultProvider === "ollama" ? "local" : "cloud",
    models: [
      { id: "anthropic", label: "Claude", on: s.ai.enabled.anthropic && on("ANTHROPIC_API_KEY") },
      { id: "openrouter", label: "OpenRouter", on: s.ai.enabled.openrouter && on("OPENROUTER_API_KEY") },
      { id: "gemini", label: "Gemini", on: s.ai.enabled.gemini && on("GEMINI_API_KEY") },
    ],
    localModel: { label: s.ai.models.ollama || "Local model", on: s.ai.enabled.ollama },
    services: [
      { id: "mail", label: "Mailboxes", on: Number(m?.mail) > 0 },
      { id: "firecrawl", label: "Firecrawl", on: on("FIRECRAWL_API_KEY") || on("FIRECRAWL_URL") },
      { id: "web", label: "Web search", on: on("BRAVE_API_KEY") || on("TAVILY_API_KEY") },
      { id: "stripe", label: "Stripe", on: on("STRIPE_SECRET_KEY") },
      { id: "telegram", label: "Telegram", on: on("TELEGRAM_BOT_TOKEN") },
      { id: "whatsapp", label: "WhatsApp", on: on("TWILIO_ACCOUNT_SID") && on("TWILIO_AUTH_TOKEN") },
      { id: "leads", label: "Website leads", on: on("SUPABASE_URL") && on("SUPABASE_SERVICE_KEY") },
      { id: "twentyi", label: "20i", on: on("TWENTYI_API_KEY") },
      { id: "fish", label: "Fish Audio", on: on("FISH_AUDIO_API_KEY") },
      { id: "google", label: "Google", on: Number(m?.google) > 0 },
    ],
  };
}
